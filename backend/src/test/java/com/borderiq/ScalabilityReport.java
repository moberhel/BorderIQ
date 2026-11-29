package com.borderiq;

import com.borderiq.Models.Event;
import com.borderiq.Models.ImportResult;
import com.borderiq.Models.Lead;
import com.fasterxml.jackson.databind.JsonNode;
import com.sun.net.httpserver.HttpServer;

import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.nio.charset.StandardCharsets;
import java.time.Duration;
import java.util.ArrayList;
import java.util.Collections;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;

/** Repeatable loopback HTTP benchmark using generated synthetic CRM records. */
public final class ScalabilityReport {
    private static final int MAX_REQUEST_BYTES = 2 * 1024 * 1024;
    private static final int WARMUP_RUNS = 10;
    private static final int MEASURED_RUNS = 20;
    private static final int DASHBOARD_REQUESTS = 20;
    private static final int DASHBOARD_WARMUPS = 10;
    private static final int[] CONCURRENCY_LEVELS = {1, 4, 8};
    private static final String API_TOKEN = UUID.randomUUID().toString() + UUID.randomUUID();

    private record Timing(double p50Ms, double p95Ms) {}
    private record ConcurrencyResult(int clients, Timing latency, double requestsPerSecond) {}
    private record SizeResult(int rows, Timing importTiming, Timing eventTiming,
                              List<ConcurrencyResult> concurrency) {}

    private ScalabilityReport() {}

    public static void main(String[] args) throws Exception {
        String mode = args.length > 0 ? args[0].toLowerCase(Locale.ROOT) : "memory";
        if (!List.of("memory", "postgres").contains(mode) || args.length > 2) {
            throw new IllegalArgumentException("Usage: ScalabilityReport [memory|postgres] [row-counts, e.g. 100,500,1000]");
        }
        List<Integer> sizes = args.length == 2 ? parseSizes(args[1]) : List.of(100, 500, 1000);
        Store store = createStore(mode);
        NoteAnalyzer analyzer = new NoteAnalyzer(null, "offline");
        RecoveryService service = new RecoveryService(store, analyzer);
        ExecutorService serverExecutor = Executors.newFixedThreadPool(8);
        HttpServer server = App.createServer("127.0.0.1", 0, API_TOKEN, null, service, analyzer, null, serverExecutor);
        server.start();

        try {
            HttpClient client = HttpClient.newBuilder().connectTimeout(Duration.ofSeconds(5)).build();
            URI base = URI.create("http://127.0.0.1:" + server.getAddress().getPort());
            warmServer(client, base, service, store, sizes.stream().max(Integer::compareTo).orElseThrow());
            System.out.printf(Locale.ROOT,
                "Synthetic HTTP benchmark | store=%s | Java %s | warmups=%d | measured runs=%d%n",
                mode, System.getProperty("java.version"), WARMUP_RUNS, MEASURED_RUNS);
            System.out.println("Loopback only; AI disabled; global max-size warmup; synthetic analyzed fields are seeded.");
            System.out.println("Setup is excluded from reported timings.");
            System.out.println("Dashboard concurrency uses GET requests; note-analysis latency is not measured.");
            System.out.println("p95 uses nearest-rank over 20 measured samples; dashboard p95 uses 20 requests per concurrency level.");
            System.out.println("| Rows | Import p50/p95 ms | Event p50/p95 ms |");
            System.out.println("|---:|---:|---:|");

            for (int rows : sizes) {
                String csv = syntheticCsv(rows);
                if (csv.getBytes(StandardCharsets.UTF_8).length > MAX_REQUEST_BYTES) {
                    throw new IllegalArgumentException("Generated CSV exceeds the API 2 MiB request limit at " + rows + " rows.");
                }
                SizeResult result = measureSize(client, base, service, store, csv, rows);
                System.out.printf(Locale.ROOT, "| %,d | %.3f / %.3f | %.3f / %.3f |%n",
                    rows, result.importTiming().p50Ms(), result.importTiming().p95Ms(),
                    result.eventTiming().p50Ms(), result.eventTiming().p95Ms());
                if (result.concurrency() != null) {
                    System.out.println();
                    System.out.println("| Rows | Concurrent clients | Dashboard p50/p95 ms | Requests/sec |");
                    System.out.println("|---:|---:|---:|---:|");
                    for (ConcurrencyResult c : result.concurrency()) {
                        System.out.printf(Locale.ROOT, "| %,d | %d | %.3f / %.3f | %.2f |%n",
                            rows, c.clients(), c.latency().p50Ms(), c.latency().p95Ms(), c.requestsPerSecond());
                    }
                    System.out.println();
                }
            }
            System.out.println("Event timings include the loopback HTTP request and response; import timings include CSV parsing and persistence.");
            System.out.println("Dashboard throughput is for this single app instance and local client; it is not a multi-instance or internet-facing load test.");
        } finally {
            server.stop(0);
            serverExecutor.shutdownNow();
        }
    }

    private static SizeResult measureSize(HttpClient client, URI base, RecoveryService service,
                                          Store store, String csv, int rows) throws Exception {
        List<Long> importSamples = new ArrayList<>();
        List<Long> eventSamples = new ArrayList<>();
        List<ConcurrencyResult> concurrency = null;
        int totalRuns = WARMUP_RUNS + MEASURED_RUNS;

        for (int run = 0; run < totalRuns; run++) {
            service.reset();
            long importStart = System.nanoTime();
            JsonNode imported = post(client, base.resolve("/api/import"), csv, "text/csv");
            long importElapsed = System.nanoTime() - importStart;
            JsonNode summary = imported.path("summary");
            if (summary.path("total_rows").asInt() != rows
                || summary.path("customers").asInt() != rows
                || summary.path("rejected").asInt() != 0) {
                throw new IllegalStateException("Synthetic import did not produce the expected accepted-row counts.");
            }
            prepareAnalyzedLeads(service, store);

            Event event = new Event();
            event.id = "scale-event-" + rows + "-" + run;
            event.type = "inventory.added";
            event.vehicleId = "veh-001";
            long eventStart = System.nanoTime();
            JsonNode eventResult = post(client, base.resolve("/api/events"), Json.write(event), "application/json");
            long eventElapsed = System.nanoTime() - eventStart;
            if (eventResult.path("duplicate").asBoolean() || eventResult.path("changed").size() != rows) {
                throw new IllegalStateException("Event reassessment did not update every expected synthetic lead.");
            }

            if (run >= WARMUP_RUNS) {
                importSamples.add(importElapsed);
                eventSamples.add(eventElapsed);
            }
            if (run == totalRuns - 1) {
                concurrency = new ArrayList<>();
                for (int clients : CONCURRENCY_LEVELS) {
                    concurrency.add(measureDashboard(client, base, clients));
                }
            }
        }
        return new SizeResult(rows, summarize(importSamples), summarize(eventSamples), concurrency);
    }

    private static void warmServer(HttpClient client, URI base, RecoveryService service,
                                   Store store, int rows) throws Exception {
        service.reset();
        String csv = syntheticCsv(rows);
        post(client, base.resolve("/api/import"), csv, "text/csv");
        prepareAnalyzedLeads(service, store);
        Event event = new Event();
        event.id = "scale-global-warmup";
        event.type = "inventory.added";
        event.vehicleId = "veh-001";
        post(client, base.resolve("/api/events"), Json.write(event), "application/json");
        for (int i = 0; i < DASHBOARD_WARMUPS; i++) getDashboard(client, base);
        service.reset();
    }

    private static void prepareAnalyzedLeads(RecoveryService service, Store store) {
        for (Lead lead : service.leads()) {
            lead.desiredMake = "Porsche";
            lead.desiredModel = "911 GT3 RS";
            lead.budgetAmount = 500_000.0;
            lead.budgetCurrency = "CAD";
            lead.blockerType = "unavailable";
            lead.contactPermission = "permitted";
            lead.analysisSource = "rules_fallback";
            lead.evidence = Map.of(
                "vehicle", "Porsche 911 GT3 RS",
                "budget", "Budget CAD 500000",
                "blocker", "Vehicle was unavailable");
            store.saveLead(lead);
        }
    }

    private static ConcurrencyResult measureDashboard(HttpClient client, URI base, int clients) throws Exception {
        for (int i = 0; i < DASHBOARD_WARMUPS; i++) getDashboard(client, base);

        ExecutorService workers = Executors.newFixedThreadPool(clients);
        CountDownLatch ready = new CountDownLatch(clients);
        CountDownLatch start = new CountDownLatch(1);
        List<Long> samples = Collections.synchronizedList(new ArrayList<>());
        List<Future<?>> futures = new ArrayList<>();
        int baseRequests = DASHBOARD_REQUESTS / clients;
        int extraRequests = DASHBOARD_REQUESTS % clients;
        long wallStart = System.nanoTime();
        try {
            for (int worker = 0; worker < clients; worker++) {
                int requests = baseRequests + (worker < extraRequests ? 1 : 0);
                futures.add(workers.submit(() -> {
                    ready.countDown();
                    start.await();
                    for (int i = 0; i < requests; i++) {
                        long requestStart = System.nanoTime();
                        getDashboard(client, base);
                        samples.add(System.nanoTime() - requestStart);
                    }
                    return null;
                }));
            }
            ready.await();
            wallStart = System.nanoTime();
            start.countDown();
            for (Future<?> future : futures) future.get();
        } finally {
            workers.shutdownNow();
        }
        double wallSeconds = (System.nanoTime() - wallStart) / 1_000_000_000.0;
        return new ConcurrencyResult(clients, summarize(samples),
            samples.size() / wallSeconds);
    }

    private static JsonNode post(HttpClient client, URI uri, String body, String contentType) throws Exception {
        HttpRequest request = HttpRequest.newBuilder(uri)
            .timeout(Duration.ofSeconds(60))
            .header("Authorization", "Bearer " + API_TOKEN)
            .header("Content-Type", contentType)
            .POST(HttpRequest.BodyPublishers.ofString(body))
            .build();
        HttpResponse<String> response = client.send(request, HttpResponse.BodyHandlers.ofString());
        if (response.statusCode() != 200) {
            throw new IllegalStateException("HTTP " + response.statusCode() + " from " + uri.getPath());
        }
        return Json.MAPPER.readTree(response.body());
    }

    private static void getDashboard(HttpClient client, URI base) throws Exception {
        HttpRequest request = HttpRequest.newBuilder(base.resolve("/api/dashboard"))
            .timeout(Duration.ofSeconds(60))
            .header("Authorization", "Bearer " + API_TOKEN)
            .GET()
            .build();
        HttpResponse<Void> response = client.send(request, HttpResponse.BodyHandlers.discarding());
        if (response.statusCode() != 200) {
            throw new IllegalStateException("Dashboard request returned HTTP " + response.statusCode());
        }
    }

    private static Store createStore(String mode) {
        if ("memory".equals(mode)) return new MemoryStore();
        String url = requiredEnv("BORDERIQ_TEST_DATABASE_URL");
        if (!databaseName(url).endsWith("_test")) {
            throw new IllegalArgumentException("PostgreSQL URL must target a dedicated database ending in _test.");
        }
        if (!"YES_TRUNCATE".equals(System.getenv("BORDERIQ_SCALE_CONFIRM_EMPTY_TEST_DB"))) {
            throw new IllegalArgumentException(
                "PostgreSQL mode truncates its database between runs. Set BORDERIQ_SCALE_CONFIRM_EMPTY_TEST_DB=YES_TRUNCATE only for a disposable database.");
        }
        return new PostgresStore(url, requiredEnv("BORDERIQ_TEST_DB_USER"),
            requiredEnv("BORDERIQ_TEST_DB_PASSWORD"));
    }

    private static String databaseName(String jdbcUrl) {
        int slash = jdbcUrl.lastIndexOf('/');
        if (slash < 0 || slash == jdbcUrl.length() - 1) return "";
        String name = jdbcUrl.substring(slash + 1);
        int query = name.indexOf('?');
        return query < 0 ? name : name.substring(0, query);
    }

    private static String requiredEnv(String name) {
        String value = System.getenv(name);
        if (value == null || value.isBlank()) throw new IllegalArgumentException(name + " must be set.");
        return value;
    }

    private static List<Integer> parseSizes(String value) {
        List<Integer> sizes = new ArrayList<>();
        for (String part : value.split(",")) {
            int size = Integer.parseInt(part.trim());
            if (size < 1 || sizes.contains(size)) throw new IllegalArgumentException("Row counts must be positive and unique.");
            sizes.add(size);
        }
        if (sizes.isEmpty()) throw new IllegalArgumentException("At least one row count is required.");
        return sizes;
    }

    private static String syntheticCsv(int rows) {
        StringBuilder csv = new StringBuilder(rows * 128);
        csv.append(String.join(",", LegacyImporter.COLUMNS)).append('\n');
        for (int i = 1; i <= rows; i++) {
            csv.append("scale-").append(i).append(",Synthetic Buyer ").append(i)
                .append(",buyer").append(i).append("@example.invalid,Canada,Porsche 911 GT3 RS,")
                .append("Budget CAD 500000; vehicle was unavailable,2025-01-15,permitted\n");
        }
        return csv.toString();
    }

    private static Timing summarize(List<Long> samples) {
        if (samples.isEmpty()) throw new IllegalArgumentException("No timing samples were recorded.");
        List<Long> sorted = samples.stream().sorted().toList();
        return new Timing(percentile(sorted, 0.50) / 1_000_000.0,
            percentile(sorted, 0.95) / 1_000_000.0);
    }

    private static long percentile(List<Long> sorted, double percentile) {
        int index = Math.max(0, (int) Math.ceil(percentile * sorted.size()) - 1);
        return sorted.get(index);
    }
}

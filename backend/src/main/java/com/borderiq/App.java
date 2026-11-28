package com.borderiq;

import com.borderiq.Models.Event;
import com.fasterxml.jackson.databind.JsonNode;
import com.sun.net.httpserver.HttpExchange;
import com.sun.net.httpserver.HttpServer;

import java.io.IOException;
import java.io.OutputStream;
import java.net.InetSocketAddress;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.LinkedHashMap;
import java.util.Map;
import java.util.concurrent.Executors;

/**
 * Starts the server. API routes live under /api, everything else is served from the frontend folder.
 *
 * Config (environment variables):
 *   PORT               default 8080
 *   STORE              postgres (default) | memory
 *   DATABASE_URL       default jdbc:postgresql://localhost:5432/borderiq
 *   DB_USER / DB_PASSWORD   default borderiq / borderiq
 *   ANTHROPIC_API_KEY  enables real AI extraction (without it, a labeled rule-based fallback runs)
 *   BORDERIQ_MODEL     default claude-sonnet-5-5
 *   FRONTEND_DIR       default: ../frontend or ./frontend, whichever exists
 */
public class App {

    interface Handler { Object handle(HttpExchange ex, String body) throws Exception; }

    public static void main(String[] args) throws IOException {
        int port = Integer.parseInt(env("PORT", "8080"));
        Store store;
        if (env("STORE", "postgres").equalsIgnoreCase("memory")) {
            store = new MemoryStore();
            System.out.println("Using in-memory store (data is lost on restart).");
        } else {
            store = new PostgresStore(env("DATABASE_URL", "jdbc:postgresql://localhost:5432/borderiq"),
                env("DB_USER", "borderiq"), env("DB_PASSWORD", "borderiq"));
            System.out.println("Connected to PostgreSQL.");
        }
        NoteAnalyzer analyzer = new NoteAnalyzer(System.getenv("ANTHROPIC_API_KEY"), env("BORDERIQ_MODEL", "claude-sonnet-5-5"));
        System.out.println(analyzer.aiEnabled() ? "AI extraction: ON" : "AI extraction: OFF (no ANTHROPIC_API_KEY) - rule-based fallback");
        RecoveryService svc = new RecoveryService(store, analyzer);
        Path frontend = findFrontend();

        Map<String, Handler> routes = new LinkedHashMap<>();
        routes.put("GET /api/health", (ex, b) -> Map.of("ok", true, "ai_enabled", analyzer.aiEnabled()));
        routes.put("POST /api/import", (ex, b) -> svc.importCsv(csvFrom(b)));
        routes.put("POST /api/analyze", (ex, b) -> {
            JsonNode j = jsonBody(b);
            String id = required(j, "lead_id");
            String note = j.hasNonNull("note") ? j.get("note").asText() : null;
            return svc.analyze(id, note);
        });
        routes.put("GET /api/opportunities", (ex, b) -> svc.opportunities());
        routes.put("POST /api/events", (ex, b) -> svc.handleEvent(Json.read(b, Event.class)));
        routes.put("GET /api/events", (ex, b) -> svc.events());
        routes.put("POST /api/tasks/approve", (ex, b) -> svc.approveTask(required(jsonBody(b), "task_id")));
        routes.put("POST /api/opportunities/dismiss", (ex, b) -> svc.dismiss(required(jsonBody(b), "opportunity_id")));
        routes.put("GET /api/dashboard", (ex, b) -> svc.dashboard());
        routes.put("GET /api/leads", (ex, b) -> svc.leads());
        routes.put("GET /api/inventory", (ex, b) -> svc.inventory());
        routes.put("GET /api/catalog", (ex, b) -> VehicleCatalog.all());
        routes.put("POST /api/reset", (ex, b) -> { svc.reset(); return Map.of("ok", true); });
        routes.put("GET /api/fixtures/legacy-crm.csv", (ex, b) -> new Raw("text/csv", RecoveryService.resource("/fixtures/legacy_crm.csv")));
        routes.put("GET /api/fixtures/legacy-crm-sample.csv", (ex, b) -> new Raw("text/csv", RecoveryService.resource("/fixtures/legacy_crm_sample.csv")));

        HttpServer server = HttpServer.create(new InetSocketAddress(port), 0);
        server.setExecutor(Executors.newFixedThreadPool(8));
        server.createContext("/", ex -> {
            try {
                String path = ex.getRequestURI().getPath();
                if (path.startsWith("/api/")) {
                    Handler h = routes.get(ex.getRequestMethod() + " " + path);
                    if (h == null) throw new ApiException(404, "No route " + ex.getRequestMethod() + " " + path);
                    String body = new String(ex.getRequestBody().readAllBytes(), StandardCharsets.UTF_8);
                    Object result = h.handle(ex, body);
                    if (result instanceof Raw r) send(ex, 200, r.type, r.body);
                    else send(ex, 200, "application/json", Json.write(result));
                } else {
                    serveStatic(ex, frontend, path);
                }
            } catch (ApiException e) {
                send(ex, e.status, "application/json", Json.write(Map.of("error", e.getMessage())));
            } catch (Exception e) {
                e.printStackTrace();
                send(ex, 500, "application/json", Json.write(Map.of("error", "Server error: " + e.getMessage())));
            }
        });
        server.start();
        System.out.println("BorderIQ running at http://localhost:" + port
            + (frontend == null ? "  (frontend folder not found; API only)" : "  (frontend: " + frontend + ")"));
    }

    record Raw(String type, String body) {}

    /** Accepts raw CSV text, or JSON {"csv": "..."}. */
    private static String csvFrom(String body) {
        String t = body.trim();
        if (t.startsWith("{")) return required(jsonBody(t), "csv");
        return body;
    }

    private static JsonNode jsonBody(String body) {
        if (body == null || body.isBlank()) throw new ApiException(400, "Request body must be JSON.");
        return Json.read(body, JsonNode.class);
    }

    private static String required(JsonNode j, String field) {
        if (!j.hasNonNull(field) || j.get(field).asText().isBlank()) throw new ApiException(400, "\"" + field + "\" is required.");
        return j.get(field).asText();
    }

    private static void send(HttpExchange ex, int status, String type, String body) throws IOException {
        byte[] bytes = body.getBytes(StandardCharsets.UTF_8);
        ex.getResponseHeaders().set("Content-Type", type + "; charset=utf-8");
        ex.getResponseHeaders().set("Access-Control-Allow-Origin", "*"); // lets a separate dev server call the API
        ex.sendResponseHeaders(status, bytes.length);
        try (OutputStream os = ex.getResponseBody()) { os.write(bytes); }
    }

    private static void serveStatic(HttpExchange ex, Path root, String path) throws IOException {
        if (root == null) { send(ex, 404, "text/plain", "Frontend folder not found. Set FRONTEND_DIR."); return; }
        if (path.equals("/")) path = "/index.html";
        Path file = root.resolve(path.substring(1)).normalize();
        if (!file.startsWith(root) || !Files.isRegularFile(file)) { send(ex, 404, "text/plain", "Not found"); return; }
        String name = file.getFileName().toString();
        String type = name.endsWith(".html") ? "text/html" : name.endsWith(".css") ? "text/css"
            : name.endsWith(".js") ? "text/javascript" : name.endsWith(".svg") ? "image/svg+xml"
            : name.endsWith(".png") ? "image/png" : "application/octet-stream";
        byte[] bytes = Files.readAllBytes(file);
        ex.getResponseHeaders().set("Content-Type", type.startsWith("text/") ? type + "; charset=utf-8" : type);
        ex.getResponseHeaders().set("Cache-Control", "no-store"); // edits show up on refresh
        ex.sendResponseHeaders(200, bytes.length);
        try (OutputStream os = ex.getResponseBody()) { os.write(bytes); }
    }

    private static Path findFrontend() {
        String configured = System.getenv("FRONTEND_DIR");
        for (String p : configured != null ? new String[]{configured} : new String[]{"../frontend", "frontend"}) {
            Path path = Path.of(p).toAbsolutePath().normalize();
            if (Files.isRegularFile(path.resolve("index.html"))) return path;
        }
        return null;
    }

    private static String env(String k, String def) {
        String v = System.getenv(k);
        return v == null || v.isBlank() ? def : v;
    }
}

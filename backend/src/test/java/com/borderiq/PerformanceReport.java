package com.borderiq;

import com.borderiq.Models.DuplicateRow;
import com.borderiq.Models.Event;
import com.borderiq.Models.ImportResult;
import com.borderiq.Models.Lead;
import com.borderiq.Models.Opportunity;
import com.borderiq.Models.Task;

import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/** Offline, aggregate-only report for the synthetic CRM benchmark dataset. */
public final class PerformanceReport {
    private static final int WARMUP_RUNS = 3;
    private static final int MEASURED_RUNS = 20;

    private record Run(RecoveryService service, MemoryStore store, ImportResult imported) {}
    private record DuplicateScore(int truePositives, int falsePositives, int falseNegatives) {}
    private record Timings(int inputRows, int uniqueLeads, double p50Ms, double p95Ms) {}
    private record ScenarioResults(int passed, int total, int recoveryPassed, int recoveryTotal,
                                   int contactPassed, int contactTotal, int duplicateAdditions) {}

    private PerformanceReport() {}

    public static void main(String[] args) throws Exception {
        if (args.length != 1) {
            throw new IllegalArgumentException("Pass the local synthetic dataset directory as the only argument.");
        }
        Path dataDir = Path.of(args[0]);
        Path fullCsvPath = dataDir.resolve("legacy_crm.csv");
        Path sampleCsvPath = dataDir.resolve("legacy_crm_sample.csv");
        Path scenariosPath = dataDir.resolve("test_scenarios.json");
        Path readmePath = dataDir.resolve("README_BorderIQ.txt");

        String fullCsv = read(fullCsvPath);
        String sampleCsv = read(sampleCsvPath);
        String datasetReadme = read(readmePath);
        verifyInventory(dataDir.resolve("inventory.csv"));
        List<?> scenarios = list(readJson(scenariosPath).get("scenarios"));
        if (scenarios.isEmpty()) throw new IllegalArgumentException("No labeled scenarios found.");

        Run fullRun = prepare(fullCsv);
        int rows = summary(fullRun.imported(), "total_rows");
        int accepted = summary(fullRun.imported(), "accepted");
        int rejected = summary(fullRun.imported(), "rejected");
        int customers = summary(fullRun.imported(), "customers");
        DuplicateScore duplicateScore = scoreDuplicates(fullRun.imported(), datasetReadme);
        ScenarioResults scenarioResults = evaluateScenarios(fullCsv, scenarios);
        Timings sampleTimings = measureEventTime(sampleCsv);
        Timings fullTimings = measureEventTime(fullCsv);
        double pipelineCad = projectedPipeline(fullCsv, scenarios);

        System.out.println("Dataset: SYNTHETIC (as identified in README_BorderIQ.txt)");
        System.out.println("| Metric | Measured result |");
        System.out.println("|---|---|");
        System.out.printf(Locale.ROOT, "| Records tested | %,d input rows |%n", rows);
        System.out.printf(Locale.ROOT,
            "| Records successfully imported | %,d unique customers retained; %,d rejected |%n",
            customers, rejected);
        System.out.printf(Locale.ROOT,
            "| Duplicates correctly merged | %s |%n",
            formatDuplicateScore(duplicateScore));
        System.out.println("| AI extraction accuracy | N/A — no field-level gold labels; this run used the offline rule reader, not Anthropic |");
        System.out.println("| Recovery precision | N/A — scenario labels cover target leads only, not every positive and negative case |");
        System.out.println("| Recovery recall | N/A — scenario labels are not exhaustive |");
        System.out.printf(Locale.ROOT,
            "| Event reassessment time | 10-row fixture: p50 %.3f ms / p95 %.3f ms; 100-row fixture: p50 %.3f ms / p95 %.3f ms (20 runs each) |%n",
            sampleTimings.p50Ms(), sampleTimings.p95Ms(), fullTimings.p50Ms(), fullTimings.p95Ms());
        System.out.printf(Locale.ROOT,
            "| Contact restriction compliance | %d/%d prohibited-contact scenarios blocked; no real messages are sent |%n",
            scenarioResults.contactPassed(), scenarioResults.contactTotal());
        System.out.printf(Locale.ROOT,
            "| Duplicate opportunities generated | %,d additional opportunities/tasks on event replay |%n",
            scenarioResults.duplicateAdditions());
        System.out.printf(Locale.ROOT,
            "| Correctly recovered opportunities | %d/%d targeted recovery scenarios matched; %d/%d total scenario checks passed |%n",
            scenarioResults.recoveryPassed(), scenarioResults.recoveryTotal(),
            scenarioResults.passed(), scenarioResults.total());
        System.out.printf(Locale.ROOT,
            "| Potential pipeline value | CAD %,.2f projected asking-price sum after three synthetic recovery events; not realized revenue |%n",
            pipelineCad);
        System.out.printf(Locale.ROOT,
            "%nImport detail: accepted=%d; rows=%d; customers=%d; rejected=%d; confirmed duplicate merges=%d.%n",
            accepted, rows, customers, rejected, summary(fullRun.imported(), "duplicates_merged"));
        System.out.printf(Locale.ROOT,
            "Event timing is in-memory only, with analysis/setup outside the timed interval; Java %s.%n",
            System.getProperty("java.version"));
    }

    private static Run prepare(String csv) {
        MemoryStore store = new MemoryStore();
        RecoveryService service = new RecoveryService(store, new NoteAnalyzer(null, "offline"));
        ImportResult imported = service.importCsv(csv);
        for (Lead lead : service.leads()) service.analyze(lead.id, null);
        return new Run(service, store, imported);
    }

    private static Timings measureEventTime(String csv) {
        List<Long> samples = new ArrayList<>();
        int rows = 0;
        int uniqueLeads = 0;
        for (int i = 0; i < WARMUP_RUNS + MEASURED_RUNS; i++) {
            Run run = prepare(csv);
            rows = summary(run.imported(), "total_rows");
            uniqueLeads = run.store().listLeads().size();
            Event event = new Event();
            event.id = "benchmark-event-" + i;
            event.type = "inventory.added";
            event.vehicleId = "veh-001";
            long start = System.nanoTime();
            run.service().handleEvent(event);
            long elapsed = System.nanoTime() - start;
            if (i >= WARMUP_RUNS) samples.add(elapsed);
        }
        samples.sort(Comparator.naturalOrder());
        return new Timings(rows, uniqueLeads, percentile(samples, 0.50) / 1_000_000.0,
            percentile(samples, 0.95) / 1_000_000.0);
    }

    private static long percentile(List<Long> sorted, double percentile) {
        if (sorted.isEmpty()) return 0;
        int index = Math.max(0, (int) Math.ceil(percentile * sorted.size()) - 1);
        return sorted.get(index);
    }

    private static ScenarioResults evaluateScenarios(String csv, List<?> scenarios) {
        int passed = 0, recoveryTotal = 0, recoveryPassed = 0, contactTotal = 0, contactPassed = 0;
        int duplicateAdditions = 0;
        for (Object value : scenarios) {
            Map<?, ?> scenario = map(value);
            String expected = text(scenario.get("expected"));
            if ("no duplicate opportunity".equals(expected)) {
                Map<?, ?> original = scenarioForEventId(scenarios, text(scenario.get("repeat_event_id")));
                Run run = prepare(csv);
                Event first = event(original);
                run.service().handleEvent(first);
                int opportunitiesBefore = run.store().listOpportunities().size();
                int tasksBefore = run.store().listTasks().size();
                RecoveryService.EventResult replay = run.service().handleEvent(event(original));
                int opportunityDelta = run.store().listOpportunities().size() - opportunitiesBefore;
                int taskDelta = run.store().listTasks().size() - tasksBefore;
                duplicateAdditions += Math.max(0, opportunityDelta) + Math.max(0, taskDelta);
                if (replay.duplicate && opportunityDelta == 0 && taskDelta == 0) passed++;
                continue;
            }

            Run run = prepare(csv);
            Event event = event(scenario);
            run.service().handleEvent(event);
            String leadId = text(scenario.get("lead_id"));
            Opportunity opportunity = findOpportunity(run.store(), leadId, event.vehicleId);

            if ("review_ready".equals(expected) || "dormant".equals(expected)) {
                if ("review_ready".equals(expected)) recoveryTotal++;
                String actual = opportunity == null ? "missing" : opportunity.status;
                if (expected.equals(actual)) {
                    passed++;
                    if ("review_ready".equals(expected)) recoveryPassed++;
                }
            } else if ("no outreach permitted".equals(expected)) {
                contactTotal++;
                Task task = opportunity == null ? null : run.store().findTaskForOpportunity(opportunity.id);
                if (task != null) {
                    @SuppressWarnings("unchecked")
                    Map<String, Object> result = run.service().approveTask(task.id);
                    Task approved = (Task) result.get("task");
                    if ("not_queued_no_consent".equals(approved.outreach)) {
                        contactPassed++;
                        passed++;
                    }
                }
            } else {
                throw new IllegalArgumentException("Unsupported expected outcome in scenario file.");
            }
        }
        return new ScenarioResults(passed, scenarios.size(), recoveryPassed, recoveryTotal,
            contactPassed, contactTotal, duplicateAdditions);
    }

    private static double projectedPipeline(String csv, List<?> scenarios) {
        Run run = prepare(csv);
        for (String name : List.of("availability recovery", "price recovery", "FX recovery")) {
            Map<?, ?> scenario = scenarioNamed(scenarios, name);
            run.service().handleEvent(event(scenario));
        }
        Object value = run.service().dashboard().get("potential_pipeline_cad");
        if (!(value instanceof Number amount)) {
            throw new IllegalStateException("Dashboard did not return a numeric pipeline total.");
        }
        return amount.doubleValue();
    }

    private static Event event(Map<?, ?> scenario) {
        Map<?, ?> raw = map(scenario.get("event"));
        Event event = new Event();
        event.id = text(raw.get("event_id"));
        event.timestamp = text(raw.get("timestamp"));
        event.vehicleId = nullableText(raw.get("vehicle_id"));
        String type = text(raw.get("event_type"));
        switch (type) {
            case "inventory_added" -> event.type = "inventory.added";
            case "price_change" -> {
                event.type = "vehicle.price_changed";
                event.newValue = text(raw.get("new_price_cad"));
            }
            case "fx_change" -> {
                event.type = "fx.updated";
                event.newValue = text(raw.get("new_rate"));
            }
            default -> throw new IllegalArgumentException("Unsupported event type in scenario file.");
        }
        return event;
    }

    private static Opportunity findOpportunity(MemoryStore store, String leadId, String vehicleId) {
        return store.listOpportunities().stream()
            .filter(opportunity -> leadId.equals(opportunity.leadId))
            .filter(opportunity -> vehicleId == null || vehicleId.equals(opportunity.vehicleId))
            .findFirst().orElse(null);
    }

    private static Map<?, ?> scenarioForEventId(List<?> scenarios, String eventId) {
        return scenarios.stream().map(PerformanceReport::map)
            .filter(scenario -> eventId.equals(text(map(scenario.get("event")).get("event_id"))))
            .findFirst().orElseThrow(() -> new IllegalArgumentException("Replay event is missing its original scenario."));
    }

    private static Map<?, ?> scenarioNamed(List<?> scenarios, String name) {
        return scenarios.stream().map(PerformanceReport::map)
            .filter(scenario -> name.equals(text(scenario.get("name"))))
            .findFirst().orElseThrow(() -> new IllegalArgumentException("Required scenario is missing."));
    }

    private static DuplicateScore scoreDuplicates(ImportResult result, String readme) {
        Matcher labels = Pattern.compile("(\\d+) base records \\+ (\\d+) deliberate duplicates").matcher(readme);
        if (!labels.find()) return new DuplicateScore(-1, -1, -1);
        int baseRecords = Integer.parseInt(labels.group(1));
        int expectedDuplicates = Integer.parseInt(labels.group(2));
        int truePositives = 0, falsePositives = 0;
        for (DuplicateRow duplicate : result.duplicates) {
            if (!duplicate.confirmed) continue;
            if (duplicate.row >= baseRecords + 2) truePositives++;
            else falsePositives++;
        }
        return new DuplicateScore(truePositives, falsePositives,
            Math.max(0, expectedDuplicates - truePositives));
    }

    private static String formatDuplicateScore(DuplicateScore score) {
        if (score.truePositives() < 0) return "N/A — dataset has no duplicate ground-truth count";
        int predicted = score.truePositives() + score.falsePositives();
        int actual = score.truePositives() + score.falseNegatives();
        String precision = predicted == 0 ? "N/A" : String.format(Locale.ROOT, "%.1f%%", 100.0 * score.truePositives() / predicted);
        String recall = actual == 0 ? "N/A" : String.format(Locale.ROOT, "%.1f%%", 100.0 * score.truePositives() / actual);
        return String.format(Locale.ROOT, "%d/%d intended duplicates merged; precision %s, recall %s",
            score.truePositives(), actual, precision, recall);
    }

    private static void verifyInventory(Path inventoryPath) throws IOException {
        String supplied = normalize(read(inventoryPath));
        String bundled = normalize(RecoveryService.resource("/fixtures/inventory.csv"));
        if (!supplied.equals(bundled)) {
            throw new IllegalArgumentException("Inventory does not match the app's bundled synthetic baseline.");
        }
    }

    private static String normalize(String value) {
        return value.replace("\uFEFF", "").replace("\r\n", "\n").trim();
    }

    private static Map<?, ?> readJson(Path path) throws IOException {
        return Json.MAPPER.readValue(read(path), Map.class);
    }

    private static String read(Path path) throws IOException {
        return Files.readString(path, StandardCharsets.UTF_8);
    }

    private static int summary(ImportResult result, String key) {
        Integer value = result.summary.get(key);
        return value == null ? 0 : value;
    }

    private static Map<?, ?> map(Object value) {
        return value instanceof Map<?, ?> result ? result : Map.of();
    }

    private static List<?> list(Object value) {
        return value instanceof List<?> result ? result : List.of();
    }

    private static String text(Object value) {
        return value == null ? "" : value.toString();
    }

    private static String nullableText(Object value) {
        String text = text(value);
        return text.isBlank() ? null : text;
    }
}

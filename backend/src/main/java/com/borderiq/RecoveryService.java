package com.borderiq;

import com.borderiq.Models.Analysis;
import com.borderiq.Models.Event;
import com.borderiq.Models.ImportResult;
import com.borderiq.Models.Lead;
import com.borderiq.Models.Opportunity;
import com.borderiq.Models.Task;
import com.borderiq.Models.Vehicle;

import java.io.IOException;
import java.io.InputStream;
import java.nio.charset.StandardCharsets;
import java.time.Instant;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Objects;
import java.util.UUID;

/**
 * The whole user journey, steps 01-06. Each public method = one API route.
 * One lock (synchronized) keeps it simple: a demo never has heavy concurrency.
 */
public class RecoveryService {
    public static final double DEFAULT_CAD_PER_USD = 1.35;

    private final Store store;
    private final NoteAnalyzer analyzer;
    private final LegacyImporter importer = new LegacyImporter();

    public RecoveryService(Store store, NoteAnalyzer analyzer) {
        this.store = store;
        this.analyzer = analyzer;
        if (store.listVehicles().isEmpty()) reset();
    }

    // ------------------------------------------------------------------ 01-02 upload + restore

    public synchronized ImportResult importCsv(String csv) {
        ImportResult res = importer.importCsv(csv);
        for (Lead incoming : res.leads) {
            Lead existing = store.getLead(incoming.id);
            if (existing != null && existing.analysisSource != null) {
                // Re-importing the same file keeps earlier analysis instead of wiping it.
                incoming.budgetAmount = existing.budgetAmount; incoming.budgetCurrency = existing.budgetCurrency;
                incoming.blockerType = existing.blockerType; incoming.evidence = existing.evidence;
                incoming.analysisSource = existing.analysisSource; incoming.analysisWarning = existing.analysisWarning;
                if (existing.desiredModel != null) { incoming.desiredMake = existing.desiredMake; incoming.desiredModel = existing.desiredModel; }
                incoming.missingFields = LegacyImporter.missingFields(incoming);
            }
            store.saveLead(incoming);
        }
        store.log("Imported legacy CRM file: " + res.summary.get("customers") + " customers restored, "
            + res.summary.get("rejected") + " rows rejected, " + res.summary.get("duplicates_merged") + " duplicates merged.");
        return res;
    }

    // ------------------------------------------------------------------ 03 understand (+ initial 04 match)

    public static class AnalyzeResult {
        public Lead lead;
        public Analysis analysis;
        public List<Opportunity> opportunities = new ArrayList<>();
    }

    public AnalyzeResult analyze(String leadId, String noteOverride) {
        Lead lead;
        synchronized (this) {
            lead = store.getLead(leadId);
            if (lead == null) throw new ApiException(404, "No lead with id " + leadId + ". Import the CSV first.");
        }
        String note = noteOverride != null ? noteOverride : lead.sourceNote;
        Analysis a = analyzer.analyze(note, lead.rawVehicleInterest); // slow network call: outside the lock

        synchronized (this) {
            lead = store.getLead(leadId);
            if (a.desiredModel != null) { lead.desiredMake = a.desiredMake; lead.desiredModel = a.desiredModel; }
            lead.budgetAmount = a.budgetAmount;
            lead.budgetCurrency = a.budgetCurrency;
            lead.blockerType = a.blockerType;
            lead.evidence = a.evidence;
            lead.analysisSource = a.source;
            lead.analysisWarning = a.warning;
            lead.missingFields = LegacyImporter.missingFields(lead);
            store.saveLead(lead);
            String blocker = a.blockerType == null ? "no blocker found"
                : switch (a.blockerType) { case "price" -> "price too high"; case "unavailable" -> "car not in stock"; default -> "other reason"; };
            store.log("Analyzed " + label(lead) + ("ai".equals(a.source) ? " with AI" : " with rule-based fallback") + ": " + blocker
                + ", budget " + (a.budgetAmount == null ? "unknown" : MatchRules.money(a.budgetAmount, a.budgetCurrency)));

            AnalyzeResult out = new AnalyzeResult();
            out.lead = lead;
            out.analysis = a;
            for (Vehicle v : store.listVehicles()) {
                Opportunity o = evaluateAndSave(lead, v, null);
                if (o != null) out.opportunities.add(o);
            }
            return out;
        }
    }

    // ------------------------------------------------------------------ 05 monitor + revive

    public static class EventResult {
        public boolean duplicate;
        public Event event;
        public List<Opportunity> changed = new ArrayList<>();
        public String message;
    }

    public synchronized EventResult handleEvent(Event e) {
        EventResult out = new EventResult();
        if (e.id == null || e.id.isBlank()) e.id = "evt-" + UUID.randomUUID();
        if (store.eventExists(e.id)) {
            out.duplicate = true;
            out.message = "Event " + e.id + " was already processed; nothing changed.";
            return out;
        }
        if (e.timestamp == null) e.timestamp = now();
        List<Vehicle> affected = new ArrayList<>();

        switch (e.type == null ? "" : e.type) {
            case "inventory.added" -> {
                String vehicleId = e.vehicleId != null ? e.vehicleId : e.vehicle == null ? null : e.vehicle.id;
                Vehicle v = vehicleId == null ? null : store.getVehicle(vehicleId);
                if (v != null) {
                    if (!"reserved".equals(v.status)) throw new ApiException(409, "Vehicle " + v.id + " is not reserved.");
                    v.available = true;
                    v.status = "available";
                } else {
                    v = e.vehicle;
                    if (v == null) throw new ApiException(400, "inventory.added needs a new vehicle or the ID of a reserved vehicle.");
                    VehicleCatalog.Canonical c = VehicleCatalog.canonical(v.make, v.model);
                    if (c == null) throw new ApiException(400, "Unknown vehicle \"" + v.make + " " + v.model + "\". Add it to VehicleCatalog.");
                    if (v.priceCad <= 0) throw new ApiException(400, "price_cad must be a positive number.");
                    v.make = c.make(); v.model = c.model();
                    v.id = vehicleId != null ? vehicleId : (v.id != null ? v.id : "veh-" + UUID.randomUUID().toString().substring(0, 8));
                    if (store.getVehicle(v.id) != null) throw new ApiException(409, "Vehicle " + v.id + " already exists.");
                    v.available = true;
                    v.status = "available";
                }
                v.updatedAt = e.timestamp;
                e.vehicleId = v.id;
                e.newValue = v.make + " " + v.model + " @ CAD " + MatchRules.money(v.priceCad, null);
                store.saveEvent(e); // before evaluating, so the arrival counts as "newly in stock"
                store.saveVehicle(v);
                affected.add(v);
                store.log("Inventory added: " + v.make + " " + v.model + " at CAD " + MatchRules.money(v.priceCad, null) + ".");
            }
            case "vehicle.price_changed" -> {
                Vehicle v = store.getVehicle(e.vehicleId);
                if (v == null) throw new ApiException(404, "No vehicle with id " + e.vehicleId + ".");
                double newPrice = parsePositive(e.newValue, "new_value (new CAD price)");
                e.oldValue = String.valueOf(v.priceCad);
                v.priceCad = newPrice;
                v.updatedAt = e.timestamp;
                store.saveVehicle(v);
                store.saveEvent(e);
                affected.add(v);
                store.log("Price changed: " + v.make + " " + v.model + " from CAD " + MatchRules.money(Double.parseDouble(e.oldValue), null)
                    + " to CAD " + MatchRules.money(newPrice, null) + ".");
            }
            case "fx.updated" -> {
                double rate = parsePositive(e.newValue, "new_value (CAD per USD)");
                if (rate < 0.5 || rate > 3) throw new ApiException(400, "CAD per USD of " + rate + " is not plausible.");
                e.oldValue = String.valueOf(cadPerUsd());
                store.setSetting("fx_cad_per_usd", String.valueOf(rate));
                store.setSetting("fx_label", "simulated");
                store.saveEvent(e);
                affected.addAll(store.listVehicles());
                store.log("Simulated FX update: CAD " + e.oldValue + " -> " + rate + " per USD.");
            }
            default -> throw new ApiException(400, "Unknown event type \"" + e.type
                + "\". Use inventory.added, vehicle.price_changed or fx.updated.");
        }

        for (Lead lead : store.listLeads()) {
            if (lead.analysisSource == null) continue; // not analyzed yet: nothing to compare
            for (Vehicle v : affected) {
                Opportunity before = store.findOpportunity(lead.id, v.id, lead.blockerType);
                String statusBefore = before == null ? null : before.status;
                Opportunity after = evaluateAndSave(lead, v, e.id);
                if (after != null && !Objects.equals(statusBefore, after.status)) out.changed.add(after);
            }
        }
        out.event = e;
        long ready = out.changed.stream().filter(o -> "review_ready".equals(o.status)).count();
        out.message = ready > 0 ? ready + (ready == 1 ? " recovered opportunity ready for review" : " recovered opportunities ready for review") : "Re-checked leads, no new recoveries";
        e.vehicle = null;
        return out;
    }

    /**
     * Run the rules for one lead + vehicle and upsert the opportunity (and task).
     * Never creates a second opportunity or task for the same lead/vehicle/blocker.
     * Approved opportunities are left alone: a human already decided. So are matches a rep dismissed:
     * their opportunity was deleted, and the remembered key stops the next event from recreating it.
     * A dormant opportunity a rep marked review ready by hand stays review ready (its blockers are
     * still refreshed and listed) until the vehicle stops matching or the rules agree on their own.
     */
    private Opportunity evaluateAndSave(Lead lead, Vehicle v, String triggerEventId) {
        boolean newlyInStock = store.listEvents().stream()
            .anyMatch(ev -> "inventory.added".equals(ev.type) && v.id.equals(ev.vehicleId));
        MatchRules.Result r = MatchRules.evaluate(lead, v, cadPerUsd(), newlyInStock);
        Opportunity o = store.findOpportunity(lead.id, v.id, lead.blockerType);

        if (r == null) {
            // No longer a match (e.g. sold). Keep history, but it cannot stay review_ready.
            if (o != null && "review_ready".equals(o.status)) {
                o.status = "dormant"; o.manuallyPromoted = false; o.updatedAt = now();
                o.remainingBlockers.add(0, "Vehicle is no longer a match (unavailable or changed).");
                store.saveOpportunity(o);
                return o;
            }
            return null;
        }
        if (o != null && ("approved".equals(o.status) || "dismissed".equals(o.status))) return o;
        if (o == null && store.isMatchSuppressed(lead.id, v.id, lead.blockerType)) return null;

        boolean isNew = o == null;
        if (isNew) {
            o = new Opportunity();
            o.id = "opp-" + UUID.randomUUID().toString().substring(0, 8);
            o.leadId = lead.id; o.vehicleId = v.id; o.previousBlocker = lead.blockerType;
            o.createdAt = now();
        }
        String oldStatus = o.status;
        String computed = r.status();
        if (o.manuallyPromoted && !"review_ready".equals(computed)) computed = "review_ready"; // the rep's decision stands
        else if ("review_ready".equals(computed)) o.manuallyPromoted = false;                  // the rules now agree
        o.status = computed;
        o.matchReason = r.matchReason;
        o.change = r.change;
        o.remainingBlockers = r.remaining;
        o.referencePrice = r.referencePrice;
        o.referenceCurrency = r.referenceCurrency;
        o.evidence = new LinkedHashMap<>(lead.evidence);
        o.draftMessage = draft(lead, v);
        if (isNew || !Objects.equals(oldStatus, o.status)) o.triggerEventId = triggerEventId;
        o.updatedAt = now();
        store.saveOpportunity(o);

        if ("review_ready".equals(o.status) && ensureTask(o, lead, v)) {
            store.log("Recovered opportunity: " + label(lead) + " + " + v.make + " " + v.model + ". Task created.");
        }
        return o;
    }

    /** Creates the sales task for a review-ready opportunity unless it already has one. True when it created one. */
    private boolean ensureTask(Opportunity o, Lead lead, Vehicle v) {
        if (store.findTaskForOpportunity(o.id) != null) return false;
        Task t = new Task();
        t.id = "task-" + UUID.randomUUID().toString().substring(0, 8);
        t.opportunityId = o.id;
        t.status = "open";
        t.createdAt = now();
        t.action = "permitted".equals(lead.contactPermission)
            ? "Review evidence and approve the follow-up to " + label(lead) + " about the " + v.make + " " + v.model + "."
            : "Review evidence and confirm contact permission with " + label(lead) + " before any outreach.";
        store.saveTask(t);
        return true;
    }

    // ------------------------------------------------------------------ 06 act + measure

    public synchronized Map<String, Object> approveTask(String taskId) {
        Task t = store.getTask(taskId);
        if (t == null) throw new ApiException(404, "No task with id " + taskId + ".");
        if (!"open".equals(t.status)) throw new ApiException(409, "Task is already " + t.status + ".");
        Opportunity o = store.getOpportunity(t.opportunityId);
        if (o == null || !"review_ready".equals(o.status)) {
            throw new ApiException(409, "Opportunity is not review-ready (status " + (o == null ? "missing" : o.status) + ").");
        }
        Lead lead = store.getLead(o.leadId);
        t.status = "approved";
        t.approvedAt = now();
        // Spec: never contact without consent, and never send real messages.
        t.outreach = "permitted".equals(lead.contactPermission) ? "simulated_queued" : "not_queued_no_consent";
        store.saveTask(t);
        o.status = "approved"; o.updatedAt = now();
        store.saveOpportunity(o);
        store.log("Rep approved task for " + label(lead) + ": " + ("simulated_queued".equals(t.outreach)
            ? "follow-up queued (simulation, nothing sent)." : "no outreach queued because consent is not confirmed."));
        return Map.of("task", t, "opportunity", o);
    }

    /**
     * Dismissing removes the opportunity and its task for good, so the list never fills up with dead
     * cases. Only a key (lead + vehicle + blocker) is remembered, so the same case is not recreated
     * by the next event. Approved opportunities are a record of a human decision and cannot be dismissed.
     */
    public synchronized Map<String, Object> dismiss(String oppId) {
        Opportunity o = store.getOpportunity(oppId);
        if (o == null) throw new ApiException(404, "No opportunity with id " + oppId + ".");
        if ("approved".equals(o.status)) throw new ApiException(409, "Approved opportunities cannot be dismissed.");
        Lead lead = store.getLead(o.leadId);
        Vehicle v = store.getVehicle(o.vehicleId);
        store.suppressMatch(o.leadId, o.vehicleId, o.previousBlocker);
        store.deleteOpportunity(oppId);
        store.log("Dismissed and removed: " + (lead == null ? o.leadId : label(lead)) + " + "
            + (v == null ? o.vehicleId : v.make + " " + v.model) + ".");
        return Map.of("removed", true, "opportunity_id", oppId);
    }

    /**
     * A rep's override: a dormant opportunity becomes review ready even though the rules did not clear it.
     * It gets its sales task like any review-ready opportunity, and the blockers the rules found stay listed.
     */
    public synchronized Map<String, Object> promote(String oppId) {
        Opportunity o = store.getOpportunity(oppId);
        if (o == null) throw new ApiException(404, "No opportunity with id " + oppId + ".");
        if (!"dormant".equals(o.status)) {
            throw new ApiException(409, "Only dormant opportunities can be marked review ready (this one is " + o.status.replace('_', ' ') + ").");
        }
        Vehicle v = store.getVehicle(o.vehicleId);
        if (v == null || !v.available) throw new ApiException(409, "That vehicle is no longer available.");
        Lead lead = store.getLead(o.leadId);
        o.status = "review_ready"; o.manuallyPromoted = true; o.updatedAt = now();
        store.saveOpportunity(o);
        ensureTask(o, lead, v);
        store.log("Rep marked " + label(lead) + " + " + v.make + " " + v.model + " review ready by hand. The remaining blockers still apply.");
        Map<String, Object> out = new LinkedHashMap<>();
        out.put("opportunity", o);
        out.put("task", store.findTaskForOpportunity(o.id));
        return out;
    }

    /** Opportunities joined with lead, vehicle and task, ready for the UI. */
    public synchronized List<Map<String, Object>> opportunities() {
        List<Map<String, Object>> out = new ArrayList<>();
        for (Opportunity o : store.listOpportunities()) {
            Map<String, Object> m = new LinkedHashMap<>();
            m.put("opportunity", o);
            m.put("lead", store.getLead(o.leadId));
            m.put("vehicle", store.getVehicle(o.vehicleId));
            m.put("task", store.findTaskForOpportunity(o.id));
            out.add(m);
        }
        return out;
    }

    public synchronized Map<String, Object> dashboard() {
        List<Opportunity> opps = store.listOpportunities();
        double pipeline = 0;
        int ready = 0, approved = 0, dormant = 0;
        for (Opportunity o : opps) {
            switch (o.status) {
                case "review_ready" -> ready++;
                case "approved" -> approved++;
                case "dormant" -> dormant++;
                default -> {}
            }
            if ("review_ready".equals(o.status) || "approved".equals(o.status)) {
                Vehicle v = store.getVehicle(o.vehicleId);
                if (v != null) pipeline += v.priceCad;
            }
        }
        List<Lead> leads = store.listLeads();
        Map<String, Object> m = new LinkedHashMap<>();
        m.put("imported_customers", leads.size());
        m.put("analyzed_customers", leads.stream().filter(l -> l.analysisSource != null).count());
        m.put("review_ready", ready);
        m.put("approved", approved);
        m.put("dormant", dormant);
        m.put("open_tasks", store.listTasks().stream().filter(t -> "open".equals(t.status)).count());
        m.put("potential_pipeline_cad", pipeline);
        m.put("pipeline_label", "Projected, not closed sales. Sum of asking prices for review-ready and approved opportunities.");
        m.put("fx_cad_per_usd", cadPerUsd());
        m.put("fx_label", Objects.requireNonNullElse(store.getSetting("fx_label"), "illustrative fixed rate"));
        m.put("ai_enabled", analyzer.aiEnabled());
        m.put("data_label", "SYNTHETIC DEMO DATA");
        m.put("recent_activity", store.recentActivity(15));
        return m;
    }

    public synchronized List<Lead> leads() { return store.listLeads(); }
    public synchronized List<Vehicle> inventory() { return store.listVehicles(); }
    public synchronized List<Event> events() { return store.listEvents(); }

    /** Back to baseline: no leads, seed inventory, fixed FX 1.35. */
    public synchronized void reset() {
        store.clearAll();
        String csv = resource("/fixtures/inventory.csv");
        List<List<String>> rows = Csv.parse(csv);
        Map<String, Integer> columns = new LinkedHashMap<>();
        for (int i = 0; i < rows.get(0).size(); i++) columns.put(rows.get(0).get(i).trim().toLowerCase(Locale.ROOT), i);
        List<String> required = List.of("vehicle_id", "make", "model", "year", "price_cad", "status", "updated_at");
        List<String> missing = required.stream().filter(name -> !columns.containsKey(name)).toList();
        if (!missing.isEmpty()) throw new IllegalStateException("Inventory fixture is missing column(s): " + String.join(", ", missing));
        for (int i = 1; i < rows.size(); i++) {
            List<String> r = rows.get(i);
            if (r.stream().allMatch(String::isBlank)) continue;
            Vehicle v = new Vehicle();
            v.id = csvField(r, columns, "vehicle_id");
            v.make = csvField(r, columns, "make");
            v.model = csvField(r, columns, "model");
            v.year = Integer.valueOf(csvField(r, columns, "year"));
            v.priceCad = Double.parseDouble(csvField(r, columns, "price_cad"));
            v.status = csvField(r, columns, "status").toLowerCase(Locale.ROOT);
            if (!List.of("available", "reserved", "sold").contains(v.status)) {
                throw new IllegalStateException("Unknown inventory status for " + v.id + ": " + v.status);
            }
            v.available = "available".equals(v.status);
            v.updatedAt = csvField(r, columns, "updated_at");
            if (VehicleCatalog.canonical(v.make, v.model) == null) throw new IllegalStateException("Seed vehicle not in catalog: " + v.make + " " + v.model);
            store.saveVehicle(v);
        }
        store.setSetting("fx_cad_per_usd", String.valueOf(DEFAULT_CAD_PER_USD));
        store.setSetting("fx_label", "illustrative fixed rate");
        store.log("Demo reset to baseline.");
    }

    public static String resource(String path) {
        try (InputStream in = RecoveryService.class.getResourceAsStream(path)) {
            if (in == null) throw new IllegalStateException("Missing resource " + path);
            return new String(in.readAllBytes(), StandardCharsets.UTF_8);
        } catch (IOException e) { throw new RuntimeException(e); }
    }

    private static String csvField(List<String> row, Map<String, Integer> columns, String name) {
        return row.get(columns.get(name)).trim();
    }

    // ------------------------------------------------------------------ helpers

    double cadPerUsd() {
        String s = store.getSetting("fx_cad_per_usd");
        return s == null ? DEFAULT_CAD_PER_USD : Double.parseDouble(s);
    }

    private static String draft(Lead lead, Vehicle v) {
        String first = lead.name == null ? "there" : lead.name.split("\\s+")[0];
        return "Hi " + first + ", you asked us about a " + v.make + " " + v.model
            + (lead.inquiryDate == null ? "" : " back in " + lead.inquiryDate.substring(0, 7))
            + ". We now have one in stock. Would you still like details? No pressure if your plans have changed.\n"
            + "August Luxury Motorcars";
    }

    private static String label(Lead l) { return (l.name == null ? l.email : l.name) + " (" + l.id + ")"; }

    private static double parsePositive(String s, String what) {
        try {
            double d = Double.parseDouble(s == null ? "" : s.replaceAll("[,$\\s]", ""));
            if (d > 0) return d;
        } catch (NumberFormatException ignored) {}
        throw new ApiException(400, what + " must be a positive number.");
    }

    private static String now() { return Instant.now().toString(); }
}

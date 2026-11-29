package com.borderiq;

import com.borderiq.Models.Activity;
import com.borderiq.Models.Event;
import com.borderiq.Models.Lead;
import com.borderiq.Models.Opportunity;
import com.borderiq.Models.Task;
import com.borderiq.Models.Vehicle;
import com.fasterxml.jackson.core.type.TypeReference;

import java.io.IOException;
import java.io.InputStream;
import java.math.BigDecimal;
import java.nio.charset.StandardCharsets;
import java.sql.Connection;
import java.sql.DriverManager;
import java.sql.PreparedStatement;
import java.sql.ResultSet;
import java.sql.SQLException;
import java.sql.Statement;
import java.time.Instant;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;

/**
 * PostgreSQL Store using plain JDBC.
 * Every save is an upsert: INSERT ... ON CONFLICT (id) DO UPDATE.
 */
public class PostgresStore implements Store {
    private final String url, user, password;
    private Connection conn;

    public PostgresStore(String url, String user, String password) {
        this.url = url; this.user = user; this.password = password;
        try (InputStream in = PostgresStore.class.getResourceAsStream("/schema.sql")) {
            String sql = new String(in.readAllBytes(), StandardCharsets.UTF_8);
            try (Statement st = conn().createStatement()) { st.execute(sql); }
        } catch (IOException | SQLException e) {
            throw new RuntimeException("Could not connect to PostgreSQL at " + url
                + " (" + e.getMessage() + "). Is it running? Or start with STORE=memory.", e);
        }
    }

    private synchronized Connection conn() throws SQLException {
        if (conn == null || !conn.isValid(2)) conn = DriverManager.getConnection(url, user, password);
        return conn;
    }

    // ------------------------------------------------------------------ generic helpers

    private static final Set<String> JSONB = Set.of("merged_from", "missing_fields", "evidence", "remaining_blockers");

    /** Build and run an upsert from an ordered column map. The first column is the primary key. */
    private synchronized void upsert(String table, Map<String, Object> cols) {
        List<String> names = new ArrayList<>(cols.keySet());
        StringBuilder sql = new StringBuilder("INSERT INTO ").append(table).append(" (")
            .append(String.join(", ", names)).append(") VALUES (");
        for (int i = 0; i < names.size(); i++) {
            String n = names.get(i);
            sql.append(i > 0 ? ", " : "");
            if (JSONB.contains(n)) sql.append("CAST(? AS jsonb)");
            else if (n.equals("inquiry_date")) sql.append("CAST(? AS date)");
            else sql.append("?");
        }
        sql.append(") ON CONFLICT (").append(names.get(0)).append(") DO UPDATE SET ");
        for (int i = 1; i < names.size(); i++) {
            sql.append(i > 1 ? ", " : "").append(names.get(i)).append(" = EXCLUDED.").append(names.get(i));
        }
        try (PreparedStatement ps = conn().prepareStatement(sql.toString())) {
            for (int i = 0; i < names.size(); i++) {
                Object v = cols.get(names.get(i));
                if (JSONB.contains(names.get(i))) v = Json.write(v);
                ps.setObject(i + 1, v);
            }
            ps.executeUpdate();
        } catch (SQLException e) { throw new RuntimeException(e); }
    }

    private interface Row<T> { T map(ResultSet rs) throws SQLException; }

    private synchronized <T> List<T> query(String sql, Row<T> mapper, Object... params) {
        try (PreparedStatement ps = conn().prepareStatement(sql)) {
            for (int i = 0; i < params.length; i++) ps.setObject(i + 1, params[i]);
            try (ResultSet rs = ps.executeQuery()) {
                List<T> out = new ArrayList<>();
                while (rs.next()) out.add(mapper.map(rs));
                return out;
            }
        } catch (SQLException e) { throw new RuntimeException(e); }
    }

    private <T> T one(String sql, Row<T> mapper, Object... params) {
        List<T> l = query(sql, mapper, params);
        return l.isEmpty() ? null : l.get(0);
    }

    private synchronized void exec(String sql, Object... params) {
        try (PreparedStatement ps = conn().prepareStatement(sql)) {
            for (int i = 0; i < params.length; i++) ps.setObject(i + 1, params[i]);
            ps.executeUpdate();
        } catch (SQLException e) { throw new RuntimeException(e); }
    }

    private static Double dbl(ResultSet rs, String col) throws SQLException {
        BigDecimal b = rs.getBigDecimal(col);
        return b == null ? null : b.doubleValue();
    }

    private static <T> T json(ResultSet rs, String col, TypeReference<T> type) throws SQLException {
        try { return Json.MAPPER.readValue(rs.getString(col), type); }
        catch (IOException e) { throw new SQLException("bad json in " + col, e); }
    }

    private static final TypeReference<List<String>> LIST = new TypeReference<>() {};
    private static final TypeReference<LinkedHashMap<String, String>> MAP = new TypeReference<>() {};

    // ------------------------------------------------------------------ leads

    public void saveLead(Lead l) {
        Map<String, Object> c = new LinkedHashMap<>();
        c.put("id", l.id); c.put("name", l.name); c.put("email", l.email); c.put("country", l.country);
        c.put("raw_vehicle_interest", l.rawVehicleInterest); c.put("desired_make", l.desiredMake);
        c.put("desired_model", l.desiredModel); c.put("budget_amount", l.budgetAmount);
        c.put("budget_currency", l.budgetCurrency); c.put("blocker_type", l.blockerType);
        c.put("source_note", l.sourceNote); c.put("inquiry_date", l.inquiryDate);
        c.put("contact_permission", l.contactPermission); c.put("merged_from", l.mergedFrom);
        c.put("missing_fields", l.missingFields); c.put("evidence", l.evidence);
        c.put("analysis_source", l.analysisSource); c.put("analysis_warning", l.analysisWarning);
        upsert("leads", c);
    }

    private static Lead lead(ResultSet rs) throws SQLException {
        Lead l = new Lead();
        l.id = rs.getString("id"); l.name = rs.getString("name"); l.email = rs.getString("email");
        l.country = rs.getString("country"); l.rawVehicleInterest = rs.getString("raw_vehicle_interest");
        l.desiredMake = rs.getString("desired_make"); l.desiredModel = rs.getString("desired_model");
        l.budgetAmount = dbl(rs, "budget_amount"); l.budgetCurrency = rs.getString("budget_currency");
        l.blockerType = rs.getString("blocker_type"); l.sourceNote = rs.getString("source_note");
        l.inquiryDate = rs.getString("inquiry_date"); l.contactPermission = rs.getString("contact_permission");
        l.mergedFrom = json(rs, "merged_from", LIST); l.missingFields = json(rs, "missing_fields", LIST);
        l.evidence = json(rs, "evidence", MAP); l.analysisSource = rs.getString("analysis_source");
        l.analysisWarning = rs.getString("analysis_warning");
        return l;
    }

    public Lead getLead(String id) { return one("SELECT * FROM leads WHERE id = ?", PostgresStore::lead, id); }
    public List<Lead> listLeads() { return query("SELECT * FROM leads ORDER BY id", PostgresStore::lead); }

    // ------------------------------------------------------------------ vehicles

    public void saveVehicle(Vehicle v) {
        Map<String, Object> c = new LinkedHashMap<>();
        c.put("id", v.id); c.put("make", v.make); c.put("model", v.model); c.put("year", v.year);
        c.put("price_cad", v.priceCad); c.put("available", v.available); c.put("status", v.status); c.put("updated_at", v.updatedAt);
        upsert("vehicles", c);
    }

    private static Vehicle vehicle(ResultSet rs) throws SQLException {
        Vehicle v = new Vehicle();
        v.id = rs.getString("id"); v.make = rs.getString("make"); v.model = rs.getString("model");
        int year = rs.getInt("year"); v.year = rs.wasNull() ? null : year;
        v.priceCad = rs.getBigDecimal("price_cad").doubleValue(); v.available = rs.getBoolean("available");
        v.status = rs.getString("status");
        v.updatedAt = rs.getString("updated_at");
        return v;
    }

    public Vehicle getVehicle(String id) { return one("SELECT * FROM vehicles WHERE id = ?", PostgresStore::vehicle, id); }
    public List<Vehicle> listVehicles() { return query("SELECT * FROM vehicles ORDER BY make, model, id", PostgresStore::vehicle); }

    // ------------------------------------------------------------------ events

    public boolean eventExists(String id) { return one("SELECT 1 AS x FROM events WHERE id = ?", rs -> 1, id) != null; }

    public void saveEvent(Event e) {
        Map<String, Object> c = new LinkedHashMap<>();
        c.put("id", e.id); c.put("type", e.type); c.put("vehicle_id", e.vehicleId);
        c.put("old_value", e.oldValue); c.put("new_value", e.newValue); c.put("timestamp", e.timestamp);
        upsert("events", c);
    }

    public List<Event> listEvents() {
        return query("SELECT * FROM events ORDER BY timestamp", rs -> {
            Event e = new Event();
            e.id = rs.getString("id"); e.type = rs.getString("type"); e.vehicleId = rs.getString("vehicle_id");
            e.oldValue = rs.getString("old_value"); e.newValue = rs.getString("new_value"); e.timestamp = rs.getString("timestamp");
            return e;
        });
    }

    // ------------------------------------------------------------------ opportunities

    public void saveOpportunity(Opportunity o) {
        Map<String, Object> c = new LinkedHashMap<>();
        c.put("id", o.id); c.put("lead_id", o.leadId); c.put("vehicle_id", o.vehicleId); c.put("status", o.status);
        c.put("match_reason", o.matchReason); c.put("previous_blocker", o.previousBlocker); c.put("change", o.change);
        c.put("evidence", o.evidence); c.put("remaining_blockers", o.remainingBlockers);
        c.put("reference_price", o.referencePrice); c.put("reference_currency", o.referenceCurrency);
        c.put("draft_message", o.draftMessage); c.put("trigger_event_id", o.triggerEventId);
        c.put("created_at", o.createdAt); c.put("updated_at", o.updatedAt);
        c.put("manually_promoted", o.manuallyPromoted);
        upsert("opportunities", c);
    }

    private static Opportunity opp(ResultSet rs) throws SQLException {
        Opportunity o = new Opportunity();
        o.id = rs.getString("id"); o.leadId = rs.getString("lead_id"); o.vehicleId = rs.getString("vehicle_id");
        o.status = rs.getString("status"); o.matchReason = rs.getString("match_reason");
        o.previousBlocker = rs.getString("previous_blocker"); o.change = rs.getString("change");
        o.evidence = json(rs, "evidence", MAP); o.remainingBlockers = json(rs, "remaining_blockers", LIST);
        o.referencePrice = dbl(rs, "reference_price"); o.referenceCurrency = rs.getString("reference_currency");
        o.draftMessage = rs.getString("draft_message"); o.triggerEventId = rs.getString("trigger_event_id");
        o.createdAt = rs.getString("created_at"); o.updatedAt = rs.getString("updated_at");
        o.manuallyPromoted = rs.getBoolean("manually_promoted");
        return o;
    }

    public Opportunity getOpportunity(String id) { return one("SELECT * FROM opportunities WHERE id = ?", PostgresStore::opp, id); }

    public Opportunity findOpportunity(String leadId, String vehicleId, String blocker) {
        return one("SELECT * FROM opportunities WHERE lead_id = ? AND vehicle_id = ? AND COALESCE(previous_blocker, '') = ?",
            PostgresStore::opp, leadId, vehicleId, blocker == null ? "" : blocker);
    }

    public List<Opportunity> listOpportunities() { return query("SELECT * FROM opportunities ORDER BY updated_at DESC", PostgresStore::opp); }

    /** The task goes with it: tasks.opportunity_id is ON DELETE CASCADE. */
    public void deleteOpportunity(String id) { exec("DELETE FROM opportunities WHERE id = ?", id); }

    public void suppressMatch(String leadId, String vehicleId, String blocker) {
        exec("INSERT INTO dismissed_matches (lead_id, vehicle_id, previous_blocker, dismissed_at) VALUES (?, ?, ?, ?) ON CONFLICT DO NOTHING",
            leadId, vehicleId, blocker == null ? "" : blocker, Instant.now().toString());
    }

    public boolean isMatchSuppressed(String leadId, String vehicleId, String blocker) {
        return one("SELECT 1 AS found FROM dismissed_matches WHERE lead_id = ? AND vehicle_id = ? AND previous_blocker = ?",
            rs -> rs.getInt("found"), leadId, vehicleId, blocker == null ? "" : blocker) != null;
    }

    // ------------------------------------------------------------------ tasks

    public void saveTask(Task t) {
        Map<String, Object> c = new LinkedHashMap<>();
        c.put("id", t.id); c.put("opportunity_id", t.opportunityId); c.put("action", t.action); c.put("status", t.status);
        c.put("outreach", t.outreach); c.put("created_at", t.createdAt); c.put("approved_at", t.approvedAt);
        upsert("tasks", c);
    }

    private static Task task(ResultSet rs) throws SQLException {
        Task t = new Task();
        t.id = rs.getString("id"); t.opportunityId = rs.getString("opportunity_id"); t.action = rs.getString("action");
        t.status = rs.getString("status"); t.outreach = rs.getString("outreach");
        t.createdAt = rs.getString("created_at"); t.approvedAt = rs.getString("approved_at");
        return t;
    }

    public Task getTask(String id) { return one("SELECT * FROM tasks WHERE id = ?", PostgresStore::task, id); }
    public Task findTaskForOpportunity(String oppId) { return one("SELECT * FROM tasks WHERE opportunity_id = ?", PostgresStore::task, oppId); }
    public List<Task> listTasks() { return query("SELECT * FROM tasks ORDER BY created_at", PostgresStore::task); }

    // ------------------------------------------------------------------ settings + activity

    public String getSetting(String key) { return one("SELECT value FROM settings WHERE key = ?", rs -> rs.getString("value"), key); }

    public void setSetting(String key, String value) {
        exec("INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value", key, value);
    }

    public void log(String message) { exec("INSERT INTO activity (at, message) VALUES (?, ?)", Instant.now().toString(), message); }

    public List<Activity> recentActivity(int limit) {
        return query("SELECT at, message FROM activity ORDER BY id DESC LIMIT ?", rs -> {
            Activity a = new Activity(); a.at = rs.getString("at"); a.message = rs.getString("message"); return a;
        }, limit);
    }

    public void clearAll() {
        exec("TRUNCATE tasks, opportunities, dismissed_matches, events, leads, vehicles, settings, activity RESTART IDENTITY CASCADE");
    }
}

package com.borderiq;

import com.borderiq.Models.Activity;
import com.borderiq.Models.Event;
import com.borderiq.Models.Lead;
import com.borderiq.Models.Opportunity;
import com.borderiq.Models.Task;
import com.borderiq.Models.Vehicle;

import java.time.Instant;
import java.util.ArrayList;
import java.util.Collections;
import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.HashSet;
import java.util.Set;

/**
 * In-memory Store. Objects are copied in and out (via JSON) so it behaves like
 * a real database: changing an object you got back does nothing until you save it.
 */
public class MemoryStore implements Store {
    private final Map<String, Lead> leads = new LinkedHashMap<>();
    private final Map<String, Vehicle> vehicles = new LinkedHashMap<>();
    private final Map<String, Event> events = new LinkedHashMap<>();
    private final Map<String, Opportunity> opps = new LinkedHashMap<>();
    private final Map<String, Task> tasks = new LinkedHashMap<>();
    private final Set<String> dismissedMatches = new HashSet<>();
    private final Map<String, String> settings = new HashMap<>();
    private final List<Activity> activity = new ArrayList<>();

    private static <T> T copy(T o) {
        if (o == null) return null;
        @SuppressWarnings("unchecked") Class<T> c = (Class<T>) o.getClass();
        return Json.read(Json.write(o), c);
    }
    private static <T> List<T> copyAll(Iterable<T> it) { List<T> out = new ArrayList<>(); it.forEach(x -> out.add(copy(x))); return out; }

    public synchronized void saveLead(Lead l) { leads.put(l.id, copy(l)); }
    public synchronized Lead getLead(String id) { return copy(leads.get(id)); }
    public synchronized List<Lead> listLeads() { return copyAll(leads.values()); }

    public synchronized void saveVehicle(Vehicle v) { vehicles.put(v.id, copy(v)); }
    public synchronized Vehicle getVehicle(String id) { return copy(vehicles.get(id)); }
    public synchronized List<Vehicle> listVehicles() { return copyAll(vehicles.values()); }

    public synchronized boolean eventExists(String id) { return events.containsKey(id); }
    public synchronized void saveEvent(Event e) { Event c = copy(e); c.vehicle = null; events.put(e.id, c); }
    public synchronized List<Event> listEvents() { return copyAll(events.values()); }

    public synchronized void saveOpportunity(Opportunity o) { opps.put(o.id, copy(o)); }
    public synchronized Opportunity getOpportunity(String id) { return copy(opps.get(id)); }
    public synchronized Opportunity findOpportunity(String leadId, String vehicleId, String blocker) {
        for (Opportunity o : opps.values()) {
            if (o.leadId.equals(leadId) && o.vehicleId.equals(vehicleId) && Objects.equals(o.previousBlocker, blocker)) return copy(o);
        }
        return null;
    }
    public synchronized List<Opportunity> listOpportunities() { return copyAll(opps.values()); }
    public synchronized void deleteOpportunity(String id) {
        opps.remove(id);
        tasks.values().removeIf(t -> id.equals(t.opportunityId));   // a task never outlives its opportunity
    }
    private static String matchKey(String leadId, String vehicleId, String blocker) {
        return leadId + "|" + vehicleId + "|" + (blocker == null ? "" : blocker);
    }
    public synchronized void suppressMatch(String leadId, String vehicleId, String blocker) { dismissedMatches.add(matchKey(leadId, vehicleId, blocker)); }
    public synchronized boolean isMatchSuppressed(String leadId, String vehicleId, String blocker) { return dismissedMatches.contains(matchKey(leadId, vehicleId, blocker)); }

    public synchronized void saveTask(Task t) { tasks.put(t.id, copy(t)); }
    public synchronized Task getTask(String id) { return copy(tasks.get(id)); }
    public synchronized Task findTaskForOpportunity(String oppId) {
        for (Task t : tasks.values()) if (t.opportunityId.equals(oppId)) return copy(t);
        return null;
    }
    public synchronized List<Task> listTasks() { return copyAll(tasks.values()); }

    public synchronized String getSetting(String key) { return settings.get(key); }
    public synchronized void setSetting(String key, String value) { settings.put(key, value); }

    public synchronized void log(String message) {
        Activity a = new Activity(); a.at = Instant.now().toString(); a.message = message;
        activity.add(a);
    }
    public synchronized List<Activity> recentActivity(int limit) {
        List<Activity> out = new ArrayList<>(activity);
        Collections.reverse(out);
        return out.subList(0, Math.min(limit, out.size()));
    }

    public synchronized void clearAll() {
        leads.clear(); vehicles.clear(); events.clear(); opps.clear(); tasks.clear(); dismissedMatches.clear(); settings.clear(); activity.clear();
    }
}

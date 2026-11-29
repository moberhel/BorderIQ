package com.borderiq;

import com.borderiq.Models.Activity;
import com.borderiq.Models.Event;
import com.borderiq.Models.Lead;
import com.borderiq.Models.Opportunity;
import com.borderiq.Models.Task;
import com.borderiq.Models.Vehicle;

import java.util.List;

/**
 * Everything the app saves. Two implementations:
 *   PostgresStore - the real one (STORE=postgres, default)
 *   MemoryStore   - for unit tests and for running without a database (STORE=memory)
 * "save" always means insert-or-update by id.
 */
public interface Store {
    void saveLead(Lead l);
    Lead getLead(String id);
    List<Lead> listLeads();

    void saveVehicle(Vehicle v);
    Vehicle getVehicle(String id);
    List<Vehicle> listVehicles();

    boolean eventExists(String id);
    void saveEvent(Event e);
    List<Event> listEvents();

    void saveOpportunity(Opportunity o);
    Opportunity getOpportunity(String id);
    /** The one opportunity for this lead + vehicle + blocker combination, or null. */
    Opportunity findOpportunity(String leadId, String vehicleId, String previousBlocker);
    List<Opportunity> listOpportunities();
    /** Permanently removes the opportunity and its task. */
    void deleteOpportunity(String id);
    /**
     * Remembers that a rep dismissed this lead + vehicle + blocker match, so later events and
     * re-analysis do not bring it back. It is only a key: it is never listed or shown anywhere.
     */
    void suppressMatch(String leadId, String vehicleId, String previousBlocker);
    boolean isMatchSuppressed(String leadId, String vehicleId, String previousBlocker);

    void saveTask(Task t);
    Task getTask(String id);
    Task findTaskForOpportunity(String opportunityId);
    List<Task> listTasks();

    String getSetting(String key);
    void setSetting(String key, String value);

    void log(String message);
    List<Activity> recentActivity(int limit);

    /** Delete everything. The service re-seeds inventory afterwards. */
    void clearAll();
}

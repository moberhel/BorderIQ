package com.borderiq;

import com.borderiq.Models.Event;
import com.borderiq.Models.ImportResult;
import com.borderiq.Models.Lead;
import com.borderiq.Models.Opportunity;
import com.borderiq.Models.Task;
import com.borderiq.Models.Vehicle;
import org.junit.Before;
import org.junit.Test;

import java.util.List;
import java.util.Map;

import static org.junit.Assert.*;

/**
 * The acceptance tests from spec page 09, plus the primary demo (Michael, Seattle).
 * Runs with the in-memory store and the offline rule-based reader, so no database or API key is needed.
 * Run: mvn test
 */
public class AcceptanceTest {

    private MemoryStore store;
    private RecoveryService svc;

    @Before
    public void setUp() {
        store = new MemoryStore();
        svc = new RecoveryService(store, new NoteAnalyzer(null, "none"));
    }

    private ImportResult importAndAnalyzeAll() {
        ImportResult r = svc.importCsv(RecoveryService.resource("/fixtures/legacy_crm.csv"));
        for (Lead l : svc.leads()) svc.analyze(l.id, null);
        return r;
    }

    private static Event gt3rsArrival(String id) {
        Event e = new Event();
        e.id = id;
        e.type = "inventory.added";
        e.vehicleId = "veh-gt3rs-01";
        e.vehicle = new Vehicle();
        e.vehicle.make = "Porsche";
        e.vehicle.model = "911 GT3 RS";
        e.vehicle.priceCad = 300_000;
        return e;
    }

    private List<Opportunity> oppsFor(String leadId) {
        return store.listOpportunities().stream().filter(o -> o.leadId.equals(leadId)).toList();
    }

    // ---------------------------------------------------------------- import

    @Test
    public void malformedRowsAreRejectedWithReadableErrors() {
        ImportResult r = svc.importCsv(RecoveryService.resource("/fixtures/legacy_crm.csv"));
        assertEquals(3, r.rejected.size());
        assertTrue(r.rejected.stream().anyMatch(x -> "1005".equals(x.leadId) && x.error.contains("not a real date")));
        assertTrue(r.rejected.stream().anyMatch(x -> x.error.contains("quotes")));
        assertTrue(r.rejected.stream().anyMatch(x -> x.error.contains("lead_id is required")));
    }

    @Test
    public void confirmedDuplicateDoesNotCreateTwoCustomers() {
        ImportResult r = svc.importCsv(RecoveryService.resource("/fixtures/legacy_crm.csv"));
        long michaels = r.leads.stream().filter(l -> "michael.reyes@example.com".equals(l.email)).count();
        assertEquals(1, michaels);
        Lead m = store.getLead("1001");
        assertEquals(List.of("1002"), m.mergedFrom);
        assertTrue("both original notes are kept", m.sourceNote.contains("Shark Blue") && m.sourceNote.contains("USD $235,000"));
        assertEquals("Porsche", m.desiredMake);
        assertEquals("911 GT3 RS", m.desiredModel);
    }

    @Test
    public void sameNameWithoutEmailIsOnlyAPossibleDuplicate() {
        ImportResult r = svc.importCsv(RecoveryService.resource("/fixtures/legacy_crm.csv"));
        assertNotNull(store.getLead("1010"));
        assertNotNull(store.getLead("1011"));
        assertTrue(r.duplicates.stream().anyMatch(d -> "1011".equals(d.leadId) && !d.confirmed));
    }

    @Test
    public void missingBudgetAndUnknownConsentStayUnknown() {
        importAndAnalyzeAll();
        Lead daniel = store.getLead("1004");
        assertNull(daniel.budgetAmount);
        assertNull(daniel.budgetCurrency);
        assertEquals("unknown", daniel.contactPermission);
        assertTrue(daniel.missingFields.contains("budget"));
    }

    // ---------------------------------------------------------------- AI output validation

    @Test
    public void aiClaimsWithoutQuotesAreThrownAway() {
        String note = "I want a Porsche 911 GT3 RS. My vehicle budget is USD $235,000, but you do not have one available.";
        Map<String, Object> hallucinated = Map.of(
            "desired_make", "Porsche", "desired_model", "911 GT3 RS",
            "budget_amount", 500000, "budget_currency", "USD", "blocker_type", "price",
            "evidence", Map.of("vehicle", "Porsche 911 GT3 RS", "budget", "USD $235,000", "blocker", "it was too expensive"));
        Models.Analysis a = NoteAnalyzer.validate(hallucinated, note, null);
        assertEquals("911 GT3 RS", a.desiredModel);
        assertNull("budget number not in its quote", a.budgetAmount);
        assertNull("blocker quote not in note", a.blockerType);
        assertEquals(2, a.discarded.size());
    }

    @Test
    public void ruleReaderExtractsMichael() {
        importAndAnalyzeAll();
        Lead m = store.getLead("1001");
        assertEquals(Double.valueOf(235_000), m.budgetAmount);
        assertEquals("USD", m.budgetCurrency);
        assertEquals("unavailable", m.blockerType);
        assertTrue(m.evidence.get("blocker").contains("do not have one available"));
        assertEquals("rules_fallback", m.analysisSource);
    }

    // ---------------------------------------------------------------- matching + events

    @Test
    public void primaryDemoMichaelCreatesExactlyOneReviewOpportunityAndTask() {
        importAndAnalyzeAll();
        assertTrue("no GT3 RS in stock at baseline", oppsFor("1001").isEmpty());

        RecoveryService.EventResult res = svc.handleEvent(gt3rsArrival("evt-demo-gt3rs"));
        List<Opportunity> opps = oppsFor("1001");
        assertEquals(1, opps.size());
        Opportunity o = opps.get(0);
        assertEquals("review_ready", o.status);
        assertEquals("unavailable", o.previousBlocker);
        assertEquals("evt-demo-gt3rs", o.triggerEventId);
        assertEquals(218_978.10, o.referencePrice, 0.01); // 300,000 / 1.37
        assertTrue(o.evidence.get("blocker").contains("do not have one available"));
        assertTrue(res.changed.stream().anyMatch(x -> x.id.equals(o.id)));
        assertEquals(1, store.listTasks().stream().filter(t -> t.opportunityId.equals(o.id)).count());
    }

    @Test
    public void replayingTheSameEventIsSafe() {
        importAndAnalyzeAll();
        svc.handleEvent(gt3rsArrival("evt-demo-gt3rs"));
        int opps = store.listOpportunities().size(), tasks = store.listTasks().size();
        RecoveryService.EventResult again = svc.handleEvent(gt3rsArrival("evt-demo-gt3rs"));
        assertTrue(again.duplicate);
        assertEquals(opps, store.listOpportunities().size());
        assertEquals(tasks, store.listTasks().size());
    }

    @Test
    public void wrongModelDoesNotQualify() {
        importAndAnalyzeAll();
        Event e = gt3rsArrival("evt-turbo");
        e.vehicleId = "veh-turbo-02";
        e.vehicle.model = "911 Turbo S";
        svc.handleEvent(e);
        assertTrue(oppsFor("1001").isEmpty());
    }

    @Test
    public void unavailableInventoryDoesNotQualify() {
        importAndAnalyzeAll();
        // Daniel wants a 296 GTB; the only one (veh-008) is not available.
        assertTrue(oppsFor("1004").isEmpty());
    }

    @Test
    public void priceDropRevivesPriceBlockedLead() {
        importAndAnalyzeAll();
        Opportunity before = oppsFor("1003").get(0);
        assertEquals("dormant", before.status); // CAD 330k = USD ~240.9k > 225k budget

        Event drop = new Event();
        drop.id = "evt-urus-drop"; drop.type = "vehicle.price_changed"; drop.vehicleId = "veh-002"; drop.newValue = "305000";
        svc.handleEvent(drop);

        List<Opportunity> after = oppsFor("1003");
        assertEquals(1, after.size());
        assertEquals("review_ready", after.get(0).status);
        assertEquals("evt-urus-drop", after.get(0).triggerEventId);
    }

    @Test
    public void approvalNeverContactsWithoutConsent() {
        importAndAnalyzeAll();
        svc.handleEvent(gt3rsArrival("evt-demo-gt3rs"));
        Task t = store.listTasks().get(0);
        @SuppressWarnings("unchecked")
        Task approved = (Task) svc.approveTask(t.id).get("task");
        assertEquals("approved", approved.status);
        assertEquals("simulated_queued", approved.outreach); // Michael said yes
        assertThrows(ApiException.class, () -> svc.approveTask(t.id)); // cannot approve twice
    }

    @Test
    public void resetReturnsToBaseline() {
        importAndAnalyzeAll();
        svc.handleEvent(gt3rsArrival("evt-demo-gt3rs"));
        svc.reset();
        assertTrue(store.listLeads().isEmpty());
        assertTrue(store.listOpportunities().isEmpty());
        assertEquals(8, store.listVehicles().size());
        assertFalse(store.eventExists("evt-demo-gt3rs"));
    }
}

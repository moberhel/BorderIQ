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
 * The test CSV files are in backend/src/test/resources/fixtures/.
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

    private static Event reservedVehicleArrival(String id, String vehicleId) {
        Event e = new Event();
        e.id = id;
        e.type = "inventory.added";
        e.vehicleId = vehicleId;
        return e;
    }

    private List<Opportunity> oppsFor(String leadId) {
        return store.listOpportunities().stream().filter(o -> o.leadId.equals(leadId)).toList();
    }

    @Test
    public void apiBearerValidationRejectsMissingWrongAndNonBearerCredentials() {
        String token = "a".repeat(64);
        assertTrue(App.validBearer("Bearer " + token, token));
        assertTrue(App.validBearer("bearer " + token, token));
        assertFalse(App.validBearer(null, token));
        assertFalse(App.validBearer("Basic " + token, token));
        assertFalse(App.validBearer("Bearer " + "b".repeat(64), token));
        assertFalse(App.validBearer("Bearer ", token));
    }

    @Test
    public void invalidJsonErrorsDoNotExposeParserDetails() {
        ApiException error = assertThrows(ApiException.class, () -> Json.read("{", String.class));
        assertEquals(400, error.status);
        assertEquals("Invalid JSON request.", error.getMessage());
    }

    // ---------------------------------------------------------------- import

    @Test
    public void malformedRowsAreRejectedWithReadableErrors() {
        String csv = String.join("\n", String.join(",", LegacyImporter.COLUMNS),
            "lead-001,Bad date,bad-date@example.com,USA,Ford GT,Asked about a Ford GT,2025-13-40,permitted",
            "lead-002,Comma,comma@example.com,USA,McLaren 720S,Liked it, wants orange,2026-01-02,permitted",
            ",Missing ID,missing@example.com,USA,Ford GT,,2026-01-03,prohibited");
        ImportResult r = svc.importCsv(csv);
        assertEquals(3, r.rejected.size());
        assertTrue(r.rejected.stream().anyMatch(x -> "lead-001".equals(x.leadId) && x.error.contains("not a real date")));
        assertTrue(r.rejected.stream().anyMatch(x -> x.error.contains("quotes")));
        assertTrue(r.rejected.stream().anyMatch(x -> x.error.contains("lead_id is required")));
    }

    @Test
    public void rejectedRowsRetainCsvEscapingAndSummaryCounts() {
        String csv = String.join("\n", String.join(",", LegacyImporter.COLUMNS),
            "lead-001,Person,person@example.com,USA,Ford GT,\"Likes, \"\"blue\"\"\",2025-13-40,permitted",
            "lead-002,Another,another@example.com,USA,Ford GT,,2026-01-01,permitted");
        ImportResult result = svc.importCsv(csv);

        assertEquals(Integer.valueOf(2), result.summary.get("total_rows"));
        assertEquals(Integer.valueOf(1), result.summary.get("accepted"));
        assertEquals(Integer.valueOf(1), result.summary.get("rejected"));
        assertEquals(1, result.leads.size());
        assertEquals("lead-001,Person,person@example.com,USA,Ford GT,\"Likes, \"\"blue\"\"\",2025-13-40,permitted",
            result.rejected.get(0).raw);
        assertEquals(2, result.rejected.get(0).row);
        assertTrue(result.rejected.get(0).error.contains("not a real date"));
    }

    @Test
    public void charactersAfterClosedQuotedFieldAreRejected() {
        ApiException error = assertThrows(ApiException.class,
            () -> svc.importCsv(String.join("\n", String.join(",", LegacyImporter.COLUMNS),
                "lead-1,Person,person@example.com,USA,Porsche,\"note\"extra,2026-01-01,permitted")));
        assertTrue(error.getMessage().contains("after a quoted field"));
    }

    @Test
    public void duplicateHeaderColumnsAreRejected() {
        String csv = "lead_id,name,email,country,vehicle_interest,notes,inquiry_date,contact_permission,lead_id\n"
            + "lead-001,Michael,michael@example.com,USA,Porsche,,2026-01-01,permitted,extra";
        ApiException error = assertThrows(ApiException.class, () -> svc.importCsv(csv));
        assertTrue(error.getMessage().contains("duplicate column"));
    }

    @Test
    public void unexpectedQuotesInUnquotedFieldsAreRejected() {
        ApiException error = assertThrows(ApiException.class,
            () -> svc.importCsv(String.join("\n", String.join(",", LegacyImporter.COLUMNS),
                "lead-1,Mi\"chael,michael@example.com,USA,Porsche,,2026-01-01,permitted")));
        assertTrue(error.getMessage().contains("unexpected quote"));
    }

    @Test
    public void malformedCsvQuotesReturnAReadableApiError() {
        String csv = String.join("\n", String.join(",", LegacyImporter.COLUMNS),
            "lead-001,\"Jordan Lee,USA,Porsche GT3RS,,2026-01-01,permitted");

        ApiException error = assertThrows(ApiException.class, () -> svc.importCsv(csv));
        assertEquals(400, error.status);
        assertTrue(error.getMessage().contains("Could not read the CSV"));
        assertTrue(error.getMessage().contains("quote"));
    }

    @Test
    public void duplicateEmailMergesCaseInsensitively() {
        String csv = String.join("\n", String.join(",", LegacyImporter.COLUMNS),
            "lead-a,Jordan Lee,Jordan@example.com,Canada,Porsche GT3RS,,2026-01-01,permitted",
            "lead-b,Jordan Lee,jordan@example.COM,Canada,Porsche GT3RS,,2026-01-02,unknown");

        ImportResult r = svc.importCsv(csv);

        assertEquals(1, store.listLeads().size());
        Lead kept = store.getLead("lead-a");
        assertNotNull(kept);
        assertTrue(kept.mergedFrom.contains("lead-b"));
        assertEquals("permitted", kept.contactPermission);
        assertTrue(r.duplicates.stream().anyMatch(d ->
            d.confirmed && "lead-b".equals(d.leadId) && "lead-a".equals(d.mergedInto)
                && "same email".equals(d.reason)));
        assertEquals(Integer.valueOf(1), r.summary.get("duplicates_merged"));
    }

    @Test
    public void duplicateLeadIdMergesIntoTheExistingCustomer() {
        String csv = String.join("\n", String.join(",", LegacyImporter.COLUMNS),
            "lead-001,Jordan Lee,jordan@example.com,Canada,Porsche GT3RS,First note,2026-01-01,unknown",
            "lead-001,Jordan Lee,second@example.com,USA,Ford GT,Second note,2026-02-01,permitted");

        ImportResult r = svc.importCsv(csv);

        assertEquals(1, store.listLeads().size());
        Lead kept = store.getLead("lead-001");
        assertEquals("jordan@example.com", kept.email);
        assertEquals("Canada", kept.country);
        assertEquals("Porsche", kept.desiredMake);
        assertEquals("permitted", kept.contactPermission);
        assertTrue(kept.sourceNote.contains("First note"));
        assertTrue(kept.sourceNote.contains("Second note"));
        assertTrue(r.duplicates.stream().anyMatch(d ->
            d.confirmed && "lead-001".equals(d.leadId) && "same lead_id".equals(d.reason)));
        assertEquals(Integer.valueOf(1), r.summary.get("duplicates_merged"));
    }

    @Test
    public void sameNameWithDifferentEmailsAreKeptAsSeparateCustomers() {
        String csv = String.join("\n", String.join(",", LegacyImporter.COLUMNS),
            "lead-a,Jordan Lee,jordan-a@example.com,Canada,Porsche GT3RS,,2026-01-01,unknown",
            "lead-b,Jordan Lee,jordan-b@example.com,Canada,Porsche GT3RS,,2026-01-01,unknown");

        ImportResult r = svc.importCsv(csv);

        assertEquals(2, store.listLeads().size());
        assertNotNull(store.getLead("lead-a"));
        assertNotNull(store.getLead("lead-b"));
        assertTrue(r.duplicates.stream().noneMatch(d -> d.confirmed));
        assertTrue(r.duplicates.stream().anyMatch(d ->
            "lead-b".equals(d.leadId) && !d.confirmed && d.reason.contains("Same name")));
    }

    @Test
    public void impossibleDateIsRejectedWithoutAStoredLead() {
        String csv = String.join("\n", String.join(",", LegacyImporter.COLUMNS),
            "lead-impossible,Date Test,date@example.com,USA,Porsche GT3RS,,2026-02-30,permitted");

        ImportResult r = svc.importCsv(csv);

        assertEquals(1, r.rejected.size());
        assertEquals("lead-impossible", r.rejected.get(0).leadId);
        assertTrue(r.rejected.get(0).error.contains("not a real date"));
        assertNull(store.getLead("lead-impossible"));
    }

    @Test
    public void missingNameAndEmailAreRejectedAsMissingIdentity() {
        String csv = String.join("\n", String.join(",", LegacyImporter.COLUMNS),
            "lead-no-name-email,, ,USA,Porsche GT3RS,,2026-01-01,permitted");

        ImportResult r = svc.importCsv(csv);

        assertEquals(1, r.rejected.size());
        assertEquals("lead-no-name-email", r.rejected.get(0).leadId);
        assertTrue(r.rejected.get(0).error.contains("name or an email"));
        assertNull(store.getLead("lead-no-name-email"));
    }

    @Test
    public void unknownContactPermissionRemainsUnknown() {
        String csv = String.join("\n", String.join(",", LegacyImporter.COLUMNS),
            "lead-blank,Blank Permission,blank@example.com,US,,,2026-01-01,",
            "lead-explicit,Explicit Unknown,explicit@example.com,US,,,2026-01-01,unknown",
            "lead-question,Question Permission,question@example.com,US,,,2026-01-01,?");

        ImportResult r = svc.importCsv(csv);

        assertEquals(0, r.rejected.size());
        assertEquals("unknown", store.getLead("lead-blank").contactPermission);
        assertEquals("unknown", store.getLead("lead-explicit").contactPermission);
        assertEquals("unknown", store.getLead("lead-question").contactPermission);
        assertEquals(Integer.valueOf(3), r.summary.get("customers"));
    }

    @Test
    public void confirmedDuplicateDoesNotCreateTwoCustomers() {
        assertTrue(store.listLeads().isEmpty());
        ImportResult r = svc.importCsv(RecoveryService.resource("/fixtures/legacy_crm.csv"));
        assertEquals(Integer.valueOf(100), r.summary.get("total_rows"));
        assertEquals(Integer.valueOf(91), r.summary.get("customers"));
        assertEquals(Integer.valueOf(9), r.summary.get("duplicates_merged"));
        assertEquals(Integer.valueOf(0), r.summary.get("possible_duplicates"));
        assertEquals(91, store.listLeads().size());
    }

    @Test
    public void sameNameWithoutEmailIsOnlyAPossibleDuplicate() {
        String csv = String.join("\n", String.join(",", LegacyImporter.COLUMNS),
            "lead-a,Jordan Lee,,Canada,,,,unknown", "lead-b,Jordan Lee,,Canada,,,,unknown");
        ImportResult r = svc.importCsv(csv);
        assertNotNull(store.getLead("lead-a"));
        assertNotNull(store.getLead("lead-b"));
        assertTrue(r.duplicates.stream().anyMatch(d -> "lead-b".equals(d.leadId) && !d.confirmed));
    }

    @Test
    public void mergedLeadIdsRemainAliasesForLaterRows() {
        String csv = String.join("\n", String.join(",", LegacyImporter.COLUMNS),
            "lead-a,Person,shared@example.com,US,,first note,2026-01-01,unknown",
            "lead-b,Person,shared@example.com,US,,second note,2026-01-02,unknown",
            "lead-b,Person,updated@example.com,US,,third note,2026-01-03,unknown");

        ImportResult result = svc.importCsv(csv);
        assertEquals(1, result.leads.size());
        assertEquals(Integer.valueOf(2), result.summary.get("duplicates_merged"));
        assertEquals("lead-a", result.leads.get(0).id);
        assertTrue(result.leads.get(0).mergedFrom.contains("lead-b"));
        assertTrue(result.leads.get(0).sourceNote.contains("third note"));
    }

    @Test
    public void starterFixtureContainsTenRows() {
        ImportResult r = svc.importCsv(RecoveryService.resource("/fixtures/legacy_crm_sample.csv"));
        assertEquals(Integer.valueOf(10), r.summary.get("total_rows"));
    }

    @Test
    public void demoPermissionValuesMapWithoutWeakeningConsent() {
        String csv = String.join("\n",
            String.join(",", LegacyImporter.COLUMNS),
            "lead-001,Allowed,allowed@example.com,USA,Porsche GT3RS,,2026-01-01,permitted",
            "lead-002,Blocked,blocked@example.com,USA,Porsche GT3RS,,2026-01-01,prohibited",
            "lead-003,Unknown,unknown@example.com,USA,Porsche GT3RS,,2026-01-01,unknown");

        svc.importCsv(csv);

        assertEquals("permitted", store.getLead("lead-001").contactPermission);
        assertEquals("prohibited", store.getLead("lead-002").contactPermission);
        assertEquals("unknown", store.getLead("lead-003").contactPermission);
    }

    @Test
    public void permissionValuesNormalizeToPermittedAndProhibited() {
        String csv = String.join("\n", String.join(",", LegacyImporter.COLUMNS),
            "lead-permitted,Permitted,permitted@example.com,US,,,2026-01-01,permitted",
            "lead-prohibited,Prohibited,prohibited@example.com,US,,,2026-01-01,prohibited",
            "lead-legacy-yes,Legacy yes,legacy-yes@example.com,US,,,2026-01-01,yes",
            "lead-legacy-no,Legacy no,legacy-no@example.com,US,,,2026-01-01,no");

        ImportResult result = svc.importCsv(csv);
        assertEquals("Rejected rows: " + result.rejected.stream().map(row -> row.error).toList(), 4, result.leads.size());

        assertEquals("permitted", store.getLead("lead-permitted").contactPermission);
        assertEquals("prohibited", store.getLead("lead-prohibited").contactPermission);
        assertEquals("permitted", store.getLead("lead-legacy-yes").contactPermission);
        assertEquals("prohibited", store.getLead("lead-legacy-no").contactPermission);
    }

    @Test
    public void permissionAliasesAndUnknownValuesNormalizeSafely() {
        String csv = String.join("\n", String.join(",", LegacyImporter.COLUMNS),
            "lead-allow,Allow,allow@example.com,US,,,2026-01-01, Allowed ",
            "lead-deny,Deny,deny@example.com,US,,,2026-01-01,Do Not Contact",
            "lead-unknown,Unknown,unknown@example.com,US,,,2026-01-01,Not Known");

        ImportResult result = svc.importCsv(csv);
        assertEquals(0, result.rejected.size());
        assertEquals("permitted", store.getLead("lead-allow").contactPermission);
        assertEquals("prohibited", store.getLead("lead-deny").contactPermission);
        assertEquals("unknown", store.getLead("lead-unknown").contactPermission);
    }

    @Test
    public void importerNormalizesFieldsButPreservesNoteTextExactly() {
        String note = "  Original note with surrounding spaces.  ";
        String csv = String.join("\n", String.join(",", LegacyImporter.COLUMNS),
            " lead-space ,  Person Name  , PERSON@EXAMPLE.COM ,  USA  , Porsche GT3RS ,\"" + note
                + "\",2026-01-01, permitted ");

        ImportResult result = svc.importCsv(csv);
        Lead lead = result.leads.get(0);

        assertEquals("lead-space", lead.id);
        assertEquals("Person Name", lead.name);
        assertEquals("person@example.com", lead.email);
        assertEquals("USA", lead.country);
        assertEquals(note, lead.sourceNote);
        assertEquals("permitted", lead.contactPermission);
    }

    @Test
    public void duplicatePermissionConflictDefaultsToProhibited() {
        String csv = String.join("\n", String.join(",", LegacyImporter.COLUMNS),
            "lead-a,Person,person@example.com,US,,,2026-01-01,permitted",
            "lead-a,Person,person@example.com,US,,,2026-01-02,prohibited");

        ImportResult result = svc.importCsv(csv);
        assertEquals(1, result.leads.size());
        assertEquals("prohibited", store.getLead("lead-a").contactPermission);
    }

    @Test
    public void missingBudgetAndUnknownConsentStayUnknown() {
        importAndAnalyzeAll();
        Lead casey = store.getLead("lead-008");
        assertNull(casey.budgetAmount);
        assertNull(casey.budgetCurrency);
        assertEquals("unknown", casey.contactPermission);
        assertTrue(casey.missingFields.contains("budget"));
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
        svc.importCsv(RecoveryService.resource("/fixtures/legacy_crm.csv"));
        svc.analyze("lead-001", null);
        Lead m = store.getLead("lead-001");
        assertEquals(Double.valueOf(250_000), m.budgetAmount);
        assertEquals("USD", m.budgetCurrency);
        assertEquals("unavailable", m.blockerType);
        assertTrue(m.evidence.get("blocker").contains("None available"));
        assertEquals("rules_fallback", m.analysisSource);
    }

    // ---------------------------------------------------------------- matching + events

    @Test
    public void primaryDemoMichaelCreatesExactlyOneReviewOpportunityAndTask() {
        importAndAnalyzeAll();
        assertTrue("the GT3 RS is reserved at baseline", oppsFor("lead-001").isEmpty());

        RecoveryService.EventResult res = svc.handleEvent(reservedVehicleArrival("evt-001", "veh-001"));
        List<Opportunity> opps = oppsFor("lead-001");
        assertEquals(1, opps.size());
        Opportunity o = opps.get(0);
        assertEquals("review_ready", o.status);
        assertEquals("unavailable", o.previousBlocker);
        assertEquals("evt-001", o.triggerEventId);
        assertEquals(244_370.37, o.referencePrice, 0.01); // 329,900 / 1.35
        assertTrue(o.evidence.get("blocker").contains("None available"));
        assertTrue(res.changed.stream().anyMatch(x -> x.id.equals(o.id)));
        assertEquals(1, store.listTasks().stream().filter(t -> t.opportunityId.equals(o.id)).count());
    }

    @Test
    public void replayingTheSameEventIsSafe() {
        importAndAnalyzeAll();
        svc.handleEvent(reservedVehicleArrival("evt-001", "veh-001"));
        int opps = store.listOpportunities().size(), tasks = store.listTasks().size();
        RecoveryService.EventResult again = svc.handleEvent(reservedVehicleArrival("evt-001", "veh-001"));
        assertTrue(again.duplicate);
        assertEquals(opps, store.listOpportunities().size());
        assertEquals(tasks, store.listTasks().size());
    }

    @Test
    public void wrongModelDoesNotQualify() {
        importAndAnalyzeAll();
        Event e = new Event();
        e.id = "evt-turbo";
        e.type = "inventory.added";
        e.vehicleId = "veh-turbo-02";
        e.vehicle = new Vehicle();
        e.vehicle.make = "Porsche";
        e.vehicle.model = "911 Turbo S";
        e.vehicle.priceCad = 300_000;
        svc.handleEvent(e);
        assertTrue(oppsFor("lead-001").isEmpty());
    }

    @Test
    public void unavailableInventoryDoesNotQualify() {
        importAndAnalyzeAll();
        assertTrue("the Ford GT is sold", oppsFor("lead-007").isEmpty());
    }

    @Test
    public void priceDropRevivesPriceBlockedLead() {
        importAndAnalyzeAll();
        Opportunity before = oppsFor("lead-002").get(0);
        assertEquals("dormant", before.status);

        Event drop = new Event();
        drop.id = "evt-002"; drop.type = "vehicle.price_changed"; drop.vehicleId = "veh-002"; drop.newValue = "389900";
        svc.handleEvent(drop);

        List<Opportunity> after = oppsFor("lead-002");
        assertEquals(1, after.size());
        assertEquals("review_ready", after.get(0).status);
        assertEquals("evt-002", after.get(0).triggerEventId);
    }

    @Test
    public void fxChangeRevivesOnlyTheBudgetBlockedLead() {
        importAndAnalyzeAll();
        assertEquals("dormant", oppsFor("lead-003").get(0).status);
        Event fx = new Event();
        fx.id = "evt-003"; fx.type = "fx.updated"; fx.newValue = "1.42";
        svc.handleEvent(fx);
        assertEquals("review_ready", oppsFor("lead-003").get(0).status);
    }

    @Test
    public void conditionBlockerRemainsDormantAfterPriceFits() {
        importAndAnalyzeAll();
        assertEquals("dormant", oppsFor("lead-004").get(0).status);
        assertTrue(oppsFor("lead-004").get(0).remainingBlockers.stream().anyMatch(s -> s.contains("not price or availability")));
    }

    @Test
    public void prohibitedContactIsNeverQueued() {
        importAndAnalyzeAll();
        svc.handleEvent(reservedVehicleArrival("evt-001", "veh-001"));
        Task t = store.listTasks().stream().filter(task -> task.opportunityId.equals(oppsFor("lead-005").get(0).id)).findFirst().orElseThrow();
        @SuppressWarnings("unchecked")
        Task approved = (Task) svc.approveTask(t.id).get("task");
        assertEquals("approved", approved.status);
        assertEquals("not_queued_no_consent", approved.outreach);
        assertThrows(ApiException.class, () -> svc.approveTask(t.id)); // cannot approve twice
    }

    @Test
    public void resetReturnsToBaseline() {
        importAndAnalyzeAll();
        svc.handleEvent(reservedVehicleArrival("evt-001", "veh-001"));
        svc.reset();
        assertTrue(store.listLeads().isEmpty());
        assertTrue(store.listOpportunities().isEmpty());
        assertEquals(15, store.listVehicles().size());
        assertEquals("reserved", store.getVehicle("veh-001").status);
        assertEquals("sold", store.getVehicle("veh-014").status);
        assertEquals(Double.toString(1.35), store.getSetting("fx_cad_per_usd"));
        assertFalse(store.eventExists("evt-001"));
    }
    // ---------------------------------------------------------------- dismiss removes, promote overrides

    private Opportunity onlyOppFor(String leadId) {
        List<Opportunity> l = oppsFor(leadId);
        assertEquals(1, l.size());
        return l.get(0);
    }

    private int readyCount() { return ((Number) svc.dashboard().get("review_ready")).intValue(); }

    private static Event event(String id, String type, String vehicleId, String newValue) {
        Event e = new Event();
        e.id = id; e.type = type; e.vehicleId = vehicleId; e.newValue = newValue;
        return e;
    }

    private void sellVehicle(String vehicleId) {
        Vehicle car = store.getVehicle(vehicleId);
        car.available = false; car.status = "sold";
        store.saveVehicle(car);
    }

    @Test
    public void dismissingRemovesTheOpportunityAndItsTask() {
        importAndAnalyzeAll();
        svc.handleEvent(reservedVehicleArrival("evt-001", "veh-001"));
        Opportunity o = onlyOppFor("lead-001");
        assertNotNull(store.findTaskForOpportunity(o.id));
        int ready = readyCount();

        Map<String, Object> res = svc.dismiss(o.id);

        assertEquals(true, res.get("removed"));
        assertNull("the opportunity is deleted, not marked", store.getOpportunity(o.id));
        assertNull("its task goes with it", store.findTaskForOpportunity(o.id));
        assertTrue(svc.opportunities().stream().noneMatch(m -> ((Opportunity) m.get("opportunity")).id.equals(o.id)));
        assertEquals(ready - 1, readyCount());
        assertTrue(store.recentActivity(5).stream().anyMatch(a -> a.message.startsWith("Dismissed and removed")));
    }

    @Test
    public void aDismissedMatchIsNotRecreatedByLaterEventsOrReanalysis() {
        importAndAnalyzeAll();
        svc.handleEvent(reservedVehicleArrival("evt-001", "veh-001"));
        svc.dismiss(onlyOppFor("lead-001").id);

        svc.handleEvent(event("evt-price", "vehicle.price_changed", "veh-001", "300000"));
        svc.handleEvent(event("evt-fx", "fx.updated", null, "1.40"));
        svc.analyze("lead-001", null);

        assertTrue("it stays gone", oppsFor("lead-001").isEmpty());
        assertFalse("another buyer's match on the same car is untouched", oppsFor("lead-005").isEmpty());
    }

    @Test
    public void dismissingTwiceOrDismissingAnUnknownIdIsA404() {
        importAndAnalyzeAll();
        svc.handleEvent(reservedVehicleArrival("evt-001", "veh-001"));
        String id = onlyOppFor("lead-001").id;
        svc.dismiss(id);
        assertEquals(404, assertThrows(ApiException.class, () -> svc.dismiss(id)).status);
        assertEquals(404, assertThrows(ApiException.class, () -> svc.dismiss("opp-nope")).status);
    }

    @Test
    public void anApprovedOpportunityCannotBeDismissed() {
        importAndAnalyzeAll();
        svc.handleEvent(reservedVehicleArrival("evt-001", "veh-001"));
        Opportunity o = onlyOppFor("lead-001");
        svc.approveTask(store.findTaskForOpportunity(o.id).id);
        assertEquals(409, assertThrows(ApiException.class, () -> svc.dismiss(o.id)).status);
        assertEquals("approved", store.getOpportunity(o.id).status);
    }

    @Test
    public void resettingForgetsDismissals() {
        importAndAnalyzeAll();
        svc.handleEvent(reservedVehicleArrival("evt-001", "veh-001"));
        svc.dismiss(onlyOppFor("lead-001").id);
        svc.reset();
        importAndAnalyzeAll();
        svc.handleEvent(reservedVehicleArrival("evt-001", "veh-001"));
        assertEquals("review_ready", onlyOppFor("lead-001").status);
    }

    @Test
    public void markingADormantOpportunityReviewReadyCreatesItsTaskAndKeepsTheBlockers() {
        importAndAnalyzeAll();
        Opportunity dormant = onlyOppFor("lead-004");   // McLaren 720S: a condition blocker, so the rules leave it dormant
        assertEquals("dormant", dormant.status);
        assertNull(store.findTaskForOpportunity(dormant.id));

        Map<String, Object> res = svc.promote(dormant.id);

        Opportunity o = store.getOpportunity(dormant.id);
        assertEquals("review_ready", o.status);
        assertTrue(o.manuallyPromoted);
        assertTrue("the blockers the rules found stay visible",
            o.remainingBlockers.stream().anyMatch(s -> s.contains("not price or availability")));
        Task t = store.findTaskForOpportunity(o.id);
        assertEquals("open", t.status);
        assertEquals(t.id, ((Task) res.get("task")).id);
        assertTrue(Json.write(o).contains("\"manually_promoted\":true"));
        assertEquals("it can be approved like any other", "approved", ((Task) svc.approveTask(t.id).get("task")).status);
    }

    @Test
    public void aHandPromotedOpportunityStaysReviewReadyAcrossLaterEvents() {
        importAndAnalyzeAll();
        String id = onlyOppFor("lead-004").id;
        svc.promote(id);

        svc.handleEvent(event("evt-fx", "fx.updated", null, "1.50"));

        Opportunity o = store.getOpportunity(id);
        assertEquals("review_ready", o.status);
        assertTrue(o.manuallyPromoted);
        assertEquals("no duplicate task", 1, store.listTasks().stream().filter(t -> t.opportunityId.equals(id)).count());
    }

    @Test
    public void aHandPromotedOpportunityFallsBackWhenTheVehicleStopsMatching() {
        importAndAnalyzeAll();
        String id = onlyOppFor("lead-004").id;
        svc.promote(id);
        sellVehicle("veh-004");

        svc.handleEvent(event("evt-price", "vehicle.price_changed", "veh-004", "250000"));

        Opportunity o = store.getOpportunity(id);
        assertEquals("dormant", o.status);
        assertFalse("the override ends with the match", o.manuallyPromoted);
    }

    @Test
    public void onlyDormantOpportunitiesWithAnAvailableVehicleCanBeMarkedReviewReady() {
        importAndAnalyzeAll();
        svc.handleEvent(reservedVehicleArrival("evt-001", "veh-001"));
        Opportunity ready = onlyOppFor("lead-001");
        assertEquals("already review ready", 409, assertThrows(ApiException.class, () -> svc.promote(ready.id)).status);
        assertEquals(404, assertThrows(ApiException.class, () -> svc.promote("opp-nope")).status);
        svc.approveTask(store.findTaskForOpportunity(ready.id).id);
        assertEquals("approved", 409, assertThrows(ApiException.class, () -> svc.promote(ready.id)).status);

        String dormant = onlyOppFor("lead-004").id;
        sellVehicle("veh-004");
        assertEquals("the car is sold", 409, assertThrows(ApiException.class, () -> svc.promote(dormant)).status);
        assertEquals("dormant", store.getOpportunity(dormant).status);
    }
}

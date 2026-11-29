package com.borderiq;

import com.borderiq.Models.Lead;
import org.junit.Assume;
import org.junit.Test;

import java.sql.Connection;
import java.sql.DriverManager;
import java.sql.PreparedStatement;
import java.util.List;
import java.util.Map;
import java.util.UUID;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertNotNull;

public class PostgresStoreIntegrationTest {

    @Test
    public void leadFieldsPersistAndUpsertAcrossStoreInstances() throws Exception {
        String url = System.getenv("BORDERIQ_TEST_DATABASE_URL");
        Assume.assumeTrue("Set BORDERIQ_TEST_DATABASE_URL to run PostgreSQL integration tests.",
            url != null && !url.isBlank());
        Assume.assumeTrue("Use a dedicated disposable database with a name ending in _test.",
            databaseName(url).endsWith("_test"));

        String user = System.getenv("BORDERIQ_TEST_DB_USER");
        String password = System.getenv("BORDERIQ_TEST_DB_PASSWORD");
        Assume.assumeTrue("Set BORDERIQ_TEST_DB_USER and BORDERIQ_TEST_DB_PASSWORD.",
            user != null && !user.isBlank() && password != null && !password.isBlank());

        String leadId = "integration-" + UUID.randomUUID();
        try {
            PostgresStore firstStore = new PostgresStore(url, user, password);
            Lead lead = new Lead();
            lead.id = leadId;
            lead.name = "PostgreSQL integration test";
            lead.email = "postgres-test@example.com";
            lead.inquiryDate = "2026-03-04";
            lead.budgetAmount = 250_000.50;
            lead.contactPermission = "permitted";
            lead.mergedFrom = List.of("legacy-duplicate");
            lead.missingFields = List.of("country");
            lead.evidence = Map.of("vehicle", "Porsche 911 GT3 RS");
            firstStore.saveLead(lead);

            Lead updated = firstStore.getLead(leadId);
            assertNotNull(updated);
            updated.name = "Updated PostgreSQL integration test";
            firstStore.saveLead(updated);

            Lead persisted = new PostgresStore(url, user, password).getLead(leadId);
            assertNotNull(persisted);
            assertEquals("Updated PostgreSQL integration test", persisted.name);
            assertEquals("postgres-test@example.com", persisted.email);
            assertEquals("2026-03-04", persisted.inquiryDate);
            assertEquals(Double.valueOf(250_000.50), persisted.budgetAmount);
            assertEquals("permitted", persisted.contactPermission);
            assertEquals(List.of("legacy-duplicate"), persisted.mergedFrom);
            assertEquals(List.of("country"), persisted.missingFields);
            assertEquals(Map.of("vehicle", "Porsche 911 GT3 RS"), persisted.evidence);
        } finally {
            try (Connection connection = DriverManager.getConnection(url, user, password);
                 PreparedStatement statement = connection.prepareStatement("DELETE FROM leads WHERE id = ?")) {
                statement.setString(1, leadId);
                statement.executeUpdate();
            }
        }
    }

    private static String databaseName(String jdbcUrl) {
        int slash = jdbcUrl.lastIndexOf('/');
        if (slash < 0 || slash == jdbcUrl.length() - 1) return "";
        String name = jdbcUrl.substring(slash + 1);
        int query = name.indexOf('?');
        return query < 0 ? name : name.substring(0, query);
    }
}

package com.borderiq;

import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

/**
 * THE SHARED CONTRACT.
 *
 * Every class here is serialized to JSON with snake_case names
 * (desiredMake -> "desired_make"). The frontend reads exactly these fields.
 * Group 1 owns this file: change a field here, tell everyone.
 *
 * Missing values are always null, never "" or 0.
 */
public final class Models {
    private Models() {}

    /** Allowed values for Lead.blockerType / Opportunity.previousBlocker. */
    public static final List<String> BLOCKER_TYPES = List.of("price", "unavailable", "other");

    /** Allowed values for Lead.contactPermission. */
    public static final List<String> PERMISSIONS = List.of("permitted", "prohibited", "unknown");

    /** Allowed values for Opportunity.status. */
    public static final List<String> OPP_STATUSES = List.of("dormant", "review_ready", "approved", "dismissed");

    /** One restored customer. Built from one or more legacy CSV rows. */
    public static class Lead {
        public String id;                 // lead_id from the first CSV row we saw
        public String name;
        public String email;
        public String country;
        public String rawVehicleInterest; // exactly what the old CRM said ("porsche gt3rs")
        public String desiredMake;        // canonical, e.g. "Porsche"
        public String desiredModel;       // canonical, e.g. "911 GT3 RS"
        public Double budgetAmount;
        public String budgetCurrency;     // "USD", "CAD", "EUR" ... or null
        public String blockerType;        // price | unavailable | other | null
        public String sourceNote;         // original notes, never edited
        public String inquiryDate;        // yyyy-MM-dd
        public String contactPermission = "unknown"; // permitted | prohibited | unknown
        public List<String> mergedFrom = new ArrayList<>();   // other lead_ids merged into this one
        public List<String> missingFields = new ArrayList<>();
        public Map<String, String> evidence = new LinkedHashMap<>(); // field -> quote from source_note
        public String analysisSource;     // "ai", "rules_fallback" or null (not analyzed yet)
        public String analysisWarning;    // why the AI was not used, if relevant
    }

    /** One car in current inventory. Prices are stored in CAD. */
    public static class Vehicle {
        public String id;
        public String make;
        public String model;
        public Integer year;
        public double priceCad;
        public boolean available;
        public String status;             // available | reserved | sold
        public String updatedAt;          // ISO timestamp
    }

    /** Something that happened: a car arrived, a price changed, FX moved. */
    public static class Event {
        public String id;                 // client-chosen; replaying the same id is ignored
        public String type;               // inventory.added | vehicle.price_changed | fx.updated
        public String vehicleId;
        public String oldValue;
        public String newValue;
        public String timestamp;
        public Vehicle vehicle;           // only for inventory.added (request only, not stored)
    }

    /** A lead matched to a vehicle, with the reasons. */
    public static class Opportunity {
        public String id;
        public String leadId;
        public String vehicleId;
        public String status;             // dormant | review_ready | approved | dismissed
        public String matchReason;
        public String previousBlocker;
        public String change;             // what changed since the inquiry, plain English
        public Map<String, String> evidence = new LinkedHashMap<>();
        public List<String> remainingBlockers = new ArrayList<>();
        public Double referencePrice;     // vehicle price in the buyer's budget currency
        public String referenceCurrency;
        public String draftMessage;       // follow-up draft; a human must approve it
        public String triggerEventId;     // null when found by the import-time scan
        public String createdAt;
        public String updatedAt;
        public boolean manuallyPromoted;  // a rep marked a dormant opportunity review ready by hand
    }

    /** A to-do for a sales rep. */
    public static class Task {
        public String id;
        public String opportunityId;
        public String action;
        public String status;             // open | approved | dismissed
        public String outreach;           // null | simulated_queued | not_queued_no_consent
        public String createdAt;
        public String approvedAt;
    }

    public static class RejectedRow {
        public int row;                   // 1-based line in the CSV, header is row 1
        public String leadId;
        public String error;
        public String raw;
    }

    public static class DuplicateRow {
        public int row;
        public String leadId;
        public String mergedInto;
        public String reason;
        public boolean confirmed;         // false = only a possible duplicate, kept separate
    }

    public static class ImportResult {
        public Map<String, Integer> summary = new LinkedHashMap<>();
        public List<Lead> leads = new ArrayList<>();
        public List<RejectedRow> rejected = new ArrayList<>();
        public List<DuplicateRow> duplicates = new ArrayList<>();
    }

    /** What the analyzer returns for one note, after validation. */
    public static class Analysis {
        public String desiredMake;
        public String desiredModel;
        public Double budgetAmount;
        public String budgetCurrency;
        public String blockerType;
        public Map<String, String> evidence = new LinkedHashMap<>();
        public String source;             // ai | rules_fallback
        public String warning;
        public List<String> discarded = new ArrayList<>(); // AI claims we threw away and why
    }

    public static class Activity {
        public String at;
        public String message;
    }
}

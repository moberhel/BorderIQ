package com.borderiq;

import com.borderiq.Models.DuplicateRow;
import com.borderiq.Models.ImportResult;
import com.borderiq.Models.Lead;
import com.borderiq.Models.RejectedRow;

import java.time.LocalDate;
import java.time.format.DateTimeFormatter;
import java.time.format.DateTimeParseException;
import java.time.format.ResolverStyle;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Locale;
import java.util.Map;

/**
 * Step 02 / RESTORE.
 * Parses the legacy CRM CSV, validates each row, normalizes vehicle names,
 * merges confirmed duplicates and flags missing fields. Original notes are kept as-is.
 *
 * Pure logic: no database, no network. Easy to unit test.
 */
public final class LegacyImporter {

    public static final List<String> COLUMNS = List.of(
        "lead_id", "name", "email", "country", "vehicle_interest", "notes", "inquiry_date", "contact_permission");

    private static final List<DateTimeFormatter> DATE_FORMATS = List.of(
        DateTimeFormatter.ofPattern("uuuu-MM-dd").withResolverStyle(ResolverStyle.STRICT),
        DateTimeFormatter.ofPattern("uuuu/MM/dd").withResolverStyle(ResolverStyle.STRICT),
        DateTimeFormatter.ofPattern("M/d/uuuu").withResolverStyle(ResolverStyle.STRICT));

    public ImportResult importCsv(String csv) {
        ImportResult result = new ImportResult();
        List<List<String>> rows;
        try {
            rows = Csv.parse(csv == null ? "" : csv);
        } catch (IllegalArgumentException e) {
            throw new ApiException(400, "Could not read the CSV: " + e.getMessage());
        }
        if (rows.isEmpty()) throw new ApiException(400, "The file is empty.");

        // Header: match columns by name so column order does not matter.
        List<String> header = rows.get(0).stream().map(h -> h.trim().toLowerCase(Locale.ROOT)).toList();
        Map<String, Integer> col = new HashMap<>();
        for (int i = 0; i < header.size(); i++) {
            if (col.put(header.get(i), i) != null) {
                throw new ApiException(400, "The header contains duplicate column \"" + header.get(i) + "\".");
            }
        }
        List<String> missing = COLUMNS.stream().filter(c -> !col.containsKey(c)).toList();
        if (missing.size() > 0) {
            throw new ApiException(400, "The header is missing column(s): " + String.join(", ", missing)
                + ". Expected: " + String.join(", ", COLUMNS));
        }

        Map<String, Lead> byId = new LinkedHashMap<>();
        Map<String, Lead> byEmail = new HashMap<>();
        Map<String, Lead> byName = new HashMap<>();
        int dataRows = 0;

        for (int r = 1; r < rows.size(); r++) {
            List<String> cells = rows.get(r);
            int rowNumber = r + 1;
            if (cells.stream().allMatch(String::isBlank)) continue; // ignore blank lines
            dataRows++;

            if (cells.size() != header.size()) {
                reject(result, rowNumber, null, "Row has " + cells.size() + " values but the header has "
                    + header.size() + ". A comma inside a value probably needs \"quotes\".", cells);
                continue;
            }
            String leadId = cell(cells, col, "lead_id");
            String name = cell(cells, col, "name");
            String email = cell(cells, col, "email");
            String dateRaw = cell(cells, col, "inquiry_date");

            if (leadId == null) { reject(result, rowNumber, null, "lead_id is required.", cells); continue; }
            if (name == null && email == null) {
                reject(result, rowNumber, leadId, "Needs at least a name or an email to identify the customer.", cells);
                continue;
            }
            if (email != null && !email.matches("[^@\\s]+@[^@\\s]+\\.[^@\\s]+")) {
                reject(result, rowNumber, leadId, "Email \"" + email + "\" is not a valid address.", cells);
                continue;
            }
            String date = null;
            if (dateRaw != null) {
                date = parseDate(dateRaw);
                if (date == null) {
                    reject(result, rowNumber, leadId, "inquiry_date \"" + dateRaw
                        + "\" is not a real date. Use yyyy-mm-dd.", cells);
                    continue;
                }
            }
            String permission = parsePermission(cell(cells, col, "contact_permission"));
            if (permission == null) {
                reject(result, rowNumber, leadId, "contact_permission must be permitted, prohibited or blank.", cells);
                continue;
            }

            Lead incoming = new Lead();
            incoming.id = leadId;
            incoming.name = name;
            incoming.email = email == null ? null : email.toLowerCase(Locale.ROOT);
            incoming.country = cell(cells, col, "country");
            incoming.rawVehicleInterest = cell(cells, col, "vehicle_interest");
            String note = cells.get(col.get("notes"));
            incoming.sourceNote = note.isBlank() ? null : note;
            incoming.inquiryDate = date;
            incoming.contactPermission = permission;
            VehicleCatalog.Canonical v = VehicleCatalog.find(incoming.rawVehicleInterest);
            if (v != null) { incoming.desiredMake = v.make(); incoming.desiredModel = v.model(); }

            // Confirmed identity = same lead_id or same email. Same name alone is only "possible".
            Lead existing = byId.get(leadId);
            String reason = "same lead_id";
            if (existing == null && incoming.email != null) { existing = byEmail.get(incoming.email); reason = "same email"; }
            if (existing != null) {
                merge(existing, incoming);
                byId.putIfAbsent(leadId, existing);
                if (incoming.email != null) byEmail.putIfAbsent(incoming.email, existing);
                DuplicateRow d = new DuplicateRow();
                d.row = rowNumber; d.leadId = leadId; d.mergedInto = existing.id; d.reason = reason; d.confirmed = true;
                result.duplicates.add(d);
                continue;
            }
            String nameKey = name == null ? null : VehicleCatalog.key(name);
            if (nameKey != null && byName.containsKey(nameKey)) {
                DuplicateRow d = new DuplicateRow();
                d.row = rowNumber; d.leadId = leadId; d.mergedInto = null; d.confirmed = false;
                d.reason = "Same name as " + byName.get(nameKey).id + " but no matching email; kept separate for a human to check.";
                result.duplicates.add(d);
            }
            byId.put(leadId, incoming);
            if (incoming.email != null) byEmail.put(incoming.email, incoming);
            if (nameKey != null) byName.putIfAbsent(nameKey, incoming);
        }

        for (Lead l : new LinkedHashSet<>(byId.values())) {
            l.missingFields = missingFields(l);
            result.leads.add(l);
        }
        long confirmed = result.duplicates.stream().filter(d -> d.confirmed).count();
        result.summary.put("total_rows", dataRows);
        result.summary.put("accepted", dataRows - result.rejected.size() - (int) confirmed);
        result.summary.put("rejected", result.rejected.size());
        result.summary.put("duplicates_merged", (int) confirmed);
        result.summary.put("possible_duplicates", result.duplicates.size() - (int) confirmed);
        result.summary.put("customers", result.leads.size());
        return result;
    }

    /** Fill blanks in the kept record from the duplicate; never overwrite known values. */
    private static void merge(Lead keep, Lead dup) {
        if (!dup.id.equals(keep.id) && !keep.mergedFrom.contains(dup.id)) keep.mergedFrom.add(dup.id);
        if (keep.name == null) keep.name = dup.name;
        if (keep.email == null) keep.email = dup.email;
        if (keep.country == null) keep.country = dup.country;
        if (keep.rawVehicleInterest == null) keep.rawVehicleInterest = dup.rawVehicleInterest;
        if (keep.desiredMake == null) { keep.desiredMake = dup.desiredMake; keep.desiredModel = dup.desiredModel; }
        // Keep every original note, oldest first, separated clearly.
        if (dup.sourceNote != null && (keep.sourceNote == null || !keep.sourceNote.contains(dup.sourceNote))) {
            String tagged = "[" + (dup.inquiryDate == null ? "undated" : dup.inquiryDate) + "] " + dup.sourceNote;
            keep.sourceNote = keep.sourceNote == null ? tagged : keep.sourceNote + "\n" + tagged;
        }
        if (keep.inquiryDate == null || (dup.inquiryDate != null && dup.inquiryDate.compareTo(keep.inquiryDate) < 0)) {
            if (dup.inquiryDate != null) keep.inquiryDate = dup.inquiryDate;
        }
        // Permission: an explicit prohibition always wins; permission beats unknown.
        if ("prohibited".equals(dup.contactPermission)) keep.contactPermission = "prohibited";
        else if ("permitted".equals(dup.contactPermission) && "unknown".equals(keep.contactPermission)) keep.contactPermission = "permitted";
    }

    static List<String> missingFields(Lead l) {
        List<String> m = new ArrayList<>();
        if (l.name == null) m.add("name");
        if (l.email == null) m.add("email");
        if (l.country == null) m.add("country");
        if (l.desiredModel == null) m.add("vehicle");
        if (l.sourceNote == null) m.add("notes");
        if (l.inquiryDate == null) m.add("inquiry_date");
        if ("unknown".equals(l.contactPermission)) m.add("contact_permission");
        if (l.analysisSource != null && l.budgetAmount == null) m.add("budget");
        return m;
    }

    private static void reject(ImportResult res, int row, String leadId, String error, List<String> cells) {
        RejectedRow rr = new RejectedRow();
        rr.row = row; rr.leadId = leadId; rr.error = error; rr.raw = csvRow(cells);
        res.rejected.add(rr);
    }

    private static String csvRow(List<String> cells) {
        return cells.stream().map(value -> {
            if (value.indexOf(',') >= 0 || value.indexOf('"') >= 0 || value.indexOf('\r') >= 0 || value.indexOf('\n') >= 0) {
                return "\"" + value.replace("\"", "\"\"") + "\"";
            }
            return value;
        }).collect(java.util.stream.Collectors.joining(","));
    }

    private static String cell(List<String> cells, Map<String, Integer> col, String name) {
        String v = cells.get(col.get(name)).trim();
        return v.isEmpty() ? null : v;
    }

    static String parseDate(String s) {
        for (DateTimeFormatter f : DATE_FORMATS) {
            try { return LocalDate.parse(s.trim(), f).toString(); } catch (DateTimeParseException ignored) {}
        }
        return null;
    }

    /** permitted / prohibited / unknown, or null when the value is garbage. Blank = unknown. */
    static String parsePermission(String s) {
        if (s == null) return "unknown";
        return switch (s.trim().toLowerCase(Locale.ROOT)) {
            case "permitted", "yes", "y", "true", "1", "opt-in", "opted in", "allowed", "allow", "consent given", "contact_me" -> "permitted";
            case "prohibited", "no", "n", "false", "0", "opt-out", "opted out", "blocked", "deny", "denied",
                 "do not contact", "do-not-contact", "consent denied", "no contact" -> "prohibited";
            case "", "unknown", "n/a", "na", "not known", "unspecified", "?" -> "unknown";
            default -> null;
        };
    }
}

package com.borderiq;

import com.borderiq.Models.Analysis;
import com.fasterxml.jackson.databind.JsonNode;

import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.time.Duration;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * Step 03 / UNDERSTAND.
 *
 * The AI only READS the note and quotes it. Then plain Java checks every claim:
 *   - every field needs a quote that really appears in the note, or it becomes null
 *   - the budget number must appear in its quote
 *   - the vehicle must be in our canonical catalog
 * If there is no API key, or the API fails, a simple rule-based reader is used
 * and the result is labeled "rules_fallback" so nobody mistakes it for AI.
 */
public class NoteAnalyzer {

    private final String apiKey;
    private final String model;
    private final HttpClient http = HttpClient.newBuilder().connectTimeout(Duration.ofSeconds(10)).build();

    public NoteAnalyzer(String apiKey, String model) {
        this.apiKey = apiKey == null || apiKey.isBlank() ? null : apiKey.trim();
        this.model = model;
    }

    public boolean aiEnabled() { return apiKey != null; }

    public Analysis analyze(String note, String vehicleInterest) {
        String text = note == null ? "" : note;
        if (apiKey != null) {
            try {
                Map<String, Object> raw = callClaude(text, vehicleInterest);
                Analysis a = validate(raw, text, vehicleInterest);
                a.source = "ai";
                return a;
            } catch (Exception e) {
                Analysis a = validate(rules(text, vehicleInterest), text, vehicleInterest);
                a.source = "rules_fallback";
                a.warning = "AI call failed (" + e.getMessage() + "); used the offline rule-based reader.";
                return a;
            }
        }
        Analysis a = validate(rules(text, vehicleInterest), text, vehicleInterest);
        a.source = "rules_fallback";
        a.warning = "AI note processing is not enabled; used the offline rule-based reader.";
        return a;
    }

    // ------------------------------------------------------------------ AI

    private static final String SYSTEM_PROMPT = """
        You read old car-dealership CRM notes and extract facts. Reply with ONE JSON object and nothing else:
        {
          "desired_make": string|null,
          "desired_model": string|null,
          "budget_amount": number|null,
          "budget_currency": "USD"|"CAD"|"EUR"|"GBP"|null,
          "blocker_type": "price"|"unavailable"|"other"|null,
          "evidence": { "vehicle": string|null, "budget": string|null, "blocker": string|null }
        }
        Rules:
        - Each evidence value must be an EXACT, word-for-word substring copied from the note (or the vehicle_interest line for vehicle).
        - blocker_type is why the customer did not buy: "price" = too expensive / over budget, "unavailable" = the car was not in stock,
          "other" = any other stated reason. null if the note gives no reason.
        - budget_amount is the customer's stated vehicle budget only, not a quoted price. Write 235000, not "235k".
        - Use null whenever the note does not say it. A bare "$" with no currency code means budget_currency null.
        - Never guess buyer intent, contact consent, vehicle condition, or import/legal status.
        """;

    private Map<String, Object> callClaude(String note, String vehicleInterest) throws Exception {
        String user = "Known models: " + String.join("; ", VehicleCatalog.allDisplayNames())
            + "\n\nvehicle_interest: " + (vehicleInterest == null ? "(blank)" : vehicleInterest)
            + "\n\nnote:\n" + note;
        Map<String, Object> body = new LinkedHashMap<>();
        body.put("model", model);
        body.put("max_tokens", 600);
        body.put("system", SYSTEM_PROMPT);
        body.put("messages", List.of(Map.of("role", "user", "content", user)));

        HttpRequest req = HttpRequest.newBuilder(URI.create("https://api.anthropic.com/v1/messages"))
            .timeout(Duration.ofSeconds(45))
            .header("content-type", "application/json")
            .header("x-api-key", apiKey)
            .header("anthropic-version", "2023-06-01")
            .POST(HttpRequest.BodyPublishers.ofString(Json.write(body)))
            .build();
        HttpResponse<String> res = http.send(req, HttpResponse.BodyHandlers.ofString());
        if (res.statusCode() != 200) {
            throw new RuntimeException("HTTP " + res.statusCode() + ": " + truncate(res.body(), 200));
        }
        JsonNode root = Json.MAPPER.readTree(res.body());
        StringBuilder text = new StringBuilder();
        for (JsonNode block : root.path("content")) {
            if ("text".equals(block.path("type").asText())) text.append(block.path("text").asText());
        }
        String s = text.toString();
        int start = s.indexOf('{'), end = s.lastIndexOf('}');
        if (start < 0 || end <= start) throw new RuntimeException("model did not return JSON");
        @SuppressWarnings("unchecked")
        Map<String, Object> parsed = Json.MAPPER.readValue(s.substring(start, end + 1), Map.class);
        return parsed;
    }

    // ------------------------------------------------------------------ validation (normal code decides)

    @SuppressWarnings("unchecked")
    static Analysis validate(Map<String, Object> raw, String note, String vehicleInterest) {
        Analysis a = new Analysis();
        Map<String, Object> ev = raw.get("evidence") instanceof Map<?, ?> m ? (Map<String, Object>) m : Map.of();
        String vehicleQ = str(ev.get("vehicle")), budgetQ = str(ev.get("budget")), blockerQ = str(ev.get("blocker"));

        // Vehicle: must be in the catalog and quoted from the note or the vehicle_interest column.
        VehicleCatalog.Canonical c = VehicleCatalog.canonical(str(raw.get("desired_make")), str(raw.get("desired_model")));
        if (c == null && raw.get("desired_model") != null) {
            a.discarded.add("vehicle \"" + raw.get("desired_model") + "\" is not in the catalog");
        }
        if (c != null) {
            boolean quoted = vehicleQ != null && (appearsIn(vehicleQ, note) || appearsIn(vehicleQ, vehicleInterest));
            if (!quoted && vehicleInterest != null && c.equals(VehicleCatalog.find(vehicleInterest))) {
                quoted = true; vehicleQ = vehicleInterest;
            }
            if (quoted) { a.desiredMake = c.make(); a.desiredModel = c.model(); a.evidence.put("vehicle", vehicleQ); }
            else a.discarded.add("vehicle had no supporting quote");
        }

        // Budget: number + quote containing that number. Currency must be a known code.
        Double amount = num(raw.get("budget_amount"));
        if (amount != null) {
            if (amount <= 0) a.discarded.add("budget was not positive");
            else if (budgetQ == null || !appearsIn(budgetQ, note)) a.discarded.add("budget quote not found in note");
            else if (!moneyAmountsIn(budgetQ).contains(amount)) a.discarded.add("budget " + amount + " is not in its quote");
            else {
                a.budgetAmount = amount;
                String cur = str(raw.get("budget_currency"));
                cur = cur == null ? null : cur.toUpperCase(Locale.ROOT);
                a.budgetCurrency = List.of("USD", "CAD", "EUR", "GBP").contains(cur) ? cur : null;
                a.evidence.put("budget", budgetQ);
            }
        }

        // Blocker: allowed value + quote.
        String blocker = str(raw.get("blocker_type"));
        if (blocker != null) {
            if (!Models.BLOCKER_TYPES.contains(blocker)) a.discarded.add("unknown blocker type " + blocker);
            else if (blockerQ == null || !appearsIn(blockerQ, note)) a.discarded.add("blocker quote not found in note");
            else { a.blockerType = blocker; a.evidence.put("blocker", blockerQ); }
        }
        return a;
    }

    private static boolean appearsIn(String quote, String source) {
        if (quote == null || source == null) return false;
        String q = squash(quote), s = squash(source);
        return !q.isEmpty() && s.contains(q);
    }

    private static String squash(String s) {
        return s.toLowerCase(Locale.ROOT).replace('’', '\'').replaceAll("\\s+", " ").trim();
    }

    // ------------------------------------------------------------------ rule-based fallback

    private static final Pattern MONEY = Pattern.compile(
        "(?i)(USD|US\\$|CAD|C\\$|CDN|EUR|€|GBP|£|\\$)?\\s*\\$?\\s*(\\d{1,3}(?:[,.]\\d{3})+|\\d+(?:\\.\\d+)?)\\s*(k|thousand|m|million)?\\b\\s*(USD|CAD|EUR|GBP)?");
    private static final Pattern BUDGET_WORDS = Pattern.compile("(?i)budget|afford|spend|max(imum)?|up to|limit|can do");
    private static final Pattern UNAVAILABLE = Pattern.compile(
        "(?i)not available|(do|did) not have|(don't|didn't|dont|didnt) have|out of stock|was sold|already sold|sold before|only had|none available|none in stock|no (suitable )?stock|not in stock");
    private static final Pattern PRICE = Pattern.compile(
        "(?i)too expensive|(over|above|exceeds?) (my|the|our) budget|too high|too much|out of (my )?(price range|budget)|can'?t afford|cannot afford");
    private static final Pattern OTHER = Pattern.compile(
        "(?i)wait until|waiting|not ready|not proceeding|thinking about it|spouse|wife|husband|financing|trade-?in|next year|in the spring|later this year|inspection|inspect|service records|suspension|paintwork|concern|condition|specification|delivery arrangements|specialist confirmation");

    static Map<String, Object> rules(String note, String vehicleInterest) {
        Map<String, Object> out = new LinkedHashMap<>();
        Map<String, Object> ev = new LinkedHashMap<>();
        out.put("evidence", ev);

        // The vehicle_interest column is what the customer asked for. Notes often also mention
        // cars they did NOT want ("you only had a 765LT"), so only use the note as a backup.
        VehicleCatalog.Canonical c = VehicleCatalog.find(vehicleInterest);
        String vq = vehicleInterest;
        if (c == null) {
            for (String s : sentences(note)) {
                c = VehicleCatalog.find(s);
                if (c != null) { vq = s; break; }
            }
        }
        if (c != null) { out.put("desired_make", c.make()); out.put("desired_model", c.model()); ev.put("vehicle", vq); }

        for (String s : sentences(note)) {
            Matcher kw = BUDGET_WORDS.matcher(s);
            if (!kw.find()) continue;
            Money m = firstMoneyAfter(s, kw.start());
            if (m != null) {
                out.put("budget_amount", m.amount);
                out.put("budget_currency", m.currency);
                ev.put("budget", s);
                break;
            }
        }

        for (var p : List.of(Map.entry("unavailable", UNAVAILABLE), Map.entry("price", PRICE), Map.entry("other", OTHER))) {
            String s = firstSentenceMatching(note, p.getValue());
            if (s != null) { out.put("blocker_type", p.getKey()); ev.put("blocker", s); break; }
        }
        return out;
    }

    record Money(double amount, String currency) {}

    private static Money firstMoneyAfter(String s, int from) {
        Matcher m = MONEY.matcher(s);
        Money first = null;
        while (m.find()) {
            Money money = toMoney(m);
            if (money == null) continue;
            if (m.start() >= from - 1) return money;
            if (first == null) first = money;
        }
        return first;
    }

    private static Money toMoney(Matcher m) {
        String cur = m.group(1) != null ? m.group(1) : m.group(4);
        String suffix = m.group(3);
        if (cur == null && suffix == null) return null; // a bare number is not money
        double v = parseNumber(m.group(2), suffix);
        if (v < 1000) return null; // "911", "2025" etc. are not budgets
        return new Money(v, currencyCode(cur));
    }

    /** All money-looking amounts in a quote, used to check the AI's budget number. */
    static List<Double> moneyAmountsIn(String quote) {
        List<Double> out = new ArrayList<>();
        Matcher m = MONEY.matcher(quote);
        while (m.find()) out.add(parseNumber(m.group(2), m.group(3)));
        return out;
    }

    private static double parseNumber(String digits, String suffix) {
        String d = digits;
        if (d.matches("\\d{1,3}(\\.\\d{3})+")) d = d.replace(".", ""); // European 300.000
        d = d.replace(",", "");
        double v = Double.parseDouble(d);
        if (suffix != null) {
            String s = suffix.toLowerCase(Locale.ROOT);
            if (s.startsWith("k") || s.startsWith("t")) v *= 1_000;
            if (s.startsWith("m")) v *= 1_000_000;
        }
        return v;
    }

    private static String currencyCode(String c) {
        if (c == null) return null;
        return switch (c.toUpperCase(Locale.ROOT)) {
            case "USD", "US$" -> "USD";
            case "CAD", "C$", "CDN" -> "CAD";
            case "EUR", "€" -> "EUR";
            case "GBP", "£" -> "GBP";
            default -> null; // bare "$" is ambiguous on purpose
        };
    }

    private static String firstSentenceMatching(String note, Pattern p) {
        for (String s : sentences(note)) if (p.matcher(s).find()) return s;
        return null;
    }

    static List<String> sentences(String note) {
        List<String> out = new ArrayList<>();
        if (note == null) return out;
        for (String line : note.split("\\n")) {
            for (String s : line.split("(?<=[.!?])\\s+(?=[A-Z\\[])")) {
                String t = s.trim();
                if (!t.isEmpty()) out.add(t);
            }
        }
        return out;
    }

    private static String str(Object o) {
        if (o == null) return null;
        String s = o.toString().trim();
        return s.isEmpty() || s.equalsIgnoreCase("null") ? null : s;
    }

    private static Double num(Object o) {
        if (o instanceof Number n) return n.doubleValue();
        if (o instanceof String s) {
            try { return Double.parseDouble(s.replaceAll("[,$\\s]", "")); } catch (NumberFormatException e) { return null; }
        }
        return null;
    }

    private static String truncate(String s, int n) { return s == null || s.length() <= n ? s : s.substring(0, n) + "..."; }
}

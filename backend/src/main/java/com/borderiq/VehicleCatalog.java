package com.borderiq;

import java.text.Normalizer;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;

/**
 * One canonical naming scheme for vehicles.
 *
 * Old CRM data says "porsche gt3rs", "911 GT3-RS", "Porshe 911 GT3 RS".
 * All of them become make="Porsche", model="911 GT3 RS".
 *
 * To support a new model: add one line to MODELS. Aliases are optional;
 * spacing, dashes and case are ignored automatically.
 */
public final class VehicleCatalog {
    private VehicleCatalog() {}

    public record Canonical(String make, String model) {
        public String display() { return make + " " + model; }
    }

    // make -> list of {model, alias, alias, ...}
    private static final Map<String, String[][]> MODELS = new LinkedHashMap<>();
    // misspellings people actually type -> canonical make
    private static final Map<String, String> MAKE_ALIASES = new LinkedHashMap<>();

    static {
        MODELS.put("Porsche", new String[][]{
            {"911 GT3 RS", "GT3 RS", "GT3RS"},
            {"911 GT3", "GT3"},
            {"911 Turbo S", "Turbo S"},
            {"911 Carrera Cabriolet"},
            {"718 Spyder"},
            {"Taycan Turbo S"},
            {"Cayenne Turbo GT"},
        });
        MODELS.put("Lamborghini", new String[][]{
            {"Urus", "Urus S", "Urus Performante"},
            {"Huracan EVO", "Huracan", "Huracán", "Huracán EVO"},
            {"Gallardo Spyder"},
            {"Aventador"},
            {"Revuelto"},
        });
        MODELS.put("Ferrari", new String[][]{
            {"296 GTB", "296"},
            {"Roma"},
            {"F8 Tributo"},
            {"California T"},
            {"Purosangue"},
        });
        MODELS.put("McLaren", new String[][]{
            {"720S"},
            {"765LT"},
            {"750S Spider"},
            {"Artura"},
        });
        MODELS.put("Rolls-Royce", new String[][]{
            {"Cullinan"},
            {"Ghost"},
        });
        MODELS.put("Bentley", new String[][]{
            {"Continental GT", "Conti GT"},
            {"Bentayga"},
        });
        MODELS.put("Mercedes-AMG", new String[][]{
            {"G 63", "G63", "G-Wagon", "G Wagon"},
        });
        MODELS.put("Aston Martin", new String[][]{
            {"DB12"},
            {"Vantage"},
        });
        MODELS.put("Ford", new String[][]{{"GT"}});
        MODELS.put("Land Rover", new String[][]{{"Defender 110"}});
        MODELS.put("Chevrolet", new String[][]{{"Corvette Stingray"}});
        MODELS.put("BMW", new String[][]{{"M4 Competition"}});

        MAKE_ALIASES.put("porshe", "Porsche");
        MAKE_ALIASES.put("porche", "Porsche");
        MAKE_ALIASES.put("lambo", "Lamborghini");
        MAKE_ALIASES.put("lamborgini", "Lamborghini");
        MAKE_ALIASES.put("ferarri", "Ferrari");
        MAKE_ALIASES.put("mclaren", "McLaren");
        MAKE_ALIASES.put("rollsroyce", "Rolls-Royce");
        MAKE_ALIASES.put("rolls", "Rolls-Royce");
        MAKE_ALIASES.put("mercedes", "Mercedes-AMG");
        MAKE_ALIASES.put("mercedesbenz", "Mercedes-AMG");
        MAKE_ALIASES.put("amg", "Mercedes-AMG");
        MAKE_ALIASES.put("aston", "Aston Martin");
    }

    /** "Porsche 911 GT3-RS" -> "porsche911gt3rs". Accents removed. */
    public static String key(String s) {
        if (s == null) return "";
        String noAccents = Normalizer.normalize(s, Normalizer.Form.NFD).replaceAll("\\p{M}", "");
        return noAccents.toLowerCase(Locale.ROOT).replaceAll("[^a-z0-9]", "");
    }

    /**
     * Find the canonical vehicle mentioned anywhere in free text.
     * Longest alias wins, so "GT3 RS" beats "GT3". Returns null if nothing matches.
     */
    public static Canonical find(String text) {
        String k = key(text);
        if (k.isEmpty()) return null;
        Canonical best = null;
        int bestLen = 0;
        for (var entry : MODELS.entrySet()) {
            String make = entry.getKey();
            for (String[] names : entry.getValue()) {
                for (String alias : names) {
                    String ak = key(alias);
                    // Very short aliases ("296", "GT3") only count with the make nearby,
                    // otherwise "296" would match a phone number.
                    boolean needsMake = ak.length() <= 4 || ak.matches("\\d+");
                    if (needsMake && !mentionsMake(k, make)) continue;
                    if (k.contains(ak) && ak.length() > bestLen) {
                        best = new Canonical(make, names[0]);
                        bestLen = ak.length();
                    }
                }
            }
        }
        return best;
    }

    /** Canonical make for a make string ("porshe" -> "Porsche"), or null. */
    public static String canonicalMake(String make) {
        String k = key(make);
        if (k.isEmpty()) return null;
        for (String m : MODELS.keySet()) if (key(m).equals(k)) return m;
        return MAKE_ALIASES.get(k);
    }

    /** Canonical pair for a make + model the AI returned, or null if unknown. */
    public static Canonical canonical(String make, String model) {
        if (model == null) return null;
        Canonical c = find((make == null ? "" : make) + " " + model);
        if (c == null) return null;
        String m = canonicalMake(make);
        if (m != null && !m.equals(c.make())) return null; // AI said Ferrari 911? reject
        return c;
    }

    private static boolean mentionsMake(String textKey, String make) {
        if (textKey.contains(key(make))) return true;
        for (var a : MAKE_ALIASES.entrySet()) {
            if (a.getValue().equals(make) && textKey.contains(a.getKey())) return true;
        }
        return false;
    }

    /** [{"make": "Porsche", "model": "911 GT3 RS"}, ...] for dropdowns. */
    public static List<Map<String, String>> all() {
        List<Map<String, String>> out = new ArrayList<>();
        MODELS.forEach((make, list) -> { for (String[] n : list) out.add(Map.of("make", make, "model", n[0])); });
        return out;
    }

    public static List<String> allDisplayNames() {
        List<String> out = new ArrayList<>();
        MODELS.forEach((make, list) -> { for (String[] n : list) out.add(make + " " + n[0]); });
        return out;
    }
}

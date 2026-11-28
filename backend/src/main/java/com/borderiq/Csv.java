package com.borderiq;

import java.util.ArrayList;
import java.util.List;

/** Small RFC 4180 CSV reader: quoted fields, "" escapes, commas and newlines inside quotes. */
public final class Csv {
    private Csv() {}

    public static List<List<String>> parse(String text) {
        if (text.startsWith("﻿")) text = text.substring(1); // Excel BOM
        List<List<String>> rows = new ArrayList<>();
        List<String> row = new ArrayList<>();
        StringBuilder field = new StringBuilder();
        boolean inQuotes = false;
        boolean afterQuote = false;
        int line = 1;

        for (int i = 0; i < text.length(); i++) {
            char c = text.charAt(i);
            if (!inQuotes && afterQuote) {
                if (c == ',') {
                    row.add(field.toString()); field.setLength(0); afterQuote = false;
                } else if (c == '\n' || c == '\r') {
                    row.add(field.toString()); field.setLength(0);
                    rows.add(row); row = new ArrayList<>(); afterQuote = false;
                    if (c == '\r' && i + 1 < text.length() && text.charAt(i + 1) == '\n') i++;
                    line++;
                } else {
                    throw new IllegalArgumentException("unexpected character after a quoted field near line " + line);
                }
                continue;
            }
            if (inQuotes) {
                if (c == '"') {
                    if (i + 1 < text.length() && text.charAt(i + 1) == '"') { field.append('"'); i++; }
                    else { inQuotes = false; afterQuote = true; }
                } else {
                    if (c == '\n') line++;
                    field.append(c);
                }
            } else if (c == '"') {
                if (field.length() != 0) throw new IllegalArgumentException("unexpected quote near line " + line);
                inQuotes = true;
            } else if (c == ',') {
                row.add(field.toString()); field.setLength(0);
            } else if (c == '\n' || c == '\r') {
                if (c == '\r' && i + 1 < text.length() && text.charAt(i + 1) == '\n') i++;
                row.add(field.toString()); field.setLength(0);
                rows.add(row); row = new ArrayList<>();
                line++;
            } else {
                field.append(c);
            }
        }
        if (inQuotes) throw new IllegalArgumentException("a quote opened near line " + line + " is never closed");
        if (field.length() > 0 || !row.isEmpty()) { row.add(field.toString()); rows.add(row); }
        return rows;
    }
}

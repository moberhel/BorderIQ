package com.borderiq;

import com.borderiq.Models.Lead;
import com.borderiq.Models.Vehicle;

import java.util.ArrayList;
import java.util.List;
import java.util.Locale;

/**
 * Step 04 / MATCH and the reactivation decision. Spec page 07, as code.
 *
 * AI is NOT used here. Given a restored lead and one vehicle, decide:
 *   - is it a match at all? (available + same canonical make/model)
 *   - was the old blocker resolved? (price now fits / car now in stock)
 *   - what blockers remain? (they are kept and shown, never hidden)
 */
public final class MatchRules {
    private MatchRules() {}

    public static class Result {
        public boolean blockerResolved;
        public List<String> remaining = new ArrayList<>();
        public boolean hardBlocked;          // something still stops the deal (price, currency)
        public Double referencePrice;        // vehicle price in the lead's budget currency
        public String referenceCurrency;
        public String matchReason;
        public String change;

        /** review_ready only when the old blocker is gone and nothing hard remains. */
        public String status() { return blockerResolved && !hardBlocked ? "review_ready" : "dormant"; }
    }

    /**
     * @param cadPerUsd    illustrative FX rate, e.g. 1.37
     * @param newlyInStock true when this vehicle arrived after the inquiry (or the triggering event added it)
     * @return null when this vehicle is simply not a match for this lead
     */
    public static Result evaluate(Lead lead, Vehicle v, double cadPerUsd, boolean newlyInStock) {
        if (v == null || !v.available) return null;
        if (lead.desiredMake == null || lead.desiredModel == null) return null;
        if (!lead.desiredMake.equals(v.make) || !lead.desiredModel.equals(v.model)) return null;

        Result r = new Result();
        r.matchReason = "Asked for a " + v.make + " " + v.model + "; this exact model is in stock now.";

        // Budget comparison in the SAME currency.
        Boolean fits = null; // null = cannot tell
        if (lead.budgetAmount != null) {
            String cur = lead.budgetCurrency;
            if ("CAD".equals(cur)) { r.referencePrice = v.priceCad; r.referenceCurrency = "CAD"; }
            else if ("USD".equals(cur)) { r.referencePrice = round(v.priceCad / cadPerUsd); r.referenceCurrency = "USD"; }
            if (r.referencePrice != null) {
                fits = r.referencePrice <= lead.budgetAmount;
                if (!fits) {
                    r.hardBlocked = true;
                    r.remaining.add("Asking price is about " + money(r.referencePrice, cur) + ", above the stated budget of "
                        + money(lead.budgetAmount, cur) + ".");
                }
            } else {
                r.hardBlocked = true;
                r.remaining.add("Budget is in " + (cur == null ? "an unstated currency" : cur)
                    + "; we only compare CAD and USD, so a person must check the price.");
            }
        } else {
            r.remaining.add("Budget unknown; confirm before discussing price.");
        }

        // Was the old reason for not buying resolved?
        String blocker = lead.blockerType;
        if ("unavailable".equals(blocker)) {
            r.blockerResolved = newlyInStock;
            r.change = newlyInStock
                ? "The " + v.model + " they could not get is now in stock."
                : "This " + v.model + " was already listed when they asked, so availability was not the issue.";
            if (!newlyInStock) r.hardBlocked = true;
        } else if ("price".equals(blocker)) {
            r.blockerResolved = Boolean.TRUE.equals(fits);
            r.change = Boolean.TRUE.equals(fits)
                ? "Price now fits their budget: about " + money(r.referencePrice, r.referenceCurrency) + "."
                : "Price was the issue and it still does not provably fit the budget.";
        } else {
            r.blockerResolved = false;
            r.hardBlocked = true;
            r.remaining.add(blocker == null
                ? "We do not know why they did not buy; a match alone is not a reason to reach out."
                : "Their reason for not buying was not price or availability; review the note first.");
            r.change = "A matching vehicle is available.";
        }

        if (Boolean.TRUE.equals(fits) && r.referencePrice != null && !"price".equals(blocker)) {
            r.matchReason += " Reference price " + money(r.referencePrice, r.referenceCurrency)
                + " fits the historical budget of " + money(lead.budgetAmount, lead.budgetCurrency) + ".";
        }

        // Consent and staleness never block review, but always stay visible.
        if ("unknown".equals(lead.contactPermission)) r.remaining.add("Contact permission unknown: confirm before any outreach.");
        if ("prohibited".equals(lead.contactPermission)) r.remaining.add("Customer prohibited contact. Do not reach out.");
        r.remaining.add("Inquiry from " + (lead.inquiryDate == null ? "an unknown date" : lead.inquiryDate)
            + "; old interest is not proof of current interest.");
        return r;
    }

    static double round(double d) { return Math.round(d * 100.0) / 100.0; }

    static String money(Double amount, String cur) {
        if (amount == null) return "unknown";
        return (cur == null ? "" : cur + " ") + "$" + String.format(Locale.US, "%,.0f", amount);
    }
}

> Superseded appearance: the initial light implementation described below has been replaced by the dark revision. See [dark UI and motion verification](../motion-study/README.md). Actual Chromium responsive checks and rendered axe checks are now complete; the older “browser unavailable” notes below record the initial run only. A human screen-reader walkthrough remains unverified.

# BorderIQ interface implementation and audit

Scope: all four application screens on `frontend-betterUI`: recovery desk, legacy import, recovered opportunities and market simulator. This was an implementation request, not a branch-diff review. Existing uncommitted frontend edits were incorporated; a pre-edit copy is at `/tmp/borderiq-ui-backup` for this session.

Stack: native HTML, plain JavaScript, CSS custom properties, Java HTTP backend. No framework or UI dependency was added. README and the Java model/route contracts were inspected. No repository-specific AGENTS.md, CONTRIBUTING.md, CLAUDE.md or interface standards were found. The seven requested better-* skills were applied.

## Coverage

| Domain | Evidence inspected | Result |
| --- | --- | --- |
| Accessibility | `frontend/index.html`, `frontend/app.js`, `frontend/motion.js`; axe across populated screens | Names, roles, labels, route focus, native file/range/dialog controls, announcements and motion guards inspected. Real keyboard and screen-reader walks not verified. |
| Layout | `frontend/styles.css`; grids, table scroll containers, flow order, 700px and 1250px breakpoints | Responsive implementation complete. Rendered 320px, 200% zoom, RTL and translated strings not verified. |
| Writing | HTML/JS strings, API errors, `Models.java`, backend responses | Shared customer/opportunity/task vocabulary, actionable errors and truthful simulation labels implemented. No locale files or CMS. |
| Typography | Font request, heading sizes, line heights, numeric styles and wrapping rules | Inter 400/500/600 and Fraunces 400 match usage. Rem sizes, 16px controls, unitless line heights, numeric alignment and capped prose measure. Rendered font/wrap checks not verified. |
| Colors | Semantic CSS tokens and computed sRGB pairs | Declared pairs pass their applicable text/control thresholds. Actual rendered backgrounds not verified. One light appearance is implemented. |
| UI | Button, selected, loading, empty, error and approval states; native dialog | Explicit control states, one primary filled action per screen, hover-capable styling, motion preference checks. Rendered optical/motion review not verified. |

## Findings addressed

Locations refer to the resulting implementation. Before states were inspected in the source snapshot; visual claims are deliberately excluded.

| Severity | Domain | Location | Before | After | Why |
| --- | --- | --- | --- | --- | --- |
| HIGH | Accessibility | `frontend/styles.css:491`, `frontend/index.html:78` | File input inherited `display:none`; decorative label was the only browse path | Visually clipped native input remains focusable; its containing drop area shows focus | WCAG 2.1.1: file selection has a keyboard path |
| HIGH | Accessibility | `frontend/motion.js:26` | Custom command overlay without native modal focus behavior | Native dialog with named search, Escape, background inertness, close button and focus return | WCAG 2.1.1/2.4.3: predictable keyboard and focus path |
| HIGH | Writing | `frontend/app.js:19`, `frontend/api.js:17` | Some errors exposed only a raw exception | Persistent notification adds retry guidance; load errors offer a retry action | Errors identify recovery rather than leaving the task blocked |
| MEDIUM | Layout | `frontend/styles.css:1006`, `frontend/styles.css:1033` | Wide tables and fixed control heights shared desktop assumptions | Flexible grids, wrapping controls, min sizes and explicit horizontal table cues | Layout can adapt without hiding needed values; browser reflow still needs verification |
| MEDIUM | Colors | `frontend/styles.css:3` | Successive overrides and component-specific colors | Named primitives feeding semantic surface/text/accent/status/control tokens | Keeps meanings and contrast coherent across screens |
| MEDIUM | Typography | `frontend/styles.css:80`, `frontend/styles.css:430` | Fixed pixel text, small controls and inconsistent numeric treatment | Rem scale, 16px controls, unitless leading and tabular values | Readability and stable numeric comparisons |
| MEDIUM | Writing | `frontend/app.js:278`, `frontend/app.js:324` | Budget and FX facts lacked explicit comparison context | Same-currency budget fit, applied-versus-preview conversion and missing-data explanations | Prevents reference conversion or a missing historical price from becoming a false financial claim |
| MEDIUM | UI | `frontend/app.js:51`, `frontend/app.js:170`, `frontend/app.js:285` | Metrics and evidence had little workflow hierarchy | Recovery breakdown, restoration report and ordered case file | Supports the restore → investigate → review task sequence |
| MEDIUM | Accessibility | `frontend/motion.js:1`, `frontend/app.js:27` | Spring effects on routine state changes | Native range, immediate lists/tabs and optional initial entrance only | Routine work stays immediate; movement respects reduced motion |
| MEDIUM | Writing | `frontend/app.js:301` | Approval consequence appeared mainly after action | Permission consequence, simulation notice and explicit confirmation before approval | Makes the task and outreach effect understandable before acting |

## Data provenance

| Display | Backend source / calculation |
| --- | --- |
| Restored/analyzed customers, ready/dormant/approved counts, tasks, pipeline and applied FX | `/api/dashboard`; pipeline is labeled projected asking prices, not revenue |
| Recovery breakdown | Dashboard counts plus dismissed count from `/api/opportunities`; no invented trend history |
| Source/restored comparison, row outcomes and duplicate handling | `/api/import` summary, leads, rejected and duplicates arrays |
| Original vehicle entry, normalized model, notes, budgets, blocker and permission | Import result and `/api/analyze` lead data |
| Case status, change, match reason, quotes, remaining checks, task and draft | `/api/opportunities` joined records |
| Budget difference | Backend budget minus current backend price/reference price, only when currency matches |
| Historical asking price | Not supplied by the backend; never invented or plotted |
| Inventory and model controls | `/api/inventory` and `/api/catalog`; price defaults use selected inventory records |
| FX comparison | Backend CAD asking price divided by applied backend rate or explicitly labeled user preview rate |
| Event results and approval state | `/api/events` and `/api/tasks/approve` responses; frontend does not set opportunity status |
| Import preview | User-selected CSV or backend fixture, explicitly unvalidated; backend owns row counts and validation |
| Other constants | Labels, simulation range boundaries, form constraints and generated replay IDs are interface configuration, not business metrics |

Vehicle artwork is a generic decorative silhouette, not evidence about the specific vehicle. No images were generated or added. Live AI availability is shown from the backend health/dashboard response, including the rule-based fallback.

## Verification

Passed:

- `node --check frontend/app.js`, `frontend/api.js`, `frontend/motion.js` and `git diff --check`.
- Current Java sources compiled with `javac --release 21 -cp target/borderiq.jar -d /tmp/borderiq-current-classes src/main/java/com/borderiq/*.java`.
- Isolated in-memory server on `http://localhost:8093` serves current compiled sources and the frontend files directly.
- `node /tmp/borderiq-ui-check/check.cjs`: DOM integration against that real backend. Sample load → import → note analysis → case view → FX preview/application → price event → arrival event → simulated approval. Empty CSV and unavailable-backend recovery checked. No JavaScript runtime errors.
- axe-core in jsdom returned zero reported semantic violations on each populated screen. Color contrast rule was disabled because jsdom does not render; canvas-dependent checks are unavailable. This is not a full browser accessibility audit.
- Computed declared contrast (sRGB WCAG formula): body white 14.34:1; secondary/page 10.14:1; muted/tinted surface 4.82:1; accent/soft surface 5.64:1; primary button 6.33:1; positive 6.40:1; warning 5.98:1; danger 5.98:1; control edge/white 4.56:1; control edge/page 4.15:1; focus/white 6.33:1.

Not verified:

- Actual rendered desktop/mobile layouts, 320px, 200% zoom, RTL, long translated strings and text spacing overrides. The browser access host returned “unavailable”. Source rules are not proof of reflow.
- Real keyboard-only flow and screen-reader announcements; dialog focus and native range behavior in each browser.
- Rendered contrast, font fallback, image behavior and optical polish; motion inspection at reduced speed.
- Native dialog search in a real browser; jsdom semantic checks do not simulate its focus/inert behavior.

## Checklist status

Implemented: audit of four screens in source/DOM; visual identity; dashboard and KPI breakdown; CSV selection/preview; before/after restoration; result visualization; investigation detail; historical blocker and current economics; inventory controls; FX preview; approval review; loading/error/empty states; data provenance.

Pending browser verification: responsive layouts, keyboard/screen-reader walkthrough, visual/motion inspection and rendered contrast. No publishing or commit was performed.

## Verdict

Approve for the source and DOM coverage described above: no known HIGH findings remain in that inspected scope. Browser visual, responsive and assistive-technology coverage is not approved or certified; complete the listed checks before shipping.

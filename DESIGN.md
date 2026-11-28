> The dark recovery UI revision supersedes the font, token and motion values below. See [current design and motion documentation](motion-study/README.md). The shared interaction-kit files remain available; the current app uses native controls and `frontend/motion.js` to avoid applying two feedback systems to a control.

# DESIGN.md — BorderIQ

The source of every interface value in `frontend/`. Before any UI work, read this file and use
its values by role. A value that is missing here is a system decision: add the role here and to
the code tokens in the same change.

## Direction

- **Concept:** a dealership's back office after closing. The showroom is under spotlights, and
  the ledger of old customers is open.
- **Qualities:** discreet, exact, patient.
- **Avoid:** showroom glitz (gradients, glows, gold everywhere), marketing tone inside a working
  tool, decoration that does not carry information.
- **Signature:** the customer's own words. Every place the app quotes an original CRM note
  (notes, evidence, the detail panel) sets it in Fraunces behind a 1px champagne rule. It is
  not used for anything else.
- **Moment:** the vehicle. Real photos go in `frontend/img/vehicles/<make>-<model>.jpg`; until
  then a neutral studio render under one spotlight stands in.
- **Motion character:** quick and physical. Controls answer on press with a compress-and-spring
  release, indicators slide with two springs (the leading edge stiffer), and content swaps with
  a short blur. Nothing moves while idle except a skeleton while data is genuinely loading.

## Code tokens

| Platform | File | Naming |
| --- | --- | --- |
| Web | `frontend/styles.css` `:root` | `--bg`, `--surface-2`, `--text-2`, `--radius-ctl` |
| Web, interaction | `frontend/interaction-kit.css` (vendored from better-design) | `--ui-*`, mapped in `styles.css` `:root` |
| Web, springs | `frontend/motion.js` | `springTiming(w, z)`, `Spring` |

## Fonts

| Role | Family | Fallback | Weights | Loading | Notes |
| --- | --- | --- | --- | --- | --- |
| Interface | Inter | system-ui, -apple-system, Segoe UI, sans-serif | 400, 500, 600 (wordmark only) | Google Fonts | `tnum` on globally, so all figures are tabular |
| Display and quotes | Fraunces | Iowan Old Style, Georgia, serif | 400 | Google Fonts | Page titles, buyer name in the detail panel, customer quotes. Never labels or buttons |
| Identifiers | ui-monospace, SF Mono, Menlo | monospace | 400 | System | Lead and vehicle IDs, CSV column names. Never labels |

## Type scale

| Role | Size | Line height | Weight | Tracking | Usage |
| --- | --- | --- | --- | --- | --- |
| h1 | 36 (28 below 960px) | 1.15 | 400 Fraunces | -0.01em | Screen title, once per screen |
| detail name | 24 | 32 | 400 Fraunces | 0 | Buyer name in the detail panel |
| figure | 28 | 1 | 500 | 0 | Stat card value |
| quote | 15 | 24 | 400 Fraunces | 0 | Customer's words in the detail panel |
| h2 | 15 | 20 | 500 | 0 | Card title |
| body | 14 | 20 | 400 | 0 | Table cells, paragraphs, buttons (500) |
| label | 13 | 20 | 400–500 | 0 | Field labels, h3 section labels, stat labels, filter options |
| caption | 12 | 16 | 400 | 0 | Meta, table headers, sub-figures |

Sentence case everywhere. No uppercase or tracked labels, and no italics.

## Color

Dark theme only.

| Role | Token | Value | Usage |
| --- | --- | --- | --- |
| deepest | `--bg-0` | #0f0f10 | Top bar, input fill, filter track |
| canvas | `--bg` | #141415 | Page |
| surface | `--surface` | #19191b | Card |
| raised | `--surface-2` | #232325 | Hover, selected row, keycap, secondary button |
| raised 2 | `--surface-3` | #2c2c2f | Filter indicator, toast |
| hairline | `--line` | text at 8% | Card and row dividers |
| hairline strong | `--line-strong` | text at 14% | Secondary button border |
| control boundary | `--line-control` | text at 38% | Input and select border, selected-indicator outline |
| text | `--text` | #ededed | Primary text, primary button fill |
| text secondary | `--text-2` | #a1a1a6 | Body copy, cell text |
| text muted | `--muted` | #939399 | Meta and captions only |
| accent | `--gold` | #cdb07a | Logo mark, selected row rule, quote rule, focus ring, slider fill, approved dot |
| positive | `--green` | #4cc38a | Review-ready dot, success |
| negative | `--red` | #ec5b5f | Error, dismissed dot |
| warning | `--amber` | #d6a24a | Missing-field flags, Simulated badge |

The accent covers a few percent of a screen. It never fills surfaces or buttons.

### Measured pairs

| Pair | Ratio | Requirement |
| --- | --- | --- |
| text / surface | 15.0 | 4.5 |
| text-2 / surface | 6.82 | 4.5 |
| muted / surface-3 (worst surface) | 4.56 | 4.5 |
| muted / surface-2 (selected row) | 5.14 | 4.5 |
| red / surface | 5.21 | 4.5 |
| on-primary #141415 / text | 15.7 | 4.5 |
| control boundary / surface | 3.25 | 3 (non-text) |
| control boundary / bg-0 | 3.19 | 3 (non-text) |
| gold / surface-2 (selection rule) | 7.54 | 3 (non-text) |

## Spacing

Scale: 0, 4, 8, 12, 16, 20, 24, 32, 48, 64, 96.

- Inside a control: 4–12. Between rows in a list: 8 to 12 of padding, with hairline dividers.
- Between cards, and between a grid and the next card: 16.
- Card padding: 24 (stat card 20, table card 12 so the table aligns to the card edge).
- Screen header to content: 32. Page edge: 32 (16 below 960px). Top of main: 48.
- Proximity: label → field 8, field → next label 16; stat label → figure 12, figure → note 8;
  section label → paragraph 8, paragraph → next section label 24. These are deliberate group steps.

## Alignment and keylines

- Detail panel: one start keyline for the image, headings, paragraphs and quotes. Quote text
  is inset 16 behind its rule.
- Table cells are vertically centered. Single-line cells (name, obstacle, price, status) do not wrap.
- Price and status in the inventory cards share a baseline. Buyer name and status in the
  detail header share a baseline.

## Radii

| Role | Token | Value | Usage |
| --- | --- | --- | --- |
| keycap | — | 4 | `kbd`, sort buttons, skeleton bars |
| small | `--radius-sm` | 6 | Thumbnails, filter options, Choose-file chip |
| control | `--radius-ctl` | 8 | Buttons, inputs, nav items, detail image, list rows |
| filter track | — | 10 | `.seg` (= 6 + 4 padding) |
| card | `--radius` | 12 | Cards, stat cards, toast |
| overlay | `--radius-panel` | 16 | Command palette |
| circle | 999 | — | The button while it shows its loader, status dots |

Nesting: inner = outer − padding, minimum 4.

## Borders and depth

- Depth comes from surface steps and hairlines. Shadows only on overlays: toast
  `0 12px 32px rgb(0 0 0 / .45)`, palette `0 24px 64px rgb(0 0 0 / .55)`, inventory card on hover.
- The primary button has one top highlight: `inset 0 1px 0 rgb(255 255 255 / .5)`.

## Icons

Inline SVG, line style, 1.5 stroke, 18px in the palette and drop zone, 15px in the Search
trigger. Icons take the color of their text role and never get their own color.

## Components

| Component | Height | Padding | Type | Radius | Classes |
| --- | --- | --- | --- | --- | --- |
| Button | 36 | 0 16 | body 500 | 8 | `.btn` + `ui-press ui-focus`; secondary and ghost add `ui-press--on-dark` |
| Primary button | 36 | 0 16 | body 500 | 8 | `.btn.primary` (fill `--text`, label #141415) |
| Nav item | 32 | 0 12 | body 500 | 8 | `ui-dim ui-focus`, `aria-current="page"` on the active one |
| Filter option | 28 | 0 12 | label 500 | 6 | `.seg button` + `ui-press ui-press--on-dark`, `aria-pressed` |
| Input, select | 36 | 0 12 | body | 8 | Border `--line-control`, focus border `--gold` |
| Search trigger | 32 | 0 4 0 12 | label | 8 | `ui-press ui-press--on-dark` |
| Table row | content | 12 8 | body | — | `tabindex=0`, Enter/Space select, ↑/↓ move, `aria-current` on the selected row |
| Status | — | — | label | — | Dot (6px) + word. Review ready green, approved gold, dismissed red, dormant ring |
| Drop zone | content | 24 | body | 8 | States: idle, file over window, over zone, loaded, reject. File input is visually hidden but focusable |

## Layout

- Max width 1440, centered. Breakpoints: 1100 (stat cards reflow), 960 (single column,
  wrapping top bar, nav scrolls).
- Grid children carry `min-width: 0`, so wide tables scroll inside their card and never widen the page.

## Motion

| Role | Value |
| --- | --- |
| press | 80ms down, held at least 90ms, 520ms spring release (`--ui-spring-pop`) |
| hover, color | 200ms `cubic-bezier(0.25, 0.1, 0.25, 1)` |
| focus ring | 160ms `cubic-bezier(0.2, 0, 0, 1)` |
| content swap | spring w 20 z 0.9, rise 8px, blur 6px; exit 90–110ms |
| indicators | two springs, leading edge w 30, trailing w 15 |
| button async | width spring w 24 z 0.88 → loader → drawn check or ✕ → back |
| skeleton | 1.6s opacity breathe while loading only |

Reduced motion: springs, travel and scale are removed; fills, focus, bloom, the loader and all
state changes stay.

## Voice and copy

- Sentence case. No trailing period on labels, buttons, captions or single-sentence toasts.
  Multi-sentence paragraphs keep their periods.
- No middle-dot strings and no arrows glued to links. Use separate fields, commas or parentheses.
- Money: `CAD $300,000`, with `≈ USD $222,222` as a reference line. Dates: `2025-09-03`.
- Helper text only when it adds a fact (for example the required CSV columns, or what reusing
  an event ID does). Screens do not narrate their own titles.

## Prohibited here

`background-glow`, `gradient-text`, `glow-shadow`, `tracked-caps-label`, `template-punctuation`,
`page-narration`, `border-accent-rounded` outside a selected state, italic emphasis.

## Discrepancies and exceptions

| Rule | Scope | Reason | Source |
| --- | --- | --- | --- |
| Gold left rule on quotes | Customer quotes only | The signature, not a card stripe | Direction |
| "Synthetic demo data" badge on every screen | Top bar | Honest labelling of fixture data in a pitch demo | Product |
| Vehicle render in every card | Inventory, tables | Slots for dealer photos the user will supply | `vehicles.js` |
| Liquid stretch and blur swaps | `motion.js` | Explicitly requested by the product owner | Conversation, 2026-11-28 |

## Long lists and the import flow

Added with the pagination change. Values are referenced by role from `frontend/styles.css` `:root`
(the current token source); none are new.

- **Pagination.** Any list that can exceed a screen shows one page at a time: restored customers
  (5 per page by default, a customer is two table rows), opportunities (10) and inventory cards (8).
  The pager sits under the list inside its card: range text ("Showing 1–10 of 73 opportunities"),
  a rows-per-page select, then at most seven page slots (`1 2 3 4 5 … 8`, `1 … 4 5 6 … 8`,
  `1 … 4 5 6 7 8`) so the control never changes width while paging. It is hidden when everything fits
  on the smallest page. Below 700px the numbers collapse to `‹ 3 of 8 ›`.
- **Page state.** Each list keeps its own page and size across re-renders and navigation. Changing
  a filter or sort returns to page 1. Arriving through an "Open" link jumps to the page that holds
  the selected row. Rows on other pages still update while a long task runs (note analysis).
- **Focus and scroll.** After paging, focus stays on the control that was used (or on the current
  page when Previous/Next runs out). If the list's top is above the viewport, it scrolls back into view.
- **Components.** Page button 40×40, radius `--radius-ctl`, current page on `--surface-3` with a
  `--control-border` outline and `aria-current="page"`. Select 40 tall. The pager is a `nav` with a
  label and a `role="status"` range.
- **Short reference lists** (rows to correct, duplicates) do not paginate: they scroll inside their
  card (max 18rem, sticky header, focusable region).
- **Import flow.** Steps are `Choose a CSV → Restore records → Analyze notes`. The next step gets
  `aria-current="step"`, the primary button and an `--accent` bordered panel with a one-line hint; done
  steps show a check. The panel turns `--positive` when analysis finishes and its hint links to
  Recovered opportunities. After restoring, focus moves to Analyze notes instead of the report, and the raw
  CSV preview collapses.

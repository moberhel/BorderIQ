# BorderIQ · BC Hacks 2026

**Give dead deals a second life.** BorderIQ restores old dealership CRM records, uses AI to read why each customer never bought, and flags when a change (a car arrives, a price drops, FX moves) makes the deal worth revisiting.

Stack: **Java 21** backend · **plain JavaScript** frontend · **PostgreSQL**.
All data is synthetic.

---

## Run it (5 minutes)

You need **Java 21+**, **Maven**, and either **Docker** (for Postgres) or a local PostgreSQL.

```bash
# 1. Database
docker compose up -d                 # starts Postgres on localhost:5432 (user/pass/db = borderiq)

# 2. Backend (also serves the frontend)
cd backend
mvn package                          # compiles, runs the 13 acceptance tests, builds target/borderiq.jar
java -jar target/borderiq.jar

# 3. Open http://localhost:8080
```

**No Docker or Postgres yet?** Run it with an in-memory store instead (data is lost on restart):

```bash
STORE=memory java -jar target/borderiq.jar            # macOS / Linux
$env:STORE="memory"; java -jar target/borderiq.jar    # Windows PowerShell
```

**Turn on real AI extraction:** set `ANTHROPIC_API_KEY` before starting. Without a key, a rule-based reader runs instead, and the UI shows "AI off · rule fallback" so nobody mistakes it for AI. **Never commit the key.**

| Env var | Default |
|---|---|
| `PORT` | `8080` |
| `STORE` | `postgres` (or `memory`) |
| `DATABASE_URL` | `jdbc:postgresql://localhost:5432/borderiq` |
| `DB_USER` / `DB_PASSWORD` | `borderiq` / `borderiq` |
| `ANTHROPIC_API_KEY` | not set, so the rule fallback runs |
| `BORDERIQ_MODEL` | `claude-sonnet-5-5` |
| `FRONTEND_DIR` | `../frontend` or `./frontend` |

Frontend files are served straight from disk with caching off, so **edit a `.js`/`.css` file and refresh**. You don't need to rebuild.

---

## The demo (spec page 09)

1. **Overview** → *Reset demo*.
2. **Legacy import** → *Use sample legacy file* → *Import*. You should see 12 rows, 3 rejected (bad date, unquoted comma, missing lead_id), Michael's duplicate merged and one possible duplicate flagged.
3. *Analyze notes*. Each lead gets its vehicle, budget, blocker and the exact quotes those came from.
4. **Demo events** → *Add to inventory* (Porsche 911 GT3 RS, CAD 300,000, event `evt-demo-gt3rs-arrival`).
   That's about USD 218,978 at 1.37, which fits Michael's USD 235,000 budget, so you get **one review-ready opportunity and one task**.
5. Click *Add to inventory* again with the same event ID. The replay is ignored and no duplicates are created.
6. **Recovered opportunities** → Michael → read the evidence → *Approve task*. The follow-up is queued as a simulation; nothing is sent.
7. Bonus: **Price changes** on the Urus to CAD 305,000. Sarah's price-blocked lead (USD 225k budget) becomes review-ready.

---

## Project layout and who owns what

```
backend/
  pom.xml
  src/main/java/com/borderiq/
    Models.java           ← SHARED CONTRACT (replaces the spec's TypeScript types). Group 1 owns it.
    App.java              ← HTTP server + every API route (one place to look)
    LegacyImporter.java   ← CSV validation, normalization, dedupe       (Group 1 + Group 3)
    Csv.java              ← CSV reader (quotes, commas, newlines)
    VehicleCatalog.java   ← canonical vehicle names + aliases            (Group 3 adds models here)
    NoteAnalyzer.java     ← AI extraction + validation + rule fallback  (Group 1)
    MatchRules.java       ← spec page 07 decision rules, pure Java      (Group 1)
    RecoveryService.java  ← the whole journey: import → analyze → events → tasks
    Store.java            ← storage interface
    PostgresStore.java    ← JDBC implementation
    MemoryStore.java      ← in-memory implementation (tests, no-DB mode)
  src/main/resources/
    schema.sql            ← tables, applied automatically on startup
    fixtures/legacy_crm.csv, fixtures/inventory.csv   ← demo data      (Group 3)
  src/test/java/com/borderiq/AcceptanceTest.java      ← spec acceptance tests (Group 3)
frontend/                                              (Group 2)
  index.html  styles.css
  api.js                  ← every fetch() call in one file
  app.js                  ← the four screens
```

The **AI only reads and quotes**. Plain Java decides everything else: each extracted field needs a quote that really appears in the note, the budget number has to appear inside its quote, and the vehicle has to be in the catalog. Anything that fails these checks becomes `null`. You can see this tested in `aiClaimsWithoutQuotesAreThrownAway`.

---

## API (JSON, snake_case, errors are `{"error": "..."}`)

| Route | Body | Returns |
|---|---|---|
| `POST /api/import` | raw CSV text (or `{"csv": "..."}`) | `summary`, `leads`, `rejected[]`, `duplicates[]` |
| `POST /api/analyze` | `{"lead_id": "1001"}` (optional `"note"`) | `lead`, `analysis` (with `evidence`, `discarded`), `opportunities` |
| `GET /api/opportunities` | none | `[{opportunity, lead, vehicle, task}]` |
| `POST /api/events` | see below | `duplicate`, `event`, `changed[]`, `message` |
| `POST /api/tasks/approve` | `{"task_id": "..."}` | `task`, `opportunity` |
| `POST /api/opportunities/dismiss` | `{"opportunity_id": "..."}` | opportunity |
| `GET /api/dashboard` | none | counts, `potential_pipeline_cad`, FX, `recent_activity` |
| `GET /api/leads` · `/api/inventory` · `/api/events` · `/api/catalog` | none | lists |
| `POST /api/reset` | `{}` | back to baseline |

Event examples:

```json
{"id":"evt-demo-gt3rs-arrival","type":"inventory.added","vehicle":{"make":"Porsche","model":"911 GT3 RS","price_cad":300000}}
{"id":"evt-demo-urus-drop","type":"vehicle.price_changed","vehicle_id":"veh-002","new_value":"305000"}
{"id":"evt-fx-1","type":"fx.updated","new_value":"1.40"}
```

Opportunity status: `dormant` (matched, but a blocker remains) → `review_ready` (old blocker resolved) → `approved` / `dismissed`.
Task `outreach`: `simulated_queued` only when consent is `yes`; otherwise `not_queued_no_consent`.

---

## Data dictionary (legacy CSV)

| Column | Rule |
|---|---|
| `lead_id` | required |
| `name`, `email` | at least one is required; same email or same lead_id = same customer (merged). Same name only = flagged, kept separate |
| `country`, `vehicle_interest`, `notes` | optional; notes are never edited |
| `inquiry_date` | `yyyy-mm-dd` (also accepts `yyyy/mm/dd`, `m/d/yyyy`); impossible dates are rejected |
| `contact_permission` | `yes` / `no` / blank (blank = `unknown`) |

## Tests

`cd backend && mvn test` runs every acceptance test from the spec: malformed rows, duplicates, unknowns staying unknown, wrong model, unavailable car, Michael's demo, safe replay, price drop, consent and reset. They use the in-memory store and the rule reader, so they need no database or API key.

## Out of scope (on purpose)

Customs or landed cost, import eligibility, real messaging, login, real VaultDrive integration. The USD figure is only a reference conversion: CAD price ÷ CAD per USD.

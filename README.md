# BorderIQ · BC Hacks 2026

**Give dead deals a second life.** BorderIQ restores old dealership CRM records, uses AI to read why each customer never bought, and flags when a change (a car arrives, a price drops, FX moves) makes the deal worth revisiting.

Stack: **Java 21** backend · **plain JavaScript** frontend · **PostgreSQL**.
All data is synthetic.

---

## Run it with Docker

You need **Docker with Compose**; the image builds the Java backend and includes the frontend. First create a local `.env` file with unique credentials (it is git-ignored):

```powershell
# In Windows PowerShell, from the repository root:
$dbPassword = [guid]::NewGuid().ToString("N") + [guid]::NewGuid().ToString("N")
$apiToken = [guid]::NewGuid().ToString("N") + [guid]::NewGuid().ToString("N")
"DB_PASSWORD=$dbPassword`nBORDERIQ_API_TOKEN=$apiToken" | Set-Content -Encoding ascii .env
docker compose up --build
```

Open [http://localhost:8080](http://localhost:8080). The browser asks for the API token; enter the value from `.env`. Compose starts PostgreSQL, waits for it to be ready, builds the app image (including running the Maven tests), and serves the website and API from the app container. PostgreSQL is private to the Compose network; the app is bound to localhost.

Keep `.env` private and backed up securely; it contains the API token and database password. For an existing database volume, rotate the PostgreSQL role password to match `DB_PASSWORD` before starting the updated app. Do not remove the volume if you need its data.

For production, put the app behind an HTTPS reverse proxy (configure TLS and HSTS there), protect and distribute the bearer token through a secrets manager, and configure an exact `ALLOWED_ORIGIN` only if a separate frontend origin is required. For a separate frontend, configure its API base URL to match that backend origin. This app uses a single shared admin token; it is not a multi-user identity system.

Stop the containers with `Ctrl+C`, or run `docker compose down`. To remove the database volume as well and reset stored data, run `docker compose down -v`.

To rebuild and run in the background, use `docker compose up --build -d`; view app logs with `docker compose logs -f app`.

**Running without Docker?** Install Java 21+ and Maven, build from `backend/` with `mvn package`, set a unique API token, then run with an in-memory store (data is lost on restart):

```bash
STORE=memory BORDERIQ_API_TOKEN="$(openssl rand -hex 32)" java -jar target/borderiq.jar  # macOS / Linux
$env:STORE="memory"; $env:BORDERIQ_API_TOKEN=([guid]::NewGuid().ToString("N") + [guid]::NewGuid().ToString("N")); java -jar target/borderiq.jar  # Windows PowerShell
```

**Turn on real AI extraction:** first confirm you have authority to process these CRM notes with Anthropic and have reviewed the applicable data-processing terms. Then set both `ANTHROPIC_NOTE_PROCESSING_ENABLED=true` and `ANTHROPIC_API_KEY` before starting. The API key alone does not enable note transfer. When analyzing, the UI asks for confirmation that notes and vehicle interests may be sent to Anthropic. Contact permission is separate from permission to process data with an AI provider. Without the explicit opt-in, the rule-based reader runs. **Never commit the key.**

| Env var | Default |
|---|---|
| `PORT` | `8080` |
| `STORE` | `postgres` (or `memory`) |
| `DATABASE_URL` | `jdbc:postgresql://localhost:5432/borderiq` |
| `DB_USER` | `borderiq` |
| `DB_PASSWORD` | required for PostgreSQL; set a unique value in `.env` |
| `BORDERIQ_API_TOKEN` | required; at least 32 characters |
| `ALLOWED_ORIGIN` | unset; set one exact origin only for a separate frontend |
| `BIND_ADDRESS` | `127.0.0.1` outside Docker; Docker image listens on its container interface |
| `ANTHROPIC_NOTE_PROCESSING_ENABLED` | `false` |
| `ANTHROPIC_API_KEY` | not used unless note processing is explicitly enabled |
| `BORDERIQ_MODEL` | `claude-sonnet-5-5` |
| `FRONTEND_DIR` | `../frontend` or `./frontend` |

Frontend files are served straight from disk with caching off, so **edit a `.js`/`.css` file and refresh**. You don't need to rebuild.

---

## The demo

1. **Overview** → *Reset demo*. Baseline inventory has 15 vehicles and FX is 1.35 CAD/USD.
2. **Legacy import** → choose *Use 10-row sample* to try a small file, or *Use full 100-row dataset* → *Import*. The full file restores 91 customers and merges 9 confirmed email duplicates; one record without a matching identity stays separate.
3. *Analyze notes*. Each lead gets its vehicle, budget, blocker and the exact quotes those came from.
4. **Demo events** → select reserved vehicle `veh-001` and use event ID `evt-001`. The 2023 Porsche 911 GT3 RS becomes available; its CAD 329,900 price is about USD 244,370 at 1.35, within lead `lead-001`'s USD 250,000 budget, so the lead becomes review-ready.
5. Replay *Vehicle arrives* with event ID `evt-001`. The replay is ignored and no duplicate opportunity or task is created.
6. **Recovered opportunities** → `lead-001` → read the evidence → *Approve task*. The follow-up is queued as a simulation; nothing is sent. Leads marked `prohibited` are never queued.
7. **Price changes** → set `veh-002` to CAD 389,900 with event ID `evt-002`; `lead-002` becomes review-ready. Set FX to 1.42 with event ID `evt-003` to resolve the Urus budget blocker for `lead-003`.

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
    fixtures/legacy_crm_sample.csv                    ← 10-row starter dataset
    fixtures/legacy_crm.csv, fixtures/inventory.csv   ← full demo data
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
| `POST /api/opportunities/dismiss` | `{"opportunity_id": "..."}` | `{"removed": true, "opportunity_id": "..."}`. Deletes the opportunity and its task. `409` for an approved opportunity |
| `POST /api/opportunities/promote` | `{"opportunity_id": "..."}` | `opportunity`, `task`. A rep's override: dormant → review ready. `409` unless the opportunity is dormant and its vehicle is still available |
| `GET /api/dashboard` | none | counts, `potential_pipeline_cad`, FX, `recent_activity` |
| `GET /api/leads` · `/api/inventory` · `/api/events` · `/api/catalog` | none | lists |
| `POST /api/reset` | `{}` | back to baseline |

Event examples:

```json
{"id":"evt-001","type":"inventory.added","vehicle_id":"veh-001"}
{"id":"evt-002","type":"vehicle.price_changed","vehicle_id":"veh-002","new_value":"389900"}
{"id":"evt-003","type":"fx.updated","new_value":"1.42"}
```

`GET /api/fixtures/legacy-crm-sample.csv` returns the starter file; `GET /api/fixtures/legacy-crm.csv` returns the full CRM dataset. Inventory records include year and status (`available`, `reserved`, or `sold`).

Opportunity status: `dormant` (matched, but a blocker remains) → `review_ready` (old blocker resolved, or a rep marked it ready by hand) → `approved`.

**Dismissing deletes.** A dismissed opportunity and its task are removed from the database, so the list never fills up with dead cases. Only a key (lead + vehicle + blocker) is kept in `dismissed_matches`, so the next event does not recreate the same case. That table is never listed or shown, and a demo reset clears it. Databases that still hold rows dismissed under the old behavior are cleaned up automatically at startup.

**Marking by hand.** A dormant opportunity can be marked review ready (`manually_promoted: true`). It gets its sales task, the blockers the rules found stay listed, and it stays review ready through later events until its vehicle stops matching. Approval still follows the contact-permission rule.
Task `outreach`: `simulated_queued` only when contact permission is `permitted`; otherwise `not_queued_no_consent`.

---

## Data dictionary (legacy CSV)

| Column | Rule |
|---|---|
| `lead_id` | required |
| `name`, `email` | at least one is required; same email or same lead_id = same customer (merged). Same name only = flagged, kept separate |
| `country`, `vehicle_interest`, `notes` | optional; notes are never edited |
| `inquiry_date` | `yyyy-mm-dd` (also accepts `yyyy/mm/dd`, `m/d/yyyy`); impossible dates are rejected |
| `contact_permission` | `permitted` / `prohibited` / blank (blank = `unknown`). Legacy `yes` / `no` inputs are normalized. |

## Tests

`cd backend && mvn test` runs 35 acceptance tests for malformed rows, the supplied sample and full datasets, consent mapping, duplicates, unknowns staying unknown, vehicle matching, reserved/sold inventory, availability recovery, price and FX changes, unresolved blockers, replay safety, consent and reset. They use the in-memory store and rule reader, so they need no database or API key.

## Synthetic metrics report

Run the aggregate-only evaluation from PowerShell against a local dataset directory containing `legacy_crm.csv`, `legacy_crm_sample.csv`, `inventory.csv`, `test_scenarios.json`, and `README_BorderIQ.txt`. Replace both example paths with local paths:

```powershell
docker run --rm -v "C:\path\to\Dealer-Form-Filler\backend:/work" -v "C:\path\to\dataset:/data:ro" -w /work maven:3.9-eclipse-temurin-21 mvn -q test exec:java '-Dexec.classpathScope=test' '-Dexec.mainClass=com.borderiq.PerformanceReport' '-Dexec.args=/data'
```

The report uses the in-memory store and offline rule reader. It does not read `.env`, connect to PostgreSQL, or call Anthropic, and it prints aggregate results only. Accuracy and precision/recall are reported as unavailable when the dataset lacks exhaustive ground-truth labels; this synthetic benchmark must not be presented as production performance.

## Scalability benchmark

The loopback HTTP benchmark generates synthetic CSV data and measures import time, event reassessment time, and concurrent dashboard reads at 100, 500, and 1,000 rows. It first warms the server with the largest requested dataset, then runs 10 warmups and 20 measured runs per size; dashboard load uses 10 warmups and 20 measured requests at each concurrency level (1, 4, and 8 clients). Timings include the loopback HTTP request but exclude container/network deployment, external AI, and multiple app instances. Synthetic analyzed lead fields are seeded directly; note-analysis latency is not measured.

Run against the in-memory store:

```powershell
docker run --rm -v "C:\path\to\Dealer-Form-Filler\backend:/work" -w /work maven:3.9-eclipse-temurin-21 mvn -q test exec:java '-Dexec.classpathScope=test' '-Dexec.mainClass=com.borderiq.ScalabilityReport' '-Dexec.args=memory'
```

You can optionally pass comma-separated row counts, for example `'-Dexec.args=memory 100,1000,5000'`. Each generated import must remain below the API's 2 MiB request limit.

To measure PostgreSQL, run `ScalabilityReport postgres` with `BORDERIQ_TEST_DATABASE_URL`, `BORDERIQ_TEST_DB_USER`, `BORDERIQ_TEST_DB_PASSWORD`, and `BORDERIQ_SCALE_CONFIRM_EMPTY_TEST_DB=YES_TRUNCATE` passed into the Maven container. This mode truncates all application tables between runs. Use only a disposable database whose name ends in `_test`; never point it at the demo or production database. The benchmark uses generated records only, does not read `.env`, and does not call Anthropic.

## PostgreSQL integration test

The PostgreSQL integration test verifies lead persistence and upserts across store instances. GitHub Actions runs it against a disposable PostgreSQL service for backend pull requests and pushes to `main`. To run it locally, set `BORDERIQ_TEST_DATABASE_URL`, `BORDERIQ_TEST_DB_USER`, and `BORDERIQ_TEST_DB_PASSWORD` for a dedicated disposable database ending in `_test`.

## Out of scope (on purpose)

Customs or landed cost, import eligibility, real messaging, login, real VaultDrive integration. The USD figure is only a reference conversion: CAD price ÷ CAD per USD.

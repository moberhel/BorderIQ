-- BorderIQ schema. Applied automatically at startup (safe to run many times).
-- Timestamps are ISO-8601 text to keep JSON <-> SQL simple for the hackathon.

CREATE TABLE IF NOT EXISTS leads (
    id                   TEXT PRIMARY KEY,
    name                 TEXT,
    email                TEXT,
    country              TEXT,
    raw_vehicle_interest TEXT,
    desired_make         TEXT,
    desired_model        TEXT,
    budget_amount        NUMERIC(14, 2),
    budget_currency      TEXT,
    blocker_type         TEXT CHECK (blocker_type IN ('price', 'unavailable', 'other')),
    source_note          TEXT,
    inquiry_date         DATE,
    contact_permission   TEXT NOT NULL DEFAULT 'unknown' CHECK (contact_permission IN ('permitted', 'prohibited', 'unknown')),
    merged_from          JSONB NOT NULL DEFAULT '[]',
    missing_fields       JSONB NOT NULL DEFAULT '[]',
    evidence             JSONB NOT NULL DEFAULT '{}',
    analysis_source      TEXT,
    analysis_warning     TEXT
);

ALTER TABLE leads DROP CONSTRAINT IF EXISTS leads_contact_permission_check;
UPDATE leads SET contact_permission = CASE LOWER(TRIM(contact_permission))
WHEN 'yes' THEN 'permitted'
WHEN 'y' THEN 'permitted'
WHEN 'true' THEN 'permitted'
WHEN '1' THEN 'permitted'
WHEN 'allowed' THEN 'permitted'
WHEN 'allow' THEN 'permitted'
WHEN 'opt-in' THEN 'permitted'
WHEN 'opted in' THEN 'permitted'
WHEN 'contact_me' THEN 'permitted'
WHEN 'consent given' THEN 'permitted'
WHEN 'no' THEN 'prohibited'
WHEN 'n' THEN 'prohibited'
WHEN 'false' THEN 'prohibited'
WHEN '0' THEN 'prohibited'
WHEN 'blocked' THEN 'prohibited'
WHEN 'deny' THEN 'prohibited'
WHEN 'denied' THEN 'prohibited'
WHEN 'opt-out' THEN 'prohibited'
WHEN 'opted out' THEN 'prohibited'
WHEN 'do not contact' THEN 'prohibited'
WHEN 'do-not-contact' THEN 'prohibited'
WHEN 'consent denied' THEN 'prohibited'
WHEN 'no contact' THEN 'prohibited'
WHEN 'permitted' THEN 'permitted'
WHEN 'prohibited' THEN 'prohibited'
WHEN 'unknown' THEN 'unknown'
WHEN '' THEN 'unknown'
ELSE 'unknown'
END;
ALTER TABLE leads ADD CONSTRAINT leads_contact_permission_check
    CHECK (contact_permission IN ('permitted', 'prohibited', 'unknown'));

CREATE TABLE IF NOT EXISTS vehicles (
    id         TEXT PRIMARY KEY,
    make       TEXT NOT NULL,
    model      TEXT NOT NULL,
    year       INTEGER,
    price_cad  NUMERIC(14, 2) NOT NULL,
    available  BOOLEAN NOT NULL,
    status     TEXT NOT NULL DEFAULT 'available' CHECK (status IN ('available', 'reserved', 'sold')),
    updated_at TEXT NOT NULL
);

ALTER TABLE vehicles ADD COLUMN IF NOT EXISTS year INTEGER;
ALTER TABLE vehicles ADD COLUMN IF NOT EXISTS status TEXT;
UPDATE vehicles SET status = CASE WHEN available THEN 'available' ELSE 'sold' END WHERE status IS NULL;
ALTER TABLE vehicles ALTER COLUMN status SET DEFAULT 'available';
ALTER TABLE vehicles ALTER COLUMN status SET NOT NULL;

CREATE TABLE IF NOT EXISTS events (
    id         TEXT PRIMARY KEY,
    type       TEXT NOT NULL CHECK (type IN ('inventory.added', 'vehicle.price_changed', 'fx.updated')),
    vehicle_id TEXT,
    old_value  TEXT,
    new_value  TEXT,
    timestamp  TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS opportunities (
    id                 TEXT PRIMARY KEY,
    lead_id            TEXT NOT NULL REFERENCES leads (id) ON DELETE CASCADE,
    vehicle_id         TEXT NOT NULL REFERENCES vehicles (id) ON DELETE CASCADE,
    status             TEXT NOT NULL CHECK (status IN ('dormant', 'review_ready', 'approved', 'dismissed')),
    match_reason       TEXT,
    previous_blocker   TEXT,
    change             TEXT,
    evidence           JSONB NOT NULL DEFAULT '{}',
    remaining_blockers JSONB NOT NULL DEFAULT '[]',
    reference_price    NUMERIC(14, 2),
    reference_currency TEXT,
    draft_message      TEXT,
    trigger_event_id   TEXT,
    created_at         TEXT NOT NULL,
    updated_at         TEXT NOT NULL
);

-- Spec rule: one opportunity per lead / vehicle / blocker combination.
CREATE UNIQUE INDEX IF NOT EXISTS opportunities_one_per_combo
    ON opportunities (lead_id, vehicle_id, COALESCE(previous_blocker, ''));

ALTER TABLE opportunities ADD COLUMN IF NOT EXISTS manually_promoted BOOLEAN NOT NULL DEFAULT false;

-- Dismissed matches are deleted, not kept. This key-only table remembers that a rep dismissed a
-- lead + vehicle + blocker, so the next event does not recreate it. It is never listed anywhere.
CREATE TABLE IF NOT EXISTS dismissed_matches (
    lead_id          TEXT NOT NULL REFERENCES leads (id) ON DELETE CASCADE,
    vehicle_id       TEXT NOT NULL REFERENCES vehicles (id) ON DELETE CASCADE,
    previous_blocker TEXT NOT NULL DEFAULT '',
    dismissed_at     TEXT NOT NULL,
    PRIMARY KEY (lead_id, vehicle_id, previous_blocker)
);

CREATE TABLE IF NOT EXISTS tasks (
    id             TEXT PRIMARY KEY,
    opportunity_id TEXT NOT NULL UNIQUE REFERENCES opportunities (id) ON DELETE CASCADE,
    action         TEXT NOT NULL,
    status         TEXT NOT NULL CHECK (status IN ('open', 'approved', 'dismissed')),
    outreach       TEXT,
    created_at     TEXT NOT NULL,
    approved_at    TEXT
);

CREATE TABLE IF NOT EXISTS settings (
    key   TEXT PRIMARY KEY,
    value TEXT
);

CREATE TABLE IF NOT EXISTS activity (
    id      BIGSERIAL PRIMARY KEY,
    at      TEXT NOT NULL,
    message TEXT NOT NULL
);

-- One-time clean-up of rows dismissed before dismissals were deleted: remember them, then remove them
-- (their tasks go with them). Safe to run on every start; afterwards there is nothing left to match.
INSERT INTO dismissed_matches (lead_id, vehicle_id, previous_blocker, dismissed_at)
SELECT lead_id, vehicle_id, COALESCE(previous_blocker, ''), updated_at FROM opportunities WHERE status = 'dismissed'
ON CONFLICT DO NOTHING;
DELETE FROM opportunities WHERE status = 'dismissed';

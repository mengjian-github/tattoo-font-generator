-- Page-event measurements reported by lib/shipsite-events.ts to
-- POST /api/_site/events. Additive only: table and indexes. Retention
-- (90-day cleanup) needs the owner's explicit authorization and is never a
-- side effect of an insert, so no deletion trigger lives here.
CREATE TABLE IF NOT EXISTS shipsite_events (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  path TEXT NOT NULL,
  props TEXT NOT NULL DEFAULT '{}',
  occurred_at TEXT NOT NULL,
  sid TEXT
);
CREATE INDEX IF NOT EXISTS idx_shipsite_events_occurred_at ON shipsite_events (occurred_at);
CREATE INDEX IF NOT EXISTS idx_shipsite_events_name ON shipsite_events (name, occurred_at);
CREATE INDEX IF NOT EXISTS idx_shipsite_events_sid ON shipsite_events (sid, occurred_at);

-- Platform sign-in sessions (written by lib/shipsite-auth.mjs and read by
-- this Worker's /api/auth/me and /api/auth/logout) and payment fulfillment
-- records (orders, and the Stripe event dedupe set shared by
-- /api/pay/webhook and the broker relay).
CREATE TABLE IF NOT EXISTS shipsite_sessions (
  id TEXT PRIMARY KEY,
  token_hash TEXT NOT NULL,
  user_sub TEXT,
  user_email TEXT,
  expires_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_shipsite_sessions_token ON shipsite_sessions (token_hash);

-- An earlier platform migration created shipsite_orders with an
-- incompatible layout; both databases are empty of order rows, so this
-- migration replaces the table with the schema this Worker reads and writes.
DROP TABLE IF EXISTS shipsite_orders;
CREATE TABLE shipsite_orders (
  order_id TEXT PRIMARY KEY,
  project_id TEXT,
  tier TEXT,
  period TEXT,
  amount_usd REAL,
  currency TEXT,
  amount_total INTEGER,
  livemode INTEGER,
  buyer_email TEXT,
  buyer_sub TEXT,
  status TEXT,
  stripe_session_id TEXT,
  stripe_subscription_id TEXT,
  stripe_charge_id TEXT,
  created_at TEXT,
  updated_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_shipsite_orders_session ON shipsite_orders (stripe_session_id);

CREATE TABLE IF NOT EXISTS shipsite_fulfilled_events (
  event_id TEXT PRIMARY KEY,
  type TEXT,
  received_at TEXT
);

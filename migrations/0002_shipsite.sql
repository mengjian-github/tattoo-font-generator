-- shipsite_sessions / shipsite_auth_identities match the column contract the
-- read-only platform module lib/shipsite-auth.mjs writes and the site's own
-- /api/auth/me and /api/auth/logout read (token_hash = SHA-256 hex of the
-- shipsite_session cookie token, expires_at as an ISO time).
CREATE TABLE IF NOT EXISTS shipsite_sessions (
  id TEXT PRIMARY KEY,
  token_hash TEXT UNIQUE NOT NULL,
  user_sub TEXT,
  user_email TEXT,
  expires_at TEXT NOT NULL,
  created_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_shipsite_sessions_token ON shipsite_sessions (token_hash);

CREATE TABLE IF NOT EXISTS shipsite_auth_identities (
  id TEXT PRIMARY KEY,
  user_sub TEXT UNIQUE,
  email TEXT,
  name TEXT,
  picture TEXT,
  created_at TEXT
);

-- Stripe fulfillment (shared by /api/pay/webhook and the platform relay).
CREATE TABLE IF NOT EXISTS shipsite_orders (
  id TEXT PRIMARY KEY,
  provider TEXT NOT NULL,
  provider_order_id TEXT NOT NULL,
  stripe_event_id TEXT,
  buyer_email TEXT,
  tier TEXT,
  currency TEXT,
  amount_cents INTEGER,
  livemode INTEGER DEFAULT 0,
  status TEXT NOT NULL,
  period TEXT,
  subscription_id TEXT,
  metadata TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (provider, provider_order_id)
);
CREATE INDEX IF NOT EXISTS idx_shipsite_orders_sub ON shipsite_orders (provider, subscription_id);

CREATE TABLE IF NOT EXISTS shipsite_entitlements (
  id TEXT PRIMARY KEY,
  order_id TEXT NOT NULL,
  buyer_email TEXT,
  tier TEXT,
  status TEXT NOT NULL,
  livemode INTEGER DEFAULT 0,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_shipsite_entitlements_order ON shipsite_entitlements (order_id);

CREATE TABLE IF NOT EXISTS shipsite_stripe_events (
  event_id TEXT PRIMARY KEY,
  event_type TEXT,
  processed_at INTEGER NOT NULL
);

-- Optional plan lookup table for /api/auth/me (site is free-only today; the
-- query is defensive and the table may stay empty).
CREATE TABLE IF NOT EXISTS shipsite_plans (
  id TEXT PRIMARY KEY,
  client_ref TEXT,
  tier TEXT,
  status TEXT,
  current_period_end TEXT
);
CREATE INDEX IF NOT EXISTS idx_shipsite_plans_ref ON shipsite_plans (client_ref, status);

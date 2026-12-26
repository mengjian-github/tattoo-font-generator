-- Contact and support messages, stored by the Worker's POST /api/_site/contact
-- (and its /api/contact, /api/support-message aliases).
CREATE TABLE IF NOT EXISTS shipsite_contact_messages (
  id TEXT PRIMARY KEY,
  path TEXT,
  payload TEXT,
  created_at TEXT NOT NULL
);

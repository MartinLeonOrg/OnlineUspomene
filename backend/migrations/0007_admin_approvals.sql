CREATE TABLE IF NOT EXISTS admin_sessions (
  digest TEXT PRIMARY KEY, subject TEXT NOT NULL, expires INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS admin_expiry ON admin_sessions(expires);
CREATE TABLE IF NOT EXISTS event_permissions (
  organizer_id INTEGER PRIMARY KEY REFERENCES organizers(id) ON DELETE CASCADE,
  state TEXT NOT NULL CHECK(state IN ('approved','revoked','used')),
  changed_by TEXT NOT NULL,
  changed_at INTEGER NOT NULL DEFAULT (unixepoch())
);

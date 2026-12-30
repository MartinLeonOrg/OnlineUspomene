CREATE TABLE organizers (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  email TEXT NOT NULL UNIQUE,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
ALTER TABLE events ADD COLUMN owner_id INTEGER REFERENCES organizers(id);
CREATE UNIQUE INDEX events_one_per_owner ON events(owner_id);
CREATE TABLE login_codes (
  id TEXT PRIMARY KEY, email TEXT NOT NULL, digest TEXT NOT NULL,
  attempts INTEGER NOT NULL DEFAULT 0, expires INTEGER NOT NULL
);
CREATE INDEX codes_expiry ON login_codes(expires);
CREATE TABLE login_limits (bucket TEXT PRIMARY KEY, hits INTEGER NOT NULL, expires INTEGER NOT NULL);
CREATE INDEX limits_expiry ON login_limits(expires);
CREATE TABLE organizer_sessions (
  digest TEXT PRIMARY KEY, organizer_id INTEGER NOT NULL REFERENCES organizers(id) ON DELETE CASCADE,
  expires INTEGER NOT NULL
);
CREATE INDEX sessions_expiry ON organizer_sessions(expires);

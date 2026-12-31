CREATE TABLE IF NOT EXISTS guests (
 id INTEGER PRIMARY KEY AUTOINCREMENT,event_id INTEGER NOT NULL REFERENCES events(id) ON DELETE CASCADE,
 name TEXT NOT NULL,email TEXT,phone TEXT,invited INTEGER DEFAULT 1,notes TEXT,created_at TEXT DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS qr_code_history (
 id INTEGER PRIMARY KEY AUTOINCREMENT,event_id INTEGER NOT NULL REFERENCES events(id) ON DELETE CASCADE,
 old_slug TEXT NOT NULL,replaced_at TEXT DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_guests_event_name ON guests(event_id, name);
CREATE INDEX IF NOT EXISTS idx_qr_history_event_time ON qr_code_history(event_id, replaced_at);

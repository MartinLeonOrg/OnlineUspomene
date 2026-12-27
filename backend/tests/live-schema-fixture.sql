-- LOCAL TEST ONLY: models the deployed table layout reported by the user.
CREATE TABLE events (
 id INTEGER PRIMARY KEY AUTOINCREMENT, slug TEXT NOT NULL UNIQUE, name TEXT NOT NULL,
 event_date TEXT, is_active INTEGER NOT NULL DEFAULT 1,
 created_at TEXT NOT NULL DEFAULT (datetime('now')), updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE photos (
 id INTEGER PRIMARY KEY AUTOINCREMENT, event_id INTEGER NOT NULL REFERENCES events(id) ON DELETE CASCADE,
 r2_key TEXT NOT NULL UNIQUE, original_name TEXT, content_type TEXT, file_size INTEGER,
 guest_name TEXT, message TEXT, status TEXT NOT NULL DEFAULT 'pending',
 created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE guests (
 id INTEGER PRIMARY KEY AUTOINCREMENT,event_id INTEGER NOT NULL REFERENCES events(id) ON DELETE CASCADE,
 name TEXT NOT NULL,email TEXT,phone TEXT,invited INTEGER DEFAULT 1,notes TEXT,created_at TEXT DEFAULT (datetime('now'))
);
CREATE TABLE qr_code_history (
 id INTEGER PRIMARY KEY AUTOINCREMENT,event_id INTEGER NOT NULL REFERENCES events(id) ON DELETE CASCADE,
 old_slug TEXT NOT NULL,replaced_at TEXT DEFAULT (datetime('now'))
);

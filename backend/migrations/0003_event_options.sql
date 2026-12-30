ALTER TABLE events ADD COLUMN options_json TEXT NOT NULL DEFAULT '{}';
ALTER TABLE photos ADD COLUMN challenge TEXT;
CREATE TABLE event_notes (
 id INTEGER PRIMARY KEY AUTOINCREMENT,
 event_id INTEGER NOT NULL REFERENCES events(id) ON DELETE CASCADE,
 visitor TEXT NOT NULL, guest TEXT NOT NULL, message TEXT NOT NULL,
 created_at TEXT NOT NULL DEFAULT (datetime('now')),
 UNIQUE(event_id,visitor)
);
CREATE TABLE photo_hearts (
 photo_id INTEGER NOT NULL REFERENCES photos(id) ON DELETE CASCADE,
 visitor TEXT NOT NULL, PRIMARY KEY(photo_id,visitor)
);

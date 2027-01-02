-- Ready media has always been immediately visible; keep rejected media hidden.
UPDATE photos SET status='approved' WHERE upload_state='ready' AND status='pending';
CREATE TABLE IF NOT EXISTS organizer_requests (
  organizer_id INTEGER NOT NULL REFERENCES organizers(id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK(kind IN ('setup','extension')),
  event_id INTEGER REFERENCES events(id) ON DELETE CASCADE,
  days INTEGER,
  min_total_days INTEGER,
  created_at INTEGER NOT NULL DEFAULT (unixepoch()),
  PRIMARY KEY (organizer_id,kind),
  CHECK ((kind='setup' AND event_id IS NULL AND days IS NULL AND min_total_days IS NULL)
    OR (kind='extension' AND event_id IS NOT NULL AND days IN (30,60,90) AND min_total_days>0))
);

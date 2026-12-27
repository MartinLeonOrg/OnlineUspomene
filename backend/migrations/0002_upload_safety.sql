-- Upgrade for the existing deployed schema (events, photos, guests, qr_code_history).
-- Run exactly once, after verifying the schema and creating a D1 bookmark.
-- Existing events retain their current availability (retention_days=0).
ALTER TABLE events ADD COLUMN storage_limit_bytes INTEGER NOT NULL DEFAULT 5368709120 CHECK(storage_limit_bytes > 0);
ALTER TABLE events ADD COLUMN retention_days INTEGER NOT NULL DEFAULT 0 CHECK(retention_days IN (0,30,90));

-- Existing photos remain ready/visible; new uploads reserve quota before writing to R2.
ALTER TABLE photos ADD COLUMN upload_state TEXT NOT NULL DEFAULT 'ready' CHECK(upload_state IN ('uploading','ready'));
ALTER TABLE photos ADD COLUMN upload_id TEXT;
ALTER TABLE photos ADD COLUMN upload_batch_id TEXT;
CREATE UNIQUE INDEX IF NOT EXISTS idx_photos_upload_id ON photos(upload_id);
CREATE INDEX IF NOT EXISTS idx_photos_event_upload_batch ON photos(event_id,upload_batch_id);
CREATE INDEX IF NOT EXISTS idx_photos_event_upload_state ON photos(event_id,upload_state);

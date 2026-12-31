ALTER TABLE organizers ADD COLUMN google_sub TEXT;
CREATE UNIQUE INDEX organizers_google_sub ON organizers(google_sub) WHERE google_sub IS NOT NULL;

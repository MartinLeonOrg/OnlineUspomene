-- Keep legacy events and the original 0/30/90 CHECK intact.
ALTER TABLE events ADD COLUMN plan_days INTEGER CHECK(plan_days IN (0,30,60,90));
ALTER TABLE events ADD COLUMN extra_days INTEGER NOT NULL DEFAULT 0 CHECK(extra_days BETWEEN 0 AND 3650);
ALTER TABLE organizers ADD COLUMN plan_name TEXT NOT NULL DEFAULT 'custom';
ALTER TABLE organizers ADD COLUMN price_cents INTEGER CHECK(price_cents BETWEEN 0 AND 99999999);
ALTER TABLE organizers ADD COLUMN paid_at INTEGER;
ALTER TABLE organizers ADD COLUMN package_gb INTEGER NOT NULL DEFAULT 5 CHECK(package_gb IN (5,10,20));
ALTER TABLE organizers ADD COLUMN package_days INTEGER NOT NULL DEFAULT 30 CHECK(package_days IN (30,60,90));
ALTER TABLE organizers ADD COLUMN admin_note TEXT NOT NULL DEFAULT '' CHECK(length(admin_note)<=1000);
ALTER TABLE organizers ADD COLUMN package_revision TEXT NOT NULL DEFAULT '';

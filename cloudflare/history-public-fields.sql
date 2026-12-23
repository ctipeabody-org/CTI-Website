-- Live schema verified 2026-12-23. Apply only missing columns after checking PRAGMA table_info.
ALTER TABLE item_collections ADD COLUMN date_label TEXT;
ALTER TABLE item_collections ADD COLUMN appear_on_timeline INTEGER NOT NULL DEFAULT 0 CHECK(appear_on_timeline IN (0,1));
-- Existing key_item_id and items.transcript are canonical. No data updates.

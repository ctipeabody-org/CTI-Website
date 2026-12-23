-- Apply once after checking PRAGMA table_info(item_collections).
-- Metadata only: preserve all existing IDs, records and memberships.
ALTER TABLE item_collections ADD COLUMN date_label TEXT;
ALTER TABLE item_collections ADD COLUMN appear_on_timeline INTEGER NOT NULL DEFAULT 0 CHECK(appear_on_timeline IN (0,1));

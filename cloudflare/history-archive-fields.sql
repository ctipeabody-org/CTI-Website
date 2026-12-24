-- Editor-only additions; public date, timeline and key fields already exist.
-- Apply only after live schema inspection and isolated tests.
-- Metadata only: preserve all existing IDs, records and memberships.
ALTER TABLE item_collections ADD COLUMN original_creator_person_id TEXT REFERENCES persons(person_id);
ALTER TABLE items ADD COLUMN creator_person_id TEXT REFERENCES persons(person_id);
CREATE TABLE IF NOT EXISTS archive_creators (
 collection_id TEXT NOT NULL REFERENCES item_collections(collection_id),
 person_id TEXT NOT NULL REFERENCES persons(person_id),
 added_by_person_id TEXT REFERENCES persons(person_id),
 created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
 PRIMARY KEY(collection_id,person_id)
);
CREATE INDEX IF NOT EXISTS archive_creators_person_idx ON archive_creators(person_id);
-- Existing identified-person associations remain intact; unknown slots are supplemental.
CREATE TABLE IF NOT EXISTS item_unknown_positions (
 item_id TEXT NOT NULL REFERENCES items(item_id),
 row_label TEXT NOT NULL DEFAULT '',
 display_order INTEGER NOT NULL CHECK(display_order>0),
 notes TEXT,
 PRIMARY KEY(item_id,row_label,display_order)
);

CREATE TABLE IF NOT EXISTS history_editor_audit (
 audit_id TEXT PRIMARY KEY,
 entity_type TEXT NOT NULL CHECK(entity_type IN ('item','archive')),
 entity_id TEXT NOT NULL,
 actor_person_id TEXT NOT NULL REFERENCES persons(person_id),
 before_json TEXT,
 after_json TEXT NOT NULL,
 created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

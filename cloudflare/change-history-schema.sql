CREATE TABLE IF NOT EXISTS change_history (
 change_id TEXT PRIMARY KEY,
 entity_type TEXT NOT NULL,
 entity_id TEXT NOT NULL,
 operation TEXT NOT NULL CHECK(operation IN ('create','update','delete','undo')),
 changed_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
 changed_by_person_id TEXT REFERENCES persons(person_id),
 changed_by_role TEXT NOT NULL,
 source TEXT NOT NULL,
 before_json TEXT NOT NULL CHECK(json_valid(before_json)),
 after_json TEXT NOT NULL CHECK(json_valid(after_json)),
 undo_of_change_id TEXT REFERENCES change_history(change_id),
 summary TEXT NOT NULL,
 CHECK(operation <> 'undo' OR undo_of_change_id IS NOT NULL)
);
CREATE INDEX IF NOT EXISTS change_history_entity_idx ON change_history(entity_type,entity_id,changed_at);
CREATE INDEX IF NOT EXISTS change_history_date_idx ON change_history(changed_at DESC,change_id);
CREATE INDEX IF NOT EXISTS change_history_actor_idx ON change_history(changed_by_person_id,changed_at);
CREATE TABLE IF NOT EXISTS change_asset_history (
 asset_change_id TEXT PRIMARY KEY,
 change_id TEXT NOT NULL REFERENCES change_history(change_id),
 asset_slot TEXT NOT NULL,
 canonical_path TEXT NOT NULL,
 previous_version_path TEXT,
 replacement_version_path TEXT,
 previous_sha256 TEXT,
 replacement_sha256 TEXT,
 UNIQUE(change_id,asset_slot)
);
CREATE TABLE IF NOT EXISTS change_history_confirmations (
 change_id TEXT PRIMARY KEY REFERENCES change_history(change_id),
 confirmed_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
 confirmed_by_person_id TEXT NOT NULL REFERENCES persons(person_id),
 confirmed_by_role TEXT NOT NULL
);

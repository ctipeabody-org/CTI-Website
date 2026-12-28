-- Additive workflow state only. Do not rewrite existing historical records.
CREATE TABLE IF NOT EXISTS history_edit_proposals (
 proposal_id TEXT PRIMARY KEY,
 kind TEXT NOT NULL CHECK(kind IN ('item','archive','identification')),
 entity_id TEXT NOT NULL,
 submitted_by_person_id TEXT NOT NULL REFERENCES persons(person_id),
 submitted_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
 public_before_json TEXT NOT NULL CHECK(json_valid(public_before_json)),
 expected_json TEXT NOT NULL CHECK(json_valid(expected_json)),
 patch_json TEXT NOT NULL CHECK(json_valid(patch_json)),
 reason TEXT NOT NULL,
 status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','approved','rejected')),
 reviewed_by_person_id TEXT REFERENCES persons(person_id),
 reviewed_at TEXT,
 review_note TEXT,
 change_id TEXT REFERENCES change_history(change_id)
);
CREATE INDEX IF NOT EXISTS history_proposals_status ON history_edit_proposals(status,submitted_at);
CREATE TABLE IF NOT EXISTS history_identification_layout (
 item_id TEXT NOT NULL REFERENCES items(item_id),
 person_id TEXT NOT NULL REFERENCES persons(person_id),
 row_label TEXT NOT NULL DEFAULT '',
 identified_by_person_id TEXT REFERENCES persons(person_id),
 PRIMARY KEY(item_id,person_id)
);
CREATE TABLE IF NOT EXISTS history_withdrawn_derivatives (
 item_id TEXT NOT NULL REFERENCES items(item_id),
 github_path TEXT NOT NULL,
 change_id TEXT NOT NULL REFERENCES change_history(change_id),
 PRIMARY KEY(item_id,github_path)
);
CREATE TABLE IF NOT EXISTS history_upload_recovery (
 ticket TEXT PRIMARY KEY,
 client_key TEXT NOT NULL,
 actor_person_id TEXT NOT NULL REFERENCES persons(person_id),
 upload_type TEXT NOT NULL CHECK(upload_type IN ('original','enhancement')),
 item_id TEXT NOT NULL,
 asset_path TEXT NOT NULL UNIQUE,
 payload_json TEXT NOT NULL CHECK(json_valid(payload_json)),
 state TEXT NOT NULL DEFAULT 'pending' CHECK(state IN ('pending','complete')),
 created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
 UNIQUE(actor_person_id,upload_type,client_key)
);
CREATE INDEX IF NOT EXISTS history_recovery_actor ON history_upload_recovery(actor_person_id,state);
CREATE UNIQUE INDEX IF NOT EXISTS history_recovery_original_item ON history_upload_recovery(item_id) WHERE upload_type='original';

-- Private, immutable draft bytes. Existing public historical originals and records are untouched.
CREATE TABLE IF NOT EXISTS history_private_assets (
 path TEXT PRIMARY KEY,
 sha256 TEXT NOT NULL CHECK(length(sha256)=64),
 size_bytes INTEGER NOT NULL CHECK(size_bytes>0 AND size_bytes<=20971520),
 created_by_person_id TEXT NOT NULL REFERENCES persons(person_id),
 created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
 state TEXT NOT NULL DEFAULT 'writing' CHECK(state IN ('writing','ready','replicated'))
);
CREATE TABLE IF NOT EXISTS history_private_asset_chunks (
 path TEXT NOT NULL REFERENCES history_private_assets(path),
 chunk_number INTEGER NOT NULL CHECK(chunk_number>=0),
 content BLOB NOT NULL,
 PRIMARY KEY(path,chunk_number)
);

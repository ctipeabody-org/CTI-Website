-- Private, immutable portrait versions. Never served as public static assets.
CREATE TABLE IF NOT EXISTS portrait_versions (
 person_id TEXT NOT NULL REFERENCES persons(person_id),
 version_number INTEGER NOT NULL CHECK(version_number>0),
 filename TEXT NOT NULL UNIQUE,
 jpeg_bytes BLOB NOT NULL,
 sha256 TEXT NOT NULL CHECK(length(sha256)=64),
 archived_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
 archived_by_person_id TEXT NOT NULL REFERENCES persons(person_id),
 PRIMARY KEY(person_id,version_number),
 CHECK(filename=person_id||'-v'||printf('%03d',version_number)||'.jpg'),
 CHECK(length(jpeg_bytes)>0 AND length(jpeg_bytes)<=1500000)
);

CREATE TABLE items (
 item_id TEXT PRIMARY KEY CHECK(length(item_id)=8 AND item_id GLOB 'ID[0-9][0-9][0-9][0-9][0-9][0-9]'),
 title TEXT NOT NULL, item_type TEXT NOT NULL, caption TEXT, description TEXT, date_label TEXT,
 publication_status TEXT NOT NULL DEFAULT 'draft', intake_status TEXT NOT NULL DEFAULT 'incomplete' CHECK(intake_status IN ('incomplete','complete')),
 original_caption TEXT, provenance TEXT, legacy_metadata_json TEXT
);
CREATE TABLE item_id_aliases (legacy_id TEXT PRIMARY KEY,item_id TEXT NOT NULL REFERENCES items(item_id));
CREATE TABLE item_files (
 file_id TEXT PRIMARY KEY,item_id TEXT NOT NULL REFERENCES items(item_id),
 role TEXT NOT NULL CHECK(role IN ('original','enhanced','thumbnail','sepia','transcription','supplement','source_candidate')),
 sequence INTEGER NOT NULL CHECK(sequence>0), revision INTEGER NOT NULL DEFAULT 1 CHECK(revision>0),
 github_path TEXT, source_reference TEXT, verification_status TEXT NOT NULL DEFAULT 'unverified',
 width INTEGER,height INTEGER,notes TEXT,
 CHECK(github_path IS NOT NULL OR source_reference IS NOT NULL),
 UNIQUE(item_id,role,sequence,revision)
);
CREATE TABLE item_persons (
 item_id TEXT NOT NULL REFERENCES items(item_id),person_id TEXT NOT NULL REFERENCES persons(person_id),
 display_order INTEGER,identification_status TEXT NOT NULL DEFAULT 'confirmed',notes TEXT,
 PRIMARY KEY(item_id,person_id)
);
CREATE TABLE item_collections (
 collection_id TEXT PRIMARY KEY,collection_type TEXT NOT NULL CHECK(collection_type IN ('archive','album','other')),
 title TEXT NOT NULL,description TEXT,cover_item_id TEXT REFERENCES items(item_id),
 publication_status TEXT NOT NULL DEFAULT 'draft',legacy_url TEXT
);
CREATE TABLE item_collection_memberships (
 collection_id TEXT NOT NULL REFERENCES item_collections(collection_id),item_id TEXT NOT NULL REFERENCES items(item_id),
 display_order INTEGER NOT NULL DEFAULT 0,notes TEXT,PRIMARY KEY(collection_id,item_id)
);
CREATE TABLE item_sources (
 source_id TEXT PRIMARY KEY,item_id TEXT NOT NULL REFERENCES items(item_id),citation TEXT,acknowledgment TEXT,source_reference TEXT,notes TEXT
);
CREATE TABLE item_relationships (
 item_id TEXT NOT NULL REFERENCES items(item_id),related_item_id TEXT NOT NULL REFERENCES items(item_id),
 relationship_type TEXT NOT NULL,notes TEXT,CHECK(item_id<>related_item_id),PRIMARY KEY(item_id,related_item_id,relationship_type)
);
CREATE INDEX item_files_item_idx ON item_files(item_id);
CREATE INDEX item_persons_person_idx ON item_persons(person_id);
CREATE INDEX item_collection_memberships_item_idx ON item_collection_memberships(item_id);
CREATE TRIGGER items_complete_guard BEFORE UPDATE OF intake_status ON items
WHEN NEW.intake_status='complete' AND (
 NOT EXISTS(SELECT 1 FROM item_files WHERE item_id=NEW.item_id AND role='original' AND github_path IS NOT NULL AND verification_status='verified')
 OR NOT EXISTS(SELECT 1 FROM item_files WHERE item_id=NEW.item_id AND role='thumbnail' AND github_path IS NOT NULL AND verification_status='verified' AND ((width=800 AND height=600) OR (width=600 AND height=800)))
) BEGIN SELECT RAISE(ABORT,'Verified original and 800x600 landscape or 600x800 portrait thumbnail required'); END;
CREATE TRIGGER items_insert_guard BEFORE INSERT ON items WHEN NEW.intake_status='complete'
BEGIN SELECT RAISE(ABORT,'Register files before completing intake'); END;
CREATE TRIGGER item_files_delete_guard BEFORE DELETE ON item_files
WHEN OLD.role='original' OR EXISTS(SELECT 1 FROM items WHERE item_id=OLD.item_id AND intake_status='complete')
BEGIN SELECT RAISE(ABORT,'Preserve original files and reopen intake before file removal'); END;
CREATE TRIGGER item_files_update_guard BEFORE UPDATE ON item_files
WHEN OLD.role='original' OR EXISTS(SELECT 1 FROM items WHERE item_id=OLD.item_id AND intake_status='complete')
BEGIN SELECT RAISE(ABORT,'Preserve original files and reopen intake before file changes'); END;

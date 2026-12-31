-- One transient recovery journal per Person; portrait bytes are stored only
-- in the existing private portrait_versions table. No historic images copied.
CREATE TABLE IF NOT EXISTS directory_portrait_recovery (
 person_id TEXT PRIMARY KEY REFERENCES persons(person_id),
 operation_id TEXT NOT NULL UNIQUE,
 expected_path TEXT,
 expected_revision TEXT,
 prior_version TEXT REFERENCES portrait_versions(filename),
 next_version TEXT REFERENCES portrait_versions(filename),
 state TEXT NOT NULL CHECK(state IN ('preparing','ready','recovery_required','recovering')),
 started_epoch INTEGER NOT NULL DEFAULT (unixepoch('now'))
);

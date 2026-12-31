-- The prior checkbox permitted name and portrait only, not contact disclosure.
-- Reset existing opt-ins to private and preserve evidence of prior consent.
-- Run exactly once from the versioned deployment guard.
INSERT INTO change_history(change_id,entity_type,entity_id,operation,changed_by_role,source,before_json,after_json,summary)
SELECT lower(hex(randomblob(16))),'Person',person_id,'update','system','Directory Privacy Migration',
 json_object('opted_in',opted_in,'consent_at',consent_at),
 json_object('opted_in',0,'consent_at',NULL),
 'Directory consent reset; member must select a new privacy level'
FROM person_directory_preferences WHERE opted_in=1;
CREATE TABLE person_directory_preferences_next (
 person_id TEXT PRIMARY KEY REFERENCES persons(person_id),
 opted_in INTEGER NOT NULL DEFAULT 0 CHECK(typeof(opted_in)='integer' AND opted_in>=0),
 consent_at TEXT
);
INSERT INTO person_directory_preferences_next(person_id,opted_in,consent_at)
SELECT person_id,0,NULL FROM person_directory_preferences;
DROP TABLE person_directory_preferences;
ALTER TABLE person_directory_preferences_next RENAME TO person_directory_preferences;

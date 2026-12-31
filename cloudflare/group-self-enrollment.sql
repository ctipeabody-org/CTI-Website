-- Applied exactly once by the guarded D1 migration in the deploy workflow.
-- Existing memberships are untouched; new and existing definitions fail closed
-- until an authorized administrator explicitly enables self-enrollment.
ALTER TABLE person_groups ADD COLUMN self_enrollment INTEGER NOT NULL DEFAULT 0 CHECK(self_enrollment IN (0,1));

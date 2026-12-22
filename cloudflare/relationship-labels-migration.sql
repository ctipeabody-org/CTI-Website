-- Labels describe the other person from each endpoint's perspective.
-- Existing labels remain NULL until verified; never infer in-law status.
ALTER TABLE relationships ADD COLUMN relationship_label TEXT;
ALTER TABLE relationships ADD COLUMN reciprocal_label TEXT;

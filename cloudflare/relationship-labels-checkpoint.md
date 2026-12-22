# Relationship labels — implementation checkpoint

- Canonical relationship type remains classification; directional labels preserve actual wording, including in-law relationships.
- relationship_label describes person 2 from person 1; reciprocal_label describes person 1 from person 2. Resolve from the intended person's perspective. Prefer explicit label, otherwise correctly oriented canonical type. Never infer gender or in-law status from an unlabeled record.
- Original submission remains in audit provenance; conflicting labels require review.
- Public memorial screen and PDF share a renderer accepting only explicitly public-approved remembered-by entries; never publish private subscribers. Structured entries use name, relationshipLabel, canonicalLabel (already oriented by API).
- Committed: relationship-labels-migration.sql, API insert support, memorial screen/PDF renderer.
- Pending: apply D1 migration before Worker deployment; verify public consent source and implement API projection; Persons Editor label editing and review; all notification/report consumers; test both directions and missing-label fallback; verify print output. No live mail or database migration performed.

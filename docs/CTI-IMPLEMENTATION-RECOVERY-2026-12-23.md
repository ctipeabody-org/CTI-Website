# CTI implementation recovery — 2026-12-23

Resume implementation on main, not planning. No deployment until verified. Authorization already granted. Work in complete tested packages; do not stop after individual commits.

## Checkpoint
Last known application commit 402f96547e4ecd474f6c9d95fb3a25ba18a59fa1. Inspect current HEAD before editing. Foundational D1 Miniflare batch/overflow rollback and syntax workflow run 51336757748 succeeded for commit 572b1a3f95fd96e61e03119993bba6ed583dd603, NOT the later frontend change. Earlier claimed local tests were not actually executed; disregard them. No full package certified complete. No deployment.

Primary files cloudflare/cti-admin-api.js, admin/contacts.html, admin/groups.html. Latest frontend change locks controls during save and separates portrait retry after relational success; inspect retry dirty state, navigation and stale snapshots.

## Acceptance packages
1. Unified /directory/me?action=save: one D1 batch, validate whole draft, all-record concurrency, collective relationship graph, duplicates, auth email protection, rollback, draft retention, accurate errors, dirty state/discard, audit. Remove obsolete sequential POST endpoints after replacement verified. Test successful, invalid, stale, unauthorized and rollback.
2. Family: permanent IDs, living/deceased, Friend and Other valid, directional labels, add/edit/remove, independent Meldatho subscriptions default checked for deceased; removal does not remove subscription; Remembered By is not a relationship; preserve source evidence; prevent duplicate/circular links.
3. Canonical household addresses and associations, dedupe, protect other persons, unified save.
4. Directory: living current opted-in only, server eligibility, independent portrait/email/phone/address visibility, private other data, editing independent of opt-in, alphabetical search, list/photo views, Edit My Information right of heading, default Directory.
5. Portrait: canonical 600x800 JPEG, preview normalize, reuse memorial infrastructure, private versions/restore/audit, CSS resize, living authorization, compensating external GitHub writes.
6. Dynamic Groups, explicit admin self-service setting (not board_can_add), protect Membership/Board/Founders/Presidents/historical leadership/automatic Meldatho month groups, positions/dates/order, unified save.
7. Attributable before/after history, actor role, restore, source evidence.
8. Canonical congregant contact workspace outside Board admin; retain staff admin; remove redundant interfaces; embedded authentication, hide fields after login, Editing as, session continuity and server revoke on signout, large accessible controls.
9. Migrations, integrity, syntax, unit/integration/e2e/privacy/concurrency/rollback/portrait/navigation/CI, remove obsolete paths and independently verify. No deployment before verification.

## Execution
Use local clone and terminal if available; otherwise GitHub connector. Inspect existing workflows before changes. Do not invent tests or claim completion from syntax checks. Existing .github/workflows/directory-transaction-check.yml tests D1 primitive only. Extend to real endpoint and browser tests. Preserve existing source evidence. No duplicate legacy structures. User does not want repeated prompts or status-only turns. Report actual blockers and exact errors, attempt alternatives.

# CTI Website — Development Checkpoint
2026-12-17

## Status
Shared administration framework integrated across existing administrative tools, excluding login. Six navigation sections: Home, Rabbi, Database, Communications, Website, Settings. Shared logo, navigation, canonical public CSS theme tokens, dashboard, disabled restricted sections. Appearance preferences and publishing restrictions preserved. Legacy local export tools retain prior access behavior. Visual and functional verification pending.

## Database review
Contact, Relationship and Communication Review implemented; contact methods add/edit/remove, membership and life status, relationships and anniversaries, email verification and bounceback processing. Production save behavior and completeness require testing. Contact removal currently immediate after confirmation; other edits may use multiple API calls and are not atomic. Do not assume production life/membership classifications were applied without confirmation.

## Permissions
See admin/PERMISSIONS-ROADMAP.md. Rabbi retains existing control. Future multi-role and granular read/write/delete/publish/manage, interactive read-only forms and suggested edit approvals are deferred. No new access granted.

## Resume sequence
1. Read-only inventory and live visual regression check of admin pages and role navigation; verify canonical theme and appearance controls.
2. Test review CRUD, filters, scroll, save feedback, relationships, email verification and audit on authorized test records; verify Cloudflare integrity.
3. Reconcile contacts and mailing lists with Joanne; confirm reviewed deceased classifications and remaining living classifications, membership exceptions, associations and email status.
4. Connect composer to database recipient selection, preview, test send and delivery history; preserve delivery lock until approved testing. Legacy sender remains disconnected from relational recipient selection.
5. Controlled email activation only after explicit approval.

## Boundaries
No new dues, banking, auctions, governance, directory or permissions expansion now. No production records or email delivery settings intentionally changed by administration redesign. GitHub commits exist; live deployment and regression testing not independently confirmed. Shared shell is not a substitute for backend authorization.

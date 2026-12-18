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

## Separate archive development workstream
User identified archive administration as requiring substantial further work. Shared shell integration is not archive completion. Begin with read-only audit of existing archive/gallery schemas, editors, assets, original documents, thumbnails, enhanced images, captions, source acknowledgments, newsletter inventory, and links to people and leadership. Preserve established archive index title -> archive entry and thumbnail -> gallery entry -> original photograph navigation. Prefer reusable database-driven templates and permanent IDs; preserve originals and existing records. Evaluate document intake, linked historical entities, search, asset reconciliation and unified editors as proposed scope, subject to review before implementation. Keep this distinct from immediate email readiness work.

### Congregant archive contributions — approved future requirement
Every congregant may submit new archive entries, historical photographs/documents/newsletters, recollections, family histories, identifications and corrections to existing records without administrative access. Provide a dedicated contribution interface and private submission queue; preserve original uploads, contributor identity, provenance and proposed links. Reuse the future suggestion/approval architecture for both new records and corrections. Authorized archive editors review, reconcile duplicates, verify sources and approve incorporation; public publishing requires separate authorization and appropriate consent/privacy review. No automatic publication. Proposed interface label: Contribute to Our History. Implementation deferred to archive workstream; no access changes now.

### Photograph identification — future requirement
Congregant photograph identification must select existing people from the relational database using permanent person IDs, not merely free-text captions. Model photograph-person links as many-to-many. Proposed metadata: position/region, confidence, submitter, provenance and approval status. If no match exists, allow a proposed new person for authorized review, not direct creation. Congregant search must expose only authorized identification-safe names/disambiguators, not private contact or membership data. Review before canonical links or public identification are published. Position tagging and confidence UI are proposed design details, not yet approved implementation.

### Simplified photograph identification — saved design idea
Prefer traditional left-to-right ordered identification lists over graphical face tagging. Select people by permanent person ID from an identification-safe database selector. Allow Unknown placeholders to preserve ordering, reorder entries, and optionally group larger photographs into front/middle/back rows (each left to right). Generate captions from the ordered identifications. Suggested schema: photograph ID, nullable person ID for unknown placeholders, row number, position number, and standard submission/approval metadata. Allow optional notes and proposed new person records when no match exists. Defer facial recognition, image-coordinate tagging, interactive overlays and confidence scoring. This supersedes the earlier complex UI proposal as the preferred design idea; implementation remains deferred pending archive requirements review.

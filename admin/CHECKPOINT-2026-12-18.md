# CTI administration checkpoint — 2026-12-18

## Implemented in GitHub; live browser verification pending
- Shared email framework templates/email/framework.html and reusable catalog index.json; template maker and custom save-as-template.
- Torah Studio: selection, scheduling and approval at top; source/podcast status; automatic Reader and Friday Email previews side by side. Original Drive files read-only.
- Shared modal content editor admin/content-editor.js used by Torah Studio and Communications. Save returns to originating preview; cancel warns on unsaved edits. No popup editing bridge. Current editor is text/Markdown, not rich text. Latest Communications commit 1dff05f7a434ae40e6d34647165c068565a03dd6.
- Verify actual browser behavior, especially edit button bindings, rendering, draft persistence, permissions and schedule preservation. Syntax checks are not browser tests.
- Delivery remains locked; existing service announcement test path is separate and limited to one test recipient.

## Approved next architecture
Activity-oriented workspaces: Torah Studio and Secretary Events & Services. Events, service schedules and emergency notifications each enter structured information once, with automatically generated website and email previews side by side. Independent wording edits via shared modal; canonical dates/times/location remain shared. Independent website and email approvals; website-only updates permitted. Emergency immediate notification supported in future; existing announcement is service-specific. Preserve existing event CRUD, service recurrence/overrides, announcement expiry and newsletter Excel export. Consolidate existing pages, not parallel tools. Communications handles general correspondence and common delivery/history. Scheduling controls above previews. Email scheduling and general emergency publication require backend work.

## Automatic communications — approved
Permanent system templates Birthday, Anniversary, Meldatho in Email Template Maker. Stable IDs protected from deletion; editable wording, automatic sample preview, standard framework and common editor. One global on/off switch per type, initially OFF; editing does not enable delivery. No routine approvals, separate admin pages, separate schedulers or email engines. Birthday from living Person birth date; anniversary from linked marriage/anniversary records, address both spouses, deduplicate shared addresses; Meldatho from memorial observance and remembered-by relationships. Respect recipient eligibility/preferences, suppress duplicates, record delivery history. Exact timing, eligibility and activation approval still open. Switches must be private backend settings, not public template data. Keep existing specialized tools until equivalent functionality verified; then retire redundant pages.

## Next implementation order (recommended, not yet approved as fixed sequence)
1. Browser verify current shared editor and preview-first workflow; repair any regressions.
2. Consolidate Events/Services/emergency preview workspace in place using existing APIs; keep sending disabled.
3. Common rendering and Markdown/Word import; template placeholder support.
4. Permanent automatic templates and private switches default OFF; shared backend recipient resolution, scheduling, idempotency, audit, controlled tests before activation.
5. Retire redundant legacy pages only after verified parity.

## Boundaries
No Item/Archive database implementation until explicitly reopened. Leadership rebuild deferred until admin foundation ready. No live delivery activation or data migration authorized by this checkpoint. Prior checkpoint admin/CHECKPOINT-2026-12-17.md remains historical context.

## Later decisions and implementation — supersedes earlier navigation terminology
- Primary tabs Rabbi, Operations, Persons, Items, Archives, Directory, Settings, System. No Home tab. Operations replaces Secretary workspace; Secretary remains role. System contains technical diagnostics, future independent additive System Administrator role. Existing backend permissions unchanged. Hide unauthorized tabs. Role landing currently uses existing accessible pages; Board lands on Meldathos until Persons permissions implemented.
- Persons relational editing; Directory individual contact editing, shared canonical Person and portrait selector. Directory public/member-facing opt-in disabled. Living current members default. Initial shared-mode implementation bbc9f9e233c50a3491563f627145789706125e30 and navigation 9c8aa8ef9ab81b07883699ef4872c52bc9cd4949. Address/portrait editing and full separation still pending. Move maintenance controls into System next. No public directory access granted.
- Navigation and Zoom relocation commits 678536b039ef206b4ac364d7aecbfc8b8e21efcc, 1bd978d421064d3e481f499b3bc6068acc2085c6, 3f7855b27414d32f041e36feac22b4bee09ddcdf.
- Congregant new Person, Relationship, Item or Archive creates complete permanent record pending approval; original and generated thumbnail privately staged for Items. Pending records excluded from ordinary display and operational communications. Existing record edits proposed separately. Independent approval, visibility, publication. Notify submitter and Secretary by email on submission. Outcome notification, universal approval queue, duplicate warnings, My Submissions, audit history and common delivery queue recommended; confirm details before implementation. No live sending or historical schema implementation authorized.
- Phase 2 paired activity previews implemented in events and schedule pages; no live email sending. Full single-workspace consolidation, independent wording persistence, Word import and backend delivery remain pending.

## My Account — approved future architecture
Individual authenticated accounts linked to permanent Person IDs. My Account available independently of administrative roles. Owners may directly update their own personal information without approval; audit changes, verify login email changes. Personal profile, communication preferences, directory consent, My Submissions, memorial observances, account security, household view and future dues/payment history. Other persons' information and relationships require review; membership classification and financial adjustments restricted. Separate membership accounts from Person identities; spouses may share a dues account while retaining individual logins. Future statements, balances, auction pledges, receipts, online payments and donations via external payment processor; no local card/bank credentials or full banking/accounting system. Household authority and shared financial access require further decisions. Architect now, implement only when authentication and membership-account foundations are ready. No payment activation or permissions expansion authorized.


## Scope control — December 18, 08:18

Person Maintenance has been extracted from contacts.html into System/person-maintenance.html (actual repository path admin/person-maintenance.html); existing ID verification/repair and portrait import retained. Directory mode displays existing portraits and read-only household addresses. No person data changed. Syntax checks only.

Finish current construction first: basic household assignment/address editing, portrait upload, Operations consolidation, shared content editor/imports, permanent templates and automatic communication controls, backend integration and retirement of redundant controls, then comprehensive testing. Delivery remains disabled.

Deferred subsequent work: preserve Person Profile shape; intuitive Spouse (Add Spouse if absent), Children and other family headings; reusable type-to-search existing Person or create new; require valid contact point for new living Persons (direct email/phone or linked parent/guardian/designated contact, no duplicated contact details); historical exceptions; atomic create/link, reciprocal relationship and duplicate checks, optional anniversary, explicit shared household confirmation. Extend Person Maintenance with household/relationship verification. No new navigation or profile redesign now; Persons and Directory remain, independent Households workspace undecided. Individual accounts/permissions/submissions and leadership rebuild remain subsequent work. Historical Item/Archive implementation remains explicitly on hold; future Item & Archive Maintenance read-only verification and individually confirmed repairs, no automatic deletion/merge/overwrite. This entry supersedes any suggestion to begin the expanded family editor immediately.


## Immediate priority override — Joanne meeting

User clarified: finish administrative implementation before Joanne meeting, not database reconciliation or expanded Person/household development. This supersedes the preceding current construction order. Finish Communications and shared content editor/import, Email Templates, permanent automatic templates/private OFF switches, Events & Services consolidation, Newsletter workflow, Torah Studio verification, and redundant controls only after parity. Add Bulk Editor using existing review infrastructure: proposed spreadsheet-style editable Person/contact/membership/communication fields, alphabetical sorting/filter/search, unsaved changes, validation, individual row saves and reviewed bulk saves. Exact bulk scope and UX to be confirmed; no bulk data changes authorized. Defer household assignment/address editing, portrait upload, expanded family profile, database reconciliation and maintenance expansion until after immediate administrative work. Preserve existing navigation and legacy tools pending verification. Historical implementation remains on hold. No live delivery activation. Meeting readiness is a priority, not a verified completion or deadline guarantee.


Review navigation decision: Contact Review, Relationship Review and Communication Review moved from Persons to Operations in shared admin shell; existing URLs and rabbi-only access unchanged. Future Bulk Editor belongs in Operations and should reuse review functionality. Secretary access requires separate backend authorization work. JavaScript syntax checked; browser deployment not verified.


Persons navigation now contains only Person Browser (existing contacts.html). Meldathos, Add Meldatho and Leadership moved to Operations, alongside review tools. Existing page URLs and role flags preserved; Board Operations visibility remains restricted, so Board access/landing needs reconciliation before rollout. Directory unchanged. No Items redesign. Syntax checked, live browser not verified.


Navigation refinement approved with permissions unchanged: Archives nested under Items as Archive Browser; Directory read-only preview (enrollment disabled, no records displayed); all existing personal/contact/consent editing moved into Person Browser alongside membership/relationships. Household Browser deferred. No backend permission changes, data changes or historical migration. Syntax checks passed, browser deployment not verified. Directory remains closed until approved enrollment and consent-filtered read-only listing are implemented.


Communications/template completion pass: confirmed existing email.html modal markup and handler present; updated preview-first instructions and editor cache version. Email Templates now uses shared modal, text preview, explicit name/subject validation and public-content confirmation reset after editing. Shared modal guards duplicate saves and restores focus. Syntax checks passed. Template preview is text-only, not yet common letterhead renderer; Word/Markdown import, automatic templates/switches, browser/integration testing remain pending. No delivery, permission or database changes.

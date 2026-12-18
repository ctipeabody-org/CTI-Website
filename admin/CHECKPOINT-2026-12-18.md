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

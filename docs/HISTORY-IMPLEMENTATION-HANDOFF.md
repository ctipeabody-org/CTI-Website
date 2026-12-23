## Phase 1 integration checkpoint — December 23
Main reconciled in merge 32278e9 (37 intervening commits, 19 changed files). Main worker retained with public History routes added; unfinished editor write routes deferred. Public browser tests including real GitHub original/enhanced images passed run 51402510674 before merge. Obsolete Gallery, archive-reader and collection-timeline removed; footer references corrected; source files retained. Timeline configuration prepared in cloudflare/history-timeline-configuration.sql for 17 matching existing archive IDs, not applied. Remaining: integrated regression tests, visual review, public schema/configuration application and release verification. No production deployment or live data writes.

## Latest verified checkpoint — December 23, 2026
Public phase remains open. Live read-only audit: 61 Items (60 published), 161 verified files, 20 published archives, 47 memberships, 39 Item-Person associations, 61 sources, 20 transcripts. All 161 asset paths exist on operational-v2-assets (run 51382825695). No live writes or deployment.
Public read model, Collections, Timeline, Archive and Item pages implemented; canonical story IDs corrected; source credits and transcripts rendered. Existing biography links and reciprocal historical Items use assets/biography-history.js shared by person.html, meldados.html and meldatho.html. Public history-person route uses public biography and visible published Item associations. Browser run 51386523320 passed living Person round trip at desktop/mobile; deceased routing tests committed fa33b23, run 51392269867 pending. Directory transaction and universal change tests passed at 0be78e0.
Outstanding: actual thumbnail HTTP/browser access, deceased test result, visual inspection, existing image viewer behavior, explicit Timeline selection/date configuration, branch reconciliation and obsolete public code cleanup. Public-only schema extension history-public-fields.sql adds date_label and appear_on_timeline; not applied. Existing key_item_id and items.transcript must not be recreated. Old editor schema proposal still contains duplicate key_item_id; correct before editing phase. Do not activate unfinished editor write routes. Preserve existing memorial UI and all historical data. Portrait extraction/enhancement explicitly deferred.

## Implementation priority override — December 23
User directs: complete and verify public-facing History first (Our Story, Timeline, Collections, Archive View, Item View); then congregant contribution and shared editing; then administrative access, approval and review. This supersedes earlier implementation sequencing. Necessary public read schema work only in first stage. No historical data migration or consolidation. Existing archive write/API commits 0563df3 and 3094b67 are unfinished and untested; defer their integration until editing stage.

# CTI History — canonical implementation checkpoint and handoff
2026-12-23

## Authority
Read admin/HISTORICAL-DATABASE-SCHEMA-REQUIREMENTS.md, controlling December 23 section first. User has authorized implementation, stopped the other implementation chat, and explicitly prohibited historical content consolidation or migration. Build new Persons-style editors, not the old JSON editor. Existing V2 D1 is canonical.

## Checkpoint
Branch feature/history-collections, repository ctipeabody-org/CTI-Website.
- f9f780a public D1 read model cloudflare/history-public.js.
- 009f462 public renderer assets/history-public.js.
- 8e125b1, 46f4c01, 1e3f64b, 121eddb public pages; 0b34a31 CSS; a704bd8 static Contribute (superseded by authenticated workspace requirement).
- 82cf0a6 Our Story navigation; 46683ce public worker route; 5911354 schema preparation; b76c166 initial admin metadata endpoint.
- faf28c1 expanded schema proposal; 85bd0ee archive editor read/validation foundation.
- 4fcca70 controlling requirements saved.
All above are committed, not runtime-tested. No live schema application, deployment, historical data modifications or obsolete-file deletion performed. Do not claim complete implementation.

## Resume implementation, not design
1. Inspect latest main and operational-v2-assets branch and reconcile shared API/auth changes before integration. Read actual Persons editor and use its style. Inspect actual D1 schema read-only; do not assume SQL file reflects live columns. Capture counts and IDs for preservation checks.
2. Test schema additions in isolated SQLite/D1. Review unknown-position representation: current proposal separate unknown table lacks unified row/order constraints and identification attribution; refine without losing existing item_persons records. Ensure date/key/creator metadata nullable for existing records; do not backfill. Add audit metadata as needed.
3. Implement authenticated server-side identity, creator/co-creator authorization, Item intake and file handling (private pending assets, immutable original, automatic 800x600 thumbnail), metadata and ordered Person identifications. New Item editor from Persons styling.
4. Implement transactional Archive create/update, explicit ordered Item selection, independent cover/key, transcript validation, direct co-creator addition, no uploads. New Archive editor from Persons styling. Do not reuse old archive-editor.js or JSON logic.
5. Replace static Contribute with authenticated My Archives/My Items workspace and shared editors. Revise public renderer/read model for archive/album distinction, key transcript, correct navigation and visibility. Audit existing generated HTML: prior string replacement was not verified, may retain wrong headings/scripts/navigation. Verify Our Story links use canonical IDs; no data changes.
6. Test permissions (including direct requests), publication, private assets, shared Items, ordering, unknown slots, thumbnails, existing record preservation, public pages. Only then coordinate merge/schema application and retire obsolete interfaces. No production deployment until verified.
## Unresolved
Published-edit review mechanics, creator removal, exact private asset storage, existing incomplete metadata handling. Do not silently finalize. Existing public API currently assumes unapplied columns; do not deploy prematurely. No current live record counts independently verified.


## 2026-12-23 public history caching checkpoint
Public viewer layouts accepted by user. Production D1 revision triggers installed (run 51414212726); cachedHistory uses revision-keyed private KV with 24h TTL, validates revision around reads, scheduled warming every five minutes. Public browser history views persist one public snapshot in localStorage and validate via GET /public/history?revision=1; fetch full snapshot only on revision change or cache failure. Images use file revision in URL when available; actual browser image retention depends on HTTP policy. No historical data reconstruction or migration. Production API verification passed run 51426398515; Chromium desktop/mobile fixture tests including single download across four views and revision invalidation passed run 51427895944. Earlier separate revision route returned 401; exact cause unconfirmed; established History route query parameter resolved production verification. Browser tests now run on main. Production image cache hit rate not measured. Next phase: congregant Archive/Item editors using live V2 and existing authorization, per approved requirements; no public cache for editing. Existing portrait cover fallback remains deferred.

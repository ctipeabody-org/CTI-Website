# Rabbinical Drive migration compatibility checkpoint — 2026-12-18

Status: implementation committed; authenticated deployed acceptance test outstanding. Do not treat this as unconditional migration clearance.

## Configuration
Master 1sXr2L8TS2PX1XIkAHgHtqaJGDw65D0ap; Sermons 1B3FsoS4ggX2ECbPgjZEgyu4Ws1Sl3CPH; Parasha 1Wi2TdXf0v-psdEULePqceghjZG5Ns9uF; Podcasts 19mPYEvMefnC1PcivGC5qBPlv7g9JzGS3. Live Drive listing verified all four moved trees under master and canonical Parasha accessible. No Drive writes.

## Changes
admin/rabbinical-drive.js centralized stable IDs, bounded recursive search, year ancestry, explicit approval/legacy filename rules, ambiguity rejection, separate podcast production folder discovery. admin/torah-publisher.js uses helper and Hebcal for Hebrew-year conversion; admin/torah-studio.html loads cache-versioned scripts and private production folder links. Existing record keys and publication approval unchanged. assets/podcast-match.js preserves explicit episode links. content/dvar-torah/index.json changed only Miketz 2026 podcast null to https://rss.com/podcasts/the-blue-thread/3414272 (verified catalog description and year). No sermon content changed.

## Audit
Active publisher already used canonical ID, not root path. Legacy admin/sermon-drive.js uses stable IDs but flat sibling pairing and arbitrary selected-file fallback; no active HTML reference established, not migrated. Legacy admin/torah-studio.js uses GitHub source paths; admin/dvar-torah.html uses direct document URLs/manual additions. General email composer does not retrieve Drive editions. Worker publication uses existing GitHub record/source keys. RSS refresh script uses public RSS independently of Drive; existing three-hour schedule. Manual recheck and episode selection already implemented, not a forced live feed refresh. Production folder links do not import private assets or metadata into public catalog.

## Tests
Actual Drive metadata run against discovery helper: Miketz approved Reader and Email selected; Vayigash draft Reader rejected, approved Markdown Email selected; Vayeshev approved pair selected; Bereishit legacy published Reader and undelivered Friday Email selected. Synthetic nested 5787/5786 separation and equal-rank ambiguity rejection tested on earlier helper; final calendar-aware variant needs deployed verification. Syntax checked. Live public Torah Studio URL accessible, new script returned 404 at initial deployment check. No authenticated browser OAuth session available here; no end-to-end content retrieval, approval, publication or email tests performed. No actual multi-year source folder verified. Hebrew-only boundary parashot require successful calendar lookup; no guessing when unresolved. Vayigash Reader approval remains necessary.

## Handoff
Keep stable Parasha ID, numbered parasha folders, explicit APPROVED filenames and preferably Gregorian year in filename alongside Hebrew-year folder. Do not delete old copies until deployed acceptance passes. Confirm Miketz, Vayigash, Vayeshev, Bereishit and actual multi-year case in authenticated Torah Studio; confirm production folder links and Miketz public episode. Verify all approved editions including historical naming exceptions before bulk relocation. Legacy importer, live RSS refresh, and full podcast metadata discovery remain outstanding. No unrelated admin changes or delivery activation.

# CTI Persons and Meldatho checkpoint — 2026-12-22

## Approved decisions
- Universal congregant authenticator: current living members only, registered email required, member selection + matching email + CTI passcode. Staff must add missing email; no self-registration through authenticator. Administrative authentication remains separate.
- Shared Person workspace and reusable relationship editor. Merge Meldatho Update and Notifications as entry points to one workspace; default deceased filter for Meldathos, members filter for Persons Editor; allow living/deceased/all selection subject to permissions. Preserve selected memorial ID on entry. Filters are not permissions.
- Relationships, remembrance, notification subscriptions and biography updates are independent operations. Preserve specific relationship and reciprocal labels, canonical type and provenance. Public remembrance requires approval.
- Shared biography placeholder: assets/biographies/placeholder.svg, 600x800, Awaiting upload / Photograph requested. Preserve original photographs; private intake before approved publication.

## Stabilization before new features
1. Verify current public board, search, Current Meldathos, individual memorial and print layouts. Board retains three-column detail, no monthly list; Current contains today/month lists.
2. Verify canonical V2 API and database schema; apply relationship-label migration before deploying dependent Worker. Verify relationship status constraints and subscription storage shape.
3. Reconcile divergent implementation branch deliberately; remove superseded editors and data paths only after replacement verified. No live email or DNS cutover.
4. Test member authentication, authorization, relationship writes and subscription flows with email disabled. Shared passcode is not independent email ownership proof.
5. Only then complete unified authenticator page/workspace and private photo intake. Do not expand scope during stabilization.

## Current implementation
Member eligibility enforced at session creation and reuse in main Worker commit 9294e9368c00712d10e36bd79964de37b91268d2; syntax checked, not deployed or runtime tested. Unified workspace and member selector remain unimplemented. Drive master register synchronization outstanding.

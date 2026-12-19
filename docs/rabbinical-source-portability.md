# Rabbinical source portability

## Ownership
The personal Google Drive collection is authoritative. CTI is a publication outlet. Institutional records are not part of the personal manuscript collection.

Every imported artifact must carry a source profile ID and Drive file ID. Ownership must be recorded on private drafts, scheduled releases, published catalog records, and associated podcast metadata. Never infer ownership from an author's name alone.

## Required disconnect workflow (not implemented)
1. Generate a read-only inventory of all artifacts associated with the source profile, including unclassified legacy records for review.
2. Present the removal scope and require explicit authorization.
3. Disable new imports, scheduled releases and pending distributions for that profile before removal.
4. Remove associated public catalog entries, Markdown and podcast links, then private manuscript copies and recovery drafts.
5. Clear relevant browser recovery storage and revoke the Google authorization.
6. Verify public and private active storage, caches, and scheduled jobs. Report any residual copies.
7. Preserve institutional records, unrelated source profiles, and non-content delivery audit records where required.
8. Allow a replacement source profile without requiring legacy title or URL compatibility.

Git history, backups, third-party caches and already delivered email are separate retention concerns. Do not claim complete erasure without verification. History rewriting and backup deletion require separate review and authorization.

Disconnect is not the same as ordinary browser sign-out. Do not trigger destructive removal on token expiration or temporary connection loss.

## Implementation status
Source profile identifier in canonical inventory only. Persistent ownership propagation, configurable profiles, read-only removal inventory, and authorized removal workflow remain pending.

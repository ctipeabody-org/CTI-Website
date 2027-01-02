# CTI encrypted scheduled D1 backups

The scheduled workflow runs daily at 09:37 UTC (04:37 EST / 05:37 EDT) on main. It is disabled until the repository Actions variable `CTI_BACKUPS_ENABLED` is set to `true`. Manual runs on main are available for the first verified backup. No plaintext, private key, credentials, backup artifact, or record payload is published in GitHub. No automatic deletion or retention policy is enabled. GitHub scheduled runs may be delayed; check Actions failures and Drive file dates. The operator retains the private recovery key independently of Drive and GitHub.

## One-time setup by the authorized owner

1. In Google Cloud Console create a Desktop OAuth client, enable Drive API, and configure OAuth consent for the intended Google account. Use a durable production OAuth consent configuration rather than an external testing configuration with seven-day refresh tokens. Download the client JSON securely to your computer.
2. Install Google's official `google-auth-oauthlib` library locally in an isolated Python environment. Run `python scripts/d1-drive-backup-setup.py --client /private/client.json --output /private/cti-drive-oauth.json` (replace paths with your own). Sign in to the intended Drive account and authorize only `drive.file`. This creates a new owner-only folder accessible to that OAuth client. Move the new folder under the approved private CTI backup folder in Google Drive; do not share it. The setup helper prints the new folder ID, not the refresh token. Do not use a full-Drive token.
3. Generate a dedicated GPG recovery encryption key on an authorized local computer, protected by a passphrase (e.g. `gpg --quick-generate-key "CTI Backup Recovery" rsa3072 encrypt 0`). Preserve an independently protected offline copy of the private key and passphrase; test recovery. Export only the armored public key (`gpg --armor --export FINGERPRINT`) and record the primary fingerprint (`gpg --fingerprint`).
4. In the canonical repository Settings → Secrets and variables → Actions, set the following **repository secrets** directly in GitHub (never in chat, code, documentation, CI output, or a committed file):

| Secret | Value |
|---|---|
| CTI_BACKUP_DRIVE_OAUTH | Full contents of the local restricted-scope OAuth JSON |
| CTI_BACKUP_DRIVE_FOLDER_ID | ID of the new OAuth-created owner-only folder |
| CTI_BACKUP_GPG_PUBLIC_KEY | Armored recovery public key only |
| CTI_BACKUP_GPG_FINGERPRINT | Verified primary public key fingerprint |

The existing Cloudflare API token/account secrets are reused; no production write is performed. Do not add the private key or its passphrase to GitHub. Restrict repository write access and protect the main branch. Safely remove the local OAuth credential working file after confirming GitHub saved it, or retain it securely outside the repository.

5. Run the `CTI encrypted D1 backup to Google Drive` workflow manually from main. It verifies the private folder and key before export, validates the production binding by identifier, encrypts locally, uploads ciphertext directly to the verified destination, and checks the object's owner-only ACL, SHA-256 and size. Confirm the encrypted file in Drive. On your recovery computer, decrypt a copy and verify the independent private key works; do not restore into production. If the manual run and recovery check pass, create repository Actions variable `CTI_BACKUPS_ENABLED` with value `true`.

## Recovery and operations

Download the encrypted file to an authorized private recovery computer. Decrypt with `gpg --output backup.sql --decrypt cti-d1-....sql.gpg`. Restore only to a newly created isolated D1 database; see official D1 import/export documentation. Check schema, integrity, foreign keys and record counts before deciding whether to recover production. A production restore is a separate explicitly authorized operation. The synthetic remote recovery rehearsal is available separately.

Inspect GitHub Actions and Drive periodically for freshness. If the job fails, check the safe failure category, folder visibility, OAuth validity and encryption key. Do not disable permission/identity guards to force a backup. If credentials or any key are compromised, revoke/rotate immediately; preserve old recovery keys for historical backups. No auto-deletion is configured pending a separate retention decision.

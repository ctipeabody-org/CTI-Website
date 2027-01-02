# CTI private encrypted backups

The nightly GitHub Actions workflow runs at 09:37 UTC (04:37 EST / 05:37 EDT), after initial verification and activation. It exports the canonical production D1 database read-only and encrypts it before upload. A full Git bundle includes all branches and tags (including assets) and Git LFS objects if present. A matching website snapshot is stored only when the branch/tag manifest changes. Every database release identifies its matching site snapshot.

Destination: the private organization repository [CTI-Backups](https://github.com/ctipeabody-org/CTI-Backups/releases). The workflow verifies the destination is private and checks encryption with a local decryption round trip. It downloads the ciphertext after uploading a draft release and checks SHA-256 before publishing. Nothing is uploaded to the public website repository. Production writes are not permitted.

## One-time activation (no local software)

In the source repository Settings → Secrets and variables → Actions, configure:

- CTI_BACKUP_REPO_TOKEN: fine-grained GitHub token limited to CTI-Backups only, with Contents read/write and Metadata read. Do not use a broad token. Renew before expiry.
- CTI_BACKUP_PASSPHRASE: unique random passphrase of at least 28 characters; preserve the same passphrase independently in a password manager. Never paste credentials into chat, repository files, or workflow logs. This passphrase is stored as a GitHub Actions secret and used for AES-256 symmetric OpenPGP encryption. It is not independently protected from someone with the ability to modify a secret-using workflow; restrict source repository write access.

Existing Cloudflare API secrets are reused. Manually run the workflow on main and confirm the database release and linked site snapshot in the private repo. Only then set Actions variable CTI_BACKUPS_ENABLED to true.

## Independent copy and recovery

Periodically download the latest encrypted database release and its matching encrypted site archive from the private release page and place both in the existing private CTI Google Drive backup folder. No Google API access or custom OAuth is used. The passphrase must be kept separately from both backup destinations.

Encrypted files are standard OpenPGP GPG symmetric files. An authorized recovery computer may use a compatible OpenPGP application or GPG to decrypt. The site archive contains the Git bundle, branch/tag manifest, and LFS objects if present. Restore into a separate repository and D1 database first, verify all refs/schema/integrity/record counts, and only then consider a separate explicitly authorized production restore. Store old passphrases securely if rotating; retain the original passphrase for prior releases.

Review run status, latest release dates, and token expiry. No automatic deletion has been approved. A failed draft release is not a completed backup; inspect it before retrying. GitHub schedules may be delayed; storage usage should be monitored. Large assets over the verified upload limit fail safely. No retention changes or paid services are configured.

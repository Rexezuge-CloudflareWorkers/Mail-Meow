# Feature — D1 Database Backup

Scope: `.github/workflows/backup-d1.yml`, `docs/db-backup-recovery.md`. The pipeline itself is the SDK's `backup-d1` reusable workflow and the `rexezuge backup d1` CLI steps (`check`, `resolve-target`, `encrypt`, `upload s3|webdav`), switched on by `features.backupD1` in `.rexezuge.jsonc`. Parent index: `../../../AGENTS.md`.

The backup workflow exports `mail-meow-db` daily at 04:15 UTC and uploads an encrypted dump to S3-compatible storage and/or WebDAV. The operator playbook (secrets, restore, Time Travel) lives in `docs/db-backup-recovery.md`; do not duplicate it here.

## Invariants

- **Fail closed on encryption.** A destination configured without `BACKUP_ENCRYPTION_KEY` is a hard failure; a repository with no destination configured is a valid no-backup state and stays green.
- **One database.** The export job runs `rexezuge prepare-wrangler` first, exactly like CD, then resolves the target from the materialized `wrangler.jsonc`. There is no second database id to keep in sync.
- **No empty backups.** A D1 database created by that same provisioning run holds no user data; `PROVISIONED_RESOURCES` is the only reliable signal because provisioning patches the placeholder id away. Export aborts in that case.
- **Plaintext never leaves the job.** `rexezuge backup d1 encrypt` compresses with xz, encrypts with AES-256-CBC, then deletes the `.sql` and `.xz` files before the artifact is uploaded.
- **Prune is narrow.** S3 deletion is limited to `*.sql.xz[.enc]` / `*.sql.gz[.enc]` under `mail-meow/production/`. WebDAV prunes by age under `webdav:mail-meow/production/`.
- **Names are one fact in two places.** The backup file prefix in the CLI must match the upload glob in the reusable workflow; a mismatch makes every upload step report success with no files.

The rules (destination policy, target resolution, naming, retention) are the SDK's and are tested there.

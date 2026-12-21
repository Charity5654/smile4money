# Oracle Database Recovery

How the oracle's durable data should be backed up and restored. The CI test
`apps/backend/tests/store/sqlite-backup-restore.test.ts` exercises the backup/restore helpers,
including encryption; it does not prove that production backups are running or that full
infrastructure recovery has been rehearsed.

## Backup scheduling and current status

The repository contains a scheduled-backup helper in `apps/backend/src/store/sqlite-backup.ts`
and a manual CLI in `apps/backend/src/cli/db-backup.ts`. The backend runtime does not currently
invoke `startScheduledBackups`, so the helper alone does not create periodic backups. Until a
runtime scheduler or external job is configured and monitored, run backups through an explicitly
managed schedule and verify the results. Do not assume a production backup exists because the
application is running.

The helper encrypts snapshots only when `BACKUP_ENCRYPTION_KEY` is supplied; this is not enforced
by the helper. Production procedures must require encryption and keep the key outside the host.
The helper's default protected database list includes `oracle-queue.db`, `match-store.db` and
`oracle-evidence.db`; verify the deployed configuration covers all three.

### Configuration

| Variable | Default | Purpose |
|---|---|---|
| `BACKUP_DIR` | `./backups` in the helper; `.env.example` sets `./backups` | Local backup directory by default. It is not off-host storage; configure an independent destination. |
| `BACKUP_INTERVAL_MS` | No verified runtime schedule; env parsing defaults to `3600000`, helper defaults to `21600000`, `.env.example` sets `86400000` (24 hours) | Set the effective production interval to at most one hour to meet the stated RPO. Confirm which scheduler consumes it. |
| `BACKUP_RETENTION_DAYS` | No verified runtime policy; env parsing/helper default to `7`, `.env.example` sets `30` | Set and verify the production retention policy; the disaster-recovery plan targets 35 days. |
| `BACKUP_ENCRYPTION_KEY` | No key by default | Supply via the secret manager. The helper does not enforce that it is set; production must verify encryption before storing or copying backups. |

The backup helper's default database list also includes `oracle-evidence.db`. Confirm that all
three databases exist and are included in the deployed schedule.

### Encryption at rest

- When `BACKUP_ENCRYPTION_KEY` is supplied, each snapshot is encrypted with AES-256-GCM using a key derived from it.
- Encrypted files are named `<database>.<UTC time>.db.enc` and carry the IV and auth tag alongside the ciphertext. A tampered or truncated file fails authentication on decrypt.
- Store `BACKUP_ENCRYPTION_KEY` in the platform's secret manager, **not** in the repo or the backup directory. Losing the key means the backups cannot be restored.
- Because files are already encrypted, the off-host copy step does not need to add its own encryption (though it may).
=======

Three mechanisms keep this document honest:

- **Integrity checks** (`apps/backend/src/store/sqlite-integrity.ts`) run periodically against the live databases, record every result, and alert on failure. They catch corruption before a backup or restore depends on it.
- **Schema migrations** (`apps/backend/src/store/sqlite-migrations.ts`) version schema changes, track applied versions in each database, and support rollback.
- **The quarterly drill** restores a real off-host backup in isolation and confirms the RTO/RPO targets below still hold. The helper-level `verifyRestore` function is not exposed as a CLI command.

## What is protected

| Database | Default path | Contents | Why it matters |
|---|---|---|---|
| `oracle-queue.db` | `apps/backend/data/oracle-queue.db` | `oracle_dlq`: result submissions that failed and are waiting to be retried | Each row is a **pending settlement**. Losing it means a finished game is never submitted, and the players must fall back to `claim_timeout`. |
| `match-store.db` | `apps/backend/data/match-store.db` | Match records: players, usernames, stake, game ID, platform | Needed to verify player identities before a result is submitted. |
| `oracle-evidence.db` | `apps/backend/data/oracle-evidence.db` | Provider evidence and operator decisions | Needed to audit and resolve verification decisions. |

The chain is the source of truth for funds and match state. These databases hold work in progress that the chain does not know about yet. That is exactly what a backup has to save.

Rate-limit and circuit-breaker databases hold short-lived counters that rebuild on their own. They are not backed up.

## Objectives

| Objective | Target | How it is met |
|---|---|---|
| **Backup frequency target** | Every hour, plus before every deploy | Requires a configured and monitored scheduler or external job; not currently demonstrated |
| **Recovery point (RPO) target** | At most **1 hour** of new entries lost | Requires verified hourly backups copied off-host |
| **Recovery time (RTO) target** | Service accepting work again within **30 minutes** of the decision to restore | Database-only target; full-host recovery has a separate target in the disaster-recovery plan |
| **Retention target** | **35 days**, and always at least the newest backup | Configure and verify the actual policy |
| **Rehearsal** | CI helper tests plus a manual drill each quarter | CI tests do not replace the real-backup drill below |
| **Integrity** | Checked at least hourly, results recorded, failures alerted | Configure and verify production scheduling; see *Integrity checks* below |

The RTO and RPO targets must be **validated by a quarterly drill using a real off-host backup**. A CI helper test is not a production recovery drill. If a timed restore exceeds 30 minutes, or the newest usable backup is more than an hour old, the target is missed and the procedure or objective must be revised.

**What a 1-hour RPO means in practice.** A settlement that entered the queue after the last backup is lost on restore. The match stays `Active` or `PendingResult` on-chain, so nothing is paid out wrongly. Operators re-submit the result once the oracle is back; see *After a restore* below. If the result can't be recovered, both players can reclaim their stakes with `claim_timeout` after the on-chain timeout (about 7 days).

## Taking backups

`apps/backend/src/cli/db-backup.ts` wraps `apps/backend/src/store/sqlite-backup.ts`:

```sh
cd apps/backend
# Supply BACKUP_ENCRYPTION_KEY through the secret manager's supported environment
# injection before running these commands; without it, CLI backups are plaintext.
npx tsx src/cli/db-backup.ts backup data/oracle-queue.db /var/backups/oracle
npx tsx src/cli/db-backup.ts backup data/match-store.db  /var/backups/oracle
npx tsx src/cli/db-backup.ts backup data/oracle-evidence.db /var/backups/oracle
```

- **Safe while running.** Backups use SQLite's `VACUUM INTO`, which takes a consistent snapshot while the service keeps writing (WAL mode). Each backup is a single self-contained file.
- **Never overwrites.** Files are named `<database>.<UTC time>.db`, and an existing file is never overwritten.
- **Store off-host.** Copy verified backups to storage independent of the host after each run. The databases contain usernames and wallet addresses, so restrict access to operators.
- **Alert on failure.** Alert on a non-zero CLI exit or a failed scheduled run, and alert if the latest successful off-host copy is older than one hour.

An external scheduler or a verified runtime integration is required until scheduling is wired
into the deployed backend. If using cron, configure the interval, key, destination, verification,
off-host copy, and alerting together; the example commands below do not by themselves establish
the required off-host copy:

```cron
0 * * * * cd /srv/smile4money/apps/backend && npx tsx src/cli/db-backup.ts backup data/oracle-queue.db /var/backups/oracle
2 * * * * cd /srv/smile4money/apps/backend && npx tsx src/cli/db-backup.ts backup data/match-store.db /var/backups/oracle
```

## Integrity checks

`apps/backend/src/store/sqlite-integrity.ts` provides SQLite `PRAGMA integrity_check` (and `PRAGMA foreign_key_check`) checks against protected databases. Configure and verify a production schedule for these checks; do not assume they run hourly alongside backups. Each check should:

- **Records every result** (timestamp, database, pass/fail, and the first reported problem) so trends and past corruption are visible.
- **Logs and alerts on failure.** A failed check exits non-zero and raises an alert; treat it as an incident and follow *Restoring* below.
- **Runs before a backup is trusted.** `db-backup verify` performs the same check on a snapshot, so a corrupt backup is never restored.

```sh
cd apps/backend
# Check the live database. Exits non-zero and alerts if corruption is found.
npx tsx src/cli/db-backup.ts verify data/oracle-queue.db
```

Example crontab entry:

```cron
5 * * * * cd /srv/smile4money/apps/backend && npx tsx src/cli/db-backup.ts verify data/oracle-queue.db
7 * * * * cd /srv/smile4money/apps/backend && npx tsx src/cli/db-backup.ts verify data/match-store.db
```

## Schema migrations

Schema changes are managed by the backend's custom SQLite migration runner in `apps/backend/src/store/sqlite-migrations.ts`:

- **Versioned migrations.** Each migration has a consecutive version, an `up` step, and a `down` step.
- **Current version tracked.** Applied migrations are recorded in the database's `schema_version` table.
- **Rollback capability.** Migrations can be rolled back to a requested version; `down` steps run in reverse order.

```sh
cd apps/backend
# Apply all pending migrations.
npx tsx src/cli/db-backup.ts migrate data/oracle-queue.db
# Show the current applied schema version.
npx tsx src/cli/db-backup.ts status data/oracle-queue.db
# Roll back to version 1 (version 0 removes all migrations).
npx tsx src/cli/db-backup.ts rollback data/oracle-queue.db 1
```

Migration sets are registered in `apps/backend/src/store/sqlite-schema-migrations.ts`. The CLI infers the set from standard database filenames; pass the set name as an additional argument for a custom filename, for example `migrate /data/custom.db oracle-queue`. Supported sets are `match-store`, `oracle-queue`, `oracle-evidence`, `rate-limit`, `circuit-breaker`, `settlement`, and `sponsorship`.

Migrations run automatically on startup and are applied before the store accepts work. Each migration and its version marker commit atomically. Rollback may remove stored data, so back up the database before applying or rolling back migrations in production.

## Restoring

1. **Stop the backend** so nothing writes during the restore.
2. **Pick the newest backup** taken before the incident. For an encrypted backup, use the
   approved, tested decryption procedure with the key retrieved from the secret manager. The
   current CLI does not provide a `decrypt` subcommand; if no approved procedure is available,
   stop and escalate rather than bypassing encryption or restoring an unverified file. Run
   `npx tsx src/cli/db-backup.ts verify <decrypted-file>` and confirm `"ok": true`; the `tables`
   field shows row counts. Unencrypted manual backups can be verified directly.
3. **Keep the damaged database**, if it exists, for the post-incident report:
   ```sh
   mv data/oracle-queue.db data/oracle-queue.db.broken
   ```
4. **Restore** from the decrypted file:
   ```sh
   npx tsx src/cli/db-backup.ts restore /tmp/oracle-queue.<time>.db data/oracle-queue.db
   ```
   The backup is verified again first; an unhealthy backup is refused and the target is not touched. The target's stale `-wal`/`-shm` files are removed, so they can't be replayed onto the restored data.
5. **Repeat for each affected database**, including `match-store.db` and `oracle-evidence.db`.
6. **Start the backend** and confirm the retry worker picks up the restored DLQ entries
   (`oracle_dlq: retrying oracle submission` in the logs).

### After a restore

- Anything written after the backup is gone.
- For each match with a finished game but no on-chain result, check it with `get_match` and re-submit through the normal oracle flow.
- Record the backup used, the RPO actually lost, and the time to recover in the post-incident report ([runbook §6](runbook.md#6-post-incident-report-template)).

## Quarterly drill

The drill validates the RTO/RPO objectives above against a real backup. It is run every quarter and its outcome is recorded in the operations log.

1. Copy the latest production backup to an isolated staging host.
2. Verify its integrity and row counts. For encrypted files, the current CLI does not expose a
   `decrypt` command; use the approved, tested decryption procedure before invoking `verify`.
3. Run steps 2–6 of *Restoring* there, and time them against the 30-minute RTO. The current CLI
   also does not expose a `verifyRestore` command; a scratch restore must use the restore command
   and then be checked with `integrity`.
4. Compare the restored `oracle_dlq` count with the count in the backup's `verify` output.
5. Confirm the restored database reports the expected schema version (`migrate` output) and that `rollback` works on a copy.
6. Record the result, the measured recovery time, and any problems in the operations log. If the RTO or RPO was not met, update this document and the runbook.

# Disaster Recovery Plan — smile4money

**Scope:** Recovery from loss of the backend host, application deployment, database storage,
frontend hosting, or the team's deployment access. Contract state and third-party services are
addressed separately because they cannot be restored by rebuilding this repository.

**Status:** Recovery targets are provisional until the prerequisites below are implemented and
demonstrated in a full recovery drill. This document does not assert that production backups,
hosting failover, or contact details have been configured.

## 1. Recovery objectives

Measure RTO from incident declaration to a verified service, not from the start of investigation.
Measure RPO as the age of the newest usable, off-host backup at the time recovery is declared.

| Service/data | Target RTO | Target RPO | Conditions and meaning |
|---|---:|---:|---|
| Backend after database-only failure | 30 minutes | 1 hour | Existing database restore procedure; only achievable when a recent, verified backup is accessible. |
| Backend and frontend after host/region loss | 4 hours | 1 hour for protected SQLite data | Provisional end-to-end target. Assumes repository, hosting account, secrets, DNS/CDN and off-host backups are accessible, and Stellar is available. |
| Frontend assets | 4 hours | Latest reviewed source commit | Rebuild and republish from the repository. Hosting and DNS details must be recorded in the recovery inventory. |
| Finalized Stellar contract state | Network-dependent | 0 finalized ledger history | The Stellar ledger is authoritative and is not backed up by this project. Wait for network recovery; do not redeploy contracts as a substitute for restoring state. |
| Secrets and deployment access | 4 hours | No committed or backup copy | Recover through the designated secret manager and account-recovery process. Do not put secret values in this repository or incident records. |

The four-hour full-service target is a planning target, not a measured guarantee. It must be
revised if a drill misses it. The one-hour database RPO is **not met** unless production is
actually taking verified backups at least hourly and copying them off-host. See [current
prerequisites and gaps](#7-prerequisites-and-known-gaps).

## 2. Scope and sources of truth

| Component | Recovery source | Notes |
|---|---|---|
| Application and deployment scripts | Reviewed commit in this repository and successful CI artifacts | Record the deployed commit and artifact locations in the inventory. |
| Oracle SQLite data | Encrypted, verified off-host backups | Protect `oracle-queue.db`, `match-store.db` and `oracle-evidence.db`. Restore steps are in [Oracle Database Recovery](oracle-db-recovery.md). |
| Contract state and transactions | Stellar ledger | Confirm contract IDs, admin/oracle addresses, and transaction outcomes on the correct network before resuming submissions. |
| Frontend | Repository build and hosting provider | Hosting account, DNS/CDN configuration, and publish procedure are not identified in this repository. |
| Runtime configuration and credentials | Approved secret manager / provider control plane | Recreate configuration from the environment inventory; rotate credentials if exposure is suspected. |
| Stellar RPC and chess providers | The providers' status and recovery processes | These are external dependencies. Do not treat provider outage as local data loss. |

The SQLite databases contain operational work and evidence, not the authoritative record of
funds or finalized match state. Never manually infer a payout from a restored database; reconcile
pending submissions against the contract state and transaction history.

## 3. Activation and incident roles

Activate this plan when a production host, region, persistent volume, deployment account, or
application environment is unavailable or suspected lost; when no trustworthy live database is
available; or when normal recovery is likely to exceed the applicable RTO.

The incident lead records the declaration time, scope, decision log and recovery milestones. The
backend owner coordinates data recovery; the release/deployment owner rebuilds and publishes
services; the contract admin/keyholder handles any required contract safety action; and the
communications owner updates users through the [status-page procedure](status-page.md#owner-and-update-procedure).
Use the escalation contacts in [the operational runbook](runbook.md#7-contact-escalation-list).
Assign named people and alternates there before production launch.

If a signing key is compromised, a payout is incorrect, or contract state is in doubt, stop
recovery-driven submissions and follow the relevant [contract pause and key-compromise
procedures](runbook.md). Do not unpause or resume settlement until the contract owner verifies
the on-chain state.

## 4. Recovery procedure

### 4.1 Stabilize and preserve

1. Declare the incident, start an incident log, and record UTC timestamps.
2. Identify affected environments, regions, data volumes, deployment credentials and providers.
   Check Stellar and chess-provider status before treating an external outage as local failure.
3. If integrity or access is uncertain, prevent workers from processing against damaged or
   partially restored databases. Preserve failed volumes and logs for investigation; do not
   overwrite the only surviving copy.
4. Publish an incident notice and update it as recovery milestones change.
5. Escalate suspected key exposure immediately. Recover secrets only through approved access
   paths; rotate them if their confidentiality cannot be established.

### 4.2 Rebuild the runtime

1. Use a clean, authorized host/environment. Restore access to the repository, CI artifacts,
   deployment provider, DNS/CDN, secret manager and backup store using the recovery inventory.
2. Deploy the reviewed commit recorded for the incident. Run the repository's CI/build checks;
   do not deploy an unreviewed emergency change as a recovery shortcut.
3. Recreate runtime configuration from the inventory. Keep secrets out of command history,
   artifacts, logs and incident notes. Use the existing network and contract IDs; do not create
   replacement contracts during routine infrastructure recovery.
4. Restore the protected databases as described in [Oracle Database Recovery](oracle-db-recovery.md).
   Verify backup integrity before replacement, keep the damaged copies, and restore the queue,
   match and evidence databases from a consistent recovery point where available.
5. Start the backend with workers held or writes disabled if possible. Verify database integrity,
   schema versions, backend health, `/status`, provider connectivity and Stellar RPC connectivity.
6. Reconcile restored queued submissions against on-chain results before enabling retries. Use
   the established idempotent submission path; do not submit or pay results manually.
7. Publish the frontend from the same reviewed release and verify the production origin, wallet
   network, contract addresses and read-only match access.
8. The incident lead confirms service health and data reconciliation, records actual RTO/RPO and
   authorizes writes/settlement to resume. Communicate recovery to users.

If any verification fails, keep affected writes and settlement disabled, preserve evidence,
escalate to the relevant owner, and update the status page. Use the existing database-only
restore or live-restore procedures for their stated cases; this plan does not replace them.

### 4.3 Contract/network recovery boundary

Contract state lives on Stellar, not on the application host. During a Stellar outage, follow
network status and keep the application in a safe degraded mode; resume only after read and write
operations are confirmed against the expected network. Never redeploy merely because the
application host or its local configuration was lost.

If a contract is irrecoverable, compromised, or its admin authority is unavailable, this is a
governance and user-funds incident, not a database restore. The contract admin and incident lead
must assess available on-chain recovery actions, preserve contract IDs and transaction evidence,
and communicate before any migration to new contracts. New contracts do not inherit old contract
state or escrow balances.

## 5. Backup and recovery controls

- Take and verify backups of all three protected SQLite databases at least hourly. Copy encrypted
  backup files to storage independent of the application host and failure domain.
- Retain at least 35 days of backups, with access restricted to recovery operators. Store the
  encryption key separately in the secret manager and test its retrieval during drills.
- Monitor the timestamp and outcome of the latest successful off-host copy. Alert if a protected
  database has no usable off-host backup less than one hour old; do not report the one-hour RPO as
  satisfied while this alert is active.
- Preserve source repository access, deployment instructions, environment/contract-ID inventory,
  DNS/hosting details and account recovery steps in access-controlled locations independent of
  this repository. Keep no secret values in the inventory.
- Keep contract addresses, network names, deployed commit/WASM hashes and the last known
  successful health checks available to recovery operators.

The repository currently contains a SQLite backup/restore CLI and backup scheduling helper.
Their presence alone does not demonstrate that backups are being scheduled or copied off-host.
See the known gaps below and [Oracle Database Recovery](oracle-db-recovery.md) before relying on
any backup.

## 6. Testing schedule and evidence

| Frequency / trigger | Exercise | Pass criteria and evidence |
|---|---|---|
| Every backup cycle | Verify snapshot integrity and confirm encrypted off-host copy | Success timestamp, database name, row counts, destination and alert outcome recorded by the backup system. |
| Weekly | Verify the newest off-host backup for each database and confirm the recovery key is retrievable by an authorized operator | All three databases verify; no decryption key or data is written to the log. |
| Quarterly | Restore the newest production backup to an isolated non-production environment; start the backend and reconcile a representative queued item against testnet | Database-only recovery ≤30 minutes; integrity/schema checks pass; counts reconcile; no production writes or real signing keys used. Record measured RPO/RTO and corrective actions. |
| Annually | Full cold-start exercise on a clean host or isolated region, including repository/CI access, configuration, backend, database restore, frontend publish and DNS/CDN verification | User-visible service restored ≤4 hours; database RPO ≤1 hour; all checks in §4 pass. Any provider-specific steps are verified, not assumed. |
| After material hosting, backup, database, secret, or deployment changes; and after a major incident | Targeted recovery test of the changed procedure | Evidence and runbook updates merged before the change is considered fully operational. |

Record each exercise in the [runbook drill log](runbook.md#9-database-recovery), including test
environment, backup age, start/end UTC times, measured RTO/RPO, verification results, participants,
gaps and owner/due date for each corrective action. A test that only runs unit tests is not a
full recovery drill.

## 7. Prerequisites and known gaps

The following must be closed before claiming the targets are operational:

1. **Backup execution:** `startScheduledBackups` is implemented as a helper, but the backend
   runtime has no invocation of it in this repository. Configure and verify a real scheduler or
   wire it into the runtime, with a monitored failure path.
2. **RPO configuration:** `.env.example` sets `BACKUP_INTERVAL_MS=86400000` (24 hours), which
   exceeds the one-hour target. Set and verify the production interval to at most one hour.
3. **Off-host copy and retention:** `BACKUP_DIR` defaults to local `./backups`; the repository
   does not configure object storage, independent failure-domain copies, or a tested retention
   policy. Configure those outside the host and verify copies.
4. **Hosting recovery inventory:** This repository does not identify the production backend host,
   frontend host, DNS/CDN provider, persistent-volume mapping, infrastructure-as-code, or
   provider-specific rebuild steps. Record these, including authorized recovery accounts and
   non-secret access procedures, in the team's access-controlled operations inventory.
5. **Accountability and evidence:** Replace contact placeholders in the runbook, name a primary
   and alternate for each recovery role, and record real quarterly/annual drill results. No
   completed full-infrastructure drill is evidenced by this repository.
6. **Encrypted restore rehearsal:** The backup CLI does not expose the documented `decrypt` or
   `verifyRestore` commands. Provide and test an operator-usable decryption and scratch-restore
   procedure before relying on encrypted backups in a production incident.

Until gaps 1–3 are verified in production, communicate that the database RPO is unknown and may
exceed one hour. Do not count encrypted backups as recoverable until gap 6 is closed. Reassess
targets after the first full cold-start drill.

## 8. Post-incident review

Within five business days of recovery, complete the [runbook post-incident report](runbook.md#6-post-incident-report-template).
Include incident and recovery timelines, affected components, actual RTO/RPO, backup used and
verification result, reconciliation performed, user communications, data loss, root cause, and
corrective actions with owners and due dates. Update this plan and related procedures when the
incident or drill exposes a gap.

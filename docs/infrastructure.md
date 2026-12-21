# Infrastructure — smile4money

**Document version:** 1.0  
**Date:** 2026-04-27  
**Status:** Active

---

## 1. Scope

This document defines the infrastructure scope for smile4money: a trustless chess wagering platform built on Stellar Soroban smart contracts. Infrastructure here covers everything outside the smart contract logic itself — CI/CD pipelines, deployment tooling, environment management, secrets handling, security scanning, and observability.

The infrastructure scope includes the backend Oracle service and its SQLite data, the frontend
delivery path, on-chain contract deployments, and the CI/CD and access controls needed to operate
them. Infrastructure work therefore focuses on:

- Reliable, repeatable contract builds and deployments
- Automated quality gates on every code change
- Safe management of deployer keys and API credentials
- Visibility into deployed contract state and Oracle health
- Recovery of runtime services and protected data after an infrastructure failure

Detailed day-to-day operation of the Oracle service and smart contract logic remain out of scope.
Full-service recovery coordination, including the frontend and Oracle runtime, is in
[disaster-recovery.md](disaster-recovery.md).

---

## 2. Environments

Environments are defined in `environments.toml`. Four environments are recognized:

| Environment | Purpose | RPC URL |
|-------------|---------|---------|
| `standalone` | Local development, no external dependencies | `http://localhost:8000/soroban/rpc` |
| `testnet` | Integration testing, shared Stellar testnet | `https://soroban-testnet.stellar.org` |
| `futurenet` | Preview of upcoming Stellar features | `https://rpc-futurenet.stellar.org` |
| `mainnet` | Production | `https://soroban-mainnet.stellar.org` |

### Environment promotion path

```
standalone → testnet → (futurenet, optional) → mainnet
```

- All feature work is validated on `standalone` first.
- `testnet` is the integration gate before any mainnet consideration.
- `futurenet` is used only when testing against upcoming protocol changes.
- `mainnet` deployment requires a manual approval step (see §4.3).

### Environment variables

Each environment requires a `.env` file derived from `.env.example`. The file is never committed. Required variables:

```
STELLAR_NETWORK=<testnet|mainnet|...>
STELLAR_RPC_URL=<rpc endpoint>
STELLAR_RPC_POOL_SIZE=<maximum concurrent RPC sockets, default 10>
STELLAR_RPC_KEEP_ALIVE_TIMEOUT_MS=<keep-alive interval in milliseconds, default 5000>
CONTRACT_ESCROW=<deployed contract id>
CONTRACT_ORACLE=<deployed contract id>
LICHESS_API_TOKEN=<token>
CHESSDOTCOM_API_KEY=<key>
VITE_STELLAR_NETWORK=<testnet|mainnet>
VITE_STELLAR_RPC_URL=<rpc endpoint>
```

`CONTRACT_ESCROW` and `CONTRACT_ORACLE` are written automatically by the deploy scripts after a successful deployment.

---

## 3. CI Pipeline

**File:** `.github/workflows/ci.yml`  
**Trigger:** push to `master`, all pull requests targeting `master`  
**Rust toolchain:** 1.81.0 (pinned in `rust-toolchain.toml`)

### Jobs

| Job | Command | Failure policy |
|-----|---------|----------------|
| `test` | `cargo test --lib` + `cargo test --doc` | Blocks merge |
| `clippy` | `cargo clippy --all-targets --all-features -- -D warnings` | Blocks merge |
| `fmt` | `cargo fmt -- --check` | Blocks merge |
| `build` | `cargo build --release --target wasm32-unknown-unknown` | Blocks merge |

All jobs run in parallel. Cargo dependencies are cached keyed on `Cargo.lock` to keep run times short.

### Standards

- All four jobs must pass before a PR can be merged.
- Clippy warnings are treated as errors (`-D warnings`). No `#[allow(...)]` suppressions without a comment explaining why.
- Formatting is enforced by `rustfmt`. Run `cargo fmt` locally before pushing.
- The WASM build job confirms the contracts compile for the target architecture, not just the host.

---

## 4. Deployment

### 4.1 Testnet deployment

**File:** `.github/workflows/deploy.yml`  
**Trigger:** push to `master` when files under `contracts/` change, or manual `workflow_dispatch`  
**GitHub environment:** `testnet` (requires `DEPLOYER_SECRET_KEY` secret)

The workflow:
1. Builds WASM artifacts.
2. Installs Stellar CLI v22.0.1 (pinned).
3. Imports the deployer identity from `DEPLOYER_SECRET_KEY`.
4. Runs `./scripts/deploy_testnet.sh`.
5. Uploads the resulting `.env` (containing contract IDs) as a workflow artifact.

The deploy script (`scripts/deploy_testnet.sh`) does the following in order:
1. Verifies `stellar` CLI is available and the `deployer` identity exists.
2. Funds the deployer via Friendbot (no-op if already funded).
3. Builds both contracts.
4. Deploys escrow and oracle contracts.
5. Initializes oracle (admin = deployer address).
6. Initializes escrow (oracle = oracle contract address, admin = deployer address).
7. Writes `CONTRACT_ESCROW` and `CONTRACT_ORACLE` to `.env`.

### 4.2 Mainnet deployment

No automated mainnet deployment workflow exists yet. Before creating one:

- A separate `mainnet` GitHub environment must be configured with its own `DEPLOYER_SECRET_KEY` secret and required reviewers.
- The deploy script must be parameterized to accept a `NETWORK` argument (or a separate `deploy_mainnet.sh` created).
- Mainnet deployment must be `workflow_dispatch` only — never triggered automatically on push.
- Contract IDs written after mainnet deployment must be stored durably (e.g., as a GitHub release artifact or in a dedicated config file committed to the repo).

### 4.3 Deployment checklist (pre-mainnet)

Before any mainnet deployment:

- [ ] All CI jobs pass on the commit being deployed.
- [ ] Security audit (`cargo audit`) shows no unresolved advisories.
- [ ] Contracts have been live on testnet for at least one full test cycle.
- [ ] Deployer key is a dedicated key, not a personal key.
- [ ] `DEPLOYER_SECRET_KEY` is stored only in GitHub Secrets, not in any file.
- [ ] Contract IDs are recorded and communicated to the team.

---

### 4.4 Storage, status and API contract

- **Storage capacity:** database size and free-space alarms, thresholds and safe cleanup are in [storage-capacity.md](storage-capacity.md).
- **Live restore:** restoring the queue database while the worker runs is in [live-restore.md](live-restore.md).
- **Status page:** the public `GET /status` endpoint, its components and the incident update procedure are in [status-page.md](status-page.md).
- **API contract:** the OpenAPI contract, versioning and deprecation rules, and the CI breaking-change check are in [api-compatibility.md](api-compatibility.md).
- **Disaster recovery:** recovery objectives, full-service recovery steps, prerequisites and the quarterly/annual exercise schedule are in [disaster-recovery.md](disaster-recovery.md).

## 5. Security Scanning

**File:** `.github/workflows/audit.yml`  
**Trigger:** push to `master`, all PRs, weekly schedule (Monday 06:00 UTC)  
**Tool:** `cargo-audit` v0.21.0 (pinned)

`cargo audit` checks all dependencies in `Cargo.lock` against the RustSec advisory database. Any known vulnerability in a dependency fails the job.

### Standards

- Audit failures block merges on PRs.
- Weekly scheduled runs catch new advisories against unchanged code.
- When an advisory is reported: assess severity, update the affected dependency if a fix is available, or add a justified `ignore` entry in `audit.toml` if the advisory does not apply to this project's usage.

---

## 6. Secrets Management

All secrets are managed through GitHub Actions Secrets. No secret values are ever committed to the repository.

| Secret | Scope | Used by |
|--------|-------|---------|
| `DEPLOYER_SECRET_KEY` | `testnet` environment | `deploy.yml` — imports deployer identity |
| `LICHESS_API_TOKEN` | Runtime (Oracle service) | Oracle service `.env` |
| `CHESSDOTCOM_API_KEY` | Runtime (Oracle service) | Oracle service `.env` |

### Rules

- Secrets are scoped to the minimum required environment (testnet vs. mainnet).
- Deployer keys for testnet and mainnet are separate keys.
- Secret rotation: rotate `DEPLOYER_SECRET_KEY` if the key is ever exposed or a team member with access leaves.
- Never log secret values in workflow steps. The `stellar keys add` step uses `env:` injection, not shell interpolation, to avoid leaking the key in process listings.

---

## 7. Toolchain and Dependency Pinning

| Tool | Pinned version | Location |
|------|---------------|----------|
| Rust | 1.81.0 | `rust-toolchain.toml`, all workflow files |
| WASM target | `wasm32-unknown-unknown` | `rust-toolchain.toml` |
| Stellar CLI | v22.0.1 | `deploy.yml` install step |
| `cargo-audit` | 0.21.0 | `audit.yml` install step |

### Standards

- Toolchain versions are pinned, not floating. Update them deliberately with a dedicated PR.
- `Cargo.lock` is committed and kept up to date. Do not add `Cargo.lock` to `.gitignore`.
- When updating a dependency, run the full CI suite locally before pushing.

### GitHub Actions pinning

Every third-party action in `.github/workflows/` must use a full 40-character
commit SHA rather than a mutable tag or branch. The `action-pins` job in
`.github/workflows/ci.yml` runs `scripts/check-github-action-pins.sh` on every
push and pull request and rejects any unpinned reference. Local actions are
allowed to use a relative path.

Dependabot checks GitHub Actions weekly and opens update pull requests. Review
the referenced commit and its release notes before merging; update the version
comment beside the SHA when the action release changes. If an urgent security
update is needed, update the SHA in a dedicated pull request and run the full
CI suite before merging.

---

## 8. Observability

Contract event indexing and Oracle health monitoring are not yet configured. This is acceptable for testnet but must be addressed before mainnet launch. Queue monitoring and stall detection are described below.

### 8.1 Trace context propagation

Every HTTP request receives a trace ID. The backend continues a valid
`traceparent` when supplied, otherwise it continues a valid `X-Trace-ID` or
generates a new ID. Responses include `X-Trace-ID`; W3C `traceparent` and
`tracestate` are also propagated where applicable. Downstream HTTP requests
receive these trace headers, and structured logs include the ID as `trace_id`.
Search logs by `trace_id` to follow a request across backend operations and
downstream calls.

### Queue monitoring metrics

The queue worker exposes the following metrics for monitoring:

| Metric | Description |
|--------|-------------|
| Queue depth | Number of entries currently waiting in the queue |
| Oldest entry age | Age of the oldest entry still in the queue |
| Success rate | Ratio of successfully processed entries to total processed entries |

Metrics are refreshed continuously on a fixed interval so that dashboards and alerts always reflect near-current queue state.

### Queue stall detection

Progress is tracked per interval (entries processed in each interval). Stall detection compares consecutive intervals: if an interval shows no progress relative to the previous interval, the queue is considered stalled. On stall:

- An alert is sent to the on-call channel.
- The stall is logged with the interval details for later diagnosis.
Monitoring and alerting are partially in place. The repository has SQLite integrity-check and
schema-migration helpers, plus a documented disaster-recovery plan. Production backup scheduling,
off-host copies and recovery drills are not evidenced as operational; close the prerequisites in
[disaster-recovery.md](disaster-recovery.md#7-prerequisites-and-known-gaps) before claiming the
RPO or RTO is met. Contract event indexing, Oracle uptime monitoring and post-deploy smoke tests
remain outstanding and must be addressed before mainnet launch.

### Escrow pause alert

When an escrow contract is configured, the backend checks its read-only
`is_paused` state every 15 seconds. A transition into `Paused` emits the
error-level structured log event `contract_paused_alert`, including the prior
and current state, so the existing log alerting pipeline can notify the team.
The alert is emitted once per pause transition; unpausing logs
`contract_unpaused`. If the service starts while the contract is already
paused, it alerts on that first observation. RPC read failures are logged and
retried without changing the last known state.

### Database integrity checks (#2202)

- A scheduled job runs `PRAGMA integrity_check` against the SQLite database on a fixed interval.
- Each run records its result (timestamp, outcome, and any reported errors) so the history can be inspected.
- When the check is enabled, the latest result is surfaced on the backend `/health` and `/status` endpoints.
- A failed check is logged and raises an alert; treat any failure as an incident and follow the recovery runbook (§8.1).

### Schema migrations (#2204)

- Schema changes are applied through a versioned migration framework; migrations are ordered, tracked, and recorded in a schema-version table.
- The current schema version is tracked and reported alongside the integrity-check result on `/health` and `/status`.
- Rollback is supported by reverting to the previous migration version; see the runbook for the procedure.

### Disaster recovery (#2205)

- Database and full-service recovery procedures are documented in [disaster-recovery.md](disaster-recovery.md), with related guidance in [live-restore.md](live-restore.md) and [storage-capacity.md](storage-capacity.md).
- **Recovery time objective (RTO):** 30 minutes.
- Recovery is tested quarterly via a documented drill; drill outcomes and any runbook corrections are recorded.

### Planned work (pre-mainnet)

- **Contract event indexing:** Set up a Stellar Horizon or custom event listener to index `match.created`, `match.completed`, `match.cancelled`, and `oracle.result` events. These events are already emitted by the contracts.
- **Oracle health check:** The Oracle service should expose a `/health` endpoint. A simple uptime monitor (e.g., GitHub Actions scheduled ping, or an external service) should alert if the Oracle goes down.
- **Deployment verification:** After each deploy, run a smoke test that calls `get_match` on a known match ID (or creates a test match) to confirm the deployed contract is responsive.

---

## 8.1 API DDoS Protection

The backend is not an edge DDoS mitigation service. Every internet-facing
deployment must place Cloudflare or AWS Shield/AWS WAF in front of the origin
and must configure:

- DDoS protection and an origin allowlist or Cloudflare Tunnel.
- A web application firewall that blocks malformed requests and known bad
  bot patterns.
- Managed rate rules at the edge for `POST /api/*` and especially
  `/api/validate-game`.
- TLS, DNS, and origin certificates managed outside the application host.
- `TRUST_PROXY` set only to the actual proxy hop configuration. Do not set
  `TRUST_PROXY=true` when the origin is reachable directly.

As a defense in depth, the backend also applies a configurable global
per-client rate limit and limits JSON request bodies. Configure it with
`API_RATE_LIMIT_CAPACITY`, `API_RATE_LIMIT_PERIOD_MS`,
`API_RATE_LIMIT_REFILL`, and `API_JSON_BODY_LIMIT`. These application limits
do not prevent volumetric network attacks; they only reduce excess traffic
that reaches application processes.

After deployment, verify protection by reviewing Cloudflare or AWS WAF metrics
and confirming that the origin rejects direct access when the edge proxy
requires an allowlist.

---

## 9. Local Development Setup

```bash
# 1. Install Rust with the correct toolchain
rustup toolchain install 1.81.0
rustup target add wasm32-unknown-unknown

# 2. Install Stellar CLI
# See: https://developers.stellar.org/docs/tools/developer-tools/cli/install-cli

# 3. Copy environment file
cp .env.example .env

# 4. Build contracts
./scripts/build.sh

# 5. Run tests
./scripts/test.sh

# 6. Deploy to testnet (requires a funded deployer identity)
stellar keys generate deployer --network testnet
./scripts/deploy_testnet.sh
```

For standalone (local) development, start a local Stellar node and set `STELLAR_NETWORK=standalone` in `.env`.

---

## 10. Outstanding Infrastructure Tasks

These items are not yet implemented and represent the next infrastructure work to be done:

| Priority | Task | Notes |
|----------|------|-------|
| High | Mainnet deploy workflow | `workflow_dispatch` only, separate environment, required reviewers |
| High | Deployment smoke test | Post-deploy script that invokes a read-only contract function to verify liveness |
| Medium | Contract event indexer | Index on-chain events for frontend and monitoring use |
| Medium | Oracle health monitoring | Uptime check with alerting |
| Medium | `audit.toml` baseline | Document any intentional advisory ignores |
| Medium | Recovery drill schedule | Execute and record the quarterly recovery drill; close backup and full-host recovery gaps |
| Low | Futurenet workflow | Optional; only needed when testing against upcoming protocol changes |

---

## 11. File Reference

| Path | Purpose |
|------|---------|
| `.github/workflows/ci.yml` | CI — test, clippy, fmt, build |
| `.github/workflows/deploy.yml` | Automated testnet deployment |
| `.github/workflows/audit.yml` | Weekly + PR security audit |
| `scripts/deploy_testnet.sh` | Testnet build + deploy + init script |
| `scripts/build.sh` | Local build script |
| `scripts/test.sh` | Local test script |
| `environments.toml` | Network RPC URLs and passphrases |
| `.env.example` | Template for environment variables |
| `rust-toolchain.toml` | Pinned Rust toolchain |

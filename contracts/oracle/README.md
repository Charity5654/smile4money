# Oracle Contract

A Soroban smart contract that records verified chess match results on-chain. It acts as the trusted bridge between off-chain chess platforms (Lichess, Chess.com) and the [Escrow Contract](../escrow/README.md), which reads these results to execute stake payouts.

---

## Table of Contents

- [Overview](#overview)
- [Authorization Model](#authorization-model)
- [Integration with Escrow](#integration-with-escrow)
- [Types](#types)
  - [MatchResult](#matchresult)
  - [ResultEntry](#resultentry)
  - [ResultCandidate](#resultcandidate)
- [Errors](#errors)
- [Public Functions](#public-functions)
  - [initialize](#initialize)
  - [configure_oracle_pool](#configure_oracle_pool)
  - [get_oracle_pool](#get_oracle_pool)
  - [get_oracle_quorum](#get_oracle_quorum)
  - [submit_result](#submit_result)
  - [get_result](#get_result)
  - [has_result](#has_result)
- [Events](#events)
- [Storage](#storage)
- [Security Notes](#security-notes)

---

## Overview

The oracle contract is an append-only result registry. Authorized oracle addresses independently vote on match outcomes; a result is stored only after the configured quorum agrees. Once stored, it is immutable.

```
Oracle Pool
        │
        │  matching submit_result votes
        ▼
  Oracle Contract  ── quorum reached ──► stores ResultEntry + event
        │
        │  (oracle service then calls escrow)
        ▼
  Escrow Contract
        │  verifies caller == stored oracle address
        │  executes token payout
        ▼
     Players
```

---

## Authorization Model

The contract separates the **admin** from the **oracle pool**. The admin configures pool membership and a quorum; each pool member independently authorizes one result vote.

- `initialize` sets the admin once and permanently.
- The initial pool contains the admin with a quorum of one, preserving single-oracle behavior until configured otherwise.
- `configure_oracle_pool` requires admin authorization, unique pool members, and a quorum between one and the pool size.
- `submit_result` requires authorization from a configured oracle. Only matching votes count; a result is stored once the configured quorum is reached.
- Changing the pool increments its version, so votes from a previous configuration cannot contribute to a new quorum.
- The admin can be transferred through the contract's two-step propose/accept flow.
- All other functions (`get_result`, `has_result`) are read-only and require no authorization.

```
                ┌─────────────────────┐
                │  Off-chain Service  │
                │  (holds admin key)  │
                └──────────┬──────────┘
                           │ configures pool and quorum
                           ▼
                ┌─────────────────────┐
                │   Oracle Contract   │
                │  quorum of votes    │
                └──────────┬──────────┘
                           │ result stored
                           ▼
                ┌─────────────────────┐
                │  Escrow Contract    │
                │  caller == oracle?  │
                └─────────────────────┘
```

The escrow contract independently verifies the caller against its own stored oracle address. A compromised oracle contract does not grant direct access to escrow funds — the escrow always performs its own authorization check.

---

## Integration with Escrow

The oracle and escrow contracts are separate deployments that work in sequence. The off-chain oracle service coordinates both calls:

### Full Result Submission Flow

```
1. Escrow emits ("match", "activated") event
        │
        ▼
2. Oracle service detects event, reads match.game_id and match.platform
        │
        ▼
3. Oracle service polls chess platform API until game is finished
        │
        ▼
4. Each configured oracle submits submit_result(caller, match_id, game_id, MatchResult, nonce, timestamp)
        │  matching votes reach quorum; emits ("oracle", "result")
        ▼
5. escrow_contract.submit_result(match_id, game_id, Winner, oracle_address)
        │  verifies oracle address, verifies game_id, executes payout
        ▼
6. Escrow emits ("match", "completed"), funds transferred to winner(s)
```

### Result Mapping

| Oracle `MatchResult` | Escrow `Winner` | Payout |
|----------------------|-----------------|--------|
| `Player1Wins` | `Player1` | Winner receives `stake_amount × 2` |
| `Player2Wins` | `Player2` | Winner receives `stake_amount × 2` |
| `Draw` | `Draw` | Each player refunded `stake_amount` |

### Deployment Wiring

The oracle contract address must be registered in the escrow contract at deploy time:

```bash
stellar contract invoke --id $ESCROW_CONTRACT_ID \
  -- initialize \
  --oracle $ORACLE_CONTRACT_ADMIN_ADDRESS \
  --admin $ESCROW_ADMIN_ADDRESS
```

> Note: the escrow contract stores the oracle **service address** (the admin keypair), not the oracle contract address. The oracle contract is an independent on-chain record; the escrow does not call it directly.

---

## Types

### MatchResult

```rust
pub enum MatchResult {
    Player1Wins,
    Player2Wins,
    Draw,
}
```

The outcome of a chess game as determined by the off-chain oracle service.

### ResultEntry

```rust
pub struct ResultEntry {
    pub game_id: String,
    pub result: MatchResult,
    pub submitted_ledger: u32,
    pub nonce: u64,
    pub submitted_at: u64,
    pub submitted_by: Address,
}
```

The value stored on-chain for each finalized match result, including the last vote's ledger, nonce, timestamp, and oracle address.

### ResultCandidate

```rust
pub struct ResultCandidate {
    pub game_id: String,
    pub result: MatchResult,
    pub vote_count: u32,
}
```

An in-progress candidate and its count of matching votes.

---

## Errors

| Code | Name | Description |
|------|------|-------------|
| 2 | `AlreadySubmitted` | A result has already been stored for this `match_id` |
| 3 | `ResultNotFound` | No result exists for the given `match_id` |
| 4 | `Unauthorized` | Caller is not an authorized oracle or admin |
| 7 | `AlreadyInitialized` | Contract has already been initialized |
| 11 | `InvalidGameId` | `game_id` is invalid or exceeds the 64-byte maximum length |
| 25 | `ReplayDetected` | The nonce was already used for this match and oracle |
| 26 | `InvalidTimestamp` | Timestamp is outside the match-creation-to-ledger window |
| 27 | `MatchAlreadyCompleted` | The match result is final |
| 31 | `InvalidOraclePool` | Pool is empty, oversized, or contains duplicate addresses |
| 32 | `InvalidQuorum` | Quorum is outside 1..=pool size |
| 33 | `OracleAlreadyVoted` | This oracle already voted for this match |

---

## Public Functions

### `initialize`

Initializes the contract with a trusted admin address. Must be called exactly once before any other function.

```rust
pub fn initialize(env: Env, admin: Address) -> Result<(), Error>
```

**Parameters**

| Name | Type | Description |
|------|------|-------------|
| `admin` | `Address` | Admin address authorized to configure the oracle pool |

**Returns** `Ok(())` on success.

**Errors**

| Error | Condition |
|-------|-----------|
| `AlreadyInitialized` | Contract has already been initialized |

**Events**

Emits `("oracle", "init")` with the `admin` address as data.

**Example**

```bash
stellar contract invoke --id $ORACLE_CONTRACT_ID \
  -- initialize \
  --admin $ORACLE_ADMIN_ADDRESS
```

```rust
client.initialize(&admin_address);
```

---

### `submit_result`

Submits one independently authorized vote for a match. The contract stores the result only when matching votes meet the configured quorum. Each oracle can vote once per match and pool version.

```rust
pub fn submit_result(
    env: Env,
    caller: Address,
    match_id: u64,
    game_id: String,
    result: MatchResult,
    nonce: u64,
    timestamp: u64,
) -> Result<(), Error>
```

**Parameters**

| Name | Type | Description |
|------|------|-------------|
| `caller` | `Address` | The configured oracle authorizing this vote |
| `match_id` | `u64` | The escrow match ID this result corresponds to |
| `game_id` | `String` | The chess platform game identifier (max 64 bytes) |
| `result` | `MatchResult` | The game outcome: `Player1Wins`, `Player2Wins`, or `Draw` |
| `nonce` | `u64` | Per-oracle replay-protection nonce |
| `timestamp` | `u64` | Result timestamp, after match creation and no later than ledger time |

**Returns** `Ok(())` on success.

**Authorization**

Requires `caller.require_auth()` and membership in the configured pool. Until the quorum is reached, `has_result` remains false and `get_result` returns `ResultNotFound`.

**Errors**

| Error | Condition |
|-------|-----------|
| `Unauthorized` | Caller is not in the configured oracle pool |
| `InvalidGameId` | `game_id` length exceeds 64 bytes |
| `AlreadySubmitted` | A result already exists for this `match_id` |
| `OracleAlreadyVoted` | This oracle already voted for this match |
| `InvalidTimestamp` | The timestamp is outside the match's valid time window |

**Storage**

Stores each vote until quorum, then stores an immutable `ResultEntry` keyed by `DataKey::Result(match_id)` in persistent storage with a TTL of ~30 days (518,400 ledgers).

**Events**

Emits `("oracle", "result")` with data `(match_id, result)`.

**Example**

```bash
stellar contract invoke --id $ORACLE_CONTRACT_ID \
  -- submit_result \
  --caller $ORACLE_ADDRESS \
  --match_id 0 \
  --game_id "lichess-game-abc123" \
  --result '{"Player1Wins": {}}' \
  --nonce 1 \
  --timestamp $RESULT_TIMESTAMP
```

```rust
client.submit_result(
    &oracle_address,
    &match_id,
    &String::from_str(&env, "lichess-game-abc123"),
    &MatchResult::Player1Wins,
    &nonce,
    &timestamp,
);
```

---

### `get_result`

Returns the stored `ResultEntry` for a given match ID.

```rust
pub fn get_result(env: Env, match_id: u64) -> Result<ResultEntry, Error>
```

**Parameters**

| Name | Type | Description |
|------|------|-------------|
| `match_id` | `u64` | The match ID to look up |

**Returns** `Ok(ResultEntry)` containing the `game_id` and `result`.

**Errors**

| Error | Condition |
|-------|-----------|
| `ResultNotFound` | No result has been submitted for this `match_id` |

**Authorization**

None — this is a read-only function, callable by anyone.

**Example**

```bash
stellar contract invoke --id $ORACLE_CONTRACT_ID \
  -- get_result \
  --match_id 0
```

```rust
let entry = client.get_result(&match_id);
// entry.game_id  => "lichess-game-abc123"
// entry.result   => MatchResult::Player1Wins
```

---

### `configure_oracle_pool`

Sets the authorized oracle addresses and the number of matching votes required to finalize a result. The pool must contain 1-50 unique addresses, and `quorum` must be between one and the pool size.

```rust
pub fn configure_oracle_pool(
    env: Env,
    oracles: Vec<Address>,
    quorum: u32,
) -> Result<(), Error>
```

Only the admin may configure the pool. Reconfiguring it invalidates votes cast under the prior pool version.

---

### `get_oracle_pool`

Returns the currently authorized oracle addresses.

```rust
pub fn get_oracle_pool(env: Env) -> Vec<Address>
```

### `get_oracle_quorum`

Returns the number of matching votes required to finalize a result.

```rust
pub fn get_oracle_quorum(env: Env) -> u32
```

---

### `has_result`

Returns whether a result has been submitted for a given match ID. Useful for checking before calling `get_result`.

```rust
pub fn has_result(env: Env, match_id: u64) -> bool
```

**Parameters**

| Name | Type | Description |
|------|------|-------------|
| `match_id` | `u64` | The match ID to check |

**Returns** `true` if a result exists, `false` otherwise. Never returns an error.

**Authorization**

None — this is a read-only function, callable by anyone.

**Example**

```bash
stellar contract invoke --id $ORACLE_CONTRACT_ID \
  -- has_result \
  --match_id 0
```

```rust
if client.has_result(&match_id) {
    let entry = client.get_result(&match_id);
}
```

---

## Events

| Topics | Data | Emitted By |
|--------|------|------------|
| `("oracle", "init")` | `admin: Address` | `initialize` |
| `("oracle", "pool_set")` | `(oracles, quorum, version)` | `configure_oracle_pool` |
| `("oracle", "vote")` | `(match_id, oracle, vote_count, quorum)` | `submit_result` |
| `("oracle", "result")` | `(match_id: u64, result: MatchResult)` | `submit_result` |

These events are consumed by the off-chain oracle service and any indexers monitoring the contract.

---

## Storage

| Key | Type | Storage | TTL | Description |
|-----|------|---------|-----|-------------|
| `DataKey::InstanceState` | `InstanceState` | Instance | Contract lifetime | Admin address and total finalized result count |
| `DataKey::OraclePool` | `Vec<Address>` | Instance | Contract lifetime | Authorized oracle members |
| `DataKey::OracleQuorum` | `u32` | Instance | Contract lifetime | Matching votes required to finalize a result |
| `DataKey::OracleSetVersion` | `u32` | Instance | Contract lifetime | Isolates votes after pool reconfiguration |
| `DataKey::PendingResult(match_id, version)` | `Vec<ResultCandidate>` | Persistent | ~30 days | Candidate results and their independent vote counts |
| `DataKey::OracleVote(match_id, version, oracle)` | `bool` | Persistent | ~30 days | Prevents an oracle from voting twice |
| `DataKey::Result(match_id)` | `ResultEntry` | Persistent | ~30 days (518,400 ledgers) | Stored result per match |

Persistent entries have their TTL refreshed to 518,400 ledgers on every write to prevent expiry during an active match window.

---

## Security Notes

- **Immutable results**: Once a result is submitted for a `match_id`, it cannot be overwritten or deleted. `AlreadySubmitted` is returned on any duplicate attempt.
- **Configurable quorum**: One oracle vote cannot finalize a result when the configured quorum is greater than one. Duplicate members and votes are rejected; differing candidates are tallied separately so a dissenting vote cannot block a majority.
- **Pool-versioned votes**: Votes from a previous oracle configuration cannot be combined with votes under a newly configured pool.
- **Independent from escrow**: The oracle contract only stores results. It does not hold funds and has no access to the escrow contract. A compromised oracle contract cannot directly move funds.
- **Escrow re-verifies**: The escrow contract independently checks that `caller == stored oracle address` before executing any payout. The oracle contract record is supplementary — the escrow's own authorization is the final gate.
- **game_id binding**: The `game_id` is stored in the `ResultEntry` and must match the escrow match's `game_id` when the oracle service calls `escrow.submit_result`. This prevents a result for one game being applied to a different match.
- **No admin rotation**: If the admin key is compromised, deploy a new oracle contract and call `escrow.update_oracle()` with the new address.

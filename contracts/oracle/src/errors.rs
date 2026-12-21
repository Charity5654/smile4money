use soroban_sdk::contracterror;

pub use smile4money_common::SharedError;

/// Errors returned by the oracle contract.
///
/// Variants shared with the escrow contract (same semantic meaning, same numeric code)
/// are also defined in [`smile4money_common::SharedError`]. The [`From<SharedError>`]
/// implementation allows propagating shared errors with the `?` operator.
///
/// Each variant carries a stable numeric code (the discriminant) that is
/// encoded on-chain and surfaced to clients. Do **not** renumber existing
/// variants — doing so is a breaking change for any client that inspects the
/// raw error code.
///
/// # Error code table
///
/// | Code | Variant            | Shared? | Meaning                                                  |
/// |------|--------------------|---------|----------------------------------------------------------|
/// |  2   | AlreadySubmitted   |         | A result has already been recorded for this match_id     |
/// |  3   | ResultNotFound     |         | No result has been submitted for the given match_id      |
/// |  4   | Unauthorized       | ✓       | Caller is not the registered admin                       |
/// |  7   | AlreadyInitialized | ✓       | Contract has already been initialized                    |
/// | 10   | InvalidAmount      | ✓       | withdraw amount must be greater than zero                |
/// | 11   | InvalidGameId      | ✓       | game_id is empty, exceeds 64 bytes, or contains invalid chars |
/// | 15   | TransferFailed     | ✓       | Token transfer in withdraw failed                        |
/// | 23   | InvalidAdmin       | ✓       | new_admin is the zero/burn address                       |
/// | 24   | NoPendingAdmin     |         | accept_admin/cancel called with no pending proposal      |
/// | 25   | ReplayDetected     |         | Result nonce has already been used (replay attack)       |
/// | 26   | InvalidTimestamp   |         | Result timestamp outside match-creation..ledger window   |
/// | 27   | MatchAlreadyCompleted |      | Match is Completed; result is final and cannot change    |
/// | 28   | NoPendingAdmin         |         | No admin transfer is awaiting acceptance                 |
/// | 29   | InvalidProof           |         | Provider proof did not match the submitted result         |
/// | 30   | ProofKeyNotSet         |         | No provider verification key is configured                |
/// | 31   | InvalidOraclePool      |         | Oracle pool is empty, oversized, or contains duplicates    |
/// | 32   | InvalidQuorum          |         | Quorum is outside 1..=pool size                            |
/// | 33   | OracleAlreadyVoted     |         | Oracle already voted for this match                        |
///
/// > **Note**: Error codes for shared variants were unified with the escrow contract.
/// > Previously `Unauthorized` was 1, `AlreadyInitialized` was 4, `InvalidGameId` was 5,
/// > `TransferFailed` was 6, `InvalidAmount` was 7, and `InvalidAdmin` was 8.
#[contracterror]
#[derive(Copy, Clone, Debug, Eq, PartialEq)]
pub enum Error {
    /// [E002] A result has already been recorded for this `match_id`.
    /// Results are immutable once submitted to prevent tampering.
    AlreadySubmitted = 2,

    /// [E003] No result has been submitted for the given `match_id` yet.
    ResultNotFound = 3,

    /// [E004] Caller is not the registered admin (the trusted off-chain oracle service).
    /// **Shared** — same code as [`SharedError::Unauthorized`].
    Unauthorized = 4,

    /// [E007] `initialize` has already been called; the contract cannot be re-initialized.
    /// **Shared** — same code as [`SharedError::AlreadyInitialized`].
    AlreadyInitialized = 7,

    /// [E010] Invalid amount supplied to `withdraw` (amount must be > 0).
    /// **Shared** — same code as [`SharedError::InvalidAmount`].
    InvalidAmount = 10,

    /// [E011] `game_id` is empty, exceeds the 64-byte maximum length, or contains
    /// characters outside the allowed set `[A-Za-z0-9_-]`.
    /// **Shared** — same code as [`SharedError::InvalidGameId`].
    InvalidGameId = 11,

    /// [E015] Token transfer failed during `withdraw`.
    /// **Shared** — same code as [`SharedError::TransferFailed`].
    TransferFailed = 15,

    /// [E023] `new_admin` is the zero/burn address. Storing it would permanently
    /// brick the contract because the zero address can never sign a transaction.
    /// **Shared** — same code as [`SharedError::InvalidAdmin`].
    InvalidAdmin = 23,

    /// [E024] `accept_admin` or `cancel_admin_transfer` was called but there is no
    /// pending admin proposal outstanding.
    NoPendingAdmin = 24,

    /// [E025] The supplied result nonce has already been consumed for this match.
    /// Re-submitting an identical result (replay attack) is rejected.
    ReplayDetected = 25,

    /// [E026] The result timestamp is outside the valid window: it must be strictly
    /// after the match creation time and not in the future (before the current
    /// ledger time).
    InvalidTimestamp = 26,

    /// [E027] The match has already transitioned to `Completed`. Its result is final
    /// and cannot be overwritten by a new submission.
    MatchAlreadyCompleted = 27,

    /// [E028] No admin transfer proposal is outstanding.
    NoPendingAdmin = 28,

    /// [E029] The provider proof does not match the result.
    InvalidProof = 29,

    /// [E030] A provider verification key has not been configured.
    ProofKeyNotSet = 30,

    /// [E031] The oracle pool is invalid.
    InvalidOraclePool = 31,

    /// [E032] The quorum must be between one and the pool size, inclusive.
    InvalidQuorum = 32,

    /// [E033] This oracle has already voted for the match.
    OracleAlreadyVoted = 33,

}

/// Convert a [`SharedError`] into an oracle [`Error`].
///
/// This enables the `?` operator when calling helper functions that return
/// `Result<_, SharedError>`, propagating them as the equivalent local variant.
impl From<SharedError> for Error {
    fn from(e: SharedError) -> Self {
        match e {
            SharedError::Unauthorized => Error::Unauthorized,
            SharedError::AlreadyInitialized => Error::AlreadyInitialized,
            SharedError::InvalidAmount => Error::InvalidAmount,
            SharedError::InvalidGameId => Error::InvalidGameId,
            SharedError::TransferFailed => Error::TransferFailed,
            SharedError::InvalidAdmin => Error::InvalidAdmin,
        }
    }
}

//! Oracle -> escrow integration tests (#2516).
//!
//! The escrow unit and e2e tests use a bare `Address` as the oracle. These tests
//! deploy the real oracle contract next to the real escrow contract and drive the
//! same flow the backend relay runs in production:
//!
//! 1. A match is created and funded in escrow, and registered in the oracle.
//! 2. The authorised oracle signer records the game outcome in the oracle contract.
//! 3. The relay reads the recorded outcome back from the oracle contract and
//!    submits it to escrow (escrow's trusted oracle address is the oracle contract).
//! 4. After the dispute window, the match is finalised and paid out.
//!
//! Every state transition is checked for all three outcomes, plus the failure
//! paths that must never move funds: an unauthorised oracle signer, a duplicate
//! oracle submission, a relay from the wrong address, a game-id mismatch, and
//! finalising inside the dispute window.
//!
//! Game ids are 8-character Lichess ids, as escrow enforces the platform format.
//!
//! Neither contract exports its storage types, so the calls go through minimal
//! `contractclient` interfaces whose argument types encode identically
//! (contract enums are encoded by variant name).

extern crate std;

use smile4money_escrow::EscrowContract;
use smile4money_oracle::OracleContract;
use soroban_sdk::{
    contractclient, contracttype,
    testutils::{Address as _, Ledger as _},
    token::{Client as TokenClient, StellarAssetClient},
    Address, Env, IntoVal, Map, String, Symbol, TryFromVal, Val,
};

// ---------------------------------------------------------------------------
// Wire types (same variant names as the contracts' own enums)
// ---------------------------------------------------------------------------

#[contracttype]
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum MatchResult {
    Player1Wins,
    Player2Wins,
    Draw,
}

#[contracttype]
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum Winner {
    Player1,
    Player2,
    Draw,
}

#[contracttype]
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum Platform {
    Lichess,
    ChessDotCom,
}

#[allow(dead_code)]
#[contractclient(name = "OracleClient")]
pub trait OracleApi {
    fn initialize(env: Env, admin: Address);
    fn set_primary_oracle(env: Env, oracle: Address);
    fn register_match(env: Env, match_id: u64, created_at: u64);
    fn submit_result(
        env: Env,
        caller: Address,
        match_id: u64,
        game_id: String,
        result: MatchResult,
        nonce: u64,
        timestamp: u64,
    );
    fn has_result(env: Env, match_id: u64) -> bool;
    fn is_match_completed(env: Env, match_id: u64) -> bool;
}

#[allow(dead_code)]
#[contractclient(name = "EscrowClient")]
pub trait EscrowApi {
    fn initialize(
        env: Env,
        oracle: Address,
        admin: Address,
        token: Address,
        safe_address: Address,
        dispute_window_ledgers: Option<u32>,
        timeout_ledgers: Option<u32>,
    );
    fn create_match(
        env: Env,
        player1: Address,
        player2: Address,
        stake_amount: i128,
        token: Option<Address>,
        game_id: String,
        platform: Platform,
    ) -> u64;
    fn deposit(env: Env, match_id: u64, player: Address);
    fn is_funded(env: Env, match_id: u64) -> bool;
    fn submit_result(env: Env, match_id: u64, game_id: String, winner: Winner, caller: Address);
    fn finalize_result(env: Env, match_id: u64, caller: Address);
    fn get_draw_dispute_window_ledgers(env: Env) -> u32;
}

// ---------------------------------------------------------------------------
// Harness
// ---------------------------------------------------------------------------

const START: i128 = 1_000;
const STAKE: i128 = 250;
const DISPUTE_WINDOW: u32 = 10;

struct World {
    env: Env,
    oracle_id: Address,
    escrow_id: Address,
    signer: Address,
    admin: Address,
    p1: Address,
    p2: Address,
    token: Address,
}

impl World {
    fn new() -> Self {
        let env = Env::default();
        env.mock_all_auths();
        env.ledger().set_timestamp(1_000_000);
        env.ledger().set_sequence_number(100);

        let admin = Address::generate(&env);
        let signer = Address::generate(&env);
        let p1 = Address::generate(&env);
        let p2 = Address::generate(&env);
        let safe = Address::generate(&env);

        let token = env.register_stellar_asset_contract_v2(admin.clone()).address();
        let asset = StellarAssetClient::new(&env, &token);
        asset.mint(&p1, &START);
        asset.mint(&p2, &START);

        let oracle_id = env.register(OracleContract, ());
        let oracle = OracleClient::new(&env, &oracle_id);
        oracle.initialize(&admin);
        oracle.set_primary_oracle(&signer);

        // Escrow trusts the oracle *contract* address as its oracle.
        let escrow_id = env.register(EscrowContract, ());
        EscrowClient::new(&env, &escrow_id).initialize(
            &oracle_id,
            &admin,
            &token,
            &safe,
            &Some(DISPUTE_WINDOW),
            &Some(1_000_000),
        );

        // Escrow keeps a small operational reserve on top of the pot before paying out.
        asset.mint(&escrow_id, &smile4money_escrow::ESCROW_RESERVE_BUFFER_STROOPS);

        let expiry = env.ledger().sequence() + 1_000_000;
        let tc = TokenClient::new(&env, &token);
        tc.approve(&p1, &escrow_id, &START, &expiry);
        tc.approve(&p2, &escrow_id, &START, &expiry);

        World { env, oracle_id, escrow_id, signer, admin, p1, p2, token }
    }

    fn oracle(&self) -> OracleClient<'_> {
        OracleClient::new(&self.env, &self.oracle_id)
    }

    fn escrow(&self) -> EscrowClient<'_> {
        EscrowClient::new(&self.env, &self.escrow_id)
    }

    fn balance(&self, who: &Address) -> i128 {
        TokenClient::new(&self.env, &self.token).balance(who)
    }

    /// Create + fund a match in escrow and register it in the oracle.
    fn funded_match(&self, game: &str) -> (u64, String) {
        let game_id = String::from_str(&self.env, game);
        let id = self.escrow().create_match(
            &self.p1,
            &self.p2,
            &STAKE,
            &Some(self.token.clone()),
            &game_id,
            &Platform::Lichess,
        );
        self.escrow().deposit(&id, &self.p1);
        self.escrow().deposit(&id, &self.p2);
        assert!(self.escrow().is_funded(&id));
        self.oracle().register_match(&id, &1_000u64);
        (id, game_id)
    }

    /// Read the recorded outcome back from the oracle as the relay does. Only the
    /// `result` field is decoded, so this works across `ResultEntry` layouts.
    fn oracle_outcome(&self, match_id: u64) -> MatchResult {
        let entry: Val = self.env.invoke_contract(
            &self.oracle_id,
            &Symbol::new(&self.env, "get_result"),
            soroban_sdk::vec![&self.env, match_id.into_val(&self.env)],
        );
        let map: Map<Symbol, Val> = Map::try_from_val(&self.env, &entry).unwrap();
        let raw = map.get(Symbol::new(&self.env, "result")).expect("result field");
        MatchResult::try_from_val(&self.env, &raw).unwrap()
    }

    /// The backend relay: oracle outcome -> escrow winner, submitted as the oracle contract.
    fn relay(&self, match_id: u64, game_id: &String) {
        let winner = match self.oracle_outcome(match_id) {
            MatchResult::Player1Wins => Winner::Player1,
            MatchResult::Player2Wins => Winner::Player2,
            MatchResult::Draw => Winner::Draw,
        };
        self.escrow().submit_result(&match_id, game_id, &winner, &self.oracle_id);
    }

    fn pass_window(&self, ledgers: u32) {
        let seq = self.env.ledger().sequence();
        self.env.ledger().set_sequence_number(seq + ledgers + 1);
    }

    /// Full happy path for one outcome; returns final (p1, p2) balances.
    fn settle(&self, game: &str, outcome: MatchResult) -> (i128, i128) {
        let (id, game_id) = self.funded_match(game);
        assert_eq!(self.balance(&self.p1), START - STAKE);
        assert_eq!(self.balance(&self.p2), START - STAKE);

        // Oracle records the result; the match is now immutable on the oracle side.
        assert!(!self.oracle().has_result(&id));
        self.oracle().submit_result(&self.signer, &id, &game_id, &outcome, &(id + 1), &2_000u64);
        assert!(self.oracle().has_result(&id));
        assert!(self.oracle().is_match_completed(&id));
        assert_eq!(self.oracle_outcome(id), outcome);

        // Relay into escrow: Active -> PendingResult, no funds move yet.
        self.relay(id, &game_id);
        assert_eq!(self.balance(&self.p1), START - STAKE);
        assert_eq!(self.balance(&self.p2), START - STAKE);

        // Finalising inside the dispute window is rejected.
        assert!(self.escrow().try_finalize_result(&id, &self.admin).is_err());

        let window = if outcome == MatchResult::Draw {
            self.escrow().get_draw_dispute_window_ledgers().max(DISPUTE_WINDOW)
        } else {
            DISPUTE_WINDOW
        };
        self.pass_window(window);
        self.escrow().finalize_result(&id, &self.admin);

        // A second finalisation must fail (match is no longer PendingResult).
        assert!(self.escrow().try_finalize_result(&id, &self.admin).is_err());
        (self.balance(&self.p1), self.balance(&self.p2))
    }
}

// ---------------------------------------------------------------------------
// Happy paths
// ---------------------------------------------------------------------------

#[test]
fn player1_win_flows_from_oracle_to_payout() {
    let w = World::new();
    let (p1, p2) = w.settle("IntP1win", MatchResult::Player1Wins);
    assert!(p1 > START, "winner must net a gain (got {p1})");
    assert!(p1 <= START + STAKE);
    assert_eq!(p2, START - STAKE);
}

#[test]
fn player2_win_flows_from_oracle_to_payout() {
    let w = World::new();
    let (p1, p2) = w.settle("IntP2win", MatchResult::Player2Wins);
    assert_eq!(p1, START - STAKE);
    assert!(p2 > START, "winner must net a gain (got {p2})");
    assert!(p2 <= START + STAKE);
}

#[test]
fn draw_flows_from_oracle_to_refunds() {
    let w = World::new();
    let (p1, p2) = w.settle("IntDraw0", MatchResult::Draw);
    assert_eq!(p1, p2, "a draw refunds both players equally");
    assert!(p1 > START - STAKE && p1 <= START);
}

#[test]
fn sequential_matches_settle_independently() {
    let w = World::new();
    let (a1, a2) = w.settle("Seq1game", MatchResult::Player1Wins);
    let gain = a1 - START;
    // Second match: p2 wins the same stake back.
    let (id, game_id) = w.funded_match("Seq2game");
    w.oracle().submit_result(&w.signer, &id, &game_id, &MatchResult::Player2Wins, &(id + 1), &2_000u64);
    w.relay(id, &game_id);
    w.pass_window(DISPUTE_WINDOW);
    w.escrow().finalize_result(&id, &w.p1);
    assert_eq!(w.balance(&w.p1), a1 - STAKE);
    assert_eq!(w.balance(&w.p2), a2 - STAKE + STAKE + gain);
}

// ---------------------------------------------------------------------------
// Failure paths: no funds may move
// ---------------------------------------------------------------------------

#[test]
fn unauthorised_oracle_signer_cannot_record_a_result() {
    let w = World::new();
    let (id, game_id) = w.funded_match("Unauth01");
    let intruder = Address::generate(&w.env);
    let res = w.oracle().try_submit_result(&intruder, &id, &game_id, &MatchResult::Player1Wins, &1u64, &2_000u64);
    assert!(res.is_err());
    assert!(!w.oracle().has_result(&id));
}

#[test]
fn oracle_result_is_immutable_once_recorded() {
    let w = World::new();
    let (id, game_id) = w.funded_match("Dupl1cat");
    w.oracle().submit_result(&w.signer, &id, &game_id, &MatchResult::Player1Wins, &(id + 1), &2_000u64);
    let res = w.oracle().try_submit_result(&w.signer, &id, &game_id, &MatchResult::Player2Wins, &(id + 2), &2_000u64);
    assert!(res.is_err());
    assert_eq!(w.oracle_outcome(id), MatchResult::Player1Wins);
}

#[test]
fn escrow_rejects_relay_from_an_address_other_than_the_oracle_contract() {
    let w = World::new();
    let (id, game_id) = w.funded_match("WrongRly");
    w.oracle().submit_result(&w.signer, &id, &game_id, &MatchResult::Player1Wins, &(id + 1), &2_000u64);
    // The oracle *signer* is not escrow's oracle; only the oracle contract is.
    let res = w.escrow().try_submit_result(&id, &game_id, &Winner::Player1, &w.signer);
    assert!(res.is_err());
    w.pass_window(DISPUTE_WINDOW);
    assert!(w.escrow().try_finalize_result(&id, &w.admin).is_err());
    assert_eq!(w.balance(&w.p1), START - STAKE);
    assert_eq!(w.balance(&w.p2), START - STAKE);
}

#[test]
fn escrow_rejects_a_relayed_result_for_a_different_game() {
    let w = World::new();
    let (id, game_id) = w.funded_match("GameAaaa");
    w.oracle().submit_result(&w.signer, &id, &game_id, &MatchResult::Player2Wins, &(id + 1), &2_000u64);
    let other = String::from_str(&w.env, "GameBbbb");
    let res = w.escrow().try_submit_result(&id, &other, &Winner::Player2, &w.oracle_id);
    assert!(res.is_err());
    // The correct game id still settles normally afterwards.
    w.relay(id, &game_id);
    w.pass_window(DISPUTE_WINDOW);
    w.escrow().finalize_result(&id, &w.p2);
    assert_eq!(w.balance(&w.p1), START - STAKE);
    assert!(w.balance(&w.p2) > START);
}

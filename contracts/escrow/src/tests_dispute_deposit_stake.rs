//! Tests for #2514 (every result can be challenged inside its window),
//! #2518 (both deposits in one ledger activate the match) and #2519
//! (per-token minimum stake).

use super::*;
use soroban_sdk::{
    testutils::{Address as _, Ledger},
    token::{Client as TokenClient, StellarAssetClient},
    Env, String,
};

const STAKE: i128 = 10_000_000; // 1 unit of a 7-decimal token
const WINDOW: u32 = 10;

struct Setup {
    env: Env,
    client: EscrowContractClient<'static>,
    admin: Address,
    oracle: Address,
    token: Address,
    p1: Address,
    p2: Address,
}

fn setup() -> Setup {
    let env = Env::default();
    env.mock_all_auths();
    let admin = Address::generate(&env);
    let oracle = Address::generate(&env);
    let safe = Address::generate(&env);
    let p1 = Address::generate(&env);
    let p2 = Address::generate(&env);
    let contract = env.register(EscrowContract, ());
    let token = env
        .register_stellar_asset_contract_v2(admin.clone())
        .address();
    let sac = StellarAssetClient::new(&env, &token);
    let tok = TokenClient::new(&env, &token);
    for p in [&p1, &p2] {
        sac.mint(p, &1_000_000_000);
        tok.approve(p, &contract, &1_000_000_000, &1_000);
    }
    sac.mint(&contract, &ESCROW_RESERVE_BUFFER_STROOPS);
    let client = EscrowContractClient::new(&env, &contract);
    client.initialize(&oracle, &admin, &token, &safe, &Some(WINDOW), &None);
    Setup {
        env,
        client,
        admin,
        oracle,
        token,
        p1,
        p2,
    }
}

fn game(env: &Env, n: u32) -> String {
    let ids = ["ddsg0001", "ddsg0002", "ddsg0003", "ddsg0004"];
    String::from_str(env, ids[n as usize])
}

fn create(s: &Setup, n: u32, stake: i128) -> Result<u64, Error> {
    match s.client.try_create_match(
        &s.p1,
        &s.p2,
        &stake,
        &None,
        &game(&s.env, n),
        &Platform::Lichess,
    ) {
        Ok(Ok(id)) => Ok(id),
        Err(Ok(e)) => Err(e),
        other => panic!("unexpected create_match result {other:?}"),
    }
}

/// Create, fund and report `winner`; the result is pending.
fn reported(s: &Setup, n: u32, winner: Winner) -> u64 {
    let id = create(s, n, STAKE).unwrap();
    s.client.deposit(&id, &s.p1);
    s.client.deposit(&id, &s.p2);
    s.client
        .submit_result(&id, &game(&s.env, n), &winner, &s.oracle);
    id
}

fn advance(s: &Setup, ledgers: u32) {
    s.env.ledger().with_mut(|l| {
        l.sequence_number += ledgers;
        l.timestamp += ledgers as u64 * 5;
    });
}

fn balance(s: &Setup, who: &Address) -> i128 {
    TokenClient::new(&s.env, &s.token).balance(who)
}

// ── #2514 ──────────────────────────────────────────────────────────────────

#[test]
fn the_loser_can_contest_a_winner_result_inside_the_window() {
    let s = setup();
    let id = reported(&s, 0, Winner::Player1);
    advance(&s, WINDOW);
    s.client
        .contest_result(&s.p2, &id, &String::from_str(&s.env, "wrong game"));
    assert_eq!(s.client.get_match(&id).state, MatchState::Contested);
    // A contested result can't be finalized until the dispute is resolved.
    assert_eq!(
        s.client.try_finalize_result(&id, &s.p1),
        Err(Ok(Error::InvalidState))
    );
}

#[test]
fn a_winner_result_cannot_be_contested_after_the_window() {
    let s = setup();
    let id = reported(&s, 0, Winner::Player1);
    advance(&s, WINDOW + 1);
    assert_eq!(
        s.client
            .try_contest_result(&s.p2, &id, &String::from_str(&s.env, "too late")),
        Err(Ok(Error::DisputeWindowExpired))
    );
    // The late contest didn't block the payout.
    assert_eq!(s.client.get_match(&id).state, MatchState::PendingResult);
    let before = balance(&s, &s.p1);
    s.client.finalize_result(&id, &s.p2);
    assert_eq!(s.client.get_match(&id).state, MatchState::Completed);
    assert!(balance(&s, &s.p1) > before, "player 1 was paid");
}

#[test]
fn a_contested_result_is_paid_out_as_the_arbiter_decides() {
    let s = setup();
    let id = reported(&s, 0, Winner::Player1);
    s.client
        .contest_result(&s.p2, &id, &String::from_str(&s.env, "player 2 won"));
    s.client.resolve_dispute(&s.admin, &id, &Winner::Player2);
    advance(&s, WINDOW + 1);
    let before = balance(&s, &s.p2);
    s.client.finalize_result(&id, &s.p1);
    assert_eq!(balance(&s, &s.p2) - before, 2 * STAKE);
}

#[test]
fn contesting_requires_a_pending_result() {
    let s = setup();
    let id = create(&s, 0, STAKE).unwrap();
    assert_eq!(
        s.client
            .try_contest_result(&s.p2, &id, &String::from_str(&s.env, "x")),
        Err(Ok(Error::InvalidState))
    );
}

// ── #2518 ──────────────────────────────────────────────────────────────────

#[test]
fn both_deposits_in_the_same_ledger_activate_the_match() {
    for p2_first in [false, true] {
        let s = setup();
        let id = create(&s, 0, STAKE).unwrap();
        let ledger = s.env.ledger().sequence();
        let (first, second) = if p2_first {
            (&s.p2, &s.p1)
        } else {
            (&s.p1, &s.p2)
        };
        s.client.deposit(&id, first);
        assert_eq!(s.client.get_match(&id).state, MatchState::Pending);
        s.client.deposit(&id, second);
        assert_eq!(s.env.ledger().sequence(), ledger, "no ledger passed");

        let m = s.client.get_match(&id);
        assert_eq!(m.state, MatchState::Active);
        assert!(m.player1_deposited && m.player2_deposited);
        assert_eq!(m.activated_ledger, Some(ledger));
        assert_eq!(m.first_depositor, Some(first.clone()));
    }
}

#[test]
fn a_repeated_deposit_in_the_same_ledger_is_rejected_and_takes_nothing() {
    let s = setup();
    let id = create(&s, 0, STAKE).unwrap();
    s.client.deposit(&id, &s.p1);
    let before = balance(&s, &s.p1);
    assert_eq!(
        s.client.try_deposit(&id, &s.p1),
        Err(Ok(Error::AlreadyFunded))
    );
    assert_eq!(balance(&s, &s.p1), before);
    assert_eq!(s.client.get_match(&id).state, MatchState::Pending);
    s.client.deposit(&id, &s.p2);
    assert_eq!(
        s.client.try_deposit(&id, &s.p2),
        Err(Ok(Error::AlreadyFunded))
    );
    assert_eq!(s.client.get_match(&id).state, MatchState::Active);
}

// ── #2519 ──────────────────────────────────────────────────────────────────

#[test]
fn a_token_floor_rejects_dust_stakes() {
    let s = setup();
    // By default only the global minimum (one unit) applies.
    assert_eq!(s.client.get_token_min_stake(&s.token), None);
    assert!(create(&s, 0, 1).is_ok());

    s.client.set_token_min_stake(&s.admin, &s.token, &STAKE);
    assert_eq!(s.client.get_token_min_stake(&s.token), Some(STAKE));
    assert_eq!(create(&s, 1, 1), Err(Error::StakeTooLow));
    assert_eq!(create(&s, 1, STAKE - 1), Err(Error::StakeTooLow));
    assert!(create(&s, 1, STAKE).is_ok());
}

#[test]
fn a_floor_of_zero_removes_it() {
    let s = setup();
    s.client.set_token_min_stake(&s.admin, &s.token, &STAKE);
    s.client.set_token_min_stake(&s.admin, &s.token, &0);
    assert_eq!(s.client.get_token_min_stake(&s.token), None);
    assert!(create(&s, 0, 1).is_ok());
}

#[test]
fn the_global_minimum_still_applies_above_a_lower_token_floor() {
    let s = setup();
    s.client.set_stake_limits(&s.admin, &1_000, &MAX_STAKE);
    s.client.set_token_min_stake(&s.admin, &s.token, &10);
    assert_eq!(create(&s, 0, 500), Err(Error::StakeTooLow));
    assert!(create(&s, 0, 1_000).is_ok());
}

#[test]
fn existing_matches_keep_their_stake_after_the_floor_rises() {
    let s = setup();
    let id = create(&s, 0, 100).unwrap();
    s.client.set_token_min_stake(&s.admin, &s.token, &STAKE);
    s.client.deposit(&id, &s.p1);
    s.client.deposit(&id, &s.p2);
    assert_eq!(s.client.get_match(&id).state, MatchState::Active);
}

#[test]
fn setting_a_floor_is_validated_and_restricted() {
    let s = setup();
    let stranger = Address::generate(&s.env);
    assert_eq!(
        s.client
            .try_set_token_min_stake(&stranger, &s.token, &STAKE),
        Err(Ok(Error::Unauthorized))
    );
    assert_eq!(
        s.client.try_set_token_min_stake(&s.admin, &s.token, &-1),
        Err(Ok(Error::InvalidStakeLimits))
    );
    assert_eq!(
        s.client
            .try_set_token_min_stake(&s.admin, &s.token, &(MAX_STAKE + 1)),
        Err(Ok(Error::InvalidStakeLimits))
    );
    let unlisted = Address::generate(&s.env);
    assert_eq!(
        s.client
            .try_set_token_min_stake(&s.admin, &unlisted, &STAKE),
        Err(Ok(Error::TokenNotAllowlisted))
    );
}

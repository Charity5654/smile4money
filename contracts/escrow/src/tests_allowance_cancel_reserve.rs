//! Regression tests for #2525 (deposit checks the token allowance first) and
//! #2531 (cancel_match checks the escrow can cover the refunds). Both guards
//! are already in `deposit` / `cancel_match`; these pin the behaviour down.

use super::*;
use soroban_sdk::{
    testutils::Address as _,
    token::{Client as TokenClient, StellarAssetClient},
    Env, String,
};

const STAKE: i128 = 10_000_000;

struct Setup {
    env: Env,
    client: EscrowContractClient<'static>,
    contract: Address,
    token: Address,
    p1: Address,
    p2: Address,
}

/// `approve` and `buffer` control the two guards under test.
fn setup(approve: Option<i128>, buffer: bool) -> Setup {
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
        if let Some(a) = approve {
            tok.approve(p, &contract, &a, &1_000);
        }
    }
    if buffer {
        sac.mint(&contract, &ESCROW_RESERVE_BUFFER_STROOPS);
    }
    let client = EscrowContractClient::new(&env, &contract);
    client.initialize(&oracle, &admin, &token, &safe, &None, &None);
    Setup {
        env,
        client,
        contract,
        token,
        p1,
        p2,
    }
}

fn create(s: &Setup) -> u64 {
    s.client.create_match(
        &s.p1,
        &s.p2,
        &STAKE,
        &None,
        &String::from_str(&s.env, "acrg0001"),
        &Platform::Lichess,
    )
}

fn balance(s: &Setup, who: &Address) -> i128 {
    TokenClient::new(&s.env, &s.token).balance(who)
}

// ---- #2525 -------------------------------------------------------------

#[test]
fn deposit_without_allowance_is_rejected_before_any_transfer() {
    let s = setup(None, true);
    let id = create(&s);
    let before = balance(&s, &s.p1);
    assert_eq!(
        s.client.try_deposit(&id, &s.p1),
        Err(Ok(Error::InsufficientAllowance))
    );
    assert_eq!(balance(&s, &s.p1), before);
    assert!(!s.client.get_match(&id).player1_deposited);
}

#[test]
fn deposit_with_allowance_below_stake_is_rejected() {
    let s = setup(Some(STAKE - 1), true);
    let id = create(&s);
    assert_eq!(
        s.client.try_deposit(&id, &s.p1),
        Err(Ok(Error::InsufficientAllowance))
    );
    assert_eq!(s.client.get_match(&id).state, MatchState::Pending);
}

#[test]
fn deposit_with_exact_allowance_succeeds() {
    let s = setup(Some(STAKE), true);
    let id = create(&s);
    let before = balance(&s, &s.p1);
    s.client.deposit(&id, &s.p1);
    assert_eq!(balance(&s, &s.p1), before - STAKE);
    assert!(s.client.get_match(&id).player1_deposited);
}

// ---- #2531 -------------------------------------------------------------

#[test]
fn cancel_without_reserve_fails_and_leaves_match_untouched() {
    let s = setup(Some(STAKE), false);
    let id = create(&s);
    s.client.deposit(&id, &s.p1);
    let escrow_before = balance(&s, &s.contract);
    assert_eq!(
        s.client.try_cancel_match(&id, &s.p1),
        Err(Ok(Error::InsufficientReserve))
    );
    let m = s.client.get_match(&id);
    assert_eq!(m.state, MatchState::Pending);
    assert!(m.player1_deposited);
    assert_eq!(balance(&s, &s.contract), escrow_before);
}

#[test]
fn cancel_with_reserve_refunds_the_depositor() {
    let s = setup(Some(STAKE), true);
    let id = create(&s);
    let before = balance(&s, &s.p1);
    s.client.deposit(&id, &s.p1);
    s.client.cancel_match(&id, &s.p1);
    assert_eq!(balance(&s, &s.p1), before);
    assert_eq!(s.client.get_match(&id).state, MatchState::Cancelled);
    assert_eq!(balance(&s, &s.contract), ESCROW_RESERVE_BUFFER_STROOPS);
}

#[test]
fn cancel_with_nothing_deposited_needs_no_reserve() {
    let s = setup(Some(STAKE), false);
    let id = create(&s);
    s.client.cancel_match(&id, &s.p1);
    assert_eq!(s.client.get_match(&id).state, MatchState::Cancelled);
    let _ = &s.p2;
}

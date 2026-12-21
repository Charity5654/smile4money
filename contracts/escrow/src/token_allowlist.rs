//! Token allowlist management (#2532).
//!
//! `create_match` already accepts any allowlisted SEP-41 token and escrows,
//! settles and pays out in it, but master had no way to put a token on the
//! allowlist: only the default token seeded by `initialize` could ever be
//! used. These are the `add_token` / `remove_token` / `is_token_allowlisted`
//! functions documented in the README.

use soroban_sdk::{contractimpl, symbol_short, vec, Address, Env, IntoVal, Symbol};

use crate::constants::MATCH_TTL_LEDGERS;
use crate::errors::Error;
use crate::types::{DataKey, Permission};
use crate::{EscrowContract, EscrowContractArgs, EscrowContractClient};

#[allow(missing_docs)]
#[contractimpl]
impl EscrowContract {
    /// Whether `token` is currently accepted by `create_match`. The default
    /// token is always allowlisted.
    pub fn is_token_allowlisted(env: Env, token: Address) -> bool {
        env.storage()
            .persistent()
            .has(&DataKey::TokenAllowlisted(token))
    }

    /// Allowlist a SEP-41 token so `create_match` may name it. Requires
    /// [`Permission::TokenManagement`]. Emits `("admin", "token_add")`.
    ///
    /// The token is probed (`decimals`, `name`, `symbol`, `balance`) and its
    /// metadata checked, so a typo or a non-token address is rejected here
    /// rather than at a player's deposit. Listing a token is not an
    /// endorsement; it only records that the admin accepts it as a stake
    /// currency.
    ///
    /// # Errors
    /// * `Unauthorized`: caller lacks `TokenManagement`.
    /// * `TokenAlreadyListed`: the token is already allowlisted.
    /// * `TokenNotSep41` / `InvalidTokenMetadata`: the address is not a usable token.
    pub fn add_token(env: Env, token: Address, caller: Address) -> Result<(), Error> {
        Self::require_permission(&env, &caller, Permission::TokenManagement)?;
        caller.require_auth();
        let key = DataKey::TokenAllowlisted(token.clone());
        if env.storage().persistent().has(&key) {
            return Err(Error::TokenAlreadyListed);
        }
        Self::validate_token(&env, &token)?;
        Self::audit(
            &env,
            symbol_short!("tok_add"),
            &caller,
            vec![&env, token.clone().into_val(&env)],
        );
        env.storage().persistent().set(&key, &true);
        env.storage()
            .persistent()
            .extend_ttl(&key, MATCH_TTL_LEDGERS, MATCH_TTL_LEDGERS);
        Self::bump_instance_ttl(&env);
        env.events().publish(
            (Symbol::new(&env, "admin"), symbol_short!("token_add")),
            (token, caller),
        );
        Ok(())
    }

    /// Remove a token from the allowlist so no **new** match can use it.
    /// Requires [`Permission::TokenManagement`]. Emits `("admin", "token_del")`.
    ///
    /// Existing matches keep their token and still settle and pay out in it,
    /// so delisting a broken currency never strands a funded match. The
    /// default token cannot be removed.
    ///
    /// # Errors
    /// * `Unauthorized`: caller lacks `TokenManagement`.
    /// * `CannotRemoveDefault`: the token is the contract's default token.
    /// * `TokenNotListed`: the token was not allowlisted.
    pub fn remove_token(env: Env, token: Address, caller: Address) -> Result<(), Error> {
        Self::require_permission(&env, &caller, Permission::TokenManagement)?;
        caller.require_auth();
        let default_token: Address = env
            .storage()
            .instance()
            .get(&DataKey::Token)
            .ok_or(Error::NotInitialized)?;
        if token == default_token {
            return Err(Error::CannotRemoveDefault);
        }
        let key = DataKey::TokenAllowlisted(token.clone());
        if !env.storage().persistent().has(&key) {
            return Err(Error::TokenNotListed);
        }
        Self::audit(
            &env,
            symbol_short!("tok_del"),
            &caller,
            vec![&env, token.clone().into_val(&env)],
        );
        env.storage().persistent().remove(&key);
        Self::bump_instance_ttl(&env);
        env.events().publish(
            (Symbol::new(&env, "admin"), symbol_short!("token_del")),
            (token, caller),
        );
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use crate::errors::Error;
    use crate::types::{MatchState, Platform};
    use crate::{EscrowContract, EscrowContractClient, ESCROW_RESERVE_BUFFER_STROOPS};
    use soroban_sdk::{
        testutils::Address as _,
        token::{Client as TokenClient, StellarAssetClient},
        Address, Env, String,
    };

    const STAKE: i128 = 10_000_000;

    struct Setup {
        env: Env,
        client: EscrowContractClient<'static>,
        contract: Address,
        admin: Address,
        default_token: Address,
        eurc: Address,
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
        let default_token = env
            .register_stellar_asset_contract_v2(admin.clone())
            .address();
        // A second SEP-41 token standing in for e.g. EURC or BRLT.
        let eurc = env
            .register_stellar_asset_contract_v2(admin.clone())
            .address();
        for t in [&default_token, &eurc] {
            let sac = StellarAssetClient::new(&env, t);
            let tok = TokenClient::new(&env, t);
            for p in [&p1, &p2] {
                sac.mint(p, &1_000_000_000);
                tok.approve(p, &contract, &1_000_000_000, &1_000);
            }
            sac.mint(&contract, &ESCROW_RESERVE_BUFFER_STROOPS);
        }
        let client = EscrowContractClient::new(&env, &contract);
        client.initialize(&oracle, &admin, &default_token, &safe, &None, &None);
        Setup {
            env,
            client,
            contract,
            admin,
            default_token,
            eurc,
            p1,
            p2,
        }
    }

    fn create_in(s: &Setup, token: &Address, game: &str) -> Result<u64, Error> {
        match s.client.try_create_match(
            &s.p1,
            &s.p2,
            &STAKE,
            &Some(token.clone()),
            &String::from_str(&s.env, game),
            &Platform::Lichess,
        ) {
            Ok(Ok(id)) => Ok(id),
            Err(Ok(e)) => Err(e),
            other => panic!("unexpected create_match result {other:?}"),
        }
    }

    #[test]
    fn default_token_is_listed_and_custom_token_is_not() {
        let s = setup();
        assert!(s.client.is_token_allowlisted(&s.default_token));
        assert!(!s.client.is_token_allowlisted(&s.eurc));
        assert_eq!(
            create_in(&s, &s.eurc, "tal00001"),
            Err(Error::TokenNotAllowlisted)
        );
    }

    #[test]
    fn listed_custom_token_escrows_and_refunds_in_that_token() {
        let s = setup();
        s.client.add_token(&s.eurc, &s.admin);
        assert!(s.client.is_token_allowlisted(&s.eurc));

        let id = create_in(&s, &s.eurc, "tal00002").unwrap();
        assert_eq!(s.client.get_match(&id).token, s.eurc);
        let eurc = TokenClient::new(&s.env, &s.eurc);
        let default = TokenClient::new(&s.env, &s.default_token);
        let (eurc_before, default_before) = (eurc.balance(&s.p1), default.balance(&s.p1));

        s.client.deposit(&id, &s.p1);
        assert_eq!(eurc.balance(&s.p1), eurc_before - STAKE);
        assert_eq!(default.balance(&s.p1), default_before);
        assert_eq!(
            eurc.balance(&s.contract),
            ESCROW_RESERVE_BUFFER_STROOPS + STAKE
        );

        s.client.cancel_match(&id, &s.p1);
        assert_eq!(eurc.balance(&s.p1), eurc_before);
        assert_eq!(s.client.get_match(&id).state, MatchState::Cancelled);
    }

    #[test]
    fn adding_twice_is_rejected() {
        let s = setup();
        s.client.add_token(&s.eurc, &s.admin);
        assert_eq!(
            s.client.try_add_token(&s.eurc, &s.admin),
            Err(Ok(Error::TokenAlreadyListed))
        );
        assert_eq!(
            s.client.try_add_token(&s.default_token, &s.admin),
            Err(Ok(Error::TokenAlreadyListed))
        );
    }

    #[test]
    fn non_admin_cannot_change_the_allowlist() {
        let s = setup();
        let stranger = Address::generate(&s.env);
        assert_eq!(
            s.client.try_add_token(&s.eurc, &stranger),
            Err(Ok(Error::Unauthorized))
        );
        s.client.add_token(&s.eurc, &s.admin);
        assert_eq!(
            s.client.try_remove_token(&s.eurc, &stranger),
            Err(Ok(Error::Unauthorized))
        );
    }

    #[test]
    fn non_token_address_is_rejected() {
        let s = setup();
        let not_a_token = s.env.register(EscrowContract, ());
        assert!(s.client.try_add_token(&not_a_token, &s.admin).is_err());
        assert!(!s.client.is_token_allowlisted(&not_a_token));
    }

    #[test]
    fn removal_blocks_new_matches_but_not_existing_ones() {
        let s = setup();
        s.client.add_token(&s.eurc, &s.admin);
        let id = create_in(&s, &s.eurc, "tal00003").unwrap();
        s.client.deposit(&id, &s.p1);

        s.client.remove_token(&s.eurc, &s.admin);
        assert!(!s.client.is_token_allowlisted(&s.eurc));
        assert_eq!(
            create_in(&s, &s.eurc, "tal00004"),
            Err(Error::TokenNotAllowlisted)
        );
        // The funded match still completes in its token.
        s.client.deposit(&id, &s.p2);
        assert_eq!(s.client.get_match(&id).state, MatchState::Active);
    }

    #[test]
    fn default_token_cannot_be_removed_and_unknown_token_is_not_listed() {
        let s = setup();
        assert_eq!(
            s.client.try_remove_token(&s.default_token, &s.admin),
            Err(Ok(Error::CannotRemoveDefault))
        );
        assert_eq!(
            s.client.try_remove_token(&s.eurc, &s.admin),
            Err(Ok(Error::TokenNotListed))
        );
    }
}

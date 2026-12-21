//! Per-token minimum stake (#2519).
//!
//! The global [`StakeLimits`](crate::StakeLimits) are in raw token units, so a
//! single floor can't mean "1 XLM" (7 decimals) and "0.01 USDC" at the same
//! time, and the default floor is `MIN_STAKE` (one unit), which lets dust-level
//! matches through. An admin with [`Permission::TokenManagement`] can set a
//! floor per allowlisted token; `create_match` then rejects a stake below
//! either the global minimum or that token's floor with `StakeTooLow`.
//!
//! The floor is stored under a `(Symbol, Address)` tuple key rather than a new
//! `DataKey` variant, so it adds nothing to the shared storage-key enum.

use crate::errors::Error;
use crate::types::{DataKey, Permission};
use crate::{EscrowContract, EscrowContractArgs, EscrowContractClient, MAX_STAKE};
use soroban_sdk::{contractimpl, symbol_short, vec, Address, Env, IntoVal, Symbol};

fn floor_key(token: &Address) -> (Symbol, Address) {
    (symbol_short!("tok_min"), token.clone())
}

impl EscrowContract {
    /// The floor configured for `token`, or `0` when none is set.
    pub(crate) fn token_stake_floor(env: &Env, token: &Address) -> i128 {
        env.storage()
            .persistent()
            .get(&floor_key(token))
            .unwrap_or(0)
    }
}

#[allow(missing_docs)]
#[contractimpl]
impl EscrowContract {
    /// The minimum stake, in `token`'s smallest unit, that new matches using
    /// `token` must meet, or `None` when only the global limits apply.
    pub fn get_token_min_stake(env: Env, token: Address) -> Option<i128> {
        env.storage().persistent().get(&floor_key(&token))
    }

    /// Set the minimum stake for new matches using `token` (#2519), for
    /// example `10_000_000` (1 XLM) for the native asset or `100_000`
    /// (0.01 USDC) for USDC. `min = 0` removes the floor. Requires
    /// [`Permission::TokenManagement`]; existing matches are unaffected.
    ///
    /// # Errors
    ///
    /// * [`Error::Unauthorized`] — `caller` lacks `TokenManagement`.
    /// * [`Error::TokenNotAllowlisted`] — `token` is not on the allowlist.
    /// * [`Error::InvalidStakeLimits`] — `min` is negative or above `MAX_STAKE`.
    pub fn set_token_min_stake(
        env: Env,
        caller: Address,
        token: Address,
        min: i128,
    ) -> Result<(), Error> {
        Self::require_permission(&env, &caller, Permission::TokenManagement)?;
        caller.require_auth();
        Self::audit(
            &env,
            symbol_short!("tok_min"),
            &caller,
            vec![&env, token.clone().into_val(&env), min.into_val(&env)],
        );
        if !(0..=MAX_STAKE).contains(&min) {
            return Err(Error::InvalidStakeLimits);
        }
        if !env
            .storage()
            .persistent()
            .has(&DataKey::TokenAllowlisted(token.clone()))
        {
            return Err(Error::TokenNotAllowlisted);
        }
        if min == 0 {
            env.storage().persistent().remove(&floor_key(&token));
        } else {
            env.storage().persistent().set(&floor_key(&token), &min);
        }
        Self::bump_instance_ttl(&env);
        env.events().publish(
            (Symbol::new(&env, "admin"), symbol_short!("tok_min")),
            (caller, token, min),
        );
        Ok(())
    }
}

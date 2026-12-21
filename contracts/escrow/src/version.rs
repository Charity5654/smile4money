//! Deployed contract version (#2522).
//!
//! `version()` returns the crate version this WASM was built from (the
//! workspace `version` in the root `Cargo.toml`), so anyone can ask a live
//! contract which release it is. The deployment manifest records the same
//! version next to the WASM hash; see `docs/deployment-versioning.md`.

use soroban_sdk::{contractimpl, Env, String};

use crate::{EscrowContract, EscrowContractArgs, EscrowContractClient};

/// Semantic version of this contract build.
pub const CONTRACT_VERSION: &str = env!("CARGO_PKG_VERSION");

#[allow(missing_docs)]
#[contractimpl]
impl EscrowContract {
    /// The semantic version this contract was built from, e.g. `"0.1.0"`.
    pub fn version(env: Env) -> String {
        String::from_str(&env, CONTRACT_VERSION)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reports_the_crate_version() {
        let env = Env::default();
        let id = env.register(EscrowContract, ());
        let client = EscrowContractClient::new(&env, &id);
        assert_eq!(client.version(), String::from_str(&env, CONTRACT_VERSION));
        assert_eq!(CONTRACT_VERSION.split('.').count(), 3);
    }
}

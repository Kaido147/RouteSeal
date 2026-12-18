#![no_std]

use soroban_sdk::{contract, contractimpl, Env};

#[contract]
pub struct RouteSealContract;

#[contractimpl]
impl RouteSealContract {
    pub fn schema_version(_env: Env) -> u32 {
        1
    }
}

#[cfg(test)]
mod test {
    use super::*;
    use soroban_sdk::Env;

    #[test]
    fn schema_version_returns_one() {
        let env = Env::default();
        let contract_id = env.register(RouteSealContract, ());
        let client = RouteSealContractClient::new(&env, &contract_id);

        assert_eq!(client.schema_version(), 1);
    }
}

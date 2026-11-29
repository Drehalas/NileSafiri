#![cfg(test)]

use super::*;
use soroban_sdk::{testutils::Address as _, Address, Env};

#[test]
fn smoke_initialize() {
    let env = Env::default();
    env.mock_all_auths();
    let contract_id = env.register(NileSafiriEscrowContract, ());
    let client = NileSafiriEscrowContractClient::new(&env, &contract_id);

    let admin = Address::generate(&env);
    let arbiter = Address::generate(&env);
    client.initialize(&admin, &arbiter);

    assert_eq!(client.get_admin(), admin);
    assert_eq!(client.get_arbiter(), arbiter);
}

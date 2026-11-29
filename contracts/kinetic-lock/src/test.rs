#![cfg(test)]

use super::*;
use soroban_sdk::{testutils::Address as _, Env};

#[test]
fn test_lock() {
    let env = Env::default();
    
    // Register the contract
    let contract_id = env.register_contract(None, KineticLiquidityLock);
    let client = KineticLiquidityLockClient::new(&env, &contract_id);

    // Create users and token
    let admin = Address::generate(&env);
    let user = Address::generate(&env);
    
    // For testing, register a stellar asset contract
    let token = env.register_stellar_asset_contract(admin.clone());
    let token_admin_client = soroban_sdk::token::StellarAssetClient::new(&env, &token);
    let token_client = soroban_sdk::token::Client::new(&env, &token);

    // Mock auth for all addresses including admin
    env.mock_all_auths();

    // Mint tokens to user
    token_admin_client.mint(&user, &1000);
    assert_eq!(token_client.balance(&user), 1000);

    // Create parameters
    let amount = 500;
    let dest_evm_address = BytesN::from_array(&env, &[0u8; 20]);
    let dest_chain_id = 8453; // Base
    let intent_id = BytesN::from_array(&env, &[1u8; 32]);

    // Call lock
    let returned_intent_id = client.lock(
        &user,
        &token,
        &amount,
        &dest_evm_address,
        &dest_chain_id,
        &intent_id,
    );

    // Verify intent ID
    assert_eq!(returned_intent_id, intent_id);

    // Verify token transfer
    assert_eq!(token_client.balance(&user), 500);
    assert_eq!(token_client.balance(&contract_id), 500);

    // Verify storage
    let status = client.get_lock_status(&intent_id);
    assert_eq!(status.depositor, user);
    assert_eq!(status.amount, amount);
    assert_eq!(status.dest_chain_id, dest_chain_id);
}

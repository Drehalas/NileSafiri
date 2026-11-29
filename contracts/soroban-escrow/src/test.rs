#![cfg(test)]

use super::*;
use soroban_sdk::{testutils::Address as _, Address, Env};
use soroban_sdk::token::Client as TokenClient;
use soroban_sdk::token::StellarAssetClient;

fn setup_env() -> (Env, Address, Address, Address, Address, TokenClient<'static>) {
    let env = Env::default();
    env.mock_all_auths();

    let depositor = Address::generate(&env);
    let receiver = Address::generate(&env);
    let admin = Address::generate(&env);
    let token = env.register_stellar_asset_contract(admin.clone());
    let token_admin = StellarAssetClient::new(&env, &token);
    let token_client = TokenClient::new(&env, &token);

    // Mint tokens to depositor
    token_admin.mint(&depositor, &10000);

    (env, depositor, receiver, token, admin, token_client)
}

#[test]
fn test_escrow_deposit_and_release() {
    let (env, depositor, receiver, token, _, token_client) = setup_env();

    let contract_id = env.register_contract(None, EscrowContract);
    let client = EscrowContractClient::new(&env, &contract_id);

    // Deposit 100 tokens with 1 hour deadline
    let escrow_id = client.deposit(&depositor, &receiver, &token, &100, &3600);
    assert_eq!(escrow_id, 1);

    // Check balances after deposit
    assert_eq!(token_client.balance(&depositor), 9900);
    assert_eq!(token_client.balance(&contract_id), 100);

    // Check escrow state
    let state = client.get_escrow(&escrow_id);
    assert_eq!(state.amount, 100);
    assert_eq!(state.status, EscrowStatus::Active);
    assert!(state.deadline > state.created_at);

    // Release tokens to receiver
    client.release(&escrow_id);

    // Check balances after release
    assert_eq!(token_client.balance(&contract_id), 0);
    assert_eq!(token_client.balance(&receiver), 100);

    // Check escrow state after release
    let final_state = client.get_escrow(&escrow_id);
    assert_eq!(final_state.status, EscrowStatus::Released);
}

#[test]
fn test_escrow_receiver_refund() {
    let (env, depositor, receiver, token, _, token_client) = setup_env();

    let contract_id = env.register_contract(None, EscrowContract);
    let client = EscrowContractClient::new(&env, &contract_id);

    let escrow_id = client.deposit(&depositor, &receiver, &token, &200, &3600);
    assert_eq!(token_client.balance(&depositor), 9800);
    assert_eq!(token_client.balance(&contract_id), 200);

    // Receiver-initiated refund (can happen at any time)
    client.refund(&receiver, &escrow_id);

    assert_eq!(token_client.balance(&contract_id), 0);
    assert_eq!(token_client.balance(&depositor), 10000);

    let state = client.get_escrow(&escrow_id);
    assert_eq!(state.status, EscrowStatus::Refunded);
}

#[test]
fn test_escrow_dispute() {
    let (env, depositor, receiver, token, _, token_client) = setup_env();

    let contract_id = env.register_contract(None, EscrowContract);
    let client = EscrowContractClient::new(&env, &contract_id);

    let escrow_id = client.deposit(&depositor, &receiver, &token, &500, &3600);

    // Depositor raises dispute
    client.dispute(&depositor, &escrow_id);

    let state = client.get_escrow(&escrow_id);
    assert_eq!(state.status, EscrowStatus::Disputed);

    // Funds should still be in the contract
    assert_eq!(token_client.balance(&contract_id), 500);
}

#[test]
fn test_is_expired() {
    let (env, depositor, receiver, token, _, _) = setup_env();

    let contract_id = env.register_contract(None, EscrowContract);
    let client = EscrowContractClient::new(&env, &contract_id);

    // Deposit with 10 second deadline
    let escrow_id = client.deposit(&depositor, &receiver, &token, &100, &10);

    // Should not be expired right away
    assert_eq!(client.is_expired(&escrow_id), false);
}

#[test]
fn test_multiple_escrows() {
    let (env, depositor, receiver, token, _, token_client) = setup_env();

    let contract_id = env.register_contract(None, EscrowContract);
    let client = EscrowContractClient::new(&env, &contract_id);

    let id1 = client.deposit(&depositor, &receiver, &token, &100, &3600);
    let id2 = client.deposit(&depositor, &receiver, &token, &200, &7200);
    let id3 = client.deposit(&depositor, &receiver, &token, &300, &1800);

    assert_eq!(id1, 1);
    assert_eq!(id2, 2);
    assert_eq!(id3, 3);

    assert_eq!(token_client.balance(&depositor), 9400); // 10000 - 100 - 200 - 300
    assert_eq!(token_client.balance(&contract_id), 600);

    // Release first, refund second, dispute third
    client.release(&id1);
    client.refund(&receiver, &id2);
    client.dispute(&depositor, &id3);

    assert_eq!(client.get_escrow(&id1).status, EscrowStatus::Released);
    assert_eq!(client.get_escrow(&id2).status, EscrowStatus::Refunded);
    assert_eq!(client.get_escrow(&id3).status, EscrowStatus::Disputed);

    // Balance: contract should have 300 (disputed) left
    assert_eq!(token_client.balance(&contract_id), 300);
    assert_eq!(token_client.balance(&receiver), 100);    // from release
    assert_eq!(token_client.balance(&depositor), 9600);  // original - 100(released) - 300(disputed)
}

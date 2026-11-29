use super::*;
use soroban_sdk::{
    testutils::{Address as _, Ledger},
    token::{Client as TokenClient, StellarAssetClient},
    Address, BytesN, Env,
};

struct TestFixture<'a> {
    env: Env,
    admin: Address,
    arbiter: Address,
    attestor: Address,
    buyer: Address,
    seller: Address,
    token: Address,
    token_client: TokenClient<'a>,
    client: NileSafiriEscrowContractClient<'a>,
    contract_id: Address,
}

fn setup_fixture() -> TestFixture<'static> {
    let env = Env::default();
    env.mock_all_auths();
    env.ledger().with_mut(|li| {
        li.timestamp = 1_700_000_000;
    });

    let admin = Address::generate(&env);
    let arbiter = Address::generate(&env);
    let attestor = Address::generate(&env);
    let buyer = Address::generate(&env);
    let seller = Address::generate(&env);

    let token_issuer = Address::generate(&env);
    let sac = env.register_stellar_asset_contract_v2(token_issuer);
    let token = sac.address();
    let token_admin = StellarAssetClient::new(&env, &token);
    let token_client = TokenClient::new(&env, &token);

    // Mint 10,000.0000000 USDC (7 decimals on Stellar) to buyer
    token_admin.mint(&buyer, &100_000_000_000);

    let contract_id = env.register(NileSafiriEscrowContract, ());
    let client = NileSafiriEscrowContractClient::new(&env, &contract_id);

    client.initialize(&admin, &arbiter);
    client.register_attestor(&attestor);

    TestFixture {
        env,
        admin,
        arbiter,
        attestor,
        buyer,
        seller,
        token,
        token_client,
        client,
        contract_id,
    }
}

fn sample_hash(env: &Env, byte: u8) -> BytesN<32> {
    BytesN::from_array(env, &[byte; 32])
}

#[test]
fn test_governance_initialization_and_attestor_registry() {
    let f = setup_fixture();

    assert_eq!(f.client.get_admin(), f.admin);
    assert_eq!(f.client.get_arbiter(), f.arbiter);
    assert!(f.client.is_attestor(&f.attestor));

    // Re-initialization must fail
    let reinit = f.client.try_initialize(&f.admin, &f.arbiter);
    assert_eq!(reinit, Err(Ok(EscrowError::AlreadyInitialized)));

    // Rotate arbiter and revoke/re-add attestor
    let new_arbiter = Address::generate(&f.env);
    f.client.set_arbiter(&new_arbiter);
    assert_eq!(f.client.get_arbiter(), new_arbiter);

    f.client.revoke_attestor(&f.attestor);
    assert!(!f.client.is_attestor(&f.attestor));
}

#[test]
fn test_scenario_a_full_release_germany_to_kenya() {
    let f = setup_fixture();
    let amount: i128 = 8_000_000_000; // 800 EURC
    let deadline = 1_700_086_400;

    let escrow_id = f.client.create_escrow(
        &f.buyer,
        &f.seller,
        &f.token,
        &amount,
        &deadline,
        &sample_hash(&f.env, 0xA1),
    );
    assert_eq!(escrow_id, 1);
    assert_eq!(f.client.get_escrow_count(), 1);
    assert_eq!(f.token_client.balance(&f.contract_id), amount);

    let verdict_hash = sample_hash(&f.env, 0xB2);
    f.client.release(&escrow_id, &f.attestor, &verdict_hash);

    assert_eq!(f.token_client.balance(&f.contract_id), 0);
    assert_eq!(f.token_client.balance(&f.seller), amount);

    let state = f.client.get_escrow(&escrow_id);
    assert_eq!(state.status, EscrowStatus::Released);
    assert_eq!(state.released_amount, amount);
    assert_eq!(state.refunded_amount, 0);
    assert_eq!(state.verdict_hash, Some(verdict_hash));
}

#[test]
fn test_scenario_b_partial_release_turkiye_to_uganda_0142() {
    let f = setup_fixture();
    // Escrow #0142: 1,200 USDC total; 300/400 units delivered -> 900 USDC seller, 300 USDC buyer
    let total: i128 = 12_000_000_000;
    let seller_payout: i128 = 9_000_000_000;
    let expected_buyer_refund: i128 = 3_000_000_000;
    let initial_buyer_balance = f.token_client.balance(&f.buyer);

    let escrow_id = f.client.create_escrow(
        &f.buyer,
        &f.seller,
        &f.token,
        &total,
        &1_700_500_000,
        &sample_hash(&f.env, 0x14),
    );

    let verdict_hash = sample_hash(&f.env, 0x42);
    f.client
        .partial_release(&escrow_id, &f.attestor, &seller_payout, &verdict_hash);

    assert_eq!(f.token_client.balance(&f.contract_id), 0);
    assert_eq!(f.token_client.balance(&f.seller), seller_payout);
    assert_eq!(
        f.token_client.balance(&f.buyer),
        initial_buyer_balance - total + expected_buyer_refund
    );

    let state = f.client.get_escrow(&escrow_id);
    assert_eq!(state.status, EscrowStatus::PartiallyReleased);
    assert_eq!(state.released_amount, seller_payout);
    assert_eq!(state.refunded_amount, expected_buyer_refund);
}

#[test]
fn test_scenario_c_expiry_refund_and_early_refund_rejection() {
    let f = setup_fixture();
    let amount: i128 = 5_000_000_000; // 500 USDC
    let deadline = 1_700_003_600;
    let initial_buyer_balance = f.token_client.balance(&f.buyer);

    let escrow_id = f.client.create_escrow(
        &f.buyer,
        &f.seller,
        &f.token,
        &amount,
        &deadline,
        &sample_hash(&f.env, 0xC3),
    );

    assert!(!f.client.is_expired(&escrow_id));

    // Attempt refund 1 second before deadline -> must fail with DeadlineNotReached
    f.env.ledger().with_mut(|li| {
        li.timestamp = deadline - 1;
    });
    assert_eq!(
        f.client.try_refund_expired(&escrow_id),
        Err(Ok(EscrowError::DeadlineNotReached))
    );

    // Advance ledger to exact deadline -> must succeed
    f.env.ledger().with_mut(|li| {
        li.timestamp = deadline;
    });
    assert!(f.client.is_expired(&escrow_id));
    f.client.refund_expired(&escrow_id);

    assert_eq!(f.token_client.balance(&f.contract_id), 0);
    assert_eq!(f.token_client.balance(&f.buyer), initial_buyer_balance);
    assert_eq!(f.client.get_escrow(&escrow_id).status, EscrowStatus::Refunded);
}

#[test]
fn test_scenario_d_dispute_and_human_arbiter_resolution() {
    let f = setup_fixture();
    let amount: i128 = 15_000_000_000; // 1,500 USDC
    let deadline = 1_700_010_000;

    let escrow_id = f.client.create_escrow(
        &f.buyer,
        &f.seller,
        &f.token,
        &amount,
        &deadline,
        &sample_hash(&f.env, 0xD4),
    );

    // Random third party cannot open dispute
    let outsider = Address::generate(&f.env);
    assert_eq!(
        f.client
            .try_open_dispute(&escrow_id, &outsider, &sample_hash(&f.env, 0x99)),
        Err(Ok(EscrowError::UnauthorizedParty))
    );

    // Buyer opens dispute
    let reason = sample_hash(&f.env, 0x55);
    f.client.open_dispute(&escrow_id, &f.buyer, &reason);
    assert_eq!(f.client.get_escrow(&escrow_id).status, EscrowStatus::Disputed);

    // While disputed, AI attestor release and expiry auto-refund are blocked
    f.env.ledger().with_mut(|li| {
        li.timestamp = deadline + 500;
    });
    assert_eq!(
        f.client
            .try_release(&escrow_id, &f.attestor, &sample_hash(&f.env, 0x11)),
        Err(Ok(EscrowError::EscrowNotActive))
    );
    assert_eq!(
        f.client.try_refund_expired(&escrow_id),
        Err(Ok(EscrowError::EscrowNotActive))
    );

    // Human arbiter resolves dispute 60/40 (900 USDC seller, 600 USDC buyer)
    let seller_award: i128 = 9_000_000_000;
    let resolution = sample_hash(&f.env, 0x77);
    f.client
        .resolve_dispute(&escrow_id, &seller_award, &resolution);

    let resolved = f.client.get_escrow(&escrow_id);
    assert_eq!(resolved.status, EscrowStatus::Resolved);
    assert_eq!(resolved.released_amount, seller_award);
    assert_eq!(resolved.refunded_amount, 6_000_000_000);
    assert_eq!(f.token_client.balance(&f.seller), seller_award);
    assert_eq!(f.token_client.balance(&f.contract_id), 0);
}

#[test]
fn test_authorization_double_release_and_validation_guards() {
    let f = setup_fixture();
    let amount: i128 = 10_000_000_000;
    let deadline = 1_700_050_000;

    // Validation guards on create_escrow
    assert_eq!(
        f.client.try_create_escrow(
            &f.buyer,
            &f.buyer,
            &f.token,
            &amount,
            &deadline,
            &sample_hash(&f.env, 1)
        ),
        Err(Ok(EscrowError::SameParty))
    );
    assert_eq!(
        f.client.try_create_escrow(
            &f.buyer,
            &f.seller,
            &f.token,
            &0,
            &deadline,
            &sample_hash(&f.env, 1)
        ),
        Err(Ok(EscrowError::InvalidAmount))
    );
    assert_eq!(
        f.client.try_create_escrow(
            &f.buyer,
            &f.seller,
            &f.token,
            &amount,
            &1_700_000_000,
            &sample_hash(&f.env, 1)
        ),
        Err(Ok(EscrowError::InvalidDeadline))
    );

    let escrow_id = f.client.create_escrow(
        &f.buyer,
        &f.seller,
        &f.token,
        &amount,
        &deadline,
        &sample_hash(&f.env, 2),
    );

    // Unregistered attestor cannot release or partial_release
    let rogue_attestor = Address::generate(&f.env);
    assert_eq!(
        f.client
            .try_release(&escrow_id, &rogue_attestor, &sample_hash(&f.env, 3)),
        Err(Ok(EscrowError::UnauthorizedAttestor))
    );

    // Partial release boundary checks (0 or full amount must use release/refund)
    assert_eq!(
        f.client
            .try_partial_release(&escrow_id, &f.attestor, &0, &sample_hash(&f.env, 4)),
        Err(Ok(EscrowError::InvalidAmount))
    );
    assert_eq!(
        f.client
            .try_partial_release(&escrow_id, &f.attestor, &amount, &sample_hash(&f.env, 4)),
        Err(Ok(EscrowError::InvalidAmount))
    );

    // Settle via release, then verify double-release and post-settlement refund fail
    f.client
        .release(&escrow_id, &f.attestor, &sample_hash(&f.env, 5));

    assert_eq!(
        f.client
            .try_release(&escrow_id, &f.attestor, &sample_hash(&f.env, 6)),
        Err(Ok(EscrowError::EscrowNotActive))
    );
    assert_eq!(
        f.client.try_partial_release(
            &escrow_id,
            &f.attestor,
            &5_000_000_000,
            &sample_hash(&f.env, 6)
        ),
        Err(Ok(EscrowError::EscrowNotActive))
    );
    assert_eq!(
        f.client
            .try_refund_by_verdict(&escrow_id, &f.attestor, &sample_hash(&f.env, 6)),
        Err(Ok(EscrowError::EscrowNotActive))
    );
}

#[test]
fn test_attestor_verdict_refund_before_expiry() {
    let f = setup_fixture();
    let amount: i128 = 4_000_000_000;
    let initial_buyer_balance = f.token_client.balance(&f.buyer);

    let escrow_id = f.client.create_escrow(
        &f.buyer,
        &f.seller,
        &f.token,
        &amount,
        &1_700_090_000,
        &sample_hash(&f.env, 0xEE),
    );

    f.client
        .refund_by_verdict(&escrow_id, &f.attestor, &sample_hash(&f.env, 0xEF));

    assert_eq!(f.token_client.balance(&f.buyer), initial_buyer_balance);
    assert_eq!(f.client.get_escrow(&escrow_id).status, EscrowStatus::Refunded);
}

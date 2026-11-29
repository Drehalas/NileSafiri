#![no_std]
use soroban_sdk::{
    contract, contractimpl, contracttype, symbol_short, Address, Env, Symbol, token,
};

#[contracttype]
pub enum DataKey {
    Escrow(u64),  // Map escrow ID to EscrowState
    Counter,      // To generate new escrow IDs
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub enum EscrowStatus {
    Active,
    Released,
    Refunded,
    Disputed,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct EscrowState {
    pub depositor: Address,
    pub receiver: Address,
    pub token: Address,
    pub amount: i128,
    pub status: EscrowStatus,
    pub deadline: u64,        // Ledger timestamp after which auto-refund is allowed
    pub created_at: u64,      // Ledger timestamp of deposit
}

#[contract]
pub struct EscrowContract;

#[contractimpl]
impl EscrowContract {
    /// Initialize an escrow deposit with a deadline (time-lock).
    /// `deadline_seconds` is the number of seconds from now before the escrow expires.
    /// The depositor must have already authorized the transfer.
    pub fn deposit(
        env: Env,
        depositor: Address,
        receiver: Address,
        token: Address,
        amount: i128,
        deadline_seconds: u64,
    ) -> u64 {
        depositor.require_auth();

        if amount <= 0 {
            panic!("Amount must be positive");
        }
        if deadline_seconds == 0 {
            panic!("Deadline must be greater than 0");
        }

        let token_client = token::Client::new(&env, &token);
        token_client.transfer(&depositor, &env.current_contract_address(), &amount);

        // Get and increment counter
        let mut counter: u64 = env.storage().instance().get(&DataKey::Counter).unwrap_or(0);
        counter += 1;
        env.storage().instance().set(&DataKey::Counter, &counter);

        let now = env.ledger().timestamp();

        let state = EscrowState {
            depositor,
            receiver,
            token,
            amount,
            status: EscrowStatus::Active,
            deadline: now + deadline_seconds,
            created_at: now,
        };

        env.storage().persistent().set(&DataKey::Escrow(counter), &state);

        counter
    }

    /// Release the funds to the receiver. Can only be called by the depositor.
    pub fn release(env: Env, escrow_id: u64) {
        let mut state: EscrowState = env
            .storage()
            .persistent()
            .get(&DataKey::Escrow(escrow_id))
            .expect("Escrow not found");

        state.depositor.require_auth();

        match state.status {
            EscrowStatus::Active => {},
            _ => panic!("Escrow is not active"),
        }

        let token_client = token::Client::new(&env, &state.token);
        token_client.transfer(&env.current_contract_address(), &state.receiver, &state.amount);

        state.status = EscrowStatus::Released;
        env.storage().persistent().set(&DataKey::Escrow(escrow_id), &state);
    }

    /// Refund the funds back to the depositor.
    /// - The receiver can refund at any time (e.g. unable to deliver).
    /// - The depositor can only refund after the deadline has passed (time-lock).
    pub fn refund(env: Env, caller: Address, escrow_id: u64) {
        caller.require_auth();

        let mut state: EscrowState = env
            .storage()
            .persistent()
            .get(&DataKey::Escrow(escrow_id))
            .expect("Escrow not found");

        match state.status {
            EscrowStatus::Active => {},
            _ => panic!("Escrow is not active"),
        }

        let now = env.ledger().timestamp();

        // Authorization logic:
        // - Receiver can refund at any time
        // - Depositor can only refund after the deadline
        if caller == state.receiver {
            // Receiver-initiated refund: OK
        } else if caller == state.depositor {
            if now < state.deadline {
                panic!("Depositor cannot refund before deadline");
            }
        } else {
            panic!("Unauthorized: caller is neither depositor nor receiver");
        }

        let token_client = token::Client::new(&env, &state.token);
        token_client.transfer(&env.current_contract_address(), &state.depositor, &state.amount);

        state.status = EscrowStatus::Refunded;
        env.storage().persistent().set(&DataKey::Escrow(escrow_id), &state);
    }

    /// Raise a dispute on an active escrow. Either party can dispute.
    /// Disputed escrows require external arbitration to resolve.
    pub fn dispute(env: Env, caller: Address, escrow_id: u64) {
        caller.require_auth();

        let mut state: EscrowState = env
            .storage()
            .persistent()
            .get(&DataKey::Escrow(escrow_id))
            .expect("Escrow not found");

        match state.status {
            EscrowStatus::Active => {},
            _ => panic!("Can only dispute an active escrow"),
        }

        if caller != state.depositor && caller != state.receiver {
            panic!("Unauthorized: caller is neither depositor nor receiver");
        }

        state.status = EscrowStatus::Disputed;
        env.storage().persistent().set(&DataKey::Escrow(escrow_id), &state);
    }

    /// Check if the escrow deadline has passed
    pub fn is_expired(env: Env, escrow_id: u64) -> bool {
        let state: EscrowState = env
            .storage()
            .persistent()
            .get(&DataKey::Escrow(escrow_id))
            .expect("Escrow not found");

        let now = env.ledger().timestamp();
        now >= state.deadline
    }

    /// Get details of an escrow
    pub fn get_escrow(env: Env, escrow_id: u64) -> EscrowState {
        env.storage()
            .persistent()
            .get(&DataKey::Escrow(escrow_id))
            .expect("Escrow not found")
    }
}

mod test;


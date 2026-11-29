#![no_std]
use soroban_sdk::{
    contract, contractimpl, contracttype, symbol_short, Address, BytesN, Env, token,
};

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct IntentLockEvent {
    pub intent_id: BytesN<32>,
    pub amount: i128,
    pub dest_evm_address: BytesN<20>,
    pub dest_chain_id: u32,
    pub timestamp: u64,
}

#[contracttype]
pub enum DataKey {
    LockStatus(BytesN<32>),
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct LockStatus {
    pub depositor: Address,
    pub amount: i128,
    pub dest_evm_address: BytesN<20>,
    pub dest_chain_id: u32,
}

#[contract]
pub struct KineticLiquidityLock;

#[contractimpl]
impl KineticLiquidityLock {
    pub fn lock(
        env: Env,
        from: Address,
        token: Address,
        amount: i128,
        dest_evm_address: BytesN<20>,
        dest_chain_id: u32,
        intent_id: BytesN<32>,
    ) -> BytesN<32> {
        from.require_auth();

        // Transfer token from user to this contract
        let token_client = token::Client::new(&env, &token);
        token_client.transfer(&from, &env.current_contract_address(), &amount);

        // Store lock status
        let status = LockStatus {
            depositor: from,
            amount,
            dest_evm_address: dest_evm_address.clone(),
            dest_chain_id,
        };
        
        env.storage().persistent().set(&DataKey::LockStatus(intent_id.clone()), &status);

        // Publish event for Allbridge Core relay
        let event = IntentLockEvent {
            intent_id: intent_id.clone(),
            amount,
            dest_evm_address,
            dest_chain_id,
            timestamp: env.ledger().timestamp(),
        };
        
        env.events().publish((symbol_short!("locked"),), event);

        // CRITICAL (from Implementation Plan):
        // Do NOT implement the rent cost/bumping logic yet. Wait until the open question
        // regarding who pays for rent (depositor vs admin) is resolved. Architecture must remain flexible.

        intent_id
    }

    pub fn get_lock_status(env: Env, intent_id: BytesN<32>) -> LockStatus {
        env.storage()
            .persistent()
            .get(&DataKey::LockStatus(intent_id))
            .expect("Lock not found")
    }
}

mod test;

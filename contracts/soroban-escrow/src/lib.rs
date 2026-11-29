#![no_std]

use soroban_sdk::{
    contract, contracterror, contractimpl, contracttype, symbol_short, token, Address, BytesN, Env,
};

#[contracterror]
#[derive(Copy, Clone, Debug, Eq, PartialEq, PartialOrd, Ord)]
#[repr(u32)]
pub enum EscrowError {
    AlreadyInitialized = 1,
    NotInitialized = 2,
    InvalidAmount = 3,
    InvalidDeadline = 4,
    SameParty = 5,
    EscrowNotFound = 6,
    EscrowNotActive = 7,
    EscrowNotDisputed = 8,
    UnauthorizedAttestor = 9,
    UnauthorizedParty = 10,
    DeadlineNotReached = 11,
    ArithmeticOverflow = 12,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub enum DataKey {
    Admin,
    Arbiter,
    Attestor(Address),
    Counter,
    Escrow(u64),
}

#[contracttype]
#[derive(Copy, Clone, Debug, Eq, PartialEq)]
pub enum EscrowStatus {
    Active = 0,
    Released = 1,
    PartiallyReleased = 2,
    Refunded = 3,
    Disputed = 4,
    Resolved = 5,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct EscrowRecord {
    pub id: u64,
    pub buyer: Address,
    pub seller: Address,
    pub token: Address,
    pub amount: i128,
    pub released_amount: i128,
    pub refunded_amount: i128,
    pub status: EscrowStatus,
    pub created_at: u64,
    pub deadline: u64,
    pub settled_at: Option<u64>,
    pub terms_hash: BytesN<32>,
    pub verdict_hash: Option<BytesN<32>>,
    pub dispute_reason: Option<BytesN<32>>,
}

#[contract]
pub struct NileSafiriEscrowContract;

#[contractimpl]
impl NileSafiriEscrowContract {
    /// Initialize contract governance with an admin and human dispute arbiter.
    pub fn initialize(env: Env, admin: Address, arbiter: Address) -> Result<(), EscrowError> {
        if env.storage().instance().has(&DataKey::Admin) {
            return Err(EscrowError::AlreadyInitialized);
        }
        admin.require_auth();

        env.storage().instance().set(&DataKey::Admin, &admin);
        env.storage().instance().set(&DataKey::Arbiter, &arbiter);
        env.storage().instance().set(&DataKey::Counter, &0_u64);

        env.events()
            .publish((symbol_short!("escrow"), symbol_short!("init")), (admin, arbiter));
        Ok(())
    }

    /// Register an AI attestor public key authorized to sign release/partial-release verdicts.
    /// The AI agent never holds user funds; it only signs verdicts validated here.
    pub fn register_attestor(env: Env, attestor: Address) -> Result<(), EscrowError> {
        let admin = Self::require_admin(&env)?;
        admin.require_auth();

        env.storage()
            .persistent()
            .set(&DataKey::Attestor(attestor.clone()), &true);
        env.events()
            .publish((symbol_short!("attestor"), symbol_short!("added")), attestor);
        Ok(())
    }

    /// Revoke a previously registered attestor key.
    pub fn revoke_attestor(env: Env, attestor: Address) -> Result<(), EscrowError> {
        let admin = Self::require_admin(&env)?;
        admin.require_auth();

        env.storage()
            .persistent()
            .remove(&DataKey::Attestor(attestor.clone()));
        env.events()
            .publish((symbol_short!("attestor"), symbol_short!("revoked")), attestor);
        Ok(())
    }

    /// Rotate the designated human dispute arbiter.
    pub fn set_arbiter(env: Env, new_arbiter: Address) -> Result<(), EscrowError> {
        let admin = Self::require_admin(&env)?;
        admin.require_auth();

        env.storage().instance().set(&DataKey::Arbiter, &new_arbiter);
        env.events()
            .publish((symbol_short!("arbiter"), symbol_short!("updated")), new_arbiter);
        Ok(())
    }

    /// Check whether an address is an active registered attestor.
    pub fn is_attestor(env: Env, attestor: Address) -> bool {
        env.storage()
            .persistent()
            .get(&DataKey::Attestor(attestor))
            .unwrap_or(false)
    }

    /// Return the contract admin address.
    pub fn get_admin(env: Env) -> Result<Address, EscrowError> {
        Self::require_admin(&env)
    }

    /// Return the human arbiter address.
    pub fn get_arbiter(env: Env) -> Result<Address, EscrowError> {
        env.storage()
            .instance()
            .get(&DataKey::Arbiter)
            .ok_or(EscrowError::NotInitialized)
    }

    /// Lock buyer funds (USDC, EURC, or XLM) in conditional escrow until `deadline`.
    pub fn create_escrow(
        env: Env,
        buyer: Address,
        seller: Address,
        token: Address,
        amount: i128,
        deadline: u64,
        terms_hash: BytesN<32>,
    ) -> Result<u64, EscrowError> {
        let _ = Self::require_admin(&env)?;

        if buyer == seller {
            return Err(EscrowError::SameParty);
        }
        if amount <= 0 {
            return Err(EscrowError::InvalidAmount);
        }

        let now = env.ledger().timestamp();
        if deadline <= now {
            return Err(EscrowError::InvalidDeadline);
        }

        buyer.require_auth();

        let token_client = token::Client::new(&env, &token);
        token_client.transfer(&buyer, &env.current_contract_address(), &amount);

        let current_id: u64 = env
            .storage()
            .instance()
            .get(&DataKey::Counter)
            .unwrap_or(0);
        let next_id = current_id
            .checked_add(1)
            .ok_or(EscrowError::ArithmeticOverflow)?;
        env.storage().instance().set(&DataKey::Counter, &next_id);

        let record = EscrowRecord {
            id: next_id,
            buyer: buyer.clone(),
            seller: seller.clone(),
            token,
            amount,
            released_amount: 0,
            refunded_amount: 0,
            status: EscrowStatus::Active,
            created_at: now,
            deadline,
            settled_at: None,
            terms_hash,
            verdict_hash: None,
            dispute_reason: None,
        };

        env.storage()
            .persistent()
            .set(&DataKey::Escrow(next_id), &record);

        env.events().publish(
            (symbol_short!("escrow"), symbol_short!("created"), next_id),
            (buyer, seller, amount, deadline),
        );

        Ok(next_id)
    }

    /// Release 100% of escrowed funds to the seller when signed by a registered attestor key.
    pub fn release(
        env: Env,
        escrow_id: u64,
        attestor: Address,
        verdict_hash: BytesN<32>,
    ) -> Result<(), EscrowError> {
        Self::require_registered_attestor(&env, &attestor)?;
        attestor.require_auth();

        let mut record = Self::load_escrow(&env, escrow_id)?;
        if record.status != EscrowStatus::Active {
            return Err(EscrowError::EscrowNotActive);
        }

        let token_client = token::Client::new(&env, &record.token);
        token_client.transfer(
            &env.current_contract_address(),
            &record.seller,
            &record.amount,
        );

        let now = env.ledger().timestamp();
        record.released_amount = record.amount;
        record.status = EscrowStatus::Released;
        record.verdict_hash = Some(verdict_hash.clone());
        record.settled_at = Some(now);

        env.storage()
            .persistent()
            .set(&DataKey::Escrow(escrow_id), &record);

        env.events().publish(
            (symbol_short!("escrow"), symbol_short!("release"), escrow_id),
            (attestor, record.amount, verdict_hash),
        );

        Ok(())
    }

    /// Release a partial amount to the seller and atomically refund the remainder to the buyer,
    /// signed by a registered attestor key (e.g. 300/400 units delivered -> 75% seller, 25% buyer).
    pub fn partial_release(
        env: Env,
        escrow_id: u64,
        attestor: Address,
        seller_amount: i128,
        verdict_hash: BytesN<32>,
    ) -> Result<(), EscrowError> {
        Self::require_registered_attestor(&env, &attestor)?;
        attestor.require_auth();

        let mut record = Self::load_escrow(&env, escrow_id)?;
        if record.status != EscrowStatus::Active {
            return Err(EscrowError::EscrowNotActive);
        }

        if seller_amount <= 0 || seller_amount >= record.amount {
            return Err(EscrowError::InvalidAmount);
        }

        let buyer_refund = record
            .amount
            .checked_sub(seller_amount)
            .ok_or(EscrowError::ArithmeticOverflow)?;

        let contract_addr = env.current_contract_address();
        let token_client = token::Client::new(&env, &record.token);
        token_client.transfer(&contract_addr, &record.seller, &seller_amount);
        token_client.transfer(&contract_addr, &record.buyer, &buyer_refund);

        let now = env.ledger().timestamp();
        record.released_amount = seller_amount;
        record.refunded_amount = buyer_refund;
        record.status = EscrowStatus::PartiallyReleased;
        record.verdict_hash = Some(verdict_hash.clone());
        record.settled_at = Some(now);

        env.storage()
            .persistent()
            .set(&DataKey::Escrow(escrow_id), &record);

        env.events().publish(
            (symbol_short!("escrow"), symbol_short!("partial"), escrow_id),
            (attestor, seller_amount, buyer_refund, verdict_hash),
        );

        Ok(())
    }

    /// Refund 100% of escrowed funds to the buyer once the escrow deadline has expired
    /// without settlement or an open dispute.
    pub fn refund_expired(env: Env, escrow_id: u64) -> Result<(), EscrowError> {
        let mut record = Self::load_escrow(&env, escrow_id)?;
        if record.status != EscrowStatus::Active {
            return Err(EscrowError::EscrowNotActive);
        }

        let now = env.ledger().timestamp();
        if now < record.deadline {
            return Err(EscrowError::DeadlineNotReached);
        }

        let token_client = token::Client::new(&env, &record.token);
        token_client.transfer(
            &env.current_contract_address(),
            &record.buyer,
            &record.amount,
        );

        record.refunded_amount = record.amount;
        record.status = EscrowStatus::Refunded;
        record.settled_at = Some(now);

        env.storage()
            .persistent()
            .set(&DataKey::Escrow(escrow_id), &record);

        env.events().publish(
            (symbol_short!("escrow"), symbol_short!("expired"), escrow_id),
            (record.buyer, record.amount),
        );

        Ok(())
    }

    /// Refund 100% of escrowed funds to the buyer before expiry when a registered attestor
    /// signs a non-delivery refund verdict.
    pub fn refund_by_verdict(
        env: Env,
        escrow_id: u64,
        attestor: Address,
        verdict_hash: BytesN<32>,
    ) -> Result<(), EscrowError> {
        Self::require_registered_attestor(&env, &attestor)?;
        attestor.require_auth();

        let mut record = Self::load_escrow(&env, escrow_id)?;
        if record.status != EscrowStatus::Active {
            return Err(EscrowError::EscrowNotActive);
        }

        let token_client = token::Client::new(&env, &record.token);
        token_client.transfer(
            &env.current_contract_address(),
            &record.buyer,
            &record.amount,
        );

        let now = env.ledger().timestamp();
        record.refunded_amount = record.amount;
        record.status = EscrowStatus::Refunded;
        record.verdict_hash = Some(verdict_hash.clone());
        record.settled_at = Some(now);

        env.storage()
            .persistent()
            .set(&DataKey::Escrow(escrow_id), &record);

        env.events().publish(
            (symbol_short!("escrow"), symbol_short!("refund"), escrow_id),
            (attestor, record.amount, verdict_hash),
        );

        Ok(())
    }

    /// Open a dispute on an active escrow. Either buyer or seller may invoke this,
    /// freezing attestor settlement and expiry auto-refund until the human arbiter resolves it.
    pub fn open_dispute(
        env: Env,
        escrow_id: u64,
        caller: Address,
        reason_hash: BytesN<32>,
    ) -> Result<(), EscrowError> {
        caller.require_auth();

        let mut record = Self::load_escrow(&env, escrow_id)?;
        if record.status != EscrowStatus::Active {
            return Err(EscrowError::EscrowNotActive);
        }
        if caller != record.buyer && caller != record.seller {
            return Err(EscrowError::UnauthorizedParty);
        }

        record.status = EscrowStatus::Disputed;
        record.dispute_reason = Some(reason_hash.clone());

        env.storage()
            .persistent()
            .set(&DataKey::Escrow(escrow_id), &record);

        env.events().publish(
            (symbol_short!("escrow"), symbol_short!("dispute"), escrow_id),
            (caller, reason_hash),
        );

        Ok(())
    }

    /// Resolve a disputed escrow. Only callable by the human arbiter, who specifies
    /// `seller_amount` (`0..=record.amount`) with any remainder refunded to the buyer.
    pub fn resolve_dispute(
        env: Env,
        escrow_id: u64,
        seller_amount: i128,
        resolution_hash: BytesN<32>,
    ) -> Result<(), EscrowError> {
        let arbiter = Self::get_arbiter(env.clone())?;
        arbiter.require_auth();

        let mut record = Self::load_escrow(&env, escrow_id)?;
        if record.status != EscrowStatus::Disputed {
            return Err(EscrowError::EscrowNotDisputed);
        }

        if seller_amount < 0 || seller_amount > record.amount {
            return Err(EscrowError::InvalidAmount);
        }

        let buyer_refund = record
            .amount
            .checked_sub(seller_amount)
            .ok_or(EscrowError::ArithmeticOverflow)?;

        let contract_addr = env.current_contract_address();
        let token_client = token::Client::new(&env, &record.token);

        if seller_amount > 0 {
            token_client.transfer(&contract_addr, &record.seller, &seller_amount);
        }
        if buyer_refund > 0 {
            token_client.transfer(&contract_addr, &record.buyer, &buyer_refund);
        }

        let now = env.ledger().timestamp();
        record.released_amount = seller_amount;
        record.refunded_amount = buyer_refund;
        record.status = EscrowStatus::Resolved;
        record.verdict_hash = Some(resolution_hash.clone());
        record.settled_at = Some(now);

        env.storage()
            .persistent()
            .set(&DataKey::Escrow(escrow_id), &record);

        env.events().publish(
            (symbol_short!("escrow"), symbol_short!("resolve"), escrow_id),
            (arbiter, seller_amount, buyer_refund, resolution_hash),
        );

        Ok(())
    }

    /// Fetch the full state of an escrow by ID.
    pub fn get_escrow(env: Env, escrow_id: u64) -> Result<EscrowRecord, EscrowError> {
        Self::load_escrow(&env, escrow_id)
    }

    /// Fetch the total number of escrows created.
    pub fn get_escrow_count(env: Env) -> u64 {
        env.storage()
            .instance()
            .get(&DataKey::Counter)
            .unwrap_or(0)
    }

    /// Check whether an escrow's deadline has passed.
    pub fn is_expired(env: Env, escrow_id: u64) -> Result<bool, EscrowError> {
        let record = Self::load_escrow(&env, escrow_id)?;
        Ok(env.ledger().timestamp() >= record.deadline)
    }

    fn require_admin(env: &Env) -> Result<Address, EscrowError> {
        env.storage()
            .instance()
            .get(&DataKey::Admin)
            .ok_or(EscrowError::NotInitialized)
    }

    fn require_registered_attestor(env: &Env, attestor: &Address) -> Result<(), EscrowError> {
        let is_valid: bool = env
            .storage()
            .persistent()
            .get(&DataKey::Attestor(attestor.clone()))
            .unwrap_or(false);
        if !is_valid {
            return Err(EscrowError::UnauthorizedAttestor);
        }
        Ok(())
    }

    fn load_escrow(env: &Env, escrow_id: u64) -> Result<EscrowRecord, EscrowError> {
        env.storage()
            .persistent()
            .get(&DataKey::Escrow(escrow_id))
            .ok_or(EscrowError::EscrowNotFound)
    }
}

#[cfg(test)]
mod test;

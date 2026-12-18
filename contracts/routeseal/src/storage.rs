use soroban_sdk::{Address, BytesN, Env};

use crate::types::{
    Config, DataKey, InvoiceIndex, Mandate, Merchant, PendingMerchantRegistration, RouteProposal,
    SettlementReceipt,
};

pub const DAY_IN_LEDGERS: u32 = 17_280;
const STANDARD_THRESHOLD_LEDGERS: u32 = 30 * DAY_IN_LEDGERS;
const STANDARD_EXTEND_LEDGERS: u32 = 120 * DAY_IN_LEDGERS;
const TTL_CEILING_SAFETY_MARGIN: u32 = 100;

fn ttl_ceiling(env: &Env) -> u32 {
    env.storage()
        .max_ttl()
        .saturating_sub(TTL_CEILING_SAFETY_MARGIN)
}

pub fn bump_instance(env: &Env) {
    let ceiling = ttl_ceiling(env);
    if ceiling == 0 {
        return;
    }
    let extend_to = STANDARD_EXTEND_LEDGERS.min(ceiling);
    let threshold = STANDARD_THRESHOLD_LEDGERS.min(ceiling / 2).min(extend_to);
    if extend_to > 0 {
        env.storage().instance().extend_ttl(threshold, extend_to);
    }
}

pub fn bump_persistent(env: &Env, key: &DataKey, critical: bool) {
    let ceiling = ttl_ceiling(env);
    if ceiling == 0 {
        return;
    }
    let (threshold, extend_to) = if critical {
        let extend_to = ceiling;
        let threshold = ((ceiling / 3) * 2).min(extend_to);
        (threshold, extend_to)
    } else {
        let extend_to = STANDARD_EXTEND_LEDGERS.min(ceiling);
        let threshold = STANDARD_THRESHOLD_LEDGERS.min(ceiling / 2).min(extend_to);
        (threshold, extend_to)
    };
    if extend_to > 0 {
        env.storage()
            .persistent()
            .extend_ttl(key, threshold, extend_to);
    }
}

pub fn try_get_config(env: &Env) -> Option<Config> {
    env.storage().instance().get(&DataKey::Config)
}

pub fn get_config(env: &Env) -> Config {
    env.storage()
        .instance()
        .get(&DataKey::Config)
        .expect("contract not initialized")
}

pub fn set_config(env: &Env, config: &Config) {
    env.storage().instance().set(&DataKey::Config, config);
    bump_instance(env);
}

pub fn has_pending_merchant(env: &Env, merchant_id: &BytesN<32>) -> bool {
    env.storage()
        .persistent()
        .has(&DataKey::PendingMerchant(merchant_id.clone()))
}

pub fn get_pending_merchant(
    env: &Env,
    merchant_id: &BytesN<32>,
) -> Option<PendingMerchantRegistration> {
    env.storage()
        .persistent()
        .get(&DataKey::PendingMerchant(merchant_id.clone()))
}

pub fn set_pending_merchant(env: &Env, pending: &PendingMerchantRegistration) {
    let key = DataKey::PendingMerchant(pending.merchant_id.clone());
    env.storage().persistent().set(&key, pending);
    bump_persistent(env, &key, false);
}

pub fn remove_pending_merchant(env: &Env, merchant_id: &BytesN<32>) {
    let key = DataKey::PendingMerchant(merchant_id.clone());
    if env.storage().persistent().has(&key) {
        env.storage().persistent().remove(&key);
    }
}

pub fn has_merchant(env: &Env, merchant_id: &BytesN<32>) -> bool {
    env.storage()
        .persistent()
        .has(&DataKey::Merchant(merchant_id.clone()))
}

pub fn get_merchant(env: &Env, merchant_id: &BytesN<32>) -> Option<Merchant> {
    env.storage()
        .persistent()
        .get(&DataKey::Merchant(merchant_id.clone()))
}

pub fn set_merchant(env: &Env, merchant: &Merchant) {
    let key = DataKey::Merchant(merchant.merchant_id.clone());
    env.storage().persistent().set(&key, merchant);
    bump_persistent(env, &key, false);
}

pub fn get_route_proposal(env: &Env, merchant_id: &BytesN<32>) -> Option<RouteProposal> {
    env.storage()
        .persistent()
        .get(&DataKey::RouteProposal(merchant_id.clone()))
}

pub fn set_route_proposal(env: &Env, proposal: &RouteProposal) {
    let key = DataKey::RouteProposal(proposal.merchant_id.clone());
    env.storage().persistent().set(&key, proposal);
    bump_persistent(env, &key, false);
}

pub fn remove_route_proposal(env: &Env, merchant_id: &BytesN<32>) {
    let key = DataKey::RouteProposal(merchant_id.clone());
    if env.storage().persistent().has(&key) {
        env.storage().persistent().remove(&key);
    }
}

pub fn has_mandate(env: &Env, mandate_id: &BytesN<32>) -> bool {
    env.storage()
        .persistent()
        .has(&DataKey::Mandate(mandate_id.clone()))
}

pub fn get_mandate(env: &Env, mandate_id: &BytesN<32>) -> Option<Mandate> {
    env.storage()
        .persistent()
        .get(&DataKey::Mandate(mandate_id.clone()))
}

pub fn set_mandate(env: &Env, mandate: &Mandate, critical: bool) {
    let key = DataKey::Mandate(mandate.mandate_id.clone());
    env.storage().persistent().set(&key, mandate);
    bump_persistent(env, &key, critical);
}

pub fn get_invoice_index(
    env: &Env,
    buyer: &Address,
    merchant_id: &BytesN<32>,
    invoice_key: &BytesN<32>,
) -> Option<InvoiceIndex> {
    env.storage().persistent().get(&DataKey::InvoiceIndex(
        buyer.clone(),
        merchant_id.clone(),
        invoice_key.clone(),
    ))
}

pub fn set_invoice_index(env: &Env, index: &InvoiceIndex, critical: bool) {
    let key = DataKey::InvoiceIndex(
        index.buyer.clone(),
        index.merchant_id.clone(),
        index.invoice_key.clone(),
    );
    env.storage().persistent().set(&key, index);
    bump_persistent(env, &key, critical);
}

pub fn get_receipt(env: &Env, mandate_id: &BytesN<32>) -> Option<SettlementReceipt> {
    env.storage()
        .persistent()
        .get(&DataKey::Receipt(mandate_id.clone()))
}

pub fn set_receipt(env: &Env, receipt: &SettlementReceipt) {
    let key = DataKey::Receipt(receipt.mandate_id.clone());
    env.storage().persistent().set(&key, receipt);
    bump_persistent(env, &key, true);
}

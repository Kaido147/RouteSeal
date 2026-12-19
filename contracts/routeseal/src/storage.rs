use soroban_sdk::{Address, BytesN, Env};

use crate::types::{
    Config, DataKey, InvoiceIndex, Mandate, Merchant, PendingMerchantRegistration, RouteProposal,
    SettlementReceipt,
};

pub const DAY_IN_LEDGERS: u32 = 17_280;
const STANDARD_THRESHOLD_LEDGERS: u32 = 30 * DAY_IN_LEDGERS;
const STANDARD_EXTEND_LEDGERS: u32 = 120 * DAY_IN_LEDGERS;
const TTL_CEILING_SAFETY_MARGIN: u32 = 100;

fn ttl_ceiling(max_ttl: u32) -> u32 {
    max_ttl.saturating_sub(TTL_CEILING_SAFETY_MARGIN)
}

/// Computes `(threshold, extend_to)` for `Instance` and standard active `Persistent` entries
/// per `DEC-05`: `threshold = min(30d, ceiling / 2)`, `extend_to = min(120d, ceiling)`.
pub(crate) fn standard_ttl_params(max_ttl: u32) -> (u32, u32) {
    let ceiling = ttl_ceiling(max_ttl);
    if ceiling == 0 {
        return (0, 0);
    }
    let extend_to = STANDARD_EXTEND_LEDGERS.min(ceiling);
    let threshold = STANDARD_THRESHOLD_LEDGERS.min(ceiling / 2).min(extend_to);
    (threshold, extend_to)
}

/// Computes `(threshold, extend_to)` for critical terminal settled entries
/// (`InvoiceIndex`, `SettlementReceipt`, settled `Mandate`) per `DEC-05`:
/// `threshold = ceiling * 2 / 3` (using overflow-safe widened `u64` arithmetic),
/// `extend_to = ceiling`.
pub(crate) fn critical_ttl_params(max_ttl: u32) -> (u32, u32) {
    let ceiling = ttl_ceiling(max_ttl);
    if ceiling == 0 {
        return (0, 0);
    }
    let extend_to = ceiling;
    let threshold = ((u64::from(ceiling) * 2) / 3) as u32;
    (threshold, extend_to)
}

pub fn bump_instance(env: &Env) {
    let (threshold, extend_to) = standard_ttl_params(env.storage().max_ttl());
    if extend_to > 0 {
        env.storage().instance().extend_ttl(threshold, extend_to);
    }
}

pub fn bump_persistent(env: &Env, key: &DataKey, critical: bool) {
    let max_ttl = env.storage().max_ttl();
    let (threshold, extend_to) = if critical {
        critical_ttl_params(max_ttl)
    } else {
        standard_ttl_params(max_ttl)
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

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn critical_ttl_handles_zero_and_small_ceilings_across_all_mod_3_remainders() {
        // Below or equal to safety margin (ceiling == 0)
        assert_eq!(critical_ttl_params(0), (0, 0));
        assert_eq!(critical_ttl_params(50), (0, 0));
        assert_eq!(critical_ttl_params(100), (0, 0));

        // Small ceilings exercising remainders 1, 2, 0 mod 3
        // ceiling = 1 (1 % 3 == 1): (1 * 2) / 3 = 0
        assert_eq!(critical_ttl_params(101), (0, 1));
        // ceiling = 2 (2 % 3 == 2): (2 * 2) / 3 = 1 (strictly greater than (2 / 3) * 2 == 0)
        assert_eq!(critical_ttl_params(102), (1, 2));
        // ceiling = 3 (3 % 3 == 0): (3 * 2) / 3 = 2
        assert_eq!(critical_ttl_params(103), (2, 3));
        // ceiling = 4 (4 % 3 == 1): (4 * 2) / 3 = 2
        assert_eq!(critical_ttl_params(104), (2, 4));
        // ceiling = 5 (5 % 3 == 2): (5 * 2) / 3 = 3 (strictly greater than (5 / 3) * 2 == 2)
        assert_eq!(critical_ttl_params(105), (3, 5));
        // ceiling = 6 (6 % 3 == 0): (6 * 2) / 3 = 4
        assert_eq!(critical_ttl_params(106), (4, 6));
    }

    #[test]
    fn critical_ttl_matches_exact_dec05_ratio_for_network_ceilings_and_u32_max() {
        // Mainnet reference max_ttl = 3_110_400 => ceiling = 3_110_300 (3_110_300 % 3 == 2)
        // Exact DEC-05 ceiling * 2 / 3 = 6_220_600 / 3 = 2_073_533
        assert_eq!(critical_ttl_params(3_110_400), (2_073_533, 3_110_300));

        // Local protocol 29 / Testnet max_ttl = 6_312_000 => ceiling = 6_311_900 (6_311_900 % 3 == 2)
        // Exact DEC-05 ceiling * 2 / 3 = 12_623_800 / 3 = 4_207_933
        assert_eq!(critical_ttl_params(6_312_000), (4_207_933, 6_311_900));

        // Additional remainder 0 and 1 network-scale values
        // ceiling = 3_110_301 (0 mod 3) => 2_073_534
        assert_eq!(critical_ttl_params(3_110_401), (2_073_534, 3_110_301));
        // ceiling = 3_110_302 (1 mod 3) => 2_073_534
        assert_eq!(critical_ttl_params(3_110_402), (2_073_534, 3_110_302));

        // u32::MAX overflow safety: ceiling = 4_294_967_195
        // (4_294_967_195u64 * 2) / 3 = 8_589_934_390 / 3 = 2_863_311_463
        let (threshold, extend_to) = critical_ttl_params(u32::MAX);
        assert_eq!(extend_to, u32::MAX - TTL_CEILING_SAFETY_MARGIN);
        assert_eq!(threshold, 2_863_311_463);
        assert!(threshold <= extend_to);
    }

    #[test]
    fn standard_ttl_clamps_correctly_and_differs_from_critical_tier() {
        // Below or equal to safety margin
        assert_eq!(standard_ttl_params(0), (0, 0));
        assert_eq!(standard_ttl_params(100), (0, 0));

        // Small ceilings clamp threshold to ceiling / 2 and extend_to to ceiling
        assert_eq!(standard_ttl_params(101), (0, 1));
        assert_eq!(standard_ttl_params(102), (1, 2));
        assert_eq!(standard_ttl_params(103), (1, 3));

        // Intermediate ceiling below 60d (ceiling / 2 < 30d)
        assert_eq!(standard_ttl_params(600_100), (300_000, 600_000));
        // Intermediate ceiling between 60d and 120d (threshold = 30d, extend_to = ceiling)
        assert_eq!(
            standard_ttl_params(1_500_100),
            (STANDARD_THRESHOLD_LEDGERS, 1_500_000)
        );

        // Network-scale ceilings use full standard 30d -> 120d policy
        for max_ttl in [3_110_400, 6_312_000, u32::MAX] {
            let (std_threshold, std_extend) = standard_ttl_params(max_ttl);
            let (crit_threshold, crit_extend) = critical_ttl_params(max_ttl);
            assert_eq!(std_threshold, STANDARD_THRESHOLD_LEDGERS);
            assert_eq!(std_extend, STANDARD_EXTEND_LEDGERS);
            assert!(std_threshold <= std_extend);
            assert!(crit_extend > std_extend);
            assert!(crit_threshold > std_threshold);
        }
    }
}

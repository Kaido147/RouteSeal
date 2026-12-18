#![no_std]

pub mod errors;
pub mod events;
pub mod storage;
pub mod types;

use soroban_sdk::{contract, contractimpl, token, Address, BytesN, Env};

pub use errors::RouteSealError;
pub use events::{
    MandateCancelled, MandateCreated, MandateExpired, MandateSettled, MerchantProposed,
    MerchantRegistered, MerchantRevoked, RouteActivated, RouteProposed,
};
pub use types::{
    derive_mandate_id, Config, DataKey, InvoiceIndex, Mandate, MandateIdPreimage, MandateStatus,
    Merchant, MerchantStatus, PendingMerchantRegistration, RouteProposal, SettlementReceipt,
    MANDATE_ID_DOMAIN,
};

pub const SCHEMA_VERSION: u32 = 1;
pub const MAX_EXPIRY_HORIZON_SECS: u64 = 7_776_000;
pub const MAX_AMOUNT_ATOMIC: i128 = i64::MAX as i128;

#[contract]
pub struct RouteSealContract;

#[contractimpl]
impl RouteSealContract {
    pub fn __constructor(env: Env, issuer: Address, allowed_asset: Address) {
        let config = Config {
            issuer,
            allowed_asset,
            schema_version: SCHEMA_VERSION,
        };
        storage::set_config(&env, &config);
    }

    pub fn schema_version(env: Env) -> u32 {
        storage::try_get_config(&env).map_or(SCHEMA_VERSION, |cfg| cfg.schema_version)
    }

    pub fn propose_merchant(
        env: Env,
        merchant_id: BytesN<32>,
        admin: Address,
        initial_recipient: Address,
        identity_digest: BytesN<32>,
    ) -> Result<(), RouteSealError> {
        let config = storage::get_config(&env);
        config.issuer.require_auth();

        if storage::has_pending_merchant(&env, &merchant_id)
            || storage::has_merchant(&env, &merchant_id)
        {
            return Err(RouteSealError::MerchantExists);
        }

        let pending = PendingMerchantRegistration {
            merchant_id: merchant_id.clone(),
            admin: admin.clone(),
            initial_recipient: initial_recipient.clone(),
            identity_digest: identity_digest.clone(),
            proposed_by: config.issuer.clone(),
            created_ledger: env.ledger().sequence(),
        };
        storage::set_pending_merchant(&env, &pending);
        storage::bump_instance(&env);

        MerchantProposed {
            merchant_id,
            issuer: config.issuer,
            admin,
            initial_recipient,
            identity_digest,
        }
        .publish(&env);

        Ok(())
    }

    pub fn accept_merchant(env: Env, merchant_id: BytesN<32>) -> Result<Merchant, RouteSealError> {
        let config = storage::get_config(&env);
        let pending = storage::get_pending_merchant(&env, &merchant_id)
            .ok_or(RouteSealError::MerchantUnknown)?;

        pending.admin.require_auth();

        if storage::has_merchant(&env, &merchant_id) {
            return Err(RouteSealError::MerchantExists);
        }
        if pending.proposed_by != config.issuer {
            return Err(RouteSealError::NotAuthorized);
        }

        let ledger = env.ledger().sequence();
        let merchant = Merchant {
            merchant_id: pending.merchant_id,
            issuer: pending.proposed_by,
            admin: pending.admin,
            identity_digest: pending.identity_digest,
            active_recipient: pending.initial_recipient,
            route_version: 1,
            status: MerchantStatus::Active,
            created_ledger: ledger,
            updated_ledger: ledger,
        };

        storage::remove_pending_merchant(&env, &merchant_id);
        storage::set_merchant(&env, &merchant);
        storage::bump_instance(&env);

        MerchantRegistered {
            merchant_id: merchant.merchant_id.clone(),
            issuer: merchant.issuer.clone(),
            admin: merchant.admin.clone(),
            recipient: merchant.active_recipient.clone(),
            route_version: merchant.route_version,
        }
        .publish(&env);

        Ok(merchant)
    }

    pub fn propose_route(
        env: Env,
        merchant_id: BytesN<32>,
        proposed_recipient: Address,
        proposal_nonce: u64,
    ) -> Result<RouteProposal, RouteSealError> {
        let merchant =
            storage::get_merchant(&env, &merchant_id).ok_or(RouteSealError::MerchantUnknown)?;
        if merchant.status != MerchantStatus::Active {
            return Err(RouteSealError::MerchantRevoked);
        }

        merchant.admin.require_auth();

        if proposal_nonce == 0 {
            return Err(RouteSealError::RouteProposalInvalid);
        }
        if let Some(existing) = storage::get_route_proposal(&env, &merchant_id) {
            if proposal_nonce <= existing.proposal_nonce {
                return Err(RouteSealError::RouteProposalInvalid);
            }
        }

        let proposal = RouteProposal {
            merchant_id: merchant_id.clone(),
            proposed_recipient: proposed_recipient.clone(),
            proposal_nonce,
            proposed_by: merchant.admin.clone(),
            created_ledger: env.ledger().sequence(),
        };

        storage::set_route_proposal(&env, &proposal);
        storage::bump_persistent(&env, &DataKey::Merchant(merchant_id), false);
        storage::bump_instance(&env);

        RouteProposed {
            merchant_id: proposal.merchant_id.clone(),
            proposed_by: proposal.proposed_by.clone(),
            proposal_nonce: proposal.proposal_nonce,
            proposed_recipient: proposal.proposed_recipient.clone(),
        }
        .publish(&env);

        Ok(proposal)
    }

    pub fn approve_route(
        env: Env,
        merchant_id: BytesN<32>,
        proposal_nonce: u64,
    ) -> Result<Merchant, RouteSealError> {
        let config = storage::get_config(&env);
        config.issuer.require_auth();

        let mut merchant =
            storage::get_merchant(&env, &merchant_id).ok_or(RouteSealError::MerchantUnknown)?;
        if merchant.issuer != config.issuer {
            return Err(RouteSealError::NotAuthorized);
        }
        if merchant.status != MerchantStatus::Active {
            return Err(RouteSealError::MerchantRevoked);
        }

        let proposal = storage::get_route_proposal(&env, &merchant_id)
            .ok_or(RouteSealError::RouteProposalInvalid)?;
        if proposal.proposal_nonce != proposal_nonce {
            return Err(RouteSealError::RouteProposalInvalid);
        }

        let prior_version = merchant.route_version;
        let new_version = prior_version
            .checked_add(1)
            .ok_or(RouteSealError::RouteProposalInvalid)?;

        merchant.route_version = new_version;
        merchant.active_recipient = proposal.proposed_recipient.clone();
        merchant.updated_ledger = env.ledger().sequence();

        storage::remove_route_proposal(&env, &merchant_id);
        storage::set_merchant(&env, &merchant);
        storage::bump_instance(&env);

        RouteActivated {
            merchant_id: merchant.merchant_id.clone(),
            issuer: config.issuer,
            prior_version,
            new_version,
            new_recipient: merchant.active_recipient.clone(),
        }
        .publish(&env);

        Ok(merchant)
    }

    pub fn revoke_merchant(env: Env, merchant_id: BytesN<32>) -> Result<(), RouteSealError> {
        let config = storage::get_config(&env);
        config.issuer.require_auth();

        let mut merchant =
            storage::get_merchant(&env, &merchant_id).ok_or(RouteSealError::MerchantUnknown)?;
        if merchant.issuer != config.issuer {
            return Err(RouteSealError::NotAuthorized);
        }
        if merchant.status != MerchantStatus::Active {
            return Err(RouteSealError::MerchantRevoked);
        }

        let ledger = env.ledger().sequence();
        merchant.status = MerchantStatus::Revoked;
        merchant.updated_ledger = ledger;

        storage::remove_route_proposal(&env, &merchant_id);
        storage::set_merchant(&env, &merchant);
        storage::bump_instance(&env);

        MerchantRevoked {
            merchant_id,
            issuer: config.issuer,
            ledger,
        }
        .publish(&env);

        Ok(())
    }

    #[allow(clippy::too_many_arguments)]
    pub fn create_mandate(
        env: Env,
        buyer: Address,
        merchant_id: BytesN<32>,
        invoice_key: BytesN<32>,
        invoice_digest: BytesN<32>,
        asset: Address,
        amount_atomic: i128,
        expires_at: u64,
    ) -> Result<BytesN<32>, RouteSealError> {
        buyer.require_auth();

        let config = storage::get_config(&env);
        let merchant =
            storage::get_merchant(&env, &merchant_id).ok_or(RouteSealError::MerchantUnknown)?;
        if merchant.issuer != config.issuer {
            return Err(RouteSealError::NotAuthorized);
        }
        if merchant.status != MerchantStatus::Active {
            return Err(RouteSealError::MerchantRevoked);
        }
        if asset != config.allowed_asset {
            return Err(RouteSealError::AssetNotAllowed);
        }
        if !(1..=MAX_AMOUNT_ATOMIC).contains(&amount_atomic) {
            return Err(RouteSealError::InvalidAmount);
        }

        let now = env.ledger().timestamp();
        if expires_at <= now || expires_at > now.saturating_add(MAX_EXPIRY_HORIZON_SECS) {
            return Err(RouteSealError::InvalidExpiry);
        }

        let mut idx = storage::get_invoice_index(&env, &buyer, &merchant_id, &invoice_key)
            .unwrap_or(InvoiceIndex {
                buyer: buyer.clone(),
                merchant_id: merchant_id.clone(),
                invoice_key: invoice_key.clone(),
                active_mandate: None,
                settled_mandate: None,
                revision: 0,
            });

        if idx.settled_mandate.is_some() {
            return Err(RouteSealError::InvoiceSettled);
        }
        if idx.active_mandate.is_some() {
            return Err(RouteSealError::MandateExists);
        }

        let revision = idx
            .revision
            .checked_add(1)
            .ok_or(RouteSealError::MandateExists)?;
        let mandate_id = derive_mandate_id(&env, &buyer, &merchant_id, &invoice_key, revision);
        if storage::has_mandate(&env, &mandate_id) {
            return Err(RouteSealError::MandateExists);
        }

        let created_ledger = env.ledger().sequence();
        let mandate = Mandate {
            mandate_id: mandate_id.clone(),
            buyer: buyer.clone(),
            merchant_id: merchant_id.clone(),
            invoice_key: invoice_key.clone(),
            invoice_digest: invoice_digest.clone(),
            asset: asset.clone(),
            amount_atomic,
            recipient: merchant.active_recipient.clone(),
            route_version: merchant.route_version,
            expires_at,
            created_ledger,
            created_at: now,
            status: MandateStatus::Active,
            settled_ledger: None,
            settled_at: None,
        };

        idx.active_mandate = Some(mandate_id.clone());
        idx.revision = revision;

        storage::set_mandate(&env, &mandate, false);
        storage::set_invoice_index(&env, &idx, false);
        storage::bump_persistent(&env, &DataKey::Merchant(merchant_id.clone()), false);
        storage::bump_instance(&env);

        MandateCreated {
            mandate_id: mandate_id.clone(),
            buyer,
            merchant_id,
            invoice_key,
            invoice_digest,
            asset,
            amount_atomic,
            recipient: merchant.active_recipient,
            route_version: merchant.route_version,
            expires_at,
        }
        .publish(&env);

        Ok(mandate_id)
    }

    pub fn cancel_mandate(env: Env, mandate_id: BytesN<32>) -> Result<Mandate, RouteSealError> {
        let mut mandate =
            storage::get_mandate(&env, &mandate_id).ok_or(RouteSealError::MandateUnknown)?;
        mandate.buyer.require_auth();

        if mandate.status != MandateStatus::Active {
            return Err(RouteSealError::MandateTerminal);
        }

        mandate.status = MandateStatus::Cancelled;
        storage::set_mandate(&env, &mandate, false);

        if let Some(mut idx) = storage::get_invoice_index(
            &env,
            &mandate.buyer,
            &mandate.merchant_id,
            &mandate.invoice_key,
        ) {
            if idx.active_mandate.as_ref() == Some(&mandate_id) {
                idx.active_mandate = None;
                storage::set_invoice_index(&env, &idx, false);
            }
        }
        storage::bump_instance(&env);

        MandateCancelled {
            mandate_id,
            buyer: mandate.buyer.clone(),
            merchant_id: mandate.merchant_id.clone(),
            invoice_key: mandate.invoice_key.clone(),
        }
        .publish(&env);

        Ok(mandate)
    }

    pub fn expire_mandate(env: Env, mandate_id: BytesN<32>) -> Result<Mandate, RouteSealError> {
        let mut mandate =
            storage::get_mandate(&env, &mandate_id).ok_or(RouteSealError::MandateUnknown)?;
        if mandate.status != MandateStatus::Active {
            return Err(RouteSealError::MandateTerminal);
        }

        let now = env.ledger().timestamp();
        if now < mandate.expires_at {
            return Err(RouteSealError::MandateExpired);
        }

        mandate.status = MandateStatus::Expired;
        storage::set_mandate(&env, &mandate, false);

        if let Some(mut idx) = storage::get_invoice_index(
            &env,
            &mandate.buyer,
            &mandate.merchant_id,
            &mandate.invoice_key,
        ) {
            if idx.active_mandate.as_ref() == Some(&mandate_id) {
                idx.active_mandate = None;
                storage::set_invoice_index(&env, &idx, false);
            }
        }
        storage::bump_instance(&env);

        let expired_at_ledger = env.ledger().sequence();
        MandateExpired {
            mandate_id,
            merchant_id: mandate.merchant_id.clone(),
            invoice_key: mandate.invoice_key.clone(),
            expired_at_ledger,
        }
        .publish(&env);

        Ok(mandate)
    }

    pub fn settle_mandate(
        env: Env,
        mandate_id: BytesN<32>,
        expected_recipient: Option<Address>,
    ) -> Result<SettlementReceipt, RouteSealError> {
        // 1. Load & check config and mandate
        let config = storage::get_config(&env);
        let mut mandate =
            storage::get_mandate(&env, &mandate_id).ok_or(RouteSealError::MandateUnknown)?;

        // 2. Terminal & invoice-lock checks
        if mandate.status != MandateStatus::Active {
            return Err(RouteSealError::MandateTerminal);
        }
        let mut idx = storage::get_invoice_index(
            &env,
            &mandate.buyer,
            &mandate.merchant_id,
            &mandate.invoice_key,
        )
        .ok_or(RouteSealError::MandateUnknown)?;
        if idx.settled_mandate.is_some() {
            return Err(RouteSealError::InvoiceSettled);
        }
        if idx.active_mandate.as_ref() != Some(&mandate_id) {
            return Err(RouteSealError::MandateTerminal);
        }

        // 3. Strict expiry check (now < expires_at)
        let now = env.ledger().timestamp();
        if now >= mandate.expires_at {
            return Err(RouteSealError::MandateExpired);
        }

        // 4. Merchant authority & route freshness checks
        let merchant = storage::get_merchant(&env, &mandate.merchant_id)
            .ok_or(RouteSealError::MerchantUnknown)?;
        if merchant.issuer != config.issuer {
            return Err(RouteSealError::NotAuthorized);
        }
        if merchant.status != MerchantStatus::Active {
            return Err(RouteSealError::MerchantRevoked);
        }
        if mandate.route_version != merchant.route_version {
            return Err(RouteSealError::RouteStale);
        }
        if mandate.recipient != merchant.active_recipient {
            return Err(RouteSealError::RouteUnauthorized);
        }

        // 5. Caller destination assertion & asset/amount sanity
        if let Some(exp) = expected_recipient {
            if exp != mandate.recipient {
                return Err(RouteSealError::RouteUnauthorized);
            }
        }
        if mandate.asset != config.allowed_asset {
            return Err(RouteSealError::AssetNotAllowed);
        }
        if mandate.amount_atomic <= 0 {
            return Err(RouteSealError::InvalidAmount);
        }

        // 6. Outer buyer authorization (before external SAC transfer)
        mandate.buyer.require_auth();

        // 7. Effects (all state mutations before external SAC call)
        let settled_ledger = env.ledger().sequence();
        mandate.status = MandateStatus::Settled;
        mandate.settled_ledger = Some(settled_ledger);
        mandate.settled_at = Some(now);
        storage::set_mandate(&env, &mandate, true);

        idx.active_mandate = None;
        idx.settled_mandate = Some(mandate_id.clone());
        storage::set_invoice_index(&env, &idx, true);

        let receipt = SettlementReceipt {
            mandate_id: mandate_id.clone(),
            merchant_id: mandate.merchant_id.clone(),
            invoice_digest: mandate.invoice_digest.clone(),
            buyer: mandate.buyer.clone(),
            recipient: mandate.recipient.clone(),
            route_version: mandate.route_version,
            asset: mandate.asset.clone(),
            amount_atomic: mandate.amount_atomic,
            settled_ledger,
            settled_at: now,
            issuer: merchant.issuer.clone(),
            identity_digest_snapshot: merchant.identity_digest.clone(),
        };
        storage::set_receipt(&env, &receipt);

        storage::bump_persistent(
            &env,
            &DataKey::Merchant(merchant.merchant_id.clone()),
            false,
        );
        storage::bump_instance(&env);

        // 8. Interaction (external token transfer to immutable stored mandate.recipient)
        let token = token::TokenClient::new(&env, &mandate.asset);
        if token.balance(&mandate.buyer) < mandate.amount_atomic {
            return Err(RouteSealError::TokenTransferFailed);
        }
        if token
            .try_transfer(&mandate.buyer, &mandate.recipient, &mandate.amount_atomic)
            .is_err()
        {
            return Err(RouteSealError::TokenTransferFailed);
        }

        // 9. Emit settlement event & return receipt
        MandateSettled {
            mandate_id,
            merchant_id: mandate.merchant_id,
            buyer: mandate.buyer,
            recipient: mandate.recipient,
            asset: mandate.asset,
            amount_atomic: mandate.amount_atomic,
            route_version: mandate.route_version,
            invoice_digest: mandate.invoice_digest,
            settled_ledger,
        }
        .publish(&env);

        Ok(receipt)
    }

    pub fn get_config(env: Env) -> Config {
        storage::get_config(&env)
    }

    pub fn get_pending_merchant(
        env: Env,
        merchant_id: BytesN<32>,
    ) -> Option<PendingMerchantRegistration> {
        storage::get_pending_merchant(&env, &merchant_id)
    }

    pub fn get_merchant(env: Env, merchant_id: BytesN<32>) -> Result<Merchant, RouteSealError> {
        storage::get_merchant(&env, &merchant_id).ok_or(RouteSealError::MerchantUnknown)
    }

    pub fn get_route_proposal(env: Env, merchant_id: BytesN<32>) -> Option<RouteProposal> {
        storage::get_route_proposal(&env, &merchant_id)
    }

    pub fn get_mandate(env: Env, mandate_id: BytesN<32>) -> Result<Mandate, RouteSealError> {
        storage::get_mandate(&env, &mandate_id).ok_or(RouteSealError::MandateUnknown)
    }

    pub fn get_invoice_index(
        env: Env,
        buyer: Address,
        merchant_id: BytesN<32>,
        invoice_key: BytesN<32>,
    ) -> Option<InvoiceIndex> {
        storage::get_invoice_index(&env, &buyer, &merchant_id, &invoice_key)
    }

    pub fn get_receipt(
        env: Env,
        mandate_id: BytesN<32>,
    ) -> Result<SettlementReceipt, RouteSealError> {
        storage::get_receipt(&env, &mandate_id).ok_or(RouteSealError::MandateUnknown)
    }
}

#[cfg(test)]
mod test {
    use super::*;
    use soroban_sdk::{testutils::Address as _, Address, BytesN, Env};

    #[test]
    fn constructor_initializes_config_and_schema_version() {
        let env = Env::default();
        let issuer = Address::generate(&env);
        let allowed_asset = Address::generate(&env);
        let contract_id = env.register(RouteSealContract, (&issuer, &allowed_asset));
        let client = RouteSealContractClient::new(&env, &contract_id);

        assert_eq!(client.schema_version(), SCHEMA_VERSION);
        let config = client.get_config();
        assert_eq!(config.issuer, issuer);
        assert_eq!(config.allowed_asset, allowed_asset);
        assert_eq!(config.schema_version, SCHEMA_VERSION);
    }

    #[test]
    fn derive_mandate_id_is_deterministic_and_revision_sensitive() {
        let env = Env::default();
        let issuer = Address::generate(&env);
        let allowed_asset = Address::generate(&env);
        let contract_id = env.register(RouteSealContract, (&issuer, &allowed_asset));
        let buyer = Address::generate(&env);
        let merchant_id = BytesN::from_array(&env, &[0x11; 32]);
        let invoice_key = BytesN::from_array(&env, &[0x22; 32]);

        let (id_rev1_a, id_rev1_b, id_rev2) = env.as_contract(&contract_id, || {
            let a = derive_mandate_id(&env, &buyer, &merchant_id, &invoice_key, 1);
            let b = derive_mandate_id(&env, &buyer, &merchant_id, &invoice_key, 1);
            let c = derive_mandate_id(&env, &buyer, &merchant_id, &invoice_key, 2);
            (a, b, c)
        });

        assert_eq!(id_rev1_a, id_rev1_b);
        assert_ne!(id_rev1_a, id_rev2);
    }
}

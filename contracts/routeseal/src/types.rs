use soroban_sdk::{contracttype, xdr::ToXdr, Address, BytesN, Env, String};

pub const MANDATE_ID_DOMAIN: &str = "routeseal.mandate-id.v1";

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub enum DataKey {
    Config,
    PendingMerchant(BytesN<32>),
    Merchant(BytesN<32>),
    RouteProposal(BytesN<32>),
    Mandate(BytesN<32>),
    InvoiceIndex(Address, BytesN<32>, BytesN<32>),
    Receipt(BytesN<32>),
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Config {
    pub issuer: Address,
    pub allowed_asset: Address,
    pub schema_version: u32,
}

#[contracttype]
#[derive(Copy, Clone, Debug, Eq, PartialEq)]
#[repr(u32)]
pub enum MerchantStatus {
    Active = 1,
    Revoked = 2,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct PendingMerchantRegistration {
    pub merchant_id: BytesN<32>,
    pub admin: Address,
    pub initial_recipient: Address,
    pub identity_digest: BytesN<32>,
    pub proposed_by: Address,
    pub created_ledger: u32,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Merchant {
    pub merchant_id: BytesN<32>,
    pub issuer: Address,
    pub admin: Address,
    pub identity_digest: BytesN<32>,
    pub active_recipient: Address,
    pub route_version: u32,
    pub status: MerchantStatus,
    pub created_ledger: u32,
    pub updated_ledger: u32,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct RouteProposal {
    pub merchant_id: BytesN<32>,
    pub proposed_recipient: Address,
    pub proposal_nonce: u64,
    pub proposed_by: Address,
    pub created_ledger: u32,
}

#[contracttype]
#[derive(Copy, Clone, Debug, Eq, PartialEq)]
#[repr(u32)]
pub enum MandateStatus {
    Active = 1,
    Settled = 2,
    Cancelled = 3,
    Expired = 4,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Mandate {
    pub mandate_id: BytesN<32>,
    pub buyer: Address,
    pub merchant_id: BytesN<32>,
    pub invoice_key: BytesN<32>,
    pub invoice_digest: BytesN<32>,
    pub asset: Address,
    pub amount_atomic: i128,
    pub recipient: Address,
    pub route_version: u32,
    pub expires_at: u64,
    pub created_ledger: u32,
    pub created_at: u64,
    pub status: MandateStatus,
    pub settled_ledger: Option<u32>,
    pub settled_at: Option<u64>,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct InvoiceIndex {
    pub buyer: Address,
    pub merchant_id: BytesN<32>,
    pub invoice_key: BytesN<32>,
    pub active_mandate: Option<BytesN<32>>,
    pub settled_mandate: Option<BytesN<32>>,
    pub revision: u32,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct SettlementReceipt {
    pub mandate_id: BytesN<32>,
    pub merchant_id: BytesN<32>,
    pub invoice_digest: BytesN<32>,
    pub buyer: Address,
    pub recipient: Address,
    pub route_version: u32,
    pub asset: Address,
    pub amount_atomic: i128,
    pub settled_ledger: u32,
    pub settled_at: u64,
    pub issuer: Address,
    pub identity_digest_snapshot: BytesN<32>,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct MandateIdPreimage {
    pub domain: String,
    pub contract: Address,
    pub buyer: Address,
    pub merchant_id: BytesN<32>,
    pub invoice_key: BytesN<32>,
    pub revision: u32,
}

pub fn derive_mandate_id(
    env: &Env,
    buyer: &Address,
    merchant_id: &BytesN<32>,
    invoice_key: &BytesN<32>,
    revision: u32,
) -> BytesN<32> {
    let preimage = MandateIdPreimage {
        domain: String::from_str(env, MANDATE_ID_DOMAIN),
        contract: env.current_contract_address(),
        buyer: buyer.clone(),
        merchant_id: merchant_id.clone(),
        invoice_key: invoice_key.clone(),
        revision,
    };
    env.crypto().sha256(&preimage.to_xdr(env)).into()
}

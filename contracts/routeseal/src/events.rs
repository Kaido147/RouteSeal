use soroban_sdk::{contractevent, Address, BytesN};

#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct MerchantProposed {
    #[topic]
    pub merchant_id: BytesN<32>,
    #[topic]
    pub issuer: Address,
    #[topic]
    pub admin: Address,
    pub initial_recipient: Address,
    pub identity_digest: BytesN<32>,
}

#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct MerchantRegistered {
    #[topic]
    pub merchant_id: BytesN<32>,
    #[topic]
    pub issuer: Address,
    #[topic]
    pub admin: Address,
    pub recipient: Address,
    pub route_version: u32,
}

#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct MerchantRevoked {
    #[topic]
    pub merchant_id: BytesN<32>,
    #[topic]
    pub issuer: Address,
    pub ledger: u32,
}

#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct RouteProposed {
    #[topic]
    pub merchant_id: BytesN<32>,
    #[topic]
    pub proposed_by: Address,
    pub proposal_nonce: u64,
    pub proposed_recipient: Address,
}

#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct RouteActivated {
    #[topic]
    pub merchant_id: BytesN<32>,
    #[topic]
    pub issuer: Address,
    pub prior_version: u32,
    pub new_version: u32,
    pub new_recipient: Address,
}

#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct MandateCreated {
    #[topic]
    pub mandate_id: BytesN<32>,
    #[topic]
    pub buyer: Address,
    #[topic]
    pub merchant_id: BytesN<32>,
    pub invoice_key: BytesN<32>,
    pub invoice_digest: BytesN<32>,
    pub asset: Address,
    pub amount_atomic: i128,
    pub recipient: Address,
    pub route_version: u32,
    pub expires_at: u64,
}

#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct MandateCancelled {
    #[topic]
    pub mandate_id: BytesN<32>,
    #[topic]
    pub buyer: Address,
    pub merchant_id: BytesN<32>,
    pub invoice_key: BytesN<32>,
}

#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct MandateExpired {
    #[topic]
    pub mandate_id: BytesN<32>,
    pub merchant_id: BytesN<32>,
    pub invoice_key: BytesN<32>,
    pub expired_at_ledger: u32,
}

#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct MandateSettled {
    #[topic]
    pub mandate_id: BytesN<32>,
    #[topic]
    pub merchant_id: BytesN<32>,
    #[topic]
    pub buyer: Address,
    pub recipient: Address,
    pub asset: Address,
    pub amount_atomic: i128,
    pub route_version: u32,
    pub invoice_digest: BytesN<32>,
    pub settled_ledger: u32,
}

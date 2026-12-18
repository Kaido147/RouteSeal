//! Independent Rust canonicalization, binary framing, and SHA-256 digest library for RouteSeal.
//!
//! Kept outside `contracts/routeseal` (`#![no_std]`) so Unicode NFC tables and JSON serialization
//! never bloat the deployed Soroban Wasm binary.
//!
//! Identifier separation (`DEC-01`, `DEC-03`):
//! - `invoice_key`: locks `(buyer, merchant, invoice)` across route updates using `u32_be`
//!   length-prefixed binary framing (`routeseal.invoice-key.v1`).
//! - `invoice_digest`: commits to exact commercial and routing terms via RFC 8785 JCS
//!   (`routeseal.invoice-digest.v1`).
//! - `mandate_id`: distinct on-chain Soroban XDR hash (`DEC-01`), NOT derived here.

pub mod error;
pub mod invoice;
pub mod jcs;
pub mod normalize;

pub use error::CanonicalError;
pub use invoice::{
    compute_invoice_digest, compute_invoice_digest_hex, compute_invoice_key,
    compute_invoice_key_hex, decode_merchant_id, encode_invoice_digest_jcs,
    encode_invoice_key_preimage, validate_account_strkey, validate_amount_atomic,
    validate_contract_strkey, validate_expires_at, validate_network, validate_route_version,
    validate_schema, InvoiceDigestInput, InvoiceKeyInput, INVOICE_DIGEST_SCHEMA,
    INVOICE_KEY_DOMAIN, MAX_SAFE_JSON_INTEGER,
};
pub use jcs::{canonicalize_f64, canonicalize_jcs};
pub use normalize::{normalize_supplier_invoice_id, MAX_SUPPLIER_INVOICE_ID_BYTES};

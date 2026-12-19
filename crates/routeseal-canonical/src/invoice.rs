use serde::{Deserialize, Deserializer, Serialize};
use serde_json::{Map, Value};
use sha2::{Digest, Sha256};

use crate::error::CanonicalError;
use crate::jcs::canonicalize_jcs;
use crate::normalize::normalize_supplier_invoice_id;

/// Domain separation prefix for `invoice_key` binary framing (`u32_be(24) || UTF8(...)`).
pub const INVOICE_KEY_DOMAIN: &str = "routeseal.invoice-key.v1";

/// Fixed schema identifier included in the 11-key RFC 8785 JCS `invoice_digest` payload.
pub const INVOICE_DIGEST_SCHEMA: &str = "routeseal.invoice-digest.v1";

/// Maximum IEEE-754 / JavaScript safe integer (`2^53 - 1`), ensuring identical integer
/// representation across Rust and TypeScript JSON parsers.
pub const MAX_SAFE_JSON_INTEGER: u64 = 9_007_199_254_740_991;

/// Input fields for deriving `invoice_key` (`[u8; 32]`).
///
/// Intentionally excludes `asset_contract_id`, `recipient`, `route_version`, `amount_atomic`,
/// and `expires_at` so `invoice_key` locks `(buyer, merchant, invoice)` across route updates.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct InvoiceKeyInput {
    pub network: String,
    pub contract_id: String,
    pub buyer: String,
    pub merchant_id: String,
    pub supplier_invoice_id: String,
}

fn deserialize_present_schema<'de, D>(deserializer: D) -> Result<Option<String>, D::Error>
where
    D: Deserializer<'de>,
{
    String::deserialize(deserializer).map(Some)
}

/// Input fields for deriving `invoice_digest` (`[u8; 32]`) via RFC 8785 JCS.
///
/// Commits to the exact commercial and routing terms (`recipient`, `route_version`,
/// `amount_atomic`, `expires_at`, `asset_contract_id`, etc.) with
/// `schema = "routeseal.invoice-digest.v1"`.
///
/// When `schema` is `None` (or omitted during JSON deserialization), it defaults to
/// [`INVOICE_DIGEST_SCHEMA`]. When `Some(...)`, it is validated strictly inside
/// [`encode_invoice_digest_jcs`]. Explicit JSON `null` or non-string schema values
/// are rejected at deserialization.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct InvoiceDigestInput {
    #[serde(
        default,
        skip_serializing_if = "Option::is_none",
        deserialize_with = "deserialize_present_schema"
    )]
    pub schema: Option<String>,
    pub network: String,
    pub contract_id: String,
    pub asset_contract_id: String,
    pub buyer: String,
    pub recipient: String,
    pub merchant_id: String,
    pub supplier_invoice_id: String,
    pub amount_atomic: String,
    pub route_version: u32,
    pub expires_at: u64,
}

impl InvoiceDigestInput {
    /// Projects this digest input down to its corresponding `InvoiceKeyInput`,
    /// omitting route- and term-specific fields.
    pub fn to_invoice_key_input(&self) -> InvoiceKeyInput {
        InvoiceKeyInput {
            network: self.network.clone(),
            contract_id: self.contract_id.clone(),
            buyer: self.buyer.clone(),
            merchant_id: self.merchant_id.clone(),
            supplier_invoice_id: self.supplier_invoice_id.clone(),
        }
    }
}

impl From<&InvoiceDigestInput> for InvoiceKeyInput {
    fn from(input: &InvoiceDigestInput) -> Self {
        input.to_invoice_key_input()
    }
}

/// Validates that `schema` equals `"routeseal.invoice-digest.v1"`.
pub fn validate_schema(schema: &str) -> Result<(), CanonicalError> {
    if schema == INVOICE_DIGEST_SCHEMA {
        Ok(())
    } else {
        Err(CanonicalError::InvalidSchema)
    }
}

/// Validates a non-empty network passphrase.
pub fn validate_network(network: &str) -> Result<(), CanonicalError> {
    if network.is_empty() {
        Err(CanonicalError::EmptyNetwork)
    } else {
        Ok(())
    }
}

/// Validates an uppercase ASCII Stellar Contract StrKey (`^C[A-Z2-7]{55}$`).
pub fn validate_contract_strkey(value: &str, field: &'static str) -> Result<(), CanonicalError> {
    if is_valid_strkey(value, b'C') {
        Ok(())
    } else {
        Err(CanonicalError::InvalidContractStrKey { field })
    }
}

/// Validates an uppercase ASCII Stellar Account StrKey (`^G[A-Z2-7]{55}$`).
pub fn validate_account_strkey(value: &str, field: &'static str) -> Result<(), CanonicalError> {
    if is_valid_strkey(value, b'G') {
        Ok(())
    } else {
        Err(CanonicalError::InvalidAccountStrKey { field })
    }
}

fn is_valid_strkey(value: &str, prefix: u8) -> bool {
    let bytes = value.as_bytes();
    if bytes.len() != 56 || bytes[0] != prefix {
        return false;
    }
    bytes[1..]
        .iter()
        .all(|&b| matches!(b, b'A'..=b'Z' | b'2'..=b'7'))
}

/// Validates a 64-character lowercase hex `merchantId` (`^[0-9a-f]{64}$`) and decodes it to 32 raw bytes.
pub fn decode_merchant_id(merchant_id: &str) -> Result<[u8; 32], CanonicalError> {
    let bytes = merchant_id.as_bytes();
    if bytes.len() != 64
        || !bytes
            .iter()
            .all(|&b| matches!(b, b'0'..=b'9' | b'a'..=b'f'))
    {
        return Err(CanonicalError::InvalidMerchantId);
    }
    let mut out = [0u8; 32];
    hex::decode_to_slice(merchant_id, &mut out).map_err(|_| CanonicalError::InvalidMerchantId)?;
    Ok(out)
}

/// Validates a base-10 positive integer string matching `^[1-9][0-9]{0,37}$`.
pub fn validate_amount_atomic(amount_atomic: &str) -> Result<(), CanonicalError> {
    let bytes = amount_atomic.as_bytes();
    if bytes.is_empty() || bytes.len() > 38 {
        return Err(CanonicalError::InvalidAmountAtomic);
    }
    if !matches!(bytes[0], b'1'..=b'9') {
        return Err(CanonicalError::InvalidAmountAtomic);
    }
    if !bytes[1..].iter().all(u8::is_ascii_digit) {
        return Err(CanonicalError::InvalidAmountAtomic);
    }
    Ok(())
}

/// Validates `routeVersion >= 1`.
pub fn validate_route_version(route_version: u32) -> Result<(), CanonicalError> {
    if route_version >= 1 {
        Ok(())
    } else {
        Err(CanonicalError::InvalidRouteVersion)
    }
}

/// Validates `expiresAt <= MAX_SAFE_JSON_INTEGER` (`9_007_199_254_740_991`).
pub fn validate_expires_at(expires_at: u64) -> Result<(), CanonicalError> {
    if expires_at <= MAX_SAFE_JSON_INTEGER {
        Ok(())
    } else {
        Err(CanonicalError::InvalidExpiresAt { value: expires_at })
    }
}

fn push_length_prefixed(
    buf: &mut Vec<u8>,
    field: &'static str,
    bytes: &[u8],
) -> Result<(), CanonicalError> {
    let len = u32::try_from(bytes.len()).map_err(|_| CanonicalError::FieldTooLarge {
        field,
        byte_len: bytes.len(),
    })?;
    buf.extend_from_slice(&len.to_be_bytes());
    buf.extend_from_slice(bytes);
    Ok(())
}

/// Encodes the exact `u32_be` length-prefixed binary preimage for `invoice_key`:
///
/// ```text
/// u32_be(24)               || UTF8("routeseal.invoice-key.v1")
/// || u32_be(len(network))     || UTF8(network)
/// || u32_be(len(contract_id)) || UTF8(contract_id)
/// || u32_be(len(buyer))       || UTF8(buyer)
/// || u32_be(32)               || raw_32_bytes(merchant_id)
/// || u32_be(len(norm_inv_id)) || UTF8(normalized_supplier_invoice_id)
/// ```
pub fn encode_invoice_key_preimage(input: &InvoiceKeyInput) -> Result<Vec<u8>, CanonicalError> {
    validate_network(&input.network)?;
    validate_contract_strkey(&input.contract_id, "contractId")?;
    validate_account_strkey(&input.buyer, "buyer")?;
    let merchant_raw = decode_merchant_id(&input.merchant_id)?;
    let normalized_invoice_id = normalize_supplier_invoice_id(&input.supplier_invoice_id)?;

    let total_len = (4 + INVOICE_KEY_DOMAIN.len())
        + (4 + input.network.len())
        + (4 + input.contract_id.len())
        + (4 + input.buyer.len())
        + (4 + merchant_raw.len())
        + (4 + normalized_invoice_id.len());
    let mut preimage = Vec::with_capacity(total_len);

    push_length_prefixed(&mut preimage, "domain", INVOICE_KEY_DOMAIN.as_bytes())?;
    push_length_prefixed(&mut preimage, "network", input.network.as_bytes())?;
    push_length_prefixed(&mut preimage, "contractId", input.contract_id.as_bytes())?;
    push_length_prefixed(&mut preimage, "buyer", input.buyer.as_bytes())?;
    push_length_prefixed(&mut preimage, "merchantId", &merchant_raw)?;
    push_length_prefixed(
        &mut preimage,
        "supplierInvoiceId",
        normalized_invoice_id.as_bytes(),
    )?;

    Ok(preimage)
}

/// Computes `invoice_key = SHA-256(encode_invoice_key_preimage(input))`.
pub fn compute_invoice_key(input: &InvoiceKeyInput) -> Result<[u8; 32], CanonicalError> {
    let preimage = encode_invoice_key_preimage(input)?;
    Ok(sha256_bytes(&preimage))
}

/// Computes `invoice_key` and returns it as a 64-character lowercase hex string.
pub fn compute_invoice_key_hex(input: &InvoiceKeyInput) -> Result<String, CanonicalError> {
    Ok(hex::encode(compute_invoice_key(input)?))
}

/// Validates all fields (including optional `schema`), normalizes `supplierInvoiceId`,
/// and returns the canonical 11-key RFC 8785 JCS UTF-8 string for `invoice_digest`.
pub fn encode_invoice_digest_jcs(input: &InvoiceDigestInput) -> Result<String, CanonicalError> {
    let schema = match input.schema.as_deref() {
        Some(schema) => {
            validate_schema(schema)?;
            schema
        }
        None => INVOICE_DIGEST_SCHEMA,
    };
    validate_network(&input.network)?;
    validate_contract_strkey(&input.contract_id, "contractId")?;
    validate_contract_strkey(&input.asset_contract_id, "assetContractId")?;
    validate_account_strkey(&input.buyer, "buyer")?;
    validate_account_strkey(&input.recipient, "recipient")?;
    let _ = decode_merchant_id(&input.merchant_id)?;
    let normalized_invoice_id = normalize_supplier_invoice_id(&input.supplier_invoice_id)?;
    validate_amount_atomic(&input.amount_atomic)?;
    validate_route_version(input.route_version)?;
    validate_expires_at(input.expires_at)?;

    let mut obj = Map::with_capacity(11);
    obj.insert(
        "amountAtomic".to_owned(),
        Value::String(input.amount_atomic.clone()),
    );
    obj.insert(
        "assetContractId".to_owned(),
        Value::String(input.asset_contract_id.clone()),
    );
    obj.insert("buyer".to_owned(), Value::String(input.buyer.clone()));
    obj.insert(
        "contractId".to_owned(),
        Value::String(input.contract_id.clone()),
    );
    obj.insert("expiresAt".to_owned(), Value::from(input.expires_at));
    obj.insert(
        "merchantId".to_owned(),
        Value::String(input.merchant_id.clone()),
    );
    obj.insert("network".to_owned(), Value::String(input.network.clone()));
    obj.insert(
        "recipient".to_owned(),
        Value::String(input.recipient.clone()),
    );
    obj.insert("routeVersion".to_owned(), Value::from(input.route_version));
    obj.insert("schema".to_owned(), Value::String(schema.to_owned()));
    obj.insert(
        "supplierInvoiceId".to_owned(),
        Value::String(normalized_invoice_id),
    );

    canonicalize_jcs(&Value::Object(obj))
}

/// Computes `invoice_digest = SHA-256(UTF8(encode_invoice_digest_jcs(input)))`.
pub fn compute_invoice_digest(input: &InvoiceDigestInput) -> Result<[u8; 32], CanonicalError> {
    let jcs = encode_invoice_digest_jcs(input)?;
    Ok(sha256_bytes(jcs.as_bytes()))
}

/// Computes `invoice_digest` and returns it as a 64-character lowercase hex string.
pub fn compute_invoice_digest_hex(input: &InvoiceDigestInput) -> Result<String, CanonicalError> {
    Ok(hex::encode(compute_invoice_digest(input)?))
}

fn sha256_bytes(data: &[u8]) -> [u8; 32] {
    let mut hasher = Sha256::new();
    hasher.update(data);
    let digest = hasher.finalize();
    let mut out = [0u8; 32];
    out.copy_from_slice(&digest);
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    const TESTNET: &str = "Test SDF Network ; September 2015";
    const CONTRACT_ID: &str = "CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC";
    const ASSET_ID: &str = "CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA";
    const BUYER: &str = "GAAZI4TCR3TY5OJHCTJC2A4QSY6CJWJH5IAJTGKIN2ER7LBNVKOCCWN7";
    const RECIPIENT_V1: &str = "GBRPYHIL2CI3FNQ4BXLFMNDLFJUNPU2HY3ZMFSHONUCEOASW7QC7OX2H";
    const RECIPIENT_V2: &str = "GC2BKLYT45TG7A2J6J5V2W4A773L4S3U6U3W4A773L4S3U6U3W4A773L";
    const MERCHANT_ID: &str = "0102030405060708090a0b0c0d0e0f101112131415161718191a1b1c1d1e1f20";

    fn sample_digest_input() -> InvoiceDigestInput {
        InvoiceDigestInput {
            schema: None,
            network: TESTNET.to_owned(),
            contract_id: CONTRACT_ID.to_owned(),
            asset_contract_id: ASSET_ID.to_owned(),
            buyer: BUYER.to_owned(),
            recipient: RECIPIENT_V1.to_owned(),
            merchant_id: MERCHANT_ID.to_owned(),
            supplier_invoice_id: "  inv-2026-0042  ".to_owned(),
            amount_atomic: "1250000000".to_owned(),
            route_version: 1,
            expires_at: 1_797_724_800,
        }
    }

    #[test]
    fn invoice_key_preimage_uses_exact_u32_be_framing_and_raw_merchant_bytes() {
        let input = sample_digest_input().to_invoice_key_input();
        let preimage = encode_invoice_key_preimage(&input).unwrap();

        let mut expected = Vec::new();
        expected.extend_from_slice(&24u32.to_be_bytes());
        expected.extend_from_slice(b"routeseal.invoice-key.v1");
        expected.extend_from_slice(&(TESTNET.len() as u32).to_be_bytes());
        expected.extend_from_slice(TESTNET.as_bytes());
        expected.extend_from_slice(&(CONTRACT_ID.len() as u32).to_be_bytes());
        expected.extend_from_slice(CONTRACT_ID.as_bytes());
        expected.extend_from_slice(&(BUYER.len() as u32).to_be_bytes());
        expected.extend_from_slice(BUYER.as_bytes());
        expected.extend_from_slice(&32u32.to_be_bytes());
        expected.extend_from_slice(&hex::decode(MERCHANT_ID).unwrap());
        expected.extend_from_slice(&13u32.to_be_bytes());
        expected.extend_from_slice(b"INV-2026-0042");

        assert_eq!(preimage, expected);
        assert!(hex::encode(&preimage)
            .starts_with("00000018726f7574657365616c2e696e766f6963652d6b65792e7631"));
    }

    #[test]
    fn invoice_key_resists_boundary_collisions() {
        // Attempting to shift bytes across variable-length fields (`network` and `supplier_invoice_id`)
        // cannot produce identical length-prefixed preimages.
        let mut a = sample_digest_input().to_invoice_key_input();
        a.network = "NET-A".to_owned();
        a.supplier_invoice_id = "BC".to_owned();

        let mut b = sample_digest_input().to_invoice_key_input();
        b.network = "NET-AB".to_owned();
        b.supplier_invoice_id = "C".to_owned();

        assert_ne!(
            encode_invoice_key_preimage(&a).unwrap(),
            encode_invoice_key_preimage(&b).unwrap()
        );
        assert_ne!(
            compute_invoice_key(&a).unwrap(),
            compute_invoice_key(&b).unwrap()
        );

        // Even injecting a fake u32_be length prefix into `network` cannot collide with another invoice.
        let mut c = sample_digest_input().to_invoice_key_input();
        c.network = format!("{TESTNET}\x00\x00\x00\x01A");
        c.supplier_invoice_id = "B".to_owned();

        let mut d = sample_digest_input().to_invoice_key_input();
        d.network = TESTNET.to_owned();
        d.supplier_invoice_id = "AB".to_owned();

        assert_ne!(
            compute_invoice_key(&c).unwrap(),
            compute_invoice_key(&d).unwrap()
        );
    }

    #[test]
    fn route_and_term_updates_preserve_invoice_key_but_change_invoice_digest() {
        let v1 = sample_digest_input();
        let mut v2 = v1.clone();
        v2.recipient = RECIPIENT_V2.to_owned();
        v2.route_version = 2;
        v2.amount_atomic = "2500000000".to_owned();
        v2.expires_at = 1_797_811_200;
        v2.asset_contract_id = CONTRACT_ID.to_owned();

        assert_eq!(
            compute_invoice_key(&v1.to_invoice_key_input()).unwrap(),
            compute_invoice_key(&v2.to_invoice_key_input()).unwrap()
        );
        assert_ne!(
            compute_invoice_digest(&v1).unwrap(),
            compute_invoice_digest(&v2).unwrap()
        );
    }

    #[test]
    fn domain_network_contract_buyer_merchant_separation() {
        let base = sample_digest_input();
        let base_key = compute_invoice_key(&base.to_invoice_key_input()).unwrap();
        let base_digest = compute_invoice_digest(&base).unwrap();

        let mut diff_network = base.clone();
        diff_network.network = "Public Global Stellar Network ; September 2015".to_owned();
        assert_ne!(
            compute_invoice_key(&diff_network.to_invoice_key_input()).unwrap(),
            base_key
        );
        assert_ne!(compute_invoice_digest(&diff_network).unwrap(), base_digest);

        let mut diff_contract = base.clone();
        diff_contract.contract_id = ASSET_ID.to_owned();
        assert_ne!(
            compute_invoice_key(&diff_contract.to_invoice_key_input()).unwrap(),
            base_key
        );
        assert_ne!(compute_invoice_digest(&diff_contract).unwrap(), base_digest);

        let mut diff_buyer = base.clone();
        diff_buyer.buyer = RECIPIENT_V1.to_owned();
        assert_ne!(
            compute_invoice_key(&diff_buyer.to_invoice_key_input()).unwrap(),
            base_key
        );
        assert_ne!(compute_invoice_digest(&diff_buyer).unwrap(), base_digest);

        let mut diff_merchant = base.clone();
        diff_merchant.merchant_id =
            "ffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffff".to_owned();
        assert_ne!(
            compute_invoice_key(&diff_merchant.to_invoice_key_input()).unwrap(),
            base_key
        );
        assert_ne!(compute_invoice_digest(&diff_merchant).unwrap(), base_digest);
    }

    #[test]
    fn encode_invoice_digest_jcs_emits_exact_11_sorted_keys() {
        let input = sample_digest_input();
        let jcs = encode_invoice_digest_jcs(&input).unwrap();
        let expected = format!(
            "{{\"amountAtomic\":\"1250000000\",\"assetContractId\":\"{ASSET_ID}\",\"buyer\":\"{BUYER}\",\"contractId\":\"{CONTRACT_ID}\",\"expiresAt\":1797724800,\"merchantId\":\"{MERCHANT_ID}\",\"network\":\"{TESTNET}\",\"recipient\":\"{RECIPIENT_V1}\",\"routeVersion\":1,\"schema\":\"routeseal.invoice-digest.v1\",\"supplierInvoiceId\":\"INV-2026-0042\"}}"
        );
        assert_eq!(jcs, expected);
    }

    #[test]
    fn validates_all_input_fields_strictly() {
        // Network
        let mut bad = sample_digest_input();
        bad.network = String::new();
        assert_eq!(
            encode_invoice_digest_jcs(&bad),
            Err(CanonicalError::EmptyNetwork)
        );

        // Contract StrKey: wrong prefix, wrong length, invalid base32 char '1', lowercase
        for bad_contract in [
            BUYER.to_owned(),
            "CABC".to_owned(),
            format!("C{}", "1".repeat(55)),
            CONTRACT_ID.to_lowercase(),
        ] {
            let mut x = sample_digest_input();
            x.contract_id = bad_contract.clone();
            assert_eq!(
                encode_invoice_digest_jcs(&x),
                Err(CanonicalError::InvalidContractStrKey {
                    field: "contractId"
                })
            );

            let mut y = sample_digest_input();
            y.asset_contract_id = bad_contract;
            assert_eq!(
                encode_invoice_digest_jcs(&y),
                Err(CanonicalError::InvalidContractStrKey {
                    field: "assetContractId"
                })
            );
        }

        // Account StrKey: wrong prefix, wrong length, invalid base32 char '0', lowercase
        for bad_acct in [
            CONTRACT_ID.to_owned(),
            "GABC".to_owned(),
            format!("G{}", "0".repeat(55)),
            BUYER.to_lowercase(),
        ] {
            let mut x = sample_digest_input();
            x.buyer = bad_acct.clone();
            assert_eq!(
                encode_invoice_digest_jcs(&x),
                Err(CanonicalError::InvalidAccountStrKey { field: "buyer" })
            );

            let mut y = sample_digest_input();
            y.recipient = bad_acct;
            assert_eq!(
                encode_invoice_digest_jcs(&y),
                Err(CanonicalError::InvalidAccountStrKey { field: "recipient" })
            );
        }

        // merchant_id: uppercase hex, short, non-hex
        for bad_mid in [
            MERCHANT_ID.to_uppercase(),
            "0102".to_owned(),
            "z".repeat(64),
        ] {
            let mut x = sample_digest_input();
            x.merchant_id = bad_mid;
            assert_eq!(
                encode_invoice_digest_jcs(&x),
                Err(CanonicalError::InvalidMerchantId)
            );
        }

        // amount_atomic: empty, zero, leading zero, negative, decimal, 39 digits
        for bad_amt in [
            "".to_owned(),
            "0".to_owned(),
            "01".to_owned(),
            "-1".to_owned(),
            "+1".to_owned(),
            "1.0".to_owned(),
            "1 0".to_owned(),
            "9".repeat(39),
        ] {
            let mut x = sample_digest_input();
            x.amount_atomic = bad_amt;
            assert_eq!(
                encode_invoice_digest_jcs(&x),
                Err(CanonicalError::InvalidAmountAtomic)
            );
        }
        // Valid boundaries: "1" and 38 digits
        let mut ok_min = sample_digest_input();
        ok_min.amount_atomic = "1".to_owned();
        assert!(encode_invoice_digest_jcs(&ok_min).is_ok());
        let mut ok_max = sample_digest_input();
        ok_max.amount_atomic = "9".repeat(38);
        assert!(encode_invoice_digest_jcs(&ok_max).is_ok());

        // route_version == 0
        let mut bad_rv = sample_digest_input();
        bad_rv.route_version = 0;
        assert_eq!(
            encode_invoice_digest_jcs(&bad_rv),
            Err(CanonicalError::InvalidRouteVersion)
        );

        // expires_at boundary
        let mut ok_exp = sample_digest_input();
        ok_exp.expires_at = MAX_SAFE_JSON_INTEGER;
        assert!(encode_invoice_digest_jcs(&ok_exp).is_ok());

        let mut bad_exp = sample_digest_input();
        bad_exp.expires_at = MAX_SAFE_JSON_INTEGER + 1;
        assert_eq!(
            encode_invoice_digest_jcs(&bad_exp),
            Err(CanonicalError::InvalidExpiresAt {
                value: MAX_SAFE_JSON_INTEGER + 1
            })
        );

        // schema helper & library-boundary validation
        assert!(validate_schema(INVOICE_DIGEST_SCHEMA).is_ok());
        assert_eq!(
            validate_schema("routeseal.invoice-digest.v2"),
            Err(CanonicalError::InvalidSchema)
        );
    }

    #[test]
    fn enforces_schema_validation_at_digest_boundary_and_serde_deserialization() {
        let omitted = sample_digest_input();
        let mut explicit_v1 = omitted.clone();
        explicit_v1.schema = Some(INVOICE_DIGEST_SCHEMA.to_owned());

        assert_eq!(
            encode_invoice_digest_jcs(&omitted).unwrap(),
            encode_invoice_digest_jcs(&explicit_v1).unwrap()
        );
        assert_eq!(
            compute_invoice_digest(&omitted).unwrap(),
            compute_invoice_digest(&explicit_v1).unwrap()
        );
        assert_eq!(
            compute_invoice_digest_hex(&omitted).unwrap(),
            compute_invoice_digest_hex(&explicit_v1).unwrap()
        );

        for bad_schema in [
            "",
            "routeseal.invoice-digest.v2",
            " routeseal.invoice-digest.v1 ",
        ] {
            let mut invalid = sample_digest_input();
            invalid.schema = Some(bad_schema.to_owned());
            assert_eq!(
                encode_invoice_digest_jcs(&invalid),
                Err(CanonicalError::InvalidSchema)
            );
            assert_eq!(
                compute_invoice_digest(&invalid),
                Err(CanonicalError::InvalidSchema)
            );
            assert_eq!(
                compute_invoice_digest_hex(&invalid),
                Err(CanonicalError::InvalidSchema)
            );
        }

        // Omitted schema in JSON deserializes to None and round-trips cleanly
        let base_json = serde_json::to_value(&omitted).unwrap();
        assert!(base_json.get("schema").is_none());
        let round_trip: InvoiceDigestInput = serde_json::from_value(base_json.clone()).unwrap();
        assert_eq!(round_trip.schema, None);

        // Non-string JSON schema values (including explicit null) are rejected by serde
        for bad_json_schema in [
            Value::Null,
            serde_json::json!(123),
            serde_json::json!(true),
            serde_json::json!({}),
        ] {
            let mut bad_obj = base_json.as_object().unwrap().clone();
            bad_obj.insert("schema".to_owned(), bad_json_schema);
            let res: Result<InvoiceDigestInput, _> = serde_json::from_value(Value::Object(bad_obj));
            assert!(res.is_err());
        }
    }
}

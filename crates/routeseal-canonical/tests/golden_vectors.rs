use std::collections::HashMap;
use std::path::Path;

use routeseal_canonical::{
    canonicalize_f64, canonicalize_jcs, compute_invoice_digest, compute_invoice_digest_hex,
    compute_invoice_key, compute_invoice_key_hex, encode_invoice_digest_jcs,
    encode_invoice_key_preimage, normalize_supplier_invoice_id, CanonicalError, InvoiceDigestInput,
    InvoiceKeyInput, INVOICE_DIGEST_SCHEMA, INVOICE_KEY_DOMAIN, MAX_SAFE_JSON_INTEGER,
    MAX_SUPPLIER_INVOICE_ID_BYTES,
};
use serde_json::{json, Value};

#[derive(Debug, Clone)]
struct ComputedVector {
    normalized_supplier_invoice_id: String,
    invoice_key_hex: String,
    invoice_digest_hex: String,
}

fn require_str<'a>(obj: &'a Value, keys: &[&str], ctx: &str) -> &'a str {
    for key in keys {
        if let Some(val) = obj.get(*key).and_then(Value::as_str) {
            return val;
        }
    }
    panic!("{ctx}: missing required string field (tried {keys:?}) in {obj}");
}

fn require_u64(obj: &Value, keys: &[&str], ctx: &str) -> u64 {
    for key in keys {
        if let Some(val) = obj.get(*key).and_then(Value::as_u64) {
            return val;
        }
    }
    panic!("{ctx}: missing required u64 field (tried {keys:?}) in {obj}");
}

fn optional_bool(obj: &Value, keys: &[&str]) -> Option<bool> {
    for key in keys {
        if let Some(val) = obj.get(*key).and_then(Value::as_bool) {
            return Some(val);
        }
    }
    None
}

fn extract_digest_input(entry: &Value, id: &str) -> InvoiceDigestInput {
    // Support `input`, `rawInput.payload`, `rawInput`, or `payload` containers.
    let raw_input = entry.get("rawInput");
    let container = entry
        .get("input")
        .or_else(|| raw_input.and_then(|r| r.get("payload")))
        .or(raw_input)
        .or_else(|| entry.get("payload"))
        .unwrap_or_else(|| panic!("validVectors[{id}]: missing input/rawInput/payload object"));

    let schema = match container.get("schema") {
        Some(Value::String(s)) => Some(s.clone()),
        Some(other) => panic!("validVectors[{id}]: schema must be a string, got {other}"),
        None => None,
    };

    // Prefer explicit raw supplierInvoiceId if provided alongside payload.
    let supplier_invoice_id = raw_input
        .and_then(|r| r.get("supplierInvoiceIdRaw").and_then(Value::as_str))
        .or_else(|| entry.get("supplierInvoiceIdRaw").and_then(Value::as_str))
        .or_else(|| {
            container
                .get("supplierInvoiceIdRaw")
                .and_then(Value::as_str)
        })
        .or_else(|| container.get("supplierInvoiceId").and_then(Value::as_str))
        .unwrap_or_else(|| panic!("validVectors[{id}]: missing supplierInvoiceId in {entry}"));

    let route_version_u64 = require_u64(
        container,
        &["routeVersion", "route_version"],
        &format!("validVectors[{id}]"),
    );
    let route_version = u32::try_from(route_version_u64).unwrap_or_else(|_| {
        panic!("validVectors[{id}]: routeVersion {route_version_u64} exceeds u32")
    });

    InvoiceDigestInput {
        schema,
        network: require_str(container, &["network"], &format!("validVectors[{id}]")).to_owned(),
        contract_id: require_str(
            container,
            &["contractId", "contract_id"],
            &format!("validVectors[{id}]"),
        )
        .to_owned(),
        asset_contract_id: require_str(
            container,
            &["assetContractId", "asset_contract_id"],
            &format!("validVectors[{id}]"),
        )
        .to_owned(),
        buyer: require_str(container, &["buyer"], &format!("validVectors[{id}]")).to_owned(),
        recipient: require_str(container, &["recipient"], &format!("validVectors[{id}]"))
            .to_owned(),
        merchant_id: require_str(
            container,
            &["merchantId", "merchant_id"],
            &format!("validVectors[{id}]"),
        )
        .to_owned(),
        supplier_invoice_id: supplier_invoice_id.to_owned(),
        amount_atomic: require_str(
            container,
            &["amountAtomic", "amount_atomic"],
            &format!("validVectors[{id}]"),
        )
        .to_owned(),
        route_version,
        expires_at: require_u64(
            container,
            &["expiresAt", "expires_at"],
            &format!("validVectors[{id}]"),
        ),
    }
}

fn assert_expected_invoice_id_error(id: &str, expected_error: &str, actual: &CanonicalError) {
    let norm: String = expected_error
        .chars()
        .filter(|c| c.is_ascii_alphanumeric())
        .map(|c| c.to_ascii_lowercase())
        .collect();

    if norm.contains("empty") {
        assert!(
            matches!(actual, CanonicalError::EmptyInvoiceId),
            "invalidSupplierInvoiceIdVectors[{id}]: expected EmptyInvoiceId (from '{expected_error}'), got {actual:?}"
        );
    } else if norm.contains("oversiz")
        || norm.contains("toolong")
        || norm.contains("exceed")
        || norm.contains("maxbytes")
        || norm.contains("maxlength")
        || norm.contains("length")
    {
        assert!(
            matches!(actual, CanonicalError::OversizedInvoiceId { .. }),
            "invalidSupplierInvoiceIdVectors[{id}]: expected OversizedInvoiceId (from '{expected_error}'), got {actual:?}"
        );
    } else if norm.contains("control") || norm.contains("ctrl") || norm.contains("forbidden") {
        assert!(
            matches!(actual, CanonicalError::ForbiddenControlChar { .. }),
            "invalidSupplierInvoiceIdVectors[{id}]: expected ForbiddenControlChar (from '{expected_error}'), got {actual:?}"
        );
    } else {
        panic!(
            "invalidSupplierInvoiceIdVectors[{id}]: unrecognized expectedError '{expected_error}' (actual error: {actual:?})"
        );
    }
}

fn verify_golden_vector_document(doc: &Value) {
    let spec_version = require_str(doc, &["specVersion"], "root");
    assert!(
        !spec_version.is_empty(),
        "root.specVersion must not be empty"
    );

    let algorithms = doc
        .get("algorithms")
        .and_then(Value::as_object)
        .expect("root.algorithms must be an object");
    assert!(!algorithms.is_empty(), "root.algorithms must not be empty");
    if let Some(hash_alg) = algorithms.get("hash").and_then(Value::as_str) {
        assert_eq!(hash_alg, "SHA-256", "unexpected hash algorithm");
    }

    // 1. Validate every `validVectors` entry
    let valid_vectors = doc
        .get("validVectors")
        .and_then(Value::as_array)
        .expect("root.validVectors must be an array");
    assert!(
        !valid_vectors.is_empty(),
        "root.validVectors must not be empty"
    );

    let mut computed_by_id: HashMap<String, ComputedVector> =
        HashMap::with_capacity(valid_vectors.len());

    for (idx, entry) in valid_vectors.iter().enumerate() {
        let id = entry
            .get("id")
            .and_then(Value::as_str)
            .map(ToOwned::to_owned)
            .unwrap_or_else(|| format!("index-{idx}"));

        let digest_input = extract_digest_input(entry, &id);
        let key_input = digest_input.to_invoice_key_input();

        let expected_norm = entry
            .get("expectedNormalizedSupplierInvoiceId")
            .and_then(Value::as_str)
            .or_else(|| {
                entry
                    .get("rawInput")
                    .and_then(|r| r.get("normalizedSupplierInvoiceId"))
                    .and_then(Value::as_str)
            })
            .unwrap_or_else(|| {
                panic!(
                    "validVectors[{id}]: missing expectedNormalizedSupplierInvoiceId or rawInput.normalizedSupplierInvoiceId"
                )
            });
        let expected_preimage_hex = require_str(
            entry,
            &["expectedInvoiceKeyPreimageHex"],
            &format!("validVectors[{id}]"),
        );
        let expected_key_hex = require_str(
            entry,
            &["expectedInvoiceKeyHex"],
            &format!("validVectors[{id}]"),
        );
        let expected_jcs = require_str(
            entry,
            &["expectedCanonicalJcsUtf8"],
            &format!("validVectors[{id}]"),
        );
        let expected_digest_hex = require_str(
            entry,
            &["expectedInvoiceDigestHex"],
            &format!("validVectors[{id}]"),
        );

        let actual_norm = normalize_supplier_invoice_id(&digest_input.supplier_invoice_id)
            .unwrap_or_else(|e| panic!("validVectors[{id}]: normalization failed: {e}"));
        assert_eq!(
            actual_norm, expected_norm,
            "validVectors[{id}]: normalized supplierInvoiceId mismatch"
        );

        let actual_preimage_hex = hex::encode(
            encode_invoice_key_preimage(&key_input)
                .unwrap_or_else(|e| panic!("validVectors[{id}]: preimage encoding failed: {e}")),
        );
        assert_eq!(
            actual_preimage_hex, expected_preimage_hex,
            "validVectors[{id}]: invoice_key preimage hex mismatch"
        );

        let actual_key_hex = compute_invoice_key_hex(&key_input)
            .unwrap_or_else(|e| panic!("validVectors[{id}]: invoice_key computation failed: {e}"));
        assert_eq!(
            actual_key_hex, expected_key_hex,
            "validVectors[{id}]: invoice_key hex mismatch"
        );

        let actual_jcs = encode_invoice_digest_jcs(&digest_input)
            .unwrap_or_else(|e| panic!("validVectors[{id}]: JCS encoding failed: {e}"));
        assert_eq!(
            actual_jcs, expected_jcs,
            "validVectors[{id}]: canonical JCS UTF-8 mismatch"
        );

        let actual_digest_hex = compute_invoice_digest_hex(&digest_input).unwrap_or_else(|e| {
            panic!("validVectors[{id}]: invoice_digest computation failed: {e}")
        });
        assert_eq!(
            actual_digest_hex, expected_digest_hex,
            "validVectors[{id}]: invoice_digest hex mismatch"
        );

        let prev = computed_by_id.insert(
            id.clone(),
            ComputedVector {
                normalized_supplier_invoice_id: actual_norm,
                invoice_key_hex: actual_key_hex,
                invoice_digest_hex: actual_digest_hex,
            },
        );
        assert!(prev.is_none(), "duplicate validVectors id '{id}'");
    }

    // 2. Validate every `invalidSupplierInvoiceIdVectors` entry
    let invalid_vectors = doc
        .get("invalidSupplierInvoiceIdVectors")
        .and_then(Value::as_array)
        .expect("root.invalidSupplierInvoiceIdVectors must be an array");
    assert!(
        !invalid_vectors.is_empty(),
        "root.invalidSupplierInvoiceIdVectors must not be empty"
    );

    for (idx, entry) in invalid_vectors.iter().enumerate() {
        let id = entry
            .get("id")
            .and_then(Value::as_str)
            .map(ToOwned::to_owned)
            .unwrap_or_else(|| format!("index-{idx}"));
        let raw = require_str(
            entry,
            &[
                "rawSupplierInvoiceId",
                "supplierInvoiceIdRaw",
                "supplierInvoiceId",
                "input",
                "raw",
            ],
            &format!("invalidSupplierInvoiceIdVectors[{id}]"),
        );
        let expected_error = require_str(
            entry,
            &["expectedError", "expectedErrorCode"],
            &format!("invalidSupplierInvoiceIdVectors[{id}]"),
        );

        let err = match normalize_supplier_invoice_id(raw) {
            Ok(val) => panic!(
                "invalidSupplierInvoiceIdVectors[{id}]: expected error '{expected_error}' for input {raw:?}, but normalization succeeded with {val:?}"
            ),
            Err(err) => err,
        };
        assert_expected_invoice_id_error(&id, expected_error, &err);
    }

    // 3. Validate every `equivalencePairs` entry
    let equivalence_pairs = doc
        .get("equivalencePairs")
        .and_then(Value::as_array)
        .expect("root.equivalencePairs must be an array");
    assert!(
        !equivalence_pairs.is_empty(),
        "root.equivalencePairs must not be empty"
    );

    for (idx, pair) in equivalence_pairs.iter().enumerate() {
        let pair_id = pair
            .get("id")
            .and_then(Value::as_str)
            .map(ToOwned::to_owned)
            .unwrap_or_else(|| format!("index-{idx}"));

        let left_ref = pair
            .get("leftVectorId")
            .or_else(|| pair.get("leftId"))
            .or_else(|| pair.get("vectorA"))
            .or_else(|| pair.get("firstId"))
            .or_else(|| pair.get("idA"))
            .or_else(|| pair.get("left"))
            .or_else(|| pair.get("a"))
            .and_then(Value::as_str);
        let right_ref = pair
            .get("rightVectorId")
            .or_else(|| pair.get("rightId"))
            .or_else(|| pair.get("vectorB"))
            .or_else(|| pair.get("secondId"))
            .or_else(|| pair.get("idB"))
            .or_else(|| pair.get("right"))
            .or_else(|| pair.get("b"))
            .and_then(Value::as_str);

        if let (Some(left_key), Some(right_key)) = (left_ref, right_ref) {
            if let (Some(left_vec), Some(right_vec)) =
                (computed_by_id.get(left_key), computed_by_id.get(right_key))
            {
                let mut checked_any = false;

                if let Some(same_norm) = optional_bool(
                    pair,
                    &[
                        "expectSameNormalizedSupplierInvoiceId",
                        "sameNormalizedSupplierInvoiceId",
                        "expectSameNormalized",
                        "sameNormalized",
                    ],
                ) {
                    assert_eq!(
                        left_vec.normalized_supplier_invoice_id
                            == right_vec.normalized_supplier_invoice_id,
                        same_norm,
                        "equivalencePairs[{pair_id}]: normalizedSupplierInvoiceId equality mismatch between {left_key} and {right_key}"
                    );
                    checked_any = true;
                }

                if let Some(same_key) = optional_bool(
                    pair,
                    &["expectSameInvoiceKey", "sameInvoiceKey", "invoiceKeyEqual"],
                ) {
                    assert_eq!(
                        left_vec.invoice_key_hex == right_vec.invoice_key_hex,
                        same_key,
                        "equivalencePairs[{pair_id}]: invoice_key equality mismatch between {left_key} and {right_key}"
                    );
                    checked_any = true;
                }

                if let Some(same_digest) = optional_bool(
                    pair,
                    &[
                        "expectSameInvoiceDigest",
                        "sameInvoiceDigest",
                        "invoiceDigestEqual",
                    ],
                ) {
                    assert_eq!(
                        left_vec.invoice_digest_hex == right_vec.invoice_digest_hex,
                        same_digest,
                        "equivalencePairs[{pair_id}]: invoice_digest equality mismatch between {left_key} and {right_key}"
                    );
                    checked_any = true;
                }

                assert!(
                    checked_any,
                    "equivalencePairs[{pair_id}]: no recognized boolean expectation field in {pair}"
                );
                continue;
            }

            // Fallback: pair of raw supplierInvoiceId strings asserting normalization equivalence
            let norm_left = normalize_supplier_invoice_id(left_key).unwrap_or_else(|e| {
                panic!("equivalencePairs[{pair_id}]: left string {left_key:?} failed: {e}")
            });
            let norm_right = normalize_supplier_invoice_id(right_key).unwrap_or_else(|e| {
                panic!("equivalencePairs[{pair_id}]: right string {right_key:?} failed: {e}")
            });
            let expect_same = optional_bool(
                pair,
                &[
                    "expectSameNormalizedSupplierInvoiceId",
                    "sameNormalizedSupplierInvoiceId",
                    "expectSame",
                    "same",
                ],
            )
            .unwrap_or(true);
            assert_eq!(
                norm_left == norm_right,
                expect_same,
                "equivalencePairs[{pair_id}]: raw string equivalence mismatch ({norm_left:?} vs {norm_right:?})"
            );
            if let Some(expected_norm) = pair
                .get("expectedNormalizedSupplierInvoiceId")
                .and_then(Value::as_str)
            {
                assert_eq!(norm_left, expected_norm);
                assert_eq!(norm_right, expected_norm);
            }
            continue;
        }

        panic!("equivalencePairs[{pair_id}]: unrecognized pair structure: {pair}");
    }

    // 4. Validate every `schemaValidationVectors` entry
    let schema_vectors = doc
        .get("schemaValidationVectors")
        .and_then(Value::as_array)
        .expect("root.schemaValidationVectors must be an array");
    assert!(
        !schema_vectors.is_empty(),
        "root.schemaValidationVectors must not be empty"
    );

    for (idx, entry) in schema_vectors.iter().enumerate() {
        let id = entry
            .get("id")
            .and_then(Value::as_str)
            .map(ToOwned::to_owned)
            .unwrap_or_else(|| format!("index-{idx}"));
        let payload = entry
            .get("payload")
            .unwrap_or_else(|| panic!("schemaValidationVectors[{id}]: missing payload"));
        let expect_valid = entry
            .get("expectValid")
            .and_then(Value::as_bool)
            .unwrap_or_else(|| panic!("schemaValidationVectors[{id}]: missing expectValid"));

        if expect_valid {
            let expected_schema = require_str(
                entry,
                &["expectedSchema"],
                &format!("schemaValidationVectors[{id}]"),
            );
            let input: InvoiceDigestInput =
                serde_json::from_value(payload.clone()).unwrap_or_else(|e| {
                    panic!("schemaValidationVectors[{id}]: expected valid deserialization: {e}")
                });

            match payload.get("schema") {
                None => assert_eq!(
                    input.schema, None,
                    "schemaValidationVectors[{id}]: omitted schema should deserialize to None"
                ),
                Some(Value::String(raw)) => assert_eq!(
                    input.schema.as_deref(),
                    Some(raw.as_str()),
                    "schemaValidationVectors[{id}]: explicit schema mismatch"
                ),
                Some(other) => panic!(
                    "schemaValidationVectors[{id}]: valid fixture must not have non-string schema {other}"
                ),
            }

            let actual_jcs = encode_invoice_digest_jcs(&input).unwrap_or_else(|e| {
                panic!("schemaValidationVectors[{id}]: JCS encoding failed: {e}")
            });
            let parsed_jcs: Value = serde_json::from_str(&actual_jcs).unwrap();
            assert_eq!(
                parsed_jcs.get("schema").and_then(Value::as_str),
                Some(expected_schema),
                "schemaValidationVectors[{id}]: emitted schema mismatch"
            );

            if let Some(expected_jcs) = entry
                .get("expectedCanonicalJcsUtf8")
                .and_then(Value::as_str)
            {
                assert_eq!(
                    actual_jcs, expected_jcs,
                    "schemaValidationVectors[{id}]: canonical JCS mismatch"
                );
            }
            if let Some(expected_digest_hex) = entry
                .get("expectedInvoiceDigestHex")
                .and_then(Value::as_str)
            {
                let actual_digest_hex = compute_invoice_digest_hex(&input).unwrap_or_else(|e| {
                    panic!("schemaValidationVectors[{id}]: digest computation failed: {e}")
                });
                assert_eq!(
                    actual_digest_hex, expected_digest_hex,
                    "schemaValidationVectors[{id}]: invoice_digest hex mismatch"
                );
            }
        } else {
            let expected_error = require_str(
                entry,
                &["expectedErrorCode", "expectedError"],
                &format!("schemaValidationVectors[{id}]"),
            );
            assert_eq!(
                expected_error, "INVALID_SCHEMA",
                "schemaValidationVectors[{id}]: unexpected expectedErrorCode '{expected_error}'"
            );

            match payload.get("schema") {
                Some(Value::String(_)) => {
                    let input: InvoiceDigestInput = serde_json::from_value(payload.clone())
                        .unwrap_or_else(|e| {
                            panic!(
                                "schemaValidationVectors[{id}]: string schema should deserialize before boundary validation: {e}"
                            )
                        });
                    assert_eq!(
                        encode_invoice_digest_jcs(&input),
                        Err(CanonicalError::InvalidSchema),
                        "schemaValidationVectors[{id}]: encode_invoice_digest_jcs must reject invalid schema"
                    );
                    assert_eq!(
                        compute_invoice_digest(&input),
                        Err(CanonicalError::InvalidSchema),
                        "schemaValidationVectors[{id}]: compute_invoice_digest must reject invalid schema"
                    );
                    assert_eq!(
                        compute_invoice_digest_hex(&input),
                        Err(CanonicalError::InvalidSchema),
                        "schemaValidationVectors[{id}]: compute_invoice_digest_hex must reject invalid schema"
                    );
                }
                Some(_) => {
                    let res: Result<InvoiceDigestInput, _> =
                        serde_json::from_value(payload.clone());
                    assert!(
                        res.is_err(),
                        "schemaValidationVectors[{id}]: non-string schema must be rejected during deserialization"
                    );
                }
                None => panic!(
                    "schemaValidationVectors[{id}]: invalid schema fixture must specify a schema value"
                ),
            }
        }
    }
}

#[test]
fn golden_vectors_from_repo_file() {
    let manifest_dir = Path::new(env!("CARGO_MANIFEST_DIR"));
    let vector_path = manifest_dir.join("../../test-vectors/invoice-digest-v1.json");
    let require_vectors = std::env::var("ROUTESEAL_REQUIRE_GOLDEN_VECTORS").is_ok();

    if !vector_path.exists() {
        if require_vectors {
            panic!(
                "ROUTESEAL_REQUIRE_GOLDEN_VECTORS is set, but golden test vectors file does not exist at {}",
                vector_path.display()
            );
        }
        eprintln!(
            "[SKIP] Golden vectors file not present in this unmerged branch ({}); \
             set ROUTESEAL_REQUIRE_GOLDEN_VECTORS=1 after integration to enforce presence.",
            vector_path.display()
        );
        return;
    }

    let raw_json = std::fs::read_to_string(&vector_path).unwrap_or_else(|e| {
        panic!(
            "Failed to read golden vectors file at {}: {e}",
            vector_path.display()
        )
    });
    let doc: Value = serde_json::from_str(&raw_json).unwrap_or_else(|e| {
        panic!(
            "Failed to parse golden vectors JSON at {}: {e}",
            vector_path.display()
        )
    });

    verify_golden_vector_document(&doc);
}

#[test]
fn golden_vector_harness_self_test() {
    let v1 = InvoiceDigestInput {
        schema: None,
        network: "Test SDF Network ; September 2015".to_owned(),
        contract_id: "CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC".to_owned(),
        asset_contract_id: "CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA".to_owned(),
        buyer: "GAAZI4TCR3TY5OJHCTJC2A4QSY6CJWJH5IAJTGKIN2ER7LBNVKOCCWN7".to_owned(),
        recipient: "GBRPYHIL2CI3FNQ4BXLFMNDLFJUNPU2HY3ZMFSHONUCEOASW7QC7OX2H".to_owned(),
        merchant_id: "0102030405060708090a0b0c0d0e0f101112131415161718191a1b1c1d1e1f20".to_owned(),
        supplier_invoice_id: "  cafe\u{0301}\t\n  2026  ".to_owned(),
        amount_atomic: "1250000000".to_owned(),
        route_version: 1,
        expires_at: 1_797_724_800,
    };

    let mut v2 = v1.clone();
    v2.supplier_invoice_id = "CAF\u{00e9} 2026".to_owned();
    v2.recipient = "GC2BKLYT45TG7A2J6J5V2W4A773L4S3U6U3W4A773L4S3U6U3W4A773L".to_owned();
    v2.route_version = 2;

    let synthetic_doc = json!({
        "specVersion": "routeseal.test-vectors.v1",
        "algorithms": {
            "digestSerialization": "RFC8785-JCS-UTF8",
            "keyFraming": "u32be-length-prefixed-v1",
            "hash": "SHA-256"
        },
        "validVectors": [
            {
                "id": "vec-01",
                "input": {
                    "schema": INVOICE_DIGEST_SCHEMA,
                    "network": v1.network,
                    "contractId": v1.contract_id,
                    "assetContractId": v1.asset_contract_id,
                    "buyer": v1.buyer,
                    "recipient": v1.recipient,
                    "merchantId": v1.merchant_id,
                    "supplierInvoiceId": v1.supplier_invoice_id,
                    "amountAtomic": v1.amount_atomic,
                    "routeVersion": v1.route_version,
                    "expiresAt": v1.expires_at
                },
                "expectedNormalizedSupplierInvoiceId": "CAF\u{00e9} 2026",
                "expectedInvoiceKeyPreimageHex": hex::encode(encode_invoice_key_preimage(&v1.to_invoice_key_input()).unwrap()),
                "expectedInvoiceKeyHex": compute_invoice_key_hex(&v1.to_invoice_key_input()).unwrap(),
                "expectedCanonicalJcsUtf8": encode_invoice_digest_jcs(&v1).unwrap(),
                "expectedInvoiceDigestHex": compute_invoice_digest_hex(&v1).unwrap()
            },
            {
                "id": "vec-02",
                "input": {
                    "schema": INVOICE_DIGEST_SCHEMA,
                    "network": v2.network,
                    "contractId": v2.contract_id,
                    "assetContractId": v2.asset_contract_id,
                    "buyer": v2.buyer,
                    "recipient": v2.recipient,
                    "merchantId": v2.merchant_id,
                    "supplierInvoiceId": v2.supplier_invoice_id,
                    "amountAtomic": v2.amount_atomic,
                    "routeVersion": v2.route_version,
                    "expiresAt": v2.expires_at
                },
                "expectedNormalizedSupplierInvoiceId": "CAF\u{00e9} 2026",
                "expectedInvoiceKeyPreimageHex": hex::encode(encode_invoice_key_preimage(&v2.to_invoice_key_input()).unwrap()),
                "expectedInvoiceKeyHex": compute_invoice_key_hex(&v2.to_invoice_key_input()).unwrap(),
                "expectedCanonicalJcsUtf8": encode_invoice_digest_jcs(&v2).unwrap(),
                "expectedInvoiceDigestHex": compute_invoice_digest_hex(&v2).unwrap()
            }
        ],
        "invalidSupplierInvoiceIdVectors": [
            { "id": "inv-empty", "rawSupplierInvoiceId": " \t\r\n ", "expectedError": "EmptyInvoiceId" },
            { "id": "inv-over", "rawSupplierInvoiceId": "a".repeat(129), "expectedError": "OversizedInvoiceId" },
            { "id": "inv-ctrl", "rawSupplierInvoiceId": "INV\u{0000}1", "expectedError": "ForbiddenControlChar" }
        ],
        "equivalencePairs": [
            {
                "id": "pair-route-update",
                "leftId": "vec-01",
                "rightId": "vec-02",
                "expectSameNormalizedSupplierInvoiceId": true,
                "expectSameInvoiceKey": true,
                "expectSameInvoiceDigest": false
            }
        ],
        "schemaValidationVectors": [
            {
                "id": "schema-omitted",
                "payload": {
                    "network": v1.network,
                    "contractId": v1.contract_id,
                    "assetContractId": v1.asset_contract_id,
                    "buyer": v1.buyer,
                    "recipient": v1.recipient,
                    "merchantId": v1.merchant_id,
                    "supplierInvoiceId": v1.supplier_invoice_id,
                    "amountAtomic": v1.amount_atomic,
                    "routeVersion": v1.route_version,
                    "expiresAt": v1.expires_at
                },
                "expectValid": true,
                "expectedSchema": INVOICE_DIGEST_SCHEMA,
                "expectedCanonicalJcsUtf8": encode_invoice_digest_jcs(&v1).unwrap(),
                "expectedInvoiceDigestHex": compute_invoice_digest_hex(&v1).unwrap()
            },
            {
                "id": "schema-unknown",
                "payload": {
                    "schema": "routeseal.invoice-digest.v2",
                    "network": v1.network,
                    "contractId": v1.contract_id,
                    "assetContractId": v1.asset_contract_id,
                    "buyer": v1.buyer,
                    "recipient": v1.recipient,
                    "merchantId": v1.merchant_id,
                    "supplierInvoiceId": v1.supplier_invoice_id,
                    "amountAtomic": v1.amount_atomic,
                    "routeVersion": v1.route_version,
                    "expiresAt": v1.expires_at
                },
                "expectValid": false,
                "expectedErrorCode": "INVALID_SCHEMA"
            },
            {
                "id": "schema-non-string",
                "payload": {
                    "schema": 123,
                    "network": v1.network,
                    "contractId": v1.contract_id,
                    "assetContractId": v1.asset_contract_id,
                    "buyer": v1.buyer,
                    "recipient": v1.recipient,
                    "merchantId": v1.merchant_id,
                    "supplierInvoiceId": v1.supplier_invoice_id,
                    "amountAtomic": v1.amount_atomic,
                    "routeVersion": v1.route_version,
                    "expiresAt": v1.expires_at
                },
                "expectValid": false,
                "expectedErrorCode": "INVALID_SCHEMA"
            }
        ]
    });

    verify_golden_vector_document(&synthetic_doc);
}

#[test]
fn phase3_adversarial_end_to_end_suite() {
    // 1-2. Leading/trailing & mixed/consecutive whitespace equivalence
    assert_eq!(
        normalize_supplier_invoice_id(" \t\r\n inv \t  \n\r  01 \n ").unwrap(),
        "INV 01"
    );

    // 3-4. NFC before ASCII-only uppercase; no Unicode case-folding (é, ß, İ, Greek, Cyrillic)
    assert_eq!(
        normalize_supplier_invoice_id("cafe\u{0301} straße İ αβγ привет").unwrap(),
        "CAF\u{00e9} STRAßE İ αβγ привет"
    );

    // 5-9. Empty, 1-byte min, 128-byte ASCII & multibyte UTF-8 max, 129-byte oversized
    assert_eq!(
        normalize_supplier_invoice_id(""),
        Err(CanonicalError::EmptyInvoiceId)
    );
    assert_eq!(
        normalize_supplier_invoice_id("\t\n\r "),
        Err(CanonicalError::EmptyInvoiceId)
    );
    assert_eq!(normalize_supplier_invoice_id("z").unwrap(), "Z");
    assert_eq!(
        normalize_supplier_invoice_id(&"x".repeat(MAX_SUPPLIER_INVOICE_ID_BYTES))
            .unwrap()
            .len(),
        MAX_SUPPLIER_INVOICE_ID_BYTES
    );
    assert_eq!(
        normalize_supplier_invoice_id(&"é".repeat(64))
            .unwrap()
            .len(),
        MAX_SUPPLIER_INVOICE_ID_BYTES
    );
    assert_eq!(
        normalize_supplier_invoice_id(&"x".repeat(MAX_SUPPLIER_INVOICE_ID_BYTES + 1)),
        Err(CanonicalError::OversizedInvoiceId {
            byte_len: MAX_SUPPLIER_INVOICE_ID_BYTES + 1
        })
    );
    assert_eq!(
        normalize_supplier_invoice_id(&format!("{}a", "é".repeat(64))),
        Err(CanonicalError::OversizedInvoiceId { byte_len: 129 })
    );

    // 10. Control characters rejected (0x00..=0x08, 0x0B..=0x0C, 0x0E..=0x1F, 0x7F)
    assert_eq!(
        normalize_supplier_invoice_id("INV\u{000B}1"),
        Err(CanonicalError::ForbiddenControlChar { code_point: 0x0B })
    );
    assert_eq!(
        normalize_supplier_invoice_id("INV\u{000C}1"),
        Err(CanonicalError::ForbiddenControlChar { code_point: 0x0C })
    );
    assert_eq!(
        normalize_supplier_invoice_id("INV\u{007F}1"),
        Err(CanonicalError::ForbiddenControlChar { code_point: 0x7F })
    );

    // 11-12. u32_be binary framing & boundary collision resistance
    let base_key = InvoiceKeyInput {
        network: "Test SDF Network ; September 2015".to_owned(),
        contract_id: "CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC".to_owned(),
        buyer: "GAAZI4TCR3TY5OJHCTJC2A4QSY6CJWJH5IAJTGKIN2ER7LBNVKOCCWN7".to_owned(),
        merchant_id: "0102030405060708090a0b0c0d0e0f101112131415161718191a1b1c1d1e1f20".to_owned(),
        supplier_invoice_id: "INV-1".to_owned(),
    };
    let preimage = encode_invoice_key_preimage(&base_key).unwrap();
    assert_eq!(
        &preimage[0..4],
        &(INVOICE_KEY_DOMAIN.len() as u32).to_be_bytes()
    );
    assert_eq!(&preimage[4..28], INVOICE_KEY_DOMAIN.as_bytes());

    let mut alt_network = base_key.clone();
    alt_network.network = "Public Global Stellar Network ; September 2015".to_owned();
    assert_ne!(
        compute_invoice_key(&base_key).unwrap(),
        compute_invoice_key(&alt_network).unwrap()
    );

    // 13. RFC 8785 UTF-16 key ordering & string escaping & non-finite rejection
    let jcs_utf16 = canonicalize_jcs(&json!({
        "\u{fb33}": 2,
        "\u{1f600}": 1,
        "slash": "a/b",
        "ctrl": "\u{0001}\t\n\r\"\\"
    }))
    .unwrap();
    assert_eq!(
        jcs_utf16,
        "{\"ctrl\":\"\\u0001\\t\\n\\r\\\"\\\\\",\"slash\":\"a/b\",\"\u{1f600}\":1,\"\u{fb33}\":2}"
    );
    assert_eq!(
        canonicalize_f64(f64::NAN),
        Err(CanonicalError::UnsupportedNumber)
    );

    // 14-15. Digest vs key identifier separation & safe-integer boundary
    let d1 = InvoiceDigestInput {
        schema: None,
        network: base_key.network.clone(),
        contract_id: base_key.contract_id.clone(),
        asset_contract_id: "CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA".to_owned(),
        buyer: base_key.buyer.clone(),
        recipient: "GBRPYHIL2CI3FNQ4BXLFMNDLFJUNPU2HY3ZMFSHONUCEOASW7QC7OX2H".to_owned(),
        merchant_id: base_key.merchant_id.clone(),
        supplier_invoice_id: "inv-1".to_owned(),
        amount_atomic: "1".to_owned(),
        route_version: 1,
        expires_at: MAX_SAFE_JSON_INTEGER,
    };
    let mut d2 = d1.clone();
    d2.amount_atomic = "2".to_owned();
    assert_eq!(
        compute_invoice_key(&d1.to_invoice_key_input()).unwrap(),
        compute_invoice_key(&d2.to_invoice_key_input()).unwrap()
    );
    assert_ne!(
        compute_invoice_digest(&d1).unwrap(),
        compute_invoice_digest(&d2).unwrap()
    );
}

mod common;

use common::{TestHarness, INITIAL_LEDGER_TIMESTAMP};
use routeseal::{
    derive_mandate_id, DataKey, InvoiceIndex, Mandate, MandateIdPreimage, MandateStatus, Merchant,
    MerchantStatus, RouteSealError, SettlementReceipt, MANDATE_ID_DOMAIN, MAX_AMOUNT_ATOMIC,
    MAX_EXPIRY_HORIZON_SECS,
};
use routeseal_canonical::{compute_invoice_digest, compute_invoice_key, InvoiceDigestInput};
use soroban_sdk::{
    testutils::{
        storage::Persistent as _, Address as _, AuthorizedFunction, Events as _, MockAuth,
        MockAuthInvoke,
    },
    xdr::ToXdr,
    Address, BytesN, IntoVal, InvokeError, String as SorobanString, Symbol,
};

#[test]
fn t01_issuer_proposes_and_admin_accepts_merchant_registration() {
    let h = TestHarness::new();
    let merchant_id = h.bytes32(0x11);
    let identity_digest = h.bytes32(0xAA);

    h.try_propose_merchant_as(
        &h.issuer,
        &merchant_id,
        &h.merchant_admin,
        &h.recipient_a,
        &identity_digest,
    )
    .unwrap()
    .unwrap();

    let pending = h
        .client()
        .get_pending_merchant(&merchant_id)
        .expect("pending merchant must exist after propose");
    assert_eq!(pending.merchant_id, merchant_id);
    assert_eq!(pending.admin, h.merchant_admin);
    assert_eq!(pending.initial_recipient, h.recipient_a);
    assert_eq!(pending.identity_digest, identity_digest);
    assert_eq!(pending.proposed_by, h.issuer);

    h.mock_contract_auth(
        &h.merchant_admin,
        "accept_merchant",
        (merchant_id.clone(),).into_val(&h.env),
    );
    let merchant: Merchant = h.client().accept_merchant(&merchant_id);

    // MerchantRegistered event emitted in the accept_merchant transaction
    let events = h.env.events().all();
    assert!(
        !events.events().is_empty(),
        "MerchantRegistered event must be emitted"
    );

    assert_eq!(merchant.merchant_id, merchant_id);
    assert_eq!(merchant.issuer, h.issuer);
    assert_eq!(merchant.admin, h.merchant_admin);
    assert_eq!(merchant.identity_digest, identity_digest);
    assert_eq!(merchant.active_recipient, h.recipient_a);
    assert_eq!(merchant.route_version, 1);
    assert_eq!(merchant.status, MerchantStatus::Active);

    assert!(h.client().get_pending_merchant(&merchant_id).is_none());
    assert_eq!(h.client().get_merchant(&merchant_id), merchant);
}

#[test]
fn t02_unknown_signer_propose_merchant_rejected() {
    let h = TestHarness::new();
    let merchant_id = h.bytes32(0x12);
    let identity_digest = h.bytes32(0xAB);

    // Unmocked auth -> InvokeError::Abort
    h.clear_auths();
    let res_unmocked = h.client().try_propose_merchant(
        &merchant_id,
        &h.merchant_admin,
        &h.recipient_a,
        &identity_digest,
    );
    assert_eq!(res_unmocked, Err(Err(InvokeError::Abort)));

    // Wrong signer -> InvokeError::Abort
    let res_wrong = h.try_propose_merchant_as(
        &h.attacker,
        &merchant_id,
        &h.merchant_admin,
        &h.recipient_a,
        &identity_digest,
    );
    assert_eq!(res_wrong, Err(Err(InvokeError::Abort)));

    assert!(h.client().get_pending_merchant(&merchant_id).is_none());
    assert_eq!(
        h.client().try_get_merchant(&merchant_id),
        Err(Ok(RouteSealError::MerchantUnknown))
    );
}

#[test]
fn t03_unaccepted_or_wrong_admin_merchant_ineligible() {
    let h = TestHarness::new();
    let merchant_id = h.bytes32(0x13);
    let identity_digest = h.bytes32(0xAC);

    h.try_propose_merchant_as(
        &h.issuer,
        &merchant_id,
        &h.merchant_admin,
        &h.recipient_a,
        &identity_digest,
    )
    .unwrap()
    .unwrap();

    // Pending merchant cannot be used in create_mandate
    let res_create = h.try_create_mandate_as(
        &h.buyer,
        &h.buyer,
        &merchant_id,
        &h.bytes32(0x21),
        &h.bytes32(0x31),
        &h.asset_id,
        1_000,
        h.default_expiry(),
    );
    assert_eq!(res_create, Err(Ok(RouteSealError::MerchantUnknown)));

    // Wrong admin accept_merchant rejected -> still pending
    let res_wrong_admin = h.try_accept_merchant_as(&h.attacker, &merchant_id);
    assert_eq!(res_wrong_admin, Err(Err(InvokeError::Abort)));

    assert!(h.client().get_pending_merchant(&merchant_id).is_some());
    assert_eq!(
        h.client().try_get_merchant(&merchant_id),
        Err(Ok(RouteSealError::MerchantUnknown))
    );
}

#[test]
fn t04_duplicate_pending_or_active_merchant_id_rejected() {
    let h = TestHarness::new();
    let merchant_id = h.bytes32(0x14);
    let identity_digest = h.bytes32(0xAD);

    h.try_propose_merchant_as(
        &h.issuer,
        &merchant_id,
        &h.merchant_admin,
        &h.recipient_a,
        &identity_digest,
    )
    .unwrap()
    .unwrap();

    // Duplicate while pending
    let res_dup_pending = h.try_propose_merchant_as(
        &h.issuer,
        &merchant_id,
        &h.merchant_admin,
        &h.recipient_a,
        &identity_digest,
    );
    assert_eq!(res_dup_pending, Err(Ok(RouteSealError::MerchantExists)));

    h.try_accept_merchant_as(&h.merchant_admin, &merchant_id)
        .unwrap()
        .unwrap();

    // Duplicate while active
    let res_dup_active = h.try_propose_merchant_as(
        &h.issuer,
        &merchant_id,
        &h.merchant_admin,
        &h.recipient_a,
        &identity_digest,
    );
    assert_eq!(res_dup_active, Err(Ok(RouteSealError::MerchantExists)));
}

#[test]
fn t05_unauthorized_route_proposal_rejected() {
    let h = TestHarness::new();
    let merchant_id = h.bytes32(0x15);
    h.register_active_merchant(
        &merchant_id,
        &h.merchant_admin,
        &h.recipient_a,
        &h.bytes32(0xAE),
    );

    // Attacker, buyer, and issuer cannot call propose_route (only merchant.admin)
    for bad_signer in [&h.attacker, &h.buyer, &h.issuer] {
        let res = h.try_propose_route_as(bad_signer, &merchant_id, &h.recipient_b, 1);
        assert_eq!(res, Err(Err(InvokeError::Abort)));
    }
    assert!(h.client().get_route_proposal(&merchant_id).is_none());

    // proposal_nonce == 0 rejected
    let res_zero = h.try_propose_route_as(&h.merchant_admin, &merchant_id, &h.recipient_b, 0);
    assert_eq!(res_zero, Err(Ok(RouteSealError::RouteProposalInvalid)));

    // Valid proposal with nonce == 1
    h.try_propose_route_as(&h.merchant_admin, &merchant_id, &h.recipient_b, 1)
        .unwrap()
        .unwrap();

    // Non-increasing overwrite nonce (== 1) rejected
    let res_non_inc = h.try_propose_route_as(&h.merchant_admin, &merchant_id, &h.attacker, 1);
    assert_eq!(res_non_inc, Err(Ok(RouteSealError::RouteProposalInvalid)));

    let merchant = h.client().get_merchant(&merchant_id);
    assert_eq!(merchant.route_version, 1);
    assert_eq!(merchant.active_recipient, h.recipient_a);
}

#[test]
fn t06_admin_proposes_and_issuer_approves_route_version_increments() {
    let h = TestHarness::new();
    let merchant_id = h.bytes32(0x16);
    h.register_active_merchant(
        &merchant_id,
        &h.merchant_admin,
        &h.recipient_a,
        &h.bytes32(0xAF),
    );

    h.mock_contract_auth(
        &h.merchant_admin,
        "propose_route",
        (merchant_id.clone(), h.recipient_b.clone(), 1_u64).into_val(&h.env),
    );
    let proposal = h
        .client()
        .propose_route(&merchant_id, &h.recipient_b, &1_u64);
    assert!(!h.env.events().all().events().is_empty());
    assert_eq!(proposal.proposed_recipient, h.recipient_b);
    assert_eq!(proposal.proposal_nonce, 1);

    h.mock_contract_auth(
        &h.issuer,
        "approve_route",
        (merchant_id.clone(), 1_u64).into_val(&h.env),
    );
    let updated = h.client().approve_route(&merchant_id, &1_u64);
    assert!(!h.env.events().all().events().is_empty());
    assert_eq!(updated.route_version, 2);
    assert_eq!(updated.active_recipient, h.recipient_b);
    assert!(h.client().get_route_proposal(&merchant_id).is_none());
}

#[test]
fn t07_unauthorized_route_approval_and_wrong_nonce_rejected() {
    let h = TestHarness::new();
    let merchant_id = h.bytes32(0x17);
    h.register_active_merchant(
        &merchant_id,
        &h.merchant_admin,
        &h.recipient_a,
        &h.bytes32(0xB0),
    );

    h.try_propose_route_as(&h.merchant_admin, &merchant_id, &h.recipient_b, 1)
        .unwrap()
        .unwrap();

    // Non-issuer rejected with auth abort
    for bad_signer in [&h.merchant_admin, &h.attacker, &h.buyer] {
        let res = h.try_approve_route_as(bad_signer, &merchant_id, 1);
        assert_eq!(res, Err(Err(InvokeError::Abort)));
    }

    // Wrong proposal_nonce rejected with RouteProposalInvalid
    let res_wrong_nonce = h.try_approve_route_as(&h.issuer, &merchant_id, 2);
    assert_eq!(
        res_wrong_nonce,
        Err(Ok(RouteSealError::RouteProposalInvalid))
    );

    let merchant = h.client().get_merchant(&merchant_id);
    assert_eq!(merchant.route_version, 1);
    assert_eq!(merchant.active_recipient, h.recipient_a);
    assert!(h.client().get_route_proposal(&merchant_id).is_some());
}

#[test]
fn t08_buyer_creates_mandate_no_funds_moved_deterministic_id() {
    let h = TestHarness::new();
    let merchant_id = h.bytes32(0x18);
    let invoice_key = h.bytes32(0x28);
    let invoice_digest = h.bytes32(0x38);
    h.register_active_merchant(
        &merchant_id,
        &h.merchant_admin,
        &h.recipient_a,
        &h.bytes32(0xB1),
    );

    h.mint(&h.buyer, 5_000);
    let buyer_before = h.token().balance(&h.buyer);
    let recipient_before = h.token().balance(&h.recipient_a);

    let expires_at = h.default_expiry();
    let mandate_id = h
        .try_create_mandate_as(
            &h.buyer,
            &h.buyer,
            &merchant_id,
            &invoice_key,
            &invoice_digest,
            &h.asset_id,
            1_250,
            expires_at,
        )
        .unwrap()
        .unwrap();

    // Zero funds moved on create_mandate
    assert_eq!(h.token().balance(&h.buyer), buyer_before);
    assert_eq!(h.token().balance(&h.recipient_a), recipient_before);

    let mandate = h.client().get_mandate(&mandate_id);
    assert_eq!(mandate.recipient, h.recipient_a);
    assert_eq!(mandate.route_version, 1);
    assert_eq!(mandate.amount_atomic, 1_250);
    assert_eq!(mandate.status, MandateStatus::Active);

    // Deterministic mandate_id matches derive_mandate_id and MandateIdPreimage::to_xdr
    let expected_id = h.env.as_contract(&h.contract_id, || {
        let derived = derive_mandate_id(&h.env, &h.buyer, &merchant_id, &invoice_key, 1);
        let preimage = MandateIdPreimage {
            domain: SorobanString::from_str(&h.env, MANDATE_ID_DOMAIN),
            contract: h.contract_id.clone(),
            buyer: h.buyer.clone(),
            merchant_id: merchant_id.clone(),
            invoice_key: invoice_key.clone(),
            revision: 1,
        };
        let manual: BytesN<32> = h.env.crypto().sha256(&preimage.to_xdr(&h.env)).into();
        assert_eq!(derived, manual);
        derived
    });
    assert_eq!(mandate_id, expected_id);
}

#[test]
fn t09_different_user_cannot_create_mandate_for_buyer() {
    let h = TestHarness::new();
    let merchant_id = h.bytes32(0x19);
    let invoice_key = h.bytes32(0x29);
    let invoice_digest = h.bytes32(0x39);
    h.register_active_merchant(
        &merchant_id,
        &h.merchant_admin,
        &h.recipient_a,
        &h.bytes32(0xB2),
    );

    let res = h.try_create_mandate_as(
        &h.attacker,
        &h.buyer,
        &merchant_id,
        &invoice_key,
        &invoice_digest,
        &h.asset_id,
        1_000,
        h.default_expiry(),
    );
    assert_eq!(res, Err(Err(InvokeError::Abort)));
    assert!(h
        .client()
        .get_invoice_index(&h.buyer, &merchant_id, &invoice_key)
        .is_none());
}

#[test]
fn t10_duplicate_live_invoice_key_rejected() {
    let h = TestHarness::new();
    let merchant_id = h.bytes32(0x1A);
    let invoice_key = h.bytes32(0x2A);
    h.register_active_merchant(
        &merchant_id,
        &h.merchant_admin,
        &h.recipient_a,
        &h.bytes32(0xB3),
    );

    h.try_create_mandate_as(
        &h.buyer,
        &h.buyer,
        &merchant_id,
        &invoice_key,
        &h.bytes32(0x3A),
        &h.asset_id,
        1_000,
        h.default_expiry(),
    )
    .unwrap()
    .unwrap();

    let res_dup = h.try_create_mandate_as(
        &h.buyer,
        &h.buyer,
        &merchant_id,
        &invoice_key,
        &h.bytes32(0x3B),
        &h.asset_id,
        1_000,
        h.default_expiry(),
    );
    assert_eq!(res_dup, Err(Ok(RouteSealError::MandateExists)));
}

#[test]
fn t11_invalid_amount_or_disallowed_asset_rejected() {
    let h = TestHarness::new();
    let merchant_id = h.bytes32(0x1B);
    h.register_active_merchant(
        &merchant_id,
        &h.merchant_admin,
        &h.recipient_a,
        &h.bytes32(0xB4),
    );
    let wrong_asset = Address::generate(&h.env);
    let expires_at = h.default_expiry();

    for bad_amount in [0_i128, -1_i128, MAX_AMOUNT_ATOMIC + 1] {
        let res = h.try_create_mandate_as(
            &h.buyer,
            &h.buyer,
            &merchant_id,
            &h.bytes32(0x41),
            &h.bytes32(0x51),
            &h.asset_id,
            bad_amount,
            expires_at,
        );
        assert_eq!(res, Err(Ok(RouteSealError::InvalidAmount)));
    }

    let res_wrong_asset = h.try_create_mandate_as(
        &h.buyer,
        &h.buyer,
        &merchant_id,
        &h.bytes32(0x42),
        &h.bytes32(0x52),
        &wrong_asset,
        1_000,
        expires_at,
    );
    assert_eq!(res_wrong_asset, Err(Ok(RouteSealError::AssetNotAllowed)));

    // Exact boundary amounts 1 and i64::MAX accepted
    let id_min = h
        .try_create_mandate_as(
            &h.buyer,
            &h.buyer,
            &merchant_id,
            &h.bytes32(0x43),
            &h.bytes32(0x53),
            &h.asset_id,
            1,
            expires_at,
        )
        .unwrap()
        .unwrap();
    assert_eq!(h.client().get_mandate(&id_min).amount_atomic, 1);

    let id_max = h
        .try_create_mandate_as(
            &h.buyer,
            &h.buyer,
            &merchant_id,
            &h.bytes32(0x44),
            &h.bytes32(0x54),
            &h.asset_id,
            MAX_AMOUNT_ATOMIC,
            expires_at,
        )
        .unwrap()
        .unwrap();
    assert_eq!(
        h.client().get_mandate(&id_max).amount_atomic,
        MAX_AMOUNT_ATOMIC
    );
}

#[test]
fn t12_invalid_or_past_or_overlong_expiry_rejected() {
    let h = TestHarness::new();
    let merchant_id = h.bytes32(0x1C);
    h.register_active_merchant(
        &merchant_id,
        &h.merchant_admin,
        &h.recipient_a,
        &h.bytes32(0xB5),
    );
    let now = h.now();

    for bad_expiry in [now, now - 1, now + MAX_EXPIRY_HORIZON_SECS + 1] {
        let res = h.try_create_mandate_as(
            &h.buyer,
            &h.buyer,
            &merchant_id,
            &h.bytes32(0x45),
            &h.bytes32(0x55),
            &h.asset_id,
            500,
            bad_expiry,
        );
        assert_eq!(res, Err(Ok(RouteSealError::InvalidExpiry)));
    }

    // Exact max horizon accepted
    let id_ok = h
        .try_create_mandate_as(
            &h.buyer,
            &h.buyer,
            &merchant_id,
            &h.bytes32(0x46),
            &h.bytes32(0x56),
            &h.asset_id,
            500,
            now + MAX_EXPIRY_HORIZON_SECS,
        )
        .unwrap()
        .unwrap();
    assert_eq!(
        h.client().get_mandate(&id_ok).expires_at,
        now + MAX_EXPIRY_HORIZON_SECS
    );
}

#[test]
fn t13_valid_settlement_with_nested_sac_auth_tree() {
    let h = TestHarness::new();
    let merchant_id = h.bytes32(0x1D);
    let invoice_key = h.bytes32(0x2D);
    let invoice_digest = h.bytes32(0x3D);
    let identity_digest = h.bytes32(0xB6);
    h.register_active_merchant(
        &merchant_id,
        &h.merchant_admin,
        &h.recipient_a,
        &identity_digest,
    );

    let amount = 2_500_i128;
    h.mint(&h.buyer, 10_000);

    let mandate_id = h
        .try_create_mandate_as(
            &h.buyer,
            &h.buyer,
            &merchant_id,
            &invoice_key,
            &invoice_digest,
            &h.asset_id,
            amount,
            h.default_expiry(),
        )
        .unwrap()
        .unwrap();

    // Missing outer buyer auth must fail with InvokeError::Abort
    h.clear_auths();
    let res_unauth = h
        .client()
        .try_settle_mandate(&mandate_id, &Some(h.recipient_a.clone()));
    assert_eq!(res_unauth, Err(Err(InvokeError::Abort)));

    // Valid nested MockAuth tree with sub_invokes for sac.transfer
    h.env.mock_auths(&[MockAuth {
        address: &h.buyer,
        invoke: &MockAuthInvoke {
            contract: &h.contract_id,
            fn_name: "settle_mandate",
            args: (mandate_id.clone(), Some(h.recipient_a.clone())).into_val(&h.env),
            sub_invokes: &[MockAuthInvoke {
                contract: &h.asset_id,
                fn_name: "transfer",
                args: (h.buyer.clone(), h.recipient_a.clone(), amount).into_val(&h.env),
                sub_invokes: &[],
            }],
        },
    }]);
    let receipt = h
        .client()
        .settle_mandate(&mandate_id, &Some(h.recipient_a.clone()));

    // MandateSettled event emitted (check immediately after the settlement call)
    assert!(!h.env.events().all().events().is_empty());

    // Inspect env.auths() to verify nested auth tree
    let recorded_auths = h.env.auths();
    assert_eq!(recorded_auths.len(), 1);
    let (auth_addr, root_invoke) = &recorded_auths[0];
    assert_eq!(auth_addr, &h.buyer);
    match &root_invoke.function {
        AuthorizedFunction::Contract((contract, fn_name, _)) => {
            assert_eq!(contract, &h.contract_id);
            assert_eq!(fn_name, &Symbol::new(&h.env, "settle_mandate"));
        }
        _ => panic!("expected contract invocation"),
    }
    assert_eq!(root_invoke.sub_invocations.len(), 1);
    match &root_invoke.sub_invocations.first().unwrap().function {
        AuthorizedFunction::Contract((sub_contract, sub_fn, _)) => {
            assert_eq!(sub_contract, &h.asset_id);
            assert_eq!(sub_fn, &Symbol::new(&h.env, "transfer"));
        }
        _ => panic!("expected SAC transfer sub-invocation"),
    }

    // Exact balance deltas
    assert_eq!(h.token().balance(&h.buyer), 7_500);
    assert_eq!(h.token().balance(&h.recipient_a), 2_500);

    // State assertions
    let mandate = h.client().get_mandate(&mandate_id);
    assert_eq!(mandate.status, MandateStatus::Settled);
    assert!(mandate.settled_ledger.is_some());
    assert_eq!(mandate.settled_at, Some(h.now()));

    let idx = h
        .client()
        .get_invoice_index(&h.buyer, &merchant_id, &invoice_key)
        .unwrap();
    assert_eq!(idx.active_mandate, None);
    assert_eq!(idx.settled_mandate, Some(mandate_id.clone()));

    let stored_receipt = h.client().get_receipt(&mandate_id);
    assert_eq!(stored_receipt, receipt);
    assert_eq!(receipt.mandate_id, mandate_id);
    assert_eq!(receipt.merchant_id, merchant_id);
    assert_eq!(receipt.invoice_digest, invoice_digest);
    assert_eq!(receipt.buyer, h.buyer);
    assert_eq!(receipt.recipient, h.recipient_a);
    assert_eq!(receipt.route_version, 1);
    assert_eq!(receipt.asset, h.asset_id);
    assert_eq!(receipt.amount_atomic, amount);
    assert_eq!(receipt.issuer, h.issuer);
    assert_eq!(receipt.identity_digest_snapshot, identity_digest);
}

#[test]
fn t14_settle_with_tampered_expected_recipient_rejected_no_transfer() {
    let h = TestHarness::new();
    let merchant_id = h.bytes32(0x1E);
    h.register_active_merchant(
        &merchant_id,
        &h.merchant_admin,
        &h.recipient_a,
        &h.bytes32(0xB7),
    );
    h.mint(&h.buyer, 5_000);

    let mandate_id = h
        .try_create_mandate_as(
            &h.buyer,
            &h.buyer,
            &merchant_id,
            &h.bytes32(0x2E),
            &h.bytes32(0x3E),
            &h.asset_id,
            1_000,
            h.default_expiry(),
        )
        .unwrap()
        .unwrap();

    let res = h.try_settle_mandate_as(
        &h.buyer,
        &mandate_id,
        Some(h.attacker.clone()),
        &h.buyer,
        &h.recipient_a,
        1_000,
    );
    assert_eq!(res, Err(Ok(RouteSealError::RouteUnauthorized)));

    assert_eq!(h.token().balance(&h.buyer), 5_000);
    assert_eq!(h.token().balance(&h.recipient_a), 0);
    assert_eq!(h.token().balance(&h.attacker), 0);
    assert_eq!(
        h.client().get_mandate(&mandate_id).status,
        MandateStatus::Active
    );
}

#[test]
fn t15_route_change_makes_prior_mandate_stale_cannot_settle() {
    let h = TestHarness::new();
    let merchant_id = h.bytes32(0x1F);
    h.register_active_merchant(
        &merchant_id,
        &h.merchant_admin,
        &h.recipient_a,
        &h.bytes32(0xB8),
    );
    h.mint(&h.buyer, 5_000);

    let mandate_id = h
        .try_create_mandate_as(
            &h.buyer,
            &h.buyer,
            &merchant_id,
            &h.bytes32(0x2F),
            &h.bytes32(0x3F),
            &h.asset_id,
            1_000,
            h.default_expiry(),
        )
        .unwrap()
        .unwrap();

    h.rotate_route(&merchant_id, &h.merchant_admin, &h.recipient_b, 1);

    let res = h.try_settle_mandate_as(&h.buyer, &mandate_id, None, &h.buyer, &h.recipient_a, 1_000);
    assert_eq!(res, Err(Ok(RouteSealError::RouteStale)));

    let mandate = h.client().get_mandate(&mandate_id);
    assert_eq!(mandate.recipient, h.recipient_a);
    assert_eq!(mandate.status, MandateStatus::Active);
    assert_eq!(h.token().balance(&h.buyer), 5_000);
    assert_eq!(h.token().balance(&h.recipient_a), 0);
    assert_eq!(h.token().balance(&h.recipient_b), 0);
}

#[test]
fn t16_route_round_trip_a_b_a_v3_keeps_v1_stale() {
    let h = TestHarness::new();
    let merchant_id = h.bytes32(0x20);
    h.register_active_merchant(
        &merchant_id,
        &h.merchant_admin,
        &h.recipient_a,
        &h.bytes32(0xB9),
    );
    h.mint(&h.buyer, 5_000);

    let mandate_v1 = h
        .try_create_mandate_as(
            &h.buyer,
            &h.buyer,
            &merchant_id,
            &h.bytes32(0x30),
            &h.bytes32(0x40),
            &h.asset_id,
            1_000,
            h.default_expiry(),
        )
        .unwrap()
        .unwrap();

    // Rotate A (v1) -> B (v2) -> A (v3)
    h.rotate_route(&merchant_id, &h.merchant_admin, &h.recipient_b, 1);
    let m_v3 = h.rotate_route(&merchant_id, &h.merchant_admin, &h.recipient_a, 2);
    assert_eq!(m_v3.route_version, 3);
    assert_eq!(m_v3.active_recipient, h.recipient_a);

    // v1 mandate MUST remain stale even though active_recipient is A again
    let res = h.try_settle_mandate_as(&h.buyer, &mandate_v1, None, &h.buyer, &h.recipient_a, 1_000);
    assert_eq!(res, Err(Ok(RouteSealError::RouteStale)));
}

#[test]
fn t17_buyer_cancels_stale_mandate_and_reissues_v2() {
    let h = TestHarness::new();
    let merchant_id = h.bytes32(0x21);
    let invoice_key = h.bytes32(0x31);
    h.register_active_merchant(
        &merchant_id,
        &h.merchant_admin,
        &h.recipient_a,
        &h.bytes32(0xBA),
    );
    h.mint(&h.buyer, 5_000);

    let m1 = h
        .try_create_mandate_as(
            &h.buyer,
            &h.buyer,
            &merchant_id,
            &invoice_key,
            &h.bytes32(0x41),
            &h.asset_id,
            1_000,
            h.default_expiry(),
        )
        .unwrap()
        .unwrap();

    h.rotate_route(&merchant_id, &h.merchant_admin, &h.recipient_b, 1);

    // Cancel m1 to unlock InvoiceIndex
    let cancelled = h.try_cancel_mandate_as(&h.buyer, &m1).unwrap().unwrap();
    assert_eq!(cancelled.status, MandateStatus::Cancelled);

    // Reissue creates revision == 2 bound to v2 / recipient_b
    let m2 = h
        .try_create_mandate_as(
            &h.buyer,
            &h.buyer,
            &merchant_id,
            &invoice_key,
            &h.bytes32(0x42),
            &h.asset_id,
            1_000,
            h.default_expiry(),
        )
        .unwrap()
        .unwrap();
    assert_ne!(m2, m1);

    let idx = h
        .client()
        .get_invoice_index(&h.buyer, &merchant_id, &invoice_key)
        .unwrap();
    assert_eq!(idx.revision, 2);
    assert_eq!(idx.active_mandate, Some(m2.clone()));

    let m2_data = h.client().get_mandate(&m2);
    assert_eq!(m2_data.route_version, 2);
    assert_eq!(m2_data.recipient, h.recipient_b);

    // Settle m2 cleanly
    let receipt = h
        .try_settle_mandate_as(&h.buyer, &m2, None, &h.buyer, &h.recipient_b, 1_000)
        .unwrap()
        .unwrap();
    assert_eq!(receipt.recipient, h.recipient_b);
    assert_eq!(receipt.route_version, 2);
    assert_eq!(h.token().balance(&h.recipient_b), 1_000);
    assert_eq!(h.client().get_mandate(&m1).status, MandateStatus::Cancelled);
}

#[test]
fn t18_revoke_merchant_blocks_unsettled_and_preserves_settled_receipt() {
    let h = TestHarness::new();
    let merchant_id = h.bytes32(0x22);
    h.register_active_merchant(
        &merchant_id,
        &h.merchant_admin,
        &h.recipient_a,
        &h.bytes32(0xBB),
    );
    h.mint(&h.buyer, 10_000);

    // Settle m1
    let m1 = h
        .try_create_mandate_as(
            &h.buyer,
            &h.buyer,
            &merchant_id,
            &h.bytes32(0x32),
            &h.bytes32(0x42),
            &h.asset_id,
            1_000,
            h.default_expiry(),
        )
        .unwrap()
        .unwrap();
    let r1 = h
        .try_settle_mandate_as(&h.buyer, &m1, None, &h.buyer, &h.recipient_a, 1_000)
        .unwrap()
        .unwrap();

    // Create unsettled m2
    let m2 = h
        .try_create_mandate_as(
            &h.buyer,
            &h.buyer,
            &merchant_id,
            &h.bytes32(0x33),
            &h.bytes32(0x43),
            &h.asset_id,
            2_000,
            h.default_expiry(),
        )
        .unwrap()
        .unwrap();

    // Revoke merchant
    h.try_revoke_merchant_as(&h.issuer, &merchant_id)
        .unwrap()
        .unwrap();

    // Settled receipt r1 preserved
    assert_eq!(h.client().get_receipt(&m1), r1);

    // m2 settlement blocked with MerchantRevoked & zero balance delta
    let buyer_bal = h.token().balance(&h.buyer);
    let recip_bal = h.token().balance(&h.recipient_a);
    let res_settle_m2 =
        h.try_settle_mandate_as(&h.buyer, &m2, None, &h.buyer, &h.recipient_a, 2_000);
    assert_eq!(res_settle_m2, Err(Ok(RouteSealError::MerchantRevoked)));
    assert_eq!(h.token().balance(&h.buyer), buyer_bal);
    assert_eq!(h.token().balance(&h.recipient_a), recip_bal);

    // New create_mandate blocked
    let res_create = h.try_create_mandate_as(
        &h.buyer,
        &h.buyer,
        &merchant_id,
        &h.bytes32(0x34),
        &h.bytes32(0x44),
        &h.asset_id,
        500,
        h.default_expiry(),
    );
    assert_eq!(res_create, Err(Ok(RouteSealError::MerchantRevoked)));

    // propose_route blocked
    let res_propose = h.try_propose_route_as(&h.merchant_admin, &merchant_id, &h.recipient_b, 1);
    assert_eq!(res_propose, Err(Ok(RouteSealError::MerchantRevoked)));

    // Double revoke blocked
    let res_double_revoke = h.try_revoke_merchant_as(&h.issuer, &merchant_id);
    assert_eq!(res_double_revoke, Err(Ok(RouteSealError::MerchantRevoked)));
}

#[test]
fn t19_exact_expiry_boundary_now_equals_expires_at_rejected() {
    let h = TestHarness::new();
    let merchant_id = h.bytes32(0x23);
    h.register_active_merchant(
        &merchant_id,
        &h.merchant_admin,
        &h.recipient_a,
        &h.bytes32(0xBC),
    );
    h.mint(&h.buyer, 10_000);

    let exp1 = INITIAL_LEDGER_TIMESTAMP + 100;
    let m1 = h
        .try_create_mandate_as(
            &h.buyer,
            &h.buyer,
            &merchant_id,
            &h.bytes32(0x35),
            &h.bytes32(0x45),
            &h.asset_id,
            1_000,
            exp1,
        )
        .unwrap()
        .unwrap();

    let exp2 = INITIAL_LEDGER_TIMESTAMP + 200;
    let m2 = h
        .try_create_mandate_as(
            &h.buyer,
            &h.buyer,
            &merchant_id,
            &h.bytes32(0x36),
            &h.bytes32(0x46),
            &h.asset_id,
            1_000,
            exp2,
        )
        .unwrap()
        .unwrap();

    // now == expires_at - 1 succeeds
    h.set_timestamp(exp1 - 1);
    h.try_settle_mandate_as(&h.buyer, &m1, None, &h.buyer, &h.recipient_a, 1_000)
        .unwrap()
        .unwrap();
    assert_eq!(h.token().balance(&h.recipient_a), 1_000);

    // now == expires_at rejects with MandateExpired
    h.set_timestamp(exp2);
    let res_expired = h.try_settle_mandate_as(&h.buyer, &m2, None, &h.buyer, &h.recipient_a, 1_000);
    assert_eq!(res_expired, Err(Ok(RouteSealError::MandateExpired)));
    assert_eq!(h.token().balance(&h.recipient_a), 1_000);
}

#[test]
fn t20_replay_settlement_rejected_single_transfer_only() {
    let h = TestHarness::new();
    let merchant_id = h.bytes32(0x24);
    h.register_active_merchant(
        &merchant_id,
        &h.merchant_admin,
        &h.recipient_a,
        &h.bytes32(0xBD),
    );
    h.mint(&h.buyer, 5_000);

    let m1 = h
        .try_create_mandate_as(
            &h.buyer,
            &h.buyer,
            &merchant_id,
            &h.bytes32(0x37),
            &h.bytes32(0x47),
            &h.asset_id,
            1_000,
            h.default_expiry(),
        )
        .unwrap()
        .unwrap();

    h.try_settle_mandate_as(&h.buyer, &m1, None, &h.buyer, &h.recipient_a, 1_000)
        .unwrap()
        .unwrap();

    let res_replay = h.try_settle_mandate_as(&h.buyer, &m1, None, &h.buyer, &h.recipient_a, 1_000);
    assert_eq!(res_replay, Err(Ok(RouteSealError::MandateTerminal)));
    assert_eq!(h.token().balance(&h.recipient_a), 1_000);
    assert_eq!(h.token().balance(&h.buyer), 4_000);
}

#[test]
fn t21_competing_settlements_single_winner_deterministic() {
    let h = TestHarness::new();
    let merchant_id = h.bytes32(0x25);
    h.register_active_merchant(
        &merchant_id,
        &h.merchant_admin,
        &h.recipient_a,
        &h.bytes32(0xBE),
    );
    h.mint(&h.buyer, 5_000);

    let m1 = h
        .try_create_mandate_as(
            &h.buyer,
            &h.buyer,
            &merchant_id,
            &h.bytes32(0x38),
            &h.bytes32(0x48),
            &h.asset_id,
            1_500,
            h.default_expiry(),
        )
        .unwrap()
        .unwrap();

    let first = h.try_settle_mandate_as(&h.buyer, &m1, None, &h.buyer, &h.recipient_a, 1_500);
    assert!(first.unwrap().is_ok());

    let second = h.try_settle_mandate_as(&h.buyer, &m1, None, &h.buyer, &h.recipient_a, 1_500);
    assert_eq!(second, Err(Ok(RouteSealError::MandateTerminal)));

    assert_eq!(h.token().balance(&h.recipient_a), 1_500);
    assert_eq!(h.token().balance(&h.buyer), 3_500);
}

#[test]
fn t22_insufficient_balance_and_sac_transfer_abort_atomic_rollback() {
    let h = TestHarness::new();
    let merchant_id = h.bytes32(0x26);
    let invoice_key = h.bytes32(0x39);
    h.register_active_merchant(
        &merchant_id,
        &h.merchant_admin,
        &h.recipient_a,
        &h.bytes32(0xBF),
    );

    // (a) Insufficient buyer balance
    h.mint(&h.buyer, 999);
    let m1 = h
        .try_create_mandate_as(
            &h.buyer,
            &h.buyer,
            &merchant_id,
            &invoice_key,
            &h.bytes32(0x49),
            &h.asset_id,
            1_000,
            h.default_expiry(),
        )
        .unwrap()
        .unwrap();

    let res_insuff = h.try_settle_mandate_as(&h.buyer, &m1, None, &h.buyer, &h.recipient_a, 1_000);
    assert_eq!(res_insuff, Err(Ok(RouteSealError::TokenTransferFailed)));
    assert_eq!(h.client().get_mandate(&m1).status, MandateStatus::Active);
    let idx_a = h
        .client()
        .get_invoice_index(&h.buyer, &merchant_id, &invoice_key)
        .unwrap();
    assert_eq!(idx_a.settled_mandate, None);
    assert_eq!(idx_a.active_mandate, Some(m1.clone()));
    assert_eq!(
        h.client().try_get_receipt(&m1),
        Err(Ok(RouteSealError::MandateUnknown))
    );
    assert_eq!(h.token().balance(&h.buyer), 999);
    assert_eq!(h.token().balance(&h.recipient_a), 0);

    // (b) Top up buyer so balance is sufficient, then deauthorize recipient via SAC admin
    h.mint(&h.buyer, 1_001);
    h.set_authorized(&h.recipient_a, false);

    let res_sac_abort =
        h.try_settle_mandate_as(&h.buyer, &m1, None, &h.buyer, &h.recipient_a, 1_000);
    assert_eq!(res_sac_abort, Err(Ok(RouteSealError::TokenTransferFailed)));

    // Atomic rollback: all storage mutations rolled back
    assert_eq!(h.client().get_mandate(&m1).status, MandateStatus::Active);
    let idx_b = h
        .client()
        .get_invoice_index(&h.buyer, &merchant_id, &invoice_key)
        .unwrap();
    assert_eq!(idx_b.settled_mandate, None);
    assert_eq!(idx_b.active_mandate, Some(m1.clone()));
    assert_eq!(
        h.client().try_get_receipt(&m1),
        Err(Ok(RouteSealError::MandateUnknown))
    );
    assert_eq!(h.token().balance(&h.buyer), 2_000);
    assert_eq!(h.token().balance(&h.recipient_a), 0);
}

#[test]
fn t23_settlement_uses_immutable_mandate_asset_and_amount() {
    let h = TestHarness::new();
    let merchant_id = h.bytes32(0x27);
    h.register_active_merchant(
        &merchant_id,
        &h.merchant_admin,
        &h.recipient_a,
        &h.bytes32(0xC0),
    );
    h.mint(&h.buyer, 10_000);

    let m1 = h
        .try_create_mandate_as(
            &h.buyer,
            &h.buyer,
            &merchant_id,
            &h.bytes32(0x3A),
            &h.bytes32(0x4A),
            &h.asset_id,
            777,
            h.default_expiry(),
        )
        .unwrap()
        .unwrap();

    let receipt = h
        .try_settle_mandate_as(&h.buyer, &m1, None, &h.buyer, &h.recipient_a, 777)
        .unwrap()
        .unwrap();
    assert_eq!(receipt.asset, h.asset_id);
    assert_eq!(receipt.amount_atomic, 777);
    assert_eq!(receipt.recipient, h.recipient_a);
    assert_eq!(h.token().balance(&h.recipient_a), 777);
    assert_eq!(h.token().balance(&h.buyer), 9_223);
}

#[test]
fn t24_cancel_after_settled_rejected_no_invoice_reuse() {
    let h = TestHarness::new();
    let merchant_id = h.bytes32(0x28);
    let invoice_key = h.bytes32(0x3B);
    h.register_active_merchant(
        &merchant_id,
        &h.merchant_admin,
        &h.recipient_a,
        &h.bytes32(0xC1),
    );
    h.mint(&h.buyer, 5_000);

    let m1 = h
        .try_create_mandate_as(
            &h.buyer,
            &h.buyer,
            &merchant_id,
            &invoice_key,
            &h.bytes32(0x4B),
            &h.asset_id,
            1_000,
            h.default_expiry(),
        )
        .unwrap()
        .unwrap();
    h.try_settle_mandate_as(&h.buyer, &m1, None, &h.buyer, &h.recipient_a, 1_000)
        .unwrap()
        .unwrap();

    let res_cancel = h.try_cancel_mandate_as(&h.buyer, &m1);
    assert_eq!(res_cancel, Err(Ok(RouteSealError::MandateTerminal)));

    let res_reuse = h.try_create_mandate_as(
        &h.buyer,
        &h.buyer,
        &merchant_id,
        &invoice_key,
        &h.bytes32(0x4C),
        &h.asset_id,
        1_000,
        h.default_expiry(),
    );
    assert_eq!(res_reuse, Err(Ok(RouteSealError::InvoiceSettled)));
}

#[test]
fn t25_cancel_before_settlement_unlocks_reissue() {
    let h = TestHarness::new();
    let merchant_id = h.bytes32(0x29);
    let invoice_key = h.bytes32(0x3C);
    h.register_active_merchant(
        &merchant_id,
        &h.merchant_admin,
        &h.recipient_a,
        &h.bytes32(0xC2),
    );

    let m1 = h
        .try_create_mandate_as(
            &h.buyer,
            &h.buyer,
            &merchant_id,
            &invoice_key,
            &h.bytes32(0x4D),
            &h.asset_id,
            1_000,
            h.default_expiry(),
        )
        .unwrap()
        .unwrap();

    let cancelled = h.try_cancel_mandate_as(&h.buyer, &m1).unwrap().unwrap();
    assert_eq!(cancelled.status, MandateStatus::Cancelled);

    let idx1 = h
        .client()
        .get_invoice_index(&h.buyer, &merchant_id, &invoice_key)
        .unwrap();
    assert_eq!(idx1.active_mandate, None);
    assert_eq!(idx1.revision, 1);

    let m2 = h
        .try_create_mandate_as(
            &h.buyer,
            &h.buyer,
            &merchant_id,
            &invoice_key,
            &h.bytes32(0x4E),
            &h.asset_id,
            1_200,
            h.default_expiry(),
        )
        .unwrap()
        .unwrap();
    assert_ne!(m2, m1);

    let idx2 = h
        .client()
        .get_invoice_index(&h.buyer, &merchant_id, &invoice_key)
        .unwrap();
    assert_eq!(idx2.revision, 2);
    assert_eq!(idx2.active_mandate, Some(m2));
}

#[test]
fn t26_expire_mandate_permissionless_after_expiry_and_reissue() {
    let h = TestHarness::new();
    let merchant_id = h.bytes32(0x2A);
    let invoice_key = h.bytes32(0x3D);
    h.register_active_merchant(
        &merchant_id,
        &h.merchant_admin,
        &h.recipient_a,
        &h.bytes32(0xC3),
    );

    let exp1 = INITIAL_LEDGER_TIMESTAMP + 100;
    let m1 = h
        .try_create_mandate_as(
            &h.buyer,
            &h.buyer,
            &merchant_id,
            &invoice_key,
            &h.bytes32(0x4F),
            &h.asset_id,
            1_000,
            exp1,
        )
        .unwrap()
        .unwrap();

    // Before expiry: expire_mandate fails with MandateExpired (zero auth required)
    h.set_timestamp(exp1 - 1);
    h.clear_auths();
    let res_early = h.client().try_expire_mandate(&m1);
    assert_eq!(res_early, Err(Ok(RouteSealError::MandateExpired)));

    // At now == expires_at: expire_mandate succeeds permissionlessly with zero auth
    h.set_timestamp(exp1);
    h.clear_auths();
    let expired = h.client().try_expire_mandate(&m1).unwrap().unwrap();
    assert_eq!(expired.status, MandateStatus::Expired);

    let idx = h
        .client()
        .get_invoice_index(&h.buyer, &merchant_id, &invoice_key)
        .unwrap();
    assert_eq!(idx.active_mandate, None);

    // Reissue succeeds at revision == 2
    let m2 = h
        .try_create_mandate_as(
            &h.buyer,
            &h.buyer,
            &merchant_id,
            &invoice_key,
            &h.bytes32(0x50),
            &h.asset_id,
            1_000,
            h.now() + 500,
        )
        .unwrap()
        .unwrap();
    assert_ne!(m2, m1);
    assert_eq!(
        h.client()
            .get_invoice_index(&h.buyer, &merchant_id, &invoice_key)
            .unwrap()
            .revision,
        2
    );

    // Buyer can also cancel_mandate past expiry per DEC-06
    let exp3 = h.now() + 200;
    let m3 = h
        .try_create_mandate_as(
            &h.buyer,
            &h.buyer,
            &merchant_id,
            &h.bytes32(0x3E),
            &h.bytes32(0x51),
            &h.asset_id,
            1_000,
            exp3,
        )
        .unwrap()
        .unwrap();
    h.set_timestamp(exp3);
    let m3_cancelled = h.try_cancel_mandate_as(&h.buyer, &m3).unwrap().unwrap();
    assert_eq!(m3_cancelled.status, MandateStatus::Cancelled);
}

#[test]
fn t27_issuer_cannot_withdraw_buyer_funds_or_mutate_mandate() {
    let h = TestHarness::new();
    let merchant_id = h.bytes32(0x2B);
    h.register_active_merchant(
        &merchant_id,
        &h.merchant_admin,
        &h.recipient_a,
        &h.bytes32(0xC4),
    );
    h.mint(&h.buyer, 5_000);

    let m1 = h
        .try_create_mandate_as(
            &h.buyer,
            &h.buyer,
            &merchant_id,
            &h.bytes32(0x3F),
            &h.bytes32(0x52),
            &h.asset_id,
            1_000,
            h.default_expiry(),
        )
        .unwrap()
        .unwrap();

    // Issuer cannot settle_mandate
    let res_settle = h.try_settle_mandate_as(&h.issuer, &m1, None, &h.buyer, &h.recipient_a, 1_000);
    assert_eq!(res_settle, Err(Err(InvokeError::Abort)));

    // Issuer cannot cancel_mandate
    let res_cancel = h.try_cancel_mandate_as(&h.issuer, &m1);
    assert_eq!(res_cancel, Err(Err(InvokeError::Abort)));

    assert_eq!(h.token().balance(&h.buyer), 5_000);
    assert_eq!(h.client().get_mandate(&m1).status, MandateStatus::Active);
}

#[test]
fn t28_golden_vector_end_to_end_receipt_verification() {
    let h = TestHarness::new();

    let raw_json = include_str!("../../../test-vectors/invoice-digest-v1.json");
    let parsed: serde_json::Value =
        serde_json::from_str(raw_json).expect("valid golden vector JSON");
    let vec01 = parsed["validVectors"]
        .as_array()
        .expect("validVectors array")
        .iter()
        .find(|v| v["id"] == "vec-01-standard-invoice")
        .expect("vec-01-standard-invoice present");

    let payload_input: InvoiceDigestInput =
        serde_json::from_value(vec01["rawInput"]["payload"].clone())
            .expect("deserialize InvoiceDigestInput");
    let key_input = payload_input.to_invoice_key_input();

    let computed_key = compute_invoice_key(&key_input).expect("compute_invoice_key");
    let computed_digest = compute_invoice_digest(&payload_input).expect("compute_invoice_digest");

    let expected_key_bytes = hex::decode(vec01["expectedInvoiceKeyHex"].as_str().unwrap()).unwrap();
    let expected_digest_bytes =
        hex::decode(vec01["expectedInvoiceDigestHex"].as_str().unwrap()).unwrap();
    assert_eq!(computed_key.as_slice(), expected_key_bytes.as_slice());
    assert_eq!(computed_digest.as_slice(), expected_digest_bytes.as_slice());

    let merchant_id_bytes: [u8; 32] = hex::decode(payload_input.merchant_id.as_str())
        .unwrap()
        .try_into()
        .unwrap();
    let merchant_id = BytesN::from_array(&h.env, &merchant_id_bytes);
    let invoice_key = BytesN::from_array(&h.env, &computed_key);
    let invoice_digest = BytesN::from_array(&h.env, &computed_digest);

    h.register_active_merchant(
        &merchant_id,
        &h.merchant_admin,
        &h.recipient_a,
        &h.bytes32(0xC5),
    );
    let amount: i128 = payload_input.amount_atomic.parse().unwrap();
    h.mint(&h.buyer, amount);

    let m1 = h
        .try_create_mandate_as(
            &h.buyer,
            &h.buyer,
            &merchant_id,
            &invoice_key,
            &invoice_digest,
            &h.asset_id,
            amount,
            h.default_expiry(),
        )
        .unwrap()
        .unwrap();

    let receipt = h
        .try_settle_mandate_as(&h.buyer, &m1, None, &h.buyer, &h.recipient_a, amount)
        .unwrap()
        .unwrap();

    let stored_mandate: Mandate = h.client().get_mandate(&m1);
    let stored_receipt: SettlementReceipt = h.client().get_receipt(&m1);
    let stored_index: InvoiceIndex = h
        .client()
        .get_invoice_index(&h.buyer, &merchant_id, &invoice_key)
        .unwrap();

    assert_eq!(stored_mandate.invoice_key, invoice_key);
    assert_eq!(stored_mandate.invoice_digest, invoice_digest);
    assert_eq!(stored_receipt, receipt);
    assert_eq!(stored_receipt.invoice_digest, invoice_digest);
    assert_eq!(stored_index.invoice_key, invoice_key);
    assert_eq!(stored_index.settled_mandate, Some(m1));
}

#[test]
fn t29_persistent_storage_ttl_extended_for_settled_locks_and_receipt() {
    let h = TestHarness::new();
    let merchant_id = h.bytes32(0x2C);
    let invoice_key = h.bytes32(0x40);
    h.register_active_merchant(
        &merchant_id,
        &h.merchant_admin,
        &h.recipient_a,
        &h.bytes32(0xC6),
    );
    h.mint(&h.buyer, 5_000);

    let m1 = h
        .try_create_mandate_as(
            &h.buyer,
            &h.buyer,
            &merchant_id,
            &invoice_key,
            &h.bytes32(0x53),
            &h.asset_id,
            1_000,
            h.default_expiry(),
        )
        .unwrap()
        .unwrap();

    h.try_settle_mandate_as(&h.buyer, &m1, None, &h.buyer, &h.recipient_a, 1_000)
        .unwrap()
        .unwrap();

    h.env.as_contract(&h.contract_id, || {
        let expected_ceiling = h.env.storage().max_ttl().saturating_sub(100);

        let ttl_mandate = h
            .env
            .storage()
            .persistent()
            .get_ttl(&DataKey::Mandate(m1.clone()));
        let ttl_index = h.env.storage().persistent().get_ttl(&DataKey::InvoiceIndex(
            h.buyer.clone(),
            merchant_id.clone(),
            invoice_key.clone(),
        ));
        let ttl_receipt = h
            .env
            .storage()
            .persistent()
            .get_ttl(&DataKey::Receipt(m1.clone()));

        assert_eq!(ttl_mandate, expected_ceiling);
        assert_eq!(ttl_index, expected_ceiling);
        assert_eq!(ttl_receipt, expected_ceiling);
    });
}

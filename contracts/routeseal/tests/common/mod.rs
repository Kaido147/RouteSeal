#![allow(dead_code)]

use routeseal::{
    Mandate, Merchant, RouteProposal, RouteSealContract, RouteSealContractClient, RouteSealError,
    SettlementReceipt,
};
use soroban_sdk::{
    testutils::{Address as _, Events as _, IssuerFlags, Ledger as _, MockAuth, MockAuthInvoke},
    token,
    xdr::{ContractEventBody, ScVal},
    Address, BytesN, Env, Event, IntoVal, InvokeError, Val, Vec as SorobanVec,
};

pub const INITIAL_LEDGER_TIMESTAMP: u64 = 1_700_000_000;
pub const INITIAL_LEDGER_SEQUENCE: u32 = 100;

pub type TryResult<T> =
    Result<Result<T, soroban_sdk::ConversionError>, Result<RouteSealError, InvokeError>>;

pub struct TestHarness {
    pub env: Env,
    pub contract_id: Address,
    pub asset_id: Address,
    pub asset_admin: Address,
    pub issuer: Address,
    pub merchant_admin: Address,
    pub recipient_a: Address,
    pub recipient_b: Address,
    pub buyer: Address,
    pub attacker: Address,
}

impl TestHarness {
    pub fn new() -> Self {
        let env = Env::default();
        env.ledger().with_mut(|li| {
            li.timestamp = INITIAL_LEDGER_TIMESTAMP;
            li.sequence_number = INITIAL_LEDGER_SEQUENCE;
        });

        let asset_admin = Address::generate(&env);
        let sac = env.register_stellar_asset_contract_v2(asset_admin.clone());
        sac.issuer().set_flag(IssuerFlags::RevocableFlag);
        let asset_id = sac.address();

        let issuer = Address::generate(&env);
        let merchant_admin = Address::generate(&env);
        let recipient_a = Address::generate(&env);
        let recipient_b = Address::generate(&env);
        let buyer = Address::generate(&env);
        let attacker = Address::generate(&env);

        let contract_id = env.register(RouteSealContract, (&issuer, &asset_id));

        Self {
            env,
            contract_id,
            asset_id,
            asset_admin,
            issuer,
            merchant_admin,
            recipient_a,
            recipient_b,
            buyer,
            attacker,
        }
    }

    pub fn client(&self) -> RouteSealContractClient<'_> {
        RouteSealContractClient::new(&self.env, &self.contract_id)
    }

    pub fn token(&self) -> token::TokenClient<'_> {
        token::TokenClient::new(&self.env, &self.asset_id)
    }

    pub fn sac_admin(&self) -> token::StellarAssetClient<'_> {
        token::StellarAssetClient::new(&self.env, &self.asset_id)
    }

    pub fn bytes32(&self, fill: u8) -> BytesN<32> {
        BytesN::from_array(&self.env, &[fill; 32])
    }

    pub fn set_timestamp(&self, timestamp: u64) {
        self.env.ledger().with_mut(|li| {
            li.timestamp = timestamp;
        });
    }

    pub fn now(&self) -> u64 {
        self.env.ledger().timestamp()
    }

    pub fn default_expiry(&self) -> u64 {
        self.now() + 3_600
    }

    pub fn mint(&self, to: &Address, amount: i128) {
        self.env.mock_auths(&[MockAuth {
            address: &self.asset_admin,
            invoke: &MockAuthInvoke {
                contract: &self.asset_id,
                fn_name: "mint",
                args: (to.clone(), amount).into_val(&self.env),
                sub_invokes: &[],
            },
        }]);
        self.sac_admin().mint(to, &amount);
    }

    pub fn set_authorized(&self, id: &Address, authorize: bool) {
        self.env.mock_auths(&[MockAuth {
            address: &self.asset_admin,
            invoke: &MockAuthInvoke {
                contract: &self.asset_id,
                fn_name: "set_authorized",
                args: (id.clone(), authorize).into_val(&self.env),
                sub_invokes: &[],
            },
        }]);
        self.sac_admin().set_authorized(id, &authorize);
    }

    pub fn mock_contract_auth(&self, signer: &Address, fn_name: &str, args: SorobanVec<Val>) {
        self.env.mock_auths(&[MockAuth {
            address: signer,
            invoke: &MockAuthInvoke {
                contract: &self.contract_id,
                fn_name,
                args,
                sub_invokes: &[],
            },
        }]);
    }

    pub fn clear_auths(&self) {
        self.env.mock_auths(&[]);
    }

    pub fn try_propose_merchant_as(
        &self,
        signer: &Address,
        merchant_id: &BytesN<32>,
        admin: &Address,
        initial_recipient: &Address,
        identity_digest: &BytesN<32>,
    ) -> TryResult<()> {
        self.mock_contract_auth(
            signer,
            "propose_merchant",
            (
                merchant_id.clone(),
                admin.clone(),
                initial_recipient.clone(),
                identity_digest.clone(),
            )
                .into_val(&self.env),
        );
        self.client()
            .try_propose_merchant(merchant_id, admin, initial_recipient, identity_digest)
    }

    pub fn try_accept_merchant_as(
        &self,
        signer: &Address,
        merchant_id: &BytesN<32>,
    ) -> TryResult<Merchant> {
        self.mock_contract_auth(
            signer,
            "accept_merchant",
            (merchant_id.clone(),).into_val(&self.env),
        );
        self.client().try_accept_merchant(merchant_id)
    }

    pub fn register_active_merchant(
        &self,
        merchant_id: &BytesN<32>,
        admin: &Address,
        initial_recipient: &Address,
        identity_digest: &BytesN<32>,
    ) -> Merchant {
        self.try_propose_merchant_as(
            &self.issuer,
            merchant_id,
            admin,
            initial_recipient,
            identity_digest,
        )
        .unwrap()
        .unwrap();
        self.try_accept_merchant_as(admin, merchant_id)
            .unwrap()
            .unwrap()
    }

    pub fn try_propose_route_as(
        &self,
        signer: &Address,
        merchant_id: &BytesN<32>,
        proposed_recipient: &Address,
        proposal_nonce: u64,
    ) -> TryResult<RouteProposal> {
        self.mock_contract_auth(
            signer,
            "propose_route",
            (
                merchant_id.clone(),
                proposed_recipient.clone(),
                proposal_nonce,
            )
                .into_val(&self.env),
        );
        self.client()
            .try_propose_route(merchant_id, proposed_recipient, &proposal_nonce)
    }

    pub fn try_approve_route_as(
        &self,
        signer: &Address,
        merchant_id: &BytesN<32>,
        proposal_nonce: u64,
    ) -> TryResult<Merchant> {
        self.mock_contract_auth(
            signer,
            "approve_route",
            (merchant_id.clone(), proposal_nonce).into_val(&self.env),
        );
        self.client()
            .try_approve_route(merchant_id, &proposal_nonce)
    }

    pub fn rotate_route(
        &self,
        merchant_id: &BytesN<32>,
        admin: &Address,
        new_recipient: &Address,
        proposal_nonce: u64,
    ) -> Merchant {
        self.try_propose_route_as(admin, merchant_id, new_recipient, proposal_nonce)
            .unwrap()
            .unwrap();
        self.try_approve_route_as(&self.issuer, merchant_id, proposal_nonce)
            .unwrap()
            .unwrap()
    }

    pub fn try_revoke_merchant_as(
        &self,
        signer: &Address,
        merchant_id: &BytesN<32>,
    ) -> TryResult<()> {
        self.mock_contract_auth(
            signer,
            "revoke_merchant",
            (merchant_id.clone(),).into_val(&self.env),
        );
        self.client().try_revoke_merchant(merchant_id)
    }

    #[allow(clippy::too_many_arguments)]
    pub fn try_create_mandate_as(
        &self,
        signer: &Address,
        buyer: &Address,
        merchant_id: &BytesN<32>,
        invoice_key: &BytesN<32>,
        invoice_digest: &BytesN<32>,
        asset: &Address,
        amount_atomic: i128,
        expires_at: u64,
    ) -> TryResult<BytesN<32>> {
        self.mock_contract_auth(
            signer,
            "create_mandate",
            (
                buyer.clone(),
                merchant_id.clone(),
                invoice_key.clone(),
                invoice_digest.clone(),
                asset.clone(),
                amount_atomic,
                expires_at,
            )
                .into_val(&self.env),
        );
        self.client().try_create_mandate(
            buyer,
            merchant_id,
            invoice_key,
            invoice_digest,
            asset,
            &amount_atomic,
            &expires_at,
        )
    }

    pub fn try_cancel_mandate_as(
        &self,
        signer: &Address,
        mandate_id: &BytesN<32>,
    ) -> TryResult<Mandate> {
        self.mock_contract_auth(
            signer,
            "cancel_mandate",
            (mandate_id.clone(),).into_val(&self.env),
        );
        self.client().try_cancel_mandate(mandate_id)
    }

    pub fn try_settle_mandate_as(
        &self,
        signer: &Address,
        mandate_id: &BytesN<32>,
        expected_recipient: Option<Address>,
        sub_buyer: &Address,
        sub_recipient: &Address,
        sub_amount: i128,
    ) -> TryResult<SettlementReceipt> {
        self.try_settle_mandate_with_sub_contract_as(
            signer,
            mandate_id,
            expected_recipient,
            &self.asset_id,
            sub_buyer,
            sub_recipient,
            sub_amount,
        )
    }

    #[allow(clippy::too_many_arguments)]
    pub fn try_settle_mandate_with_sub_contract_as(
        &self,
        signer: &Address,
        mandate_id: &BytesN<32>,
        expected_recipient: Option<Address>,
        sub_contract: &Address,
        sub_buyer: &Address,
        sub_recipient: &Address,
        sub_amount: i128,
    ) -> TryResult<SettlementReceipt> {
        self.env.mock_auths(&[MockAuth {
            address: signer,
            invoke: &MockAuthInvoke {
                contract: &self.contract_id,
                fn_name: "settle_mandate",
                args: (mandate_id.clone(), expected_recipient.clone()).into_val(&self.env),
                sub_invokes: &[MockAuthInvoke {
                    contract: sub_contract,
                    fn_name: "transfer",
                    args: (sub_buyer.clone(), sub_recipient.clone(), sub_amount)
                        .into_val(&self.env),
                    sub_invokes: &[],
                }],
            },
        }]);
        self.client()
            .try_settle_mandate(mandate_id, &expected_recipient)
    }

    pub fn try_settle_mandate_inner_auth_only(
        &self,
        mandate_id: &BytesN<32>,
        expected_recipient: Option<Address>,
        sub_buyer: &Address,
        sub_recipient: &Address,
        sub_amount: i128,
    ) -> TryResult<SettlementReceipt> {
        self.env.mock_auths(&[MockAuth {
            address: sub_buyer,
            invoke: &MockAuthInvoke {
                contract: &self.asset_id,
                fn_name: "transfer",
                args: (sub_buyer.clone(), sub_recipient.clone(), sub_amount).into_val(&self.env),
                sub_invokes: &[],
            },
        }]);
        self.client()
            .try_settle_mandate(mandate_id, &expected_recipient)
    }

    pub fn assert_contract_event<E: Event>(&self, expected: E, expected_topic: &str) {
        let contract_events = self
            .env
            .events()
            .all()
            .filter_by_contract(&self.contract_id);
        assert_eq!(
            contract_events,
            std::vec![expected.to_xdr(&self.env, &self.contract_id)],
            "unexpected RouteSeal contract event for topic {expected_topic}"
        );
        let raw_event = &contract_events.events()[0];
        let ContractEventBody::V0(body) = &raw_event.body;
        match body.topics.first() {
            Some(ScVal::Symbol(sym)) => {
                assert_eq!(sym.0.as_slice(), expected_topic.as_bytes());
            }
            other => panic!("expected Symbol topic[0] '{expected_topic}', got {other:?}"),
        }
    }

    pub fn assert_no_contract_events(&self) {
        let contract_events = self
            .env
            .events()
            .all()
            .filter_by_contract(&self.contract_id);
        assert!(
            contract_events.events().is_empty(),
            "expected zero RouteSeal contract events, found {}",
            contract_events.events().len()
        );
    }
}

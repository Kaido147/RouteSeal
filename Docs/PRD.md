# RouteSeal — Product Requirements Document (PRD)

**Product:** RouteSeal — Verifiable Merchant Payment Authorization on Stellar  
**Document:** Product Requirements Document  
**Version:** 1.0 (Hackathon MVP specification)  
**Prepared:** December 18, 2026  
**Status:** Approved product direction; implementation specification, not proof of deployment  
**Source of truth:** `Product Brief.md` (RouteSeal v1.0), plus the explicit decisions in this PRD  
**Target event:** Build Your Bridge Hackathon / Stellar Passport  
**Target submission:** December 20, 2026 — verify exact cutoff and eligibility in the live organizer portal  
**Target network:** Stellar **Testnet only**  
**Product category:** B2B payments; verified payee authorization; payment-security infrastructure

> **Product statement:** RouteSeal helps businesses pay the **right supplier, to the right account, for the right invoice**. It links issuer-attested business receiving authority, an exact buyer-approved payment mandate, and contract-enforced Stellar settlement, with independently verifiable evidence of the result.

> **Hackathon disclosure:** The identity issuer and businesses in the MVP are simulated. The prototype does not perform real KYB, guarantee invoice authenticity, guarantee delivery, reserve payer funds, or prevent payments sent outside RouteSeal. No production money will be used.

---

## 1. Executive Summary

RouteSeal addresses payment-redirection risk in business-to-business supplier payments. A valid-looking invoice or payment message may identify the wrong recipient because the address was altered, an impersonator submitted replacement instructions, the supplier's previous route was revoked, or a buyer's old approval was incorrectly reused after payment details changed.

RouteSeal separates three assertions that are often conflated:

1. **Business identity:** A designated issuer recognizes a merchant identity.
2. **Receiving authority:** That merchant has an issuer-accepted, currently authorized Stellar receiving route, controlled through an appropriate business administrator.
3. **Payment authorization:** A buyer explicitly authorizes a specific invoice/payment reference, recipient address, route version, asset, amount, and expiry.

The Soroban contract checks these conditions at **settlement**, not just in a web form. Settlement requires fresh buyer authorization and an actual token transfer. A change to the supplier's receiving route never silently changes an outstanding buyer mandate. A public proof viewer reads contract state and transaction evidence without asking users to trust RouteSeal's own database.

**MVP deliverable:** One narrowly scoped Soroban contract, a React interface for issuer/supplier/buyer/verifier roles, Freighter signing, a supported testnet token, documented contract tests, and a demonstrable legitimate payment plus blocked manipulation. Optional Fystack integration is **not** on the critical path.

### 1.1 Product decision

**GO** for a hackathon-scale technical proof. This is not a finding of product-market fit or a claim of first-in-the-world novelty. The differentiated *workflow* combines issuer-recognized supplier authority, immutable buyer-specific payment terms, route-version protection, contract-enforced settlement, and an external proof view. Each underlying primitive has substantial prior art.

### 1.2 Non-negotiable principles

- **Human authorization:** No AI chooses or executes payments.
- **No escrow in MVP:** Creating a mandate does **not** move, lock, guarantee, or reserve buyer funds.
- **No silent redirection:** A new supplier address requires a new buyer authorization.
- **Contract, not badge, enforces payment:** Frontend warnings alone are insufficient.
- **Single-payment state:** One mandate cannot settle twice; one normalized invoice reference cannot have multiple live mandates for the same buyer/merchant in the registry.
- **Minimal data:** Actual invoices and identity documents stay off-chain.
- **Explicit trust:** A mock issuer is not real-world business verification.
- **Safe language:** Never imply RouteSeal protects transactions conducted outside its contract.

---

## 2. Context, Problem, and Opportunity

### 2.1 Problem statement

A buyer may recognize a supplier and intend to pay an authentic obligation, but the final payout address may not be the one the supplier actually authorized **or** the one the buyer approved. Existing invoices, messages, supplier master data, and payment systems can disagree. A normal token transfer proves that money moved; it does not necessarily establish the commercial authority behind the destination.

### 2.2 Important failure modes

| Failure | Example | RouteSeal MVP response |
|---|---|---|
| Modified invoice | A wallet in an invoice is replaced | Buyer-approved recipient is immutable; inconsistent or unregistered address cannot become the mandate route |
| Unauthorized route update | Attacker proposes supplier's new wallet | Merchant-admin authorization (and issuer confirmation for activation) is required |
| Stale payee instructions | Supplier changes active receiving route | Older route-version mandates become **stale** and are not settleable |
| Duplicate payment | Same mandate submitted twice | Terminal settlement state rejects the second call |
| Expired approval | Delayed invoice paid after its deadline | Settlement rejects when `now >= expires_at` |
| Revoked identity | Issuer revokes merchant before payment | Outstanding settlement rejects; historical settlement isn't reversed |
| Wrong or missing token authorization | Payer has not approved spend / recipient cannot receive token | Transaction fails without paying or marking the mandate settled |
| Unverifiable payment explanation | A third party sees only a transaction hash | Read-only verifier connects merchant authority, mandate, asset movement, and on-chain status |

### 2.3 Target users

| Persona | Situation | Primary job-to-be-done |
|---|---|---|
| **Buyer / finance operator** (primary) | Paying suppliers via Stellar assets | Know the authorized recipient and approve one exact payment |
| **Supplier / merchant administrator** | Receiving recurring buyer payments | Establish and maintain a trustworthy receiving route; propose route changes without misleading buyers |
| **Identity issuer** (demo role) | Validating merchant route authority | Attest merchant/route and revoke compromised or invalid records |
| **Independent verifier** | Checking a payment after the fact | Inspect authorization-to-settlement evidence independently of the RouteSeal interface |
| **Wallet/treasury infrastructure provider** | Enabling transaction signing | Support user-controlled signing and optionally approved treasury operations |

**Initial market hypothesis:** Importers, distributors, SMEs and accounts-payable teams making repeat, meaningful-value supplier payments. No interviews or willingness-to-pay evidence yet establish demand for this exact implementation.

### 2.4 Why not just a normal Stellar multisig account?

A stable Stellar account can already change signers without changing its address, and wallet products can maintain allowlists. RouteSeal must therefore add **buyer-specific commercial authority**: who approved which invoice, to which issuer-recognized merchant, under which route version, amount, asset and expiry; with the actual settlement and an independent proof bound to that approval. RouteSeal is **not** primarily a wallet or replacement for multisig.

---

## 3. Goals, Non-Goals, and Success Measures

### 3.1 Product goals

**G1 — Prevent silent redirect within the protocol.** An authorized invoice payment may only be made to the exact recipient bound to its mandate, and only while the corresponding merchant route/issuer status remains valid.

**G2 — Make recipient changes explicit.** Supplier route activation uses merchant authority plus issuer confirmation; existing mandates are never rewritten. Buyer must cancel/replace an outstanding stale mandate and authorize the new route.

**G3 — Transfer actual testnet value under human control.** Buyer signs the settlement; the Soroban contract invokes the approved token's transfer from buyer to recipient. Creating a mandate alone grants no future unattended debit authorization.

**G4 — Provide independent evidence.** A third party can query the deployment's contract and network, inspect the settled mandate and available transaction result, and verify that the contract paid according to the recorded mandate.

**G5 — Be demoable and auditable.** The repository contains reproducible tests and a short, coherent flow showing a genuine payment, a blocked redirection or stale route, and a proof view.

### 3.2 Non-goals (MVP)

- True legal-entity onboarding/KYB or real vLEI/KERI validation.
- A new custom custody wallet, full multisig wallet or proprietary account-abstraction framework.
- Automatic supplier invoice authenticity or physical goods verification.
- Escrow, guarantees, lending, credit, yield, FX, fiat payouts or cross-chain bridging.
- Automated payment approval, AI agents, card rails or real production funds.
- Detecting fraud in transfers made outside RouteSeal.
- Enterprise ERP, tax invoicing, invoice-dispute management or a general accounting product.
- Production identity-governance, formal smart-contract audit, or indefinite data retention guarantees.

### 3.3 Hackathon success / acceptance gates

| Gate | Pass condition | Priority |
|---|---|---|
| **SG-01 Contract enforcement** | Successful protected transfer and at least one manipulated attempt rejected **by the contract**, with state and balances unchanged for the rejected call | P0 |
| **SG-02 Explicit payer consent** | Buyer must sign settlement; creating a mandate does not transfer funds | P0 |
| **SG-03 Route continuity** | Route activation increments version; earlier outstanding mandates fail to settle until deliberately replaced | P0 |
| **SG-04 Idempotency** | Second settlement of same mandate is rejected | P0 |
| **SG-05 Valid proof** | Read-only viewer reconstructs the recorded authorization and settlement using Stellar state and transaction evidence | P0 |
| **SG-06 Honest disclosures** | UI and README clearly say Testnet + mock issuer, no real KYB or guarantee | P0 |
| **SG-07 Reproducibility** | Clean `README`, test commands, deployment IDs and verified transaction links | P0 |
| **SG-08 Sponsor extension** | Fystack demonstrates a supported, genuinely integrated Stellar wallet workflow if confirmed | P2 |

**No numeric success/win probability is asserted.** Qualitative success means credible security properties, clear user value and reproducible Stellar integration.

---

## 4. Scope and Release Priorities

### 4.1 P0 — Required hackathon version

1. Mock trusted issuer proposes one merchant registration; merchant admin accepts it with a separate wallet authorization; issuer can later revoke it.
2. Supplier merchant admin proposes an initial receiving address and a later replacement; issuer confirms activation.
3. Buyer creates one unique invoice-bound payment mandate, including amount, permitted asset, immutable recipient and route version.
4. Buyer signs settlement from their own account; contract checks all terms and performs a supported testnet-token transfer.
5. Contract rejects unauthorized issuer/merchant actions, wrong destination, expired mandates, stale routes, revoked merchants and double settlement.
6. Buyer can cancel a pending mandate and authorize a replacement for the same normalized invoice.
7. Read-only verifier shows merchant/route reference, mandate, settled amount/recipient, and independently sourced transaction evidence.
8. Minimal web app with role-oriented paths, Freighter integration, transaction confirmation, testnet warnings and understandable errors.
9. Contract tests, README, demo script and public transaction evidence.

### 4.2 P1 — Important if P0 is stable

- Explicit `expire_mandate` housekeeping flow and reissue UX.
- Friendly explanation of why a payment is stale or revoked.
- Merchant-admin route-proposal cancellation; issuer rejection of proposal.
- Persisted UI cache for off-chain invoice descriptions (with on-chain truth authoritative).
- UX polish, accessible status labels, wallet/network onboarding.

### 4.3 P2 — Optional or post-hackathon

- Fystack sandbox integration for **documented** Stellar wallet functions; not assumed to sign Soroban contract calls.
- Real KYB or qualified vLEI verification.
- Multi-issuer governance, revocation registry and emergency recovery.
- Smart-contract merchant vaults, organizational multi-approval, hosted APIs and ERP integrations.
- Institutional-grade indexer, archival service, security assessment and production controls.

### 4.4 Explicit fallback if schedule slips

Retain `register -> approve route -> create mandate -> settle -> block bad transfer -> view proof`. Drop optional sponsor integration, richer dashboards, role switching and complex recovery first. Do **not** weaken signer validation, route-version enforcement or the real token-transfer proof to preserve UI features.

---

## 5. End-to-End User Journeys

### 5.1 UJ-01 — Issuer proposes, merchant accepts registration

**Preconditions:** RouteSeal contract deployed to Testnet, trusted issuer account configured at deployment, supplier admin wallet available.

1. The mock issuer opens **Issuer > Propose merchant registration**.
2. Issuer enters fictional merchant display name, merchant reference, admin Stellar address, initial receiving account, and identity-attestation digest. The UI warns that this is **demo verification**.
3. Issuer signs `propose_merchant`; the contract records a pending registration but **does not activate the merchant**.
4. Supplier admin connects their own wallet, reviews the exact pending merchant ID/recipient, and signs `accept_merchant` in a **separate transaction**. This avoids requiring two different wallets to authorize one Soroban invocation during the hackathon.
5. Contract verifies the accepting account matches the designated admin and activates the approved merchant at route version `1`.
6. UI displays merchant ID, route version `1`, active recipient and contract explorer link.

**Acceptance:** Untrusted issuer cannot propose; a different admin cannot accept; a pending registration is not payment-eligible; duplicate merchant ID rejects. The issuer's original pending identity and route fields cannot be rewritten by an unrelated actor.

### 5.2 UJ-02 — Supplier prepares an invoice-bound payment request

1. Supplier enters a stable invoice reference, descriptive note (off-chain only), amount, chosen allowed asset, buyer address and expiration.
2. App constructs a deterministic **invoice key** for per-buyer/per-merchant duplicate prevention and a deterministic **invoice digest** of normalized commercial payment fields.
3. App resolves the merchant's **currently authorized route** directly from the contract; doesn't trust a pasted wallet in the invoice.
4. Supplier shares the payment request URL or structured JSON with the buyer.
5. Buyer opens an approval screen showing merchant identity, issuer, exact recipient, route version, amount, asset, invoice reference and expiration.

**Acceptance:** A changed wallet in an off-chain request is clearly flagged as inconsistent with the contract. Such a request cannot silently change the contract's authorized merchant route.

### 5.3 UJ-03 — Buyer creates an authorized mandate

1. Buyer connects Freighter on Stellar **Testnet**.
2. Buyer checks issuer and merchant details, invoice reference/digest, route version and payment terms.
3. Buyer clicks **Approve payment terms** and signs the mandate-creation invocation.
4. Contract requires buyer authorization; validates merchant active status, current route, allowed asset, positive amount, expiry and unique active invoice key.
5. Contract creates mandate `Active` with **immutable** recipient and route version.
6. UI displays **Approved, not yet paid** and clearly states no funds are reserved.

**Acceptance:** No asset balance changes at mandate creation. Unauthorized buyers cannot create a mandate in another buyer's name. Attempting a second live mandate for the same scoped invoice rejects.

### 5.4 UJ-04 — Buyer executes an authorized payment

1. Buyer selects an `Active` mandate and reviews a final confirmation screen.
2. Buyer clicks **Pay approved recipient** and signs the settlement invocation (including required token-transfer authorization).
3. Contract checks current merchant identity status and route version; stored address; unchanged amount and asset; unexpired mandate; unique unsettled invoice.
4. Token contract transfers from buyer directly to recorded recipient under the buyer's authorization.
5. In the same atomic contract invocation, mandate becomes `Settled`, invoice index becomes closed, and receipt/event data are recorded.
6. UI waits for confirmed on-chain result before showing success.

**Acceptance:** Exactly the expected testnet asset and amount arrive at the recorded recipient; sender balance decreases accordingly. If token transfer fails, mandate stays unsettled and no partial success is displayed.

### 5.5 UJ-05 — Attacker attempts payment redirection

1. An attacker alters an off-chain invoice link or supplies a different receiving address.
2. Buyer screen checks the supplied address against the contract's recorded active merchant route; UI warns and disables ordinary approval of the mismatched request.
3. **Contract enforcement proof:** An unauthorized route proposal/activation, creation with a caller-supplied fake merchant route, or settlement with a mismatched destination **must fail on-chain**; design the method interface so an unapproved recipient cannot be sent funds.
4. Evidence shows balances and mandate state unchanged after the failed invocation.

**Acceptance:** Not merely a red UI warning. A unit/integration test makes the equivalent malicious invocation fail under contract authorization rules.

### 5.6 UJ-06 — Supplier changes receiving account

1. Supplier admin submits `propose_route` for a new recipient account. The old receiving route remains active pending approval.
2. Trusted issuer reviews and authorizes activation; contract changes route address, increments a strictly increasing route version and emits an update event.
3. Any existing unsettled mandate bound to an older version becomes **effectively stale**. The contract does not rewrite its recipient or move funds.
4. Buyer sees **Recipient instructions changed — reapproval required**.
5. Buyer cancels old mandate and creates a new mandate for the same invoice key, with the new authorized route and fresh consent.
6. Buyer signs settlement. Payment goes only to the newly authorized, buyer-approved address.

**Acceptance:** Old mandate cannot settle after route activation, even if the new route later changes back to the old address. **Version**, not address comparison alone, controls eligibility.

### 5.7 UJ-07 — Merchant or mandate is revoked / expires

- If issuer revokes merchant before settlement, any outstanding mandate fails to settle. Revocation does **not** retroactively reverse previous transfers.
- If buyer cancels a mandate, it becomes terminal `Cancelled`, and cannot settle.
- If `current_ledger_time >= expires_at`, settlement fails. A separate `expire_mandate` operation (may be called by anyone) closes its invoice index so a new mandate can be authorized.
- Issuer must not be able to arbitrarily withdraw buyer funds or rewrite a buyer mandate.

### 5.8 UJ-08 — Independent third-party verification

1. Third party opens `/verify/<mandate_id>` or enters an ID; no connected wallet or RouteSeal login is needed.
2. Page queries configured **Stellar Testnet RPC** and exact contract ID; it does not take the claimed status from a proprietary API as authoritative.
3. Viewer reads mandate and recorded receipt, route version/merchant record, asset and amount, and available verified transaction outcome/contract events.
4. Page distinguishes `Mandate approved`, `Paid`, `Cancelled`, `Expired`, `Stale`, or `Revoked/blocked` rather than conflating approval with payment.
5. A paid record shows the verified recipient and amount, settlement ledger/time and a transaction-explorer link when the transaction hash is available.
6. Verification includes a limitation note: issuer's real-world assertion is only a demo claim.

**Acceptance:** An independent browser session can verify a settled mandate without trusting any app-owned invoice database or logged-in seller view. Historical issuer and route conditions are explained from recorded settlement evidence, not inferred solely from today's merchant status.

---

## 6. Information Architecture, Screens, and UX

### 6.1 Public route map

| URL/Screen | Role | Primary content/actions | Priority |
|---|---|---|---|
| `/` Landing | Public | Problem, concept, Testnet disclosure, Connect wallet, demo flow | P1 |
| `/issuer` Demo identity console | Issuer | Register/revoke merchant; review route proposal | P0 (could be CLI-backed initially) |
| `/supplier` Supplier console | Supplier admin | Identity/route status, create payment request, propose new route | P0 |
| `/pay/:requestId` Buyer review | Buyer | Verified merchant, exact route, invoice, asset, amount, expiry, create mandate | P0 |
| `/mandates/:id` Mandate detail | Buyer/supplier | Status, pay/cancel, route-change warning, transaction link | P0 |
| `/verify/:id` Proof viewer | Anyone | Read-only, independent source and settlement comparison | P0 |
| `/demo` Guided walkthrough | Public | Demo controls/role instructions, reset notes, known limitations | P1 |

### 6.2 Buyer authorization screen fields

**Required, visible before signing:** merchant display name (**demo only**), merchant ID, issuer name/address, current status, approved recipient Stellar address (copyable, full address available), route version, invoice reference and digest, asset code/issuer and token contract ID, exact amount and network, expiry, and clear “approve only / not paid” copy.

**Explicit buttons:** `Approve terms`, `Pay approved recipient`, `Cancel mandate`, `Verify proof` (state dependent). Avoid generic `Continue` for financial actions.

### 6.3 User-visible states

| State | Label | Action |
|---|---|---|
| No wallet | Connect Stellar wallet | Connect Freighter |
| Wrong chain | Switch to Stellar Testnet | Show network instructions, no signing |
| Unregistered merchant | Merchant not verified by demo issuer | Block protected mandate; issuer workflow |
| Active merchant + route | Verified by **demo issuer** | Show all payment details |
| Mandate active | Approved — not paid | Buyer can pay or cancel |
| Mandate stale | Payee route changed | Block payment; cancel and reapprove |
| Mandate expired | Authorization expired | Expire/close and create new mandate |
| Merchant revoked | Merchant authority revoked | Block payment; show issuer status |
| Settlement pending | Awaiting network confirmation | Do not report success yet |
| Settlement succeeded | Paid on Stellar Testnet | Show proof and explorer link |
| Transaction failed | Payment not completed | Show precise reason; allow safe retry |
| Verification unavailable | Cannot verify on-chain currently | Never replace with false “verified” |

### 6.4 UX / content guardrails

- Testnet banner on every financial page; all assets explicitly labeled `testnet`.
- Demo identity badge reads **“Demo issuer attested”**, not “government verified” or “KYC approved.”
- If payment is blocked, say whether **funds moved** (normally no on failed atomic call) and what the user must do.
- Show wallet/contract errors without dumping sensitive data. Avoid implying on-chain approval constitutes delivery confirmation.
- User must see full address or a reliable inspect/copy mechanism; shortened addresses only as secondary display.
- Accessible labels, keyboard actions, visible focus, non-color-only statuses and contrast-aware controls.

---

## 7. Requirements Catalog

All requirements below use IDs for implementation and acceptance-test traceability.

| ID | Requirement | Priority | Acceptance evidence |
|---|---|---|---|
| **FR-01** | Configure exactly one mock trusted issuer and allowed settlement asset at deployment; reject reinitialization | P0 | Contract test |
| **FR-02** | Register unique merchant through issuer-signed proposal and separate merchant-admin acceptance | P0 | Successful and rejected two-step registration tests |
| **FR-03** | Record merchant ID, identity digest, issuer, admin, active receiving route and version | P0 | Read-only query |
| **FR-04** | Only authorized merchant admin can propose a new route; proposal alone cannot activate it | P0 | Authorization test |
| **FR-05** | Only issuer can approve/activate a pending route; version strictly increments | P0 | Valid and rejected update tests |
| **FR-06** | Issuer can revoke a merchant; revoked merchant cannot be used for new or unsettled payments | P0 | Revocation test |
| **FR-07** | Create an immutable buyer mandate after buyer authorization and all current merchant checks | P0 | State and auth test |
| **FR-08** | Mandate binds buyer, merchant, normalized invoice key and digest, token, amount, exact recipient, route version, expiry | P0 | State snapshot test |
| **FR-09** | Reject non-positive amount, unsupported token, invalid expiry and duplicate live invoice | P0 | Negative tests |
| **FR-10** | Creating mandate causes no token transfer or funding reservation | P0 | Balance assertion |
| **FR-11** | Settle only with buyer authorization and current merchant/route eligibility | P0 | Auth/route test |
| **FR-12** | Settle only to immutable mandate recipient, for exact token and amount | P0 | Destination and amount tests |
| **FR-13** | Token transfer and state transition to settled execute atomically; failed transfer leaves active state | P0 | Failed transfer test |
| **FR-14** | Settled/cancelled/expired mandate cannot settle | P0 | Replay and terminal-state tests |
| **FR-15** | Buyer can cancel a pending/stale mandate; controlled reissue for same invoice is possible only if not previously settled | P0 | Cancel/reissue test |
| **FR-16** | Current merchant route changes never mutate existing mandate fields | P0 | Version/immutability test |
| **FR-17** | Read-only endpoints expose necessary merchant, mandate, invoice index and settlement receipt state | P0 | External query test |
| **FR-18** | Emit auditable lifecycle events for merchant, route, mandate and settlement | P0 | Event assertions |
| **FR-19** | Proof viewer distinguishes approval from settlement and checks authoritative on-chain data | P0 | Browser verification test |
| **FR-20** | Connect Freighter, validate Testnet, simulate/preflight and sign transactions | P0 | End-to-end wallet flow |
| **FR-21** | Offer issuer/supplier/buyer journeys with explicit role and wallet address cues | P0 | Demo walkthrough |
| **FR-22** | Clear Testnet/mock issuer and security limitations in UI and README | P0 | Content QA |
| **FR-23** | Error codes map to safe actionable messages | P1 | Failure UI tests |
| **FR-24** | Pending-route rejection and expiry management | P1 | Contract + UI tests |
| **FR-25** | Optional Fystack sandbox operation in an approved, documented Stellar wallet flow | P2 | Live sandbox evidence if completed |

### 7.1 Non-functional requirements

| ID | Requirement | Test |
|---|---|---|
| **NFR-01 Security** | No private keys or secret issuer credentials in frontend, repo, screenshots or logs | Repository/secrets audit |
| **NFR-02 Correctness** | Adversarial contract tests pass, and no mocked authorization is used as proof of security | CI test output |
| **NFR-03 Integrity** | Rejected settlement causes no successful transfer and no consumed settled state | Balance/state assertions |
| **NFR-04 Reproducibility** | A developer can run unit tests and follow documented deployment steps | Clean setup validation |
| **NFR-05 Transparency** | Each claimed testnet transaction has a contract ID, network and result link/identifier | Demo artifact inspection |
| **NFR-06 Availability** | When app server is unavailable, authorized parties can retrieve current contract state through a suitable RPC/CLI | Independent read test |
| **NFR-07 Privacy** | No full invoices, personal KYB documents or production account secrets are written on-chain | Data review |
| **NFR-08 UX clarity** | Users cannot mistake `Approved` for `Paid`, or Demo KYB for real-world verification | Content QA |
| **NFR-09 Accessibility** | Keyboard usable, labeled financial actions, readable status without relying on color alone | Manual review |
| **NFR-10 Compatibility** | Verify integration against installed toolchain/SDK versions and supported testnet token | End-to-end smoke test |

---

## 8. Authorization and Trust Model

### 8.1 Roles and powers

| Action | Deployer/configured issuer | Merchant admin | Buyer | Public verifier |
|---|---:|---:|---:|---:|
| Deploy/init contract configuration | Deploy only | — | — | Read |
| Propose merchant registration | **Required** | — | — | Read |
| Accept pending registration | Earlier issuer proposal | **Required** | — | Read |
| Propose new route | — | **Required** | — | Read |
| Activate route | **Required** | Prior proposal | — | Read |
| Revoke merchant | **Required** | — | — | Read |
| Create mandate | — | — | **Required** | Read |
| Cancel mandate | — | — | **Required** | Read |
| Expire inactive mandate | Any caller after expiry (housekeeping) | Any | Any | Any |
| Settle mandate and transfer | No | No | **Required + token authorization** | Read |
| Read mandate and receipt | Read | Read | Read | **Public** |

**Trust assumptions:** The configured demo issuer can falsely attest a merchant, so the system is **not** independent proof of legal entity status. Merchant admin controls a legitimate supplier's route proposals. Buyer controls the wallet that authorizes spend. The token contract and Stellar network are assumed to behave according to the tested interfaces. Network or signing-key compromise is outside an unqualified protection promise.

### 8.2 Required authorization checks

1. Issuer calls require issuer-address authorization for **proposed** merchant registration, route activation and revocation.
2. Merchant activation requires a separate `accept_merchant` invocation signed by the exact admin listed in the issuer's pending proposal.
3. Route proposals require the stored merchant admin's authorization, and route activation cannot bypass the issuer.
4. Mandate creation requires the specified buyer's authorization; a caller cannot create on another buyer's behalf without authorization.
5. Settlement requires **fresh** buyer authorization, and an authorized asset transfer from that same buyer under Soroban's nested-invocation authorization model.
6. No route changes, mandate cancellations or issuer actions can redirect a token transfer already bound to another recipient.
7. Administrative powers cannot seize funds; the contract has no custodial balance in the MVP.

**Implementation note:** `require_auth` and token-transfer authorization must be evaluated using the actual compiled contract and wallet flow; Rust mock-all-auth helpers may aid isolated logic tests but **must not** substitute for explicit real-authorization tests.

### 8.3 Route-change policy (decided)

- Initial route requires issuer + merchant-admin consent.
- A new route is proposed by the merchant admin, then approved by the issuer.
- `route_version` increments from `1` to `2`, `3`, etc.; it **never decreases or reuses a version**.
- Proposed route does not affect the active route until activation.
- Any outstanding mandate with an older route version is **ineligible for settlement**, even if the receiving address is identical again.
- The contract **does not automatically reroute** an existing mandate to the new address.
- Buyer must cancel the old mandate and create and authorize a replacement for that invoice under the new version.
- For MVP, issuer revocation is terminal. Reinstatement/new admin recovery uses a new merchant registration or future governance flow.
- Rotating **signers on the same account** is handled by Stellar account mechanisms; it does not necessarily change the receiving route.

### 8.4 Why no escrow?

At mandate creation the buyer is authorizing **terms**, not committing funds. The buyer retains custody and may have insufficient balance later. At actual settlement the buyer must authorize spend and token transfer in the same transaction. This is a one-time authorized payment, **not** a guarantee that the supplier will be paid on a future date.

---

## 9. Domain and On-Chain Data Model

Use a **single contract for the MVP** to minimize cross-contract and upgrade risk. Rust types below are conceptual; the exact Soroban SDK signatures should be generated and tested during implementation.

### 9.1 Global configuration

```text
Config {
  issuer: Address,                 // mock trusted issuer; immutable in MVP
  allowed_asset: Address,          // exact token/SAC contract ID
  schema_version: u32,             // 1
  contract_paused: bool            // optional P1; no emergency confiscation
}
```

Use a deployment constructor (`__constructor`) for atomic initial configuration rather than an unguarded callable initializer. Record **contract ID**, **network passphrase**, **token contract ID**, build commit and Wasm hash in deployment artifacts. The network passphrase is verified by clients and must not be assumed to be validated by every contract method.

### 9.2 Merchant authority

```text
PendingMerchantRegistration {
  merchant_id: BytesN<32>,
  admin: Address,
  initial_recipient: Address,
  identity_digest: BytesN<32>,
  proposed_by: Address,             // configured issuer
  created_ledger: u32
}

Merchant {
  merchant_id: BytesN<32>,        // opaque application identifier
  issuer: Address,                 // configured mock issuer
  admin: Address,                  // merchant-admin wallet
  identity_digest: BytesN<32>,    // digest of demo attestation payload
  active_recipient: Address,       // exact account eligible for receiving
  route_version: u32,             // starts at 1; strictly increasing
  status: Active | Revoked,
  created_ledger: u32,
  updated_ledger: u32
}

RouteProposal {
  merchant_id: BytesN<32>,
  proposed_recipient: Address,
  proposal_nonce: u64,
  proposed_by: Address,
  created_ledger: u32,
  expires_at: u64                 // optional P1
}
```

For P0, one pending route proposal per merchant is sufficient. Initial registration uses **two transactions**: issuer signs `propose_merchant`, then the designated admin signs `accept_merchant`. This creates the initial active route at version `1` without requiring the frontend to coordinate multiple independent wallet signatures on one invocation. Subsequent route changes use admin proposal + issuer approval.

### 9.3 Mandate

```text
Mandate {
  mandate_id: BytesN<32>,
  buyer: Address,
  merchant_id: BytesN<32>,
  invoice_key: BytesN<32>,         // deterministic key for scoped uniqueness
  invoice_digest: BytesN<32>,      // digest of exact normalized terms
  asset: Address,                  // equals Config.allowed_asset in P0
  amount_atomic: i128,             // >0; token's smallest units
  recipient: Address,              // immutable active route at creation
  route_version: u32,             // immutable route version at creation
  expires_at: u64,                // Unix seconds; now < expires_at
  created_ledger: u32,
  created_at: u64,
  status: Active | Settled | Cancelled | Expired,
  settled_ledger: Option<u32>,
  settled_at: Option<u64>
}
```

`Stale` is a **derived eligibility state**, not a mutation of the immutable mandate. A mandate with stored `status == Active` and `current_merchant.route_version != mandate.route_version` is stale and cannot settle. A merchant revoked after creation similarly makes a mandate blocked. This distinction prevents mass storage writes on route changes.

### 9.4 Invoice uniqueness index

```text
InvoiceIndex {
  buyer: Address,
  merchant_id: BytesN<32>,
  invoice_key: BytesN<32>,
  active_mandate: Option<BytesN<32>>,
  settled_mandate: Option<BytesN<32>>,
  revision: u32
}
```

- At most **one active** mandate for the `(buyer, merchant_id, invoice_key)` tuple.
- Once settled, the tuple is terminal in the MVP. No second mandate for that invoice key.
- After explicit cancellation or expiry, a replacement mandate is allowed for the same tuple with `revision + 1`.
- Route changes do **not** silently release the invoice lock; buyer cancels/stale mandate first.
- The invoice key is generated from a stable normalized invoice reference; changing the text to a different invoice reference can bypass deduplication. This is a clearly documented limitation. It does not solve duplicates across different buyers, identifiers, protocols or off-chain finance systems.

### 9.5 Settlement receipt

```text
SettlementReceipt {
  mandate_id: BytesN<32>,
  merchant_id: BytesN<32>,
  invoice_digest: BytesN<32>,
  buyer: Address,
  recipient: Address,
  route_version: u32,
  asset: Address,
  amount_atomic: i128,
  settled_ledger: u32,
  settled_at: u64,
  issuer: Address,
  identity_digest_snapshot: BytesN<32>
}
```

**Important:** A contract does not automatically know the Stellar transaction hash to store inside a receipt. The client/indexer obtains that hash from the confirmed RPC result and cross-checks the receipt, emitted event and token transfer. The proof UI must **not invent** a hash or treat the existence of a mandate as a payment receipt.

### 9.6 Invoice digest canonicalization

The UI and a reference verifier must hash the **same deterministic byte representation**. Proposed MVP approach:

1. Create a small, versioned invoice/payment payload with explicit types: `schema`, `network`, `contractId`, `buyer`, `merchantId`, `supplierInvoiceId`, `assetContractId`, `amountAtomic` (decimal string), `recipient`, `routeVersion`, `expiresAt`.
2. Normalize field names and strings; require stable invoice reference rules and integer atomic amounts.
3. Serialize using **RFC 8785 JSON Canonicalization Scheme (JCS)** or an equivalently specified, byte-for-byte reference encoder. Use SHA-256 of the UTF-8 canonical bytes for `invoice_digest`.
4. For duplicate lock, derive `invoice_key = SHA256(domain || network || contractId || buyer || merchantId || normalizedSupplierInvoiceId)` with exact length-prefixing or a versioned canonical serialization.
5. Publish a test-vector file with payload, canonical bytes and expected digests; independently reproduce it from the proof viewer.

**Privacy warning:** A hash of a guessable invoice ID is not secret. For hackathon use fictitious references; production privacy would require a redesigned data-disclosure strategy. Also: **hashing a document does not authenticate its truth or legally bind the buyer to physical delivery**.

### 9.7 Storage lifecycle

Use **persistent Soroban storage** for merchants, mandates, invoice locks and receipts; extend TTL according to supported SDK/network semantics. Protect the longevity of critical *settled invoice locks* and receipts as well as active mandates. Never allow routine expiry to reset a settled invoice's uniqueness record. Archived data can require restoration; a missing current RPC response is not proof of nonexistence. A production implementation would need explicit archival/indexing and retention policy. <https://developers.stellar.org/docs/build/guides/storage/use-persistent>

---

## 10. Smart-Contract API and Exact Behavior

The API below is the **proposed** contract surface, not a claim that functions already exist. Compile, test and adjust types to the installed Soroban SDK. Prefer custom error enums over uncategorized panics.

| Method | Caller / auth | Inputs (conceptual) | Required behavior |
|---|---|---|---|
| `__constructor` | Deployment | `issuer, allowed_asset` | Set immutable P0 config atomically |
| `propose_merchant` | Issuer | `merchant_id, admin, recipient, identity_digest` | Reject existing/pending ID; store pending proposal only |
| `accept_merchant` | Named merchant admin | `merchant_id` | Validate pending proposal and admin authorization; activate merchant at version 1 |
| `propose_route` | Merchant admin | `merchant_id, proposed_recipient, proposal_nonce` | Create pending proposal only; no active route change |
| `approve_route` | Issuer | `merchant_id, proposal_nonce` | Verify current proposal; increment version; change active recipient; emit event |
| `revoke_merchant` | Issuer | `merchant_id` | Mark revoked; block future/active settlement |
| `create_mandate` | Buyer | `buyer, merchant_id, invoice_key, invoice_digest, amount_atomic, expires_at` | Derive recipient/route/asset from on-chain state; lock scoped invoice key; status Active |
| `cancel_mandate` | Buyer | `mandate_id` | Close active mandate; release active index only if not settled |
| `expire_mandate` | Any, when expired | `mandate_id` | Mark expired, clear active invoice index; no refund needed |
| `settle_mandate` | Buyer + token auth | `mandate_id` (optional `expected_recipient` checked against stored recipient) | Validate, transfer exact token/amount directly to stored recipient, mark Settled atomically |
| `get_merchant` | Public | `merchant_id` | Return current merchant state |
| `get_mandate` | Public | `mandate_id` | Return immutable terms and status |
| `get_invoice_index` | Public | `buyer, merchant_id, invoice_key` | Return active/settled lock and revision |
| `get_receipt` | Public | `mandate_id` | Return settlement evidence if settled |

### 10.1 Settlement validation order

1. Load mandate; reject not found.
2. Check `mandate.status == Active` and no already-settled invoice index.
3. Check `env.ledger().timestamp() < expires_at`.
4. Load merchant; require `status == Active` and issuer configuration matches.
5. Require stored `mandate.route_version == merchant.route_version` and `mandate.recipient == merchant.active_recipient`.
6. Require token contract equals configured allowlist asset; mandate amount positive.
7. Call `buyer.require_auth()` for this settlement and ensure the nested token transfer from buyer is validly authorized.
8. Mark mandate consumed/settled and update invoice index, then invoke approved token's `transfer(from=buyer, to=mandate.recipient, amount=mandate.amount_atomic)` under a single atomic Soroban invocation; emit event and receipt. Use a checks-effects-interactions pattern and rely on transaction rollback if the transfer fails.
9. Return confirmation details only when transaction completes successfully.

**No payable destination is supplied by arbitrary frontend data at settlement.** If an `expected_recipient` argument is included for UI defense-in-depth, mismatch must fail and actual transfer must still use the immutable `mandate.recipient` field.

### 10.2 Contract failure codes

| Code (proposed) | Meaning | Buyer-facing message |
|---|---|---|
| `ERR_NOT_AUTHORIZED` | Required signer missing/invalid | Your wallet is not authorized for this action. |
| `ERR_MERCHANT_UNKNOWN` | No issuer-recognized merchant | Supplier not registered with this demo issuer. |
| `ERR_MERCHANT_REVOKED` | Issuer revoked merchant | Supplier receiving authority has been revoked. No funds moved. |
| `ERR_ROUTE_STALE` | Route version differs | Supplier receiving instructions changed. Reapprove this payment. |
| `ERR_ROUTE_UNAUTHORIZED` | Unapproved route/proposal | Receiving address is not authorized for this supplier. |
| `ERR_MANDATE_EXISTS` | Duplicate active scoped invoice | There is already an active approval for this invoice. |
| `ERR_INVOICE_SETTLED` | Invoice key previously paid | This invoice has already been settled in RouteSeal. |
| `ERR_MANDATE_TERMINAL` | Settled/cancelled/expired | This approval cannot be used again. |
| `ERR_MANDATE_EXPIRED` | Expiry boundary reached | Payment approval expired. No funds moved. |
| `ERR_ASSET_NOT_ALLOWED` | Different token | Only the configured demo asset is supported. |
| `ERR_INVALID_AMOUNT` | Zero/negative/out-of-bounds | Enter a valid positive amount. |
| `ERR_INVALID_EXPIRY` | Past or unreasonably long expiry | Choose a supported future expiration. |
| `ERR_ROUTE_PROPOSAL` | Missing/old proposal | Route update requires a current approved proposal. |
| `ERR_TOKEN_TRANSFER` | Token call failed | Transfer did not complete; check token balance/trustline and retry safely. |
| `ERR_STORAGE_UNAVAILABLE` | Data archived or RPC read unavailable | Cannot verify state currently. Retry after restoration or reconnect. |

Assign stable numeric codes in Rust; these readable labels are product-level identifiers. Show the actual blockchain error only in an expandable technical panel.

### 10.3 Contract events (proposed)

| Event | Essential fields |
|---|---|
| `merchant_registered` | merchant_id, issuer, admin, recipient, version |
| `merchant_revoked` | merchant_id, issuer, ledger |
| `route_proposed` | merchant_id, nonce, proposed recipient (public information) |
| `route_activated` | merchant_id, prior/new version, new recipient |
| `mandate_created` | mandate_id, buyer, merchant_id, invoice_key, route version |
| `mandate_cancelled` | mandate_id, buyer |
| `mandate_expired` | mandate_id |
| `mandate_settled` | mandate_id, merchant_id, buyer, recipient, asset, amount, route version, invoice digest |

Events are helpful evidence but may not remain accessible forever through every public RPC provider. The durable contract receipt and invoice index must be preserved appropriately, with archival limitations documented.

---

## 11. State Machines and Invariants

### 11.1 Merchant lifecycle

```text
Unregistered --propose_merchant[issuer]--> PendingRegistration
PendingRegistration --accept_merchant[named merchant admin]--> Active(v1)
Active(vN) --propose_route[admin]--> Active(vN) + PendingProposal
PendingProposal --approve_route[issuer]--> Active(vN+1)
Active(vN) --revoke_merchant[issuer]--> Revoked
Revoked --any new route, mandate or settlement--> REJECT (MVP)
```

### 11.2 Mandate lifecycle

```text
No mandate --create[buyer auth + valid merchant/route]--> Active
Active --settle[buyer/token auth + valid status]--> Settled
Active --cancel[buyer auth]--> Cancelled
Active --expire[now >= expires_at]--> Expired
Active + changed merchant route --> Stale (derived; not settleable)
Stale --cancel[buyer]--> Cancelled --> replacement may be created
Active + revoked merchant --> Blocked (derived; not settleable)
Settled/Cancelled/Expired --settle--> REJECT
```

### 11.3 Must-always-hold invariants

1. **I-01 No silent destination change:** For any mandate `m`, its `recipient` never changes after creation.
2. **I-02 Merchant authority freshness:** Settlement requires `merchant.status == Active` and exact `m.route_version == merchant.route_version`.
3. **I-03 Buyer-only spend:** A transfer from buyer occurs only under valid buyer authorization for the same settlement invocation.
4. **I-04 Single success:** A mandate and its invoice index can enter a settled state at most once.
5. **I-05 Atomicity:** Receipt, settled status and token transfer cannot disagree after a completed contract invocation.
6. **I-06 Issuer limits:** Issuer cannot modify existing buyer mandate terms or withdraw buyer funds.
7. **I-07 Supplier limits:** Merchant admin cannot change buyer mandate terms or force the buyer to pay.
8. **I-08 Invoice lock continuity:** A cancelled/expired mandate can be replaced; a settled invoice key cannot be paid a second time in the registry.
9. **I-09 Route continuity:** Reverting to a previous address does not reactivate old version-bound mandates.
10. **I-10 Transparent proof:** A verifier never treats approval, an unconfirmed transaction hash, or a failed transaction as proof of settlement.

---

## 12. Wallet, Token, and Stellar Integration

### 12.1 Core network and wallet

- Stellar **Testnet** only; app checks `PUBLIC_NETWORK_PASSPHRASE` for the selected testnet deployment and refuses mainnet transactions.
- Freighter is the **P0 signing wallet** for buyer, supplier and demo issuer (can use different browser profiles or prepared keys/accounts for demo); signed contract invocations should follow Freighter and Stellar SDK supported transaction-preparation/simulation flows.
- The app must show human-readable transaction intent before calling the wallet. The wallet is the final authority; never store secrets client-side or log seed phrases.
- Record and expose actual transaction status only after confirmed network result.

### 12.2 Supported demo asset

- Prefer one **known-good, allowlisted Stellar Testnet token** with verified contract ID and accessible test balances.
- If using a Stellar Classic issued asset via its Stellar Asset Contract (SAC), ensure the recipient meets any trustline/authorization prerequisites and that transfer through the token contract works. Test the actual token behavior before committing to a UI asset label.
- Token amounts are encoded as **atomic integer units**; read/token-configure decimals accurately. Never use floating-point arithmetic for authorization or settlement amounts.
- If a mock token is used, label it **“demo token — not USDC”**. Never represent a test token as production USDC.
- Buyer needs sufficient balance and network fees at settlement. No escrow / no guarantee.

### 12.3 Optional Fystack (non-blocking)

- Fystack's reported December 2026 Stellar wallet support may enable sandbox wallets, transfers and approval flows.
- Do **not** assume Fystack directly signs arbitrary Soroban contract invocations; verify exact API endpoints, network support and demo credentials.
- Integrate only if it adds an authentic supported wallet operation and the organizer accepts that integration for the sponsored track.
- Freighter/Soroban remains the core architecture if Fystack is unavailable.

### 12.4 Read-only verification

The verification page is backed by direct RPC/contract reads and **confirmed transaction results**, not a platform-maintained `isVerified = true` flag. The page should display: network, contract ID, mandate ID, buyer, merchant ID, issuer trust statement, recipient, route version, invoice digest, asset, amount, status, settlement ledger/time and explorer link. Historical validity should be grounded in the record emitted/stored at settlement; present merchant route/status may have changed since the payment.

---

## 13. Frontend Data, APIs, and Backend Boundaries

### 13.1 Primary data sources

| Data | Authoritative source | Notes |
|---|---|---|
| Merchant active route, issuer, status | RouteSeal Soroban contract | All protected-payment decisions use this |
| Mandate and invoice-index status | RouteSeal Soroban contract | Never rely on local cache for permission |
| Payment outcome and transfer | Confirmed Stellar transaction + token effects and contract receipt | Cross-check result and record |
| Demo merchant display name | Off-chain static/demo registry | **Not real identity evidence** |
| Invoice description/PDF | Local or off-chain demo storage | Not part of contract truth; hash normalized terms |
| Freighter network/account | Wallet provider | Validate before transactions |
| Optional Fystack wallet status | Fystack documented sandbox API | Noncritical |

### 13.2 Client component decomposition

```text
src/
  app/                 // route/page composition
  components/          // authority badge, mandate summary, proof card
  features/
    issuer/             // mock merchant registration and revocation
    supplier/           // route proposal and payment request
    buyer/              // mandate approval, execution and cancellation
    verify/             // independent on-chain evidence view
  lib/
    stellar/            // SDK/RPC, network, contract bindings
    wallet/             // Freighter adapter
    invoice/            // canonicalization, keys, digest test vectors
    errors/             // contract error to user-language mapping
  config/               // per-network deployment IDs, allowed asset
```

A backend is optional for the hackathon. If introduced to store non-sensitive demo invoice descriptions or facilitate routing, it **must not** become the authority for recipient approval, settled status or credential validity.

### 13.3 Frontend request flow

1. Load correct network and deployed contract IDs.
2. Fetch merchant status and active route directly from chain.
3. Validate and display normalized invoice/request payload; recompute digest.
4. Simulate contract call, show transaction impact, request Freighter signature.
5. Submit and await confirmed status; refresh on-chain state.
6. Render issuer/route/mandate status and link to verifier.

Errors such as rejection, wrong network, absent Freighter, insufficient balance/trustline and RPC failure must not turn into false positive success UI.

---

## 14. Threat Model and Test Matrix

### 14.1 Security scope

**We protect:** The exact recipient, amount, asset, invoice-reference binding and route version **for payments executed through this contract**, conditioned on trusted issuer keys and valid wallet authorizations.

**We do not guarantee:** Correct legal company identification by a mock issuer, genuine goods/services, safety of unrelated external transfers, immunity from compromised buyer wallet or issuer keys, or recovery of settled funds.

### 14.2 Contract tests (P0 unless marked P1)

| Test ID | Scenario | Expected outcome |
|---|---|---|
| **T-01** | Issuer proposes and named merchant admin accepts registration in separate transactions | Merchant active at version 1 |
| **T-02** | Unknown signer proposes merchant registration | Rejected; no pending merchant state |
| **T-03** | Issuer proposes a merchant but named admin has not accepted, or wrong admin tries to accept | Merchant stays pending and payment-ineligible |
| **T-04** | Duplicate pending/active merchant ID | Rejected |
| **T-05** | Unauthorized address route proposal | Rejected; old route remains |
| **T-06** | Merchant proposes route; issuer activates | Route version increments; new address active |
| **T-07** | Unauthorized actor attempts route activation | Rejected |
| **T-08** | Buyer creates mandate | Active mandate with exact stored route; balances unchanged |
| **T-09** | Different user creates mandate naming buyer | Rejected |
| **T-10** | Duplicate live invoice key for same buyer/merchant | Rejected |
| **T-11** | Zero/negative amount or wrong token | Rejected |
| **T-12** | Invalid/past expiry | Rejected |
| **T-13** | Valid settlement signed by buyer | Exact token moves to stored recipient; mandate/receipt settled |
| **T-14** | Try to settle using alternate destination | Rejected/no ability to redirect; no transferred assets |
| **T-15** | Route changes after mandate created | Old mandate stale, cannot settle; balances unchanged |
| **T-16** | Route changes away and then back to same address | Old version still stale |
| **T-17** | Buyer cancels stale/active mandate then reissues | New version-bound mandate allowed; prior not payable |
| **T-18** | Issuer revokes merchant before settlement | Settlement rejected; prior paid receipt unchanged |
| **T-19** | Exact expiry boundary, `now == expires_at` | Settlement rejected |
| **T-20** | Settle same mandate twice | Second call rejected; one transfer only |
| **T-21** | Two simultaneous/competing settlement requests | At most one successful transaction |
| **T-22** | Insufficient buyer balance, missing trustline or token transfer failure | Entire invocation reverts, mandate remains unpaid |
| **T-23** | Wrong settlement asset/amount | Rejected; transfer uses immutable mandate values |
| **T-24** | Cancel after mandate settled | Rejected; no invoice key reuse |
| **T-25** | Buyer cancels before settlement | Terminal cancelled; invoice can be reissued under policy |
| **T-26** | Expired mandate finalized and reissued | Allowed after `expire_mandate`; old mandate terminal (P1) |
| **T-27** | Issuer attempts to withdraw buyer's funds | No contract method/authorization pathway |
| **T-28** | Record retrieval and receipt validation | Independent client sees same asset/recipient/amount/ledger evidence |
| **T-29** | Contract storage TTL/archival scenario | Documented extend/restore behavior; no false duplicate reset |
| **T-30** | Frontend submits wrong network or displays wrong token decimals | Signing blocked or accurately rejected at preflight |

### 14.3 Adversarial-demo evidence

Show **before and after wallet balances**, current mandate state, route version and confirmed transaction result. A frontend message saying “blocked” is **not enough**; run the corresponding real contract invocation or present a reproducible negative contract test with exact error and untouched balances.

### 14.4 Test strategy

- Rust native Soroban unit tests for authorization, state-machine transitions and invariants.
- Integration tests with a real supported token/SAC contract, not only a mock token when claiming actual settlement.
- At least one end-to-end Stellar Testnet transaction using Freighter.
- Test both authorization **success and failure**; a test framework's mock-all-auth is insufficient to demonstrate proper caller restrictions.
- Preserve CLI/test commands, transaction IDs and screenshots or screencast for judges.

---

## 15. Demo Script and Judge Narrative

### 15.1 Core two-minute story

**0:00–0:20 — The problem.** “A legitimate supplier invoice can be modified to send funds to a fraudulent address. A blockchain transfer shows money moved, but not necessarily that the business and buyer authorized that destination.”

**0:20–0:45 — Verify supplier + mandate.** The mock issuer records `ABC Trading` and its receiving account. Buyer views the exact issuer, recipient, route version, invoice reference and amount; signs a mandate. UI says **Approved — not paid**.

**0:45–1:10 — Failed redirection.** A manipulated recipient is introduced. The protocol does not allow settlement to an unapproved destination; show the negative invocation/test and unchanged balances.

**1:10–1:35 — Legitimate route change.** Supplier admin proposes a new receiving account and issuer authorizes it. Old outstanding mandate becomes stale. Buyer cancels it and explicitly approves a replacement.

**1:35–1:50 — Real payment.** Buyer signs settlement of demo tokens to the now-authorized address. Show the confirmed Stellar Testnet transaction.

**1:50–2:00 — Proof.** Open public verifier; show what was authorized versus what settled and the independent contract/network evidence. Mention demo issuer and Testnet scope.

### 15.2 Strongest differentiator statement

> **RouteSeal doesn't ask whether a pasted wallet looks trustworthy. It checks whether the precise payment was authorized for the currently recognized business route—and enforces that decision at settlement.**

### 15.3 Accurate claims for the pitch

**Can say:** “Soroban-enforced, invoice-specific recipient authorization”; “No silent payee redirection inside RouteSeal”; “Buyer-controlled, no-escrow testnet payment”; “Independently inspectable authorization-to-settlement evidence.”

**Must not say:** “Fraud-proof”; “world's first”; “legally verified suppliers”; “guaranteed future payment”; “checks physical delivery”; “works for any payment app automatically”; “production-audited.”

---

## 16. Delivery Plan and Development Dependencies

### 16.1 Sequenced implementation (remaining hackathon window)

| Phase | Deliverable | Exit condition |
|---|---|---|
| **A — Contract skeleton** | Constructor/config, merchant registration, route authority, mandate types | Tests pass for auth and versioning |
| **B — Settlement correctness** | Buyer auth, asset transfer, invoice lock, receipt/events | Valid transfer + negative adversarial tests pass |
| **C — Deployment** | Testnet asset and deployment IDs, funded demo wallets | Real confirmed on-chain successful transaction |
| **D — Minimal interface** | Buyer review/pay, supplier route, issuer control, read-only verifier | Complete end-to-end walkthrough |
| **E — Submission** | README, architecture sketch, tests, proof links, 2-min video, eligibility confirmation | Public repo and hackathon submission complete |

**Indicative calendar:** December 18 core contract and tests; December 19 integration and proof UI; December 20 final validation/submission. This sequence is a prioritization plan, not a guarantee of delivery.

### 16.2 Team responsibilities (assign to actual participants)

- **Contract/security:** Rust/Soroban implementation, tests, deployment and adversarial cases.
- **Frontend/wallet:** Buyer/supplier/issuer flows, Freighter, status and error UX.
- **Verification/demo:** RPC proof viewer, reproducibility, README, video and submission.

One developer can combine roles, but the minimum proof is contract correctness and settlement evidence.

### 16.3 Suggested repository structure

```text
routeseal/
  contracts/
    routeseal/
      src/lib.rs
      src/types.rs
      src/errors.rs
      src/test.rs
    Cargo.toml
  web/
    src/...
    package.json
  scripts/
    deploy-testnet.*
    seed-demo.*
    verify-proof.*
  test-vectors/
    invoice-digest-v1.json
  docs/
    Product-Brief.md
    PRD.md
    threat-model.md
    architecture.md
    demo-script.md
  deployments/
    testnet.json
  README.md
  .env.example
  .gitignore
```

Do not commit seeds, RPC secrets, service tokens or real identifiers. Keep deployment data reproducible, test assets clearly labeled, and link to official Stellar network/explorer evidence.

### 16.4 Critical external dependencies

- Stellar Testnet availability and RPC endpoint.
- Stellar CLI, Rust, Soroban SDK, Stellar JS SDK and a compatible Freighter version.
- Test-funded issuer, supplier and buyer wallets; optional attacker wallet for demo.
- Valid testnet asset and recipient token requirements.
- Public repo and valid Stellar Passport profiles per organizer rules.
- Verification of any Fystack feature and sponsored-track acceptance before claiming it.

---

## 17. Risks, Assumptions, and Decisions

### 17.1 Top risks and mitigations

| Risk | Impact | Mitigation |
|---|---|---|
| Existing payee-verification protocols reduce originality | High | Present precise contract-enforced authorization lifecycle and attack evidence; acknowledge prior art |
| Wrong signer / token nested authorization implementation | Critical | Prioritize real auth tests and fail-closed design; do not use production money |
| Route changes accidentally authorize stale mandates | Critical | Store immutable version/recipient; reject old version at settlement |
| Settled state expires and duplicate key reused | High | Persistent storage and TTL/restore plan, no careless deletion of settled invoice index |
| Mock issuer misrepresented as legal KYB | High | Persistent disclosure and test identities |
| Wallet UX suggests approval moves money | High | Separate `Approve terms` and `Pay` states; show balances |
| Contract event/history not accessible from simple RPC | Medium | Durable receipt + documented explorer/transaction evidence; archival caveat |
| Fystack signing limitations | Medium | Core Freighter path; sandbox optional |
| Time pressure | High | Contract and proof first; defer marketplace/ERP/visual polish |
| On-chain invoice hash leaks guessable reference | Medium | Use fictional data; note hashing isn't confidentiality |
| Merchant account change governance too simplistic | Medium | Mock dual-consent policy, production issuer/admin recovery roadmap |

### 17.2 Resolved product decisions

- **Name:** RouteSeal (working name; separate naming/trademark review needed for commercialization).
- **MVP:** Contract-enforced merchant payee authorization, not a custom wallet.
- **Signing:** Freighter; human-authorized execution; no autonomous AI.
- **Funds:** No escrow; buyer holds funds until settlement.
- **Contract model:** Single Soroban contract for issuer-proposed/admin-accepted registration, route version, invoice mandate, settlement receipt.
- **Route update:** Merchant admin proposes, mock issuer confirms, old mandates stale, buyer reapproves explicitly.
- **Merchant identity:** Mock issuer for Testnet; real KYB/vLEI deferred.
- **Asset:** One allowlisted Testnet token, configured precisely.
- **Proof:** On-chain contract state + confirmed transaction evidence; no UI-only claims.
- **Fystack:** Optional, and only via confirmed supported APIs.

### 17.3 Remaining implementation-time choices (not blockers to PRD)

1. Actual token issuer/SAC contract and decimals on Testnet, after integration smoke test.
2. Exact Rust `contracttype` definitions and numeric error codes compatible with current SDK.
3. Choose immutable `issuer` and `allowed_asset` configuration for hackathon; optional pause omitted if unnecessary.
4. How wallet profiles are switched in demo; issuer console may use CLI for speed.
5. Exact RPC/explorer provider and data retention caveats.
6. Exact digest test vectors and any privacy-safe salts for post-MVP use.
7. Whether to include an `expected_recipient` comparison parameter for explicit negative demo (only if it doesn't increase attack surface).
8. Whether Fystack credentials and supported endpoints can be tested before submission.

---

## 18. Definition of Done and PRD-to-Engineering Handoff

### 18.1 P0 definition of done

- [ ] Contract compiles with pinned toolchain and passes all P0 security/state tests.
- [ ] Issuer proposal + merchant acceptance, route activation, buyer mandate and valid token settlement work on Testnet.
- [ ] A malicious or stale destination attempt fails **on-chain** and funds do not move.
- [ ] A route change invalidates old authorization, without rewriting old mandate.
- [ ] Mandate cancellation/replacement works; duplicate settlement remains impossible within the registry.
- [ ] Buyer signs actual token transfer; mandate creation does not spend or reserve funds.
- [ ] A third party can inspect a settled mandate and corresponding confirmed transfer without application-owned authority.
- [ ] UI labels Testnet/mock identity clearly and does not claim guarantees it cannot provide.
- [ ] README lists contract ID, asset ID, transaction hash(es), build commands, security assumptions and known limitations.
- [ ] Public GitHub and Stellar Passport submission requirements checked and completed before deadline.

### 18.2 Recommended build order

**Contract + tests → Testnet asset transfer → Proof verification → Minimal interface → Demo recording → Submission.**

### 18.3 Handoff to the implementation team

This PRD defines *what* RouteSeal must do and the intended security invariants. Before coding, engineers should prepare a concise **technical design note** specifying the final contract ABI, exact token/SAC behavior, authorization tree, and hash test vectors. That note should refine implementation detail without weakening the requirements and boundaries documented here.

---

## Appendix A — Key Terminology

- **Merchant/supplier:** Business receiving a payment.
- **Trusted issuer:** Organization attesting merchant authority; **simulated** in this MVP.
- **Merchant admin:** Wallet authorized to propose supplier receiving-route changes.
- **Receiving route:** Approved Stellar destination address plus strictly increasing version.
- **Payment mandate:** Buyer-authorized, immutable record of exact payment terms; **not** a payment guarantee or escrow balance.
- **Invoice key:** Deterministic scope-specific identifier for duplicate-live-invoice restrictions.
- **Invoice digest:** Commitment to canonical invoice/payment data, not proof that the commercial claims are true.
- **Settlement:** Actual buyer-authorized token transfer with terminal contract state update.
- **Receipt:** On-chain record created only after successful settlement.
- **Stale mandate:** Active mandate whose route version differs from the current merchant route and is no longer settleable.
- **Independent verifier:** Read-only client checking recorded contract state and transaction evidence without trusting RouteSeal's own server.

## Appendix B — Reference Material

These public references support implementation choices and comparison with prior art. They should be checked again against the actual pinned SDK release and hackathon portal before coding/submission.

1. Stellar Developer Documentation — contract authorization, token transfer and SDK: <https://developers.stellar.org/>
2. Freighter integration in React: <https://developers.stellar.org/docs/build/guides/freighter/integrate-freighter-react>
3. Stellar contract constructors and cross-contract calls: <https://developers.stellar.org/docs/learn/fundamentals/contract-development/contract-interactions/cross-contract>
4. Soroban persistent storage and lifecycle: <https://developers.stellar.org/docs/build/guides/storage/use-persistent>
5. Stellar state restoration: <https://developers.stellar.org/docs/tools/cli/cookbook/restore-contract-storage>
6. Soroban contract error codes: <https://developers.stellar.org/docs/build/guides/conventions/error-enum>
7. W3C/RFC JSON Canonicalization Scheme (JCS): <https://www.rfc-editor.org/rfc/rfc8785>
8. GLEIF organizational identity / vLEI background: <https://www.gleif.org/>
9. Product Brief — `Product Brief.md` (same project; primary scope input).
10. Build Your Bridge organizer/portal: <https://demo.stellarpassport.xyz/hackathons/build-your-bridge-hackathon>

## Appendix C — One-Minute Product Summary

**RouteSeal** is a merchant-payment authorization protocol on Stellar. A trusted issuer recognizes a supplier's receiving account; the buyer approves a precise invoice, route, asset, amount and expiry; Soroban checks these again during buyer-signed settlement. If receiving instructions are manipulated, revoked or changed, the old authorization cannot silently redirect the payment. The project also provides an independently verifiable record showing which approval led to an actual payment. The hackathon edition uses mocked company identities and testnet funds and does not claim to prevent fraud outside the RouteSeal flow.

---

## Appendix D — Track A Hackathon Release Addendum (v1.1, Approved `2026-12-20`)

> **Preservation Note:** Sections 1–18 and Appendices A–C above remain the intact P0 protocol baseline. This addendum records the approved **Track A Hackathon Release** product layer designed to deliver one complete, realistic daily business payment experience on Stellar Testnet (`RSDEMO`) without altering `RouteSealContract v1`, weakening any invariant (`I-01`–`I-10`), or expanding into an enterprise SaaS platform.

### D.1 Approved Track A Workspace Scope (Single Business-Owner Role)

In addition to the P0 protocol screens (`/`, `/issuer`, `/supplier`, `/pay/:requestId`, `/mandates/:id`, `/verify/:id`), Track A adds a lightweight, non-authoritative business workspace:

- **Account Registration & Login (`/login`, `/signup`):** Simple Email + Password and optional OAuth login via **Neon Auth** (strictly separate from Stellar wallet signing; `HACK-02`).
- **Business Profile & Onboarding (`/app/onboarding`, `/app/settings`):** Single **Business Owner** workspace storing off-chain business name, optional linked Testnet `G...` wallet, optional linked `merchant_id`, and 1-click `Add RSDEMO Trustline` (`submitChangeTrust`).
- **Business Dashboard (`/app/dashboard`):** At-a-glance KPIs (Awaiting Payment, Paid on Testnet, Saved Contacts), Action Queue, and recent payment activity.
- **Saved Contacts (`/app/contacts`):** Named customers and suppliers with live Testnet RPC `get_merchant` verification badges (`Verified Payout Account v1`).
- **Invoice Management (`/app/invoices`, `/app/invoices/new`):** Structured invoices (`Draft`, `Sent`, `Approved`, `Paid`, `Outdated Route`, `Expired`, `Cancelled`) computing canonical RFC 8785 JCS `invoice_digest` & `invoice_key` and generating shareable `/pay/:requestId` links (retaining `#p=` fragment fallback).
- **Searchable Payment History (`/app/payments`):** Filterable history backed by RPC-verified `payments_cache`, paired with client-side `@media print` receipts (linking to `/verify/:id`) and formula-sanitized CSV exports.
- **Role-Switching Boundary:** Default workspace uses **one Business Owner role**. Role switching is exposed only where needed to demonstrate RouteSeal's security guarantees: `/issuer` (Demo Issuer attestation & `v1 → v2` route rotation) and `/pay/:requestId` (guest or second-wallet buyer checkout).

### D.2 Four Distinct Identity Layers (Mandatory Product & UI Rule — `HACK-03`)

Every screen and API response MUST distinguish these four concepts and never conflate them:
1. **Website Business Profile:** Off-chain account display name and workspace settings. Creating a website account **does not** create or imply an attested on-chain merchant.
2. **Linked Wallet:** A user-declared Stellar Testnet `G...` public address saved for UI convenience.
3. **Attested On-Chain Merchant:** An active `Merchant` record in `RouteSealContract` attested via `Config.issuer` (`propose_merchant`) + `Merchant.admin` (`accept_merchant`).
4. **Demo Issuer:** The immutable Testnet `Config.issuer` address (always labeled `"Demo issuer attested"`).

### D.3 Public vs. Private Payment Request Data (`HACK-04`)

- **Publicly readable on `/pay/:requestId`** (read-only for non-draft invoices): `request_id`, `merchant_id_hex`, off-chain `supplier_business_name`, `supplier_invoice_id`, `invoice_key_hex`, `invoice_digest_hex`, `buyer_address`, `expected_recipient`, `asset_contract`, `amount_atomic`, `memo`, `expires_at`, `status`, and `mandate_id_hex`.
- **Strictly private (owner-only):** Draft invoices (`status = 'draft'`), `owner_user_id`, saved `contacts`, customer emails, internal notes, and all create/edit/delete mutations. A public `request_id` is an unguessable reference, never authorization to edit records.
- **Guest sync protection:** Guest payment sync (`POST /api/sync/tx`) verifies every transaction directly against Stellar Testnet RPC and matches on-chain `(merchant_id, invoice_key)` / `mandate_id` strictly to the target invoice so unrelated or spoofed transactions can never mark an invoice paid.

### D.4 Payment History Statuses & Non-Authoritative Limitations (`HACK-05`)

- Track A uses a **bounded no-cron history model** (`POST /api/sync/tx` + on-demand `POST /api/sync/refresh`), which is **not** a comprehensive chain indexer.
- UI and API MUST explicitly distinguish: **`Submitted`**, **`Pending Confirmation`**, **`Verified Settlement`**, and **`Unknown`**.
- Out-of-band transactions require clicking Refresh (bounded to `100` events per request within public SDF Testnet RPC's ~7-day `120,960`-ledger retention window); detected pruning gaps MUST be disclosed in the UI.
- **`/verify/:id` remains 100% walletless, login-less, and DB-independent**, reading solely from Stellar Testnet RPC + Horizon fallback (`DEC-11`, `I-10`).

### D.5 Explicitly Deferred Production Features (Track B — Out of Hackathon Scope)

Deferred until post-hackathon evolution: multi-user org invites & 5-role RBAC, TOTP MFA / SAML / SCIM, classic `M-of-N` multisig co-signing queues, `C...` Passkey Smart Wallets & relayers, 24/7 or Cron indexers, commercial Archive RPC / Galexie backfills, R2/S3 PDF uploads & WORM audit archives, email/SMS/ERP integrations, `RouteSealContract v2`, and Mainnet / real-money / KYB / GDPR compliance launch.

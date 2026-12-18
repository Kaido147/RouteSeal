# Product Brief: RouteSeal

**Working product name:** RouteSeal  
**Descriptor:** Verifiable Merchant Payment Authorization on Stellar  
**Document type:** Product Brief  
**Version:** 1.0 — Hackathon definition  
**Date:** December 18, 2026  
**Status:** Product direction selected; prototype not yet built or validated  
**Target event:** Build Your Bridge Hackathon (Stellar Passport)  
**Target submission date:** December 20, 2026 (confirm the final deadline and eligibility in the organizer portal)

> **One-line pitch:** RouteSeal helps businesses pay the *right* supplier, to the *right* account, for the *right* invoice—by enforcing verified receiving authority and buyer-approved payment terms on Stellar.

## 1. Executive Summary

RouteSeal is a proposed merchant-payment security protocol built on Stellar and Soroban. It addresses a specific form of business payment risk: a genuine-looking invoice or message may contain payment instructions that were changed, impersonated, revoked, or never authorized by the intended supplier and buyer.

Rather than trusting an invoice's displayed wallet address or a frontend “verified” badge, RouteSeal links three separate layers: **business identity** (which supplier is intended), **receiving authority** (which account that supplier is authorized to use), and **payment authorization** (which recipient, asset, amount, invoice, and expiry the buyer approved). Its smart contract enforces the buyer's approved terms at settlement and produces independently inspectable evidence of the authorized transaction.

For the hackathon, RouteSeal will use a **clearly labeled simulated trusted issuer**, two simulated businesses, Stellar testnet assets, Freighter for user-controlled signing, and a narrowly scoped Soroban protocol. The demonstration will show authorized payment, tampered destination rejection, a controlled receiving-account change requiring buyer reapproval, revocation handling, duplicate-payment rejection, and independent verification. No AI agent will make or authorize payments.

**Decision:** Proceed with RouteSeal as the hackathon product direction, but do not claim it is commercially validated, universally fraud-proof, or the first system of its kind. Its differentiated contribution is the complete, independently enforceable **business-authority-to-payment** workflow—not any individual primitive such as multisig, e-signatures, wallet allowlists, or token transfers.

## 2. Background and Opportunity

Modern payment networks can move digital money efficiently, but the ability to transfer funds does not establish **whether a payment instruction was legitimate**. In cross-company supplier payments, invoices and account-change notices may pass through email, messaging, shared files, or separate finance systems. Someone may replace a receiving address, misrepresent their authority, or submit a previously valid but now revoked instruction.

Existing solutions provide meaningful protections: recipient-name checking, vendor verification and callbacks, signed payment requests, bank-account approval workflows, Stellar federation, Stellar multisig and smart accounts, and wallet address allowlists. These approaches should be acknowledged—not reinvented or dismissed. What RouteSeal aims to demonstrate is a clear integration of **supplier authority**, **buyer-specific approval**, and **the actual on-chain settlement rule**, with an independently verifiable result.

The initial market focus is **business-to-business supplier payments**, particularly repeated or higher-value payments where changing recipient instructions creates financial and operational risk. The hackathon prototype will demonstrate the mechanism; it will not establish product-market fit.

## 3. Problem Statement

**Core problem:** A buyer can approve an invoice believing it belongs to a legitimate supplier, yet the receiving account presented or used at payment time may not be the account the supplier authorized or the account the buyer approved.

This gap creates several failure modes:

1. **Invoice tampering:** An attacker substitutes a payout account in a legitimate-looking invoice.
2. **Business impersonation:** A malicious party claims to represent a genuine supplier and supplies new bank or wallet details.
3. **Stale authorization:** An earlier supplier receiving route remains in an outstanding payment instruction after that route is withdrawn or changed.
4. **Silent redirection:** A change to a merchant registry or payment request is incorrectly treated as automatic approval to redirect a buyer's existing payment.
5. **Duplicate settlement:** The same business obligation is paid twice by replaying or resubmitting the settlement workflow.
6. **Unverifiable approval history:** After payment, another party sees a transaction hash but cannot easily verify the recorded business authority and exact buyer-approved payment terms.

**What RouteSeal does not solve:** It cannot independently prove that an invoice describes real goods, guarantee delivery, guarantee a supplier's solvency, validate a company's legal existence without a trusted issuer, or protect unrelated transfers made outside RouteSeal.

## 4. Product Vision and Value Proposition

**Vision:** Make authorized business payment instructions portable, enforceable, and independently verifiable, so a business can trust the *authority behind a payment* rather than merely the address displayed on an invoice.

**Value to the buyer**
- Explicitly approve the correct supplier and receiving route for a specific payment.
- Prevent the RouteSeal settlement path from silently changing the approved destination or amount.
- Receive understandable reasons when a payment is blocked or requires reapproval.
- Obtain auditable evidence connecting authorization to settlement.

**Value to the supplier**
- Publish a receiving account under a recognized business identity and defined authority.
- Change account signers without necessarily changing its receiving account.
- Propose a new payout account through a controlled process, without relying on an insecure emailed address replacement.
- Demonstrate that a received payment corresponded to an authorized obligation.

**Value to an independent verifier**
- Inspect the relevant Stellar contract state and transaction history without relying solely on RouteSeal's server or UI.

**Product promise:** *Verify the business. Authorize the exact payment. Enforce the route. Prove the settlement.*

## 5. Target Users and Stakeholders

| Role | Primary needs | Hackathon representation |
|---|---|---|
| Buyer / accounts-payable operator | Confirm supplier and exact payment terms; approve or cancel; pay safely | Buyer testnet wallet and workspace |
| Supplier / merchant administrator | Establish authorized receiving account; issue payment request; manage route changes | Supplier testnet wallet and workspace |
| Trusted identity issuer | Attest a merchant and approved receiving authority; revoke invalid status | Mock issuer with an explicit on-screen “Demo issuer” notice |
| Independent auditor / verifier | Check what was approved and what settled | Read-only proof viewer, usable without privileged app data |
| Wallet / treasury provider | Provide signing and supported payment operations | Freighter core; Fystack sandbox optional, subject to verified compatibility |

**Initial commercial segment:** SMEs, importers, distributors, and finance teams making repeat supplier payments with meaningful financial exposure. This segment is a hypothesis, not a validated customer base.

## 6. Core Concept and Product Principles

### 6.1 Three layers of payment trust

1. **Business identity:** A trusted issuer attests a stable merchant identifier and its authorized representative or receiving authority. A signature alone proves key control, not legal business identity.
2. **Receiving authority:** The supplier has an authorized Stellar receiving account and a **route version**. Changes must follow the supplier's configured authority and issuer policy.
3. **Buyer payment mandate:** The buyer explicitly authorizes a particular merchant, invoice digest, receiving address/route version, asset, amount, and deadline. These authorized terms cannot be silently rewritten.

### 6.2 Key design principles

- **Human-controlled money:** No autonomous AI spending or implicit approval.
- **Enforce on-chain, not just in UI:** The contract checks the payment conditions at settlement.
- **No silent redirection:** A route change does not rewrite an existing mandate.
- **Independent verification:** Third parties can reproduce the relevant checks from on-chain records and public evidence.
- **Minimal sensitive information:** Keep invoice files and KYB materials off-chain; store only necessary identifiers, digests, versions, and statuses.
- **Use existing infrastructure:** Do not recreate Stellar multisig or a full custodial wallet.
- **Design for explicit limitations:** Security claims must match the threat model and trust assumptions.

## 7. End-to-End Product Procedure

The following is the **intended hackathon workflow**, subject to implementation and security testing.

### Step 1 — Establish a merchant receiving authority

A simulated trusted issuer verifies a fictional supplier for the demo and records an authorized merchant identity and receiving-account binding. The issuer's demo credentials **do not constitute real-world KYB verification**. The supplier's configured authority also participates in route management according to contract rules.

### Step 2 — Create a payment request

The supplier prepares an invoice or payment request with a stable invoice reference, amount, supported Stellar asset, expiration, and the currently authorized receiving route. The full invoice remains off-chain. RouteSeal generates a reproducible digest of agreed invoice/payment fields using a documented canonical format and suitable nonce if needed for privacy.

### Step 3 — Buyer independently reviews and authorizes

The buyer reviews the merchant identity and source of attestation, receiving address, route version, asset, amount, invoice digest, and expiration. The buyer uses its own wallet to authorize a specific **payment mandate** on Stellar. Approval of a merchant generally is **not** approval of every future account or invoice that merchant might present.

### Step 4 — Validate before settlement

At execution time, Soroban checks the mandate's existence and state, buyer authorization for spending, required issuer/merchant authority state, approved destination and route version, asset and amount, expiration, and settlement uniqueness. A changed or revoked route triggers a hold/rejection under the defined policy; it **never** automatically substitutes a new destination.

### Step 5 — Settle with explicit payer authorization

In the hackathon design, the buyer's assets stay under buyer wallet control until settlement. Settlement requires a fresh, appropriately authorized wallet/asset transfer through the contract. Creating a mandate alone does **not** reserve funds or grant a third party unlimited spending power. An authorized settlement transfers the testnet asset to the exact approved account and atomically marks the mandate settled.

### Step 6 — Generate an independently verifiable payment proof

The application displays the mandate identifier, merchant/route reference, invoice digest, payment terms, settlement status, and transaction link. The verifier queries Stellar directly and compares the settlement record to the approved mandate. This proof demonstrates recorded authorization and settlement **under the trusted issuer and signing assumptions**; it does not prove that real-world goods or legal entities were genuine.

### Step 7 — Handle account changes or revocation

- **Signer rotation on the same Stellar account:** The receiving address may remain unchanged, so the payer's destination does not automatically change.
- **Payout-address change:** The supplier requests a new route using its configured authority; an issuer or additional approver participates if the policy requires it. Outstanding mandates bound to an older route become **ineligible for settlement** under the MVP's version policy. The buyer must cancel/replace or explicitly reapprove a mandate for the new route.
- **Merchant or issuer authorization revoked:** Pending mandates fail the required current-status check. A settled payment is not retroactively undone.
- **Lost keys or dispute:** The hackathon will document a manual/issuer-governed recovery assumption; production-grade recovery is out of scope.

## 8. Hackathon MVP: In Scope

**Deliverable:** A functioning Stellar testnet demonstration of enforceable merchant payment authorization and independent proof, not a production payment processor.

**Required capabilities**
1. Demo issuer can register and revoke a simulated merchant's receiving authority.
2. Supplier has an authorized destination and route version, and can propose a controlled route update.
3. Buyer can inspect and authorize an invoice-specific payment mandate.
4. Soroban enforces approved payee, destination, asset, amount, expiry, route version/status, and one-time settlement.
5. Buyer explicitly signs the spend at execution; testnet asset moves only through a valid settlement invocation.
6. Invalid destination, stale route, expired or revoked authority, and duplicate settlement are rejected.
7. A read-only proof page independently displays the mandate-to-settlement relationship from Stellar.
8. Simple interfaces for demo issuer, supplier, buyer, and verifier, with clear progress and error messages.
9. Contract tests, public repository, reproducible setup instructions, and a short walkthrough/demo.

**Preferred technical stack**
- **Network:** Stellar testnet, Soroban contracts.
- **Contracts:** Rust and Soroban SDK; minimal contract surface rather than a custom wallet.
- **Frontend:** React + TypeScript + Tailwind CSS.
- **Transactions:** Stellar JavaScript SDK/RPC and Freighter for user signing.
- **Asset:** A correctly identified, supported **testnet** token; use a testnet USDC representation only after verifying issuer, trustline requirements, and test availability. Never represent a mock token as production USDC.
- **Off-chain information:** Minimal demo invoice data and UI metadata; on-chain mandate state is authoritative for the protected settlement.
- **Optional:** Fystack sandbox for independently documented Stellar treasury operations, only if credentials and relevant API support are confirmed. No unsupported assumption of direct Soroban invocation from Fystack.

**Out of scope for the hackathon**
- Production KYB/vLEI verification and legally authoritative credential issuance.
- Custodial merchant vaults, cross-chain routing, fiat conversion, settlement guarantees, lending, yield, and insurance.
- AI agents that choose or execute payments.
- Automated real-world invoice authenticity, shipment/delivery, or sanctions/compliance assertions.
- A live production custody/security guarantee, formal audit, or legal claim of fraud immunity.
- A full merchant ERP or invoice-accounting suite.

## 9. Why Stellar and Why Not a Normal Database?

An ordinary application can store a supplier list, verify signatures, and ask for approvals. RouteSeal does **not** claim those functions require blockchain. The use of Stellar is justified specifically by **independently enforceable settlement and verifiable shared state** between organizations using different systems:

- Soroban can reject unauthorized settlement within the protocol rather than relying on a frontend warning.
- Authorized asset transfer and marking a mandate settled can occur atomically under contract rules.
- Participants can independently inspect the same mandate status and settlement outcome on Stellar.
- Third-party verification need not trust RouteSeal's own server to report whether a protected payment succeeded.
- Stellar's account model, signing, and asset-transfer infrastructure can be reused instead of building a new currency or wallet.

**Important boundary:** The protection applies to payment flows executed through RouteSeal, not transfers deliberately sent from another application. A centralized vendor-verification service may be simpler for organizations that trust one operator; RouteSeal's distinctive case is independently enforceable cross-organization settlement.

## 10. Differentiation and Prior Art

RouteSeal builds on established ideas. Relevant comparisons include recipient-name/Confirmation of Payee services, supplier validation and change-control products (such as Trustpair), Stellar signed payment requests (SEP-7), Stellar federation, multisig/smart accounts, wallet allowlists, and other blockchain invoice-bound payment protocols (including an earlier project named PayeeProof).

**Not new by themselves:** Verified supplier lists, cryptographic signatures, account allowlists, two-person approvals, waiting periods, multisig, invoice hashes, replay protection, signer rotation, and stablecoin transfers.

**Intended differentiated workflow:** (1) issuer-recognized merchant authority, (2) explicit buyer authorization bound to exact invoice and receiving-route version, (3) enforcement at actual Soroban settlement, (4) safe invalidation/reapproval rather than silent recipient substitution when routes change, and (5) third-party verification of authorization-to-settlement evidence.

**Claim discipline:** We may describe this as a focused implementation and integration of existing security primitives for B2B Stellar payments. We must **not** claim a world-first concept or verified absence of competing solutions. The final PRD should turn the differentiated workflow into falsifiable acceptance tests.

## 11. Security Model and Trust Assumptions

| Scenario | MVP intended result | Important limitation |
|---|---|---|
| Attacker changes destination on invoice/request | Contract rejects destination inconsistent with buyer mandate | A buyer who willingly authorizes the attacker from the outset can still be defrauded |
| Supplier rotates signing key, same receiving account | Receiving destination remains unchanged | Compromised surviving signers may still control the account |
| Supplier changes payout address | Existing mandates are not redirected; buyer must reauthorize | Reapproval and independent verification rely on configured governance |
| Issuer revokes merchant | Pending settlement checks reject revoked authority | Wrong or malicious issuer attestations remain a trust risk |
| Same mandate submitted twice | Second settlement rejected | Multiple distinct mandates for one real-world invoice require separate policy; MVP restricts duplicate business references in its scope |
| App frontend goes offline | Mandate and transaction state remain inspectable on Stellar | Users still need compatible wallets/RPC access and any required off-chain documents |
| Payment initiated outside RouteSeal | No RouteSeal guarantee | Cannot control arbitrary external payments |
| Physical delivery disputed or supplier insolvent | Not solved | On-chain signatures do not verify physical facts or guarantee repayment |

**Critical controls to specify in the PRD:** role-based authorization; trusted-issuer management; route-version semantics; status-transition rules; bounded transaction parameters; token-spend authorization; deterministic invoice reference/digest generation; data lifecycle/TTL and archival strategy; idempotent settlement; events and independent verification; recovery and emergency suspension assumptions.

## 12. Demo Storyboard and Proof of Value

**Two-minute core story:** “A merchant is about to pay a supplier. The invoice is real-looking, but the payout address has been altered. RouteSeal refuses the redirection because it does not match the buyer's verified and approved payment route. The genuine supplier updates receiving instructions through the correct authority process, the buyer explicitly approves a replacement, and the protected payment settles exactly once. An independent verifier then checks the authorization and payment on Stellar.”

| Demo scene | Expected proof |
|---|---|
| 1. Register supplier with mock issuer | Visible issuer-recognized merchant and active route |
| 2. Buyer reviews and approves 100 testnet units | On-chain mandate binds exact merchant, invoice digest, amount, asset, destination, and route version |
| 3. Attacker submits different destination | Contract rejects settlement; funds do not move |
| 4. Supplier proposes and authorizes new receiving route | Route version changes; old pending authorization cannot silently redirect |
| 5. Buyer explicitly creates/approves replacement mandate | New authorized destination becomes eligible |
| 6. Buyer signs settlement | Exactly one valid testnet transfer to the approved account |
| 7. Re-execute same mandate | Rejected as already settled |
| 8. Open independent proof viewer | Mandate and on-chain settlement can be cross-checked without trusting a UI-only “verified” badge |

If schedule is constrained, prioritize **valid payment, altered destination rejection, route-change rejection, and independent proof** over visual polish and optional sponsor integration.

## 13. Success Criteria

**Hackathon technical acceptance**
- A public, reproducible Soroban testnet implementation performs at least one actual protected asset transfer.
- Contract tests cover successful settlement; unauthorized payee; mismatched amount/asset; expired or revoked authority; stale route version; duplicate settlement; and unauthorized state changes.
- A recorded demo shows a legitimate flow and a deliberately manipulated flow, with the **contract**, not just the frontend, enforcing the difference.
- A third-party viewer can retrieve enough on-chain data to verify the mandate's recorded status and settlement reference.
- Wallet prompts clearly show when the buyer is actually authorizing spend; creating a mandate alone is not presented as reserving funds.
- README explains setup, identities, supported assets, known limitations, and which portions are mocked.

**Hackathon communication acceptance**
- Judges can describe the problem and differentiator in under one minute.
- Demo clearly identifies the issuer as simulated, uses testnet funds, and avoids exaggerated security guarantees.
- Public repository and Stellar Passport/GitHub submission requirements are completed per the event's live instructions.

**Post-hackathon commercial validation (not MVP acceptance)**
- Interview buyers/finance teams and suppliers about payment-detail-change frequency, actual losses, approval burden, and willingness to adopt or pay.
- Validate issuer/KYB integration and whether organizations prefer protected on-chain mandates over existing enterprise payment controls.
- Assess interoperability, regulatory obligations, account recovery, custody, and audit requirements before using real value.

## 14. Primary Risks and Mitigations

| Risk | Planned response |
|---|---|
| Prior art reduces perceived originality | Demonstrate an end-to-end, independently enforced authorization lifecycle; avoid “first-ever” claims |
| Mock issuer creates false sense of KYB | Prominent demo disclosure; explicit trust model |
| Incorrect authorization or settlement logic | Narrow contract, test adversarial cases, peer review, no real funds |
| Route updates accidentally redirect open payments | Bind mandates to immutable destination and route version; block stale versions |
| Payer assumes funds are reserved | Clear language: mandate is authorization record, not escrow or guarantee |
| Contract data expiry or missing history | Define persistent/state TTL and durable events/verification strategy in technical design |
| Wallet/provider integration incompatibility | Freighter + standard Stellar SDK as the core path; Fystack optional |
| Short development window | Build minimal contract and adversarial demo first, UI second |
| Unverified commercial demand | Treat hackathon as technical proof, then validate with target businesses |
| Product name overlap | RouteSeal is a working name; run trademark/name checks before production branding |

## 15. Delivery Plan and Dependencies

**December 18 — Core protocol:** Define roles, mandate status transitions, merchant authority/route-version rules, asset-transfer authorization, and Soroban tests. Create demo wallets and test token setup.

**December 19 — End-to-end demo:** Connect Freighter, build minimal supplier/buyer/issuer flows, execute valid/invalid testnet transactions, and expose an independent proof view. Explore Fystack only if the supported integration path is confirmed.

**December 20 — Verification and submission:** Run tests from a clean setup, verify transaction links and event/mandate records, record the demo, document assumptions and limitations, and complete the event's submission process before its verified deadline.

**Dependencies:** Stellar testnet and RPC access, compatible wallet extension, contract build toolchain, test asset setup, at least two signer accounts plus demo issuer, public GitHub repository, Stellar Passport profiles, and organizer-confirmed submission rules. No real business identifiers or production private keys are required for the prototype.

## 16. Open Decisions for the PRD

These are design details to settle **in the PRD and technical specification**, not reasons to reopen the product concept:

1. Exact authority matrix: issuer, merchant admin, buyer, and possible second approver for route changes or recovery.
2. Mandate lifecycle and route-change policy: active, invalidated, cancelled, expired, settled; how buyers replace pending mandates.
3. Asset-spend approach for the no-escrow model and how Soroban authorization binds the payment invocation.
4. Whether the MVP uses a single contract or separate registry/mandate contracts; choose the smallest auditable architecture.
5. Unique invoice ID rules, digest canonicalization, nonce/privacy handling, and the policy for preventing duplicate mandates on the same obligation.
6. Revocation propagation, contract-data TTL/archival, event schema, and independent verifier data sources.
7. User-visible error taxonomy, accessibility, testnet wallet setup, and failure recovery UX.
8. Whether a Fystack sandbox interaction is feasible and genuinely satisfies sponsored-track requirements.
9. Repo structure, environment variables, automated tests, acceptance scenarios, and required demo artifacts.

## 17. Roadmap Beyond the Hackathon

**Phase 1 — Hackathon proof:** Mock identity issuer, authorized merchant routes, buyer mandate, on-chain settlement checks, and independent verification.

**Phase 2 — Security hardening:** Formal security review, richer recovery and revocation governance, robust archival/indexing, more detailed audit evidence, monitoring, and merchant testing.

**Phase 3 — Institutional integrations:** Real KYB/vLEI or verified credential issuers, payment and treasury providers, enterprise procurement/accounting systems, and relevant compliance controls.

**Phase 4 — Commercial expansion (hypotheses):** Repeat-supplier payment templates, multi-approver organizations, payout-route history, enterprise policies, and interoperability across supported payment channels. Any cross-chain, privacy, or AI features require a separate demonstrated user need.

## 18. Decision and Document Handoff

**Product decision:** **GO** for a focused Stellar hackathon prototype of RouteSeal's **Verifiable Merchant Payment Authorization** workflow.

**What is approved:** The user problem, target participants, three-layer trust model, no-silent-redirection principle, human-controlled spend, contract-enforced mandates, no-escrow MVP, independent proof, and testnet-only hackathon scope.

**What is not approved as fact:** Commercial product-market fit, production security, genuine legal business verification, sponsor API compatibility beyond verified endpoints, novelty of the underlying primitives, or a probability of winning.

**Next artifact:** The **Product Requirements Document (PRD)** should specify detailed user stories, UI states, data schemas, exact contract methods, roles and permissions, state-machine transitions, error handling, test cases, and implementation milestones based on this brief.

---

### Terminology

- **Merchant / supplier:** The business intended to receive a payment.
- **Receiving route:** The authorized Stellar account and version designated for a supplier.
- **Trusted issuer:** Entity attesting merchant identity and authority; simulated for the hackathon.
- **Mandate:** Buyer-approved, immutable record of a specific intended payment and its authorized conditions.
- **Settlement:** Authorized movement of a supported Stellar asset to the approved destination under the mandate.
- **Invoice digest:** Deterministic commitment to the agreed invoice/payment fields, not the full document.
- **Independent proof:** On-chain evidence tying recorded merchant authority, the buyer's mandate, and the eventual payment together under stated trust assumptions.

**Reference context:** Product decisions and comparative research discussed during this project through December 18, 2026, including Stellar SEP-7, Soroban authorization, Stellar account signers, merchant verification controls, GLEIF vLEI, and published project examples. Sources should be rechecked and linked in the PRD or repository before external publication.

# RouteSeal PRD Readiness Analysis

**Source analyzed:** `Docs/PRD.md` (Version 1.0, Hackathon MVP specification, dated December 18, 2026)  
**Scope:** Readiness assessment for implementation of RouteSeal on Stellar Testnet.

---

## 1. Product Objectives and Functional Requirements

### 1.1 Product Objectives
Per the PRD header, **§1 (Executive Summary)**, and **§3.1 (Product goals)**, RouteSeal is a hackathon-scale technical proof for verifiable B2B merchant payment authorization on **Stellar Testnet only**. It separates business identity, receiving authority, and buyer payment authorization, enforcing all three at settlement inside a single Soroban smart contract.

Core product goals (**§3.1**):
- **G1 — Prevent silent redirect within the protocol:** Settle only to the exact immutable recipient bound to a buyer mandate while the merchant route and issuer status remain valid.
- **G2 — Make recipient changes explicit:** Require merchant-admin proposal plus issuer confirmation to advance `route_version`; never rewrite existing mandates; require buyer cancellation and replacement of stale mandates.
- **G3 — Transfer actual testnet value under human control:** Require buyer signature at settlement to invoke the allowlisted token transfer; mandate creation grants no unattended debit or escrow.
- **G4 — Provide independent evidence:** Enable a third party to query the contract and Stellar Testnet RPC directly to verify authorization against settlement.
- **G5 — Be demoable and auditable:** Deliver reproducible contract tests, a coherent end-to-end flow (legitimate payment, blocked redirection/stale route, and proof view).

Non-negotiable constraints (**§1.2**, **§3.2**): No AI payment execution, no escrow/fund reservation, no real KYB/vLEI, no production funds, and no protection claims for transfers outside RouteSeal. Success is governed by P0 hackathon gates **SG-01** through **SG-07** (and optional P2 **SG-08**) in **§3.3**.

### 1.2 Functional Requirements Summary (**§4**, **§7**, **§10**)

| Area | Requirement IDs | Priority | Summary |
|---|---|---|---|
| **Contract config** | `FR-01` | P0 | Single immutable mock issuer and allowlisted settlement asset set via `__constructor`; reject reinitialization (**§9.1**, **§10**). |
| **Merchant lifecycle** | `FR-02`, `FR-03`, `FR-06` | P0 | Two-step registration (`propose_merchant` by issuer, `accept_merchant` by named admin -> `Active` at `route_version = 1`), metadata queries, and terminal `revoke_merchant` by issuer (**§9.2**, **§10**, **§11.1**). |
| **Route versioning** | `FR-04`, `FR-05`, `FR-16` | P0 | Admin-only `propose_route`, issuer-only `approve_route` (strictly incrementing `route_version`); existing mandates remain immutable and become derived `Stale` (**§8.3**, **§9.3**, **§11.1**). |
| **Mandate lifecycle** | `FR-07`–`FR-10`, `FR-15` | P0 | Buyer-authorized immutable mandate binding buyer, merchant, `invoice_key`, `invoice_digest`, token, positive `amount_atomic`, `recipient`, `route_version`, and `expires_at`; reject invalid/duplicate live invoices; no fund movement/reservation at creation; buyer `cancel_mandate` and controlled reissue if unsettled (**§9.3**, **§9.4**, **§11.2**). |
| **Atomic settlement** | `FR-11`–`FR-14` | P0 | Buyer + nested token authorization in `settle_mandate`; checks-effects-interactions transfer of exact token/amount to stored recipient; reject settled, cancelled, expired (`now >= expires_at`), stale, or revoked states (**§10.1**, **§11.3**). |
| **Evidence & verification** | `FR-17`–`FR-19` | P0 | Public read-only getters (`get_merchant`, `get_mandate`, `get_invoice_index`, `get_receipt`), lifecycle events (**§10.3**), and walletless `/verify/:id` proof viewer backed by Testnet RPC (**§5.8**, **§12.4**). |
| **Frontend & wallet** | `FR-20`–`FR-22` | P0 | Freighter wallet connection, Testnet passphrase check, preflight simulation, role-oriented views (`/issuer`, `/supplier`, `/pay/:requestId`, `/mandates/:id`, `/verify/:id`), and honest Testnet/mock-issuer disclosures (**§6**, **§12.1**, **§13**). |
| **UX & housekeeping** | `FR-23`, `FR-24` | P1 | Actionable error mapping (**§10.2**), `expire_mandate` housekeeping/reissue UX, and pending-route cancellation/rejection (**§4.2**, **§7**). |
| **Sponsor integration** | `FR-25` | P2 | Optional Fystack sandbox integration for documented Stellar wallet flows; non-blocking (**§4.3**, **§12.3**). |

---

## 2. Major Features and Their Dependencies

| Feature | PRD Reference | Internal & External Dependencies |
|---|---|---|
| **1. RouteSeal Soroban Contract** | **§9**, **§10**, **§11** | Depends on pinned Rust/Soroban SDK/Stellar CLI (**§16.4**), an allowlisted Stellar Testnet token/SAC contract ID (**§9.1**, **§12.2**), and persistent storage TTL management (**§9.7**). |
| **2. Invoice Canonicalization & Hashing** | **§5.2**, **§9.6**, **§13.2** | Depends on a shared deterministic spec (RFC 8785 JCS + `invoice_key` hashing) and `test-vectors/invoice-digest-v1.json` (**§16.3**) used identically across Supplier UI, Buyer UI, and Verifier. |
| **3. Contract & Adversarial Test Suite** | **§8.2**, **§14.2**–**§14.4** | Depends on compiled contract, explicit real-auth tests (not solely `mock_all_auths`), and integration testing against a real supported token/SAC contract (**§14.4**). Covers `T-01`–`T-30` and invariants `I-01`–`I-10` (**§11.3**). |
| **4. Testnet Deployment & Demo Seeding** | **§12.1**, **§12.2**, **§16.1 (Phase C)** | Depends on passing contract tests, Stellar Testnet RPC availability, funded demo accounts (issuer, merchant admin, buyer, optional attacker), and verified token/trustline setup (**§16.4**). |
| **5. Role-Oriented React Web App & Freighter Flow** | **§6**, **§12.1**, **§13**, **§16.1 (Phase D)** | Depends on deployed contract ID/bindings, Freighter extension, `PUBLIC_NETWORK_PASSPHRASE` validation, canonicalization library, and error-code mapping (**§10.2**). `/issuer` may be CLI-backed initially (**§6.1**, **§17.3 #4**). |
| **6. Independent Read-Only Proof Viewer (`/verify/:id`)** | **§5.8**, **§6.1**, **§12.4**, **§13.1** | Depends on contract read-only endpoints (`FR-17`), Stellar Testnet RPC, explorer links, and confirmed transaction results (must not rely on an app-owned database). |
| **7. Optional Fystack Integration (P2)** | **§3.3 (SG-08)**, **§4.3**, **§12.3** | Depends on confirmed December 2026 Fystack Stellar API support, sandbox credentials, and hackathon sponsor-track acceptance (**§16.4**, **§17.3 #8**). |

---

## 3. Missing or Ambiguous Acceptance Criteria

1. **`mandate_id` generation and uniqueness (`§9.3`, `§10`):** `create_mandate` specifies inputs `(buyer, merchant_id, invoice_key, invoice_digest, amount_atomic, expires_at)` and `Mandate.mandate_id: BytesN<32>`, but does not define how `mandate_id` is derived (e.g., hash of tuple + `revision`, or sequential counter) or how callers/UI obtain it upon creation.
2. **Invoice normalization and binary framing (`§5.2`, `§9.6`):** **§9.6** specifies RFC 8785 JCS for `invoice_digest` and `SHA256(domain || network || contractId || buyer || merchantId || normalizedSupplierInvoiceId)` with "exact length-prefixing or a versioned canonical serialization" for `invoice_key`, but leaves string normalization rules (whitespace, casing, Unicode) and exact domain/framing bytes undefined.
3. **Amount and expiry bounds (`FR-09`, `§10.2`, `T-11`, `T-12`):** `ERR_INVALID_AMOUNT` mentions "Zero/negative/out-of-bounds" and `ERR_INVALID_EXPIRY` mentions "Past or unreasonably long expiry", but no concrete upper bounds (e.g., max ledger/seconds horizon) are specified.
4. **Payment request transport for `/pay/:requestId` (`§5.2`, `§6.1`, `§13.2`):** **§5.2** says the supplier shares a payment request URL or structured JSON, and **§13.2** states a backend is optional. Acceptance criteria for how `:requestId` resolves without a backend (e.g., URL-encoded payload vs. local storage) and how malformed payloads are handled are missing.
5. **P1 contract surface mismatch (`§4.2`, `§9.1`, `§9.2`, `§10`, `FR-24`):** **§4.2** and `FR-24` mention merchant-admin route-proposal cancellation and issuer rejection of proposals, and **§9.1**/**§9.2** list optional P1 `Config.contract_paused` and `RouteProposal.expires_at`. None of these have corresponding methods or acceptance criteria in the **§10** contract API table.
6. **Concurrent settlement test criteria (`T-21`):** **§14.2** requires "At most one successful transaction" for two simultaneous/competing settlement requests, without specifying whether this is verified in unit tests or live Testnet RPC submissions, or which error code (`ERR_MANDATE_TERMINAL` vs. `ERR_INVOICE_SETTLED`) the losing call returns.
7. **Transaction hash discovery in `/verify/:id` (`§5.8`, `§9.5`, `§10.3`, `§12.4`):** **§9.5** notes the contract cannot store the Stellar transaction hash, and **§5.8** says to show an explorer link "when the transaction hash is available." Acceptance criteria are missing for how an independent third party with only `<mandate_id>` locates the tx hash (e.g., RPC `getEvents` lookup vs. optional tx-hash query param) and what UX is expected if RPC event history has expired.
8. **Storage TTL thresholds (`§9.7`, `T-29`):** **§9.7** requires extending persistent storage TTL and preventing settled invoice locks from expiring, and `T-29` expects documented extend/restore behavior, but specific TTL ledger thresholds and bump amounts are not defined.

---

## 4. Implementation Prerequisites

Per **§12**, **§16.4**, **§17.3**, **§18.1**, and **§18.3**:
1. **Pinned toolchain:** Rust, Soroban SDK, Stellar CLI, Node/JS SDK, and a compatible Freighter wallet version (**§16.4**, **§18.1**).
2. **Stellar Testnet infrastructure & funded accounts:** Working Testnet RPC endpoint, block explorer, and funded Testnet accounts for the mock issuer, merchant admin (plus initial/replacement receiving accounts), buyer, and optional attacker (**§16.4**).
3. **Verified Testnet asset / SAC:** One allowlisted Stellar Testnet token or Classic asset SAC contract ID, tested for exact decimal precision, trustline/authorization prerequisites, and nested-invocation `transfer` compatibility (**§12.2**, **§14.4**, **§17.3 #1**).
4. **Pre-coding Technical Design Note (`§18.3`):** Required by **§18.3** before coding begins, specifying the final contract ABI, exact token/SAC behavior, authorization tree, and hash test vectors.
5. **Canonicalization test vectors (`§9.6`, `§16.3`):** Versioned `test-vectors/invoice-digest-v1.json` covering canonical bytes, `invoice_digest`, and `invoice_key`.
6. **Hackathon & sponsor-track verification (`Header`, `§16.4`, `§18.1`):** Confirm live organizer cutoff/eligibility on Stellar Passport; if attempting P2 (`FR-25`), verify Fystack's December 2026 Stellar API endpoints and sandbox credentials (**§12.3**, **§17.3 #8**).

---

## 5. Requirements Needing Clarification Before Development

Before starting Phase A/B implementation (**§16.1**, **§18.2**), the team should resolve the following items (aligning with **§17.3** and the **§18.3** technical design note):

1. **Testnet token/SAC selection & trustline policy (`§12.2`, `§17.3 #1`):** Confirm the exact Testnet asset contract ID, decimal places, and whether recipients require pre-established trustlines for `settle_mandate` to succeed.
2. **Final contract ABI & error codes (`§10`, `§10.2`, `§17.3 #2`, `§17.3 #7`):** Define `mandate_id` derivation, return types for state-mutating methods, stable numeric Rust error codes, and whether `settle_mandate` includes the optional `expected_recipient` parameter.
3. **Invoice canonicalization & key derivation (`§9.6`, `§17.3 #6`):** Lock down `supplierInvoiceId` normalization rules, exact `invoice_key` binary framing, and the RFC 8785 JCS implementation to be used in the frontend/verifier.
4. **Stateless vs. stateful payment request sharing (`§5.2`, `§6.1`, `§13.2`):** Decide how `/pay/:requestId` receives supplier payment requests without a backend (e.g., URL-encoded JSON vs. local/demo store) and confirm whether `/issuer` will initially be CLI-backed (**§6.1**, **§17.3 #4**).
5. **P0 vs. P1 contract surface freeze (`§4.2`, `§9.1`, `§9.2`, `§17.3 #3`):** Confirm omitting `contract_paused`, `RouteProposal.expires_at`, and route-proposal cancellation/rejection from the initial P0 contract ABI to avoid unnecessary complexity.
6. **TTL extension & proof-viewer tx-hash strategy (`§9.7`, `§10.3`, `§17.3 #5`):** Specify `extend_ttl` parameters for persistent entries and define how `/verify/:id` retrieves or accepts transaction hashes given RPC event-retention limits.
7. **Demo wallet switching & Fystack decision (`§12.1`, `§12.3`, `§17.3 #4`, `§17.3 #8`):** Confirm how multiple Freighter accounts/profiles will be switched during the demo, and make a go/no-go decision on optional Fystack integration.

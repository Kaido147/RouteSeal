# RouteSeal — Product Brief Readiness Analysis

**Source analyzed:** `Docs/Product Brief.md` (Version 1.0 — Hackathon definition, dated December 18, 2026)  
**Target milestone:** Build Your Bridge Hackathon (Stellar Passport), target submission December 20, 2026  
**Purpose:** Engineering readiness review distinguishing stated product requirements in the Product Brief from technical recommendations prior to PRD finalization and implementation.

> **Readiness Verdict:** **Ready for PRD & Implementation Scoping** — The Product Brief defines a tight, technically feasible Stellar/Soroban hackathon scope with clear non-goals and claim discipline (`§1`, `§8`, `§18`). However, implementation should not begin until key contract interfaces, authorization semantics, testnet asset selection, and the open decisions in `§16` are locked, given the compressed ~3-day delivery window (`§15`).

---

## 1. Product Vision and Intended Users

### Stated Requirements (`Docs/Product Brief.md`)

- **Core problem & vision (`§1`, `§3`, `§4`):** RouteSeal (*Verifiable Merchant Payment Authorization on Stellar*) addresses B2B invoice-redirection and impersonation risks—invoice tampering, business impersonation, stale/revoked routes, silent redirection, duplicate settlement, and unverifiable approval history. Its goal is to make authorized payment instructions portable, enforceable on-chain, and independently verifiable so businesses trust the *authority behind a payment* rather than a displayed invoice address or UI-only badge.
- **Three-layer trust model (`§1`, `§6.1`):**
  1. *Business identity:* A trusted issuer attests a stable merchant identifier and authorized representative/receiving authority.
  2. *Receiving authority:* The supplier holds an authorized Stellar receiving account paired with an explicit `route version`.
  3. *Buyer payment mandate:* The buyer explicitly approves a specific merchant, invoice digest, receiving address/route version, asset, amount, and deadline.
- **Governing product principles (`§6.2`, `§10`, `§18`):** Human-controlled money (no autonomous AI payments), on-chain contract enforcement (not UI-only validation), no silent redirection on route change, independent third-party verification, minimal sensitive data on-chain (invoices and KYB remain off-chain), reuse of native Stellar primitives, no-escrow MVP, and strict claim discipline (no "world-first" or universal fraud-immunity claims).
- **Intended users & hackathon mapping (`§5`):**
  - **Buyer / AP operator:** Reviews merchant authority and exact terms, creates/cancels mandates, and explicitly signs payment settlement *(Buyer testnet wallet & workspace)*.
  - **Supplier / merchant administrator:** Establishes receiving authority, creates payment requests, and proposes controlled route updates *(Supplier testnet wallet & workspace)*.
  - **Trusted identity issuer:** Attests merchant identity/receiving authority and revokes invalid status *(Mock issuer with mandatory on-screen "Demo issuer" disclosure)*.
  - **Independent auditor / verifier:** Verifies approved terms against settled on-chain records without privileged backend access *(Read-only proof viewer)*.
  - **Wallet / treasury provider:** Provides signing and payment operations *(Freighter as core path; Fystack sandbox strictly optional)*.
- **Commercial vs. MVP boundary (`§2`, `§3`, `§5`, `§8`, `§18`):** Initial commercial segment (SMEs, importers, distributors, finance teams) is an unvalidated hypothesis. Hackathon MVP is strictly a Stellar testnet demonstration; production KYB/vLEI, custodial vaults/escrow, fiat ramps, cross-chain routing, ERP features, AI agents, and physical-delivery or solvency guarantees are explicitly out of scope.

### Technical Recommendations

- **Enforce strict role isolation in demo workspaces:** Use distinct testnet keypairs/accounts for Demo Issuer, Supplier Admin, Supplier Payout Account(s), and Buyer, plus an unauthenticated read-only Verifier view. Avoid reusing one account across roles so contract authorization checks are genuinely exercised.
- **Make trust disclosures architectural UI constants:** Bake "Demo Issuer (Not Real KYB)", "Stellar Testnet Only", and "Mandate ≠ Escrow / Funds Not Reserved" notices into shared layout components so acceptance criteria in `§13` and `§14` cannot regress during rapid UI iteration.

---

## 2. Core Product Workflows

### Stated Requirements (`Docs/Product Brief.md`)

The intended end-to-end procedure (`§7`), MVP capabilities (`§8`), and two-minute demo storyboard (`§12`) define six primary workflows:

1. **Merchant Registration & Authority Binding (`§7 Step 1`, `§8 #1`, `§12 Scene 1`):** Demo issuer registers a simulated merchant ID, authorized Stellar receiving account, initial route version, and supplier authority rules.
2. **Off-Chain Payment Request & Digest Creation (`§7 Step 2`, `§6.2`, `§8 #2`):** Supplier prepares an off-chain invoice/request (reference, amount, supported testnet asset, expiry, active route) and derives a deterministic canonical digest (with optional privacy nonce) for on-chain binding.
3. **Buyer Inspection & Mandate Authorization (`§7 Step 3`, `§8 #3`, `§12 Scene 2`):** Buyer reviews attestation source, destination, route version, asset, amount, invoice digest, and expiry, then signs a specific on-chain mandate. Approving a merchant once does not pre-approve future accounts or invoices, and creating a mandate does not reserve funds (`§7 Steps 3, 5`).
4. **On-Chain Validation & Atomic Settlement (`§7 Steps 4–5`, `§8 #4–#6`, `§9`, `§12 Scenes 3, 6, 7`):** At execution, the buyer signs a fresh spend authorization. Soroban checks mandate existence/status, buyer spend authorization, active issuer/merchant status, exact destination and route version, asset/amount, expiry, and one-time settlement. Valid settlement atomically transfers the testnet asset and marks the mandate settled; tampered destinations, stale routes, expired/revoked authority, mismatched asset/amount, or duplicate execution are rejected by the contract.
5. **Account Changes & Revocation Handling (`§7 Step 7`, `§8 #1–#2, #6`, `§11`, `§12 Scenes 4–5`):**
   - *Signer rotation on same account:* Native Stellar signers can rotate without altering the payout address or invalidating mandates.
   - *Payout-address change:* Supplier proposes/authorizes a new route (with issuer/policy approval if configured), advancing the route version. Open mandates bound to older versions become ineligible for settlement (never silently redirected); the buyer must explicitly cancel/replace or approve a new mandate.
   - *Revocation:* Issuer revokes merchant/authority; pending mandates fail settlement checks while settled transactions remain final.
   - *Lost keys / disputes:* Documented manual/issuer-governed recovery assumption only; production recovery is out of scope (`§7 Step 7`).
6. **Independent Proof Verification (`§7 Step 6`, `§8 #7`, `§12 Scene 8`):** A read-only proof viewer queries Stellar directly to cross-check mandate ID, merchant/route reference, invoice digest, payment terms, settlement status, and transaction link without relying on RouteSeal's server or UI-only badges.

- **Schedule Cutline (`§12`):** If time is tight, prioritize **valid payment**, **altered destination rejection**, **route-change rejection**, and **independent proof** over visual polish and optional sponsor integrations.

### Technical Recommendations

- **Design explicit caller-assertion inputs for adversarial demo proof (`§12 Scene 3`, `§13`):** To demonstrate on-chain *tampered destination rejection* convincingly, `settle_mandate` should accept expected payment parameters supplied by the caller/payment request (at minimum `expected_destination`, and optionally `expected_asset` and `expected_amount`) and validate them against both the immutable mandate and the merchant's current active route. Without explicit assertion arguments, a tampered invoice payload would either be ignored or only blocked in the frontend, weakening `§13`'s requirement that the contract—not the UI—enforces the difference.
- **Model dynamic invalidation instead of bulk state mutation:** Keep stored mandate states minimal (`Pending`, `Settled`, `Cancelled`) and evaluate `Expired`, `StaleRouteVersion`, and `MerchantRevoked` dynamically against ledger timestamp and current merchant registry state at read and settlement time. This guarantees instant, atomic invalidation across all open mandates upon route change or revocation without iterating over unbounded storage.

---

## 3. Technical Implications of the Proposed Capabilities

### Stated Requirements (`Docs/Product Brief.md`)

- **Stack & minimal contract footprint (`§8`, `§16 #4`):** Stellar testnet, Rust + Soroban SDK (narrow contract surface, not a custom wallet), React + TypeScript + Tailwind CSS, Stellar JS SDK/RPC, and Freighter signing. Single vs. split contracts is open (`§16 #4`).
- **No-escrow, explicit-spend settlement (`§7 Step 5`, `§8 #5`, `§9`, `§13`, `§16 #3`):** Mandate creation must not lock funds or grant unlimited third-party spending power; settlement must execute an authorized asset transfer and mark the mandate settled atomically in Soroban.
- **Duplicate protection (`§3 #5`, `§11`, `§16 #5`):** Contract must reject replay of a settled mandate and enforce an MVP policy preventing duplicate mandates for the same business reference/obligation.
- **Off-chain privacy & deterministic digests (`§6.2`, `§7 Step 2`, `§8`, `§16 #5`):** Invoice files and KYB stay off-chain; on-chain storage holds only identifiers, digests, versions, and statuses using a documented canonical digest format (plus nonce if needed).
- **Data durability & independent auditability (`§7 Step 6`, `§11`, `§14`, `§16 #6`):** Must address Soroban contract-data TTL/archival and emit durable on-chain records/events usable by third-party verifiers even if the RouteSeal frontend goes offline (`§11`).

### Technical Recommendations

- **Use a single Soroban contract for the MVP (`§16 #4`):** Consolidating the merchant registry and mandate lifecycle into one Soroban contract minimizes cross-contract invocation/auth complexity, deployment configuration, and security review surface within the 3-day schedule.
- **Implement no-escrow spend via Soroban sub-invocation authorization (`§16 #3`):** Inside `settle_mandate`, call `buyer.require_auth()` and invoke `token::Client::new(&env, &mandate.asset).transfer(&buyer, &mandate.destination, &mandate.amount)`. Soroban's authorization framework binds the buyer's Freighter signature directly to that exact token-transfer sub-invocation (`asset`, `destination`, `amount`) in the settlement transaction—eliminating escrow custody and avoiding persistent token `approve` allowances.
- **Enforce $O(1)$ route-version and revocation checks (`§16 #2, #6`):** Store `merchant_id`, `destination`, and `route_version` immutably on each mandate. On settlement, fetch the merchant record and require:
  1. `merchant.status == Active`
  2. `merchant.route_version == mandate.route_version`
  3. `merchant.payout_address == mandate.destination`
  4. `expected_destination == mandate.destination` (caller-submitted payout check)
- **Enforce duplicate-obligation uniqueness without blocking legitimate replacement (`§11`, `§16 #5`):** Index obligations by a persistent key `(buyer, merchant_id, invoice_ref_hash) -> mandate_id`. Block creation of a new mandate if the referenced mandate is `Settled`, or if it is still `Pending` and valid (not expired, not cancelled, and still matching the current route version). Allow creating a replacement mandate once the prior mandate is `Cancelled`, `Expired`, or invalidated by a `route_version` bump—directly supporting `§12 Scenes 4–5` while preventing double payment.
- **Manage Soroban storage tiers and TTL explicitly (`§14`, `§16 #6`):**
  - Keep global configuration (e.g., `issuer` address, counters) in `Instance` storage.
  - Keep merchants, mandates, and obligation indices in `Persistent` storage and call `extend_ttl` on every create, update, and settlement so records remain inspectable throughout judging and verification.
  - Persist `settled_ledger` / `settled_timestamp` directly on the mandate struct (in addition to emitting structured Soroban events) so the independent verifier remains functional via RPC state reads even if testnet RPC event history is pruned.
- **Avoid a required backend database (`§8`, `§9`, `§11`):** Because on-chain state is authoritative and the verifier must work without trusting a RouteSeal server, keep the MVP serverless (static React app + Soroban RPC/Horizon). Pass off-chain invoice metadata between Supplier, Buyer, and Verifier via shareable URL payload / JSON export + optional `localStorage` cache, and recompute the SHA-256 canonical invoice digest client-side for verification.

---

## 4. External Dependencies and Integration Risks

### Stated Requirements (`Docs/Product Brief.md`)

- **Required dependencies (`§1` header, `§8`, `§15`):** Stellar testnet & Soroban RPC access, Freighter browser wallet, Rust/Soroban build toolchain, supported testnet asset, at least two signer accounts plus demo issuer account, public GitHub repository, Stellar Passport profiles, and organizer-confirmed deadline/submission rules.
- **Testnet asset constraint (`§8`):** Use a clearly identified testnet token; use testnet USDC *only* after verifying its issuer, trustline requirements, and availability, and never present a mock token as production USDC.
- **Optional sponsor dependency (`§5`, `§8`, `§14`, `§15`, `§16 #8`):** Fystack sandbox is optional and contingent on verifying credentials and documented Stellar API compatibility; do **not** assume direct Soroban contract invocation from Fystack.

### Integration Risk Matrix & Technical Recommendations

| Dependency / Risk | Impact | Likelihood | Grounding in Brief | Technical Mitigation / Recommendation |
|---|---|---|---|---|
| **Testnet asset & trustline failures** (e.g., missing trustline on buyer or *new* supplier payout account after route rotation) | High | High | `§8`, `§12 Scene 4`, `§15` | Decide asset on Day 1: either a verified testnet SAC (with UI pre-flight trustline checks + 1-click trustline helper) or a clearly labeled Soroban SEP-41 demo token (e.g., `dUSD`) that requires no classic trustline setup and removes demo friction. Never label a custom token as production USDC. |
| **Stellar Testnet RPC / Horizon instability or event pruning** | High | Medium | `§11`, `§14`, `§15`, `§16 #6` | Parameterize RPC/Horizon URLs and contract IDs via environment variables; build the proof viewer primarily on contract persistent-state reads + Horizon/RPC transaction lookup rather than relying solely on short-retention `getEvents`; include a repeatable deploy/seed script in case of testnet resets. |
| **Freighter signing, simulation & multi-role switching UX** | Medium-High | High | `§8`, `§13`, `§14`, `§16 #7` | Always simulate transactions via Soroban RPC (`prepareTransaction`) before prompting Freighter; detect and display the connected public key vs. expected role account; explicitly label "Sign Mandate Authorization (No Funds Moved)" vs. "Sign Settlement Spend (Transfers Asset)" before wallet prompts (`§13`). |
| **Fystack sandbox scope creep / incompatibility** | High (schedule) | Medium | `§5`, `§8`, `§14`, `§15`, `§16 #8` | Treat Fystack strictly as post-MVP bonus work (`§12` cutline). Do not spend Day 1–2 contract/core-demo budget on Fystack; run at most a time-boxed API check once Freighter E2E passes. |
| **Unconfirmed submission deadline / eligibility rules** | High (submission) | Medium | `§1` header, `§13`, `§15` | Confirm exact December 20 cutoff time, Stellar Passport requirements, video/README requirements, and track rules in the organizer portal immediately before locking the Day-3 schedule. |

---

## 5. Important Engineering Considerations Before Implementation

### Stated Requirements (`Docs/Product Brief.md`)

- **Open design decisions explicitly assigned to the PRD/tech spec (`§16 #1–#9`):**
  1. Exact authority matrix (issuer, merchant admin, buyer, optional second approver for route changes/recovery).
  2. Mandate lifecycle states and replacement workflow for invalidated pending mandates.
  3. No-escrow asset-spend authorization mechanism in Soroban.
  4. Single contract vs. separate registry and mandate contracts.
  5. Unique invoice ID rules, digest canonicalization, nonce/privacy handling, and duplicate-mandate policy.
  6. Revocation propagation, TTL/archival, event schema, and independent verifier data sources.
  7. User-visible error taxonomy, accessibility, testnet wallet setup, and failure recovery UX.
  8. Fystack sandbox feasibility (only if genuinely supported and valuable).
  9. Repository layout, environment configuration, automated tests, acceptance scenarios, and demo artifacts.
- **Required automated test & demo verification criteria (`§11`, `§13`, `§15`):** Contract tests must cover valid settlement, unauthorized payee, mismatched amount/asset, expired authority/mandate, revoked authority, stale route version, duplicate settlement, and unauthorized state changes. Delivery plan allocates **Dec 18** to core protocol + tests + wallets/asset, **Dec 19** to Freighter + minimal UI + testnet E2E + proof viewer, and **Dec 20** to clean-setup verification, demo recording, documentation, and submission.

### Pre-Implementation Engineering Checklist (Recommendations)

1. **Freeze the Authority Matrix & Governance Rules (`§16 #1`):** Define exact signers for each contract method before coding:
   - `init` / `register_merchant` / `revoke_merchant` / `reinstate_merchant` (if needed): Demo Issuer only.
   - Route update: Decide between (a) two-step `propose_route_update` (Supplier Admin) + `approve_route_update` (Demo Issuer) — best demonstrates dual-control governance from `§7 Step 7` and `§12 Scene 4` — or (b) single-step `update_route` (Supplier Admin) if simplicity is preferred. Lock one model before writing contract tests.
   - `create_mandate` / `cancel_mandate` / `settle_mandate`: Buyer only (`buyer.require_auth()`).
2. **Define a Deterministic Contract Error Taxonomy (`§4`, `§8 #8`, `§16 #7`):** Implement a typed Soroban `#[contracterror]` enum covering every failure mode in `§11` and `§13` (`Unauthorized`, `MerchantNotFound`, `MerchantRevoked`, `DestinationMismatch`, `StaleRouteVersion`, `AssetMismatch`, `AmountMismatch`, `MandateExpired`, `MandateAlreadySettled`, `MandateCancelled`, `DuplicateObligation`, `InvalidParameters`). Map each numeric error code in the frontend to a clear explanation and recommended user action (e.g., "Supplier updated its receiving route from v1 to v2; cancel or create a replacement mandate for v2").
3. **Specify Canonical Invoice Digest Format Once (`§7 Step 2`, `§16 #5`):** Lock a versioned canonical format (e.g., `routeseal:v1|merchant_id|invoice_ref|asset|amount_stroops|expires_at|nonce` hashed via SHA-256 to `BytesN<32>`) and document it in the README so independent verifiers can reproduce the digest externally.
4. **Standardize Time, Amounts, and Address Validation (`§11`):**
   - Represent amounts in integer base units (`i128`, strictly `> 0`) matching Stellar/SEP-41 conventions; validate `expires_at > env.ledger().timestamp()` on creation and `env.ledger().timestamp() <= expires_at` on settlement.
   - Reject self-transfers or invalid zero/negative amounts; verify whether `buyer != destination` should be enforced or left flexible for demo testing.
5. **Plan the Adversarial Demo Trigger Explicitly (`§12 Scene 3`, `§13`):** Include a deliberate "Simulate Tampered Invoice / Wrong Destination" test control in the buyer settlement view that submits an attacker's Stellar address to the real Soroban contract (via simulation or transaction submission) and displays the raw contract rejection error alongside the expected approved route. This directly proves on-chain enforcement rather than frontend validation.
6. **Design the Independent Proof Viewer to Be Standalone (`§7 Step 6`, `§8 #7`, `§12 Scene 8`, `§13`):** Support opening the proof page by `mandate_id` (with optional `tx_hash` and optional off-chain invoice JSON/URL parameters to recompute the invoice digest locally). Fetch live contract state from Soroban RPC, cross-check settlement status and merchant route state, and link directly to a public Stellar testnet explorer (e.g., Stellar Expert / Stellar Lab) for the contract and settlement transaction.
7. **Protect the 3-Day Critical Path (`§12`, `§14`, `§15`):**
   - **Day 1 gate (Dec 18):** Complete and freeze the Soroban contract, pass all unit/adversarial tests required by `§13`, deploy to testnet, and verify at least one CLI-driven valid settlement and one rejected tampered settlement.
   - **Day 2 gate (Dec 19):** Connect Freighter, complete the four minimal role views (Issuer, Supplier, Buyer, Proof Viewer), and run all 8 scenes of the `§12` storyboard end-to-end on testnet.
   - **Day 3 gate (Dec 20):** Verify clean-clone setup from README, record the 2-minute demo, verify all disclosures ("Demo Issuer", testnet asset, explicit limitations), and submit before the organizer-confirmed deadline.

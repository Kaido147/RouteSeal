# RouteSeal — Pre-Implementation Decision Register

**Companion Document:** [technical-design-note.md](./technical-design-note.md) (PRD §18.3)  
**Approval Record:** **Approved by User on 2026-12-18** — All recommended options for DEC-01 through DEC-14 were explicitly approved as presented in Gemini 4 Carbon's architectural analysis.  
**Boundary Note:** Product requirements remain governed by [PRD.md](../PRD.md). Approved technical decisions below are locked for engineering foundation setup; external/environment assumptions (live Testnet protocol version, local toolchain versions, deployed SAC smoke test, wallet extension compatibility, organizer cutoff rules, and [UNVERIFIED] Fystack API) still require implementation-time verification.

---

## Summary Index

| ID | Topic | Category | Status | Approved Option |
|---|---|---|---|---|
| **`DEC-01`** | `mandate_id` derivation & return semantics | Security / ABI | **Approved** | Deterministic `SHA-256` of `(domain, contract_id, buyer, merchant_id, invoice_key, revision)` returned by `create_mandate` |
| **`DEC-02`** | `expected_recipient` on `settle_mandate` | Security / Demo (`SG-01`) | **Approved** | Include `expected_recipient: Option<Address>` (strict check when `Some`, always transfer to stored `mandate.recipient`) |
| **`DEC-03`** | `invoice_key` binary framing & `supplierInvoiceId` normalization | Security / Determinism | **Approved** | `u32_be` length-prefixed framing + Unicode NFC, trim, internal whitespace collapse, ASCII uppercase (`1..=128` bytes), no salt in P0 |
| **`DEC-04`** | Amount/expiry bounds & `<` vs `<=` expiry boundary | PRD vs Brief Divergence | **Approved** | Strict `now < expires_at` (`T-19` rejects `==`); `1 <= amount_atomic <= i64::MAX`; `expires_at <= now + 90 days` |
| **`DEC-05`** | Persistent storage `extend_ttl` thresholds & clamping | Durability / Fees | **Approved** | Standard `30d -> 120d`; Settled `InvoiceIndex` & `Receipt` `120d -> max_ttl - 100` (clamped dynamically via `max_ttl()`) |
| **`DEC-06`** | Stale & expired mandate replacement in `InvoiceIndex` | PRD vs Brief Divergence | **Approved** | Require explicit `cancel_mandate` for stale mandates (per PRD §9.4); keep `expire_mandate` in P0 ABI + allow buyer `cancel_mandate` past expiry |
| **`DEC-07`** | P0 vs P1 contract ABI surface freeze | Scope / Schedule | **Approved** | Freeze P0 ABI without `contract_paused`, `RouteProposal.expires_at`, or proposal cancel/reject; allow admin `propose_route` overwrite |
| **`DEC-08`** | Testnet asset (SAC vs USDC SAC vs SEP-41) & trustlines | Stellar Integration | **Approved** | Dedicated RouteSeal Demo Classic Asset + deployed **real SAC** (`RSDEMO`, `"demo token — not USDC"`), scripted trustlines + UI preflight check |
| **`DEC-09`** | Freighter → Varial wallet SDK rebrand handling | Raven Finding / Frontend | **Approved** | Wrap wallet access behind `src/lib/wallet/` using `@creit-tech/stellar-wallets-kit` v2 (or `@stellar/varial-sdk`), labeling UI `"Freighter / Varial"` |
| **`DEC-10`** | Stateless `/pay/:requestId` payment-request transport | Frontend / Privacy | **Approved** | Serverless base64url-encoded JSON in URL fragment (`/pay/req#p=...`) + optional `localStorage` convenience cache |
| **`DEC-11`** | `/verify/:id` transaction-hash discovery & RPC pruning | Verifier (`SG-05`) | **Approved** | 3-tier lookup: `rpc.getEvents` at `[settled_ledger, settled_ledger+1)` → Horizon `/ledgers/:seq/transactions` → cross-verified `?tx=` param |
| **`DEC-12`** | `/issuer` console UI vs CLI fallback & role switching | Scope / Demo UX | **Approved** | Minimal single-page `/issuer` React form + idempotent CLI seed/fallback scripts; strict active-wallet vs role-address mismatch banner |
| **`DEC-13`** | Fystack P2 integration (`FR-25` / `SG-08`) go/no-go | Scope / Schedule Risk | **Approved** | **No-Go for Days 1–2 critical path**; revisit only as a time-boxed ≤2h P2 check after full Testnet P0 E2E passes |
| **`DEC-14`** | Host-trap vs typed `#[contracterror]` error boundary | Raven Finding / ABI | **Approved** | Contract returns `RouteSealError` (`1..=16`) + `token.balance(&buyer)` pre-check; frontend maps host `Auth`, SAC transfer, and archival traps to PRD §10.2 codes |

---

## Detailed Decision Records

### `DEC-01` — `mandate_id` Derivation and Return Semantics
- **Question & Security/Scope Impact:** How does `create_mandate` generate `Mandate.mandate_id: BytesN<32>`, and how do callers/UI learn it reliably without colliding across buyers, merchants, or reissued revisions?
- **References:** [PRD.md](../PRD.md) (`§9.3`, `§9.4`, `§10`); [PRD-Readiness.md](../Analysis/PRD-Readiness.md) (`§3 #1`).
- **Alternatives & Tradeoffs:**
  - *Option A (Deterministic Hash — Recommended):* Compute `mandate_id = env.crypto().sha256(XDR("routeseal.mandate-id.v1", env.current_contract_address(), buyer, merchant_id, invoice_key, revision))` where `revision` (`1, 2, ...`) comes from `InvoiceIndex`, check `!persistent().has(&DataKey::Mandate(mandate_id))`, return `BytesN<32>` from `create_mandate`, and emit it in `MandateCreated`. Zero global counter contention in `Instance` storage; clients can precompute or verify the ID deterministically.
  - *Option B (Global Monotonic Counter in `Instance` Storage):* Increment a `u64` counter in `Instance` storage and hash it. Forces every `create_mandate` transaction on the contract to serialize on the shared `Instance` ledger entry (`skills.stellar-dev.smart-contracts` `file:development.md`).
  - *Option C (Caller-Supplied `mandate_id`):* Allows cross-buyer griefing/squatting on guessed IDs unless namespaced.
- **Approved Decision (2026-12-18):** **Option A.**

### `DEC-02` — `expected_recipient` Assertion Parameter on `settle_mandate`
- **Question & Security/Scope Impact:** Should `settle_mandate` accept an explicit `expected_recipient` parameter so a tampered off-chain payment request can be demonstrably rejected **on-chain** (`SG-01`, `UJ-05`, `T-14`) without ever allowing caller input to control the actual transfer destination?
- **References:** [PRD.md](../PRD.md) (`§5.5`, `§10`, `§10.1`, `§14.2 T-14`, `§17.3 #7`); [Product-Brief-Readiness.md](../Analysis/Product-Brief-Readiness.md) (`§2`, `§5 #5`).
- **Alternatives & Tradeoffs:**
  - *Option A (`expected_recipient: Option<Address>` — Recommended):* If `Some(addr)` is passed, assert `addr == mandate.recipient` (returning `Err(RouteSealError::RouteUnauthorized)` on mismatch); regardless, **always** pass `&mandate.recipient` to `TokenClient::transfer`. Normal UI settlements pass `Some(displayed_recipient)` for defense-in-depth, adversarial demo/tests pass `Some(attacker_address)` to prove on-chain rejection (`SG-01`/`T-14`), and direct CLI callers may pass `None`. Zero added attack surface.
  - *Option B (Required `expected_recipient: Address` + `expected_asset` + `expected_amount`):* Slightly larger call payload; `asset` and `amount` are already bound in the buyer's signed nested `token.transfer` auth tree.
  - *Option C (Omit `expected_recipient`; `settle_mandate(mandate_id)` only):* Makes `T-14` / `UJ-05` destination-mismatch rejection only demonstrable during route proposal or UI preflight rather than on `settle_mandate`.
- **Approved Decision (2026-12-18):** **Option A** (or Option B with required `expected_recipient: Address` if stricter caller binding is preferred).

### `DEC-03` — `invoice_key` Binary Framing, `supplierInvoiceId` Normalization & Optional Privacy Nonce
- **Question & Security/Scope Impact:** What exact string normalization rules apply to `supplierInvoiceId`, how is `invoice_key` framed to prevent concatenation collisions, and is an optional privacy nonce included in P0?
- **References:** [PRD.md](../PRD.md) (`§9.6`, `§17.3 #6`); [PRD-Readiness.md](../Analysis/PRD-Readiness.md) (`§3 #2`); [Product-Brief-Readiness.md](../Analysis/Product-Brief-Readiness.md) (`§2 #2`).
- **Alternatives & Tradeoffs:**
  - *Option A (Length-Prefixed Framing + Case-Folded Normalization, No Salt in P0 — Recommended):* Normalize `supplierInvoiceId` via Unicode NFC + trim + collapse internal whitespace to `' '` + ASCII uppercase + length `1..=128` bytes (no control chars). Frame `invoice_key` with `u32_be` byte lengths. Omit per-mandate random salt in P0 (per PRD §9.6 & §17.3 #6 deferring salts to post-MVP), because adding a random nonce to `invoice_key` would defeat duplicate-invoice locking (`FR-09`/`T-10`) and adding a hidden salt to `invoice_digest` would break URL-less `/verify/:id` unless transmitted separately.
  - *Option B (Case-Sensitive Trim-Only `supplierInvoiceId`):* Allows `"inv-1"` and `"INV-1"` to bypass duplicate detection accidentally.
  - *Option C (JCS JSON Sub-Object for `invoice_key` instead of `u32_be` Binary Framing):* Equally unambiguous and reuses the RFC 8785 JCS serializer (`SHA-256(JCS({schema, network, contractId, buyer, merchantId, supplierInvoiceId}))`), slightly simpler in TypeScript.
- **Approved Decision (2026-12-18):** **Option A** (with **Option C** as an equally safe simplification if reusing one JCS encoder for both hashes is preferred).

### `DEC-04` — Amount & Expiry Validation Bounds and Exact Expiry Boundary (`<` vs `<=`)
- **Question & Security/Scope Impact:** Resolve the divergence between PRD (`now < expires_at`, rejecting `now == expires_at` in `T-19`) and Product Brief Readiness (`now <= expires_at`), and define concrete upper bounds for `ERR_INVALID_AMOUNT` and `ERR_INVALID_EXPIRY`.
- **References:** [PRD.md](../PRD.md) (`§2.2`, `§5.7`, `§9.3`, `§10.1`, `§10.2`, `T-11`, `T-12`, `T-19`); [PRD-Readiness.md](../Analysis/PRD-Readiness.md) (`§3 #3`); [Product-Brief-Readiness.md](../Analysis/Product-Brief-Readiness.md) (`§5 #4`); `skills.stellar-dev.smart-contracts` (`file:development.md` SAC 64-bit trustline cap).
- **Alternatives & Tradeoffs:**
  - *Option A (PRD Strict `<` + `i64::MAX` Amount Cap + 90-Day Max Expiry — Recommended):*
    - Creation: require `expires_at > now` and `expires_at <= now + 7_776_000` (90 days, well inside Soroban's ~180-day persistent TTL ceiling).
    - Settlement: require `now < expires_at` (so `now >= expires_at` fails with `RouteSealError::MandateExpired`, satisfying `T-19` and matching `expire_mandate`'s `now >= expires_at` precondition with zero gap or overlap).
    - Amount: require `1 <= amount_atomic <= i64::MAX as i128` (`9,223,372,036,854,775,807`), preventing mandates that succeed at creation on `i128` but can never settle to a Classic SAC `G...` trustline (capped at 64-bit).
  - *Option B (`1 <= amount_atomic <= i128::MAX` and unbounded future `expires_at`):* Leaves `"out-of-bounds"` / `"unreasonably long expiry"` in PRD §10.2 unimplemented and permits un-settleable `> i64::MAX` SAC mandates.
- **Approved Decision (2026-12-18):** **Option A.**

### `DEC-05` — Persistent Storage `extend_ttl` Thresholds and `max_ttl()` Clamping
- **Question & Security/Scope Impact:** What exact ledger thresholds and extension targets should the contract use to protect settled invoice locks (`I-04`, `I-08`) without panicking if network `max_ttl` settings differ?
- **References:** [PRD.md](../PRD.md) (`§9.7`, `T-29`); [PRD-Readiness.md](../Analysis/PRD-Readiness.md) (`§3 #8`); Stellar Docs `/docs/learn/fundamentals/contract-development/storage/state-archival#maximum-ttl`.
- **Alternatives & Tradeoffs:**
  - *Option A (Two-Tier Clamped TTL Policy — Recommended):* Clamp all targets to `let ceiling = env.storage().max_ttl().saturating_sub(100);`. For `Instance` and active `Persistent` entries: `threshold = min(30 * 17_280, ceiling / 2)`, `extend_to = min(120 * 17_280, ceiling)`. For terminal settled `InvoiceIndex`, `SettlementReceipt`, and settled `Mandate`: `threshold = ceiling * 2 / 3`, `extend_to = ceiling` (~180 days).
  - *Option B (Hardcoded Unclamped Constants):* Risks runtime panic if a local/testnet network configures a smaller `max_ttl` than Mainnet's `3,110,400` ledgers.
- **Approved Decision (2026-12-18):** **Option A.**

### `DEC-06` — Stale & Expired Mandate Replacement in `InvoiceIndex` (PRD vs Brief Divergence + `expire_mandate` P0 Inclusion)
- **Question & Security/Scope Impact:**
  1. When a merchant updates its route (`route_version` increments), must the buyer explicitly call `cancel_mandate` before calling `create_mandate` for the same `invoice_key` (PRD §9.4), or should `create_mandate` auto-replace a stale mandate (Product-Brief-Readiness §3)?
  2. Since PRD §4.2/`T-26` marks `expire_mandate` UX as P1 while §5.7/§10 lists `expire_mandate` in the core contract ABI, how do we prevent an expired mandate from deadlocking `InvoiceIndex` in P0?
- **References:** [PRD.md](../PRD.md) (`§4.2`, `§5.6`, `§5.7`, `§9.4`, `§10`, `§11.2`, `T-17`, `T-26`); [Product-Brief-Readiness.md](../Analysis/Product-Brief-Readiness.md) (`§3`).
- **Alternatives & Tradeoffs:**
  - *Option A (Enforce PRD Explicit Cancel for Stale + Include `expire_mandate` in P0 Contract ABI + Allow Buyer `cancel_mandate` Past Expiry — Recommended):* Follow PRD authority (`§5.6`, `§8.3`, `§9.4`, `T-17`): `create_mandate` rejects with `MandateExists` whenever `InvoiceIndex.active_mandate.is_some()`, requiring explicit `cancel_mandate` (for stale or active mandates) or `expire_mandate` (once `now >= expires_at`). Include the ~15-line `expire_mandate` function in the P0 contract Wasm (matching §10) **and** permit the buyer to call `cancel_mandate` even if `now >= expires_at` (as long as `status == Active`), while keeping richer P1 housekeeping UI optional. Zero deadlock risk and 100% faithful to PRD business rules.
  - *Option B (Auto-Replace Stale/Expired Mandates Inside `create_mandate`):* Saves 1 transaction on route rotation, **but directly contradicts PRD §9.4** (*"Route changes do not silently release the invoice lock; buyer cancels/stale mandate first"*).
- **Approved Decision (2026-12-18):** **Option A.**

### `DEC-07` — P0 vs P1 Contract Surface Freeze
- **Question & Security/Scope Impact:** Should P1 fields/operations (`Config.contract_paused`, `RouteProposal.expires_at`, `cancel_route_proposal`, `reject_route_proposal`) be omitted from the P0 contract ABI to protect the 3-day schedule and reduce audit surface?
- **References:** [PRD.md](../PRD.md) (`§4.2`, `§9.1`, `§9.2`, `§10`, `§17.3 #3`, `FR-24`); [PRD-Readiness.md](../Analysis/PRD-Readiness.md) (`§3 #5`, `§5 #5`).
- **Alternatives & Tradeoffs:**
  - *Option A (Strict P0 Contract Surface Freeze — Recommended):* Omit `contract_paused` and `RouteProposal.expires_at`. Allow merchant admin to overwrite their own unapproved `RouteProposal` by calling `propose_route` with a strictly higher `proposal_nonce` (`new_nonce > existing.proposal_nonce`), which provides safe proposal replacement without extra ABI methods. (If P1 time permits, add `clear_route_proposal` callable by admin or issuer.)
  - *Option B (Build Full P1 Pause + Proposal Expiry/Rejection in Day-1 Contract):* Increases state machine branches and test count under tight Dec 18–20 deadline.
- **Approved Decision (2026-12-18):** **Option A.**

### `DEC-08` — Testnet Settlement Asset Selection (SAC vs SEP-41) and Trustline Policy
- **Question & Security/Scope Impact:** Which exact Testnet token contract should be configured as `Config.allowed_asset`, and how are classic recipient trustlines handled across route rotations (`v1` → `v2`)?
- **References:** [PRD.md](../PRD.md) (`§12.2`, `§14.4`, `§17.3 #1`); [Product-Brief-Readiness.md](../Analysis/Product-Brief-Readiness.md) (`§4`); `skills.stellar-dev.assets` & `skills.stellar-dev.agentic-payments`.
- **Alternatives & Tradeoffs:**
  - *Option A (Dedicated RouteSeal Demo Classic Asset + Deployed Protocol SAC, e.g., `RSDEMO:<ISSUER_G>` — Recommended):* Deploy the real protocol Stellar Asset Contract via `stellar contract asset deploy` for a dedicated project-controlled Testnet asset labeled `"RSDEMO (Demo Token — Not USDC)"`. Uses the **genuine protocol SAC** (`§14.4`), has zero Circle CAPTCHA faucet bottleneck, allows `scripts/seed-demo.*` to fund buyer + open trustlines on supplier `v1`/`v2` accounts automatically, and enables a deterministic live Testnet demo of `T-22` (missing trustline on an unconfigured account causes atomic rollback). Pair with UI preflight trustline detection + 1-click `changeTrust` helper for supplier accounts.
  - *Option B (Circle Testnet USDC SAC `CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA`):* Recognizable ticker, **but** depends on Circle's CAPTCHA-gated web faucet (cannot be scripted in `seed-demo.*` and hits strict rate limits during repeated demo rehearsals).
  - *Option C (Custom Soroban SEP-41 Wasm Demo Token):* No classic trustlines needed on `G...` accounts, eliminating route-rotation trustline setup friction, **but** does not exercise real Classic SAC trustline behavior on Testnet (`§12.2`, `§14.4`).
- **Approved Decision (2026-12-18):** **Option A.**

### `DEC-09` — Wallet Adapter Strategy: Freighter Rebrand to Varial (`@stellar/varial-sdk` / Wallets Kit v2)
- **Question & Security/Scope Impact:** Official Stellar docs and `skills.stellar-dev.dapp` show Freighter rebranded to **Varial** (`@stellar/varial-sdk`) and `@creit-tech/stellar-wallets-kit` v2 (distributed on JSR), while PRD §12.1 names Freighter. Which package and UI terminology should the web app use?
- **References:** [PRD.md](../PRD.md) (`§12.1`, Appendix B #2); Stellar Docs `/docs/build/guides/freighter/integrate-freighter-react`; `skills.stellar-dev.dapp`.
- **Alternatives & Tradeoffs:**
  - *Option A (`@creit-tech/stellar-wallets-kit` v2 or Thin Adapter Supporting Both Varial & Legacy Freighter Extension Globals — Recommended):* Isolate wallet calls inside `src/lib/wallet/` using `@creit-tech/stellar-wallets-kit` v2 (`defaultModules()`, `Networks.TESTNET`) or `@stellar/varial-sdk` verified against the judge/developer browser extension, and label UI buttons `"Connect Stellar Wallet (Freighter / Varial)"`. Satisfies `FR-20` regardless of whether a judge's browser runs a pre-rebrand Freighter or current Varial build.
  - *Option B (Pin Legacy `@stellar/freighter-api` Only):* Risks incompatibility with newer Varial extension builds.
- **Approved Decision (2026-12-18):** **Option A.**

### `DEC-10` — Stateless `/pay/:requestId` Off-Chain Payment Request Transport
- **Question & Security/Scope Impact:** How does a supplier share an off-chain payment request (`supplierInvoiceId`, note, amount, asset, buyer, expiry) to `/pay/:requestId` without introducing an authoritative backend?
- **References:** [PRD.md](../PRD.md) (`§5.2`, `§6.1`, `§13.2`); [PRD-Readiness.md](../Analysis/PRD-Readiness.md) (`§3 #4`, `§5 #4`).
- **Alternatives & Tradeoffs:**
  - *Option A (Base64url Payload in URL Fragment/Query + Optional `localStorage` Cache + Paste-JSON Fallback — Recommended):* Encode the off-chain request JSON as base64url in `/pay/<shortDigestPrefix>#p=<base64url>` (keeping off-chain notes out of HTTP server logs) with a "Download / Paste Request JSON" button and optional same-browser `localStorage` lookup. On load, `/pay/...` queries `get_merchant(merchant_id)` directly from Testnet RPC; if the request payload includes a claimed recipient address that differs from `merchant.active_recipient`, the UI flags the tampering warning (`UJ-02`, `UJ-05`) and blocks ordinary approval. Strictly validate schema/lengths and reject malformed base64/JSON safely.
  - *Option B (Hosted Backend API Database for `:requestId`):* Adds deployment infrastructure, availability risk (`NFR-06`), and temptation to trust off-chain state.
- **Approved Decision (2026-12-18):** **Option A.**

### `DEC-11` — `/verify/:id` Transaction-Hash Discovery & Post-Retention Fallback
- **Question & Security/Scope Impact:** Given that `SettlementReceipt` cannot know its own `txHash` (`§9.5`) and public SDF Testnet RPC prunes `getEvents` after ~7 days (`120,960` ledgers), how should `/verify/:id` resolve and validate the settlement transaction link?
- **References:** [PRD.md](../PRD.md) (`§5.8`, `§9.5`, `§10.3`, `§12.4`); [PRD-Readiness.md](../Analysis/PRD-Readiness.md) (`§3 #7`, `§5 #6`); Stellar Docs `getEvents`.
- **Alternatives & Tradeoffs:**
  - *Option A (3-Tier Trustless Resolution — Recommended):*
    1. Always render primary proof from live RPC contract reads (`get_mandate`, `get_receipt`, `get_merchant`, `get_config`).
    2. If `receipt.settled_ledger >= getHealth().oldestLedger`, fetch `txHash` via single-ledger `rpc.getEvents` (`startLedger = settled_ledger`, `endLedger = settled_ledger + 1`, topic `[Symbol("mandate_settled"), BytesN32(mandate_id), "**"]`).
    3. If pruned from RPC, query Testnet Horizon `GET /ledgers/{receipt.settled_ledger}/transactions` (or accept optional `?tx=<hash>` URL param) and cross-check `tx.successful == true` and `tx.ledger == receipt.settled_ledger` before rendering the Stellar Expert / Stellar Lab link (`I-10`).
  - *Option B (Require `?tx=` Query Parameter Always):* Fails `UJ-08` ("opens `/verify/<mandate_id>` or enters an ID") when a verifier only has `mandate_id`.
- **Approved Decision (2026-12-18):** **Option A.**

### `DEC-12` — `/issuer` Console Implementation (Web UI vs CLI-First) & Multi-Role Demo Wallet Switching
- **Question & Security/Scope Impact:** Should `/issuer` be implemented as an interactive React screen or CLI-only for P0, and how will the demo prevent accidental signing with the wrong role account during live switching?
- **References:** [PRD.md](../PRD.md) (`§6.1`, `FR-21`, `§17.3 #4`); [Product-Brief-Readiness.md](../Analysis/Product-Brief-Readiness.md) (`§1`, `§4`).
- **Alternatives & Tradeoffs:**
  - *Option A (Minimal `/issuer` React Form + Idempotent CLI Scripts + Strict Role-Account Guard — Recommended):* Provide `scripts/seed-demo.*` CLI commands for fast repeatable setup **and** a minimal single-card `/issuer` page (`propose_merchant`, `approve_route`, `revoke_merchant`) so judges inspecting the web app can exercise all 4 roles (`FR-21`). Display a persistent top bar showing `Connected Wallet` vs `Required Role Signer` (`Config.issuer`, `Merchant.admin`, or `Mandate.buyer`) and disable the sign button when the active browser wallet account does not match the required role signer.
  - *Option B (CLI-Only `/issuer` with Read-Only Placeholder Page):* Faster by ~1–2 hours, acceptable fallback under `§4.4`/`§6.1` if Day-2 schedule slips.
- **Approved Decision (2026-12-18):** **Option A** (with Option B as pre-approved schedule fallback).

### `DEC-13` — Optional Fystack Integration (P2 / `FR-25` / `SG-08`) Go/No-Go
- **Question & Security/Scope Impact:** Should any engineering time be allocated to Fystack sandbox integration during the Dec 18–20 build window?
- **References:** [PRD.md](../PRD.md) (`SG-08`, `§4.3`, `§12.3`, `§17.3 #8`); [Product-Brief-Readiness.md](../Analysis/Product-Brief-Readiness.md) (`§4`); Raven `stellarDocs` check (`[UNVERIFIED]`).
- **Alternatives & Tradeoffs:**
  - *Option A (Strict No-Go Until P0 Testnet E2E + Proof Viewer Pass — Recommended):* Allocate **zero** hours on Dec 18–19 until all P0 gates (`SG-01`–`SG-07`) are deployed and verified on Testnet. Only if verified Fystack sandbox credentials, documented Stellar Testnet endpoints, and sponsor-track eligibility are confirmed with >6 hours of submission buffer remaining, run a time-boxed (≤2 hour) non-invasive integration without altering the Soroban auth model.
  - *Option B (Parallel Day-1/Day-2 Fystack Spike):* High risk of jeopardizing core P0 deliverables for an `[UNVERIFIED]` external API.
- **Approved Decision (2026-12-18):** **Option A.**

### `DEC-14` — Host-Trap vs Typed `#[contracterror]` Boundary (`ERR_NOT_AUTHORIZED`, `ERR_TOKEN_TRANSFER`, `ERR_STORAGE_UNAVAILABLE`)
- **Question & Security/Scope Impact:** Because Soroban's host aborts at the VM/RPC boundary on failed `require_auth()`, SAC balance/trustline errors, and archived storage footprints—rather than returning a contract's `#[repr(u32)]` `Result::Err`—how should contract tests and the frontend error mapper satisfy PRD §10.2 and `FR-23`?
- **References:** [PRD.md](../PRD.md) (`§10.2`, `FR-23`); `skills.stellar-dev.smart-contracts` (`file:development.md` Error handling & Tokens, `file:testing.md`).
- **Alternatives & Tradeoffs:**
  - *Option A (Dual-Layer Error Mapping Contract + Client — Recommended):*
    - Contract defines `RouteSealError` (`1..=16`) for all domain/state/parameter validations and uses `token.try_transfer(...)` to catch recoverable SEP-41 contract errors into `RouteSealError::TokenTransferFailed` (`16`).
    - Unit tests assert typed `Err(Ok(RouteSealError::...))` for domain failures and `Err(Err(InvokeError::Abort))` (with untouched balances/state) for `require_auth()` and SAC host-level trustline/balance traps.
    - Frontend `src/lib/errors/` parses `Error(Contract, #code)` XDR into the exact PRD §10.2 buyer-facing messages **and** maps host `Error(Auth, ...)` traps → `ERR_NOT_AUTHORIZED`, host SAC transfer simulation traps during `settle_mandate` → `ERR_TOKEN_TRANSFER`, and RPC archival/network errors → `ERR_STORAGE_UNAVAILABLE`.
  - *Option B (Add `token.balance(&buyer) < amount` Pre-check Inside `settle_mandate`):* Returns typed `RouteSealError::TokenTransferFailed` (`16`) cleanly on insufficient buyer balance, while missing/frozen SAC trustlines still host-trap and roll back atomically.
- **Approved Decision (2026-12-18):** **Option A + `token.balance(&buyer)` pre-check.**

---

## Track A — Hackathon Release Addendum (`HACK-01` .. `HACK-06`, Approved `2026-12-20`)

> **Governance Note:** Historical baseline decisions `DEC-01` through `DEC-14` above are preserved verbatim. The decisions below record the approved **Track A (Hackathon Release)** evolution — adding a minimal, non-authoritative `$0/mo` business workspace layer atop the **unchanged `RouteSealContract v1`** on Stellar Testnet (`RSDEMO`) while explicitly deferring enterprise production features (**Track B**). Every security invariant (`I-01`–`I-10`), zero-escrow guarantee, and walletless `/verify/:id` guarantee remains strictly intact.

### `HACK-01` — Minimal `$0/mo` 2-Service Stack & Deployed Integration Check Gate
- **Decision:** Use **Cloudflare Workers (with Static Assets) Free + Neon Free (Postgres + Neon Auth Managed Better Auth)** as the single Track A development and public hackathon stack (`2` services total; zero R2, zero KV, zero background Cron).
- **Mandatory Measurement & Validation Gate (User Amendment #4):** All estimated Cloudflare Workers CPU times (`10 ms` Free cap), Neon Free compute/storage usage (`100 CU-hours/mo`, `1 GB`), migration effort, and resource consumption MUST be treated as **unverified assumptions until measured**. A small **Deployed Integration Check** on the live Cloudflare Worker + Neon Free instance is mandatory at the end of **`H1`** before building the full **`H2`** business workspace.
- **Approved Decision (2026-12-20):** **Approved** (subject to `H1` deployed integration check).

### `HACK-02` — Authentication (Neon Auth) & Strict Separation from Wallet Authorization
- **Decision:** Use **Neon Auth (Managed Better Auth)** for simple single-owner account registration/login (Email + Password and optional OAuth), verified in the Cloudflare Worker via stateless **EdDSA (Ed25519) JWKS (`jose`)** validation.
- **Mandatory Auth Validation & Boundary (User Amendment #3):**
  1. Validate actual Neon Auth client integration, JWT issuance, JWKS verification, `iss` (issuer), `exp` (expiration), and session refresh/expiry behavior on the **deployed Cloudflare Worker** — never relying solely on local `wrangler dev` simulation.
  2. **Website login is strictly separate from Stellar wallet authorization.** A valid Neon Auth session grants access *only* to off-chain workspace convenience data; it NEVER holds Stellar secret keys, NEVER signs Soroban transactions, and NEVER substitutes for `require_auth()` in `RouteSealContract`.
- **Approved Decision (2026-12-20):** **Approved** (pending `H1` deployed integration verification).

### `HACK-03` — Four-Layer Business & Blockchain Identity Model
- **Decision (User Amendment #5):** RouteSeal MUST explicitly separate and label four distinct identity layers across all database schemas, API responses, and UI screens:
  1. **Website Business Profile:** Off-chain account workspace (`business_profiles`: business name, display metadata). Creating a website account **never** creates or implies an attested on-chain merchant.
  2. **Linked Wallet:** A user-declared Stellar Testnet `G...` public address saved for UI convenience (`business_profiles.linked_wallet_address`). Linking a wallet does not prove on-chain merchant attestation or grant spending power.
  3. **Attested On-Chain Merchant:** An active `Merchant` record in `RouteSealContract` created only after `Config.issuer` calls `propose_merchant` and `pending.admin` calls `accept_merchant` (`I-06`, `I-07`).
  4. **Demo Issuer:** The immutable `Config.issuer` Stellar address on Testnet that attests merchants and approves route rotations (always disclosed as `"Demo issuer attested"`).
- **Approved Decision (2026-12-20):** **Approved.**

### `HACK-04` — Public Payment Requests (`/pay/:requestId`) & Anti-Spoofing Guest Sync *(Amends `DEC-10`)*
- **Amendment to `DEC-10`:** Extend `/pay/:requestId` with non-authoritative Neon Postgres persistence (`invoices`) while retaining `#p=<base64url>` fragment fallback and mandatory live browser RPC `get_merchant(merchant_id)` tamper verification.
- **Mandatory Scoping & Security Rules (User Amendment #2):**
  1. **Exact Publicly Accessible Fields (Read-Only on `/pay/:requestId` for `status IN ('sent', 'approved', 'settled', 'expired', 'cancelled')`):** `request_id`, `merchant_id_hex`, `supplier_business_name` (clearly labeled off-chain display name), `supplier_invoice_id`, `invoice_key_hex`, `invoice_digest_hex`, `buyer_address`, `expected_recipient`, `asset_contract`, `amount_atomic`, `memo`, `expires_at`, `status`, `mandate_id_hex`.
  2. **Strictly Private Fields (Owner-Only via `owner_user_id` + `FORCE RLS`):** Draft invoices (`status = 'draft'`), `owner_user_id`, internal contact directory (`contacts`), customer emails, internal notes, and all create/edit/delete/cancel-draft mutations.
  3. **Unguessable Reference Only:** `request_id` (≥128-bit random opaque token) grants read-only access to the public fields above — NEVER authorization to edit or delete any record.
  4. **Anti-Spoofing Guest Sync:** Guest `POST /api/sync/tx` MUST NOT trust caller-supplied statuses or associate arbitrary blockchain transactions with an invoice or business. The Worker must independently verify `txHash` against Stellar Testnet RPC (`getTransaction` + 1-ledger `getEvents` + `get_mandate` + `get_receipt`), confirm the transaction targeted `RouteSealContract`, and match on-chain `(merchant_id, invoice_key)` / `mandate_id` strictly to the target invoice before updating `payments_cache` or `invoices.status`.
- **Approved Decision (2026-12-20):** **Approved.**

### `HACK-05` — Bounded No-Cron Payment History Model & Status Taxonomy
- **Decision (User Amendment #1):** Use a minimal no-cron payment history model — instant **`POST /api/sync/tx`** after browser submission plus an on-demand **`POST /api/sync/refresh`** button (`1` bounded `rpc.getEvents` call, `limit <= 100`, clamped to `getHealth().oldestLedger`).
- **Explicit Non-Claims & Documented Limitations:**
  - This model **does NOT claim comprehensive or continuous blockchain indexing**.
  - **Discovery limitations:** Out-of-band CLI or third-party-wallet transactions do not appear until the user clicks Refresh; Refresh scans at most `100` events per request within public SDF Testnet RPC's rolling `120,960`-ledger (~7-day) retention window (with explicit pagination/continuation cursor if `events.length === 100`).
  - **Missed transactions & RPC pruning:** If `last_synced_ledger + 1 < getHealth().oldestLedger`, the API MUST return `gapDetected: true` and the UI MUST disclose that historical events older than ~7 days may be missing from the cache (while `/verify/:id` remains independently verifiable by `mandate_id`).
  - **Mandatory 4-State Transaction Taxonomy:** Every tracked submission/payment MUST explicitly distinguish:
    1. **`Submitted`** — Signed tx accepted by RPC (`PENDING`/`DUPLICATE`), awaiting ledger inclusion.
    2. **`Pending Confirmation`** — Included or awaiting final `getTransaction` / `get_mandate` verification (or active unpaid mandate awaiting buyer settlement).
    3. **`Verified Settlement`** — Confirmed on-chain `MandateSettled` event + matching `get_receipt` + `Mandate.status == Settled` at `tx.ledger`.
    4. **`Unknown`** — RPC timeout, `NOT_FOUND` prior to `maxTime` expiry, or pruned ledger where finality cannot be confirmed without re-querying.
- **Approved Decision (2026-12-20):** **Approved.**

### `HACK-06` — Track A (`H0`–`H4`) vs. Track B Deferred Production Boundary (`PROD-01`–`PROD-14` Mapping)
- **Decision:** Freeze `RouteSealContract v1` unchanged throughout Track A (`H0`–`H4`) and explicitly defer enterprise/Mainnet capabilities (**Track B**) to long-term evolution:

| Ref ID | Topic | Track A Disposition | Track A Scope (Implement Now) | Track B Scope (Deferred — Do NOT Build Now) |
|---|---|---|---|---|
| `PROD-01` | Auth & RBAC | **Simplified** (`HACK-02`) | Neon Auth (Email+Password / OAuth), single Business Owner role | 5-role org RBAC, TOTP MFA, SAML/SCIM |
| `PROD-02` | Backend & DB | **Simplified** (`HACK-01`) | CF Workers/Assets Free + Neon Free (`$0/mo`, 2 services) | R2, KV, Cron, Paid Edge, Node 22 VPC |
| `PROD-03` | Tenant Isolation | **Simplified** | `NOBYPASSRLS` + `FORCE RLS` (`withUserHttpTx`) + `tx_submissions` | Hash-chained WORM audit & S3 Object Lock |
| `PROD-04` | Payment History | **Simplified** (`HACK-05`) | `POST /api/sync/tx` + bounded `POST /api/sync/refresh` | 5-min Cron, 24/7 indexer, Archive RPC / Galexie |
| `PROD-05` | TTL & Archival | **Simplified** | Client `RestoreFootprintOp` + archival prompt (`H0`) | Daily TTL audit cron & KMS keeper |
| `PROD-06` | Public Verifier | **Implemented Now** | 100% walletless, DB-independent `/verify/:id` preserved | Commercial Archive RPC Tier-2 adapter |
| `PROD-07` | Auth-Tree & `C...` | **Simplified** | Phase 1 client `SorobanAuthorizationEntry` summary (`H0`) | `C...` Passkey Smart Wallets + Relayer |
| `PROD-08` | Contract `v2` | **Deferred** | `RouteSealContract v1` 100% frozen (61 Rust tests intact) | Immutable `v2` (multi-asset, admin rotation, salts) |
| `PROD-09` | UX & Terminology | **Implemented Now** | Plain-language labels, complete UX states, disclosures | Enterprise 4-zone multi-team admin console |
| `PROD-10` | Client Hygiene | **Implemented Now** | Wire `changeTrust`, dedup decoders, clean wallet-kit, `wrangler.jsonc` | Full monorepo package extraction |
| `PROD-11` | Invoices & `/pay` | **Simplified** (`HACK-04`) | Structured Neon invoices + guest `/pay/:requestId` + `#p=` fallback | R2 PDF file uploads & email reminders |
| `PROD-12` | Team Multisig | **Deferred** | Single-signer `G...` Freighter/Varial wallets | Classic `M-of-N` partial-XDR co-signing queue |
| `PROD-13` | Exports & Receipts | **Implemented Now** | Client-side `@media print` receipt + formula-sanitized CSV | Live Xero/QuickBooks OAuth ERP sync |
| `PROD-14` | Mainnet Gate | **Guardrail Active** | `assertTestnetConfig` hard-lock, `RSDEMO`, synthetic demo entities | Mainnet legal/KYB/GDPR DPIA & sanctions screening |

- **Approved Decision (2026-12-20):** **Approved.**

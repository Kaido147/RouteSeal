# RouteSeal — Technical Design Note (PRD §18.3)

**Authority & Scope:** Prepared per [PRD.md](../PRD.md) (`§18.3`) and cross-checked against [PRD-Readiness.md](../Analysis/PRD-Readiness.md), [Product-Brief-Readiness.md](../Analysis/Product-Brief-Readiness.md), and live Stellar Raven MCP documentation/playbooks (`observedAt: 2026-12-18T08:09:53.953Z`).  
**Approval Status:** **Approved Baseline (2026-12-18)** — User approved all recommended options DEC-01 through DEC-14 in [decision-register.md](./decision-register.md). Technical assumptions marked [UNVERIFIED] or requiring live environment/protocol checks remain subject to implementation-time verification.
**Companion Document:** [decision-register.md](./decision-register.md) (DEC-01–DEC-14, all Approved).  
**Target Network:** Stellar Testnet only (`"Test SDF Network ; September 2015"`).

> **Classification Legend (applied throughout Sections 1–7):**
> - **[Confirmed PRD requirement]** — Binding product/security requirement from [PRD.md](../PRD.md).
> - **[Verified Stellar technical constraint]** — Platform/SDK/RPC behavior verified via `stellar-raven` (`stellarDocs` + `skills.stellar-dev.*`).
> - **[Proposed implementation decision]** — Concrete engineering refinement compatible with PRD boundaries.
> - **[Approved decision → `DEC-XX`]** — Security-sensitive choice, platform-vs-PRD tension, or PRD/Brief divergence tracked in [decision-register.md](./decision-register.md).

---

## 1. System Architecture & Trust Boundaries

### 1.1 Component Topology

```mermaid
flowchart TD
    UI["Supplier / Buyer / Demo Issuer Browser (Static React SPA)"]
    VER["Independent Verifier (/verify/:id, No Wallet / No App DB)"]
    RPC["Stellar Testnet RPC (soroban-testnet.stellar.org) + Horizon Fallback"]
    RS["RouteSeal Soroban Contract (Single Wasm: Instance Config + Persistent State)"]
    SAC["Allowlisted Testnet Asset Contract (SAC / SEP-41 Token)"]

    UI -->|"Sign XDR via Varial / Freighter (Testnet)"| RPC
    VER -->|"Read-only JSON-RPC + Horizon Lookup"| RPC
    RPC -->|"Single Atomic InvokeHostFunctionOp"| RS
    RS -->|"Nested Sub-Invocation: TokenClient::transfer(buyer, recipient, amount)"| SAC
```

### 1.2 Architectural Classifications & Trust Boundaries

- **Single-contract non-custodial architecture [Confirmed PRD requirement]:** Consolidate merchant authority, route versioning, mandate lifecycle, invoice deduplication, and settlement receipts into one Soroban contract ([PRD.md](../PRD.md)). The contract holds **zero custodial funds** (`§1.2`, `§8.4`); mandate creation moves and reserves zero tokens (`FR-10`).
- **One-operation-per-transaction boundary [Verified Stellar technical constraint]:** A Soroban contract transaction can contain **only one** operation (`invokeHostFunction`, `extendFootprintTtl`, or `restoreFootprint`); batching a classic operation (such as `changeTrust` or `payment`) with a contract invocation is rejected by RPC simulation and `stellar-core` (`txMALFORMED`). All settlement validation, state transitions, and token movement must occur inside `settle_mandate` via cross-contract sub-invocation.
- **No `delegatecall` and host-blocked reentrancy [Verified Stellar technical constraint]:** The Soroban Wasm host prohibits reentrant contract calls (direct or indirect) and has no `delegatecall`. However, cross-contract calls remain failure, budget, and auth boundaries.
- **Serverless React SPA + walletless `/verify/:id` [Confirmed PRD requirement / Proposed implementation decision]:** Per [PRD.md](../PRD.md) (`§13.2`), a backend is optional and must never be authoritative for route eligibility, mandate status, or settlement proof (`SG-05`, `FR-19`, `I-10`). Recommend a strictly static React + TypeScript SPA using `@stellar/stellar-sdk` (v16+, Node 22+) directly against Testnet RPC (`https://soroban-testnet.stellar.org`), eliminating server trust altogether.
- **Stateless off-chain payment request transport [Approved decision → `DEC-10`]:** How `/pay/:requestId` carries off-chain supplier payment request metadata (`supplierInvoiceId`, note, expected terms) without a backend database requires sign-off (recommended: URL-safe base64url JSON payload in URL fragment + optional `localStorage` convenience cache, verified against on-chain `get_merchant`).
- **Browser wallet naming & SDK adapter [Verified Stellar technical constraint / Unresolved decision requiring user approval → `DEC-09`]:** [PRD.md](../PRD.md) (`§12.1`) specifies Freighter, whereas live December 2026 Stellar documentation (`/docs/build/guides/freighter/integrate-freighter-react` and `skills.stellar-dev.dapp`) reflects Freighter's rebrand to **Varial** (`@stellar/varial-sdk`) and multi-wallet `@creit-tech/stellar-wallets-kit` (v2 on JSR). Wallet adapter choice and UI labeling require confirmation.
- **Explicit trust & disclosure boundaries [Confirmed PRD requirement]:** Mock issuer can falsely attest identities (`§8.1`); invoices/KYB remain off-chain (`NFR-07`); every financial screen must display Testnet + `"Demo issuer attested"` + `"No funds reserved"` banners (`§6.4`, `SG-06`).

---

## 2. Contract Data Model & Storage Lifecycle

### 2.1 Storage Tier Assignment & Single `DataKey` Schema

- **Storage tier rules [Verified Stellar technical constraint]:**
  - `env.storage().instance()` shares one ledger entry with the contract instance, capped at **64 KB serialized**. One `instance().extend_ttl(...)` keeps all globals alive, so it is appropriate **only** for bounded global config—never for unbounded per-merchant or per-mandate entries.
  - `env.storage().persistent()` maintains per-key TTLs and **archives (never permanently deletes)** entries on TTL expiration; archived entries remain restorable via `RestoreFootprintOp` (automatically populated by RPC simulation since Protocol 23+).
  - `env.storage().temporary()` **permanently deletes** expired entries and is **strictly forbidden** for any RouteSeal state (`InvoiceIndex`, `Mandate`, `Merchant`, `SettlementReceipt`), because expiration would erase duplicate-payment locks (`I-04`, `I-08`).
- **Single key-enum rule [Verified Stellar technical constraint / Proposed implementation decision]:** Soroban serializes enum storage keys as `(VariantSymbol, fields...)` **without** the Rust enum type name. Defining two enums with overlapping variant names causes storage collisions. RouteSeal must define **exactly one** `#[contracttype] pub enum DataKey` with fine-grained per-record keys (avoiding monolithic `Map` entries that serialize concurrent transactions and inflate read/write fees):

```rust
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub enum DataKey {
    // Instance storage (bounded < 200 bytes)
    Config,

    // Persistent storage (fine-grained per-entity ledger entries)
    PendingMerchant(BytesN<32>),                 // merchant_id -> PendingMerchantRegistration
    Merchant(BytesN<32>),                        // merchant_id -> Merchant
    RouteProposal(BytesN<32>),                   // merchant_id -> RouteProposal (1 active slot in P0)
    Mandate(BytesN<32>),                         // mandate_id  -> Mandate
    InvoiceIndex(Address, BytesN<32>, BytesN<32>), // (buyer, merchant_id, invoice_key) -> InvoiceIndex
    Receipt(BytesN<32>),                         // mandate_id  -> SettlementReceipt
}
```

### 2.2 On-Chain Structs (`#[contracttype]`)

All struct names must be globally unique within the contract because Soroban flattens ABI types into the Wasm spec **[Verified Stellar technical constraint]**.

```rust
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Config {
    pub issuer: Address,        // Immutable mock trusted issuer (FR-01)
    pub allowed_asset: Address, // Immutable SAC / SEP-41 contract ID (FR-01)
    pub schema_version: u32,    // 1
    // Note: optional P1 `contract_paused: bool` deferred per DEC-07
}

#[contracttype]
#[derive(Copy, Clone, Debug, Eq, PartialEq)]
#[repr(u32)]
pub enum MerchantStatus {
    Active = 1,
    Revoked = 2,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct PendingMerchantRegistration {
    pub merchant_id: BytesN<32>,
    pub admin: Address,
    pub initial_recipient: Address,
    pub identity_digest: BytesN<32>,
    pub proposed_by: Address,
    pub created_ledger: u32,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Merchant {
    pub merchant_id: BytesN<32>,
    pub issuer: Address,
    pub admin: Address,
    pub identity_digest: BytesN<32>,
    pub active_recipient: Address,
    pub route_version: u32,     // Starts at 1 on accept_merchant; strictly +1 on approve_route
    pub status: MerchantStatus,
    pub created_ledger: u32,
    pub updated_ledger: u32,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct RouteProposal {
    pub merchant_id: BytesN<32>,
    pub proposed_recipient: Address,
    pub proposal_nonce: u64,    // Prevents approving a swapped/raced proposal
    pub proposed_by: Address,
    pub created_ledger: u32,
    // Note: optional P1 `expires_at: u64` deferred per DEC-07
}

#[contracttype]
#[derive(Copy, Clone, Debug, Eq, PartialEq)]
#[repr(u32)]
pub enum MandateStatus {
    Active = 1,
    Settled = 2,
    Cancelled = 3,
    Expired = 4,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Mandate {
    pub mandate_id: BytesN<32>,
    pub buyer: Address,
    pub merchant_id: BytesN<32>,
    pub invoice_key: BytesN<32>,
    pub invoice_digest: BytesN<32>,
    pub asset: Address,
    pub amount_atomic: i128,
    pub recipient: Address,     // Snapshot of merchant.active_recipient at creation (I-01)
    pub route_version: u32,     // Snapshot of merchant.route_version at creation (I-02, I-09)
    pub expires_at: u64,        // Unix timestamp seconds
    pub created_ledger: u32,
    pub created_at: u64,
    pub status: MandateStatus,  // `Stale` & `Blocked` are derived on read/settle, never mutated in bulk
    pub settled_ledger: Option<u32>,
    pub settled_at: Option<u64>,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct InvoiceIndex {
    pub buyer: Address,
    pub merchant_id: BytesN<32>,
    pub invoice_key: BytesN<32>,
    pub active_mandate: Option<BytesN<32>>,
    pub settled_mandate: Option<BytesN<32>>, // Terminal lock once Some(...) (I-04, I-08)
    pub revision: u32,                       // Increments 1, 2, ... on each mandate creation
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct SettlementReceipt {
    pub mandate_id: BytesN<32>,
    pub merchant_id: BytesN<32>,
    pub invoice_digest: BytesN<32>,
    pub buyer: Address,
    pub recipient: Address,
    pub route_version: u32,
    pub asset: Address,
    pub amount_atomic: i128,
    pub settled_ledger: u32,
    pub settled_at: u64,
    pub issuer: Address,
    pub identity_digest_snapshot: BytesN<32>,
}
```

- **Derived `Stale` and `Blocked` states [Confirmed PRD requirement]:** Stored `Mandate.status` only transitions from `Active` to `Settled`, `Cancelled`, or `Expired` ([PRD.md](../PRD.md)). `Stale` (`mandate.status == Active && merchant.route_version != mandate.route_version`) and `Blocked` (`mandate.status == Active && merchant.status == Revoked`) are evaluated dynamically in $O(1)$ at read and settlement time without iterating over mandates.

### 2.3 TTL Extension Policy & State Archival Caveats

- **TTL mechanics [Verified Stellar technical constraint]:** TTL is measured in ledgers (~5s/ledger; `DAY_IN_LEDGERS = 17_280`). Network maximum TTL is ~180 days (`3,110,400` ledgers on Mainnet in Dec 2026) and is queryable dynamically via `env.storage().max_ttl()`. `extend_ttl(threshold, extend_to)` is a floor-only no-op when `current_ttl > threshold`, and passing `extend_to > env.storage().max_ttl()` panics. Furthermore, anyone can extend any entry's TTL externally via `ExtendFootprintTTLOp`, so **TTL must never be used as an expiration/security mechanism**—`Mandate.expires_at` (`u64`) is always checked against `env.ledger().timestamp()`.
- **TTL thresholds [Proposed implementation decision / Unresolved decision requiring user approval → `DEC-05`]:**
  - Define helpers `bump_instance(&env)` and `bump_persistent(&env, &key, critical: bool)` that clamp `extend_to` against `env.storage().max_ttl().saturating_sub(100)`:
    - **Standard active entries** (`Config`, `Merchant`, `PendingMerchant`, `RouteProposal`, active `Mandate`): `threshold = min(30 * 17_280, ceiling / 2)`, `extend_to = min(120 * 17_280, ceiling)` (~120 days).
    - **Critical terminal locks & audit evidence** (`InvoiceIndex` upon settlement, `SettlementReceipt`, settled `Mandate`): `threshold = ceiling * 2 / 3`, `extend_to = ceiling` (~180 days max network ceiling) to maximize longevity of duplicate-payment locks (`§9.7`).
- **Archival & Testnet reset caveats [Verified Stellar technical constraint / Confirmed PRD requirement]:**
  1. If a persistent `InvoiceIndex` eventually archives after ~180 days of inactivity, a subsequent `create_mandate` touching `DataKey::InvoiceIndex(buyer, merchant_id, invoice_key)` includes that key in its read-write footprint; RPC simulation (`prepareTransaction`) automatically detects the archived entry and requires restoration before execution—**preventing silent reset of a settled invoice lock** (`T-29`).
  2. For read-only `/verify/:id`, if `rpc.getLedgerEntries` returns empty for a `Mandate` after long inactivity (or after Stellar Testnet's **quarterly network reset**), the UI must display `"Verification unavailable / Not found on current Testnet ledger"` rather than inferring non-settlement (`§6.3`, `§9.7`).

---

## 3. Contract ABI, Method Signatures & Error/Event Taxonomy

### 3.1 Toolchain & Build Constraints

- **SDK & Wasm target [Verified Stellar technical constraint]:** `soroban-sdk` major version tracks Stellar Protocol version (Protocol 29 / `soroban-sdk` v29, `stellar-cli` v28+ in Dec 2026; verify live Testnet protocol via RPC `getLatestLedger` / `getVersionInfo` before pinning `Cargo.toml`). Compile target **must** be `wasm32v1-none` (Rust ≥ 1.84) with `#![no_std]` and compiled Wasm < 128 KB.
- **Mandatory CLI build [Verified Stellar technical constraint]:** From `soroban-sdk` 28+, contracts **must** be compiled for Wasm via `stellar contract build` (plain `cargo build --target wasm32v1-none` errors intentionally so the CLI can strip unreachable spec entries). Native `cargo test` runs directly without Wasm compilation.

### 3.2 Exact Rust Contract Method Signatures

- **Constructor & methods [Confirmed PRD requirement / Proposed implementation decision / Approved decisions → `DEC-01`, `DEC-02`, `DEC-06`, `DEC-07`]:**

```rust
#[contract]
pub struct RouteSealContract;

#[contractimpl]
impl RouteSealContract {
    /// Atomic one-time initialization at deploy (`stellar contract deploy ... -- --issuer ... --allowed_asset ...`).
    /// Cannot be re-invoked post-deploy (FR-01).
    pub fn __constructor(env: Env, issuer: Address, allowed_asset: Address);

    /// Issuer proposes merchant registration; creates PendingMerchantRegistration only (FR-02, UJ-01).
    pub fn propose_merchant(
        env: Env,
        merchant_id: BytesN<32>,
        admin: Address,
        initial_recipient: Address,
        identity_digest: BytesN<32>,
    ) -> Result<(), RouteSealError>;

    /// Designated admin accepts pending registration in a separate tx; activates at route_version = 1 (FR-02).
    pub fn accept_merchant(
        env: Env,
        merchant_id: BytesN<32>,
    ) -> Result<Merchant, RouteSealError>;

    /// Merchant admin proposes a replacement receiving route; active route unchanged (FR-04).
    pub fn propose_route(
        env: Env,
        merchant_id: BytesN<32>,
        proposed_recipient: Address,
        proposal_nonce: u64,
    ) -> Result<RouteProposal, RouteSealError>;

    /// Issuer approves exact proposal_nonce; increments route_version by +1 and updates active_recipient (FR-05).
    pub fn approve_route(
        env: Env,
        merchant_id: BytesN<32>,
        proposal_nonce: u64,
    ) -> Result<Merchant, RouteSealError>;

    /// Issuer permanently revokes merchant in MVP; blocks new mandates and unsettled settlements (FR-06).
    pub fn revoke_merchant(
        env: Env,
        merchant_id: BytesN<32>,
    ) -> Result<(), RouteSealError>;

    /// Buyer authorizes immutable mandate bound to current merchant active_recipient, route_version, and allowed_asset.
    /// Note: `asset` is included as an explicit caller assertion (checked against Config.allowed_asset for T-11/FR-09)
    /// while recipient & route_version are snapshotted from on-chain Merchant state (FR-07..FR-10).
    /// Returns derived `mandate_id` (see DEC-01).
    pub fn create_mandate(
        env: Env,
        buyer: Address,
        merchant_id: BytesN<32>,
        invoice_key: BytesN<32>,
        invoice_digest: BytesN<32>,
        asset: Address,
        amount_atomic: i128,
        expires_at: u64,
    ) -> Result<BytesN<32>, RouteSealError>;

    /// Buyer cancels Active (including derived Stale/Blocked or past-expiry unsettled) mandate; clears active_mandate lock (FR-15).
    pub fn cancel_mandate(
        env: Env,
        mandate_id: BytesN<32>,
    ) -> Result<Mandate, RouteSealError>;

    /// Permissionless housekeeping once `env.ledger().timestamp() >= mandate.expires_at`; marks Expired & clears active_mandate lock.
    /// Recommended in P0 ABI to prevent expired-lock deadlocks (see DEC-06).
    pub fn expire_mandate(
        env: Env,
        mandate_id: BytesN<32>,
    ) -> Result<Mandate, RouteSealError>;

    /// Atomic buyer-authorized settlement + nested token transfer to immutable `mandate.recipient` (FR-11..FR-14).
    /// `expected_recipient`: optional defense-in-depth / adversarial on-chain demo assertion (see DEC-02).
    pub fn settle_mandate(
        env: Env,
        mandate_id: BytesN<32>,
        expected_recipient: Option<Address>,
    ) -> Result<SettlementReceipt, RouteSealError>;

    // --- Public Read-Only Queries (FR-17) ---
    pub fn get_config(env: Env) -> Config;
    pub fn get_pending_merchant(env: Env, merchant_id: BytesN<32>) -> Option<PendingMerchantRegistration>;
    pub fn get_merchant(env: Env, merchant_id: BytesN<32>) -> Result<Merchant, RouteSealError>;
    pub fn get_route_proposal(env: Env, merchant_id: BytesN<32>) -> Option<RouteProposal>;
    pub fn get_mandate(env: Env, mandate_id: BytesN<32>) -> Result<Mandate, RouteSealError>;
    pub fn get_invoice_index(
        env: Env,
        buyer: Address,
        merchant_id: BytesN<32>,
        invoice_key: BytesN<32>,
    ) -> Option<InvoiceIndex>;
    pub fn get_receipt(env: Env, mandate_id: BytesN<32>) -> Result<SettlementReceipt, RouteSealError>;
}
```

> *Note on `create_mandate` `asset` input [Proposed implementation decision]:* [PRD.md](../PRD.md) (`§10`) omits `asset` from conceptual inputs ("Derive recipient/route/asset from on-chain state") while `FR-09`, `§10.2` (`ERR_ASSET_NOT_ALLOWED`), and `T-11` ("Zero/negative amount or wrong token -> Rejected") require contract-level rejection of an unsupported token. Accepting `asset: Address` in `create_mandate` and asserting `asset == config.allowed_asset` directly satisfies `FR-09` and `T-11` without trusting arbitrary token contracts.

### 3.3 Typed Error Taxonomy (`#[contracterror]`) & Host-Trap Boundary

- **Contract error enum rules [Verified Stellar technical constraint]:** `#[contracterror]` enums use `#[repr(u32)]` and become permanent public ABI (`Error(Contract, u32)`). Never renumber variants.
- **Platform conflict / nuance on host traps vs `#[contracterror]` [Verified Stellar technical constraint / Unresolved decision requiring user approval → `DEC-14`]:** Three product-level codes in [PRD.md](../PRD.md) (`§10.2`) cross the Soroban host/RPC boundary:
  1. `ERR_NOT_AUTHORIZED`: Calling `addr.require_auth()` when authorization is missing or invalid **aborts in the Soroban host** (`Error(Auth, InvalidAction)` / `InvokeError::Abort`) rather than returning a Rust `Result::Err(RouteSealError::NotAuthorized)`. `RouteSealError::NotAuthorized` (`1`) is still defined for explicit contract-level identity mismatches, while the frontend error mapper (`src/lib/errors/`) maps **both** host auth traps and code `1` to `ERR_NOT_AUTHORIZED`.
  2. `ERR_TOKEN_TRANSFER`: Using `token.try_transfer(...)` inside `settle_mandate` catches typed `Result::Err` returns from custom SEP-41 contracts and maps them to `RouteSealError::TokenTransferFailed` (`16`), rolling back state cleanly. However, **Classic SAC transfers** (`missing trustline`, `insufficient balance`, `AUTH_REQUIRED`) trap in the Soroban host (`InvokeError::Abort`), which `try_transfer` cannot catch—the host still aborts and rolls back 100% of transaction state atomically (`I-05`), and the frontend maps SAC host traps during `settle_mandate` to `ERR_TOKEN_TRANSFER`.
  3. `ERR_STORAGE_UNAVAILABLE`: Archived footprint errors and RPC connectivity failures occur in **RPC simulation / host footprint preflight** before Wasm execution; they cannot be returned by contract bytecode and must be mapped in `src/lib/errors/` as a client-side `ERR_STORAGE_UNAVAILABLE` classification.

```rust
#[contracterror]
#[derive(Copy, Clone, Debug, Eq, PartialEq, PartialOrd, Ord)]
#[repr(u32)]
pub enum RouteSealError {
    NotAuthorized        = 1,  // ERR_NOT_AUTHORIZED (+ host Auth abort mapped in UI)
    MerchantUnknown      = 2,  // ERR_MERCHANT_UNKNOWN (also missing pending registration)
    MerchantExists       = 3,  // Duplicate pending or active merchant_id (T-04)
    MerchantRevoked      = 4,  // ERR_MERCHANT_REVOKED
    RouteStale           = 5,  // ERR_ROUTE_STALE (mandate.route_version != merchant.route_version)
    RouteUnauthorized    = 6,  // ERR_ROUTE_UNAUTHORIZED (expected_recipient != mandate.recipient or active_recipient mismatch)
    MandateUnknown       = 7,  // Mandate or Receipt ID not found
    MandateExists        = 8,  // ERR_MANDATE_EXISTS (active_mandate already locked for invoice_key)
    InvoiceSettled       = 9,  // ERR_INVOICE_SETTLED (settled_mandate already recorded for invoice_key)
    MandateTerminal      = 10, // ERR_MANDATE_TERMINAL (already Settled, Cancelled, or Expired)
    MandateExpired       = 11, // ERR_MANDATE_EXPIRED (now >= expires_at on settle, or now < expires_at on expire_mandate)
    AssetNotAllowed      = 12, // ERR_ASSET_NOT_ALLOWED (asset != config.allowed_asset)
    InvalidAmount        = 13, // ERR_INVALID_AMOUNT (amount_atomic <= 0 or > MAX_AMOUNT)
    InvalidExpiry        = 14, // ERR_INVALID_EXPIRY (expires_at <= now or > now + MAX_EXPIRY_HORIZON)
    RouteProposalInvalid = 15, // ERR_ROUTE_PROPOSAL (missing proposal or proposal_nonce mismatch)
    TokenTransferFailed  = 16, // ERR_TOKEN_TRANSFER (+ host SAC transfer trap mapped in UI)
}
```

### 3.4 Contract Event Taxonomy (`#[contractevent]`)

- **Macro & 4-topic ceiling [Verified Stellar technical constraint / Proposed implementation decision]:** `env.events().publish(...)` is **deprecated** in `soroban-sdk` v29; use `#[contractevent]` structs with `.publish(&env)`. By default, Topic 0 is the snake_case struct name `Symbol` (max 32 chars), followed by `#[topic]` fields in declaration order, with remaining fields serialized as a `map` data payload. Because Soroban `ContractEvent` and RPC `getEvents` `TopicFilter` allow **at most 4 topic segments total**, every RouteSeal event struct **must declare at most 3 `#[topic]` fields**:

| Rust `#[contractevent]` Struct | Topic 0 (Auto Symbol) | `#[topic]` Fields (Topics 1..≤3) | Data Payload Fields (`map`) |
|---|---|---|---|
| `MerchantProposed` *(helper)* | `"merchant_proposed"` | `merchant_id`, `issuer`, `admin` | `initial_recipient`, `identity_digest` |
| `MerchantRegistered` | `"merchant_registered"` | `merchant_id`, `issuer`, `admin` | `recipient`, `route_version` (`1u32`) |
| `MerchantRevoked` | `"merchant_revoked"` | `merchant_id`, `issuer` | `ledger: u32` |
| `RouteProposed` | `"route_proposed"` | `merchant_id`, `proposed_by` | `proposal_nonce`, `proposed_recipient` |
| `RouteActivated` | `"route_activated"` | `merchant_id`, `issuer` | `prior_version`, `new_version`, `new_recipient` |
| `MandateCreated` | `"mandate_created"` | `mandate_id`, `buyer`, `merchant_id` | `invoice_key`, `invoice_digest`, `asset`, `amount_atomic`, `recipient`, `route_version`, `expires_at` |
| `MandateCancelled` | `"mandate_cancelled"` | `mandate_id`, `buyer` | `merchant_id`, `invoice_key` |
| `MandateExpired` | `"mandate_expired"` | `mandate_id` | `merchant_id`, `invoice_key`, `expired_at_ledger` |
| `MandateSettled` | `"mandate_settled"` | `mandate_id`, `merchant_id`, `buyer` | `recipient`, `asset`, `amount_atomic`, `route_version`, `invoice_digest`, `settled_ledger` |

> Placing `mandate_id` at **Topic 1** on `MandateSettled` allows `/verify/:id` to filter `rpc.getEvents` directly by `[Symbol("mandate_settled"), BytesN<32>(mandate_id), "**"]` within `startLedger = settled_ledger, endLedger = settled_ledger + 1`.

---

## 4. Authorization Tree & Atomic Settlement Flow

### 4.1 Role-by-Method `require_auth` Rules

- **Load privileged addresses from storage, never from caller parameters [Verified Stellar technical constraint]:** Calling `caller_arg.require_auth()` only proves the signer controls `caller_arg`, not that `caller_arg` holds role authority. Every privileged check must load the authoritative `Address` from storage first:
  - `propose_merchant`, `approve_route`, `revoke_merchant`: load `config.issuer` from `DataKey::Config` → `config.issuer.require_auth()`.
  - `accept_merchant`: load `pending.admin` from `DataKey::PendingMerchant(merchant_id)` → `pending.admin.require_auth()`. (Two-transaction flow avoids multi-wallet single-tx coordination in Freighter/Varial **[Confirmed PRD requirement, `§5.1`, `§9.2`]**.)
  - `propose_route`: load `merchant.admin` from `DataKey::Merchant(merchant_id)` (require `merchant.status == Active`) → `merchant.admin.require_auth()`.
  - `create_mandate`: `buyer.require_auth()` (binds exact `merchant_id`, `invoice_key`, `invoice_digest`, `asset`, `amount_atomic`, `expires_at`).
  - `cancel_mandate`: load `mandate.buyer` from `DataKey::Mandate(mandate_id)` → `mandate.buyer.require_auth()`.
  - `expire_mandate`: permissionless (no `require_auth`), gated strictly on `mandate.status == Active && env.ledger().timestamp() >= mandate.expires_at`.

### 4.2 Nested Settlement Authorization Tree (`settle_mandate`)

- **Non-cascading auth tree & middleware replay defense [Verified Stellar technical constraint]:** In Soroban, authorization does **not** cascade implicitly across cross-contract calls. A user signs an explicit tree of invocations, and each node in the signed tree matches at most once per transaction. Crucially, `settle_mandate` **must** call `mandate.buyer.require_auth()` at the outer RouteSeal contract frame *before* calling `TokenClient::transfer` (`skills.stellar-dev.smart-contracts` `file:security.md` Vulnerability #2: omitting outer `require_auth` would allow an attacker to consume a pre-signed inner `token.transfer` auth entry).

```text
SorobanAuthorizationEntry (signed by Buyer at Medium account threshold)
└── root_invocation: ContractContext {
      contract: ROUTESEAL_CONTRACT_ID,
      fn_name:  "settle_mandate",
      args:     (mandate_id, expected_recipient)
    }
    └── sub_invocations: [
          ContractContext {
            contract: mandate.asset,        // == Config.allowed_asset (SAC or SEP-41)
            fn_name:  "transfer",
            args:     (mandate.buyer, mandate.recipient, mandate.amount_atomic)
          }
        ]
```

- **Host-managed auth replay protection [Verified Stellar technical constraint]:** Signature nonces and auth-entry expiration ledgers are managed automatically by the Soroban host (and when `buyer` is the transaction `sourceAccount`, the envelope signature satisfies `SorobanCredentials::SourceAccount` over the simulated auth tree).
- **`MuxedAddress` call rule [Verified Stellar technical constraint]:** `soroban_sdk::token::TokenClient::transfer(&from, &to, &amount)` accepts `impl Into<MuxedAddress>` for `to`. Pass `&mandate.recipient` (`&Address`) directly—do **not** write `&mandate.recipient.into()`, which fails Rust type inference (`E0283`).

### 4.3 Step-by-Step Checks-Effects-Interactions Order in `settle_mandate`

Per [PRD.md](../PRD.md) (`§10.1`) and Soroban atomicity rules **[Confirmed PRD requirement + Verified Stellar technical constraint]**:

1. **Load & Check Config/Mandate:** Load `config` (`DataKey::Config`); load `mandate` (`DataKey::Mandate(mandate_id)`) or return `Err(MandateUnknown)`.
2. **Terminal & Invoice-Lock Checks (`I-04`, `I-08`):**
   - If `mandate.status != MandateStatus::Active`, return `Err(MandateTerminal)`.
   - Load `idx` (`DataKey::InvoiceIndex(mandate.buyer, mandate.merchant_id, mandate.invoice_key)`). If `idx.settled_mandate.is_some()`, return `Err(InvoiceSettled)`. Verify `idx.active_mandate == Some(mandate_id)`.
3. **Strict Expiry Check (`T-19`, `DEC-04`):** Require `env.ledger().timestamp() < mandate.expires_at`; if `now >= mandate.expires_at`, return `Err(MandateExpired)`.
4. **Merchant Authority & Freshness Checks (`I-02`, `I-09`):**
   - Load `merchant` (`DataKey::Merchant(mandate.merchant_id)`) or return `Err(MerchantUnknown)`.
   - Require `merchant.issuer == config.issuer` and `merchant.status == MerchantStatus::Active` (else `Err(MerchantRevoked)`).
   - Require `mandate.route_version == merchant.route_version` (else `Err(RouteStale)` — checked by version equality, so reverting to an old address at `v3` still rejects `v1`, satisfying `T-16`/`I-09`).
   - Require `mandate.recipient == merchant.active_recipient` (else `Err(RouteUnauthorized)`).
5. **Caller Destination Assertion & Asset/Amount Sanity (`T-14`, `T-23`, `DEC-02`):**
   - If `let Some(exp) = expected_recipient`, require `exp == mandate.recipient` (else `Err(RouteUnauthorized)`).
   - Require `mandate.asset == config.allowed_asset` (else `Err(AssetNotAllowed)`) and `mandate.amount_atomic > 0` (else `Err(InvalidAmount)`).
6. **Outer Buyer Authorization (`I-03`):** Call `mandate.buyer.require_auth()`.
7. **Effects (State Updates Before External Interaction):**
   - Set `mandate.status = MandateStatus::Settled`, `mandate.settled_ledger = Some(ledger_seq)`, `mandate.settled_at = Some(now)`; write `DataKey::Mandate(mandate_id)`.
   - Set `idx.active_mandate = None`, `idx.settled_mandate = Some(mandate_id)`; write `DataKey::InvoiceIndex(...)`.
   - Construct and write `SettlementReceipt` (including `identity_digest_snapshot: merchant.identity_digest` and `issuer: merchant.issuer` for historical proof preservation `§5.8`) to `DataKey::Receipt(mandate_id)`.
   - Bump TTLs on `Config`, `Merchant`, `Mandate`, `InvoiceIndex`, and `Receipt` (`critical = true` on settled locks/receipts).
8. **Interaction (External Token Transfer, `I-05`):**
   - Invoke `let token = TokenClient::new(&env, &mandate.asset);` using `mandate.recipient` (immutable stored field, **never** `expected_recipient`).
   - Optionally pre-check `token.balance(&mandate.buyer) < mandate.amount_atomic` → `Err(TokenTransferFailed)` (see `DEC-14`).
   - If `token.try_transfer(&mandate.buyer, &mandate.recipient, &mandate.amount_atomic).is_err()`, return `Err(TokenTransferFailed)`. Because a Soroban transaction is the atomicity boundary, any `Err` return or host panic inside SAC rolls back **all** storage writes from Step 7 (`I-05`, `T-22`).
9. **Emit Event & Return:** Publish `MandateSettled { ... }.publish(&env)` and return `Ok(receipt)`.

---

## 5. Invoice Canonicalization & Hash Test Vectors

### 5.1 `invoice_digest` — RFC 8785 JCS Schema

- **Canonical digest rules [Confirmed PRD requirement / Proposed implementation decision]:** Per [PRD.md](../PRD.md) (`§9.6`), Supplier UI, Buyer UI, and `/verify/:id` hash the exact UTF-8 byte output of **RFC 8785 JSON Canonicalization Scheme (JCS)** over a versioned payload with lexicographically sorted ASCII keys, no insignificant whitespace, decimal-string `amountAtomic` (preventing IEEE-754 precision loss above $2^{53}-1$), and integer `routeVersion`/`expiresAt`:

```json
{
  "amountAtomic": "1250000000",
  "assetContractId": "CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA",
  "buyer": "GBUYER77777777777777777777777777777777777777777777777777",
  "contractId": "CROUTESEA11111111111111111111111111111111111111111111111",
  "expiresAt": 1797724800,
  "merchantId": "0102030405060708090a0b0c0d0e0f101112131415161718191a1b1c1d1e1f20",
  "network": "Test SDF Network ; September 2015",
  "recipient": "GRECIP11111111111111111111111111111111111111111111111111",
  "routeVersion": 1,
  "schema": "routeseal.invoice-digest.v1",
  "supplierInvoiceId": "INV-2026-0042"
}
```

- `invoice_digest = SHA-256(UTF8(JCS(payload)))` (`BytesN<32>`, lowercase 64-char hex in JSON).

### 5.2 Normalization Rules & `invoice_key` Binary Framing

- **Normalization & framing [Proposed implementation decision / Unresolved decision requiring user approval → `DEC-03`]:**
  - **`supplierInvoiceId` normalization:** Apply Unicode `NFC`, strip leading/trailing whitespace, collapse internal runs of ASCII whitespace to a single `' '` (`0x20`), reject ASCII control chars (`0x00..0x1F`, `0x7F`), require length `1..=128` UTF-8 bytes, and uppercase ASCII letters (`a-z` → `A-Z`) so `" inv-2026-0042 "` and `"INV-2026-0042"` produce the **same** `invoice_key` and cannot accidentally double-pay the same invoice.
  - **Address & hex normalization:** Stellar StrKeys (`G...` / `C...`) uppercase ASCII; `merchantId` 64-char lowercase hex (32 raw bytes in binary framing); `amountAtomic` base-10 unsigned integer string matching `/^[1-9][0-9]{0,37}$/`.
  - **`invoice_key` unambiguous length-prefixed framing (`§9.6`):** Every variable/string field is prefixed with its 4-byte big-endian UTF-8 byte length (`u32_be(len) || bytes`) to eliminate concatenation boundary collisions:
    ```text
    invoice_key_preimage =
        u32_be(24) || "routeseal.invoice-key.v1"
     || u32_be(len(network))      || UTF8(network)
     || u32_be(len(contractId))   || UTF8(contractId)
     || u32_be(len(buyer))        || UTF8(buyer)
     || u32_be(32)                || raw_32_bytes(merchantId)
     || u32_be(len(normInvId))    || UTF8(normalizedSupplierInvoiceId)

    invoice_key = SHA-256(invoice_key_preimage)
    ```
  - `invoice_key` deliberately **excludes** `recipient`, `routeVersion`, `amountAtomic`, and `expiresAt` so it locks the `(buyer, merchant, invoice)` obligation across route updates while `invoice_digest` commits to the exact commercial terms.

### 5.3 `test-vectors/invoice-digest-v1.json` Structure

Shared across Rust integration tests and TypeScript (`src/lib/invoice/`) **[Confirmed PRD requirement, `§9.6`, `§16.3`]**:

```json
{
  "specVersion": "routeseal.test-vectors.v1",
  "algorithms": {
    "digestSerialization": "RFC8785-JCS-UTF8",
    "keyFraming": "u32be-length-prefixed-v1",
    "hash": "SHA-256"
  },
  "vectors": [
    {
      "id": "vec-01-standard-invoice",
      "description": "Canonical active route v1 invoice and normalization equivalence",
      "rawInput": {
        "supplierInvoiceIdRaw": "  inv-2026-0042  ",
        "normalizedSupplierInvoiceId": "INV-2026-0042",
        "payload": { "...": "exact fields from §5.1" }
      },
      "expectedCanonicalJcsUtf8": "{\"amountAtomic\":\"1250000000\",...}",
      "expectedInvoiceKeyPreimageHex": "00000018726f7574657365616c2e696e766f6963652d6b65792e7631...",
      "expectedInvoiceKeyHex": "<64-char-lowercase-sha256-hex-generated-by-reference-script>",
      "expectedInvoiceDigestHex": "<64-char-lowercase-sha256-hex-generated-by-reference-script>"
    },
    {
      "id": "vec-02-route-v2-reissue-same-invoice-key",
      "description": "Route changes to v2: invoice_key MUST equal vec-01 while invoice_digest MUST differ"
    }
  ]
}
```

---

## 6. Testnet Asset / SAC & RPC Integration

### 6.1 Testnet Settlement Asset Tradeoffs & Trustline Constraints

- **SAC classic-asset semantics in contracts [Verified Stellar technical constraint]:**
  - Every classic Stellar asset (`CODE:G_ISSUER`) has a deterministic protocol-level Stellar Asset Contract (`C...`) deployable by anyone via `stellar contract asset deploy --asset CODE:ISSUER --network testnet` and implementing SEP-41 (`TokenClient`).
  - For classic accounts (`G...`), SAC balances live in **classic trustlines**:
    1. If either `buyer` (`G...`) or `mandate.recipient` (`G...`) lacks an authorized trustline to `CODE:ISSUER`, `TokenClient::transfer` **aborts** and rolls back `settle_mandate`.
    2. Classic trustlines cap balances at **signed 64-bit integer (`i64::MAX` = `9,223,372,036,854,775,807` stroops)**, even though SEP-41 uses `i128`.
    3. Although Protocol 26 (CAP-73) introduced `SAC.trust` to create a trustline inside a contract call, `SAC.trust` **requires the holder's authorization** (`recipient.require_auth()`), so a buyer executing `settle_mandate` **cannot** unilaterally open a trustline for a supplier's new `v2` receiving `G...` account.
  - Circle's official Testnet USDC (`USDC:GBBD47IF...`, SAC `CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA`) uses a web-only **CAPTCHA-gated** Circle faucet (`skills.stellar-dev.agentic-payments`), creating automation and demo-reset risk.
- **Asset & trustline policy [Approved decision → `DEC-08`]:**
  - **Recommended Option (Dedicated RouteSeal Demo Classic Asset + Deployed SAC, e.g. `RSDEMO:<DEMO_ASSET_ISSUER_G>`):** Exercises the **real protocol SAC** on Testnet (satisfying [PRD.md](../PRD.md) `§14.4` and `§12.2`), avoids Circle's CAPTCHA faucet, allows `scripts/seed-demo.*` to deterministically create trustlines + mint balances, and lets the demo reproducibly trigger `T-22` (missing trustline rollback) on an unseeded account.
  - **Frontend preflight check [Proposed implementation decision]:** Before `propose_merchant`, `propose_route`, and `settle_mandate`, the UI queries `decimals()` from the token contract (never hardcoding `7`) and checks classic trustline existence on `buyer` and `recipient` via Horizon/RPC `getLedgerEntries`, warning early if a recipient `G...` account has not added the asset trustline.

### 6.2 Client SDK, `prepareTransaction` Simulation & Wallet Flow

- **JS SDK v16+ & `contract.Client` [Verified Stellar technical constraint / Proposed implementation decision]:**
  - Require Node.js 22+ and `@stellar/stellar-sdk` v16+ (which folds `@stellar/stellar-base` into `@stellar/stellar-sdk`; do not install `@stellar/stellar-base` separately or `instanceof` breaks).
  - Use `contract.Client.from<RouteSealClient>(...)` (or `rpc.prepareTransaction(tx)` / `simulateTransaction` + `assembleTransaction`) so the SDK automatically populates the read/write footprint, storage restoration marks, resource fees, and nested `settle_mandate -> token.transfer` auth tree before invoking the wallet signer.
  - Always check wallet network against `StellarSdk.Networks.TESTNET` (`"Test SDF Network ; September 2015"`) before signing (`T-30`, `§12.1`).
  - Handle `rpc.sendTransaction` statuses explicitly (`PENDING` / `DUPLICATE` → `rpc.pollTransaction(hash)`; retry `TRY_AGAIN_LATER` with backoff; on `NOT_FOUND` keep polling until tx timebounds expire before rebuilding).

### 6.3 `/verify/:id` Architecture & Transaction-Hash Discovery

- **RPC 7-day retention constraint [Verified Stellar technical constraint]:** `stellar-rpc` (`getEvents`, `getTransaction`) retains a stock default window of **`120,960` ledgers (~7 days)**, exposed via `rpc.getHealth()` (`oldestLedger`, `latestLedger`, `ledgerRetentionWindow`). Public SDF Testnet RPC (`https://soroban-testnet.stellar.org`) is **not** data-lake-backed and returns JSON-RPC `-32600` if `startLedger < oldestLedger`.
- **Three-tier trustless verification & tx-hash resolution [Confirmed PRD requirement + Proposed implementation decision / Approved decision → `DEC-11`]:**
  1. **Authoritative State Read (Always works independent of event pruning):** `/verify/:mandateId` reads `get_config`, `get_mandate(mandate_id)`, `get_merchant(mandate.merchant_id)`, and (if `status == Settled`) `get_receipt(mandate_id)` directly from Testnet RPC. Historical issuer and `identity_digest_snapshot` come from `SettlementReceipt`, not today's potentially mutated `Merchant` (`§5.8`, `§12.4`).
  2. **Tier-1 Exact-Ledger RPC Event Lookup (Within ~7-day RPC window):** If `receipt.settled_ledger >= health.oldestLedger`, `/verify/:id` calls `rpc.getEvents({ startLedger: receipt.settled_ledger, endLedger: receipt.settled_ledger + 1, filters: [{ type: "contract", contractIds: [CONTRACT_ID], topics: [[scvSymbol("mandate_settled"), scvBytes(mandate_id), "**"]] }] })`. This is an $O(1)$ single-ledger query yielding the exact `txHash`, cross-checked via `rpc.getTransaction(txHash)`.
  3. **Tier-2 Horizon Ledger Lookup & Tier-3 Cross-Verified `?tx=` Parameter (Post-7-day RPC pruning fallback):** If `receipt.settled_ledger < health.oldestLedger`, query Testnet Horizon `GET https://horizon-testnet.stellar.org/ledgers/{receipt.settled_ledger}/transactions` or accept an optional `?tx=<hash>` URL query parameter—**only** displaying the explorer link as verified if the fetched transaction's `ledger == receipt.settled_ledger`, `successful == true`, and contract invocation matches `CONTRACT_ID` (`I-10`).

---

## 7. Testing & Verification Strategy

### 7.1 Auth & SAC Test Harness Rules

- **Real authorization assertions (`NFR-02`, `§8.2`, `§14.4`) [Confirmed PRD requirement + Verified Stellar technical constraint]:**
  - `env.mock_all_auths()` hides missing `require_auth()` bugs and **must not** be used for security/authorization proofs (`T-01`–`T-09`, `T-13`, `T-14`, `T-27`). Never use `mock_all_auths_allowing_non_root_auth()`.
  - Security tests must either call without mocking auth (or mock the **wrong** signer via `env.mock_auths(&[MockAuth { ... }])`) and assert failure via `client.try_<method>(...)` returning `Err(Err(InvokeError::Abort))` / `Err(Ok(RouteSealError::...))` with unchanged storage and token balances; **and** on positive paths supply exact `MockAuth` trees (including nested `sub_invokes` for `sac.transfer`) or immediately assert `env.auths()` right after the call under test (since `env.auths()` and `env.events().all()` reset on every subsequent call).
- **Real SAC unit/integration harness [Verified Stellar technical constraint]:**
  - Instantiate the protocol Stellar Asset Contract in Rust tests via `let sac = env.register_stellar_asset_contract_v2(asset_admin.clone()); let asset_addr = sac.address();`, driving user transfers/balances via `TokenClient::new(&env, &asset_addr)` and minting/flags (`IssuerFlags`, `set_authorized`) via `StellarAssetClient::new(&env, &asset_addr)`.
  - `Env::default()` enforces Mainnet CPU/memory/footprint resource budgets automatically (`soroban-sdk` 25+).

### 7.2 Traceability Matrix (`T-01`–`T-30` & Invariants `I-01`–`I-10`)

| Tests | Scenario & Invariants Covered | Harness & Required Assertions |
|---|---|---|
| **`T-01`..`T-04`** | Two-step merchant registration (`propose_merchant` → `accept_merchant`), unknown issuer, unaccepted/wrong-admin pending state, duplicate ID (`I-06`, `I-07`) | `MockAuth` per-signer (separate invocations); assert pending merchant cannot be used in `create_mandate`; assert `MerchantRegistered` event on `T-01`. |
| **`T-05`..`T-07`** | Route proposal auth (`merchant.admin` only) and activation auth (`config.issuer` only + exact `proposal_nonce`); `route_version` monotonic increment (`I-02`, `I-07`) | Negative `MockAuth` with attacker/buyer addresses; assert `active_recipient` unchanged until `approve_route`; assert `route_version` increments `1 -> 2`. |
| **`T-08`..`T-12`** | Mandate creation: snapshot immutable `recipient` & `route_version`, zero balance delta, wrong-buyer auth reject, duplicate live `invoice_key` reject (`MandateExists`), invalid amount/asset/expiry (`I-01`, `I-08`) | SAC `TokenClient::balance` before == after `create_mandate`; `try_create_mandate` exact `Err(Ok(RouteSealError::...))` checks. |
| **`T-13`, `T-14`, `T-23`** | Valid atomic settlement (`T-13`) vs destination redirection (`T-14` via mismatched `expected_recipient` & unauthorized route tampering) and wrong asset/amount (`T-23`) (`I-01`, `I-03`, `I-05`) | Explicit nested `MockAuth` (`settle_mandate` → `sac.transfer`); assert exact `buyer`/`recipient` SAC balance deltas, `SettlementReceipt` fields, and `MandateSettled` event; assert zero balance/state delta on `T-14`/`T-23`. |
| **`T-15`..`T-17`** | Route change invalidates v1 mandate (`RouteStale`); round-trip `A -> B -> A` at v3 keeps v1 stale (`T-16`, `I-09`); cancel v1 + reissue v2 (`revision == 2`) succeeds (`T-17`, `I-08`) | Assert v1 `Mandate.recipient` was never mutated (`I-01`); assert `try_settle_mandate(v1)` returns `Err(Ok(RouteSealError::RouteStale))` at both v2 and v3. |
| **`T-18`, `T-27`** | `revoke_merchant` blocks unsettled mandates (`MerchantRevoked`) while preserving prior `SettlementReceipt` (`T-18`); no ABI/auth path for issuer to pull buyer funds (`T-27`, `I-06`) | Settle mandate 1, create mandate 2, call `revoke_merchant`, verify receipt 1 intact and `try_settle_mandate(m2)` fails with zero balance delta. |
| **`T-19`, `T-26`** | Exact expiry boundary `env.ledger().set_timestamp(expires_at)` rejects settlement (`MandateExpired`, `T-19`); `expire_mandate` marks `Expired` and unlocks `InvoiceIndex` for `revision + 1` (`T-26`) | Manipulate `env.ledger().set_timestamp(...)` at `expires_at - 1` (valid) vs `expires_at` (rejected). |
| **`T-20`, `T-21`, `T-24`, `T-25`** | Replay settlement rejected (`MandateTerminal`, `T-20`, `I-04`); competing settlements allow at most 1 transfer (`T-21`); cancel after settle rejected (`T-24`); cancel before settle unlocks reissue (`T-25`) | `T-21`: verify sequential deterministic rejection in Rust unit test **plus** two concurrent `sendTransaction` calls against Testnet/local RPC confirming 1 `SUCCESS` and 1 failure (`MandateTerminal`). |
| **`T-22`** | Insufficient buyer SAC balance or unauthorized/missing recipient trustline (`AUTH_REQUIRED` flag via `StellarAssetClient::set_authorized(false)`) rolls back entire `settle_mandate` (`I-05`) | Assert `get_mandate(id).status == MandateStatus::Active`, `get_invoice_index(...).settled_mandate == None`, and `try_get_receipt(id) == Err(Ok(MandateUnknown))`. |
| **`T-28`..`T-30`** | Independent RPC read & JCS vector verification (`T-28`, `I-10`); `get_ttl` assertion via `soroban_sdk::testutils::storage::Persistent` + archival documentation (`T-29`); frontend wrong-network/decimal preflight block (`T-30`) | Assert `get_ttl` bumps on `InvoiceIndex`/`Receipt` after `settle_mandate`; run TS unit tests against `test-vectors/invoice-digest-v1.json` and wallet network-mismatch guard. |

---

## 8. Stellar Technical References and Verification

All external platform claims in this design note were verified via `stellar-raven` (`observedAt: 2026-12-18T08:09:53.953Z`):

1. **Protocol, `soroban-sdk`, Wasm Target & CLI Build (`skills.stellar-dev.smart-contracts` — `versions`, `platform-constraints`, `build-deploy-invoke`):**
   - Verified against Protocol 29 baseline (`soroban-sdk` v29, `rs-soroban-env` v29, `stellar-cli` v28+; `soroban-sdk` major version tracks protocol version). Confirm live Testnet protocol version via RPC `getLatestLedger` / `getVersionInfo` before pinning `Cargo.toml`.
   - Target `wasm32v1-none` (Rust ≥ 1.84), 128 KB max Wasm size, `#![no_std]`, `Symbol` ≤ 32 chars. From `soroban-sdk` 28+, `stellar contract build` is mandatory for Wasm compilation.
   - Reference: <https://developers.stellar.org/docs/build/smart-contracts/getting-started/setup>
2. **Constructors, Error Enums & `#[contractevent]` (`skills.stellar-dev.smart-contracts` — `contract-anatomy`, `file:development.md`, `stellarDocs`):**
   - `__constructor(env: Env, ...)` executes atomically once at deployment (`stellar contract deploy ... -- <args>`).
   - `#[contracterror]` `#[repr(u32)]` encodes ledger `Error(Contract, u32)` values; `try_<fn>` distinguishes typed contract errors `Err(Ok(E))` from host aborts `Err(Err(InvokeError))`.
   - `#[contractevent]` replaces deprecated `env.events().publish(...)`; max 4 topics per event (Topic 0 event name + ≤ 3 `#[topic]` fields).
   - References:
     - <https://developers.stellar.org/docs/build/guides/conventions/error-enum>
     - <https://developers.stellar.org/docs/build/guides/events/publish>
     - <https://developers.stellar.org/docs/learn/fundamentals/contract-development/contract-interactions/cross-contract>
3. **Authorization Trees & Middleware Replay Defense (`skills.stellar-dev.smart-contracts` — `file:development.md`, `file:security.md`, `stellarDocs`):**
   - `Address::require_auth()` enforces explicit host-verified invocation trees (`SorobanAuthorizationEntry` + `sub_invocations`) with host-managed nonces/expirations; outer contracts must call `buyer.require_auth()` before invoking `TokenClient::transfer` to prevent middleware auth-replay attacks.
   - Single-key-enum rule (`#[contracttype] enum DataKey`) prevents variant-name storage collisions.
   - References:
     - <https://developers.stellar.org/docs/learn/fundamentals/contract-development/authorization>
     - <https://developers.stellar.org/docs/build/guides/auth/contract-authorization>
4. **Storage Tiers, `extend_ttl`, `max_ttl()` & State Archival (`skills.stellar-dev.smart-contracts` — `file:development.md`, `stellarDocs`):**
   - `Instance` storage shares 1 ledger entry (max 64 KB); `Persistent` storage is per-key and restorable (auto-restored via simulation in R/W footprint since Protocol 23+); `Temporary` storage is permanently deleted on expiry.
   - Network ceiling ~180 days (`3,110,400` ledgers at `17,280` ledgers/day), queryable via `env.storage().max_ttl()`. Anyone can bump TTLs via `ExtendFootprintTTLOp`.
   - References:
     - <https://developers.stellar.org/docs/learn/fundamentals/contract-development/storage/state-archival>
     - <https://developers.stellar.org/docs/build/guides/storage/use-persistent>
     - <https://developers.stellar.org/docs/build/guides/storage/choosing-the-right-storage>
     - <https://developers.stellar.org/docs/build/guides/dapps/state-archival>
5. **Stellar Asset Contract (SAC), Trustlines & SEP-41 (`skills.stellar-dev.assets`, `skills.stellar-dev.agentic-payments`, `stellarDocs`):**
   - `TokenClient::transfer(&from, &to, &amount)` takes `MuxedAddress` for `to` (pass `&Address` directly, never `&to.into()`).
   - Classic `G...` accounts hold SAC balances in classic trustlines (64-bit `i64` cap; missing/unauthorized trustline aborts transfer). Protocol 26 (CAP-73) `SAC.trust` requires the holder's auth.
   - Circle Testnet USDC SAC is `CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA` (faucet is web-only + CAPTCHA-gated).
   - Rust test harness uses `env.register_stellar_asset_contract_v2(admin)` with `TokenClient` and `StellarAssetClient`.
   - References:
     - <https://developers.stellar.org/docs/tokens/stellar-asset-contract>
     - <https://developers.stellar.org/docs/build/guides/tokens/stellar-asset-contract>
     - <https://developers.stellar.org/docs/tokens/token-interface>
6. **Stellar Testnet RPC, Retention Limits, JS SDK v16 & Wallet Integration (`skills.stellar-dev.data`, `skills.stellar-dev.dapp`, `stellarDocs`):**
   - Testnet RPC: `https://soroban-testnet.stellar.org`; Horizon: `https://horizon-testnet.stellar.org`; Passphrase: `"Test SDF Network ; September 2015"`; Testnet resets quarterly.
   - `stellar-rpc` retains `120,960` ledgers (~7 days) by default for `getEvents` and `getTransaction` (`getHealth().oldestLedger`; public SDF Testnet RPC is not data-lake-backed and rejects older `startLedger` with `-32600`). `getEvents` uses inclusive `startLedger`, exclusive `endLedger`, and ≤ 4 topic segments.
   - Soroban transactions allow strictly 1 operation (`invokeHostFunction` cannot be batched with classic `changeTrust`).
   - `@stellar/stellar-sdk` v16+ requires Node.js 22+ and includes `@stellar/stellar-base` + `contract.Client`. Official Stellar wallet docs reflect Freighter's rebrand to **Varial** (`@stellar/varial-sdk`) and `@creit-tech/stellar-wallets-kit` v2 (JSR).
   - References:
     - <https://developers.stellar.org/docs/data/apis/rpc/api-reference/methods/getEvents>
     - <https://developers.stellar.org/docs/data/apis/rpc/api-reference/methods/getLedgerEntries>
     - <https://developers.stellar.org/docs/data/apis/rpc/api-reference/methods/getTransaction>
     - <https://developers.stellar.org/docs/build/guides/freighter/integrate-freighter-react>
     - <https://stellar.github.io/js-stellar-sdk/>
7. **Explicitly Unverified External Claims (`[UNVERIFIED]`):**
   - **`[UNVERIFIED]` Fystack December 2026 Stellar Wallet / Sandbox API (`PRD §12.3`, `FR-25`, `SG-08`):** `stellarDocs.search_docs({ query: "Fystack" })` returned `soft-empty` (no official Stellar developer docs coverage). Endpoint capabilities, Soroban signing support, and sponsor-track eligibility remain unverified externally.
   - **`[UNVERIFIED]` Exact Build Your Bridge Hackathon Submission Cutoff Time & Track Rules (`PRD Header`, `§16.4`):** Must be verified directly in the live Stellar Passport organizer portal (`https://demo.stellarpassport.xyz/hackathons/build-your-bridge-hackathon`).

---

## 9. Track A — Non-Authoritative Workspace & Edge API Addendum (Approved `2026-12-20`)

> **Preservation Note:** Sections 1–8 above remain authoritative for `RouteSealContract v1` (`contracts/routeseal/`), canonicalization (`DEC-03`), SAC settlement (`§4`), and walletless `/verify/:id` (`§6.3`). This section specifies the approved **Track A** non-authoritative web application layer (`HACK-01`–`HACK-06`) layered strictly outside the on-chain trust boundary.

### 9.1 Component Topology & Trust Boundary (`HACK-01`, `HACK-02`)

```text
+----------------------------------+       +------------------------------------------+
| Business Owner / Guest Buyer     |       | Public Verifier (/verify/:id)            |
| Browser (React 19 + Vite SPA)    |       | (Zero Login, Zero Wallet, Zero App DB)   |
+-------+------------------+-------+       +--------------------+---------------------+
        |                  |                                    |
  JWT   | Same-Origin      | Sign XDR (Freighter / Varial)      | Read-Only JSON-RPC
  Auth  | /api/* (Hono)    | (require_auth + nested SAC)        | + Horizon Fallback
        v                  v                                    v
+-------+----------+     +----------------------------------------------------+
| CF Worker Free   |     | Stellar Testnet RPC (soroban-testnet.stellar.org)  |
| (Static Assets + |     |   -> RouteSealContract v1 (Authoritative State)    |
|  Hono API)       |     |   -> RSDEMO SAC (Direct Atomic Token Transfer)     |
+-------+----------+     +----------------------------------------------------+
        |  ^  (Read-Only RPC Verification for POST /api/sync/*)
        v  |
+-------+----------+     +----------------------------------------------------+
| Neon Postgres    |     | Neon Auth (Managed Better Auth, EdDSA JWKS)        |
| Free (FORCE RLS) |     | (Offloads Email+Password / OAuth off CF Worker)    |
+------------------+     +----------------------------------------------------+
```

- **Zero Custody / Zero Signing Keys:** Neither the Cloudflare Worker nor Neon Postgres ever generates, stores, or signs with Stellar secret keys.
- **Zero `/verify/:id` Dependency:** `/verify/:id` ([web/src/lib/verifier/verifier.ts](../../web/src/lib/verifier/verifier.ts)) never calls `/api/*` or Neon Postgres (`SG-05`, `I-10`).
- **Unverified Resource Assumptions (`HACK-01`):** Estimated Cloudflare Workers CPU (`<10 ms` Free limit) and Neon Free compute (`100 CU-hours/mo`, `1 GB`) are treated as **assumptions until measured** during the mandatory **`H1` Deployed Integration Check** on live deployed infrastructure.

### 9.2 Neon Auth & Deployed JWT Verification (`HACK-02`)

- **Client Flow:** SPA authenticates via `@neondatabase/auth` against `NEON_AUTH_BASE_URL` (with both local dev and deployed `*.workers.dev` origins registered in Neon Auth Trusted Domains) and sends `Authorization: Bearer <jwt>` to same-origin `/api/*`.
- **Worker Verification:** Hono middleware verifies every authenticated request using `jose` (`createRemoteJWKSet(new URL(env.NEON_AUTH_JWKS_URL))` + `jwtVerify(token, jwks, { algorithms: ['EdDSA'], issuer: env.NEON_AUTH_ISSUER })`), enforcing valid signature, `iss`, `exp`, and non-empty `sub`.
- **Deployed Verification Gate:** Actual Neon Auth signup/login, JWT issuance, JWKS key fetch/cache, `iss`/`exp` validation, and session refresh/expiration MUST be verified on the **deployed Cloudflare Worker** (not solely `wrangler dev`).

### 9.3 Minimal 6-Table Schema, Identity Separation & `FORCE RLS` (`HACK-03`, `HACK-04`)

| Table | Isolation / Key | Purpose & Key Columns |
|---|---|---|
| `neon_auth.user` | Managed by Neon Auth | Web2 login identity (`id`, `email`, `name`). |
| `business_profiles` | `owner_user_id UNIQUE` (`FORCE RLS`) | Off-chain website profile: `business_name`, optional `linked_wallet_address` (`G...`, declared for UI convenience only), optional `merchant_id_hex` (linked reference to an on-chain merchant), `last_synced_ledger`, timestamps. |
| `contacts` | `owner_user_id` (`FORCE RLS`) | Saved suppliers & customers: `id`, `kind` (`supplier` \| `buyer`), `display_name`, `email`, `wallet_address`, `merchant_id_hex`, `notes`, `created_at`. |
| `invoices` | `owner_user_id` (`FORCE RLS`) | Structured invoices: `id`, `request_id` (`UNIQUE` ≥128-bit opaque token), `contact_id`, `merchant_id_hex`, `supplier_invoice_id`, `normalized_invoice_id`, `invoice_key_hex`, `invoice_digest_hex`, `buyer_address`, `expected_recipient`, `asset_contract`, `amount_atomic` (`TEXT`), `memo`, `expires_at` (`BIGINT`), `status`, `mandate_id_hex`, timestamps. |
| `payments_cache` | `mandate_id_hex PK` (RPC-verified only) | Non-authoritative mirror of verified on-chain `Mandate` + `SettlementReceipt` + `tx_hash`, `onchain_status`, `tx_state` (`submitted` \| `pending_confirmation` \| `verified_settlement` \| `unknown`), `created_ledger`, `settled_ledger`, `verified_at`. |
| `tx_submissions` | `tx_hash PK`, `owner_user_id` (nullable for guest `/pay`) | Submission log: `invoice_id`, `mandate_id_hex`, `action`, `tx_state`, `ledger`, `error_code`, `created_at`, `verified_at`. |

- **Serverless RLS Enforcement:** The Worker connects as a `NOBYPASSRLS` Postgres role (`routeseal_app`). Standalone `@neondatabase/serverless` HTTP calls on tenant tables are **forbidden**; all tenant queries execute inside a single `withUserHttpTx(userId, queries)` batch (`sql.transaction([sql\`SELECT set_config('app.current_user_id', ${userId}, true)\`, ...queries])`) against `ENABLE` + `FORCE ROW LEVEL SECURITY` policies (`owner_user_id = NULLIF(current_setting('app.current_user_id', true), '')`).
- **Public `/pay/:requestId` Field Projection (`HACK-04`):** Public reads return **only** `request_id`, `merchant_id_hex`, `supplier_business_name` (labeled off-chain), `supplier_invoice_id`, `invoice_key_hex`, `invoice_digest_hex`, `buyer_address`, `expected_recipient`, `asset_contract`, `amount_atomic`, `memo`, `expires_at`, `status`, and `mandate_id_hex` for non-draft invoices (`status != 'draft'`). Drafts, emails, contacts, internal notes, and all mutations strictly require authenticated `owner_user_id` match.
- **Four-Layer Identity Invariant (`HACK-03`):** Creating a `business_profiles` row or setting `linked_wallet_address` never marks a business as an attested on-chain merchant. Only a live on-chain `get_merchant(merchant_id)` returning `MerchantStatus::Active` (signed by `Config.issuer` + `Merchant.admin`) confers merchant payment authority.

### 9.4 Bounded No-Cron Payment History & Anti-Spoofing Sync (`HACK-04`, `HACK-05`)

1. **`POST /api/sync/tx` (Instant Verification — Owner or Guest on `/pay/:requestId`):**
   - Validates `txHash` (64-hex) and optional `requestId`; ignores all caller-supplied amounts, recipients, or settled flags.
   - Calls `rpc.getTransaction(txHash)`:
     - `NOT_FOUND` → returns `tx_state: 'submitted'` (or `'unknown'` if past tx `maxTime`).
     - `FAILED` → records failure in `tx_submissions` (`tx_state: 'unknown'` / failed error code).
     - `SUCCESS` → verifies `envelopeXdr` invoked `RouteSealContract`, fetches 1-ledger `rpc.getEvents` (`[tx.ledger, tx.ledger + 1)`) filtered to `txHash`, reads `get_mandate` + `get_receipt` via read-only `simulateTransaction`, and asserts `receipt.settled_ledger == tx.ledger` before writing `tx_state: 'verified_settlement'`.
   - **Guest-Sync Binding Check:** When syncing a guest `/pay/:requestId` transaction, the Worker MUST verify that the on-chain `Mandate`'s `(merchant_id, invoice_key)` (or `mandate_id`) matches the target `invoices` row before updating `invoices.status` or `invoices.mandate_id_hex` — preventing unrelated blockchain transactions from marking an invoice paid or associating with another business.
2. **`POST /api/sync/refresh` (Bounded On-Demand Catch-Up — Authenticated Owner Only):**
   - Queries `rpc.getHealth()` (`oldestLedger`, `latestLedger`) and executes **1 bounded `rpc.getEvents` call** (`limit <= 100`, `startLedger = max(last_synced_ledger + 1, oldestLedger)`, supporting explicit `cursor` continuation if `events.length === 100`), filtering to the owner's `linked_wallet_address` or `merchant_id_hex`, cross-checking touched mandates via `get_mandate`/`get_receipt`, and updating `last_synced_ledger`.
   - If `last_synced_ledger + 1 < oldestLedger`, returns `{ gapDetected: true, oldestLedger }` so the UI explicitly discloses 7-day RPC retention pruning.
   - **Explicit Non-Claim:** This model is a bounded hackathon convenience cache, **not** a comprehensive blockchain indexer.

### 9.5 Client Pre-Sign Auth-Tree Inspection & Archival Recovery (`PROD-05`, `PROD-07`)

- Before invoking `wallet.signTransaction`, `web/src/lib/contract/client.ts` parses the simulated `SorobanAuthorizationEntry` tree and surfaces exact `buyer`, `recipient`, `amount`, and `"No funds reserved"` / `"Transfers tokens now"` intent to the user.
- If simulation returns `restorePreamble`, `client.ts` offers a 1-click `RestoreFootprintOp` recovery flow instead of dead-ending on `ERR_STORAGE_UNAVAILABLE`.

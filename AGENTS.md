# RouteSeal — Engineering Guide (`AGENTS.md`)

This document defines the repository conventions, authoritative specifications, architectural boundaries, security review gates, and mandatory verification commands for RouteSeal.

## 1. Authoritative Documentation

All implementation work MUST align with these approved documents:

- **Product Requirements:** [Docs/PRD.md](Docs/PRD.md)
- **Technical Design Note:** [Docs/Architecture/technical-design-note.md](Docs/Architecture/technical-design-note.md)
- **Decision Register (DEC-01..DEC-14, Approved):** [Docs/Architecture/decision-register.md](Docs/Architecture/decision-register.md)

If code or an external assumption conflicts with these documents, stop and resolve against the decision register rather than inventing an ad-hoc workaround.

## 2. Repository Layout

```text
.
├── Docs/                        # PRD, Product Brief, Analysis, Architecture (TDN & DEC-01..14)
├── contracts/
│   └── routeseal/               # Single Soroban smart contract (Rust, wasm32v1-none)
├── web/                         # Static React + TypeScript + Vite SPA
├── test-vectors/                # Cross-language JCS & invoice_key test vectors (WS-1+)
├── scripts/                     # Environment, build/test, and Testnet helper scripts
├── paseo.json                   # Paseo workspace scripts & service port configuration
├── .env.example                 # Public Testnet frontend env placeholders (zero secrets)
├── AGENTS.md                    # This engineering guide
└── README.md                    # Project overview and local setup instructions
```

## 3. Approved Architectural Boundaries

- **Testnet-Only Demo:** Target network is Stellar Testnet (`"Test SDF Network ; September 2015"`). No Mainnet keys, Mainnet RPC endpoints, or real-money claims. Every financial screen must display Testnet, `"Demo issuer attested"`, and `"No funds reserved"` disclosures.
- **Single Soroban Contract, Zero Escrow:** Merchant registry, route versioning, mandate lifecycle, invoice deduplication, and settlement receipts live in one contract (`contracts/routeseal/`). The contract holds **zero custodial funds**; `create_mandate` moves and reserves zero tokens.
- **No AI Spending:** RouteSeal is deterministic payment-routing and mandate-settlement infrastructure. Do not introduce autonomous AI spending, custody, or unapproved off-chain signers.
- **Serverless React SPA & Trustless Verification:** `web/` is a static React + TypeScript SPA talking directly to Stellar Testnet RPC (`soroban-testnet.stellar.org`) and Horizon fallback (`horizon-testnet.stellar.org`). No authoritative backend database; `/verify/:id` operates walletless from on-chain state.
- **Real-Auth Tests (No `mock_all_auths` for Security Proofs):** `env.mock_all_auths()` and `mock_all_auths_allowing_non_root_auth()` MUST NOT be used for authorization or security proofs (`T-01`–`T-09`, `T-13`, `T-14`, `T-27`). Security tests must use explicit `MockAuth` trees (including nested `sub_invokes` for SAC `transfer`) or negative/unmocked auth checks asserting failure with unchanged state and balances.
- **Testnet Asset (`DEC-08`):** Dedicated demo classic asset + deployed protocol SAC (`RSDEMO (Demo Token — Not USDC)`), not Circle USDC faucet.

## 4. Security-Sensitive Areas Requiring Independent Review

Changes touching any of the following require explicit, independent review against [technical-design-note.md](Docs/Architecture/technical-design-note.md):

1. **`settle_mandate` Auth Tree & Checks-Effects-Interactions (`TDN §4`):**
   - Outer `mandate.buyer.require_auth()` MUST execute before `TokenClient::transfer`.
   - `TokenClient::transfer` MUST always send to stored `mandate.recipient` (never caller-supplied `expected_recipient`).
   - All state transitions (`Mandate`, `InvoiceIndex`, `Receipt`) must happen before the external SAC call so any SAC error/trap rolls back atomically.
2. **`InvoiceIndex` & Replay/Duplicate Locking (`TDN §2`, `DEC-06`):**
   - One settled mandate per `(buyer, merchant_id, invoice_key)`.
   - Stale or expired mandates require explicit `cancel_mandate` or `expire_mandate` before `revision + 1` can be created.
3. **Single `DataKey` Enum & Storage Tiers (`TDN §2.1`):**
   - Exactly one `#[contracttype] pub enum DataKey` to prevent Soroban symbol-key collisions.
   - `env.storage().temporary()` is **strictly forbidden** for any RouteSeal state (`InvoiceIndex`, `Mandate`, `Merchant`, `SettlementReceipt`).
4. **TTL Extension & `max_ttl()` Clamping (`DEC-05`):**
   - All persistent/instance TTL extensions must clamp against `env.storage().max_ttl().saturating_sub(100)`.
   - Terminal settled `InvoiceIndex`, `SettlementReceipt`, and settled `Mandate` must use the long archival-protection tier.
5. **JCS Canonicalization & `invoice_key` Framing (`TDN §5`, `DEC-03`):**
   - `invoice_digest` = `SHA-256(UTF8(RFC8785-JCS(payload)))` with decimal-string `amountAtomic`.
   - `invoice_key` uses `u32_be` length-prefixed framing with NFC + trim + whitespace-collapse + ASCII-uppercase `supplierInvoiceId` (`1..=128` bytes), verified identically across Rust and TypeScript via `test-vectors/invoice-digest-v1.json`.

## 5. Mandatory Verification Commands

Run these checks from the repository root before considering any contract or frontend task complete:

- **Environment check:**
  ```powershell
  powershell -ExecutionPolicy Bypass -File scripts/check-env.ps1
  ```
- **Contract checks (when `contracts/` exists):**
  ```powershell
  powershell -ExecutionPolicy Bypass -File scripts/contract-check.ps1
  ```
- **Web checks (when `web/` exists):**
  ```powershell
  powershell -ExecutionPolicy Bypass -File scripts/web-check.ps1
  ```
- **Secrets & hygiene:** Ensure `.env` or secret keys are never committed and `git status` contains only intended files.

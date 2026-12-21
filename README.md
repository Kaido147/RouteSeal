# RouteSeal

> **Sending money is easy. Knowing you're paying the right account is the real challenge.**

[![Stellar Testnet](https://img.shields.io/badge/Network-Stellar%20Testnet%20(Protocol%2030)-0EA5E9?style=flat-square)](https://stellar.expert/explorer/testnet/contract/CDSFQT7BTU75GMJ7RUDGCY4V76ITV42SFBDCX22HCFJ76Z74DA4I644T)
[![Soroban SDK](https://img.shields.io/badge/Soroban%20SDK-29.0.1-6366F1?style=flat-square)](contracts/routeseal/Cargo.toml)
[![Live App](https://img.shields.io/badge/Live%20Demo-Cloudflare%20Workers-F97316?style=flat-square)](https://routeseal-testnet.kaido-labs.workers.dev)
[![Showcase Video](https://img.shields.io/badge/Showcase%20Video-YouTube-DC2626?style=flat-square)](https://www.youtube.com/watch?v=VOXdO5bWX9o)
[![Hackathon](https://img.shields.io/badge/Build%20Your%20Bridge-Stellar%20Passport-10B981?style=flat-square)](#hackathon-information--submission-track)

Businesses have more ways to move money than ever before — yet when supplier payment details change, how do you know funds are going to the intended recipient? **RouteSeal** introduces issuer-attested payout routing and non-custodial payment authorization powered by **Stellar** and **Soroban**. The goal isn't another way to send money — it's making business payments trustworthy, explainable, and independently verifiable.

- **Live Application:** <https://routeseal-testnet.kaido-labs.workers.dev>
- **Showcase Video (54s Narrated Demo):** <https://youtu.be/VOXdO5bWX9o>
- **Walletless On-Chain Proof Example (No Login, No Wallet):** <https://routeseal-testnet.kaido-labs.workers.dev/verify/df6e592bf07706eaf03d0e1c1e371213d8139d8a9c3e6d461ed7d0b2a43e0f62>
- **GitHub Repository:** <https://github.com/Kaido147/RouteSeal>

> **Testnet & Demo Disclosure:** RouteSeal runs exclusively on **Stellar Testnet** (`"Test SDF Network ; September 2015"`). Merchant identities are attested by a simulated demo issuer (**"Demo issuer attested"** — not legal KYB/vLEI), mandates hold and reserve **zero custodial funds** (**"No funds reserved"**), and settlements use a dedicated Testnet demo asset (**`RSDEMO (Demo Token — Not USDC)`**).

![RouteSeal Home](Docs/Media/home-desktop.png)

---

## Problem, Solution & Key Differentiators

### The Problem

B2B invoice payments break at the exact moment money leaves the account: **address and route verification**.

- **Invoice Tampering & BEC:** Spoofed supplier emails or PDFs swap payout addresses right before finance signs a transfer.
- **Stale Payout Routes:** When suppliers rotate treasury wallets, buyers cannot easily tell a legitimate rotation from an account hijack.
- **Duplicate Settlement:** Without an on-chain invoice lock, retries or competing approvals can pay the same invoice twice.
- **Opaque Proof:** A raw transaction hash does not prove *which* invoice, *which* merchant, and *which* approved route version were paid.

### The RouteSeal Solution

RouteSeal anchors B2B payment authorization in **non-custodial Soroban state**:

1. **Attested Merchant Registry & Versioned Routes:** Merchant identities and active payout routes (`route_version`) are anchored on-chain with explicit route rotation.
2. **Zero-Escrow Payment Mandates:** `create_mandate` binds `(buyer, merchant_id, route_version, asset, amount, invoice_key, expires_at)` on-chain while **moving and reserving zero tokens**.
3. **Deterministic Invoice Deduplication (`InvoiceIndex`):** Canonical RFC 8785 JCS invoice metadata + `u32_be` length-prefixed `invoice_key` guarantees **at most one settled mandate per `(buyer, merchant_id, invoice_key)`**.
4. **Atomic Settlement & Walletless Proof:** `settle_mandate` verifies active state, sends `RSDEMO` directly from buyer to the stored `mandate.recipient` via Soroban SAC `TokenClient::transfer`, and records a permanent `SettlementReceipt` verifiable by anyone at `/verify/:id`.

### Key Differentiators

| Traditional / Escrow Flows | RouteSeal (Stellar Soroban) |
| :--- | :--- |
| Funds locked in smart-contract escrow on approval | **Zero escrow (`"No funds reserved"`):** funds stay in the buyer's wallet until `settle_mandate` |
| Unverified raw wallet addresses in PDFs/emails | **Versioned on-chain routes:** mandates pin `merchant_id` + `route_version` |
| Manual spreadsheet checks for double-payments | **Contract-enforced `InvoiceIndex`:** competing mandates for the same invoice settle at most once |
| Private database receipts requiring login | **Walletless public `/verify/:id`:** reads directly from Stellar Testnet RPC |

---

## Watch RouteSeal in Action

[![Watch the RouteSeal Showcase](Docs/Media/showcase-thumbnail.png)](https://www.youtube.com/watch?v=VOXdO5bWX9o)

This 54-second narrated showcase walks through RouteSeal end-to-end on Stellar Testnet: anchoring verified supplier payout routes, separating zero-escrow mandate approval from signed settlement, blocking tampered-recipient and outdated-route payments at the contract layer, and inspecting walletless public receipts at `/verify/:id`.

**[Watch on YouTube](https://youtu.be/VOXdO5bWX9o)** · Editable Remotion source and voiceover script in [`showcase/`](showcase/README.md) ([`showcase/SCRIPT.md`](showcase/SCRIPT.md)).

---

## How It Works (Approval ≠ Settlement)

```mermaid
sequenceDiagram
    autonumber
    actor Merchant as Merchant Admin
    actor Buyer as Buyer Wallet
    participant Contract as RouteSeal Contract (Soroban)
    participant SAC as RSDEMO SAC Token
    actor Verifier as Anyone (/verify/:id)

    Note over Merchant,Contract: 1. Merchant & Route Anchored
    Merchant->>Contract: register_merchant / activate_route(v1, recipient)

    Note over Buyer,Contract: 2. Mandate Approval (Zero Funds Moved)
    Buyer->>Contract: create_mandate(merchant_id, v1, amount, invoice_key, expires_at)
    Contract-->>Buyer: Mandate Active ("No funds reserved")

    Note over Buyer,SAC: 3. Atomic Settlement (Checks-Effects-Interactions)
    Buyer->>Contract: settle_mandate(mandate_id)
    Contract->>Contract: Verify active, not expired, route == active, InvoiceIndex unlocked
    Contract->>Contract: Lock InvoiceIndex + mark Settled + write SettlementReceipt
    Contract->>SAC: TokenClient::transfer(buyer -> stored mandate.recipient, amount)
    SAC-->>Merchant: RSDEMO settled directly to recipient

    Note over Verifier,Contract: 4. Walletless Proof Verification
    Verifier->>Contract: Read Mandate & SettlementReceipt via Stellar RPC
    Contract-->>Verifier: Verified receipt, route version, invoice digest & explorer links
```

1. **Merchant Attestation & Route Activation:** A demo issuer attests the merchant identity (`Demo issuer attested`), and the merchant admin activates a payout route (`v1`, `v2`, ...).
2. **Canonical Invoice & Request Link:** A supplier creates an invoice producing a deterministic `invoice_digest` (RFC 8785 JCS SHA-256) and `invoice_key`, plus a shareable `/pay/:requestId` link.
3. **Zero-Escrow Mandate Creation:** The buyer reviews the attested merchant, active route version, and invoice summary, then signs `create_mandate`. **Zero funds leave the buyer's wallet.**
4. **Atomic Settlement:** When ready to pay, the buyer signs `settle_mandate`. The contract checks all invariants, locks `InvoiceIndex`, writes `SettlementReceipt`, and invokes SAC `TokenClient::transfer` to send `RSDEMO` directly to `mandate.recipient`.
5. **Walletless Proof (`/verify/:id`):** Any auditor or counterparty opens `/verify/:mandateId` to inspect the on-chain `Mandate`, `SettlementReceipt`, route version, and Stellar Expert links — **zero wallet, zero login, zero DB dependency**.

---

## Key Features & Product Screenshots

- **Workspace Business Hub (`/dashboard`, `/contacts`, `/invoices`, `/payments`):** Optional Track A Cloudflare Worker + Neon Postgres workspace for managing business profiles, contacts, draft/issued invoices, and on-demand RPC-verified payment history.
- **Public Payment Request (`/pay/:requestId`):** Scoped read-only invoice view for counterparties to connect a Stellar wallet, create a zero-escrow mandate, settle `RSDEMO`, and sync the verified `txHash`.
- **Walletless Proof Explorer (`/verify/:id`):** Independent of Neon Auth and Postgres; verifies on-chain mandate and receipt state directly against Stellar Testnet RPC.
- **Route Governance & Four-Layer Identity Separation:** Supports route rotation (`v1` → `v2`), explicit `cancel_mandate` / `expire_mandate`, single-winner invoice settlement, and strict separation between (1) Website Business Profile, (2) Linked Stellar Wallet, (3) Attested On-Chain Merchant, and (4) Demo Issuer (`Config.issuer`).

| Workspace Dashboard (`/dashboard`) | RPC-Verified Payments (`/payments`) |
| :---: | :---: |
| ![RouteSeal Dashboard](Docs/Media/dashboard-desktop.png) | ![RouteSeal Payments](Docs/Media/payments-desktop.png) |

### Walletless On-Chain Proof (`/verify/:id`)

![RouteSeal Live Verification](Docs/Media/verify-live-desktop.png)

---

## Hackathon Information & Submission Track

- **Event:** **Build Your Bridge Hackathon** (Stellar Passport)
- **Category:** B2B payments, verified payee authorization & payment-security infrastructure
- **Implemented Scope (Track A):**
  - Frozen Soroban `v1` smart contract (`contracts/routeseal/`) deployed on Stellar Testnet Protocol 30
  - Standalone deterministic canonicalization crate (`crates/routeseal-canonical/`) with cross-language golden test vectors (`test-vectors/invoice-digest-v1.json`)
  - Static React 19 + TypeScript + Vite SPA (`web/`) with Stellar Wallets Kit integration and walletless `/verify/:id`
  - Non-authoritative Cloudflare Worker + Hono Edge API (`api/`) backed by Neon Serverless Postgres (`NOBYPASSRLS` + `FORCE ROW LEVEL SECURITY`) and Neon Auth (EdDSA JWKS)
  - Remotion showcase video project (`showcase/`)

---

## Technology Stack & Stellar/Soroban Architecture

| Layer | Technology | Role |
| :--- | :--- | :--- |
| **Smart Contract** | Rust (`rustc 1.95.0`, `wasm32v1-none`), `soroban-sdk = "=29.0.1"`, `stellar-cli 26.0.0` | Merchant registry, route versioning, zero-escrow mandates, `InvoiceIndex`, atomic SAC settlement & receipts |
| **Canonicalization** | `crates/routeseal-canonical` (Rust) + TypeScript mirror (`web/`, `api/`) | RFC 8785 JCS `invoice_digest` + `u32_be` length-prefixed `invoice_key` |
| **Frontend SPA** | React 19, TypeScript, Vite 7, Tailwind CSS v4, `@stellar/stellar-sdk@17.5.0`, `@creit.tech/stellar-wallets-kit@2.8.0` | Wallet connection, mandate/settlement signing, `/pay/:requestId`, walletless `/verify/:id` |
| **Edge API & DB (Track A)** | Cloudflare Workers (Static Assets) Free, Hono (`api/`), Neon Serverless Postgres Free, Neon Auth (Better Auth + `jose` EdDSA JWKS) | Strictly non-authoritative convenience workspace (`business_profiles`, `contacts`, `invoices`, RPC-verified `payments_cache`) |
| **Showcase Video** | Remotion (`showcase/`) | Programmatic product & architecture showcase video |

### Stellar & Soroban Integration

- **Network Passphrase:** `"Test SDF Network ; September 2015"` (Protocol 30)
- **RouteSeal Contract (`v1`, frozen):** [`CDSFQT7BTU75GMJ7RUDGCY4V76ITV42SFBDCX22HCFJ76Z74DA4I644T`](https://stellar.expert/explorer/testnet/contract/CDSFQT7BTU75GMJ7RUDGCY4V76ITV42SFBDCX22HCFJ76Z74DA4I644T) (`18` exported functions, `26,294` bytes Wasm, SHA-256 `32199d6422d8d302ea4a4480cccd77c5868b2df3aab3fd5d155aa3d79252cfa3`)
- **Demo Settlement Asset (`RSDEMO` SAC):** [`CAJLHHEAJNT2E4KPN2BQIR5JOSUZECMAMZE6MIDMTH34AQU5MZOJTAWJ`](https://stellar.expert/explorer/testnet/contract/CAJLHHEAJNT2E4KPN2BQIR5JOSUZECMAMZE6MIDMTH34AQU5MZOJTAWJ) (`RSDEMO (Demo Token — Not USDC)`, `7` decimals, issuer `GAU6GZZCNA6L63DZCXZTA32MOVO3BVZU44KVMKUWVWX5GRF7DGE5CORA`)

#### Verified Live Stellar Testnet Transactions

Full deployment metadata and evidence are recorded in [`deployments/testnet.json`](deployments/testnet.json) and [`deployments/testnet-evidence.json`](deployments/testnet-evidence.json).

| Event | Ledger | Transaction | Notes |
| :--- | :--- | :--- | :--- |
| Contract Deploy | `6326851` | [`d2175794...`](https://stellar.expert/explorer/testnet/tx/d2175794454c2d384152722967f56a467ee359c8a5ad63aab44f21d70bd1faf2) | Protocol 30 deployment |
| v1 Settlement (`1.0 RSDEMO`) | `6326872` | [`9549d798...`](https://stellar.expert/explorer/testnet/tx/9549d798939b8318d9f17eb3f703f6d2b2c24bf7bff5171e0a50ad6132710ad6) | Mandate [`df6e592b...`](https://routeseal-testnet.kaido-labs.workers.dev/verify/df6e592bf07706eaf03d0e1c1e371213d8139d8a9c3e6d461ed7d0b2a43e0f62) |
| Route-Rotated rev-2 Settlement | `6326883` | [`987182b8...`](https://stellar.expert/explorer/testnet/tx/987182b89126b2448ade8cf94398f878fbb449e9c7c117a85ca98794f858b647) | Mandate `84fb7d69...` after route rotation |
| Competing-Settlement Single-Winner | `6326885` | [`bdb573dc...`](https://stellar.expert/explorer/testnet/tx/bdb573dccf3db1980fb81350b44ff899b90e9dab2969516dab3cf3a0b1392fd7) | Mandate `68451ef2...` wins `InvoiceIndex` lock |

---

## Security & Trust Model

- **Zero Escrow & Checks-Effects-Interactions:** `create_mandate` transfers and locks zero tokens. `settle_mandate` enforces `mandate.buyer.require_auth()` first, transitions `Mandate`, `InvoiceIndex`, and `SettlementReceipt` before calling SAC `TokenClient::transfer` to the stored `mandate.recipient`, so any SAC failure rolls back atomically.
- **No `temporary()` Storage & Clamped TTLs:** All contract state uses `persistent` / `instance` storage under a single `DataKey` enum, with TTL extensions clamped against `max_ttl().saturating_sub(100)`.
- **Real-Auth Test Discipline:** Security-critical contract tests use explicit `MockAuth` trees (including nested `sub_invokes` for SAC `transfer`) and negative unmocked auth checks — zero `mock_all_auths` for security proofs.
- **Four-Layer Identity Separation:** Website login (`Neon Auth`) never grants Soroban signing authority (`require_auth()`), and creating a website profile never implies on-chain merchant attestation.
- **Non-Authoritative Edge DB & Tenant Isolation:** The Worker holds **zero Stellar secret keys**. All tenant tables enforce `ENABLE` + `FORCE ROW LEVEL SECURITY` via a `NOBYPASSRLS` role (`routeseal_app`) inside `withUserHttpTx` (`sql.transaction`), and `POST /api/sync/tx` verifies `txHash` directly against Stellar RPC before caching.
- **Honest Payment History:** Track A uses on-demand RPC-verified sync (no background cron indexer), explicitly distinguishing `Submitted`, `Pending Confirmation`, `Verified Settlement`, and `Unknown` while disclosing Stellar Testnet's 7-day RPC retention window.

---

## Project Structure

```text
.
├── api/                    # Non-authoritative Cloudflare Worker (Hono + Neon Postgres + Neon Auth)
├── contracts/
│   └── routeseal/          # Frozen v1 Soroban smart contract (Rust, wasm32v1-none)
├── crates/
│   └── routeseal-canonical/# Standalone Rust RFC 8785 JCS & invoice_key crate
├── deployments/            # Public Testnet deployment IDs & verified tx evidence
├── Docs/                   # PRD, Product Brief, Architecture (TDN, DEC, Roadmap), Security, Media
├── scripts/                # Environment, build/test, and Testnet deploy/verify scripts
├── showcase/               # Remotion video source & script (showcase/README.md)
├── test-vectors/           # Cross-language JCS & invoice_key golden vectors
├── web/                    # Static React 19 + TypeScript + Vite SPA
├── .env.example            # Public Testnet frontend env placeholders (zero secrets)
├── AGENTS.md               # Engineering conventions & security review gates
├── paseo.json              # Paseo workspace scripts & dev service configuration
└── wrangler.jsonc          # Cloudflare Workers deployment config (non-secret vars only)
```

---

## Getting Started Locally

### Prerequisites

- **Rust:** `rustc 1.95.0` with `wasm32v1-none` target (`rustup target add wasm32v1-none`)
- **Stellar CLI:** `stellar 26.0.0`
- **Node.js & npm:** `node v24.15.0`, `npm 11.12.1`

Verify your local toolchain on Windows PowerShell:

```powershell
powershell -ExecutionPolicy Bypass -File scripts/check-env.ps1
```

### Environment Configuration (Zero Secrets)

Copy `.env.example` to `.env` (or `web/.env.local`) and set the public Testnet contract IDs from [`deployments/testnet.json`](deployments/testnet.json). **Never commit `.env`, `.dev.vars`, or Stellar secret keys.**

```powershell
Copy-Item .env.example .env
```

Key public frontend variables in [`.env.example`](.env.example):

- `VITE_STELLAR_NETWORK_PASSPHRASE="Test SDF Network ; September 2015"`
- `VITE_STELLAR_RPC_URL="https://soroban-testnet.stellar.org"`
- `VITE_STELLAR_HORIZON_URL="https://horizon-testnet.stellar.org"`
- `VITE_ROUTESEAL_CONTRACT_ID="CDSFQT7BTU75GMJ7RUDGCY4V76ITV42SFBDCX22HCFJ76Z74DA4I644T"`
- `VITE_ALLOWED_ASSET_CONTRACT_ID="CAJLHHEAJNT2E4KPN2BQIR5JOSUZECMAMZE6MIDMTH34AQU5MZOJTAWJ"`
- `VITE_NEON_AUTH_BASE_URL=""` *(leave empty locally to enable the explicit DEV-only Local Dev Preview without cloud credentials)*
- `VITE_API_BASE_URL=""`

### Preview Locally Without Cloud Credentials (Local Dev Preview)

Run the full frontend SPA against live Stellar Testnet **without** provisioning Neon or Cloudflare:

```powershell
npm --prefix web install
npm --prefix web run dev
```

When `VITE_NEON_AUTH_BASE_URL` is left empty in `vite dev`, the app enables an explicit **DEV-only Local Dev Preview** mode for the workspace UI while `/verify/:id` and wallet flows talk directly to Stellar Testnet RPC.

For Paseo-managed workspaces, see [`paseo.json`](paseo.json).

### Running Tests

- **Rust & Soroban Contract (`61 passed, 0 failed`):**
  ```powershell
  $env:ROUTESEAL_REQUIRE_GOLDEN_VECTORS = "1"
  powershell -ExecutionPolicy Bypass -File scripts/contract-check.ps1
  ```
  *(Includes 34 real-auth/real-SAC adversarial tests with zero `mock_all_auths`.)*

- **Frontend SPA (`178 / 178` Vitest tests across 12 suites + `tsc` + `vite build`):**
  ```powershell
  powershell -ExecutionPolicy Bypass -File scripts/web-check.ps1
  ```

- **Edge API (`55` unit/integration tests + `tsc`; plus `2` live PostgreSQL RLS tests when `TEST_DATABASE_URL` is set):**
  ```powershell
  powershell -ExecutionPolicy Bypass -File scripts/api-check.ps1
  ```

### Deployment Overview

Production Track A deploys the unified SPA + Hono Worker to Cloudflare Workers Free (`wrangler.jsonc`) with Neon Serverless Postgres (`routeseal_app` `NOBYPASSRLS` role) and Neon Auth. See [`Docs/Demo/credential-integration-checklist.md`](Docs/Demo/credential-integration-checklist.md) for the step-by-step migration, RLS verification, secret setup, and `wrangler deploy` checklist.

---

## Current Limitations & Track B Future Roadmap

RouteSeal is a **Testnet-only hackathon demonstration** — it does **not** hold a production security audit, perform legal KYB/vLEI verification, process live bank/fiat transfers, run on Stellar Mainnet, or prevent out-of-protocol social engineering.

### Track A (Implemented) vs. Track B (Deferred Production Roadmap)

| Capability | Track A (Current Hackathon Release) | Track B (Deferred Roadmap) |
| :--- | :--- | :--- |
| **Network & Asset** | Stellar Testnet + `RSDEMO (Demo Token — Not USDC)` | Stellar Mainnet + regulated settlement assets |
| **Contract** | Frozen `v1` Soroban contract (`contracts/routeseal/`) | Contract `v2` (batched/multi-sig/extended governance) |
| **Access Control** | Single business owner per Neon Auth workspace | 5-role enterprise RBAC + multi-sig approval queues |
| **Attachments & Indexing** | Deterministic invoice metadata + on-demand RPC sync (7-day window) | Cloudflare R2 invoice PDFs + 24/7 chain indexer |

See [`Docs/Architecture/hackathon-release-roadmap.md`](Docs/Architecture/hackathon-release-roadmap.md) for the full `H0`–`H4` & Track B breakdown.

---

## Documentation Index & License

### Documentation Index

- **Engineering Guide:** [`AGENTS.md`](AGENTS.md)
- **Product Requirements & Track A Addendum:** [`Docs/PRD.md`](Docs/PRD.md)
- **Technical Design Note:** [`Docs/Architecture/technical-design-note.md`](Docs/Architecture/technical-design-note.md)
- **Decision Register (`DEC-01`..`DEC-14` & `HACK-01`..`HACK-06`):** [`Docs/Architecture/decision-register.md`](Docs/Architecture/decision-register.md)
- **Hackathon Release Roadmap:** [`Docs/Architecture/hackathon-release-roadmap.md`](Docs/Architecture/hackathon-release-roadmap.md)
- **Security Findings & Review:** [`Docs/Security/security-findings-register.md`](Docs/Security/security-findings-register.md), [`Docs/Security/ws3-security-review.md`](Docs/Security/ws3-security-review.md)
- **Deployment & Demo Readiness:** [`Docs/Demo/credential-integration-checklist.md`](Docs/Demo/credential-integration-checklist.md), [`Docs/Demo/demo-readiness.md`](Docs/Demo/demo-readiness.md)
- **Remotion Showcase:** [`showcase/README.md`](showcase/README.md), [`showcase/SCRIPT.md`](showcase/SCRIPT.md)

### License

No open-source license file has been added to this repository yet. All rights reserved by the authors unless a `LICENSE` file is published.

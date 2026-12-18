# RouteSeal

**RouteSeal** is a non-custodial, Testnet-only B2B invoice-mandate and verified payment-routing demo built on Stellar Soroban.

> **Disclosure:** RouteSeal runs exclusively on **Stellar Testnet** (`"Test SDF Network ; September 2015"`). Merchant identities are attested by a **mock demo issuer** (`"Demo issuer attested"`), mandates hold and reserve **zero custodial funds** (`"No funds reserved"`), and settlements use a dedicated Testnet demo asset (`RSDEMO (Demo Token — Not USDC)`).

## Architecture Overview

- **Single Soroban Contract (`contracts/routeseal/`):** Manages two-step merchant registration, versioned payout route governance, buyer-authorized payment mandates, per-invoice duplicate-settlement locks (`InvoiceIndex`), and atomic `SettlementReceipt` issuance via nested SAC `TokenClient::transfer`.
- **Static React + TypeScript SPA (`web/`):** Serverless frontend connecting directly to Stellar Testnet RPC (`https://soroban-testnet.stellar.org`) and Horizon fallback (`https://horizon-testnet.stellar.org`), with a walletless `/verify/:id` proof viewer.
- **Specifications:** See [Docs/PRD.md](Docs/PRD.md), [Docs/Architecture/technical-design-note.md](Docs/Architecture/technical-design-note.md), and [Docs/Architecture/decision-register.md](Docs/Architecture/decision-register.md).

## Prerequisites

Validated local toolchain:

- **Rust:** `rustc 1.95.0` with `wasm32v1-none` target (`rustup target add wasm32v1-none`)
- **Stellar CLI:** `stellar 26.0.0`
- **Node.js & npm:** `node v24.15.0`, `npm 11.12.1`

Verify your environment on Windows PowerShell:

```powershell
powershell -ExecutionPolicy Bypass -File scripts/check-env.ps1
```

## Environment Configuration

Copy `.env.example` to `.env` (or `web/.env.local`) and fill in deployed Testnet contract/asset IDs after deployment. Never commit `.env` or secret keys.

```powershell
Copy-Item .env.example .env
```

## Build & Test

### Soroban Contract (`contracts/routeseal/`)

```powershell
cargo fmt --all -- --check
cargo test --workspace
stellar contract build
```

Or run the combined check script:

```powershell
powershell -ExecutionPolicy Bypass -File scripts/contract-check.ps1
```

### Frontend SPA (`web/`)

```powershell
npm --prefix web install
npm --prefix web run typecheck
npm --prefix web run build
npm --prefix web test
```

Or run the combined check script:

```powershell
powershell -ExecutionPolicy Bypass -File scripts/web-check.ps1
```

### Local Dev Server

```powershell
npm --prefix web run dev
```

For Paseo-managed workspaces, see [paseo.json](paseo.json) (`web:dev` service and `contract:*` / `web:*` scripts).

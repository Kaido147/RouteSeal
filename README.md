# RouteSeal

**RouteSeal** is a non-custodial, Testnet-only B2B invoice-mandate and verified payment-routing demo built on Stellar Soroban.

> **Disclosure:** RouteSeal runs exclusively on **Stellar Testnet** (`"Test SDF Network ; September 2015"`). Merchant identities are attested by a **mock demo issuer** (`"Demo issuer attested"`), mandates hold and reserve **zero custodial funds** (`"No funds reserved"`), and settlements use a dedicated Testnet demo asset (`RSDEMO (Demo Token — Not USDC)`).

## Architecture Overview

- **Single Soroban Contract (`contracts/routeseal/`):** Manages two-step merchant registration, versioned payout route governance, buyer-authorized payment mandates, per-invoice duplicate-settlement locks (`InvoiceIndex`), and atomic `SettlementReceipt` issuance via nested SAC `TokenClient::transfer`.
- **Static React + TypeScript SPA (`web/`):** Serverless frontend connecting directly to Stellar Testnet RPC (`https://soroban-testnet.stellar.org`) and Horizon fallback (`https://horizon-testnet.stellar.org`), with a walletless `/verify/:id` proof viewer.
- **Specifications & Security:** See [Docs/PRD.md](Docs/PRD.md), [Docs/Architecture/technical-design-note.md](Docs/Architecture/technical-design-note.md), [Docs/Architecture/decision-register.md](Docs/Architecture/decision-register.md), [Docs/Security/security-findings-register.md](Docs/Security/security-findings-register.md), and [Docs/Demo/demo-readiness.md](Docs/Demo/demo-readiness.md).

## Live Stellar Testnet Deployment (Protocol 30)

Public Testnet deployment identifiers (see [deployments/testnet.json](deployments/testnet.json) and [deployments/testnet-evidence.json](deployments/testnet-evidence.json)):

- **Network Passphrase:** `"Test SDF Network ; September 2015"`
- **RouteSeal Contract ID:** [`CDSFQT7BTU75GMJ7RUDGCY4V76ITV42SFBDCX22HCFJ76Z74DA4I644T`](https://stellar.expert/explorer/testnet/contract/CDSFQT7BTU75GMJ7RUDGCY4V76ITV42SFBDCX22HCFJ76Z74DA4I644T) (`soroban-sdk = "=29.0.1"`, Wasm SHA-256 `32199d6422d8d302ea4a4480cccd77c5868b2df3aab3fd5d155aa3d79252cfa3`, `26,294 bytes`)
- **Allowlisted Demo Asset (`RSDEMO` SAC):** [`CAJLHHEAJNT2E4KPN2BQIR5JOSUZECMAMZE6MIDMTH34AQU5MZOJTAWJ`](https://stellar.expert/explorer/testnet/contract/CAJLHHEAJNT2E4KPN2BQIR5JOSUZECMAMZE6MIDMTH34AQU5MZOJTAWJ) (`RSDEMO (Demo Token — Not USDC)`, 7 decimals, issuer `GAU6GZZCNA6L63DZCXZTA32MOVO3BVZU44KVMKUWVWX5GRF7DGE5CORA`)
- **Verified Live Transactions:**
  - Contract deploy (ledger `6326851`): [`d2175794...`](https://stellar.expert/explorer/testnet/tx/d2175794454c2d384152722967f56a467ee359c8a5ad63aab44f21d70bd1faf2)
  - Verified v1 settlement (`1.0 RSDEMO`, ledger `6326872`, mandate `df6e592b...`): [`9549d798...`](https://stellar.expert/explorer/testnet/tx/9549d798939b8318d9f17eb3f703f6d2b2c24bf7bff5171e0a50ad6132710ad6)
  - Verified route-rotated rev-2 settlement (`1.0 RSDEMO`, ledger `6326883`, mandate `84fb7d69...`): [`987182b8...`](https://stellar.expert/explorer/testnet/tx/987182b89126b2448ade8cf94398f878fbb449e9c7c117a85ca98794f858b647)
  - Competing settlement single-winner (`1.0 RSDEMO`, ledger `6326885`, mandate `68451ef2...`): [`bdb573dc...`](https://stellar.expert/explorer/testnet/tx/bdb573dccf3db1980fb81350b44ff899b90e9dab2969516dab3cf3a0b1392fd7)

## Security Assumptions & Known Limitations

- **Mock Identity Issuer:** Merchant attestations are signed by a simulated Testnet issuer, not legal KYB/vLEI verification.
- **No Escrow / Non-Custodial:** `create_mandate` never moves or locks funds; settlement requires an explicit buyer signature for the nested SAC transfer.
- **Testnet Scope & Archival (`SEC-09`):** Public Stellar Testnet resets quarterly and enforces ~180-day persistent TTLs; live TTL expiration/restoration cannot be accelerated on public Testnet and is verified locally.
- **Out-of-Protocol Scope:** RouteSeal enforces destination, route version, asset, amount, and expiry only for payments executed through the RouteSeal contract; it does not verify physical delivery or external wallet transfers.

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

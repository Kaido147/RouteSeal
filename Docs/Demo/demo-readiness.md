# RouteSeal — Demo Readiness & QA Verification Guide

**Baseline:** Stellar Testnet (`"Test SDF Network ; September 2015"`, Protocol 30)  
**Deployed RouteSeal Contract:** [`CDSFQT7BTU75GMJ7RUDGCY4V76ITV42SFBDCX22HCFJ76Z74DA4I644T`](https://stellar.expert/explorer/testnet/contract/CDSFQT7BTU75GMJ7RUDGCY4V76ITV42SFBDCX22HCFJ76Z74DA4I644T)  
**Deployed `RSDEMO` SAC:** [`CAJLHHEAJNT2E4KPN2BQIR5JOSUZECMAMZE6MIDMTH34AQU5MZOJTAWJ`](https://stellar.expert/explorer/testnet/contract/CAJLHHEAJNT2E4KPN2BQIR5JOSUZECMAMZE6MIDMTH34AQU5MZOJTAWJ) (`RSDEMO (Demo Token — Not USDC)`, 7 decimals)  
**Deployment Manifest & Evidence:** [deployments/testnet.json](../../deployments/testnet.json) | [deployments/testnet-evidence.json](../../deployments/testnet-evidence.json)

---

## 1. P0 Feature-Completeness Matrix

| Gate / Area | PRD Ref | Implementation | Verification Status |
|---|---|---|---|
| **Contract config & immutability** | `FR-01` | `__constructor(issuer, allowed_asset)`, `get_config`, `schema_version` | **Verified** (Rust unit + live Testnet Protocol 30) |
| **2-step merchant registration & terminal revoke** | `FR-02`, `FR-03`, `FR-06` | `propose_merchant`, `accept_merchant`, `revoke_merchant` + `/issuer` & `/supplier` UI | **Verified** (`T-01`–`T-04`, `T-18`, live Testnet + UI tests) |
| **Dual-control versioned routes** | `FR-04`, `FR-05`, `FR-16` | `propose_route`, `approve_route`, $O(1)$ derived `Stale` state | **Verified** (`T-05`–`T-07`, `T-15`–`T-17`, live Testnet) |
| **Immutable buyer mandates (zero escrow)** | `FR-07`–`FR-10`, `FR-15` | `create_mandate` (deterministic `mandate_id`), `cancel_mandate`, `expire_mandate`, `InvoiceIndex` | **Verified** (`T-08`–`T-12`, `T-24`–`T-26`, live Testnet) |
| **Atomic buyer-signed SAC settlement** | `FR-11`–`FR-14`, `SG-01`–`SG-03` | `settle_mandate` (Checks-Effects-Interactions, outer `buyer.require_auth()`, nested SAC `transfer`, `expected_recipient` check) | **Verified** (`T-13`, `T-14`, `T-19`–`T-23b`, live Testnet `SEC-01`/`SEC-02`) |
| **RFC 8785 JCS & `invoice_key` parity** | `§9.6`, `DEC-03` | `crates/routeseal-canonical` + `web/src/lib/invoice` + `test-vectors/invoice-digest-v1.json` | **Verified** (`12/12` valid + `7` invalid + `6` schema + `3` equivalence pairs) |
| **Walletless `/verify/:id` proof viewer** | `FR-17`–`FR-19`, `SG-05`, `I-10` | `web/src/lib/verifier/` + `VerifyPage.tsx` (`DEC-11` 3-tier lookup) | **Verified** (`19/19` Vitest + live headless Chrome `VERIFIED` on Testnet) |
| **Role-oriented SPA, wallet guards & disclosures** | `FR-20`–`FR-22`, `SG-06`, `T-30` | `/`, `/issuer`, `/supplier`, `/pay/:requestId`, `/mandates/:id`, `/verify/:id`, `Layout.tsx`, `wallet/index.ts`, `errors/index.ts` | **Automated & Read-Only Verified** (manual Freighter/Varial browser signing QA pending) |

---

## 2. End-to-End 15-Scenario Verification Checklist

| # | User Journey / Scenario | Evidence Type | Status |
|---|---|---|---|
| 1 | Issuer proposes merchant | Live Testnet tx `5fe13afd...` (ledger `6326869`) + `T-01` + UI form | **Verified** |
| 2 | Merchant admin accepts registration | Live Testnet tx `17ba8870...` (ledger `6326870`) + `T-01`/`T-03` | **Verified** |
| 3 | Merchant admin proposes payout route | Live Testnet tx `71a68f0b...` + `T-05`/`T-06` + `/supplier` UI | **Verified** |
| 4 | Issuer approves payout route | Live Testnet tx `7015d7b1...` + `T-06`/`T-07` + `/issuer` UI | **Verified** |
| 5 | Supplier generates stateless payment request | `request.test.ts` + `invoice.test.ts` + `/supplier` generator (`DEC-10`) | **Verified** |
| 6 | Buyer opens `/pay/:requestId#p=...` & reviews immutable terms | `PayRequestPage` + `router.test.ts` + live `get_merchant` comparison | **Verified** |
| 7 | Buyer creates mandate via connected Testnet wallet | Live Testnet tx `f27ff9d4...` + `client.test.ts` (`wallet` signing manual in browser) | **Automated + Live Tx; Manual Extension QA Pending** |
| 8 | Buyer settles mandate atomically | Live Testnet tx `9549d798...` (ledger `6326872`) + `T-13` | **Automated + Live Tx; Manual Extension QA Pending** |
| 9 | Supplier payout & settlement receipt verified | Horizon balances (`recipient-v1` +2 RSDEMO, `recipient-v2` +2 RSDEMO) + `get_receipt` | **Verified** |
| 10 | Public `/verify/:id` confirms settlement walletless | Live Testnet RPC + headless Chrome screenshot (`VERIFIED — PAID ON TESTNET`, `10/10` checks) | **Verified** |
| 11 | Tampered recipient rejected | Live Testnet `T-14` (`RouteUnauthorized #6`, 0 balance delta) + `PayRequestPage` mismatch block + `MandatePage` adversarial control | **Verified** |
| 12 | Changed payout route makes old mandate stale | Live Testnet `SEC-01d` (`RouteStale #5`) + `T-15`/`T-16` | **Verified** |
| 13 | Stale mandate cancelled & reissued (`revision = 2`) | Live Testnet `26eda30a...` → `9a00a986...` → `987182b8...` (ledger `6326883`) + `T-17` | **Verified** |
| 14 | Wrong-network & unauthorized-user actions blocked | `wallet.test.ts` (`T-30`), `client.test.ts` (`assertSimulatedAuthMatchesSigner`), `T-02`/`T-05`/`T-07`/`T-09`/`T-27`/`p1_*` | **Verified** |
| 15 | Failed / unavailable RPC never displays `VERIFIED` | `verifier.test.ts` (`UNVERIFIABLE` on RPC outage/archival, `PENDING` on Active + fake `?tx=`, `FAILED` on Cancelled/mismatched `?tx=`) | **Verified** |

---

## 3. Verified Testnet Inventory for Demo (Public Addresses Only — Zero Secrets)

| Role | Public G-Address | Purpose in Demo |
|---|---|---|
| `routeseal-issuer` | `GCPGYCGRQRMPF6X3DPUZ2TT27ULHJ2DXFUQD6SYOK2PA2GLXG2PQTMTN` | Demo mock issuer (`Config.issuer`) |
| `routeseal-asset-issuer` | `GAU6GZZCNA6L63DZCXZTA32MOVO3BVZU44KVMKUWVWX5GRF7DGE5CORA` | Classic `RSDEMO` issuer |
| `routeseal-merchant-admin` | `GCJV7RAA5SOWGE56AX4JLLZXRJ4QWVE42FVSTAUGIJEHMPKNBS4VDZU7` | Supplier admin |
| `routeseal-recipient-v1` | `GBV6IYCANILCAW4OEP2YJH2NLEKPF6A6EZJTXAU557LJUFY4AS64Q35X` | Route `v1` payout account |
| `routeseal-recipient-v2` | `GDXZ5OUN3U6JGBO6JKFS55UBTPRKWFV4W3ZKJTKSW3OAC3PWDP4RBSIS` | Rotated `v3` payout account |
| `routeseal-recipient-notrust` | `GAZMN5HOS4ET6Z4S2635HHV46FJHDVDO2K3VE4DDV7OKC45SUJ23W6YM` | No-trustline account (`SEC-01` rollback proof) |
| `routeseal-buyer` | `GCJFFUZEAEGUMUVKSQGMUJPSYEM74F3UN5V5KVQQ4M62Q2PHQPNMA3XH` | Buyer (`996.0000000 RSDEMO`) |
| `routeseal-attacker` | `GCJJ7YYUCYMM7RUWLS4O6X6WBQLHMLT5BRWR7WQUVQCLCBNJ7XSF35J5` | Tampered destination test (`T-14`) |

* **Verified Settled Mandate (`v1`):** `df6e592bf07706eaf03d0e1c1e371213d8139d8a9c3e6d461ed7d0b2a43e0f62` | Invoice Ref: `INV-SEC01-V1-1797657994023-2568c1b8` | Tx: [`9549d798...`](https://stellar.expert/explorer/testnet/tx/9549d798939b8318d9f17eb3f703f6d2b2c24bf7bff5171e0a50ad6132710ad6) (ledger `6326872`)
* **Verified Reissued Settled Mandate (`rev 2`, `v3`):** `84fb7d69180724656647c1ea2e84fcec398aa54c540aa1f21b7232505cc2c12c` | Tx: [`987182b8...`](https://stellar.expert/explorer/testnet/tx/987182b89126b2448ade8cf94398f878fbb449e9c7c117a85ca98794f858b647) (ledger `6326883`)
* **Verified Cancelled Mandate (`T-14` cleanup):** `70f100ab93e832cc587ceefcd4f5114290f5381640a7f30caa13831f46eff160`

---

## 4. Reproducible Local Demo Startup Procedure

```powershell
# 1. Verify toolchain
powershell -ExecutionPolicy Bypass -File scripts/check-env.ps1

# 2. Install frontend dependencies (first run only)
npm --prefix web ci

# 3. Start the local dev server (or via Paseo: `paseo script start web:dev`)
npm --prefix web run dev
# Opens on http://127.0.0.1:5173 (or Paseo-assigned port 5173-5200)
```

---

## 5. Proposed Two-Minute Judge Demo Flow (`PRD §15.1` & `§15.3`)

1. **0:00–0:20 — Problem & Disclosures (`/`):** Show RouteSeal's home page (`Stellar Testnet`, `Demo issuer attested`, `No funds reserved / Zero Escrow`, `RSDEMO (Demo Token — Not USDC)`). State the core differentiator: *"RouteSeal doesn't ask whether a pasted wallet looks trustworthy — Soroban checks whether this exact invoice payment was authorized for the currently recognized business route and enforces it at settlement."*
2. **0:20–0:45 — Supplier Route & Buyer Mandate (`/supplier` → `/pay/:requestId`):** Look up merchant `95fc7d2a...` showing active route version and `RSDEMO` trustline check; generate a stateless payment request link; open `/pay/...` showing immutable route, invoice digest, and `"Approved — No funds reserved"`.
3. **0:45–1:10 — Blocked Redirection (`T-14`):** Show the tampered-recipient warning when a payment link claims an alternate address, plus the on-chain `"Test On-Chain Tampered-Recipient Rejection"` (`RouteUnauthorized #6`) leaving balances untouched.
4. **1:10–1:35 — Legitimate Route Rotation (`UJ-06`):** Highlight how route rotation increments `route_version` (`v1 → v3`), making prior mandates derived `Stale` without silently redirecting funds; buyer explicitly cancels and reissues (`revision = 2`).
5. **1:35–2:00 — Walletless Independent Proof (`/verify/df6e592b...`):** Open `/verify/df6e592bf07706eaf03d0e1c1e371213d8139d8a9c3e6d461ed7d0b2a43e0f62` with **no wallet connected**, click **Verify proof** (and optionally enter `INV-SEC01-V1-1797657994023-2568c1b8` for `SEC-03` digest recomputation), showing `VERIFIED — PAID ON TESTNET`, all 10 green checks, and the confirmed Stellar Expert transaction link.

---

## 6. Known Limitations & Remaining Manual Checks

1. **Manual Browser Wallet QA:** Live interactive signing with an installed Freighter/Varial browser extension on Stellar Testnet must be exercised manually in a desktop browser prior to recording the demo video.
2. **`SEC-09` Live Archival Expiration:** Public Stellar Testnet cannot accelerate ~120–180 days of ledger time to trigger live TTL archival + `RestoreFootprintOp` restoration (verified locally in `T-29`, retained as a documented live limitation).
3. **`npm audit` Transitive Advisories:** 32 advisories reported (`3` dev-only in `vitest`/`tinypool`, never shipped in `dist/`; `29` transitive in unused NEAR/Solana/WalletConnect connectors under `@creit.tech/stellar-wallets-kit@2.8.0`). Zero advisories in RouteSeal code or `@stellar/stellar-sdk`.
4. **Honest Scope Boundaries (`PRD §15.3`):** Mock demo issuer (not legal KYB/vLEI), Testnet-only `RSDEMO` demo token (not USDC), no escrow/custody, no physical-delivery or out-of-protocol payment guarantees.

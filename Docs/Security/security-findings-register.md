# RouteSeal — Security Findings Register (`WS-3` → `WS-3R` → `WS-4`)

**Source Audit:** [ws3-security-review.md](./ws3-security-review.md) (verbatim independent review by `Codex Specialist` / `codex/gpt-6.3-astra` on baseline `65054c2`, preserved unmodified at commit `cc46161`)  
**Updated:** `2026-12-19` after **WS-4: Live Stellar Testnet Deployment & Security Verification**  
**Live Deployment Manifest:** [deployments/testnet.json](../../deployments/testnet.json)  
**Live Verification Evidence:** [deployments/testnet-evidence.json](../../deployments/testnet-evidence.json)  
**Deployment Gate:** **READY FOR WS-5** — `SEC-01`, `SEC-02`, `SEC-04`–`SEC-08` are verified with local and/or live Stellar Testnet Protocol 30 evidence; `SEC-09` live archival expiration/restoration is documented as an inherent ~120–180 day public Testnet limitation; `SEC-03` (`I-10` walletless verifier) remains explicitly **Pending WS-5**.

---

## Findings Status Summary

| Finding ID | Severity | Original Audit Status | Current Status | Code, Test & Live Testnet Evidence | Git Commit(s) |
|---|---|---|---|---|---|
| **`SEC-01`** | Medium | Confirmed | **Verified on Live Testnet (Classic `G...` SAC)** | Live Protocol 30 `RSDEMO` SAC (`CAJLHHEAJNT2E4KPN2BQIR5JOSUZECMAMZE6MIDMTH34AQU5MZOJTAWJ`, `decimals=7`) settled `v1` to `recipient-v1` (`tx 9549d798...`, ledger `6326872`, `MandateSettled` event matched via `rpc.getEvents`); tampered `expected_recipient` rejected (`RouteUnauthorized #6`); missing trustline on `recipient-notrust` (`GAZMN5...`) returned SAC `Error(Contract, #13)` caught by `try_transfer` → typed `TokenTransferFailed (#16)` (`ERR_TOKEN_TRANSFER`) with full atomic rollback (`Mandate` remains `Active`, `InvoiceIndex.settled_mandate == null`, `get_receipt` returns `MandateUnknown #7`, buyer balance unchanged); route rotation → `RouteStale (#5)` → cancel → `revision=2` reissue & settle (`tx 987182b8...`, ledger `6326883`). *Note: On Protocol 30, classic missing-trustline SAC transfer returns recoverable `Error(Contract, #13)` rather than unrecoverable host trap; non-recoverable host-abort UX mapping remains tested in WS-5.* | WS-4 (`deployments/testnet-evidence.json`) |
| **`SEC-02`** | Medium | Confirmed | **Verified on Live Testnet** | Competing live Testnet settlements for mandate `68451ef2...`: (A) same-sequence contention (`27173570887024653`) committed `txA` (`bdb573dc...`, ledger `6326885`) and rejected `txB` (`817ba666...`) at submission (`TRY_AGAIN_LATER`); (B) sequential-nonce contention rejected at contract layer with `MandateTerminal (#10)`. Verified single transfer (`997 -> 996 RSDEMO` buyer, `1 -> 2 RSDEMO` recipient-v2) and 1 receipt. | WS-4 (`deployments/testnet-evidence.json`) |
| **`SEC-03`** | Medium | Confirmed | **Pending WS-5** | [adversarial_suite.rs](../../contracts/routeseal/tests/adversarial_suite.rs) (`t28_*`). Full deployment-bound invoice-to-receipt reconstruction and walletless `/verify/:id` RPC/Horizon verification (`I-10`) remain pending WS-5. | Pending WS-5 |
| **`SEC-04`** | Medium | Suspected Risk | **Verified on Live Testnet (Protocol 30)** | Live Testnet RPC confirmed `protocolVersion: 30` (`stellar-core 30.0.0`, RPC `30.0.1`). Compiled `soroban-sdk = "=29.0.1"` Wasm (`32199d64...`, `26,294 bytes`) deployed cleanly at `CDSFQT7BTU75GMJ7RUDGCY4V76ITV42SFBDCX22HCFJ76Z74DA4I644T` (ledger `6326851`, `tx d2175794...`), initialized `__constructor`, verified `get_config()`/`schema_version() == 1`, and passed full merchant/mandate/settlement lifecycle on Protocol 30. | WS-4 (`deployments/testnet.json`, `deployments/testnet-evidence.json`) |
| **`SEC-05`** | Low | Confirmed | **Resolved with test evidence** | [common/mod.rs](../../contracts/routeseal/tests/common/mod.rs), [adversarial_suite.rs](../../contracts/routeseal/tests/adversarial_suite.rs) (`t23b_settlement_nested_auth_mismatch_aborts_state_unchanged`) | `bbf6ca3` → `9212e7b` |
| **`SEC-06`** | Low | Confirmed | **Resolved with test evidence** | [common/mod.rs](../../contracts/routeseal/tests/common/mod.rs) (`assert_contract_event`, `assert_no_contract_events`), [adversarial_suite.rs](../../contracts/routeseal/tests/adversarial_suite.rs) | `bbf6ca3` → `9212e7b` |
| **`SEC-07`** | Low | Confirmed | **Resolved with test evidence** | [invoice.rs](../../crates/routeseal-canonical/src/invoice.rs), [golden_vectors.rs](../../crates/routeseal-canonical/tests/golden_vectors.rs), [invoice-digest-v1.json](../../test-vectors/invoice-digest-v1.json) (`schemaValidationVectors`), [normalize.ts](../../web/src/lib/invoice/normalize.ts), [invoice.ts](../../web/src/lib/invoice/invoice.ts), [invoice.test.ts](../../web/src/lib/invoice/invoice.test.ts) | `2da9cdc` → `68e3d87` |
| **`SEC-08`** | Informational | Confirmed | **Resolved with test evidence** | [storage.rs](../../contracts/routeseal/src/storage.rs) (`standard_ttl_params`, `critical_ttl_params`, `storage::tests`) | `2da9cdc` → `68e3d87` |
| **`SEC-09`** | Informational | Confirmed | **Partially Verified (Live Archival Limitation Retained)** | Live Protocol 30 `getLedgerEntries` verified `settlementReceipt` extended to `~180 days` (`3,110,286` ledgers, `liveUntilLedgerSeq: 9437171`), and `settledMandate` / `settledInvoiceIndex` retained `~120 days` (`2,073,586` ledgers, because their creation TTL `2,073,600` exceeded `critical_threshold = 2,073,533` by 53 ledgers at immediate settlement). **Remaining limitation:** Public Testnet cannot accelerate ~120–180 days of ledger time to trigger live TTL archival expiration and `RestoreFootprintOp` restoration; archival restoration remains documented as an unverified live condition. | WS-4 (`deployments/testnet-evidence.json`) |

---

## Additional P1 Adversarial Hardening Completed in WS-3R

All P1 local test-hardening items from [ws3-security-review.md](./ws3-security-review.md) (`§4`, `§5`) remain verified in `bbf6ca3` → `9212e7b`:

- **Stronger Post-Rejection Assertions:** `T-09`, `T-16`, and `T-27`.
- **New Adversarial Tests:** `p1_unauthorized_revoke_merchant_rejected_state_unchanged`, `p1_supplier_admin_cannot_cancel_or_settle_buyer_mandate`, `p1_stale_and_expired_locks_block_reissue_until_finalized`, and `p1_proposal_nonce_and_timestamp_boundaries`.

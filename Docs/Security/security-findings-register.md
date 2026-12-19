# RouteSeal — Security Findings Register (`WS-3` → `WS-3R`)

**Source Audit:** [ws3-security-review.md](./ws3-security-review.md) (verbatim independent review by `Codex Specialist` / `codex/gpt-6.3-astra` on baseline `65054c2`, preserved unmodified at commit `cc46161`)  
**Updated:** `2026-12-19` after **WS-3R: Post-Audit Security Hardening**  
**Deployment Gate:** **CONDITIONAL GO** — All actionable local findings (`SEC-05`–`SEC-08`) and P1 adversarial test hardenings are resolved with passing test evidence; live Testnet (`WS-4`) and walletless verifier (`WS-5`) findings remain explicitly open for their designated stages.

---

## Findings Status Summary

| Finding ID | Severity | Original Audit Status | Current Status | Code & Test References | Git Commit(s) |
|---|---|---|---|---|---|
| **`SEC-01`** | Medium | Confirmed | **Pending WS-4** | [lib.rs](../../contracts/routeseal/src/lib.rs), [adversarial_suite.rs](../../contracts/routeseal/tests/adversarial_suite.rs) (`t22_*`) | Deferred to WS-4 (live `RSDEMO` classic `G...` SAC rollback & `DEC-14` host-abort evidence) |
| **`SEC-02`** | Medium | Confirmed | **Pending WS-4** | [adversarial_suite.rs](../../contracts/routeseal/tests/adversarial_suite.rs) (`t21_*`) | Deferred to WS-4 (live competing RPC settlement submission) |
| **`SEC-03`** | Medium | Confirmed | **Pending WS-5** | [adversarial_suite.rs](../../contracts/routeseal/tests/adversarial_suite.rs) (`t28_*`) | Deferred to WS-5 (deployment-bound invoice-to-receipt & walletless `/verify/:id` RPC verification for `I-10`) |
| **`SEC-04`** | Medium | Suspected Risk | **Pending WS-4** | [Cargo.toml](../../Cargo.toml), `soroban-sdk = "=29.0.1"`, `stellar 26.0.0` | Deferred to WS-4 (live Stellar Testnet Protocol 30 simulation, deployment & runtime confirmation) |
| **`SEC-05`** | Low | Confirmed | **Resolved with test evidence** | [common/mod.rs](../../contracts/routeseal/tests/common/mod.rs), [adversarial_suite.rs](../../contracts/routeseal/tests/adversarial_suite.rs) (`t23b_settlement_nested_auth_mismatch_aborts_state_unchanged`) | `bbf6ca3` → `9212e7b` |
| **`SEC-06`** | Low | Confirmed | **Resolved with test evidence** | [common/mod.rs](../../contracts/routeseal/tests/common/mod.rs) (`assert_contract_event`, `assert_no_contract_events`), [adversarial_suite.rs](../../contracts/routeseal/tests/adversarial_suite.rs) (`T-01`, `T-06`, `T-13`–`T-23b`) | `bbf6ca3` → `9212e7b` |
| **`SEC-07`** | Low | Confirmed | **Resolved with test evidence** | [invoice.rs](../../crates/routeseal-canonical/src/invoice.rs), [golden_vectors.rs](../../crates/routeseal-canonical/tests/golden_vectors.rs), [invoice-digest-v1.json](../../test-vectors/invoice-digest-v1.json) (`schemaValidationVectors`), [normalize.ts](../../web/src/lib/invoice/normalize.ts), [invoice.ts](../../web/src/lib/invoice/invoice.ts), [invoice.test.ts](../../web/src/lib/invoice/invoice.test.ts) | `2da9cdc` → `68e3d87` |
| **`SEC-08`** | Informational | Confirmed | **Resolved with test evidence** | [storage.rs](../../contracts/routeseal/src/storage.rs) (`standard_ttl_params`, `critical_ttl_params`, `storage::tests`) | `2da9cdc` → `68e3d87` |
| **`SEC-09`** | Informational | Confirmed | **Pending WS-4** | [adversarial_suite.rs](../../contracts/routeseal/tests/adversarial_suite.rs) (`t29_*`) | Deferred to WS-4 (archival expiration & `RestoreFootprintOp` continuity check) |

---

## Additional P1 Adversarial Hardening Completed in WS-3R

All P1 local test-hardening items from [ws3-security-review.md](./ws3-security-review.md) (`§4`, `§5`) were implemented and verified in `bbf6ca3` → `9212e7b`:

- **Stronger Post-Rejection Assertions:** `T-09` (`MandateUnknown` + balances), `T-16` (`Active`, no receipt, all 3 balances), and `T-27` (`InvoiceIndex`, no receipt, recipient balance).
- **New Adversarial Tests:**
  - `p1_unauthorized_revoke_merchant_rejected_state_unchanged` (unauthorized callers abort; merchant + pending proposal intact; authorized revoke clears pending proposal).
  - `p1_supplier_admin_cannot_cancel_or_settle_buyer_mandate` (`I-07` supplier cannot cancel or settle buyer mandate).
  - `p1_stale_and_expired_locks_block_reissue_until_finalized` (`DEC-06`, `I-08` no silent reissue while derived-stale or past-expiry).
  - `p1_proposal_nonce_and_timestamp_boundaries` (`proposal_nonce == u64::MAX`, `expires_at == now + 1`, and `u64::MAX` saturating bound safety).

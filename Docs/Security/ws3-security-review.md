# WS-3 — Independent Security & Invariant Review

**Repository:** BRIDGE-HACKATHON / RouteSeal  
**Reviewed commit:** `65054c24e613a8eb48fcea9ed48d225f8dacdd9a`  
**SDK:** `soroban-sdk = "=29.0.1"`  
**Review mode:** Read-only defensive control, specification compliance, and test-evidence review

## 1. Executive summary

### Deployment readiness — **CONDITIONAL GO**

The reviewed implementation substantially conforms to the approved contract architecture. The independently executed Rust tests, TypeScript invoice tests, golden-vector checks, and Wasm build all passed.

The principal outstanding issue is the difference between **what the local tests establish and what remains unverified on Stellar Testnet**.

| Verification | Independent result |
|---|---|
| Baseline commit | Confirmed |
| Rust workspace tests | **52 passed, 0 failed** |
| Adversarial suite | **29 passed, 0 failed** |
| TypeScript invoice tests | **27 passed, 0 failed** |
| Independent golden-vector recomputation | **12/12 matched** |
| Stellar CLI Wasm build | **Passed** |
| Prohibited blanket authorization mocks | None found |
| Temporary contract storage | None found |
| Local simulated protocol | 29 |
| Live Protocol 30 compatibility | Pending |
| Walletless verification | Pending WS-5 |
| Repository modifications | None |

### Finding distribution

| Severity | Confirmed | Suspected Risk |
|---|---:|---:|
| Critical | 0 | 0 |
| High | 0 | 0 |
| Medium | 3 | 1 |
| Low | 3 | 0 |
| Informational | 2 | 0 |

The findings concern verification coverage, interoperability, and specification alignment. No confirmed unauthorized transfer, duplicate settlement, or atomicity failure was observed in the executed tests.

This assessment covers defensive controls and functional correctness. It does not constitute an offensive vulnerability assessment or a production security certification.

**Recommendation:** Proceed with controlled Testnet integration. Require the outstanding settlement, authorization, archival, and independent verification evidence before declaring the security acceptance criteria complete.

---

## 2. Findings grouped by severity

### Critical

No confirmed findings within the reviewed scope.

### High

No confirmed findings within the reviewed scope.

### Medium

#### SEC-01 — T-22 does not establish non-recoverable SAC host-abort behavior

**Severity:** Medium  
**Status:** Confirmed  
**Confidence:** High

**Affected references**

- `contracts/routeseal/src/lib.rs:494–540`
- `contracts/routeseal/tests/adversarial_suite.rs:1056–1120`
- `contracts/routeseal/tests/common/mod.rs:32–51,110–121`
- `Docs/Architecture/decision-register.md:148–157`
- `Docs/Architecture/technical-design-note.md:319–322`
- `soroban-env-host-29.0.1/src/host.rs:2551–2574`

**Evidence**

The settlement implementation performs the following sequence.

1. Requires buyer authorization.
2. Writes settled mandate, invoice index, and receipt.
3. Checks the buyer's SAC balance.
4. Calls `try_transfer`.
5. Maps a returned transfer failure to `TokenTransferFailed`.

T-22 independently passed both failure cases.

| Case | Observed result |
|---|---|
| Buyer balance below payment amount | `Err(Ok(TokenTransferFailed))` |
| SAC recipient deauthorized | `Err(Ok(TokenTransferFailed))` |

Both cases verify rollback of mandate status, invoice index, receipt, and balances.

However, the second case explicitly expects the same typed error as the first. It does not demonstrate `Err(Err(InvokeError::Abort))`.

The inspected host source distinguishes recoverable errors from non-recoverable errors. Recoverable errors can reach the contract through `try_call`, while non-recoverable errors propagate through the host.

Additionally, the harness uses SDK-generated contract addresses. The SDK implementation of `Address::generate` constructs `ScAddress::Contract` at `soroban-sdk-29.0.1/src/address.rs:429–434`. This differs from the classic G-account trustline scenario planned for the demo.

**Impact**

I-05 has good local rollback evidence. The complete DEC-14 error boundary and classic trustline failure behavior remain unverified.

**Recommended remediation**

Separate the acceptance evidence into balance pre-check failure, recoverable SAC failure, and genuine host-abort behavior. Align the documentation with the results observed on the target protocol.

**Regression test**

Use the approved RSDEMO Testnet SAC with classic accounts. Record the actual failure classification and verify the mandate, index, receipt, buyer balance, and recipient balance after rejection.

---

#### SEC-02 — T-21 proves sequential replay rejection only

**Severity:** Medium  
**Status:** Confirmed  
**Confidence:** High

**Affected references**

- `contracts/routeseal/tests/adversarial_suite.rs:1020–1053`
- `contracts/routeseal/src/lib.rs:441–456,497–505`
- `Docs/Architecture/technical-design-note.md:568`
- `Docs/PRD.md:760`

**Evidence**

T-21 executes two calls sequentially in one `Env`. The first completes before the second begins.

The second correctly returns `MandateTerminal`, and both final balances establish a single payment.

The technical design explicitly requires an additional concurrent RPC submission check.

**Impact**

I-04 is supported by the contract state machine and sequential execution. The competing-transaction acceptance criterion remains incomplete.

**Recommended remediation**

Retain the deterministic unit test and separately record the RPC-level concurrency result.

**Regression test**

Submit independently prepared competing Testnet settlements under controlled conditions and verify that exactly one payment commits, one receipt exists, and the invoice remains permanently settled.

Record the actual rejection reason, including any transaction-level sequencing or footprint rejection.

---

#### SEC-03 — T-28 does not establish independent invoice-to-receipt verification

**Severity:** Medium  
**Status:** Confirmed  
**Confidence:** High

**Affected references**

- `contracts/routeseal/tests/adversarial_suite.rs:1392–1468`
- `contracts/routeseal/src/lib.rs:251–326,507–521`
- `crates/routeseal-canonical/src/invoice.rs:38–51,225–285`
- `test-vectors/invoice-digest-v1.json:9–32`
- `Docs/PRD.md:645–646,676,767`

**Evidence**

T-28 correctly recomputes the golden vector's invoice key and digest, then supplies those values to the contract.

The settlement fixture subsequently uses independently generated harness addresses, the harness SAC, and `h.default_expiry()`.

Consequently, the test establishes that the contract preserves supplied invoice commitments across creation and settlement. It does not establish that the golden payload's buyer, recipient, asset, contract, and expiry correspond to the resulting on-chain records.

The same harness also reads the receipt back. No independent RPC client participates.

**Impact**

I-10 remains unproven. A successful commitment round trip alone cannot establish the complete commercial meaning of a receipt.

**Recommended remediation**

Keep the current test as a commitment-preservation test. Add a separate end-to-end verification fixture whose canonical payload is derived from the actual deployment and settlement records.

**Regression test**

Independently reconstruct the canonical commitment using the actual network, contract, merchant, buyer, recipient, asset, route version, amount, expiry, and invoice reference. Compare its digest against both mandate and receipt, then confirm the transaction result through RPC.

---

#### SEC-04 — Protocol 30 compatibility remains unverified

**Severity:** Medium  
**Status:** Suspected Risk  
**Confidence:** Medium

**Affected references**

- `Cargo.toml:5–6`
- `Cargo.lock:1618–1619`
- `contracts/routeseal/tests/common/mod.rs:32–37`
- `Docs/Architecture/technical-design-note.md:207–211`

**Evidence**

The independently observed toolchain is:

| Component | Version |
|---|---|
| Soroban SDK | 29.0.1 |
| Soroban host | 29.0.1 |
| Stellar CLI | 26.0.0 |
| Stellar XDR bundled with CLI | 26.0.0 |
| Generated local ledger snapshot | Protocol 29 |

The contract successfully compiled through the installed Stellar CLI.

That proves local build compatibility. It does not establish deployment, simulation, authorization, transaction assembly, or runtime compatibility with Protocol 30.

No specific incompatibility was reproduced.

**Impact**

Deployment readiness and live evidence for I-03, I-04, I-05, I-08, and I-10 remain conditional.

**Recommended remediation**

Confirm the target network's protocol through RPC. Validate the built artifact with the actual deployment and transaction tooling before changing SDK or CLI versions.

**Regression test**

Record successful Testnet simulation, deployment, initialization, merchant registration, mandate creation, settlement, and independent receipt retrieval with the pinned toolchain.

---

### Low

#### SEC-05 — T-23 lacks the specified negative authorization assertions

**Severity:** Low  
**Status:** Confirmed  
**Confidence:** High

**Affected references**

- `contracts/routeseal/tests/adversarial_suite.rs:1124–1158`
- `contracts/routeseal/tests/common/mod.rs:310–336`
- `contracts/routeseal/src/lib.rs:481–494,531–540`
- `Docs/Architecture/technical-design-note.md:564`
- `Docs/PRD.md:762`

**Evidence**

T-23 successfully settles a mandate for 777 units and verifies the resulting receipt and balances.

It confirms the positive immutable-term behavior. The PRD and TDN additionally require rejection evidence for mismatched settlement terms with unchanged balances and state.

The public settlement ABI correctly excludes caller-supplied asset and amount arguments. Authorization-tree validation therefore constitutes an important part of this acceptance criterion.

**Impact**

I-01 and I-03 receive positive implementation evidence, with incomplete negative regression coverage.

**Recommended remediation**

Extend T-23 to independently establish that settlement authorization must match the stored payment terms.

**Regression test**

Assert rejection of inconsistent authorization terms and compare complete pre- and post-call mandate, invoice index, receipt, and balances.

---

#### SEC-06 — Event assertions establish presence without validating event identity

**Severity:** Low  
**Status:** Confirmed  
**Confidence:** High

**Affected references**

- `contracts/routeseal/tests/adversarial_suite.rs:53–57,240,250,596`
- `contracts/routeseal/src/events.rs:1–113`
- `contracts/routeseal/src/lib.rs:543–554`
- `Docs/Architecture/technical-design-note.md:348–365,561–564`

**Evidence**

Several tests inspect whether the event collection is non-empty.

For example, T-13 checks event presence following an invocation that also performs an external SAC transfer. The assertion does not identify the emitting contract or verify the complete `MandateSettled` event.

**Impact**

Event-schema regressions could escape these assertions. This matters particularly for settlement discovery and I-10.

**Recommended remediation**

Assert the expected RouteSeal contract address, event name, indexed topics, and data fields using the typed event definitions.

**Regression test**

Validate exact event contents for each lifecycle transition and establish that rejected settlements produce no committed settlement event.

---

#### SEC-07 — Rust and TypeScript schema validation have different entry-point semantics

**Severity:** Low  
**Status:** Confirmed  
**Confidence:** High

**Affected references**

- `crates/routeseal-canonical/src/invoice.rs:38–51,73–80,271–275`
- `crates/routeseal-canonical/tests/golden_vectors.rs:57–59`
- `web/src/lib/invoice/invoice.ts:89–116`
- `web/src/lib/invoice/normalize.ts:186–195`

**Evidence**

The Rust `InvoiceDigestInput` structure contains no `schema` field. Canonical payload construction inserts the fixed v1 schema, while schema validation is separately exposed.

The TypeScript canonical payload builder directly calls `assertValidSchema(input.schema)`.

The Rust golden-vector loader explicitly validates a supplied schema before processing the corresponding payload.

This creates different validation responsibilities for callers of the two libraries.

**Impact**

Cross-language consistency is established for the current valid vectors. Invalid or future schema handling depends on callers applying equivalent validation.

Relevant to DEC-03 and I-10.

**Recommended remediation**

Define a single explicit schema-validation boundary for both languages and document whether omitted schema values default to v1.

**Regression test**

Share fixtures covering omitted, valid, unknown, and incorrectly typed schemas. Require matching acceptance or rejection in both implementations.

---

### Informational

#### SEC-08 — TTL threshold arithmetic differs slightly from the decision register

**Severity:** Informational  
**Status:** Confirmed  
**Confidence:** High

**Affected references**

- `contracts/routeseal/src/storage.rs:31–48`
- `Docs/Architecture/decision-register.md:70–76`
- `Docs/Architecture/technical-design-note.md:195–198`

**Evidence**

DEC-05 specifies:

```rust
ceiling * 2 / 3
```

The implementation uses:

```rust
(ceiling / 3) * 2
```

Integer division can make the implemented threshold one ledger lower. The implemented expression also avoids overflow from multiplying an unrestricted `u32` ceiling by two.

The extension target itself is correct.

**Impact**

Negligible practical impact. This is a precise specification-alignment observation, with no demonstrated loss of invoice-lock continuity.

**Recommended remediation**

Document the rounding choice or calculate the exact approved ratio using a widened intermediate.

**Regression test**

Evaluate ceilings with all three possible remainders modulo three, including small and large values.

---

#### SEC-09 — T-29 verifies TTL extension without exercising restoration

**Severity:** Informational  
**Status:** Confirmed  
**Confidence:** High

**Affected references**

- `contracts/routeseal/tests/adversarial_suite.rs:1471–1524`
- `contracts/routeseal/src/storage.rs:13–50,145–183`
- `Docs/PRD.md:768`
- `Docs/Architecture/technical-design-note.md:192–201,570`

**Evidence**

T-29 correctly verifies all three settled entries receive the expected ceiling under the local environment.

The independently captured snapshot reports:

```text
protocol_version = 29
max_entry_ttl    = 6312000
```

The test does not advance through archival and restoration.

Stellar documents automatic restoration of eligible persistent and instance entries beginning with Protocol 23. Actual transaction preparation and footprint handling remain relevant integration responsibilities. [Stellar state archival documentation](https://developers.stellar.org/docs/learn/fundamentals/contract-development/storage/state-archival)

**Impact**

I-04 and I-08 have local retention evidence. End-to-end archival continuity remains deferred.

**Recommended remediation**

Add an explicit restoration integration scenario and capture the resulting contract reads and duplicate-rejection behavior.

**Regression test**

Restore historical settled state through supported simulation or RPC preparation, retrieve the original receipt, and verify that the settled invoice remains locked.

---

## 3. Independent invariant assessment

The classifications below distinguish locally demonstrated behavior from integration-dependent evidence.

| Invariant | Assessment | Independent evidence |
|---|---|---|
| **I-01** No silent destination change | **Supported locally** | Recipient copied from merchant at creation, checked against stored route, and used directly for transfer. `lib.rs:319–320,473–485,536`. |
| **I-02** Merchant authority freshness | **Supported locally** | Active merchant, issuer, route version and recipient checked before settlement. `lib.rs:465–478`. T-15, T-16, T-18. |
| **I-03** Buyer-only spend | **Supported locally, integration pending** | Stored buyer authorization precedes nested SAC transfer. `lib.rs:494,531–536`. T-13 and T-27. SEC-05 remains open. |
| **I-04** Single success | **Supported locally, integration pending** | Terminal mandate rejection and settled-index checks. `lib.rs:294–299,441–456,497–505`. T-20, T-21, T-24. |
| **I-05** Atomicity | **Supported for tested failures** | Effects precede SAC interactions. T-22 confirms rollback for two typed failures. Genuine host-abort evidence pending. |
| **I-06** Issuer limits | **Supported locally** | Issuer operations are limited to registry and route administration. T-27 rejects issuer settlement and cancellation. |
| **I-07** Supplier limits | **Supported by inspection, partial tests** | Merchant admin proposes routes. Issuer approval is separate. Buyer remains required for settlement and cancellation. |
| **I-08** Invoice lock continuity | **Supported locally, restoration pending** | Scoped active and settled pointers, checked revision increments, explicit cancellation or expiration. T-10, T-17, T-24–26, T-29. |
| **I-09** Route continuity | **Supported locally** | Checked route-version increment and exact version comparison. T-16 demonstrates A → B → A remains stale. |
| **I-10** Transparent proof | **Pending WS-5** | Receipt persistence and commitment round trip demonstrated. Independent walletless verification and confirmed transaction evidence remain incomplete. |

### Authorization control review

| Mutating entry point | Required authority | Implementation |
|---|---|---|
| `__constructor` | Deployment initialization | `lib.rs:30–37` |
| `propose_merchant` | Stored `config.issuer` | `lib.rs:50–51` |
| `accept_merchant` | Stored `pending.admin` | `lib.rs:83–93` |
| `propose_route` | Stored `merchant.admin` | `lib.rs:131–145` |
| `approve_route` | Stored `config.issuer` | `lib.rs:176–192` |
| `revoke_merchant` | Stored `config.issuer` | `lib.rs:220–230` |
| `create_mandate` | Explicitly authorized buyer | `lib.rs:251–268` |
| `cancel_mandate` | Stored `mandate.buyer` | `lib.rs:354–360` |
| `expire_mandate` | Permissionless after expiry | `lib.rs:390–404` |
| `settle_mandate` | Stored `mandate.buyer` | `lib.rs:430–494` |

`create_mandate` necessarily receives the buyer argument because the new mandate does not yet exist. The contract immediately calls `buyer.require_auth()`.

Settlement and cancellation derive their buyer authority from persisted mandate state.

The constructor relies on deployment-time provisioning of the correct issuer and approved SAC. Independent deployment configuration verification remains necessary.

### Settlement ordering

The reviewed settlement control flow agrees with the principal TDN §4 requirements.

| Order | Operation | Lines in `src/lib.rs` |
|---:|---|---|
| 1 | Load configuration and mandate | 436–438 |
| 2 | Validate mandate and invoice lock | 441–456 |
| 3 | Check expiry | 459–462 |
| 4 | Validate merchant and immutable route | 465–478 |
| 5 | Validate expected recipient, asset and amount | 481–491 |
| 6 | Require stored buyer authorization | 494 |
| 7 | Write settled mandate | 497–501 |
| 8 | Write settled invoice index | 503–505 |
| 9 | Persist receipt | 507–521 |
| 10 | Extend storage TTL | 523–528 |
| 11 | Read token balance and attempt transfer | 531–540 |
| 12 | Emit settlement event | 543–554 |

The transfer destination is `mandate.recipient`.

`expected_recipient` acts solely as an assertion parameter, consistent with DEC-02.

---

## 4. T-01 through T-29 test-quality assessment

**All 29 tests passed independently.**

Quality classifications describe the evidence supplied by each test.

- **Strong** — Meaningful direct assertions supporting the principal requirement.
- **Partial** — Useful test with material acceptance assertions remaining.
- **Integration pending** — Local behavior established, additional external evidence required.

All line references in this table refer to `contracts/routeseal/tests/adversarial_suite.rs`.

| Test | Lines | Quality | Assessment |
|---|---:|---|---|
| T-01 | 20–69 | Strong | Separate authority calls, pending fields, activation, version and pending removal. Event identity remains unchecked. |
| T-02 | 72–102 | Strong | Missing and incorrect authorization both abort. Checks no pending or active merchant. |
| T-03 | 105–142 | Strong | Pending merchant payment rejection and wrong-admin rejection. Pending state retained. |
| T-04 | 145–183 | Strong | Duplicate pending and active merchant IDs rejected with exact errors. |
| T-05 | 186–219 | Strong | Three wrong signers, zero nonce and repeated nonce rejected. Active route preserved. |
| T-06 | 222–254 | Strong | Separate admin and issuer authority, version increment, destination change and proposal removal. |
| T-07 | 257–288 | Strong | Wrong authorities and wrong nonce rejected. Route and proposal retained. |
| T-08 | 291–348 | Strong | Balances unchanged, exact route snapshot and deterministic ID comparison. Independent XDR fixture desirable. |
| T-09 | 351–378 | Partial | Wrong buyer authority rejected and invoice index absent. Add complete mandate and balance postconditions. |
| T-10 | 381–416 | Strong | Same live invoice key rejected despite changed digest. Add original index equality assertion. |
| T-11 | 419–490 | Strong | Zero, negative, over-maximum and wrong asset rejected. Minimum and maximum accepted. |
| T-12 | 493–536 | Strong | Current, past and over-horizon timestamps rejected. Exact maximum horizon accepted. |
| T-13 | 539–648 | Strong | Missing authorization rejected, explicit nested SAC authorization, captured root and child functions, exact balances, mandate, index and receipt. |
| T-14 | 651–693 | Strong | Incorrect destination assertion rejected. Buyer, recipient and alternate balances checked. Mandate stays active. |
| T-15 | 696–732 | Strong | Prior route stale, original recipient preserved, three balance checks. |
| T-16 | 735–769 | Partial | Correct A → B → A version rejection. Missing full post-rejection state and balance assertions. |
| T-17 | 772–840 | Strong | Stale cancellation, revision increment, destination update, successful reissue settlement and old terminal state. |
| T-18 | 843–925 | Strong | Revocation preserves paid receipt, blocks settlement, creation, route proposal and repeat revocation. Unauthorized revocation coverage remains desirable. |
| T-19 | 928–981 | Strong | Settlement succeeds one second before expiry and fails at equality. |
| T-20 | 984–1017 | Strong | Repeat settlement rejected with exact terminal error and single-transfer balances. |
| T-21 | 1020–1053 | Integration pending | Sequential single-winner demonstration. Concurrent RPC execution outstanding. |
| T-22 | 1056–1121 | Integration pending | Excellent typed-failure rollback assertions. Does not establish genuine host-abort or classic-account trustline behavior. |
| T-23 | 1124–1158 | Partial | Positive immutable asset and amount behavior established. Required negative settlement assertions missing. |
| T-24 | 1161–1204 | Strong | Settled cancellation and invoice reuse independently rejected. |
| T-25 | 1207–1263 | Strong | Cancellation clears active pointer, retains revision and permits revision two. |
| T-26 | 1266–1351 | Strong | Early expiration rejected, permissionless exact-boundary expiration, reissue and cancellation after expiry. |
| T-27 | 1354–1389 | Partial | Issuer settlement and cancellation rejected. Buyer balance and active status checked. Extend to complete index, receipt and recipient assertions. |
| T-28 | 1392–1468 | Integration pending | Golden commitments and storage round trip established. Independent commercial-term verification remains outstanding. |
| T-29 | 1471–1524 | Integration pending | Exact TTL equality verified for mandate, index and receipt. Restoration remains outstanding. |

### MockAuth harness assessment

The harness uses explicit authorization trees.

Relevant references:

- `tests/common/mod.rs:97–137` — SAC administration and explicit auth helpers.
- `tests/common/mod.rs:139–258` — merchant lifecycle authorization.
- `tests/common/mod.rs:261–308` — mandate creation and cancellation.
- `tests/common/mod.rs:310–336` — nested settlement authorization.
- `tests/adversarial_suite.rs:577–617` — explicit settlement tree and recorded authorization inspection.

T-13 supplies the expected authorization hierarchy.

```text
Buyer
└── RouteSeal.settle_mandate
    └── SAC.transfer
```

The test independently checks the recorded buyer, root contract and function, child contract and function, and invocation count.

No usage of either prohibited blanket authorization mock was found.

Explicit `MockAuth` provides meaningful invocation matching. It does not establish real wallet signatures, account thresholds, transaction-source credential handling, or live nonce and authorization-expiration enforcement.

---

## 5. Missing security and boundary tests

These are recommended defensive regression and acceptance tests. Their absence is not evidence that the corresponding contract behavior is defective.

| Priority | Test area | Required evidence |
|---|---|---|
| P0 | SAC rollback | Classic-account transfer rejection, actual error classification, complete rollback. |
| P0 | Competing settlements | Independent RPC submissions, single committed transfer and receipt. |
| P0 | Authorization completeness | Required settlement authorization components independently demonstrated. |
| P0 | Receipt verification | Actual deployment-bound invoice reconstruction and independent RPC reads. |
| P0 | Protocol compatibility | Protocol 30 simulation and transaction confirmation. |
| P1 | Unauthorized revocation | Stored issuer authority and unchanged merchant/proposal state. |
| P1 | Supplier role limits | Supplier cannot cancel or settle a buyer mandate. |
| P1 | Expired and stale locks | Reissue remains blocked until explicit lifecycle finalization. |
| P1 | Terminal revocation | Existing route proposals cleared and terminal merchant state retained. |
| P1 | Counter boundaries | Checked route-version and invoice-revision arithmetic at `u32::MAX`. |
| P1 | Proposal nonce boundaries | Validity and lifecycle semantics at zero and `u64::MAX`. |
| P1 | Timestamp boundaries | Minimum valid future expiry and saturating arithmetic near `u64::MAX`. |
| P1 | TTL boundaries | Low network ceilings, standard tier, instance storage and threshold rounding. |
| P1 | Restoration | Historical invoice lock and receipt remain authoritative after restoration. |
| P1 | Exact events | Typed event identity, topics and payload equality. |
| P2 | Canonicalization | Shared invalid-schema behavior and additional Unicode fixtures. |
| P2 | Mandate ID interoperability | Independently generated fixed XDR preimage and resulting identifier. |

---

## 6. Storage, canonicalization and protocol observations

### 6.1 Storage integrity

`contracts/routeseal/src/types.rs:5–15` defines a single `DataKey` enumeration with seven distinct variants.

| Key | Storage tier | Reviewed behavior |
|---|---|---|
| `Config` | Instance | Constructor initialization and instance TTL extension |
| `PendingMerchant` | Persistent | Removed on acceptance |
| `Merchant` | Persistent | Retained across lifecycle transitions |
| `RouteProposal` | Persistent | Removed on approval or revocation |
| `Mandate` | Persistent | Critical tier upon settlement |
| `InvoiceIndex` | Persistent | Critical tier upon settlement |
| `Receipt` | Persistent | Critical tier |

All reviewed RouteSeal storage access complies with the prohibition on temporary state.

The invoice index key includes the complete `(buyer, merchant_id, invoice_key)` scope.

### 6.2 Integer and timestamp validation

| Boundary | Implementation | Assessment |
|---|---|---|
| Amount minimum | `lib.rs:275` | Correct |
| Amount maximum | `lib.rs:23,275` | `i64::MAX` enforced |
| Expiry minimum | `lib.rs:279–281` | Strictly future |
| Expiry maximum | `lib.rs:22,280` | 90 days, saturating addition |
| Settlement equality | `lib.rs:459–461` | Equality rejected |
| Permissionless expiry | `lib.rs:397–403` | Equality accepted |
| Route version | `lib.rs:194–199` | Checked increment |
| Invoice revision | `lib.rs:301–305` | Checked increment |
| Proposal nonce | `lib.rs:139–145` | Nonzero and increasing over an existing pending proposal |
| TTL ceiling | `storage.rs:13–17` | Saturating subtraction |

The reviewed proposal nonce implementation corresponds to DEC-07's pending-proposal replacement rule. It does not maintain a lifetime nonce counter across completed proposals.

### 6.3 Canonicalization and identifier separation

The three identifiers have distinct purposes and serialization contracts.

| Identifier | Serialization | Relevant references |
|---|---|---|
| `invoice_key` | Domain-separated, length-prefixed binary framing | Rust `invoice.rs:167–223`, TS `invoice.ts:33–86` |
| `invoice_digest` | Versioned JCS payload encoded as UTF-8 | Rust `invoice.rs:225–285`, TS `invoice.ts:89–136` |
| `mandate_id` | Domain-separated Soroban contract-type XDR | `types.rs:126–153` |

The invoice-key implementation uses big-endian field lengths, raw merchant-ID bytes, normalized invoice ID, and the expected domain.

Both canonicalization implementations use NFC, selected ASCII whitespace normalization, ASCII-only uppercase conversion and UTF-8 byte-length bounds.

The digest uses a decimal-string amount and integer route version and expiry.

The independent golden-vector check covered:

| Fixture group | Count |
|---|---:|
| Valid vectors | 12 |
| Invalid supplier invoice IDs | 7 |
| Equivalence pairs | 3 |

All 12 valid vectors independently matched their canonical JSON, framed preimage, invoice key and invoice digest through a separate Node.js calculation.

The Rust and TypeScript test suites also passed.

**Important qualification:** Distinct serialization domains establish intended semantic separation. They do not provide a mathematical guarantee that arbitrary 32-byte values can never coincide. At the contract ABI boundary, these commitments remain `BytesN<32>` values supplied by the caller.

The reviewed contract derives `mandate_id` internally. Invoice key and digest correctness depend on consistent off-chain construction and independent verification.

### 6.4 Contract errors

`contracts/routeseal/src/errors.rs:6–23` defines the expected contiguous error taxonomy from 1 through 16.

The observed tests distinguish:

- Typed contract-domain errors.
- Missing or incorrect authorization producing `InvokeError::Abort`.
- Insufficient balance producing typed error 16.
- The tested deauthorized SAC transfer producing typed error 16.

DEC-14 remains applicable. Frontend error handling should be validated against actual RPC results, including errors that never become a typed contract return value.

### 6.5 SDK and verification commands

The following commands completed successfully against an isolated archive of the exact reviewed commit.

```powershell
$env:ROUTESEAL_REQUIRE_GOLDEN_VECTORS = '1'
cargo test --workspace --locked --quiet
```

```text
Contract unit tests          2 passed
Adversarial suite           29 passed
Canonicalization units      18 passed
Golden-vector tests          3 passed
-------------------------------------
Total                       52 passed
```

```powershell
stellar contract build --package routeseal
```

```text
Build Complete
Exit code 0
```

```powershell
npm test -- src/lib/invoice/invoice.test.ts
```

```text
Test Files  1 passed
Tests       27 passed
```

I used an external temporary archive because Soroban SDK 29.0.1 enables automatic test snapshot output by default. This preserved the requested read-only worktree.

The repository-wide PowerShell scripts and Clippy were not run. Verification was limited to the scoped commands above and read-only source inspection.

---

## 7. Deferred Testnet and UI-dependent checks

### Testnet integration

| Check | Acceptance evidence |
|---|---|
| Protocol 30 | RPC-confirmed network version and successful contract execution |
| DEC-08 | Genuine RSDEMO classic asset and deployed protocol SAC |
| Deployment configuration | Correct issuer, asset, contract ID and schema version |
| Real authorization | Wallet-signed settlement with expected nested invocation |
| T-21 | One committed payment under competing submissions |
| T-22 | Classic-account transfer failure and complete rollback |
| T-29 | Persistent restoration and uninterrupted settled invoice lock |
| DEC-14 | Actual RPC failure classifications captured and mapped |

### WS-5 and frontend integration

The following checks remain outside the reviewed invoice-library scope.

- Walletless `/verify/:id` verification.
- Confirmation that approval and pending transaction hashes never display as paid.
- Reconciliation of receipt, mandate, canonical invoice and confirmed transaction evidence.
- Historical verification following merchant revocation or route changes.
- DEC-11 transaction discovery and post-retention fallback.
- DEC-09 wallet integration and network matching.
- T-30 wrong-network and token-decimal handling.
- Required Testnet, “Demo issuer attested” and “No funds reserved” disclosures.

No deployment, live settlement, wallet invocation, or frontend verification claim is made by this review.

---

## 8. Recommended remediation order

| Order | Action | Findings | Release gate |
|---:|---|---|---|
| 1 | Establish Protocol 30 deployment and simulation compatibility | SEC-04 | Testnet integration |
| 2 | Capture genuine SAC rejection and host-error evidence | SEC-01 | Atomic settlement acceptance |
| 3 | Strengthen negative settlement authorization coverage | SEC-05 | Authorization acceptance |
| 4 | Execute competing RPC settlement scenario | SEC-02 | Single-payment acceptance |
| 5 | Establish independent receipt and invoice verification | SEC-03 | WS-5 / I-10 |
| 6 | Validate restoration continuity | SEC-09 | Archival acceptance |
| 7 | Strengthen typed event and schema tests | SEC-06, SEC-07 | Regression quality |
| 8 | Reconcile TTL threshold rounding | SEC-08 | Specification precision |

## Final disposition

**WS-3 verdict: CONDITIONAL GO for controlled Testnet integration.**

The baseline demonstrates a coherent non-custodial design, explicit role authorization, immutable destination enforcement, terminal invoice locking, checks-effects-interactions ordering, and successful local rollback behavior.

The most important remaining work is obtaining the missing live integration evidence and strengthening the tests whose current assertions fall short of their stated acceptance criteria.

**Repository integrity:** Final `git status --short` and `git diff --stat HEAD` were clean. No repository files were created, modified or deleted. No commits, merges, deployments, or additional agents were invoked.

The isolated verification directory remains under `%TEMP%\rs-ws3-1797641231118` because automatic policy review blocked its recursive cleanup. It is outside the repository and worktree.

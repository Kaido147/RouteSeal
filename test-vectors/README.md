# RouteSeal Test Vectors (`test-vectors/`)

This directory holds cross-language deterministic canonicalization and hashing test vectors shared between the Soroban Rust contract tests and the TypeScript reference implementation (`web/src/lib/invoice/`).

## Specification References

- [Docs/PRD.md](../Docs/PRD.md) (`§9.6`, `§16.3`)
- [Docs/Architecture/technical-design-note.md](../Docs/Architecture/technical-design-note.md) (`§5`)
- [Docs/Architecture/decision-register.md](../Docs/Architecture/decision-register.md) (`DEC-01`, `DEC-03`)

## Byte-Level Encoding Rules (`invoice-digest-v1.json`)

### 1. `supplierInvoiceId` Normalization (Exact Order)
1. Apply Unicode **NFC** (`input.normalize("NFC")`).
2. Reject forbidden ASCII control characters: `0x00..=0x08`, `0x0B..=0x0C`, `0x0E..=0x1F`, `0x7F` (`CONTROL_CHAR_NOT_ALLOWED`). Collapsible ASCII whitespace (`0x09` `\t`, `0x0A` `\n`, `0x0D` `\r`, `0x20` `' '`) is allowed.
3. Trim leading and trailing ASCII whitespace (`' '`, `'\t'`, `'\n'`, `'\r'`).
4. Collapse contiguous internal runs of ASCII whitespace (`[ \t\r\n]+`) to a single ASCII space `' '` (`0x20`).
5. ASCII-uppercase **only** `a..=z` -> `A..=Z` (non-ASCII characters such as `é`, `ß`, `İ`, `β` remain untouched).
6. Validate UTF-8 byte length is `1..=128` (`0` -> `EMPTY_INVOICE_ID`, `> 128` -> `OVERSIZED_INVOICE_ID`).

### 2. `invoice_key` (`u32_be` Length-Prefixed Binary Framing)
`invoice_key` locks `(buyer, merchant, invoice)` across route updates (deliberately excluding `recipient`, `routeVersion`, `amountAtomic`, and `expiresAt`):

```text
preimage =
    u32_be(24)               || UTF8("routeseal.invoice-key.v1")
 || u32_be(len(network))     || UTF8(network)
 || u32_be(len(contractId))  || UTF8(contractId)
 || u32_be(len(buyer))       || UTF8(buyer)
 || u32_be(32)               || raw_32_bytes(merchantId)
 || u32_be(len(normInvId))   || UTF8(normalizedSupplierInvoiceId)

invoice_key = SHA-256(preimage)
```

### 3. `invoice_digest` (RFC 8785 JCS)
`invoice_digest` commits to exact commercial and routing terms over the 11-key `routeseal.invoice-digest.v1` payload (`amountAtomic`, `assetContractId`, `buyer`, `contractId`, `expiresAt`, `merchantId`, `network`, `recipient`, `routeVersion`, `schema`, `supplierInvoiceId`):

```text
invoice_digest = SHA-256(UTF8(RFC8785-JCS(payload)))
```

- Object keys sorted by UTF-16 code units, no insignificant whitespace.
- Strings escaped per RFC 8785 §3.2.2.2 (`\"`, `\\`, `\b`, `\f`, `\n`, `\r`, `\t`, `< 0x20` as `\u00xx`; `/` is **not** escaped).
- **Schema Validation Boundary (`SEC-07`):**
  - Omitted `schema` (`None` in Rust / `undefined` in TypeScript) defaults to `"routeseal.invoice-digest.v1"`.
  - Explicit `"routeseal.invoice-digest.v1"` is accepted identically.
  - Any other string (including `""`, unknown versions such as `"routeseal.invoice-digest.v2"`, or whitespace-padded strings) or any non-string JSON value (`null`, numbers, booleans, objects) is **rejected** (`CanonicalError::InvalidSchema` / serde deserialization error in Rust; `InvoiceValidationError('INVALID_SCHEMA')` in TypeScript).

## `invoice-digest-v1.json` Schema & Catalog

- `specVersion`: `"routeseal.test-vectors.v1"`
- `algorithms`: `{ digestSerialization: "RFC8785-JCS-UTF8", keyFraming: "u32be-length-prefixed-v1", hash: "SHA-256" }`
- `validVectors` (12 vectors):
  - `vec-01-standard-invoice`: Trimming + ASCII lowercase normalization.
  - `vec-02-route-v2-reissue`: Route v2 reissue (same `invoice_key` as `vec-01`, different `invoice_digest`).
  - `vec-03-mixed-whitespace`: Tabs, CR, LF, and repeated spaces collapsed to single `0x20`.
  - `vec-04-unicode-nfc-nfd`: NFD combining accent normalized to NFC (`Cafe\u0301-01` -> `CAFE\u00e9-01`).
  - `vec-05-ascii-uppercase-only`: Non-ASCII `ß` and `β` untouched while ASCII uppercases.
  - `vec-06-min-length-1-byte`: 1-byte minimum boundary (`"a"` -> `"A"`).
  - `vec-07-max-length-128-bytes-ascii`: 128-byte ASCII maximum boundary.
  - `vec-08-max-length-128-bytes-multibyte-utf8`: 128-byte multibyte UTF-8 maximum boundary.
  - `vec-09-jcs-special-chars`: RFC 8785 escaping of `"` and `\` without escaping `/`.
  - `vec-10-domain-and-network-separation`: Network and contract domain separation.
  - `vec-11-boundary-collision-pair-a` / `vec-12-boundary-collision-pair-b`: Shifted field boundaries proving `u32_be` framing prevents concatenation collisions.
- `invalidSupplierInvoiceIdVectors` (7 vectors): Empty, whitespace-only, NUL (`0x00`), DEL (`0x7F`), VT (`0x0B`), 129-byte ASCII, and 129-byte multibyte UTF-8.
- `equivalencePairs` (3 pairs): Cross-vector assertions for `invoice_key` equality and separation.
- `schemaValidationVectors` (6 vectors): Cross-language schema boundary assertions covering omitted defaulting to v1 (`schema-01-omitted-defaults-v1`), explicit v1 (`schema-02-explicit-v1-valid`), unknown v2 (`schema-03-unknown-v2-rejected`), empty string (`schema-04-empty-string-rejected`), whitespace-padded string (`schema-05-whitespace-padded-rejected`), and non-string JSON value (`schema-06-non-string-rejected`).

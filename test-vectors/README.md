# RouteSeal Test Vectors (`test-vectors/`)

This directory holds cross-language deterministic canonicalization and hashing test vectors shared between the Soroban Rust contract tests and the TypeScript frontend (`web/src/lib/invoice/`).

## Planned Artifact (`WS-1`)

- **`invoice-digest-v1.json`** (to be implemented in **WS-1: Canonicalization & Test Vectors**):
  - **Specification:** [Docs/PRD.md](../Docs/PRD.md) (`§9.6`, `§16.3`), [Docs/Architecture/technical-design-note.md](../Docs/Architecture/technical-design-note.md) (`§5`), and [Docs/Architecture/decision-register.md](../Docs/Architecture/decision-register.md) (`DEC-03`).
  - **`invoice_digest`:** `SHA-256(UTF8(RFC8785-JCS(payload)))` over the versioned `routeseal.invoice-digest.v1` payload (`amountAtomic` as base-10 string, integer `routeVersion` and `expiresAt`, lexicographically sorted ASCII keys, no insignificant whitespace).
  - **`invoice_key`:** `SHA-256` over `u32_be` length-prefixed binary framing (`routeseal.invoice-key.v1 || network || contractId || buyer || raw_32_bytes(merchantId) || normalizedSupplierInvoiceId`), where `supplierInvoiceId` is normalized via Unicode `NFC`, trim, internal ASCII whitespace collapse to `' '`, control-char rejection, `1..=128` UTF-8 bytes, and ASCII uppercase.

> **Status:** Directory prepared in WS-0C. Vector generation and cross-language assertions will be added in WS-1.

# RouteSeal — Hackathon Release Roadmap (`H0`–`H4`) & Deferred Track B Register

**Status:** Approved (`2026-12-20`) — **Execution Gate: Stopped prior to `H0` pending explicit implementation authorization.**  
**Authoritative References:** [PRD.md](../PRD.md) (Appendix D), [technical-design-note.md](technical-design-note.md) (§9), [decision-register.md](decision-register.md) (`DEC-01`–`DEC-14` & `HACK-01`–`HACK-06`), [AGENTS.md](../../AGENTS.md).

---

## 1. Guiding Objective & Stack

Deliver **one complete, realistic, publicly accessible daily business payment application** on Stellar Testnet (`RSDEMO`) at **`$0/mo`** without modifying `RouteSealContract v1` (`CDSFQT7BTU75GMJ7RUDGCY4V76ITV42SFBDCX22HCFJ76Z74DA4I644T`) or weakening walletless `/verify/:id`.

- **Approved Track A Stack (`HACK-01`):** **Cloudflare Workers (with Static Assets) Free + Neon Free (Postgres + Neon Auth Managed Better Auth)** — 2 services total, zero R2, zero KV, zero background Cron.
- **Orchestration Policy:**
  - **Neon Lead:** Orchestrator, integration, decisions, and quality gates.
  - **Neon Engineer:** Backend API, Neon Auth JWKS, Postgres RLS, Stellar integration, and complex engineering.
  - **Hydrogen Worker:** Frontend workflows, UI integration, tests, and routine tasks.
  - **Carbon Architect:** Consulted only when architecture or security questions justify it.
  - **Codex Astra:** Optional independent specialist; not invoked by default.

---

## 2. `H0`–`H4` Implementation Roadmap & Acceptance Criteria

### `H0` — Client Security Hardening, Trustline UX & SPA Hosting Config
- **Relative Effort:** `S` (1–2 days) | **Dependencies:** Explicit user authorization to begin `H0`.
- **Scope:**
  - Wire existing `submitChangeTrust` (`RSDEMO`) helper to a 1-click UI button on `/supplier` (and onboarding).
  - Add client-side pre-sign `SorobanAuthorizationEntry` + nested SAC `subInvocations` summary (`PROD-07` Phase 1) before Freighter/Varial signing.
  - Add 1-click `RestoreFootprintOp` archival recovery (`PROD-05` client part) in `web/src/lib/contract/client.ts` and friendly archival notice in `web/src/lib/verifier/verifier.ts`.
  - Deduplicate ScVal decoders between `verifier.ts` and `scval.ts`; replace `@creit.tech/stellar-wallets-kit` `defaultModules()` to clear transitive advisories; align StrKey validation; fix `deployments/README.md` schema drift.
  - Add `wrangler.jsonc` configured for Cloudflare Workers Static Assets (`not_found_handling: "single-page-application"`).
- **Parallel Tracks:** Neon Engineer (auth-tree summary, `RestoreFootprintOp`, decoder dedup) + Hydrogen Worker (`changeTrust` UI, wallet-kit cleanup, `wrangler.jsonc`, docs).
- **Acceptance Criteria:**
  - `scripts/web-check.ps1` and `scripts/contract-check.ps1` pass (`0` regressions; `contracts/routeseal/` untouched).
  - Pre-sign UI clearly displays exact `buyer`, `recipient`, `amount`, and `"No funds reserved"` / `"Transfers tokens now"` before wallet popup.

### `H1` — Minimal Backend API, Neon Auth, 6-Table `FORCE RLS` DB & **Mandatory Deployed Integration Check**
- **Relative Effort:** `M` (2–3 days) | **Dependencies:** `H0`.
- **Scope:**
  - Provision Neon Free Postgres + Neon Auth and create the 6-table schema (`neon_auth.user`, `business_profiles`, `contacts`, `invoices`, `payments_cache`, `tx_submissions`) with `NOBYPASSRLS` role (`routeseal_app`) and `ENABLE` + `FORCE ROW LEVEL SECURITY` via `withUserHttpTx` (`sql.transaction`).
  - Implement Hono API (`api/`) on Cloudflare Workers Free with Neon Auth EdDSA JWKS verification (`jose` validating signature, `iss`, `exp`, `sub`).
  - Implement CRUD endpoints for `business_profiles`, `contacts`, `invoices`, public read-only `GET /api/public/pay/:requestId` (exact public field projection, non-draft only), anti-spoofing `POST /api/sync/tx`, and bounded `POST /api/sync/refresh` (max `100` events/call, cursor pagination, `gapDetected` flag, 4 explicit tx states: `Submitted`, `Pending Confirmation`, `Verified Settlement`, `Unknown`).
- **Parallel Tracks:** Neon Engineer (DB/RLS schema, JWKS auth, anti-spoofing sync) + Hydrogen Worker (CRUD routes, unit/validation tests).
- **MANDATORY `H1` DEPLOYED INTEGRATION CHECK GATE (`HACK-01`, `HACK-02` — MUST PASS BEFORE `H2`):**
  1. Deploy the minimal Worker + Neon Free instance to a real `*.workers.dev` URL (do **not** rely solely on `wrangler dev`).
  2. Verify real Neon Auth signup/login, JWT issuance, JWKS verification (`iss`, `exp`, invalid/expired token rejection), and session behavior end-to-end on the deployed Worker.
  3. Measure actual Worker CPU time (confirming safe margin under the `10 ms` Free limit) and Neon compute/storage behavior; record measured results.
  4. Verify `NOBYPASSRLS` negative-tenant RLS tests pass (Tenant A cannot read/edit Tenant B rows; unauthenticated callers cannot read drafts or private fields).
  5. Verify spoofed or unrelated `txHash` submitted to `POST /api/sync/tx` is rejected and cannot mark an invoice paid.

### `H2` — Daily Business Workspace UI & Hosted `/pay/:requestId` Flow
- **Relative Effort:** `M–L` (3–4 days) | **Dependencies:** `H1` Deployed Integration Check passed.
- **Scope:**
  - Build `/login`, `/signup`, `/app/onboarding` (Business Profile + optional Linked Wallet + 1-click `Add RSDEMO Trustline`, explicitly labeling the 4 identity layers per `HACK-03`).
  - Build `/app/dashboard` (KPIs, Action Queue, recent activity), `/app/contacts` (named suppliers/customers + live Testnet RPC `get_merchant` verification badge + Demo Issuer helper), and `/app/invoices` + `/app/invoices/new`.
  - Upgrade `/pay/:requestId` to load hosted public invoice fields (with `#p=` fallback), support both logged-in and guest buyers, run live browser RPC `get_merchant` tamper check, execute **Approve Payment Terms** (`create_mandate`) → **Pay Approved Invoice** (`settle_mandate` + `POST /api/sync/tx`), and provide guided **Outdated Payout Account (`v1 → v2`)** cancel + re-approve recovery.
- **Parallel Tracks:** Hydrogen Worker (owner workspace pages & UX states) + Neon Engineer (hosted `/pay/:requestId`, post-tx sync integration, stale-route reissue).
- **Acceptance Criteria:**
  - Complete business flow works end-to-end on Testnet without CLI steps.
  - Creating a website account clearly shows `"Not yet an attested on-chain merchant"` until attested via Demo Issuer + Admin accept.
  - Incognito guest buyer can open `/pay/:requestId`, approve terms (0 funds moved), and settle; tampered recipient and `v1 → v2` stale route block cleanly.

### `H3` — Searchable Payment History, Print Receipt, CSV Export & Copy Polish
- **Relative Effort:** `S–M` (1–2 days) | **Dependencies:** `H2`.
- **Scope:**
  - Build `/app/payments` with search/filter (counterparty, invoice #, status), `Refresh from chain` button (`POST /api/sync/refresh` + honest 7-day RPC retention/gap banner), explicit 4-state badges (`Submitted`, `Pending Confirmation`, `Verified Settlement`, `Unknown`), formula-sanitized client-side CSV export, and clean `@media print` receipt view with `/verify/:id` link/QR.
  - Audit every screen for plain-language terminology (`PROD-09`), complete UX states (`loading`, `empty`, `pending`, `stale`, `blocked`, `settled`, `error`), and mandatory `"Stellar Testnet · Demo issuer attested · No funds reserved · RSDEMO (Demo Token — Not USDC)"` disclosures.
- **Parallel Tracks:** Hydrogen Worker (History UI, CSV, Print Receipt, copy/state polish).
- **Acceptance Criteria:**
  - Search/filter, sanitized CSV download, and 1-page printable receipt work cleanly across desktop and 390px mobile with zero horizontal overflow.
  - Zero raw Soroban error codes leak without plain-English remediation.

### `H4` — Public `$0/mo` Deployment, Live Browser Wallet QA & Demo Verification
- **Relative Effort:** `S` (1 day) | **Dependencies:** `H3`.
- **Scope:**
  - Deploy unified SPA + Hono Worker to public HTTPS `*.workers.dev` URL; verify Neon Auth Trusted Domains and zero leaked secrets.
  - Execute live interactive **Freighter & Varial** browser-extension signing QA across the complete daily business journey + both signature security proofs (tampered recipient / stale route `v1 → v2`, and walletless `/verify/:id` in an incognito window with zero wallet/login).
- **Acceptance Criteria:**
  - Public HTTPS URL live at `$0/mo` with zero console errors and all verification scripts passing.
  - Live Freighter/Varial signing verified for `changeTrust`, `create_mandate`, `settle_mandate`, and `cancel_mandate`.
  - `/verify/:id` independently displays `VERIFIED — PAID ON TESTNET` with zero login, zero wallet, and zero backend dependency.

---

## 3. Explicitly Deferred Production Features (Track B — Do NOT Implement Now)

The following capabilities from the long-term RouteSeal 2.0 research remain documented for post-hackathon evolution and are **strictly out of scope for `H0`–`H4`**:

- Multi-user organization invitations, 5-role enterprise RBAC (`Admin`, `Preparer`, `Signer`, `Auditor`), TOTP MFA, Passkey-only enterprise policies, and SAML/SCIM (WorkOS).
- Classic Stellar `M-of-N` multisig partial-XDR co-signing queues (`PROD-12`).
- `C...` Soroban Passkey Smart Wallets and fee-sponsoring Relayers (`PROD-07` Phase 2).
- Dedicated `3–5s` always-on indexers, `*/5` Workers KV Cron indexers, commercial Archive RPCs, Galexie (`SEP-0054`) historical backfills, and automated TTL Keeper daemons.
- Cloudflare R2 / AWS S3 PDF document upload storage, AWS S3 Object Lock Compliance WORM audit archives, and hash-chained SIEM streaming.
- Transactional email/SMS/Slack notification pipelines and live Xero/QuickBooks OAuth ERP integrations.
- `RouteSealContract v2`, multi-asset Mainnet USDC/EURC support, real legal KYB/sanctions screening, GDPR DPIA, and Mainnet real-value deployment (`PROD-08`, `PROD-14`).

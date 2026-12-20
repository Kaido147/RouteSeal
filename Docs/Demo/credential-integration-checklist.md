# RouteSeal — Cloud Credential Integration & `H4` Deployment Checklist

**Status:** Ready for cloud connection once Cloudflare & Neon accounts are provisioned.  
**Target Stack (`HACK-01`):** Cloudflare Workers (with Static Assets) Free + Neon Free (Postgres + Neon Auth Managed Better Auth) — `$0/mo`, 2 services total.  
**Security Rule:** Never commit `.env`, `.dev.vars`, or real secrets (`DATABASE_URL`, Stellar `S...` keys) to Git.

---

## 1. Provision Neon Free Project & Neon Auth

1. Create a **Neon Free** project at <https://console.neon.tech> (PostgreSQL 16/17).
2. Enable **Neon Auth (Managed Better Auth)** in the Neon Console for your project branch.
3. Record the following non-secret URLs and secret connection string (store secrets locally in `.dev.vars` or Cloudflare Worker Secrets — never in Git):
   - `NEON_AUTH_BASE_URL` (e.g., `https://<project-auth-host>.neonauth.<region>.aws.neon.tech/neondb/auth`)
   - `NEON_AUTH_JWKS_URL` (`<NEON_AUTH_BASE_URL>/.well-known/jwks.json`)
   - `NEON_AUTH_ISSUER` (exact `iss` claim from a freshly issued Neon Auth JWT)
   - `ADMIN_DATABASE_URL` (Neon owner connection string — used **only** to apply migrations)

## 2. Apply PostgreSQL Migrations & Create `NOBYPASSRLS` Role

Run both migrations in order using `psql` (or Neon SQL Editor):

```powershell
# 1. Create the 5 application tables + constraints + indexes (neon_auth.user is managed by Neon Auth)
psql "$env:ADMIN_DATABASE_URL" -f api/migrations/0001_initial_schema.sql

# 2. Create NOBYPASSRLS role (routeseal_app), ENABLE + FORCE ROW LEVEL SECURITY, and SECURITY DEFINER public/sync functions
psql "$env:ADMIN_DATABASE_URL" -f api/migrations/0002_rls_and_roles.sql
```

3. Set a strong password on `routeseal_app` in Neon SQL Editor:
   ```sql
   ALTER ROLE routeseal_app WITH LOGIN PASSWORD '<STRONG_GENERATED_PASSWORD>';
   ```
4. Construct the least-privilege `DATABASE_URL` using the `routeseal_app` role (never use `neondb_owner` at runtime!):
   ```text
   postgresql://routeseal_app:<STRONG_GENERATED_PASSWORD>@<ep-host>-pooler.<region>.aws.neon.tech/neondb?sslmode=require
   ```

## 3. Execute Live PostgreSQL `NOBYPASSRLS` / `FORCE RLS` Negative-Tenant Tests

Before deploying, execute the real PostgreSQL RLS test suite (previously `[UNEXECUTED]` without a live database):

```powershell
$env:TEST_DATABASE_URL = "postgresql://routeseal_app:<PASSWORD>@<ep-host>-pooler.<region>.aws.neon.tech/neondb?sslmode=require"
$env:TEST_ADMIN_DATABASE_URL = "<ADMIN_DATABASE_URL>"
npm --prefix api test
```

Verify that `api/src/db/rls.postgres.test.ts` runs (`2 passed`, `0 skipped`), proving:
- Unconfigured `app.current_user_id` fails closed (`0` rows).
- Tenant A cannot read, update, or delete Tenant B's `business_profiles`, `contacts`, or `invoices`.
- Draft invoices are hidden from `get_public_payment_request(...)`.

## 4. Configure Cloudflare Account, Secrets & Trusted Domains

1. Authenticate Wrangler locally:
   ```powershell
   npx wrangler login
   ```
2. Review [wrangler.jsonc](../../wrangler.jsonc) non-secret `[vars]` (already pre-configured for Testnet contract `CDSFQT7B...644T` & `RSDEMO` SAC `CAJLHHEA...TAWJ`). Set your `NEON_AUTH_BASE_URL`, `NEON_AUTH_JWKS_URL`, and `NEON_AUTH_ISSUER` in `wrangler.jsonc` `[vars]` (or via `wrangler secret put`):
   ```powershell
   npx wrangler secret put DATABASE_URL
   npx wrangler secret put NEON_AUTH_BASE_URL
   npx wrangler secret put NEON_AUTH_JWKS_URL
   npx wrangler secret put NEON_AUTH_ISSUER
   ```
3. Build the production frontend with `VITE_NEON_AUTH_BASE_URL` pointing at your Neon Auth URL (leaving `VITE_API_BASE_URL` empty for same-origin `/api/*`):
   ```powershell
   $env:VITE_NEON_AUTH_BASE_URL = "https://<your-neon-auth-base-url>"
   npm --prefix web run build
   ```
4. Deploy unified SPA + Hono Worker to Cloudflare Workers Free:
   ```powershell
   npx wrangler deploy
   ```
5. Register your deployed `https://routeseal-testnet.<subdomain>.workers.dev` URL in **Neon Auth Trusted Domains** (Neon Console → Auth → Trusted Domains, or `neon neon-auth domain add`) so browser sign-in does not fail with `403 INVALID_ORIGIN`.

## 5. Mandatory `H1` Deployed Integration Check & `H4` Live Verification Steps

Execute all five checks against the **live deployed `*.workers.dev` URL** (do not rely solely on `wrangler dev`):

1. **Health & Network Check:**
   - `GET https://<your-worker>.workers.dev/api/health` returns `200 OK` with `authConfigured: true`, `dbConfigured: true`, and `network: "Test SDF Network ; September 2015"`.
2. **Live Neon Auth & JWKS Verification (`HACK-02`):**
   - Sign up and sign in on `/signup` and `/login` with a real email/password.
   - Confirm `Authorization: Bearer <jwt>` is accepted on `GET /api/profile`, and that a tampered or expired JWT returns `401 Unauthorized`.
   - Confirm **Local Dev Preview Mode is completely absent** in the production build.
3. **Free-Tier CPU & DB Measurement (`HACK-01`):**
   - Check Cloudflare Workers Analytics (`CPU time p50/p99`) on `/api/dashboard`, `/api/invoices`, and `/api/sync/tx` — confirm safe margin under the `10 ms` Free limit.
   - Check Neon Console compute usage after idle scale-to-zero.
4. **End-to-End Business Flow & Public `/pay/:requestId` (`HACK-04`):**
   - Create Business Profile, add a Contact, create a Draft invoice (confirm `GET /api/public/pay/:requestId` returns `404` while draft), mark Sent (confirm `GET /api/public/pay/:requestId` returns ONLY the 14 approved public fields).
   - Open `/pay/:requestId` in an **incognito browser** (no login) with **Freighter or Varial** connected to Stellar Testnet; verify live `get_merchant` route match, sign **Approve Payment Terms** (`create_mandate`), and sign **Pay Approved Invoice** (`settle_mandate`).
   - Confirm `POST /api/sync/tx` rejects a spoofed or unrelated `txHash` (`409 Conflict`) and marks the invoice `Verified Settlement` only on a genuine on-chain `MandateSettled` + `get_receipt` match.
5. **Walletless Proof Verification (`SG-05`, `I-10`):**
   - Open `/verify/<mandateId>` in an incognito window with **no wallet and no login**; confirm `VERIFIED — PAID ON TESTNET` loads directly from Stellar Testnet RPC + Horizon with zero `/api/*` dependency.

---

## 6. Reference Templates (Placeholders Only)

- Frontend public env template: [.env.example](../../.env.example)
- Backend Worker env template: [api/.env.example](../../api/.env.example)
- Cloudflare Workers config: [wrangler.jsonc](../../wrangler.jsonc)

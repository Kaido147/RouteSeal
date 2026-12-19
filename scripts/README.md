# RouteSeal Scripts

Developer verification and Stellar Testnet operations scripts for RouteSeal.

## Available Scripts

| Script | Purpose | Usage |
|---|---|---|
| `check-env.ps1` | Verifies `rustc`, `cargo`, `wasm32v1-none` target, `stellar`, `node`, and `npm` are installed and prints versions. | `powershell -ExecutionPolicy Bypass -File scripts/check-env.ps1` |
| `contract-check.ps1` | Runs `cargo fmt --all -- --check`, `cargo test --workspace`, and `stellar contract build`. | `powershell -ExecutionPolicy Bypass -File scripts/contract-check.ps1` |
| `web-check.ps1` | Runs `npm --prefix web run typecheck`, `npm --prefix web run build`, and `npm --prefix web test`. | `powershell -ExecutionPolicy Bypass -File scripts/web-check.ps1` |
| `testnet-seed.ps1` | Idempotently prepares disposable Testnet identities, Friendbot funding, `RSDEMO` trustlines, and bounded `RSDEMO` minting. | `powershell -ExecutionPolicy Bypass -File scripts/testnet-seed.ps1 -DryRun` |
| `deploy-testnet.ps1` | Deploys the `RSDEMO` SAC + `routeseal` Soroban contract on Testnet and writes public metadata to `deployments/testnet.json`. | `powershell -ExecutionPolicy Bypass -File scripts/deploy-testnet.ps1` |
| `verify-testnet.ps1` | Verifies deployed Testnet contract state, `RSDEMO` SAC metadata, and read-only RPC/Horizon invariants. | `powershell -ExecutionPolicy Bypass -File scripts/verify-testnet.ps1` |

## `testnet-seed.ps1` Usage

`scripts/testnet-seed.ps1` wraps `scripts/testnet-seed.mjs` (configured via `scripts/testnet-config.mjs`):

```powershell
# 1. Dry run (validates Testnet guard + amount cap; no file writes, no network calls)
powershell -ExecutionPolicy Bypass -File scripts/testnet-seed.ps1 -DryRun

# 2. Read-only check (queries Testnet RPC getHealth/getNetwork + local identity status)
powershell -ExecutionPolicy Bypass -File scripts/testnet-seed.ps1 -CheckOnly

# 3. Live Testnet seed (requires explicit -ConfirmTestnet safety latch)
powershell -ExecutionPolicy Bypass -File scripts/testnet-seed.ps1 -ConfirmTestnet
powershell -ExecutionPolicy Bypass -File scripts/testnet-seed.ps1 -ConfirmTestnet -BuyerAmount "2500.0000000"
```

## Disposable Identity Roles

All disposable Testnet keypairs are stored exclusively in `.stellar/testnet-identities.json` (gitignored, `0600` permissions) and are never committed or printed to stdout/stderr:

| Role | Purpose | `RSDEMO` Trustline |
|---|---|---|
| `routeseal-issuer` | Mock trusted identity issuer for `__constructor` | No |
| `routeseal-asset-issuer` | Classic `RSDEMO` asset issuer (`DEC-08`, 7 decimals) | No |
| `routeseal-merchant-admin` | Supplier admin for `accept_merchant` & `propose_route` | No |
| `routeseal-recipient-v1` | Initial supplier payout `G...` account | **Yes** |
| `routeseal-recipient-v2` | Rotated supplier payout `G...` account | **Yes** |
| `routeseal-recipient-notrust` | Deliberately has **NO** `RSDEMO` trustline (`SEC-01` / `T-22` rollback test) | **No (Excluded)** |
| `routeseal-buyer` | Buyer `G...` account (receives bounded `RSDEMO` balance) | **Yes** |
| `routeseal-attacker` | Attacker `G...` account for `T-14` negative auth test | No |

## Trustline & Asset Policy (`DEC-08`)

- **Asset:** Classic `RSDEMO` issued by `routeseal-asset-issuer`, labeled `"RSDEMO (Demo Token — Not USDC)"`, `7` decimals.
- **Trustline Limit:** `100000.0000000` `RSDEMO` on `routeseal-buyer`, `routeseal-recipient-v1`, and `routeseal-recipient-v2`.
- **No-Trustline Rollback Fixture:** `routeseal-recipient-notrust` is intentionally excluded from trustline setup to test atomic SAC rollback on missing recipient trustline (`SEC-01` / `T-22`).
- **Bounded Minting:** Buyer minting is capped at `10000.0000000` `RSDEMO` (`MAX_SEED_MINT_AMOUNT`, default `1000.0000000`).

## Testnet-Only Safety Guarantees

- **Hard Network Guard:** `assertTestnetOnly()` refuses execution unless the passphrase is `"Test SDF Network ; September 2015"` and rejects any URL containing `mainnet`, `pubnet`, `horizon.stellar.org`, or `mainnet.sorobanrpc`.
- **Explicit Live Latch:** Live mutations in `testnet-seed.mjs` require `--confirm-testnet` (or `-ConfirmTestnet` in PowerShell).
- **Zero Secrets:** Secret keys (`S...`) are never embedded in source, never printed to logs, and redacted by `redactSecrets()` before error reporting.

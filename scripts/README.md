# RouteSeal Scripts

Developer verification and Testnet operations scripts for RouteSeal.

## Available Scripts

| Script | Purpose | Usage |
|---|---|---|
| `check-env.ps1` | Verifies `rustc`, `cargo`, `wasm32v1-none` target, `stellar`, `node`, and `npm` are installed and prints versions. | `powershell -ExecutionPolicy Bypass -File scripts/check-env.ps1` |
| `contract-check.ps1` | Runs `cargo fmt --all -- --check`, `cargo test --workspace`, and `stellar contract build`. | `powershell -ExecutionPolicy Bypass -File scripts/contract-check.ps1` |
| `web-check.ps1` | Runs `npm --prefix web run typecheck`, `npm --prefix web run build`, and `npm --prefix web test`. | `powershell -ExecutionPolicy Bypass -File scripts/web-check.ps1` |

## Planned Testnet Deploy & Seed Scripts (Future Workstreams)

Per [technical-design-note.md](../Docs/Architecture/technical-design-note.md) and [decision-register.md](../Docs/Architecture/decision-register.md) (`DEC-08`, `DEC-12`), future workstreams will add:

- `deploy-testnet.*`: Deploy the `RSDEMO` classic asset + protocol SAC (`stellar contract asset deploy`) and the `routeseal` Soroban contract (`initialize(issuer, allowed_asset)`).
- `seed-demo.*`: Fund Testnet demo accounts via Friendbot, establish `RSDEMO` trustlines on buyer and supplier (`v1`/`v2`) accounts, mint demo balances, and seed initial merchant/route state.

All deploy/seed scripts must remain Testnet-only and never commit generated secret keys into git.

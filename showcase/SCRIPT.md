# RouteSeal • Build Your Bridge Hackathon / Stellar Passport

Verifiable Merchant Payment Authorization on Stellar & Soroban

54 seconds at 30 fps. The graphics and captions carry the story. No voiceover, music or sound effects.

## 00–08 · The invoice

**Ready to pay. But who gets the money?**

INV-2026-024 shows 1.00 RSDEMO due. The invoice address changes from GBV6IY…Q35X to GDK8AX…7LHZ. The saved address stays put. “Addresses don’t match” appears.

A supplier’s payout address can change before you send a single token.

## 08–17 · The payout route

**RouteSeal. Verify the route before you pay.**

Check the supplier’s payout account and its version on Stellar with Soroban.

Draw the mark. Reveal the merchant registry, demo issuer attestation and Verified Payout Account v1.

## 17–36 · Payment authorization

| Time in seconds | Caption | Action |
| --- | --- | --- |
| 17–19.8 | Review the invoice. | Confirm the invoice number, amount and demo asset. |
| 19.8–22.6 | Check the recipient. | Match the address to the supplier’s on-chain payout route. |
| 22.6–28.6 | First signature • Approve Payment Terms | Sign the exact invoice amount, asset and payout route. Your tokens stay in your wallet. **0 funds moved · Zero escrow** |
| 28.6–33.6 | Second signature • Pay Approved Invoice | Sign again to transfer directly to the contract-bound recipient. Payment and receipt are atomic. Animate the direct transfer only after signing. |
| 33.6–36 | Share the receipt. | Anyone can verify the settlement. |

## 36–47 · Contract checks and public verification

**36–42 • Payment can’t be redirected.** Two separate attempts to settle an existing approval are blocked.

- Tampered recipient. The requested address differs from the approved recipient. `RouteUnauthorized`.
- Outdated Payout Account. The route changes from v1 to v2. The old approval can’t pay the new account. `RouteStale`.

**42–47 • Public proof. No wallet. No login.** Anyone can check the settled receipt on Stellar Testnet.

Show the public `/verify/:id` receipt for a separate successful Testnet transaction. VERIFIED · 1.0000000 RSDEMO · Ledger 6326872 · Mandate df6e592b… · Paid on v1 · Current route v3.

## 47–54 · Closing

Build Your Bridge Hackathon · Stellar Passport

**RouteSeal. Know exactly who you’re paying.**

Built on Stellar and Soroban

- routeseal-testnet.kaido-labs.workers.dev
- github.com/Kaido147/RouteSeal

Throughout the film the footer reads “Stellar Testnet · Demo issuer attested · RSDEMO (Demo Token — Not USDC)” and “No funds reserved · Unaudited”.

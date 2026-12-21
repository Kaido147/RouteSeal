# RouteSeal · Build Your Bridge Hackathon

54.000 seconds · 1,620 frames · 30 fps · 1920 × 1080

English narration by ElevenLabs Sarah (EXAVITQu4vr4xnSDxMaL), eleven_multilingual_v2. Voice only. Scene ranges and audio starts below are minutes and seconds. The final token name is spoken as “R S Demo.”

| Picture | Voice starts | Narration |
| --- | --- | --- |
| 00:00–00:08 · Invoice mismatch | 00:00.600 | Businesses can send money in seconds. But when the address on an invoice changes, who gets paid? |
| 00:08–00:17 · Payout route | 00:08.300 | With RouteSeal, an issuer attests to your supplier’s payout route. A Soroban smart contract on Stellar checks that route when you pay. |
| 00:17–00:22.600 · Invoice and recipient | 00:17.400 | Review the invoice amount and token. Then check the supplier’s account. |
| 00:22.600–00:28.600 · Approval | 00:22.900 | Your first signature approves the terms. No escrow. No funds move or get reserved. |
| 00:28.600–00:36 · Payment and receipt | 00:29.200 | Sign again to send tokens directly to the approved account. You get a receipt at settlement. |
| 00:36–00:42 · Contract checks | 00:36.500 | What if the supplier changes accounts? Your old approval can’t pay the new one. |
| 00:42–00:47 · Public verification | 00:42.500 | Anyone can verify the receipt. No wallet, no login. |
| 00:47–00:54 · Closing | 00:47.700 | Try RouteSeal on Stellar Testnet with our demo token, RSDEMO. |

## Picture cues

- At 00:19.800, switch from invoice INV-2026-024 to the verified payout account on v1.
- The first signature authorizes terms on-chain. Only animate a transfer after the second signature. Show the receipt at 00:33.600.
- Show the two blocked attempts separately from the successful settlement. A changed recipient fails with `RouteUnauthorized`. A newer route version invalidates the old approval with `RouteStale`.
- The public proof is a separate Testnet example, paid on v1 with current route v3. Keep the Testnet, demo issuer, RSDEMO (Demo Token — Not USDC), no funds reserved and unaudited disclosures visible throughout.

## Reproduce

From `showcase/`, use `npm run check`, `npm run render` and `npm run thumbnail`. The local MP3s in `public/audio/` are the approved takes. Rendering requires no ElevenLabs credentials. The master is `output/routeseal-showcase-final.mp4` and the still is `../Docs/Media/showcase-thumbnail.png`.

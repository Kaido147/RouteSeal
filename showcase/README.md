# RouteSeal showcase

A standalone, silent Remotion 4 film. The 1,620-frame composition is named `RouteSealShowcase`. The master is a 54-second 1920 × 1080, 30 fps H.264 MP4 in yuv420p.

## Run locally

Use Node.js and npm (built with Node 24). From this directory run the following commands.

```sh
npm ci
npm run check
npm run preview
```

Choose RouteSealShowcase in Studio. Install FFmpeg and ffprobe on PATH. To render, run `npm run render`. Remotion can provision its own browser. The postrender script checks the pixel format and converts full-range yuvj420p to limited-range BT.709 yuv420p when needed. The equivalent Windows commands with local Chrome follow.

```powershell
npx.cmd remotion render RouteSealShowcase output/routeseal-showcase.mp4 --codec=h264 --pixel-format=yuv420p --browser-executable="C:\Program Files\Google\Chrome\Application\chrome.exe" --concurrency=6
node src/normalize.mjs
```

## Edit

- `SCRIPT.md` contains the timed screen copy and action.
- `src/index.tsx` sets format and duration. Inter Variable and IBM Plex Mono load from npm packages.
- `src/Showcase.tsx` sets chapter starts in absolute frames. Contract checks and public verification have their own shots.
- `src/Flow.tsx` sets the five step offsets relative to frame 510.
- `src/Motion.tsx` animates the RouteSeal SVG geometry from the web brand mark. `src/style.css` holds typography, layout and color. Icons come from Lucide.

## Verify the master

Run from this folder with FFmpeg and ffprobe on PATH.

```powershell
$film = 'output/routeseal-showcase.mp4'
ffprobe -v error -show_entries stream=codec_name,width,height,pix_fmt,r_frame_rate,nb_frames:format=duration,size -of json $film
New-Item -ItemType Directory -Force output/qa-frames
foreach ($second in 3,12,25,32,40,51) {
  ffmpeg -v error -y -ss $second -i $film -frames:v 1 "output/qa-frames/s$second.png"
}
```

Also review the public receipt at 44 seconds. Keep generated `output/` and `node_modules/` out of source commits.

## Testnet scope

The invoice ID and changed address are illustrative. The animation uses no wallet, secrets or network calls. Approval moves and reserves zero tokens. Settlement requires the buyer’s separate signature. The mock issuer attestation is not legal identity verification. This demo is unaudited.

The receipt uses the project's recorded Testnet evidence at ledger 6326872, with v3 as the supplied route snapshot. It is historical, with no live refresh during rendering.

- [Testnet app](https://routeseal-testnet.kaido-labs.workers.dev)
- [Repository](https://github.com/Kaido147/RouteSeal)
- [Settlement transaction](https://stellar.expert/explorer/testnet/tx/9549d798939b8318d9f17eb3f703f6d2b2c24bf7bff5171e0a50ad6132710ad6)
- Contract `CDSFQT7BTU75GMJ7RUDGCY4V76ITV42SFBDCX22HCFJ76Z74DA4I644T`
- Network passphrase `Test SDF Network ; September 2015`
- Mandate `df6e592bf07706eaf03d0e1c1e371213d8139d8a9c3e6d461ed7d0b2a43e0f62`

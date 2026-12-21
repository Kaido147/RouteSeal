import { AbsoluteFill, Audio, Easing, interpolate, Sequence, staticFile, useCurrentFrame } from 'remotion';
import {
  ArrowUpRight,
  BadgeCheck,
  CircleAlert,
  FileText,
  Globe,
  LockKeyhole,
  OctagonX,
  ShieldCheck,
} from 'lucide-react';
import { ease, Enter, Engraving, Mark } from './Motion';
import { Flow, Account } from './Flow';

function Problem() {
  const f = useCurrentFrame();
  const changed = ease(f, 53, 12);
  return (
    <div className="split">
      <div>
        <div className="kicker">Supplier invoice</div>
        <h1>
          Ready to pay.
          <br />
          <em>
            But who gets
            <br />
            the money?
          </em>
        </h1>
        <Enter delay={68}>
          <p>A supplier’s payout address can change before you send a single token.</p>
        </Enter>
      </div>
      <div
        style={{
          transform:
            'rotate(' + (3 - 3 * changed) + 'deg) translateY(' + Math.sin(f / 37) * 6 + 'px)',
        }}
      >
        <div className="paper">
          <div className="between">
            <div className="row">
              <FileText size={42} /> Invoice
            </div>
            <span className="mono muted">INV-2026-024</span>
          </div>
          <div className="line" />
          <div className="small muted">Amount due</div>
          <div className="title">1.00 RSDEMO</div>
          <div className="line" />
          <div className="between">
            Saved address <span className="mono">GBV6IY…Q35X</span>
          </div>
          <div className="between" style={{ marginTop: 28 }}>
            Invoice address
            <span
              className="mono"
              style={{
                color: changed ? 'var(--rust)' : 'inherit',
                transform: 'scale(' + (1 + 0.12 * Math.sin(changed * Math.PI)) + ')',
              }}
            >
              {changed ? 'GDK8AX…7LHZ' : 'GBV6IY…Q35X'}
            </span>
          </div>
          <div style={{ marginTop: 35 }}>
            <Enter delay={62} zoom={0.1}>
              <div className="tile row">
                <CircleAlert size={38} />
                Addresses don’t match
              </div>
            </Enter>
          </div>
        </div>
      </div>
    </div>
  );
}

function Solution() {
  return (
    <div className="split">
      <div>
        <div className="row logo" style={{ fontSize: 87, gap: 26 }}>
          <Mark size={105} draw /> RouteSeal
        </div>
        <h1 style={{ fontSize: 92 }}>
          Verify the route
          <br />
          <em>before you pay.</em>
        </h1>
        <Enter delay={30}>
          <p>Check the supplier’s payout account and its version on Stellar with Soroban.</p>
        </Enter>
      </div>
      <Enter delay={16} x={120} zoom={0.08}>
        <div className="paper">
          <div className="between">
            <div className="kicker">Merchant registry</div>
            <ShieldCheck size={54} color="#059669" />
          </div>
          <h2 style={{ margin: '24px 0 38px' }}>Supplier payout route</h2>
          <div className="row muted">
            <BadgeCheck color="#059669" size={39} /> Demo issuer attested
          </div>
          <div className="line" />
          <Enter delay={60}>
            <Account />
          </Enter>
        </div>
      </Enter>
    </div>
  );
}

function Checks() {
  return (
    <div className="checks">
      <div className="kicker">Two blocked attempts</div>
      <h1>
        Payment can’t be <em>redirected.</em>
      </h1>
      <div className="between" style={{ marginTop: 60 }}>
        {['Tampered recipient', 'Outdated Payout Account'].map((label, i) => (
          <Enter key={label} delay={8 + i * 48} zoom={0.06}>
            <div className="paper">
              <div className="row">
                <OctagonX size={48} color="#C2410C" />
                <h2 style={{ fontSize: 45 }}>{label}</h2>
              </div>
              <div className="tile mono between">
                {i ? 'Route version' : 'Recipient'}
                <span>{i ? 'v1 → v2' : '…Q35X → …7LHZ'}</span>
              </div>
              <div style={{ height: 108, fontSize: 35 }}>
                {i
                  ? 'The old approval can’t pay the new account.'
                  : 'The requested address differs from the approved recipient.'}
              </div>
              <div className="line" />
              <div className="between">
                <em>Blocked</em>
                <span className="mono">{i ? 'RouteStale' : 'RouteUnauthorized'}</span>
              </div>
            </div>
          </Enter>
        ))}
      </div>
    </div>
  );
}

function Receipt() {
  return (
    <div className="split">
      <div>
        <div className="kicker row">
          <Globe /> /verify/:id
        </div>
        <h1>
          Public proof.
          <br />
          <em>
            No wallet.
            <br />
            No login.
          </em>
        </h1>
        <p>Anyone can check the settled receipt on Stellar Testnet.</p>
      </div>
      <Enter delay={4} zoom={0.1}>
        <div className="paper">
          <div className="between">
            <div className="kicker">Settlement receipt</div>
            <div className="row green">
              <BadgeCheck size={46} />
              VERIFIED
            </div>
          </div>
          <div className="mono" style={{ fontSize: 62, marginTop: 40 }}>
            1.0000000 RSDEMO
          </div>
          <div className="line" />
          <div className="between">
            Ledger <span className="mono">6326872</span>
          </div>
          <div className="between" style={{ margin: '28px 0 40px' }}>
            Mandate <span className="mono">df6e592b…</span>
          </div>
          <div className="tile success between">
            Paid on v1 <span className="small">Current route v3</span>
          </div>
        </div>
      </Enter>
    </div>
  );
}

function Closing() {
  return (
    <div className="end center">
      <div className="kicker">Build Your Bridge Hackathon · Stellar Passport</div>
      <div className="row logo" style={{ marginTop: 38 }}>
        <Mark size={138} draw />
        RouteSeal
      </div>
      <h1>
        Know exactly <em>who you’re paying.</em>
      </h1>
      <p style={{ maxWidth: 'none' }}>Built on Stellar and Soroban</p>
      <Enter delay={12}>
        <div className="tile navy center mono" style={{ marginTop: 48 }}>
          routeseal-testnet.kaido-labs.workers.dev <ArrowUpRight size={42} />
        </div>
      </Enter>
      <Enter delay={18}>
        <div className="mono" style={{ marginTop: 12 }}>
          github.com/Kaido147/RouteSeal
        </div>
      </Enter>
    </div>
  );
}

const scenes = [
  { start: 0, label: 'The invoice', View: Problem },
  { start: 240, label: 'The payout route', View: Solution },
  { start: 510, label: 'Payment authorization', View: Flow },
  { start: 1080, label: 'Contract checks', View: Checks },
  { start: 1260, label: 'Public verification', View: Receipt },
  { start: 1410, label: 'RouteSeal', View: Closing },
];

// Independent cues leave room for the visual transitions and the final hold.
const narration = [
  { from: 18, frames: 176, clip: 'invoice' },
  { from: 249, frames: 222, clip: 'route' },
  { from: 522, frames: 126, clip: 'review' },
  { from: 687, frames: 162, clip: 'approval' },
  { from: 876, frames: 158, clip: 'payment' },
  { from: 1095, frames: 148, clip: 'checks' },
  { from: 1275, frames: 101, clip: 'proof' },
  { from: 1431, frames: 144, clip: 'closing' },
];

function musicVolume(frame: number) {
  const duck = Math.min(...narration.map(({ from, frames }) => {
    const end = from + frames;
    return interpolate(frame, [from - 10, from, end, end + 16], [0.31, 0.15, 0.15, 0.31], {
      extrapolateLeft: 'clamp',
      extrapolateRight: 'clamp',
      easing: Easing.inOut(Easing.sin),
    });
  }));
  // Keep the bed down through the last word as the closing chord decays.
  if (frame < 1545) return duck;
  const remaining = interpolate(frame, [1545, 1619], [1, 0], { extrapolateRight: 'clamp' });
  return 0.15 * Math.expm1(1.8 * remaining) / Math.expm1(1.8);
}

export function Showcase() {
  const f = useCurrentFrame();
  const index = scenes.filter((s) => s.start <= f).length - 1;
  const { start, label, View } = scenes[index];
  const end = index === 5;
  const t = f - start;
  const exit = 1 - ease((scenes[index + 1]?.start ?? 1650) - f, 0, 11);
  return (
    <AbsoluteFill className="film">
      <Audio src={staticFile('audio/music-bed.mp3')} volume={musicVolume} />
      {narration.map(({ from, frames, clip }) => (
        <Sequence key={clip} name={clip} from={from} durationInFrames={frames} layout="none">
          <Audio src={staticFile('audio/' + clip + '.mp3')} />
        </Sequence>
      ))}
      <Engraving end={end} />
      {!end && (
        <header className="between">
          <div className="logo row">
            <Mark draw={index === 0} />
            RouteSeal
          </div>
          <div className="row kicker">
            <span className="muted">{label}</span> / 0{index + 1}
          </div>
        </header>
      )}
      <Sequence from={start} key={start}>
        <AbsoluteFill
          style={{
            opacity: (index ? ease(t, 0, 11) : 1) * (1 - exit),
            transform: 'translateY(' + ((index ? 40 * (1 - ease(t)) : 0) - exit * 28) + 'px)',
          }}
        >
          <View />
        </AbsoluteFill>
      </Sequence>
      <footer className="between">
        <span>Stellar Testnet · Demo issuer attested · RSDEMO (Demo Token — Not USDC)</span>
        <span className="row">
          <LockKeyhole size={26} /> No funds reserved · Unaudited
        </span>
      </footer>
      <div
        style={{
          position: 'absolute',
          bottom: 0,
          height: 7,
          background: '#C2410C',
          width: (100 * (f + 1)) / 1620 + '%',
        }}
      />
    </AbsoluteFill>
  );
}

import { AbsoluteFill } from 'remotion';
import { BadgeCheck } from 'lucide-react';
import { Engraving, Mark } from './Motion';

export function Thumbnail() {
  return (
    <AbsoluteFill className="film" style={{ padding: '64px 72px' }}>
      <div style={{ position: 'absolute', top: -170, left: -385 }}>
        <Engraving end={false} />
      </div>
      <div className="row logo" style={{ fontSize: 52 }}>
        <Mark size={64} /> RouteSeal
      </div>
      <h1 style={{ position: 'relative', fontSize: 104, marginTop: 69, lineHeight: 1.03 }}>
        Verified
        <br />
        payout routing
        <br />
        <em>on Stellar</em>
      </h1>
      <div className="kicker" style={{ marginTop: 'auto', color: 'var(--muted)' }}>
        Stellar Testnet · Soroban
      </div>
      <div
        style={{
          position: 'absolute',
          top: 166,
          right: 94,
          transform: 'rotate(8deg)',
          filter: 'drop-shadow(0 28px 24px #7b300f38)',
        }}
      >
        <Mark size={350} />
      </div>
      <div
        className="center"
        style={{
          position: 'absolute',
          top: 480,
          right: 172,
          background: '#047558',
          color: 'white',
          border: '9px solid #faf8f5',
          borderRadius: 64,
          fontSize: 40,
          fontWeight: 700,
          padding: '14px 32px',
          gap: 12,
          boxShadow: '0 16px 30px #17233826',
        }}
      >
        <BadgeCheck size={49} /> Verified
      </div>
    </AbsoluteFill>
  );
}

import { useCurrentFrame, Sequence } from 'remotion';
import {
  BadgeCheck,
  Building2,
  Check,
  FileText,
  PenLine,
  ReceiptText,
  ShieldCheck,
  Wallet,
} from 'lucide-react';
import { Enter, ease } from './Motion';

export function Account() {
  return (
    <div className="tile success">
      <div className="row">
        <ShieldCheck size={42} />
        Verified Payout Account v1
      </div>
      <div className="mono" style={{ marginTop: 20, fontSize: 44 }}>
        GBV6IY…Q35X
      </div>
    </div>
  );
}

function Transfer() {
  const f = useCurrentFrame();
  const p = ease(f, 45, 70);
  return (
    <div>
      <div className="mono center" style={{ fontSize: 50, marginBottom: 35 }}>
        1.0000000 RSDEMO
      </div>
      <div className="between">
        <Wallet size={70} />
        <svg width="480" height="86">
          <path d="M22 43H458" stroke="#d9dfe4" strokeWidth="6" strokeDasharray="10 8" />
          <path d={'M22 43H' + (22 + 436 * p)} stroke="#059669" strokeWidth="6" />
          <circle cx={22 + 436 * p} cy="43" r="21" fill={p === 1 ? '#059669' : '#C2410C'} />
        </svg>
        <Building2 size={70} />
      </div>
      <div className="between small" style={{ marginTop: 12 }}>
        Buyer wallet<span>Bound recipient · v1</span>
      </div>
    </div>
  );
}

const steps = [
  {
    at: 0,
    name: 'Invoice',
    title: (
      <>
        Review the
        <br />
        <em>invoice.</em>
      </>
    ),
    copy: 'Confirm the invoice number, amount and demo asset.',
  },
  {
    at: 84,
    name: 'Route',
    title: (
      <>
        Check the
        <br />
        <em>recipient.</em>
      </>
    ),
    copy: 'Match the address to the supplier’s on-chain payout route.',
  },
  {
    at: 168,
    name: 'Approve',
    title: (
      <>
        Approve
        <br />
        <em>Payment Terms</em>
      </>
    ),
    copy: 'Sign the exact invoice amount, asset and payout route. Your tokens stay in your wallet.',
  },
  {
    at: 348,
    name: 'Pay',
    title: (
      <>
        Pay Approved
        <br />
        <em>Invoice</em>
      </>
    ),
    copy: 'Sign again to transfer directly to the contract-bound recipient. Payment and receipt are atomic.',
  },
  {
    at: 498,
    name: 'Receipt',
    title: (
      <>
        Share the
        <br />
        <em>receipt.</em>
      </>
    ),
    copy: 'Anyone can verify the settlement.',
  },
];

function Detail({ step }: { step: number }) {
  const f = useCurrentFrame();
  const signed = f > 44;
  const labels = [
    'Invoice details',
    'Supplier account',
    'Approve Payment Terms',
    'Pay Approved Invoice',
    'Settlement receipt',
  ];
  return (
    <div className="paper">
      <div className="row">
        {step === 0 ? (
          <FileText size={44} />
        ) : step === 1 ? (
          <BadgeCheck size={44} />
        ) : step === 4 ? (
          <ReceiptText size={44} />
        ) : (
          <PenLine size={42} />
        )}
        <h2 style={{ fontSize: 42 }}>{labels[step]}</h2>
      </div>
      <div className="line" />
      {step === 0 && (
        <>
          <div className="mono muted">INV-2026-024</div>
          <div className="title" style={{ marginTop: 26 }}>
            1.00 RSDEMO
          </div>
        </>
      )}
      {step === 1 && <Account />}
      {step === 2 && (
        <>
          <div className="between">
            INV-2026-024 <span className="mono">1.00 RSDEMO</span>
          </div>
          <div className="between" style={{ margin: '25px 0 36px' }}>
            Payout route v1 <span className="mono">GBV6IY…Q35X</span>
          </div>
          <div
            className="tile center navy"
            style={{ transform: 'scale(' + (1 - 0.04 * Math.sin(Math.PI * ease(f, 36, 18))) + ')' }}
          >
            {signed ? (
              <>
                <Check size={36} /> Terms approved
              </>
            ) : (
              'Sign approval'
            )}
          </div>
          <div className="center green" style={{ marginTop: 32, fontSize: 37 }}>
            0 funds moved · Zero escrow
          </div>
        </>
      )}
      {step === 3 && (
        <>
          <Transfer />
          <div
            style={{ marginTop: 44 }}
            className={'tile center ' + (f >= 115 ? 'success' : 'navy')}
          >
            {f >= 115 ? (
              <>
                <BadgeCheck size={36} /> Settled on Testnet
              </>
            ) : signed ? (
              'Payment signed'
            ) : (
              'Sign payment'
            )}
          </div>
        </>
      )}
      {step === 4 && (
        <div className="tile success row">
          <BadgeCheck size={42} />
          Verified settlement
        </div>
      )}
    </div>
  );
}

export function Flow() {
  const f = useCurrentFrame();
  const current = steps.filter((s) => s.at <= f).length - 1;
  const { title, copy, at } = steps[current];
  return (
    <>
      <div className="between rail">
        {steps.map(({ name, at }, i) => (
          <div className="row" key={name}>
            {i > 0 && (
              <div style={{ width: 105, height: 3, background: '#dadad8', marginRight: 18 }}>
                <div
                  style={{
                    height: 3,
                    background: '#059669',
                    width: 100 * ease(f, at - 12, 20) + '%',
                  }}
                />
              </div>
            )}
            <div
              className="center mono"
              style={{
                width: 58,
                height: 58,
                borderRadius: 40,
                fontSize: 27,
                color: current >= i ? 'white' : '#506078',
                background: current === i ? '#c2410c' : current > i ? '#059669' : '#ebe8e4',
              }}
            >
              {current > i ? <Check size={34} /> : '0' + (i + 1)}
            </div>
            <span style={{ color: i === current ? '#c2410c' : '#48566a' }}>{name}</span>
          </div>
        ))}
      </div>
      <Sequence key={at} from={at}>
        <div className="split" style={{ top: 270 }}>
          <Enter>
            <div className="kicker">
              {current === 2
                ? 'First signature'
                : current === 3
                  ? 'Second signature'
                  : 'Step 0' + (current + 1)}
            </div>
            <h1 style={{ fontSize: 99 }}>{title}</h1>
            <p>{copy}</p>
          </Enter>
          <Enter x={70} y={0} zoom={0.045}>
            <Detail step={current} />
          </Enter>
        </div>
      </Sequence>
    </>
  );
}

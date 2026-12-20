import { useState } from 'react';
import { explorerContractUrl, getAppConfig } from '../lib/config';
import { Icon } from '../components/Icons';
import { BrandMark } from '../components/BrandMark';
import { Reveal } from '../components/Feedback';
import { AddressChip } from '../components/AddressChip';

const example = '/verify/df6e592bf07706eaf03d0e1c1e371213d8139d8a9c3e6d461ed7d0b2a43e0f62';
const steps = [
  [
    'Create and share an invoice.',
    'Send a payment link with the buyer, amount and expiry. Saved contact notes stay private.',
  ],
  [
    'Verify the route.',
    'Compare the payout account with the supplier’s active route on Stellar Testnet.',
  ],
  [
    'Approve the terms.',
    'Sign the exact invoice and destination. Approval moves and reserves zero tokens.',
  ],
  [
    'Pay with your wallet.',
    'Sign again to transfer directly to the supplier. If the payout route changes, cancel the old approval and review the new route.',
  ],
  [
    'Prove the payment.',
    'Anyone with the proof link can check settlement without an account or wallet.',
  ],
];
const previews = [
  [
    'Dashboard',
    'See what needs attention',
    'Action queue',
    'Review invoice INV-024',
    'Awaiting payment',
    '250.00 RSDEMO',
    'Next action',
    'Review payout route',
  ],
  [
    'Invoices',
    'Review before sharing',
    'Reference',
    'INV-024',
    'Buyer',
    'GB2K…8F2R',
    'Payout account',
    'Verified route v1',
  ],
  [
    'Payment history',
    'Distinguish submission from settlement',
    'Invoice',
    'INV-024',
    'Status',
    'Pending Confirmation',
    'Source',
    'On-demand RPC sync',
  ],
  [
    'Proof viewer',
    'Check a receipt independently',
    'Settlement',
    'Paid on Testnet',
    'Amount',
    '250.00 RSDEMO',
    'Route at settlement',
    'v1',
  ],
];

function ProductScene() {
  return (
    <figure
      className="scene"
      aria-label="Illustrative Testnet invoice and example settlement"
      onPointerMove={(e) => {
        if (
          e.pointerType !== 'mouse' ||
          !matchMedia('(prefers-reduced-motion: no-preference)').matches
        )
          return;
        const box = e.currentTarget.getBoundingClientRect();
        e.currentTarget.style.setProperty(
          '--depth',
          ((e.clientX - box.left) / box.width - 0.5) * 14 + 'px',
        );
      }}
      onPointerLeave={(e) => e.currentTarget.style.removeProperty('--depth')}
    >
      <svg className="threads" viewBox="0 0 1200 450" fill="none" aria-hidden="true">
        {Array.from({ length: 24 }, (_, i) => (
          <path
            key={i}
            stroke="#ee8848"
            strokeWidth=".8"
            d={`M-20 ${75 + i * 11} C230 ${40 + i * 13} 310 ${510 - i * 6} 600 220 S980 ${i * 18} 1220 ${190 + i * 8}`}
          />
        ))}
      </svg>
      <div className="phone">
        <div className="flex justify-between px-3 text-xs font-bold" aria-hidden="true">
          9:41 <span>▮▮▮ ▰</span>
        </div>
        <div className="mt-7 flex items-center gap-2 font-bold tracking-tight">
          <BrandMark /> RouteSeal
        </div>
        <div className="invoice-face">
          Example invoice · INV-024
          <strong>
            250.00 <small>RSDEMO</small>
          </strong>
          <span>Stellar Testnet</span>
        </div>
        <div className="flex items-center justify-between py-4 text-sm">
          Payout route{' '}
          <b className="flex items-center gap-1 text-success">
            <Icon name="shield" />
            Verified v1
          </b>
        </div>
        <div className="rounded-xl bg-ink p-3 text-center text-sm font-semibold text-white">
          Approve Payment Terms
        </div>
        <p className="mt-2 text-center text-xs">0 funds moved</p>
      </div>
      <div className="slip destination">
        <Icon name="shield" size={28} />
        <div>
          <small>Supplier account · v1</small>Verified payout route
        </div>
      </div>
      <div className="slip ticket">
        <Icon name="proof" size={28} />
        <div>
          <small>Example receipt</small>Paid on Testnet
        </div>
        <p>
          Atomic transfer <b>250.00 RSDEMO</b>
        </p>
      </div>
    </figure>
  );
}
function Preview() {
  const [active, select] = useState(0);
  const [title, heading, ...data] = previews[active];
  return (
    <section className="showcase">
      <div>
        <p className="eyebrow">Workspace preview</p>
        <h2>Follow an invoice.</h2>
        <div className="switcher" role="group" aria-label="Preview screens">
          {previews.map(([name], i) => (
            <button key={name} aria-pressed={i === active} onClick={() => select(i)}>
              {name}
              <Icon name="arrow" />
            </button>
          ))}
        </div>
      </div>
      <div className="sample" aria-live="polite">
        <div className="flex items-center gap-3 text-sm font-semibold">
          <BrandMark />
          {title} · Example
        </div>
        <h3 className="my-6 text-2xl">{heading}</h3>
        <dl>
          {[0, 2, 4].map((i) => (
            <div
              key={i}
              className="flex flex-wrap justify-between gap-2 border-t border-line py-4 text-sm"
            >
              <dt className="text-secondary">{data[i]}</dt>
              <dd className="font-semibold">{data[i + 1]}</dd>
            </div>
          ))}
        </dl>
      </div>
    </section>
  );
}

export interface HomePageProps {
  onNavigate: (path: string) => void;
  isAuthenticated?: boolean;
}
export function HomePage({ onNavigate, isAuthenticated }: HomePageProps) {
  const config = getAppConfig();
  const start = (
    <button
      className="btn"
      onClick={() => onNavigate(isAuthenticated ? '/app/dashboard' : '/signup')}
    >
      Get Started <Icon name="arrow" />
    </button>
  );
  return (
    <div className="landing">
      <section className="hero">
        <p className="eyebrow flex items-center justify-center gap-2">
          <Icon name="route" />
          Supplier payments on Stellar
        </p>
        <h1>
          Know exactly
          <br />
          who you’re <span className="text-brand">paying.</span>
        </h1>
        <p className="mx-auto max-w-lg text-base text-secondary sm:text-lg">
          Check the payout account, approve the invoice and get a receipt anyone can verify on
          Stellar Testnet.
        </p>
        <div className="mt-6 flex flex-wrap justify-center gap-3">
          {start}
          <button
            className="btn outline-btn"
            onClick={() => {
              const el = document.getElementById('story');
              el?.focus({ preventScroll: true });
              el?.scrollIntoView();
            }}
          >
            See how it works
          </button>
        </div>
      </section>
      <ProductScene />
      <Reveal>
        <section id="story" tabIndex={-1} className="story">
          <div>
            <p className="eyebrow">How it works</p>
            <h2>
              From invoice
              <br />
              to receipt.
            </h2>
            <button className="btn mt-5" onClick={() => onNavigate('/supplier')}>
              Create payment request <Icon name="arrow" />
            </button>
          </div>
          <ol>
            {steps.map(([name, body], i) => (
              <li key={name}>
                <span>0{i + 1}</span>
                <div>
                  <h3>{name}</h3>
                  <p>{body}</p>
                </div>
              </li>
            ))}
          </ol>
        </section>
      </Reveal>
      <section className="promise">
        <Icon name="route" size={36} />
        <h2>Only the route you approved.</h2>
        <p>
          Approval binds the payment to a specific payout account and route version. A changed route
          blocks settlement. Your tokens stay in your wallet until you sign the payment.
        </p>
        <a href={example}>
          Inspect example proof <Icon name="arrow" />
        </a>
      </section>
      <Reveal>
        <Preview />
      </Reveal>
      <section className="closing">
        <h2>Ready to send an invoice?</h2>
        {start}
      </section>
      <footer className="directory">
        <div>
          <BrandMark />
          <p className="muted mt-3">
            Testnet tokens have no real payment value. Demo attestation does not verify legal
            identity or delivery.
          </p>
        </div>
        <div>
          <h3>Workspace</h3>
          <a href="/app/dashboard">Open Business Workspace</a>
          <a href="/app/invoices/new">New invoice</a>
          <a href="/app/payments">Payment history</a>
        </div>
        <div>
          <h3>Tools</h3>
          <a href="/pay">Review request</a>
          <a href="/mandates">Open mandate</a>
          <a href="/verify">Verify proof</a>
          <a href="/supplier">Supplier</a>
          <a href="/issuer">Demo issuer</a>
        </div>
        <div>
          <h3>Stellar Testnet</h3>
          {[
            ['RouteSeal contract', config.contractId],
            ['RSDEMO SAC', config.allowedAssetContractId],
          ].map(([label, value]) => (
            <div key={label}>
              <a href={explorerContractUrl(value, config.explorerBaseUrl)}>{label}</a>
              <AddressChip compact label={label} value={value} />
            </div>
          ))}
          <p>No funds reserved / Zero Escrow</p>
        </div>
      </footer>
    </div>
  );
}

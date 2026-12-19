import { useState } from 'react';
import { explorerContractUrl, getAppConfig } from '../lib/config.ts';
import { DEMO_VERIFIED_MANDATE_ID } from '../lib/verifier/index.ts';

export interface HomePageProps {
  onNavigate: (path: string) => void;
}

export function HomePage({ onNavigate }: HomePageProps) {
  const appConfig = getAppConfig();
  const [mandateJumpId, setMandateJumpId] = useState(DEMO_VERIFIED_MANDATE_ID);
  const liveProofPath = `/verify/${DEMO_VERIFIED_MANDATE_ID}`;

  return (
    <div className="space-y-8">
      {/* Hero Section */}
      <section className="rounded-2xl border border-slate-800 bg-gradient-to-br from-slate-900 via-slate-900 to-sky-950/30 p-6 sm:p-8">
        <div className="flex flex-col gap-6 lg:flex-row lg:items-center lg:justify-between">
          <div className="max-w-2xl space-y-3">
            <div className="flex flex-wrap items-center gap-2">
              <span className="rounded-full border border-sky-400/40 bg-sky-500/15 px-3 py-0.5 text-xs font-semibold text-sky-200">
                Stellar Testnet · Soroban
              </span>
              <span className="rounded-full border border-amber-400/40 bg-amber-500/15 px-3 py-0.5 text-xs font-semibold text-amber-200">
                Demo issuer attested
              </span>
              <span className="rounded-full border border-emerald-400/40 bg-emerald-500/15 px-3 py-0.5 text-xs font-semibold text-emerald-200">
                No funds reserved · Zero Escrow
              </span>
            </div>

            <h1 className="text-2xl font-bold tracking-tight text-white sm:text-3xl">
              RouteSeal — Cryptographic Payment Routing &amp; Mandate Settlement
            </h1>
            <p className="text-sm leading-relaxed text-slate-300">
              Protect B2B invoice payments against payee-address tampering and duplicate settlement.
              RouteSeal binds demo-issuer-attested supplier routes, immutable buyer mandates, and
              atomic direct-to-recipient SAC transfers on Stellar Testnet.
            </p>
          </div>

          <div className="flex shrink-0 flex-col gap-2.5 sm:flex-row lg:flex-col">
            <button
              type="button"
              onClick={() => onNavigate(liveProofPath)}
              className="inline-flex items-center justify-center gap-2 rounded-xl border border-emerald-400/50 bg-emerald-500/20 px-4 py-2.5 text-sm font-semibold text-emerald-100 transition hover:bg-emerald-500/30 focus:outline-none focus:ring-2 focus:ring-emerald-400"
            >
              <span aria-hidden="true">⚡</span>
              Inspect Live WS-4 Verified Proof
            </button>
            <button
              type="button"
              onClick={() => onNavigate('/supplier')}
              className="inline-flex items-center justify-center rounded-xl border border-slate-700 bg-slate-800/80 px-4 py-2.5 text-sm font-semibold text-slate-100 transition hover:border-slate-500 hover:bg-slate-800 focus:outline-none focus:ring-2 focus:ring-sky-400"
            >
              Create Payment Request →
            </button>
          </div>
        </div>
      </section>

      {/* 3-Layer Trust Model */}
      <section aria-labelledby="trust-model-heading" className="space-y-4">
        <h2 id="trust-model-heading" className="text-lg font-semibold text-white">
          3-Layer Trust Model
        </h2>
        <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
          <div className="rounded-xl border border-slate-800 bg-slate-900/50 p-5">
            <div className="mb-2 inline-flex rounded-md border border-sky-500/30 bg-sky-500/10 px-2 py-0.5 font-mono text-xs font-semibold text-sky-300">
              Layer 1 · Issuer &amp; Route Control
            </div>
            <h3 className="text-base font-semibold text-white">
              Dual-Control Supplier Attestation
            </h3>
            <p className="mt-1.5 text-xs leading-relaxed text-slate-300">
              The demo issuer proposes merchants and approves route updates, while the supplier
              admin independently accepts onboarding and proposes route changes. Every approved route
              strictly increments <code className="text-sky-300">route_version</code>.
            </p>
          </div>

          <div className="rounded-xl border border-slate-800 bg-slate-900/50 p-5">
            <div className="mb-2 inline-flex rounded-md border border-amber-500/30 bg-amber-500/10 px-2 py-0.5 font-mono text-xs font-semibold text-amber-300">
              Layer 2 · Buyer Mandate
            </div>
            <h3 className="text-base font-semibold text-white">
              Zero-Escrow Term Commitment
            </h3>
            <p className="mt-1.5 text-xs leading-relaxed text-slate-300">
              Buyers verify off-chain payment requests against live on-chain state and sign{' '}
              <code className="text-amber-200">create_mandate</code>. Zero tokens are moved or
              reserved; duplicate live invoices are blocked via{' '}
              <code className="text-amber-200">InvoiceIndex</code>.
            </p>
          </div>

          <div className="rounded-xl border border-slate-800 bg-slate-900/50 p-5">
            <div className="mb-2 inline-flex rounded-md border border-emerald-500/30 bg-emerald-500/10 px-2 py-0.5 font-mono text-xs font-semibold text-emerald-300">
              Layer 3 · Atomic Settlement &amp; Proof
            </div>
            <h3 className="text-base font-semibold text-white">
              Direct Transfer &amp; Walletless Verify
            </h3>
            <p className="mt-1.5 text-xs leading-relaxed text-slate-300">
              <code className="text-emerald-200">settle_mandate</code> enforces buyer auth, active
              merchant status, and matching route version before transferring{' '}
              <code className="text-emerald-200">RSDEMO</code> directly to the stored{' '}
              <code className="text-emerald-200">mandate.recipient</code> and writing an immutable{' '}
              <code className="text-emerald-200">SettlementReceipt</code>.
            </p>
          </div>
        </div>
      </section>

      {/* Quick Navigation Cards */}
      <section aria-labelledby="journeys-heading" className="space-y-4">
        <h2 id="journeys-heading" className="text-lg font-semibold text-white">
          Role Consoles &amp; Journeys
        </h2>
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
          <button
            type="button"
            onClick={() => onNavigate('/issuer')}
            className="rounded-xl border border-slate-800 bg-slate-900/50 p-5 text-left transition hover:border-sky-500/50 hover:bg-slate-900 focus:outline-none focus:ring-2 focus:ring-sky-400"
          >
            <div className="text-xs font-semibold text-sky-300">/issuer · Demo Issuer</div>
            <div className="mt-1 text-base font-semibold text-white">Issuer Console</div>
            <p className="mt-1 text-xs text-slate-400">
              Propose merchants, approve pending supplier route updates, and revoke compromised
              merchants.
            </p>
          </button>

          <button
            type="button"
            onClick={() => onNavigate('/supplier')}
            className="rounded-xl border border-slate-800 bg-slate-900/50 p-5 text-left transition hover:border-sky-500/50 hover:bg-slate-900 focus:outline-none focus:ring-2 focus:ring-sky-400"
          >
            <div className="text-xs font-semibold text-sky-300">/supplier · Merchant Admin</div>
            <div className="mt-1 text-base font-semibold text-white">
              Supplier &amp; Request Generator
            </div>
            <p className="mt-1 text-xs text-slate-400">
              Accept onboarding, propose new receiving routes, check RSDEMO trustlines, and build
              stateless payment links.
            </p>
          </button>

          <button
            type="button"
            onClick={() => onNavigate('/pay/demo')}
            className="rounded-xl border border-slate-800 bg-slate-900/50 p-5 text-left transition hover:border-sky-500/50 hover:bg-slate-900 focus:outline-none focus:ring-2 focus:ring-sky-400"
          >
            <div className="text-xs font-semibold text-sky-300">/pay/:requestId · Buyer</div>
            <div className="mt-1 text-base font-semibold text-white">Review Payment Request</div>
            <p className="mt-1 text-xs text-slate-400">
              Decode fragment requests, detect tampered recipients against on-chain routes, and
              approve non-custodial mandates.
            </p>
          </button>

          <div className="rounded-xl border border-slate-800 bg-slate-900/50 p-5">
            <div className="text-xs font-semibold text-sky-300">/mandates/:id · Buyer</div>
            <div className="mt-1 text-base font-semibold text-white">
              Mandate Settlement &amp; Controls
            </div>
            <p className="mt-1 text-xs text-slate-400">
              Settle active mandates, cancel or expire stale approvals, or test on-chain
              tampered-recipient rejection.
            </p>
            <div className="mt-3 flex gap-2">
              <input
                type="text"
                value={mandateJumpId}
                onChange={(e) => setMandateJumpId(e.target.value)}
                aria-label="Mandate ID to inspect"
                placeholder="64-char mandate ID"
                className="min-w-0 flex-1 rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 font-mono text-[11px] text-slate-200 focus:border-sky-400 focus:outline-none"
              />
              <button
                type="button"
                onClick={() =>
                  onNavigate(
                    mandateJumpId.trim()
                      ? `/mandates/${encodeURIComponent(mandateJumpId.trim())}`
                      : '/mandates',
                  )
                }
                className="shrink-0 rounded-lg border border-sky-500/40 bg-sky-500/15 px-3 py-1.5 text-xs font-semibold text-sky-200 hover:bg-sky-500/25 focus:outline-none focus:ring-2 focus:ring-sky-400"
              >
                Open
              </button>
            </div>
          </div>

          <button
            type="button"
            onClick={() => onNavigate(liveProofPath)}
            className="rounded-xl border border-emerald-500/35 bg-emerald-950/20 p-5 text-left transition hover:border-emerald-400/60 hover:bg-emerald-950/35 focus:outline-none focus:ring-2 focus:ring-emerald-400 sm:col-span-2 lg:col-span-2"
          >
            <div className="text-xs font-semibold text-emerald-300">
              /verify/:id · Walletless Public Proof
            </div>
            <div className="mt-1 text-base font-semibold text-white">
              Verify Live WS-4 Settlement Proof on Stellar Testnet
            </div>
            <p className="mt-1 font-mono text-[11px] break-all text-slate-300">
              Mandate: {DEMO_VERIFIED_MANDATE_ID}
            </p>
          </button>
        </div>
      </section>

      {/* Deployed Testnet Environment Details */}
      <section
        aria-labelledby="deployment-heading"
        className="rounded-xl border border-slate-800 bg-slate-900/40 p-5"
      >
        <h2 id="deployment-heading" className="text-sm font-semibold text-white">
          Live Stellar Testnet Deployment
        </h2>
        <dl className="mt-3 grid grid-cols-1 gap-3 text-xs md:grid-cols-2">
          <div className="rounded-lg border border-slate-800/80 bg-slate-950/60 p-3">
            <dt className="text-slate-400">RouteSeal Contract ID</dt>
            <dd className="mt-1 break-all font-mono text-slate-100">
              <a
                href={explorerContractUrl(appConfig.contractId, appConfig.explorerBaseUrl)}
                target="_blank"
                rel="noopener noreferrer"
                className="text-sky-300 underline hover:text-sky-200"
              >
                {appConfig.contractId}
              </a>
            </dd>
          </div>
          <div className="rounded-lg border border-slate-800/80 bg-slate-950/60 p-3">
            <dt className="text-slate-400">Allowed Settlement Asset ({appConfig.allowedAssetLabel})</dt>
            <dd className="mt-1 break-all font-mono text-slate-100">
              <a
                href={explorerContractUrl(
                  appConfig.allowedAssetContractId,
                  appConfig.explorerBaseUrl,
                )}
                target="_blank"
                rel="noopener noreferrer"
                className="text-sky-300 underline hover:text-sky-200"
              >
                {appConfig.allowedAssetContractId}
              </a>
            </dd>
          </div>
          <div className="rounded-lg border border-slate-800/80 bg-slate-950/60 p-3">
            <dt className="text-slate-400">Soroban RPC Endpoint</dt>
            <dd className="mt-1 break-all font-mono text-slate-200">{appConfig.rpcUrl}</dd>
          </div>
          <div className="rounded-lg border border-slate-800/80 bg-slate-950/60 p-3">
            <dt className="text-slate-400">Network Passphrase</dt>
            <dd className="mt-1 break-all font-mono text-slate-200">
              {appConfig.networkPassphrase}
            </dd>
          </div>
        </dl>
      </section>
    </div>
  );
}

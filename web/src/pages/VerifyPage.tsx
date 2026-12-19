import { useCallback, useEffect, useId, useMemo, useRef, useState, type FormEvent } from 'react';
import {
  DEFAULT_TESTNET_CONFIG,
  explorerAccountUrl,
  explorerContractUrl,
  getAppConfig,
} from '../lib/config.ts';
import type {
  DerivedMandateStatus,
  TxEvidenceSource,
  VerificationCheckItem,
  VerificationResult,
  VerificationVerdict,
} from '../lib/types.ts';
import {
  DEMO_VERIFIED_INVOICE_ID,
  DEMO_VERIFIED_MANDATE_ID,
  DEMO_VERIFIED_TX_HASH,
  formatAtomicAmount,
  verifyMandateProof,
} from '../lib/verifier/index.ts';

export interface VerifyPageProps {
  initialMandateId?: string;
  initialTxHash?: string | null;
  onNavigate?: (path: string) => void;
}

const VERDICT_META: Record<
  VerificationVerdict,
  {
    badgeLabel: string;
    headline: string;
    containerClass: string;
    badgeClass: string;
    icon: string;
  }
> = {
  VERIFIED: {
    badgeLabel: 'VERIFIED — PAID ON TESTNET',
    headline: 'On-chain settlement proof verified',
    containerClass: 'border-emerald-500/40 bg-emerald-950/30',
    badgeClass: 'border-emerald-400/50 bg-emerald-500/20 text-emerald-200',
    icon: '✓',
  },
  PENDING: {
    badgeLabel: 'PENDING — APPROVED, NOT PAID',
    headline: 'Mandate approved — no settlement recorded',
    containerClass: 'border-amber-500/40 bg-amber-950/30',
    badgeClass: 'border-amber-400/50 bg-amber-500/20 text-amber-200',
    icon: '◷',
  },
  FAILED: {
    badgeLabel: 'FAILED — NOT VERIFIED',
    headline: 'Proof verification failed',
    containerClass: 'border-rose-500/40 bg-rose-950/30',
    badgeClass: 'border-rose-400/50 bg-rose-500/20 text-rose-200',
    icon: '✕',
  },
  UNVERIFIABLE: {
    badgeLabel: 'UNVERIFIABLE — ON-CHAIN STATE UNAVAILABLE',
    headline: 'Cannot verify on-chain state currently',
    containerClass: 'border-violet-500/40 bg-violet-950/30',
    badgeClass: 'border-violet-400/50 bg-violet-500/20 text-violet-200',
    icon: '?',
  },
};

const CHECK_STATUS_META: Record<
  VerificationCheckItem['status'],
  { label: string; className: string }
> = {
  pass: {
    label: 'PASS',
    className: 'border-emerald-500/40 bg-emerald-500/15 text-emerald-200',
  },
  fail: {
    label: 'FAIL',
    className: 'border-rose-500/40 bg-rose-500/15 text-rose-200',
  },
  warn: {
    label: 'WARN',
    className: 'border-amber-500/40 bg-amber-500/15 text-amber-200',
  },
  na: {
    label: 'N/A',
    className: 'border-slate-600/60 bg-slate-800/70 text-slate-300',
  },
};

const TX_SOURCE_LABEL: Record<TxEvidenceSource, string> = {
  'rpc-events': 'DEC-11 Tier 1 — Soroban RPC MandateSettled Event + getTransaction',
  'horizon-ledger': 'DEC-11 Tier 2 — Horizon Ledger Fallback (post-RPC retention)',
  'url-param-cross-verified': 'DEC-11 Tier 3 — Cross-Verified ?tx= Parameter',
  unavailable: 'Unavailable',
};

const DERIVED_STATUS_LABEL: Record<DerivedMandateStatus, string> = {
  Active: 'Active (Approved — not paid)',
  Stale: 'Stale (Payee route changed — reapproval required)',
  Blocked: 'Blocked (Merchant authority revoked)',
  Expired: 'Expired (Authorization window passed)',
  Settled: 'Settled (Paid on Stellar Testnet)',
  Cancelled: 'Cancelled (Closed without payment)',
};

function formatUtcTimestamp(unixSecs: number | null): string {
  if (unixSecs === null || !Number.isFinite(unixSecs)) return '—';
  return `${new Date(unixSecs * 1000).toISOString().replace('T', ' ').replace('.000Z', ' UTC')} (${unixSecs})`;
}

function readInitialInvoiceIdFromUrl(): string {
  if (typeof window === 'undefined') return '';
  try {
    const params = new URLSearchParams(window.location.search);
    return params.get('invoiceId') ?? '';
  } catch {
    return '';
  }
}

function CopyableValue({
  label,
  value,
  href,
  copyable = true,
}: {
  label: string;
  value: string;
  href?: string | null;
  copyable?: boolean;
}) {
  const [copied, setCopied] = useState(false);

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(value);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      // Clipboard API unavailable in restricted contexts
    }
  };

  return (
    <div className="flex flex-col gap-1 py-2 sm:flex-row sm:items-start sm:justify-between sm:gap-4">
      <dt className="shrink-0 text-xs font-medium text-slate-400">{label}</dt>
      <dd className="flex min-w-0 flex-1 flex-wrap items-center justify-end gap-2 text-right">
        {href ? (
          <a
            href={href}
            target="_blank"
            rel="noopener noreferrer"
            className="break-all font-mono text-xs text-sky-300 underline decoration-sky-500/40 underline-offset-2 hover:text-sky-200 focus:outline-none focus:ring-2 focus:ring-sky-400"
          >
            {value}
          </a>
        ) : (
          <code className="break-all font-mono text-xs text-slate-100">{value}</code>
        )}
        {copyable && (
          <button
            type="button"
            onClick={handleCopy}
            aria-label={`Copy ${label}`}
            className="shrink-0 rounded border border-slate-700 bg-slate-800 px-2 py-0.5 text-[11px] font-medium text-slate-300 hover:border-slate-500 hover:text-white focus:outline-none focus:ring-2 focus:ring-sky-400"
          >
            {copied ? 'Copied' : 'Copy'}
          </button>
        )}
      </dd>
    </div>
  );
}

export function VerifyPage({ initialMandateId = '', initialTxHash = null, onNavigate }: VerifyPageProps) {
  const appConfig = useMemo(() => getAppConfig(), []);
  const mandateInputId = useId();
  const txInputId = useId();
  const invoiceInputId = useId();

  const [mandateIdInput, setMandateIdInput] = useState<string>(initialMandateId);
  const [txHashInput, setTxHashInput] = useState<string>(initialTxHash ?? '');
  const [supplierInvoiceIdInput, setSupplierInvoiceIdInput] = useState<string>(
    readInitialInvoiceIdFromUrl,
  );
  const [isVerifying, setIsVerifying] = useState<boolean>(false);
  const [result, setResult] = useState<VerificationResult | null>(null);
  const [showTechnicalDetails, setShowTechnicalDetails] = useState<boolean>(false);
  const requestSeqRef = useRef<number>(0);

  const runVerification = useCallback(
    async (mandateId: string, txHashParam: string, supplierInvoiceId: string) => {
      const seq = ++requestSeqRef.current;
      setIsVerifying(true);
      setResult(null);
      setShowTechnicalDetails(false);
      try {
        const res = await verifyMandateProof({
          mandateId,
          txHashParam: txHashParam.trim() || null,
          supplierInvoiceId: supplierInvoiceId.trim() || null,
          config: appConfig,
        });
        if (seq === requestSeqRef.current) {
          setResult(res);
        }
      } catch (err) {
        if (seq === requestSeqRef.current) {
          const detail = err instanceof Error ? err.message : String(err);
          const explorerBase = appConfig.explorerBaseUrl || DEFAULT_TESTNET_CONFIG.explorerBaseUrl;
          setResult({
            verdict: 'UNVERIFIABLE',
            summary:
              'Cannot verify on-chain state because an unexpected RPC or runtime error occurred.',
            mandateId: mandateId.trim().toLowerCase(),
            contractId: appConfig.contractId,
            networkPassphrase: appConfig.networkPassphrase,
            derivedStatus: null,
            config: null,
            mandate: null,
            merchant: null,
            receipt: null,
            invoiceIndex: null,
            txHash: null,
            txSource: 'unavailable',
            txConfirmedLedger: null,
            explorerTxUrl: null,
            explorerContractUrl: explorerContractUrl(appConfig.contractId, explorerBase),
            rpcRetentionNotice:
              'Verification halted as UNVERIFIABLE. RouteSeal never displays VERIFIED when live Testnet verification fails.',
            recomputedInvoiceKey: null,
            recomputedInvoiceDigest: null,
            commitmentMatched: null,
            checks: [
              {
                id: 'verifier-runtime',
                label: 'On-chain proof verification',
                status: 'fail',
                detail,
              },
            ],
            error: {
              layer: 'rpc-storage',
              prdCode: 'ERR_STORAGE_UNAVAILABLE',
              title: 'Cannot Verify On-Chain State',
              message: 'Verification did not complete against Stellar Testnet RPC.',
              recommendedAction:
                'Check Stellar Testnet RPC connectivity and retry. Do not assume payment succeeded.',
              technicalDetails: detail,
            },
          });
        }
      } finally {
        if (seq === requestSeqRef.current) {
          setIsVerifying(false);
        }
      }
    },
    [appConfig],
  );

  useEffect(() => {
    if (initialMandateId && initialMandateId.trim().length > 0) {
      const initialInvoiceId = readInitialInvoiceIdFromUrl();
      setMandateIdInput(initialMandateId);
      setTxHashInput(initialTxHash ?? '');
      setSupplierInvoiceIdInput(initialInvoiceId);
      void runVerification(initialMandateId, initialTxHash ?? '', initialInvoiceId);
    }
  }, [initialMandateId, initialTxHash, runVerification]);

  const handleSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    void runVerification(mandateIdInput, txHashInput, supplierInvoiceIdInput);
  };

  const handleLoadLiveDemo = () => {
    setMandateIdInput(DEMO_VERIFIED_MANDATE_ID);
    setTxHashInput(DEMO_VERIFIED_TX_HASH);
    setSupplierInvoiceIdInput(DEMO_VERIFIED_INVOICE_ID);
    void runVerification(DEMO_VERIFIED_MANDATE_ID, DEMO_VERIFIED_TX_HASH, DEMO_VERIFIED_INVOICE_ID);
  };

  const handleClear = () => {
    requestSeqRef.current += 1;
    setIsVerifying(false);
    setMandateIdInput('');
    setTxHashInput('');
    setSupplierInvoiceIdInput('');
    setResult(null);
    setShowTechnicalDetails(false);
  };

  const verdictMeta = result ? VERDICT_META[result.verdict] : null;
  const explorerBase = appConfig.explorerBaseUrl || DEFAULT_TESTNET_CONFIG.explorerBaseUrl;

  return (
    <div className="mx-auto max-w-5xl space-y-6 text-slate-100">
      {/* Mandatory Testnet / Demo Issuer / No Escrow / Walletless Verifier Notice */}
      <div
        role="note"
        aria-label="Testnet and walletless verifier disclosure"
        className="rounded-xl border border-amber-500/30 bg-amber-500/10 px-4 py-2 text-center text-xs font-medium text-amber-200"
      >
        Stellar Testnet Only ({appConfig.networkPassphrase}) · Demo issuer attested (not legal KYB) ·
        No funds reserved (Zero Escrow / Direct Atomic Settlement) · Walletless Read-Only Verifier
      </div>

      <div className="space-y-6">
        {/* Page Header */}
        <header className="flex flex-col gap-3 border-b border-slate-800 pb-6 sm:flex-row sm:items-start sm:justify-between">
          <div className="space-y-1">
            <div className="flex flex-wrap items-center gap-2">
              <h1 className="text-2xl font-semibold tracking-tight text-white">
                RouteSeal Proof Verifier
              </h1>
              <span className="rounded-full border border-sky-500/40 bg-sky-500/15 px-2.5 py-0.5 text-xs font-medium text-sky-200">
                Walletless · Direct Testnet RPC
              </span>
              <span className="rounded-full border border-amber-500/40 bg-amber-500/15 px-2.5 py-0.5 text-xs font-medium text-amber-200">
                Demo issuer attested
              </span>
            </div>
            <p className="text-sm text-slate-300">
              Independently verify any RouteSeal mandate or settlement receipt directly against
              Stellar Testnet contract storage, events, and Horizon — no wallet connection or
              proprietary backend required.
            </p>
          </div>

          {onNavigate && (
            <button
              type="button"
              onClick={() => onNavigate('/')}
              className="shrink-0 self-start rounded-lg border border-slate-700 bg-slate-900 px-3 py-2 text-xs font-medium text-slate-200 hover:border-slate-500 hover:bg-slate-800 focus:outline-none focus:ring-2 focus:ring-sky-400"
            >
              ← Back to Overview
            </button>
          )}
        </header>

        {/* Verification Input Form + 1-Click WS-4 Live Testnet Demo Loader */}
        <section
          aria-labelledby="verify-form-heading"
          className="rounded-xl border border-slate-800 bg-slate-900/60 p-5 shadow-sm"
        >
          <div className="mb-4 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <div>
              <h2 id="verify-form-heading" className="text-base font-semibold text-white">
                Inspect On-Chain Mandate Proof
              </h2>
              <p className="text-xs text-slate-400">
                Queries contract{' '}
                <a
                  href={explorerContractUrl(appConfig.contractId, explorerBase)}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="font-mono text-sky-300 underline hover:text-sky-200"
                >
                  {appConfig.contractId}
                </a>{' '}
                directly on Stellar Testnet.
              </p>
            </div>

            <button
              type="button"
              onClick={handleLoadLiveDemo}
              disabled={isVerifying}
              className="inline-flex items-center justify-center gap-2 rounded-lg border border-emerald-500/40 bg-emerald-500/15 px-3.5 py-2 text-xs font-semibold text-emerald-200 transition hover:bg-emerald-500/25 focus:outline-none focus:ring-2 focus:ring-emerald-400 disabled:cursor-not-allowed disabled:opacity-60"
            >
              <span aria-hidden="true">⚡</span>
              Load Live WS-4 Verified Settlement
            </button>
          </div>

          <form onSubmit={handleSubmit} className="space-y-4">
            <div>
              <label
                htmlFor={mandateInputId}
                className="mb-1 block text-xs font-medium text-slate-200"
              >
                Mandate ID <span className="text-rose-400">*</span>{' '}
                <span className="font-normal text-slate-400">(64-character hex SHA-256)</span>
              </label>
              <input
                id={mandateInputId}
                type="text"
                value={mandateIdInput}
                onChange={(e) => setMandateIdInput(e.target.value)}
                placeholder="df6e592bf07706eaf03d0e1c1e371213d8139d8a9c3e6d461ed7d0b2a43e0f62"
                spellCheck={false}
                autoComplete="off"
                className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 font-mono text-xs text-slate-100 placeholder:text-slate-600 focus:border-sky-400 focus:outline-none focus:ring-2 focus:ring-sky-400/30"
              />
            </div>

            <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
              <div>
                <label
                  htmlFor={txInputId}
                  className="mb-1 block text-xs font-medium text-slate-200"
                >
                  Transaction Hash <span className="font-normal text-slate-400">(optional ?tx= cross-check)</span>
                </label>
                <input
                  id={txInputId}
                  type="text"
                  value={txHashInput}
                  onChange={(e) => setTxHashInput(e.target.value)}
                  placeholder="Optional 64-char Stellar tx hash"
                  spellCheck={false}
                  autoComplete="off"
                  className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 font-mono text-xs text-slate-100 placeholder:text-slate-600 focus:border-sky-400 focus:outline-none focus:ring-2 focus:ring-sky-400/30"
                />
              </div>

              <div>
                <label
                  htmlFor={invoiceInputId}
                  className="mb-1 block text-xs font-medium text-slate-200"
                >
                  Supplier Invoice Reference{' '}
                  <span className="font-normal text-slate-400">(optional SEC-03 commitment check)</span>
                </label>
                <input
                  id={invoiceInputId}
                  type="text"
                  value={supplierInvoiceIdInput}
                  onChange={(e) => setSupplierInvoiceIdInput(e.target.value)}
                  placeholder="e.g. INV-SEC01-V1-1797657994023-2568c1b8"
                  spellCheck={false}
                  autoComplete="off"
                  className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 font-mono text-xs text-slate-100 placeholder:text-slate-600 focus:border-sky-400 focus:outline-none focus:ring-2 focus:ring-sky-400/30"
                />
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-3 pt-1">
              <button
                type="submit"
                disabled={isVerifying || mandateIdInput.trim().length === 0}
                className="rounded-lg bg-sky-500 px-4 py-2 text-sm font-semibold text-slate-950 transition hover:bg-sky-400 focus:outline-none focus:ring-2 focus:ring-sky-300 disabled:cursor-not-allowed disabled:opacity-50"
              >
                {isVerifying ? 'Verifying on Stellar Testnet…' : 'Verify proof'}
              </button>

              <button
                type="button"
                onClick={handleClear}
                disabled={isVerifying}
                className="rounded-lg border border-slate-700 bg-slate-900 px-3.5 py-2 text-xs font-medium text-slate-300 hover:border-slate-500 hover:text-white focus:outline-none focus:ring-2 focus:ring-sky-400"
              >
                Clear
              </button>

              <span className="text-xs text-slate-400">
                No funds reserved · Read-only simulation · Zero secrets
              </span>
            </div>
          </form>
        </section>

        {/* Verification Results */}
        {result && verdictMeta && (
          <div className="space-y-6" aria-live="polite">
            {/* Primary Verdict Banner */}
            <section
              aria-label="Verification verdict"
              className={`rounded-xl border p-5 ${verdictMeta.containerClass}`}
            >
              <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
                <div className="space-y-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <span
                      className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-bold tracking-wide ${verdictMeta.badgeClass}`}
                    >
                      <span aria-hidden="true">{verdictMeta.icon}</span>
                      {verdictMeta.badgeLabel}
                    </span>
                    {result.derivedStatus && (
                      <span className="rounded-full border border-slate-700 bg-slate-900/80 px-2.5 py-1 text-xs font-medium text-slate-200">
                        Status: {DERIVED_STATUS_LABEL[result.derivedStatus]}
                      </span>
                    )}
                  </div>
                  <h2 className="text-lg font-semibold text-white">{verdictMeta.headline}</h2>
                  <p className="text-sm text-slate-200">{result.summary}</p>
                </div>

                <div className="flex shrink-0 flex-wrap gap-2">
                  {result.explorerTxUrl && (
                    <a
                      href={result.explorerTxUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1.5 rounded-lg border border-sky-400/50 bg-sky-500/20 px-3.5 py-2 text-xs font-semibold text-sky-100 hover:bg-sky-500/30 focus:outline-none focus:ring-2 focus:ring-sky-300"
                    >
                      View Verified Tx on Stellar Expert ↗
                    </a>
                  )}
                  <a
                    href={result.explorerContractUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-900/80 px-3 py-2 text-xs font-medium text-slate-200 hover:border-slate-500 hover:text-white focus:outline-none focus:ring-2 focus:ring-sky-300"
                  >
                    Contract on Explorer ↗
                  </a>
                </div>
              </div>

              {/* Mandatory No-Escrow / Demo-Issuer Caveat inside Proof Card */}
              <div className="mt-4 flex flex-wrap gap-x-4 gap-y-1 border-t border-white/10 pt-3 text-[11px] text-slate-300">
                <span>
                  <strong className="text-slate-100">Issuer limitation:</strong> Demo issuer
                  attested only — not legal KYB or delivery verification.
                </span>
                <span>
                  <strong className="text-slate-100">Custody:</strong> No funds reserved or held in
                  escrow.
                </span>
              </div>
            </section>

            {/* RPC Retention / Archival / Fallback Notice Banner */}
            {result.rpcRetentionNotice && (
              <div
                role="note"
                className="rounded-xl border border-amber-500/40 bg-amber-950/30 p-4 text-xs text-amber-100"
              >
                <p className="font-semibold text-amber-200">
                  RPC Retention &amp; Ledger Availability Notice (DEC-11)
                </p>
                <p className="mt-1 leading-relaxed">{result.rpcRetentionNotice}</p>
              </div>
            )}

            {/* Step-by-Step Verification Checks Table */}
            <section
              aria-labelledby="checks-heading"
              className="rounded-xl border border-slate-800 bg-slate-900/60 p-5"
            >
              <h3 id="checks-heading" className="mb-3 text-sm font-semibold text-white">
                Step-by-Step Cryptographic &amp; On-Chain Checks ({result.checks.length})
              </h3>
              <div className="overflow-x-auto">
                <table className="w-full border-collapse text-left text-xs">
                  <thead>
                    <tr className="border-b border-slate-800 text-slate-400">
                      <th className="py-2 pr-3 font-medium">Result</th>
                      <th className="py-2 pr-4 font-medium">Verification Check</th>
                      <th className="py-2 font-medium">Evidence &amp; Detail</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-800/70">
                    {result.checks.map((check) => {
                      const meta = CHECK_STATUS_META[check.status];
                      return (
                        <tr key={check.id} className="align-top">
                          <td className="py-2.5 pr-3">
                            <span
                              className={`inline-block rounded border px-2 py-0.5 font-mono text-[11px] font-semibold ${meta.className}`}
                            >
                              {meta.label}
                            </span>
                          </td>
                          <td className="whitespace-nowrap py-2.5 pr-4 font-medium text-slate-100">
                            {check.label}
                          </td>
                          <td className="break-words py-2.5 text-slate-300">{check.detail}</td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </section>

            {/* Settlement Receipt & Payment Facts */}
            {result.receipt && (
              <section
                aria-labelledby="receipt-heading"
                className="rounded-xl border border-emerald-500/30 bg-slate-900/60 p-5"
              >
                <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                  <h3 id="receipt-heading" className="text-sm font-semibold text-white">
                    Authoritative On-Chain Settlement Receipt
                  </h3>
                  <span className="rounded border border-emerald-500/40 bg-emerald-500/15 px-2 py-0.5 text-[11px] font-medium text-emerald-200">
                    Ledger #{result.receipt.settledLedger}
                  </span>
                </div>
                <dl className="divide-y divide-slate-800/80">
                  <CopyableValue
                    label="Settled Amount"
                    value={`${formatAtomicAmount(result.receipt.amountAtomic, appConfig.allowedAssetDecimals)} ${appConfig.allowedAssetCode} (${result.receipt.amountAtomic} atomic · ${appConfig.allowedAssetLabel})`}
                  />
                  <CopyableValue
                    label="Verified Recipient"
                    value={result.receipt.recipient}
                    href={explorerAccountUrl(result.receipt.recipient, explorerBase)}
                  />
                  <CopyableValue
                    label="Buyer"
                    value={result.receipt.buyer}
                    href={explorerAccountUrl(result.receipt.buyer, explorerBase)}
                  />
                  <CopyableValue
                    label="Settlement Asset (SAC)"
                    value={result.receipt.asset}
                    href={explorerContractUrl(result.receipt.asset, explorerBase)}
                  />
                  <CopyableValue
                    label="Route Version (at settlement)"
                    value={`v${result.receipt.routeVersion}`}
                  />
                  <CopyableValue
                    label="Settled Ledger & Time"
                    value={`Ledger ${result.receipt.settledLedger} · ${formatUtcTimestamp(result.receipt.settledAt)}`}
                  />
                  <CopyableValue
                    label="Historical Demo Issuer"
                    value={result.receipt.issuer}
                    href={explorerAccountUrl(result.receipt.issuer, explorerBase)}
                  />
                  <CopyableValue
                    label="Identity Digest Snapshot"
                    value={result.receipt.identityDigestSnapshot}
                  />
                  <CopyableValue
                    label="Transaction Hash"
                    value={result.txHash ?? 'Not resolved (receipt verified on-chain)'}
                    href={result.explorerTxUrl}
                    copyable={Boolean(result.txHash)}
                  />
                  <CopyableValue
                    label="Tx Evidence Source"
                    value={TX_SOURCE_LABEL[result.txSource]}
                  />
                </dl>
              </section>
            )}

            {/* Mandate, Merchant & Commitment Details */}
            {result.mandate && (
              <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
                <section
                  aria-labelledby="mandate-facts-heading"
                  className="rounded-xl border border-slate-800 bg-slate-900/60 p-5"
                >
                  <h3 id="mandate-facts-heading" className="mb-3 text-sm font-semibold text-white">
                    On-Chain Mandate Terms
                  </h3>
                  <dl className="divide-y divide-slate-800/80">
                    <CopyableValue label="Mandate ID" value={result.mandate.mandateId} />
                    <CopyableValue label="Stored Status" value={result.mandate.status} />
                    <CopyableValue
                      label="Amount"
                      value={`${formatAtomicAmount(result.mandate.amountAtomic, appConfig.allowedAssetDecimals)} ${appConfig.allowedAssetCode} (${result.mandate.amountAtomic} atomic)`}
                    />
                    <CopyableValue
                      label="Locked Recipient"
                      value={result.mandate.recipient}
                      href={explorerAccountUrl(result.mandate.recipient, explorerBase)}
                    />
                    <CopyableValue
                      label="Buyer"
                      value={result.mandate.buyer}
                      href={explorerAccountUrl(result.mandate.buyer, explorerBase)}
                    />
                    <CopyableValue label="Merchant ID" value={result.mandate.merchantId} />
                    <CopyableValue
                      label="Locked Route Version"
                      value={`v${result.mandate.routeVersion}`}
                    />
                    <CopyableValue
                      label="Created Ledger & Time"
                      value={`Ledger ${result.mandate.createdLedger} · ${formatUtcTimestamp(result.mandate.createdAt)}`}
                    />
                    <CopyableValue
                      label="Expires At"
                      value={formatUtcTimestamp(result.mandate.expiresAt)}
                    />
                  </dl>
                </section>

                <div className="space-y-6">
                  {/* Current Merchant State (distinct from historical settlement snapshot) */}
                  <section
                    aria-labelledby="merchant-facts-heading"
                    className="rounded-xl border border-slate-800 bg-slate-900/60 p-5"
                  >
                    <div className="mb-3 flex items-center justify-between gap-2">
                      <h3 id="merchant-facts-heading" className="text-sm font-semibold text-white">
                        Current Merchant Registry State
                      </h3>
                      <span className="rounded border border-amber-500/40 bg-amber-500/15 px-2 py-0.5 text-[11px] font-medium text-amber-200">
                        Demo issuer attested
                      </span>
                    </div>
                    {result.merchant ? (
                      <dl className="divide-y divide-slate-800/80">
                        <CopyableValue label="Current Status" value={result.merchant.status} />
                        <CopyableValue
                          label="Current Route Version"
                          value={`v${result.merchant.routeVersion}`}
                        />
                        <CopyableValue
                          label="Current Active Recipient"
                          value={result.merchant.activeRecipient}
                          href={explorerAccountUrl(result.merchant.activeRecipient, explorerBase)}
                        />
                        <CopyableValue
                          label="Merchant Admin"
                          value={result.merchant.admin}
                          href={explorerAccountUrl(result.merchant.admin, explorerBase)}
                        />
                        <CopyableValue
                          label="Demo Issuer"
                          value={result.merchant.issuer}
                          href={explorerAccountUrl(result.merchant.issuer, explorerBase)}
                        />
                      </dl>
                    ) : (
                      <p className="text-xs text-slate-400">
                        Current merchant record could not be loaded from the registry.
                      </p>
                    )}
                  </section>

                  {/* Invoice Commitment (SEC-03 / DEC-03) */}
                  <section
                    aria-labelledby="commitment-heading"
                    className="rounded-xl border border-slate-800 bg-slate-900/60 p-5"
                  >
                    <div className="mb-3 flex items-center justify-between gap-2">
                      <h3 id="commitment-heading" className="text-sm font-semibold text-white">
                        Invoice Commitments (DEC-03 / RFC 8785 JCS)
                      </h3>
                      {result.commitmentMatched === true && (
                        <span className="rounded border border-emerald-500/40 bg-emerald-500/15 px-2 py-0.5 text-[11px] font-semibold text-emerald-200">
                          MATCHED
                        </span>
                      )}
                      {result.commitmentMatched === false && (
                        <span className="rounded border border-rose-500/40 bg-rose-500/15 px-2 py-0.5 text-[11px] font-semibold text-rose-200">
                          MISMATCH
                        </span>
                      )}
                    </div>
                    <dl className="divide-y divide-slate-800/80">
                      <CopyableValue
                        label="On-Chain invoice_key"
                        value={result.mandate.invoiceKey}
                      />
                      <CopyableValue
                        label="On-Chain invoice_digest"
                        value={result.mandate.invoiceDigest}
                      />
                      {result.recomputedInvoiceKey && (
                        <CopyableValue
                          label="Recomputed invoice_key"
                          value={result.recomputedInvoiceKey}
                        />
                      )}
                      {result.recomputedInvoiceDigest && (
                        <CopyableValue
                          label="Recomputed invoice_digest"
                          value={result.recomputedInvoiceDigest}
                        />
                      )}
                      {result.invoiceIndex && (
                        <CopyableValue
                          label="InvoiceIndex Lock"
                          value={`revision=${result.invoiceIndex.revision} · settled=${result.invoiceIndex.settledMandate ?? 'null'} · active=${result.invoiceIndex.activeMandate ?? 'null'}`}
                        />
                      )}
                    </dl>
                  </section>
                </div>
              </div>
            )}

            {/* Expandable Technical Error Panel (PRD §10.2) */}
            {result.error && (
              <section className="rounded-xl border border-slate-800 bg-slate-900/60 p-4 text-xs">
                <div className="flex items-center justify-between gap-3">
                  <div>
                    <p className="font-semibold text-slate-100">
                      {result.error.title}{' '}
                      <code className="ml-1 rounded bg-slate-800 px-1.5 py-0.5 text-[11px] text-slate-300">
                        {result.error.prdCode}
                      </code>
                    </p>
                    <p className="mt-1 text-slate-300">{result.error.recommendedAction}</p>
                  </div>
                  {result.error.technicalDetails && (
                    <button
                      type="button"
                      onClick={() => setShowTechnicalDetails((v) => !v)}
                      aria-expanded={showTechnicalDetails}
                      className="shrink-0 rounded border border-slate-700 bg-slate-800 px-2.5 py-1 text-[11px] font-medium text-slate-200 hover:border-slate-500"
                    >
                      {showTechnicalDetails ? 'Hide technical details' : 'Show technical details'}
                    </button>
                  )}
                </div>
                {showTechnicalDetails && result.error.technicalDetails && (
                  <pre className="mt-3 overflow-x-auto rounded-lg border border-slate-800 bg-slate-950 p-3 font-mono text-[11px] text-slate-300">
                    {result.error.technicalDetails}
                  </pre>
                )}
              </section>
            )}
          </div>
        )}
      </div>
    </div>
  );
}

export default VerifyPage;

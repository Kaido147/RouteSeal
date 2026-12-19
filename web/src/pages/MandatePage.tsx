import { useCallback, useEffect, useId, useMemo, useState, type FormEvent } from 'react';
import { ErrorAlert } from '../components/ErrorAlert.tsx';
import { StatusBadge } from '../components/StatusBadge.tsx';
import { DEFAULT_ASSET_DECIMALS, formatAtomicToDecimal } from '../lib/amount/index.ts';
import { explorerAccountUrl, explorerTxUrl, getAppConfig } from '../lib/config.ts';
import { createRouteSealClient, type SacBalanceResult } from '../lib/contract/index.ts';
import { mapRouteSealError } from '../lib/errors/index.ts';
import {
  deriveMandateStatus,
  type DerivedMandateStatus,
  type InvoiceIndex,
  type Mandate,
  type Merchant,
  type RouteSealUiError,
  type SettlementReceipt,
} from '../lib/types.ts';
import type { WalletAdapter, WalletSession } from '../lib/wallet/index.ts';

export interface MandatePageProps {
  mandateId: string;
  walletSession: WalletSession | null;
  walletAdapter: WalletAdapter | null;
  onConnectWallet: () => void;
  onNavigate: (path: string) => void;
}

const STATUS_DISCLOSURE: Record<
  DerivedMandateStatus,
  { headline: string; className: string }
> = {
  Active: {
    headline: 'Approved — Not Paid (No funds reserved)',
    className: 'border-sky-500/40 bg-sky-950/30 text-sky-100',
  },
  Stale: {
    headline: 'Route Updated — Stale Mandate (Cannot Settle)',
    className: 'border-amber-500/50 bg-amber-950/35 text-amber-100',
  },
  Blocked: {
    headline: 'Merchant Revoked — Blocked',
    className: 'border-rose-500/50 bg-rose-950/40 text-rose-100',
  },
  Expired: {
    headline: 'Approval Expired — Cannot Settle',
    className: 'border-slate-600 bg-slate-900/70 text-slate-200',
  },
  Settled: {
    headline: 'Settled — Direct Atomic Transfer Complete on Stellar Testnet',
    className: 'border-emerald-500/45 bg-emerald-950/30 text-emerald-100',
  },
  Cancelled: {
    headline: 'Cancelled — Closed Without Payment',
    className: 'border-slate-700 bg-slate-900/60 text-slate-300',
  },
};

export function MandatePage({
  mandateId,
  walletSession,
  walletAdapter,
  onConnectWallet,
  onNavigate,
}: MandatePageProps) {
  const appConfig = useMemo(() => getAppConfig(), []);
  const client = useMemo(
    () => createRouteSealClient({ config: appConfig, wallet: walletAdapter }),
    [appConfig, walletAdapter],
  );

  const [lookupInput, setLookupInput] = useState<string>(mandateId);
  const [loading, setLoading] = useState<boolean>(false);
  const [error, setError] = useState<RouteSealUiError | null>(null);
  const [mandate, setMandate] = useState<Mandate | null>(null);
  const [merchant, setMerchant] = useState<Merchant | null>(null);
  const [invoiceIndex, setInvoiceIndex] = useState<InvoiceIndex | null>(null);
  const [receipt, setReceipt] = useState<SettlementReceipt | null>(null);
  const [buyerBalance, setBuyerBalance] = useState<SacBalanceResult | null>(null);
  const [recipientBalance, setRecipientBalance] = useState<SacBalanceResult | null>(null);

  const [txNotice, setTxNotice] = useState<{ message: string; txHash: string } | null>(null);
  const [settling, setSettling] = useState<boolean>(false);
  const [cancelling, setCancelling] = useState<boolean>(false);
  const [expiring, setExpiring] = useState<boolean>(false);

  // Adversarial Demo Control (PRD §14.3 / T-14)
  const [tamperedAddress, setTamperedAddress] = useState<string>('');
  const [testingTampered, setTestingTampered] = useState<boolean>(false);
  const [tamperedError, setTamperedError] = useState<RouteSealUiError | null>(null);

  const lookupInputId = useId();
  const tamperedAddressInputId = useId();

  const loadMandateState = useCallback(
    async (targetId: string) => {
      const cleanId = targetId.trim();
      if (!cleanId) return;
      setLoading(true);
      setError(null);
      try {
        const m = await client.getMandate(cleanId);
        setMandate(m);
        if (!m) {
          setMerchant(null);
          setInvoiceIndex(null);
          setReceipt(null);
          setBuyerBalance(null);
          setRecipientBalance(null);
          return;
        }
        const [merch, idx, rec, bBal, rBal] = await Promise.all([
          client.getMerchant(m.merchantId),
          client.getInvoiceIndex(m.buyer, m.merchantId, m.invoiceKey),
          client.getReceipt(m.mandateId),
          client.getSacBalance(m.buyer).catch(() => null),
          client.getSacBalance(m.recipient).catch(() => null),
        ]);
        setMerchant(merch);
        setInvoiceIndex(idx);
        setReceipt(rec);
        setBuyerBalance(bBal);
        setRecipientBalance(rBal);
      } catch (err) {
        setError(mapRouteSealError(err, { method: 'get_mandate' }));
      } finally {
        setLoading(false);
      }
    },
    [client],
  );

  useEffect(() => {
    setLookupInput(mandateId);
    if (typeof window !== 'undefined' && mandateId.trim().length > 0) {
      void loadMandateState(mandateId);
    }
  }, [mandateId, loadMandateState]);

  const handleLookupSubmit = (e: FormEvent) => {
    e.preventDefault();
    const id = lookupInput.trim();
    if (!id) return;
    onNavigate(`/mandates/${encodeURIComponent(id)}`);
  };

  const nowUnix = Math.floor(Date.now() / 1000);
  const derivedStatus = mandate ? deriveMandateStatus(mandate, merchant, nowUnix) : null;
  const isBuyerMatch = Boolean(walletSession && mandate) && walletSession?.address === mandate?.buyer;
  const canExpireOnChain = Boolean(mandate && mandate.status === 'Active' && nowUnix >= mandate.expiresAt);

  const handleSettle = async () => {
    if (!walletSession) {
      onConnectWallet();
      return;
    }
    if (!mandate) return;
    setError(null);
    setTxNotice(null);
    setSettling(true);
    try {
      const res = await client.settleMandate(
        walletSession.address,
        mandate.mandateId,
        mandate.recipient,
      );
      setTxNotice({
        message: 'Mandate settled atomically on Stellar Testnet.',
        txHash: res.txHash,
      });
      await loadMandateState(mandate.mandateId);
    } catch (err) {
      setError(mapRouteSealError(err, { method: 'settle_mandate' }));
    } finally {
      setSettling(false);
    }
  };

  const handleCancel = async () => {
    if (!walletSession) {
      onConnectWallet();
      return;
    }
    if (!mandate) return;
    setError(null);
    setTxNotice(null);
    setCancelling(true);
    try {
      const res = await client.cancelMandate({
        signerAddress: walletSession.address,
        mandateId: mandate.mandateId,
      });
      setTxNotice({
        message: 'Mandate cancelled without payment.',
        txHash: res.txHash,
      });
      await loadMandateState(mandate.mandateId);
    } catch (err) {
      setError(mapRouteSealError(err, { method: 'cancel_mandate' }));
    } finally {
      setCancelling(false);
    }
  };

  const handleExpire = async () => {
    if (!walletSession) {
      onConnectWallet();
      return;
    }
    if (!mandate) return;
    setError(null);
    setTxNotice(null);
    setExpiring(true);
    try {
      const res = await client.expireMandate({
        signerAddress: walletSession.address,
        mandateId: mandate.mandateId,
      });
      setTxNotice({
        message: 'Mandate marked expired on-chain.',
        txHash: res.txHash,
      });
      await loadMandateState(mandate.mandateId);
    } catch (err) {
      setError(mapRouteSealError(err, { method: 'expire_mandate' }));
    } finally {
      setExpiring(false);
    }
  };

  const handleTamperedTest = async (e: FormEvent) => {
    e.preventDefault();
    if (!walletSession) {
      onConnectWallet();
      return;
    }
    if (!mandate || !tamperedAddress.trim()) return;
    setTamperedError(null);
    setTestingTampered(true);
    try {
      await client.settleMandate(
        walletSession.address,
        mandate.mandateId,
        tamperedAddress.trim(),
      );
    } catch (err) {
      setTamperedError(mapRouteSealError(err, { method: 'settle_mandate' }));
    } finally {
      // Refresh balances & mandate state to prove zero funds moved
      await loadMandateState(mandate.mandateId);
      setTestingTampered(false);
    }
  };

  return (
    <div className="space-y-6">
      <header className="flex flex-col gap-3 border-b border-slate-800 pb-5 sm:flex-row sm:items-start sm:justify-between">
        <div>
          <h1 className="text-2xl font-semibold text-white">Mandate Settlement &amp; Lifecycle</h1>
          <p className="mt-1 text-sm text-slate-300">
            Inspect live on-chain mandate state, execute buyer-signed atomic settlement, or cancel /
            expire stale approvals.
          </p>
        </div>

        {mandateId && (
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={() => void loadMandateState(mandateId)}
              disabled={loading}
              className="rounded-lg border border-slate-700 bg-slate-900 px-3 py-1.5 text-xs font-medium text-slate-200 hover:border-slate-500 focus:outline-none focus:ring-2 focus:ring-sky-400 disabled:opacity-50"
            >
              {loading ? 'Refreshing…' : 'Refresh State'}
            </button>
            <button
              type="button"
              onClick={() =>
                onNavigate(
                  `/verify/${encodeURIComponent(mandateId)}${txNotice ? `?tx=${encodeURIComponent(txNotice.txHash)}` : ''}`,
                )
              }
              className="rounded-lg border border-emerald-500/40 bg-emerald-500/15 px-3 py-1.5 text-xs font-semibold text-emerald-200 hover:bg-emerald-500/25 focus:outline-none focus:ring-2 focus:ring-emerald-400"
            >
              Open in Proof Verifier →
            </button>
          </div>
        )}
      </header>

      {/* Mandate Lookup Form */}
      <section className="rounded-xl border border-slate-800 bg-slate-900/50 p-4">
        <form onSubmit={handleLookupSubmit} className="flex flex-col gap-2 sm:flex-row">
          <label htmlFor={lookupInputId} className="sr-only">
            Mandate ID (64-char hex)
          </label>
          <input
            id={lookupInputId}
            type="text"
            value={lookupInput}
            onChange={(e) => setLookupInput(e.target.value)}
            placeholder="Enter 64-char hex Mandate ID"
            className="min-w-0 flex-1 rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 font-mono text-xs text-slate-100 focus:border-sky-400 focus:outline-none"
          />
          <button
            type="submit"
            disabled={!lookupInput.trim()}
            className="shrink-0 rounded-lg bg-sky-500 px-4 py-2 text-xs font-semibold text-slate-950 hover:bg-sky-400 focus:outline-none focus:ring-2 focus:ring-sky-400 disabled:opacity-50"
          >
            Load Mandate
          </button>
        </form>
      </section>

      <ErrorAlert error={error} onDismiss={() => setError(null)} />

      {txNotice && (
        <div
          role="status"
          aria-live="polite"
          className="rounded-xl border border-emerald-500/40 bg-emerald-950/30 p-4 text-xs text-emerald-100"
        >
          <p className="font-semibold text-emerald-200">{txNotice.message}</p>
          <p className="mt-1 break-all font-mono">
            Tx:{' '}
            <a
              href={explorerTxUrl(txNotice.txHash, appConfig.explorerBaseUrl)}
              target="_blank"
              rel="noopener noreferrer"
              className="text-sky-300 underline hover:text-sky-200"
            >
              {txNotice.txHash}
            </a>
          </p>
        </div>
      )}

      {!loading && mandateId && !mandate && !error && (
        <div className="rounded-xl border border-slate-800 bg-slate-900/40 p-5 text-sm text-slate-300">
          No mandate found on Stellar Testnet for{' '}
          <code className="break-all font-mono">{mandateId}</code>.
        </div>
      )}

      {mandate && derivedStatus && (
        <div className="space-y-6">
          {/* Status Disclosure Banner */}
          <section
            className={`rounded-xl border p-5 ${STATUS_DISCLOSURE[derivedStatus].className}`}
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2.5">
                <StatusBadge status={derivedStatus} />
                <h2 className="text-base font-semibold text-white">
                  {STATUS_DISCLOSURE[derivedStatus].headline}
                </h2>
              </div>
              {derivedStatus === 'Settled' && (
                <button
                  type="button"
                  onClick={() =>
                    onNavigate(
                      `/verify/${encodeURIComponent(mandate.mandateId)}${txNotice ? `?tx=${encodeURIComponent(txNotice.txHash)}` : ''}`,
                    )
                  }
                  className="rounded-lg border border-emerald-400/50 bg-emerald-500/20 px-3.5 py-1.5 text-xs font-semibold text-emerald-100 hover:bg-emerald-500/30 focus:outline-none focus:ring-2 focus:ring-emerald-400"
                >
                  View Verified Settlement Proof →
                </button>
              )}
            </div>
          </section>

          {/* Mandate Details & Live Balances */}
          <div className="grid grid-cols-1 gap-6 lg:grid-cols-3">
            <section className="rounded-xl border border-slate-800 bg-slate-900/50 p-5 lg:col-span-2">
              <h3 className="text-sm font-semibold text-white">On-Chain Mandate Details</h3>
              <dl className="mt-3 divide-y divide-slate-800/80 text-xs">
                <div className="flex flex-col gap-1 py-2 sm:flex-row sm:justify-between">
                  <dt className="text-slate-400">Amount ({appConfig.allowedAssetLabel})</dt>
                  <dd className="font-mono text-sm font-semibold text-white">
                    {formatAtomicToDecimal(mandate.amountAtomic, DEFAULT_ASSET_DECIMALS)}{' '}
                    {appConfig.allowedAssetCode}
                  </dd>
                </div>
                <div className="flex flex-col gap-1 py-2 sm:flex-row sm:justify-between">
                  <dt className="text-slate-400">Immutable Recipient</dt>
                  <dd className="break-all font-mono text-emerald-200">
                    <a
                      href={explorerAccountUrl(mandate.recipient, appConfig.explorerBaseUrl)}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="underline hover:text-emerald-100"
                    >
                      {mandate.recipient}
                    </a>
                  </dd>
                </div>
                <div className="flex flex-col gap-1 py-2 sm:flex-row sm:justify-between">
                  <dt className="text-slate-400">Buyer</dt>
                  <dd className="break-all font-mono text-slate-200">{mandate.buyer}</dd>
                </div>
                <div className="flex flex-col gap-1 py-2 sm:flex-row sm:justify-between">
                  <dt className="text-slate-400">Route Version</dt>
                  <dd className="font-mono text-slate-200">
                    Mandate v{mandate.routeVersion}
                    {merchant ? ` (Merchant active v${merchant.routeVersion})` : ''}
                  </dd>
                </div>
                <div className="flex flex-col gap-1 py-2 sm:flex-row sm:justify-between">
                  <dt className="text-slate-400">Invoice Key</dt>
                  <dd className="break-all font-mono text-slate-300">{mandate.invoiceKey}</dd>
                </div>
                <div className="flex flex-col gap-1 py-2 sm:flex-row sm:justify-between">
                  <dt className="text-slate-400">Invoice Digest</dt>
                  <dd className="break-all font-mono text-slate-300">{mandate.invoiceDigest}</dd>
                </div>
                <div className="flex flex-col gap-1 py-2 sm:flex-row sm:justify-between">
                  <dt className="text-slate-400">Expiry</dt>
                  <dd className="font-mono text-slate-200">
                    {new Date(mandate.expiresAt * 1000).toISOString()} ({mandate.expiresAt})
                  </dd>
                </div>
                {invoiceIndex && (
                  <div className="flex flex-col gap-1 py-2 sm:flex-row sm:justify-between">
                    <dt className="text-slate-400">InvoiceIndex</dt>
                    <dd className="font-mono text-slate-300">
                      revision={invoiceIndex.revision} ·{' '}
                      {invoiceIndex.settledMandate ? 'Settled' : 'Unsettled'}
                    </dd>
                  </div>
                )}
              </dl>
            </section>

            {/* Live SAC Balances */}
            <section className="rounded-xl border border-slate-800 bg-slate-900/50 p-5 space-y-4">
              <h3 className="text-sm font-semibold text-white">Live Testnet RSDEMO Balances</h3>
              <div className="rounded-lg border border-slate-800 bg-slate-950/70 p-3 text-xs">
                <div className="text-slate-400">Buyer Balance</div>
                <div className="mt-1 font-mono text-base font-semibold text-white">
                  {buyerBalance
                    ? buyerBalance.hasTrustline
                      ? `${formatAtomicToDecimal(buyerBalance.balanceAtomic, DEFAULT_ASSET_DECIMALS)} ${appConfig.allowedAssetCode}`
                      : 'No RSDEMO trustline'
                    : '—'}
                </div>
              </div>
              <div className="rounded-lg border border-slate-800 bg-slate-950/70 p-3 text-xs">
                <div className="text-slate-400">Recipient Balance</div>
                <div className="mt-1 font-mono text-base font-semibold text-white">
                  {recipientBalance
                    ? recipientBalance.hasTrustline
                      ? `${formatAtomicToDecimal(recipientBalance.balanceAtomic, DEFAULT_ASSET_DECIMALS)} ${appConfig.allowedAssetCode}`
                      : 'No RSDEMO trustline'
                    : '—'}
                </div>
              </div>
            </section>
          </div>

          {/* Buyer Actions */}
          <section className="rounded-xl border border-slate-800 bg-slate-900/50 p-5 space-y-4">
            <h3 className="text-sm font-semibold text-white">Mandate Actions</h3>

            {walletSession && !isBuyerMatch && (
              <div
                role="alert"
                className="rounded-lg border border-amber-500/40 bg-amber-950/35 px-3.5 py-2.5 text-xs text-amber-100"
              >
                <strong>Buyer Signer Guard:</strong> Connected wallet (
                <code className="break-all font-mono">{walletSession.address}</code>) is not the
                mandate buyer (<code className="break-all font-mono">{mandate.buyer}</code>).
              </div>
            )}

            <div className="flex flex-wrap items-center gap-3">
              {derivedStatus === 'Active' && (
                <button
                  type="button"
                  onClick={() => void handleSettle()}
                  disabled={settling || (Boolean(walletSession) && !isBuyerMatch)}
                  className="rounded-lg bg-emerald-500 px-4 py-2.5 text-xs font-semibold text-slate-950 hover:bg-emerald-400 focus:outline-none focus:ring-2 focus:ring-emerald-400 disabled:cursor-not-allowed disabled:opacity-50"
                >
                  {!walletSession
                    ? 'Connect Buyer Wallet to Pay Now'
                    : settling
                      ? 'Settling on Testnet…'
                      : 'Pay Now (Sign Settlement Spend)'}
                </button>
              )}

              {(derivedStatus === 'Active' ||
                derivedStatus === 'Stale' ||
                derivedStatus === 'Blocked') && (
                <button
                  type="button"
                  onClick={() => void handleCancel()}
                  disabled={cancelling || (Boolean(walletSession) && !isBuyerMatch)}
                  className="rounded-lg border border-slate-700 bg-slate-800 px-4 py-2.5 text-xs font-semibold text-slate-100 hover:border-slate-500 focus:outline-none focus:ring-2 focus:ring-sky-400 disabled:cursor-not-allowed disabled:opacity-50"
                >
                  {cancelling ? 'Cancelling…' : 'Cancel Mandate'}
                </button>
              )}

              {canExpireOnChain && (
                <button
                  type="button"
                  onClick={() => void handleExpire()}
                  disabled={expiring}
                  className="rounded-lg border border-amber-500/40 bg-amber-500/15 px-4 py-2.5 text-xs font-semibold text-amber-200 hover:bg-amber-500/25 focus:outline-none focus:ring-2 focus:ring-amber-400 disabled:opacity-50"
                >
                  {expiring ? 'Expiring…' : 'Expire Mandate'}
                </button>
              )}
            </div>
          </section>

          {/* Settlement Receipt Summary */}
          {receipt && (
            <section className="rounded-xl border border-emerald-500/35 bg-emerald-950/20 p-5 text-xs space-y-2">
              <h3 className="text-sm font-semibold text-emerald-200">On-Chain SettlementReceipt</h3>
              <div className="break-all font-mono text-slate-200">
                Settled Ledger: {receipt.settledLedger} · Settled At:{' '}
                {new Date(receipt.settledAt * 1000).toISOString()}
              </div>
              <div className="break-all font-mono text-slate-300">
                Recipient: {receipt.recipient} · Route v{receipt.routeVersion}
              </div>
            </section>
          )}

          {/* Adversarial Demo Control (PRD §14.3 / T-14) */}
          {mandate.status === 'Active' && (
            <details className="rounded-xl border border-rose-500/30 bg-rose-950/15 p-4 text-xs">
              <summary className="cursor-pointer font-semibold text-rose-200">
                Adversarial Demo Control (PRD §14.3 / T-14): Test On-Chain Tampered-Recipient
                Rejection
              </summary>
              <p className="mt-2 text-slate-300">
                Submits <code className="font-mono">settle_mandate</code> with a caller-supplied
                alternate <code className="font-mono">expected_recipient</code> address. The
                contract rejects with <code className="font-mono">RouteUnauthorized (#6)</code> and
                zero tokens move.
              </p>
              <form onSubmit={(e) => void handleTamperedTest(e)} className="mt-3 flex flex-col gap-2 sm:flex-row">
                <label htmlFor={tamperedAddressInputId} className="sr-only">
                  Alternate attacker address (G...)
                </label>
                <input
                  id={tamperedAddressInputId}
                  type="text"
                  required
                  value={tamperedAddress}
                  onChange={(e) => setTamperedAddress(e.target.value)}
                  placeholder="Alternate attacker address (G...)"
                  className="min-w-0 flex-1 rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 font-mono text-xs text-slate-100 focus:border-rose-400 focus:outline-none"
                />
                <button
                  type="submit"
                  disabled={testingTampered || !tamperedAddress.trim()}
                  className="shrink-0 rounded-lg border border-rose-400/50 bg-rose-600 px-3.5 py-2 font-semibold text-white hover:bg-rose-500 focus:outline-none focus:ring-2 focus:ring-rose-400 disabled:opacity-50"
                >
                  {testingTampered ? 'Testing…' : 'Test Tampered Recipient'}
                </button>
              </form>
              {tamperedError && (
                <div className="mt-3">
                  <ErrorAlert error={tamperedError} onDismiss={() => setTamperedError(null)} />
                </div>
              )}
            </details>
          )}
        </div>
      )}
    </div>
  );
}

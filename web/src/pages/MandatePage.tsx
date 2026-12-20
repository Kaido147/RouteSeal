import { PaymentSteps } from '../components/PaymentSteps';
import { Button } from '../components/Button';
import { AddressChip } from '../components/AddressChip';
import { Card, Fact } from '../components/Card';
import { SectionHeader } from '../components/SectionHeader';
import { WalletPanel } from '../components/WalletPanel';
import { distinctRecipient } from '../components/guards';
import { TransactionNotice, hex, Field, account } from '../components/Field';
import { useNow } from '../components/useNow';
import { useCallback, useEffect, useRef, useMemo, useState, type FormEvent } from 'react';
import { ErrorAlert } from '../components/ErrorAlert.tsx';
import { StatusBadge } from '../components/StatusBadge.tsx';
import { DEFAULT_ASSET_DECIMALS, formatAtomicToDecimal } from '../lib/amount/index.ts';
import type { RouteSealApiClient, SyncTxResult, TxState } from '../lib/api/types.ts';
import { getAppConfig } from '../lib/config.ts';
import { createRouteSealClient, type SacBalanceResult } from '../lib/contract/index.ts';
import { mapRouteSealError } from '../lib/errors/index.ts';
import {
  deriveMandateStatus,
  type ArchivalRestoreDetail,
  type DerivedMandateStatus,
  type InvoiceIndex,
  type Mandate,
  type Merchant,
  type PreSignAuthSummary,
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
  apiClient?: RouteSealApiClient;
}

const MANDATE_REQUEST_STORAGE_PREFIX = 'routeseal.mandateRequestId.';

const STATUS_DISCLOSURE: Record<DerivedMandateStatus, { headline: string; className: string }> = {
  Active: {
    headline: 'Approved — Not Paid (No funds reserved)',
    className: 'notice',
  },
  Stale: {
    headline: 'Outdated Payout Account — Stale Mandate (Cannot Settle)',
    className: 'warning',
  },
  Blocked: {
    headline: 'Merchant Revoked — Blocked',
    className: 'failure',
  },
  Expired: {
    headline: 'Approval Expired — Cannot Settle',
    className: 'warning',
  },
  Settled: {
    headline: 'Settled — Direct Atomic Transfer Complete on Stellar Testnet',
    className: 'success',
  },
  Cancelled: {
    headline: 'Cancelled — Closed Without Payment',
    className: 'notice',
  },
};

export interface SyncStatusState {
  txState: TxState;
  settledLedger: number | null;
  invoiceUpdated: boolean;
  note?: string;
}

const TX_STATE_META: Record<TxState, { label: string; className: string }> = {
  submitted: {
    label: 'Submitted',
    className: 'notice',
  },
  pending_confirmation: {
    label: 'Pending Confirmation',
    className: 'warning',
  },
  verified_settlement: {
    label: 'Verified Settlement',
    className: 'success',
  },
  unknown: {
    label: 'Unknown',
    className: 'warning',
  },
};

/**
 * Formats Track A `HACK-05` 4-state transaction verification taxonomy labels.
 */
export function formatTxStateLabel(txState: TxState): string {
  return TX_STATE_META[txState].label;
}

export function formatStaleRouteHeadline(mandate: Mandate, merchant: Merchant | null): string {
  if (merchant) {
    return `Outdated Payout Account (v${mandate.routeVersion} → v${merchant.routeVersion}) — Cannot Settle`;
  }
  return STATUS_DISCLOSURE.Stale.headline;
}

function getRememberedRequestId(mandateId: string): string | undefined {
  if (!mandateId || typeof window === 'undefined') return undefined;
  try {
    const val = window.sessionStorage.getItem(`${MANDATE_REQUEST_STORAGE_PREFIX}${mandateId}`);
    return val && val.trim().length > 0 ? val.trim() : undefined;
  } catch {
    return undefined;
  }
}

export interface SettlementPreSignSummaryProps {
  mandate: Mandate;
  summary: PreSignAuthSummary | null;
  loading?: boolean;
}

export function SettlementPreSignSummary({
  mandate,
  summary,
  loading = false,
}: SettlementPreSignSummaryProps) {
  const buyer = summary?.tokenTransfer?.from ?? summary?.signer ?? mandate.buyer;
  const recipient = summary?.tokenTransfer?.to ?? mandate.recipient;
  const amountAtomic = summary?.tokenTransfer?.amountAtomic ?? mandate.amountAtomic;
  const assetContractId = summary?.tokenTransfer?.assetContractId ?? mandate.asset;
  const disclosure = summary?.disclosure ?? 'Transfers tokens now';
  const formattedAmount = formatAtomicToDecimal(amountAtomic, DEFAULT_ASSET_DECIMALS) + ' RSDEMO';

  return (
    <div className="warning space-y-3" aria-label="Pre-sign settlement authorization summary">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <strong className="text-ink">Pre-Sign Authorization Summary</strong>
        <span className="rounded-full bg-danger-soft px-2.5 py-0.5 text-xs font-semibold text-danger">
          {disclosure}
        </span>
      </div>
      {loading ? (
        <p role="status">Simulating Soroban authorization tree before opening your wallet…</p>
      ) : (
        <p>
          {summary
            ? `Verified Soroban auth tree (${summary.method} + ${summary.subInvocationCount} token transfer sub-invocation).`
            : 'Review exact direct token transfer parameters before wallet signing.'}{' '}
          Signing transfers <strong>{formattedAmount}</strong> directly from the buyer to the stored
          recipient on Stellar Testnet. RouteSeal cannot redirect or reverse the transfer.
        </p>
      )}
      <dl className="facts">
        <Fact label="Buyer (Signer)">
          <AddressChip label="buyer" value={buyer} />
        </Fact>
        <Fact label="Verified Recipient">
          <AddressChip label="recipient" value={recipient} />
        </Fact>
        <Fact label="Exact Amount">
          <code>
            {formattedAmount} ({amountAtomic} atomic)
          </code>
        </Fact>
        <Fact label="Asset Contract ID">
          <AddressChip label="asset contract" value={assetContractId} />
        </Fact>
        <Fact label="Funds Impact">
          <strong>{disclosure}</strong>
        </Fact>
      </dl>
    </div>
  );
}

export interface ArchivalRestoreBannerProps {
  detail: ArchivalRestoreDetail;
  walletConnected: boolean;
  restoring: boolean;
  disabled?: boolean;
  onRestore: () => void;
}

export function ArchivalRestoreBanner({
  detail,
  walletConnected,
  restoring,
  disabled = false,
  onRestore,
}: ArchivalRestoreBannerProps) {
  return (
    <div role="alert" className="warning space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <strong className="text-ink">Archived Testnet Ledger Entry Detected</strong>
        <span className="rounded-full bg-peach px-2.5 py-0.5 text-xs font-semibold text-brand">
          RestoreFootprintOp · Zero funds moved
        </span>
      </div>
      <p>{detail.message}</p>
      <p className="muted">
        Restore the archived entry on Stellar Testnet (estimated resource fee:{' '}
        <code>{detail.minResourceFee}</code> stroops) using any connected Testnet account, then this
        page will automatically reload the mandate.
      </p>
      <div className="actions">
        <Button busy={restoring} disabled={disabled || restoring} onClick={onRestore}>
          {restoring
            ? 'Restoring archived entry…'
            : walletConnected
              ? 'Restore Archived Entry (RestoreFootprintOp)'
              : 'Connect Wallet to Restore Archived Entry (RestoreFootprintOp)'}
        </Button>
      </div>
    </div>
  );
}

export function SyncStatusBanner({ status }: { status: SyncStatusState | null }) {
  if (!status) return null;
  const meta = TX_STATE_META[status.txState];
  return (
    <div role="status" className={meta.className + ' space-y-1'}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <strong>Workspace RPC Sync Status: {meta.label}</strong>
        {status.settledLedger !== null && (
          <code className="text-xs">Ledger #{status.settledLedger}</code>
        )}
      </div>
      {status.note && <p className="muted">{status.note}</p>}
    </div>
  );
}

export function MandatePage({
  mandateId,
  walletSession,
  walletAdapter,
  onConnectWallet,
  onNavigate,
  apiClient,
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
  const [syncStatus, setSyncStatus] = useState<SyncStatusState | null>(null);
  const [settling, setSettling] = useState<boolean>(false);
  const [cancelling, setCancelling] = useState<boolean>(false);
  const [expiring, setExpiring] = useState<boolean>(false);
  const [restoring, setRestoring] = useState<boolean>(false);
  const [cancelledFromStale, setCancelledFromStale] = useState<boolean>(false);

  // Pre-Sign Authorization Summary state (`H0-A` `PROD-07`)
  const [previewingAuth, setPreviewingAuth] = useState<boolean>(false);
  const [preSignSummary, setPreSignSummary] = useState<PreSignAuthSummary | null>(null);

  // Adversarial Demo Control (PRD §14.3 / T-14)
  const [tamperedAddress, setTamperedAddress] = useState<string>('');
  const [testingTampered, setTestingTampered] = useState<boolean>(false);
  const [tamperedError, setTamperedError] = useState<RouteSealUiError | null>(null);

  const [review, setReview] = useState(false);
  const sequence = useRef(0);
  const busy = settling || expiring || cancelling || testingTampered || restoring;

  useEffect(() => {
    setReview(false);
    setPreSignSummary(null);
  }, [walletSession]);

  useEffect(() => {
    if (review) document.getElementById('final-review')?.focus();
  }, [review]);

  const loadMandateState = useCallback(
    async (targetId: string) => {
      const cleanId = targetId.trim();
      if (!cleanId) return;
      const request = ++sequence.current;
      setReview(false);
      setPreSignSummary(null);
      setMandate(null);
      setLoading(true);
      setError(null);
      try {
        const m = await client.getMandate(cleanId);
        if (request !== sequence.current) return;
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
        if (request !== sequence.current) return;
        setMandate(m);
        setMerchant(merch);
        setInvoiceIndex(idx);
        setReceipt(rec);
        setBuyerBalance(bBal);
        setRecipientBalance(rBal);
      } catch (err) {
        if (request === sequence.current)
          setError(mapRouteSealError(err, { method: 'get_mandate' }));
      } finally {
        if (request === sequence.current) setLoading(false);
      }
    },
    [client],
  );

  useEffect(() => {
    setLookupInput(mandateId);
    setCancelledFromStale(false);
    setSyncStatus(null);
    if (typeof window !== 'undefined' && mandateId.trim().length > 0) {
      void loadMandateState(mandateId);
    }
  }, [mandateId, loadMandateState]);

  const runPostTxSync = useCallback(
    async (
      txHash: string,
      action: 'settle_mandate' | 'cancel_mandate' | 'expire_mandate',
      targetMandateId: string,
    ) => {
      if (!apiClient) return;
      setSyncStatus({
        txState: 'submitted',
        settledLedger: null,
        invoiceUpdated: false,
        note: 'Verifying confirmed transaction against Stellar Testnet RPC for workspace cache…',
      });
      try {
        const rememberedRequestId = getRememberedRequestId(targetMandateId);
        const result: SyncTxResult = await apiClient.syncTx({
          txHash,
          ...(rememberedRequestId ? { requestId: rememberedRequestId } : {}),
          action,
        });
        setSyncStatus({
          txState: result.txState,
          settledLedger: result.settledLedger ?? null,
          invoiceUpdated: result.invoiceUpdated,
          note: result.invoiceUpdated
            ? 'Hosted invoice and payment history cache updated from verified Testnet RPC data.'
            : 'Transaction recorded in non-authoritative workspace cache. Authoritative proof lives on Stellar Testnet.',
        });
      } catch {
        setSyncStatus({
          txState: 'unknown',
          settledLedger: null,
          invoiceUpdated: false,
          note: 'Your on-chain Stellar Testnet transaction succeeded, but workspace cache sync could not confirm it yet. Verify directly via /verify/:id or refresh Payment History.',
        });
      }
    },
    [apiClient],
  );

  const handleLookupSubmit = (e: FormEvent) => {
    e.preventDefault();
    const id = lookupInput.trim();
    if (!id) return;
    if (id === mandateId) {
      void loadMandateState(id);
      return;
    }
    onNavigate(`/mandates/${encodeURIComponent(id)}`);
  };

  const nowUnix = useNow();
  const derivedStatus = mandate ? deriveMandateStatus(mandate, merchant, nowUnix) : null;
  const isBuyerMatch =
    Boolean(walletSession && mandate) && walletSession?.address === mandate?.buyer;
  const canExpireOnChain = Boolean(
    mandate && mandate.status === 'Active' && nowUnix >= mandate.expiresAt,
  );

  const eligible =
    derivedStatus === 'Active' &&
    merchant?.status === 'Active' &&
    mandate?.recipient === merchant.activeRecipient &&
    mandate?.asset === appConfig.allowedAssetContractId &&
    isBuyerMatch &&
    !canExpireOnChain;
  const unknown = error?.layer === 'rpc-storage';
  const locked = loading || busy || unknown;
  const demoAllowed =
    !!mandate && eligible && distinctRecipient(tamperedAddress, mandate.recipient);

  // Simulate `settle_mandate` auth tree automatically when buyer enters Step 2 confirmation (`PROD-07`).
  useEffect(() => {
    if (!review || !mandate || !walletSession || !eligible) {
      return;
    }
    let active = true;
    setPreviewingAuth(true);
    setPreSignSummary(null);
    setError(null);
    void (async () => {
      try {
        const summary = await client.previewSettlementAuth(
          walletSession.address,
          mandate.mandateId,
          mandate.recipient,
          {
            expectedAmountAtomic: mandate.amountAtomic,
            expectedBuyer: mandate.buyer,
            expectedAssetContractId: mandate.asset,
          },
        );
        if (active) setPreSignSummary(summary);
      } catch (err) {
        if (active) setError(mapRouteSealError(err, { method: 'settle_mandate' }));
      } finally {
        if (active) setPreviewingAuth(false);
      }
    })();
    return () => {
      active = false;
    };
  }, [review, mandate, walletSession, eligible, client]);

  const handleSettle = async () => {
    if (!walletSession) {
      onConnectWallet();
      return;
    }
    if (
      !mandate ||
      locked ||
      previewingAuth ||
      !eligible ||
      !review ||
      mandate.expiresAt <= Date.now() / 1000
    )
      return;
    setReview(false);
    setError(null);
    setTxNotice(null);
    setSyncStatus(null);
    setSettling(true);
    try {
      const res = await client.settleMandate(
        walletSession.address,
        mandate.mandateId,
        mandate.recipient,
        {
          expectedAmountAtomic: mandate.amountAtomic,
          expectedBuyer: mandate.buyer,
          expectedAssetContractId: mandate.asset,
          onBeforeSign: (summary) => {
            setPreSignSummary(summary);
          },
        },
      );
      setTxNotice({
        message: 'Approved invoice paid atomically on Stellar Testnet.',
        txHash: res.txHash,
      });
      void runPostTxSync(res.txHash, 'settle_mandate', mandate.mandateId);
      await loadMandateState(mandate.mandateId);
    } catch (err) {
      setError(mapRouteSealError(err, { method: 'settle_mandate' }));
    } finally {
      setSettling(false);
    }
  };

  const handleCancel = async (isStaleReissue = false) => {
    if (!walletSession) {
      onConnectWallet();
      return;
    }
    if (!mandate || locked || !isBuyerMatch || mandate.status !== 'Active') return;
    setError(null);
    setTxNotice(null);
    setSyncStatus(null);
    setCancelling(true);
    try {
      const res = await client.cancelMandate({
        signerAddress: walletSession.address,
        mandateId: mandate.mandateId,
      });
      setCancelledFromStale(isStaleReissue);
      setTxNotice({
        message: isStaleReissue
          ? 'Outdated approval cancelled without payment. You can now approve updated payment terms.'
          : 'Mandate cancelled without payment.',
        txHash: res.txHash,
      });
      void runPostTxSync(res.txHash, 'cancel_mandate', mandate.mandateId);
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
    if (!mandate || locked || !canExpireOnChain) return;
    setError(null);
    setTxNotice(null);
    setSyncStatus(null);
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
      void runPostTxSync(res.txHash, 'expire_mandate', mandate.mandateId);
      await loadMandateState(mandate.mandateId);
    } catch (err) {
      setError(mapRouteSealError(err, { method: 'expire_mandate' }));
    } finally {
      setExpiring(false);
    }
  };

  const handleRestoreFootprint = async () => {
    const restoreDetail = error?.archivalRestoreRequired;
    if (!restoreDetail) return;
    if (!walletSession) {
      onConnectWallet();
      return;
    }
    setRestoring(true);
    setTxNotice(null);
    try {
      const res = await client.restoreArchivedFootprint(restoreDetail, walletSession.address);
      setTxNotice({
        message: 'Archived ledger entry restored via RestoreFootprintOp. Reloading mandate…',
        txHash: res.txHash,
      });
      setError(null);
      const reloadId = mandate?.mandateId || mandateId || lookupInput;
      if (reloadId.trim()) {
        await loadMandateState(reloadId);
      }
    } catch (err) {
      setError(mapRouteSealError(err, { method: 'restore_footprint' }));
    } finally {
      setRestoring(false);
    }
  };

  const handleTamperedTest = async (e: FormEvent) => {
    e.preventDefault();
    if (!walletSession) {
      onConnectWallet();
      return;
    }
    if (!mandate || !demoAllowed || locked || review || mandate.expiresAt <= Date.now() / 1000)
      return;
    setTamperedError(null);
    setTestingTampered(true);
    try {
      const result = await client.settleMandate(
        walletSession.address,
        mandate.mandateId,
        tamperedAddress.trim(),
      );
      setTxNotice({
        message: 'Unexpected settlement response. Inspect the transaction.',
        txHash: result.txHash,
      });
    } catch (err) {
      setTamperedError(mapRouteSealError(err, { method: 'settle_mandate' }));
    } finally {
      // Refresh balances & mandate state to prove zero funds moved
      await loadMandateState(mandate.mandateId);
      setTestingTampered(false);
    }
  };

  const amount = mandate
    ? formatAtomicToDecimal(mandate.amountAtomic, DEFAULT_ASSET_DECIMALS) + ' RSDEMO'
    : '';
  const statusHeadline =
    mandate && derivedStatus
      ? derivedStatus === 'Stale'
        ? formatStaleRouteHeadline(mandate, merchant)
        : STATUS_DISCLOSURE[derivedStatus].headline
      : '';

  return (
    <div className="mx-auto max-w-[800px] space-y-5">
      <SectionHeader
        kicker="Buyer · Step 2 of 2"
        title="Mandate details"
        description="Inspect the recorded approval and its current status. Only Pay Approved Invoice transfers tokens."
      />
      <PaymentSteps step={2} />
      {!review && (
        <Card>
          <form
            onSubmit={handleLookupSubmit}
            className="grid gap-3 sm:grid-cols-[1fr_auto] sm:items-start"
          >
            <Field
              label="Mandate ID"
              pattern={hex}
              value={lookupInput}
              change={setLookupInput}
              disabled={busy || loading}
            />
            <Button className="outline-btn sm:mt-7" type="submit" disabled={busy || loading}>
              {lookupInput === mandateId && mandateId ? 'Refresh' : 'Open mandate'}
            </Button>
          </form>
        </Card>
      )}
      {loading && <p role="status">Reading mandate and balances…</p>}
      {error?.archivalRestoreRequired && (
        <ArchivalRestoreBanner
          detail={error.archivalRestoreRequired}
          walletConnected={Boolean(walletSession)}
          restoring={restoring}
          disabled={settling || cancelling || expiring || testingTampered}
          onRestore={() => void handleRestoreFootprint()}
        />
      )}
      <ErrorAlert error={error} />
      <TransactionNotice notice={txNotice} />
      <SyncStatusBanner status={syncStatus} />
      {busy && <p role="status">Awaiting wallet and network confirmation or refreshing records…</p>}
      {!mandate && !loading && mandateId && !error && (
        <p className="warning">No mandate loaded for this ID.</p>
      )}
      {mandate && derivedStatus && (
        <>
          <Card className="checkout space-y-5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 tabIndex={-1} id="final-review">
                {review ? 'Pay Approved Invoice' : 'Payment authorization'}
              </h2>
              <StatusBadge status={derivedStatus} />
            </div>
            {unknown ? (
              <div className="warning" role="alert">
                {error?.archivalRestoreRequired
                  ? 'Archived ledger state must be restored via RestoreFootprintOp above before continuing.'
                  : 'Transaction outcome unknown. Check the transaction and refresh this mandate before retrying.'}
              </div>
            ) : (
              <p className={STATUS_DISCLOSURE[derivedStatus].className}>{statusHeadline}</p>
            )}
            {derivedStatus === 'Stale' && (
              <div className="warning space-y-2">
                <p>
                  <strong>
                    Outdated Payout Account
                    {merchant ? ` (v${mandate.routeVersion} → v${merchant.routeVersion})` : ''}
                  </strong>
                  : The supplier updated their verified payout account after you approved these
                  terms. RouteSeal blocks settlement so funds can never be silently redirected.
                </p>
                <p>
                  Use <strong>Cancel &amp; Re-Approve Terms</strong> below to close this stale
                  mandate without moving funds, then approve updated payment instructions from the
                  supplier.
                </p>
              </div>
            )}
            {cancelledFromStale && mandate.status === 'Cancelled' && (
              <div className="notice space-y-2">
                <p>
                  This outdated mandate is now closed. Ask the supplier for updated payment
                  instructions bound to the new payout account version and approve the replacement
                  terms.
                </p>
                <div className="actions">
                  <Button className="small outline-btn" onClick={() => onNavigate('/pay')}>
                    Review updated payment request
                  </Button>
                </div>
              </div>
            )}
            {!merchant && (
              <p className="warning">Current supplier unavailable. Settlement is blocked.</p>
            )}
            <p className="amount">{amount}</p>
            <dl className="facts">
              <Fact label="Approved recipient">
                <AddressChip label="recipient" value={mandate.recipient} />
              </Fact>
              <Fact label="Buyer">
                <AddressChip label="buyer" value={mandate.buyer} />
              </Fact>
              <Fact label="Merchant ID">
                <AddressChip label="merchant ID" value={mandate.merchantId} />
              </Fact>
              <Fact label="Approved route">v{mandate.routeVersion}</Fact>
              {merchant && (
                <Fact label="Current verified payout account">
                  v{merchant.routeVersion} · {merchant.status}
                  <br />
                  <AddressChip value={merchant.activeRecipient} />
                </Fact>
              )}
              <Fact label="Expiration">{new Date(mandate.expiresAt * 1000).toUTCString()}</Fact>
              <Fact label="Asset">{appConfig.allowedAssetLabel} · Stellar Testnet</Fact>
              <Fact label="Asset issuer">
                <AddressChip value={appConfig.allowedAssetIssuer} />
              </Fact>
              <Fact label="Token contract">
                <AddressChip value={mandate.asset} />
              </Fact>
            </dl>
            {mandate.status === 'Active' && (
              <>
                <WalletPanel
                  role="buyer"
                  account={walletSession?.address}
                  required={mandate.buyer}
                  connect={onConnectWallet}
                  busy={busy}
                />
                {canExpireOnChain && (
                  <p className="warning">
                    Deadline elapsed. This approval still needs to be closed on-chain. Any connected
                    signer can record expiry.
                  </p>
                )}
                {review ? (
                  <div className="space-y-4">
                    <SettlementPreSignSummary
                      mandate={mandate}
                      summary={preSignSummary}
                      loading={previewingAuth}
                    />
                    <div className="actions">
                      <Button
                        className="brand"
                        disabled={!eligible || locked || previewingAuth}
                        onClick={handleSettle}
                      >
                        Pay Approved Invoice
                      </Button>
                      <Button
                        className="outline-btn"
                        onClick={() => {
                          setReview(false);
                          setPreSignSummary(null);
                          requestAnimationFrame(() => document.getElementById('review')?.focus());
                        }}
                      >
                        Return to mandate
                      </Button>
                    </div>
                  </div>
                ) : (
                  <div className="actions">
                    {derivedStatus === 'Active' && (
                      <Button
                        id="review"
                        className="brand"
                        disabled={!eligible || locked}
                        onClick={() => setReview(true)}
                      >
                        Pay Approved Invoice
                      </Button>
                    )}
                    {derivedStatus === 'Stale' ? (
                      <Button
                        className="brand"
                        disabled={!isBuyerMatch || locked}
                        onClick={() => void handleCancel(true)}
                      >
                        Cancel &amp; Re-Approve Terms
                      </Button>
                    ) : (
                      <Button
                        className="outline-btn"
                        disabled={!isBuyerMatch || locked}
                        onClick={() => void handleCancel(false)}
                      >
                        Cancel mandate
                      </Button>
                    )}
                    {canExpireOnChain && (
                      <Button
                        className="outline-btn"
                        disabled={!walletSession || locked}
                        onClick={handleExpire}
                      >
                        Record expiry
                      </Button>
                    )}
                  </div>
                )}
              </>
            )}
            {mandate.status === 'Settled' && (
              <Button onClick={() => onNavigate('/verify/' + mandate.mandateId)}>
                Verify proof
              </Button>
            )}
          </Card>
          {!review && (
            <>
              <details className="card">
                <summary>Balances, invoice and settlement evidence</summary>
                <dl className="facts">
                  {(
                    [
                      ['Buyer', buyerBalance],
                      ['Recipient', recipientBalance],
                    ] as const
                  ).map(([label, b]) => (
                    <Fact key={label} label={label + ' balance'}>
                      <code>
                        {!b
                          ? 'Unavailable'
                          : b.hasTrustline
                            ? formatAtomicToDecimal(b.balanceAtomic) + ' RSDEMO'
                            : 'No RSDEMO trustline'}
                      </code>
                    </Fact>
                  ))}
                  <Fact label="Mandate ID">
                    <AddressChip value={mandate.mandateId} />
                  </Fact>
                  <Fact label="Invoice key">
                    <AddressChip value={mandate.invoiceKey} />
                  </Fact>
                  <Fact label="Invoice digest">
                    <AddressChip value={mandate.invoiceDigest} />
                  </Fact>
                  <Fact label="Invoice revision">{invoiceIndex?.revision ?? 'Unavailable'}</Fact>
                  <Fact label="Created ledger">
                    <code>{mandate.createdLedger}</code>
                  </Fact>
                  {receipt && (
                    <>
                      <Fact label="Settlement ledger">
                        <code>{receipt.settledLedger}</code>
                      </Fact>
                      <Fact label="Paid to">
                        <AddressChip value={receipt.recipient} />
                      </Fact>
                      <Fact label="Recorded at">
                        {new Date(receipt.settledAt * 1000).toUTCString()}
                      </Fact>
                    </>
                  )}
                </dl>
              </details>
              {derivedStatus === 'Active' && (
                <details className="card">
                  <summary>Demonstrate recipient protection · T-14</summary>
                  <form onSubmit={handleTamperedTest} className="space-y-4">
                    <p className="warning">
                      This calls the real Testnet settlement client with a different expected
                      account. Rejection can occur during simulation before submission. Check the
                      refreshed mandate and balances for the outcome.
                    </p>
                    <Field
                      label="Different test recipient"
                      pattern={account}
                      value={tamperedAddress}
                      change={(v) => {
                        setTamperedAddress(v);
                        setTamperedError(null);
                      }}
                      disabled={locked}
                    />
                    {tamperedAddress && !demoAllowed && (
                      <p className="warning">
                        Use a different valid account with an eligible buyer and active mandate.
                      </p>
                    )}
                    <Button type="submit" className="outline-btn" disabled={!demoAllowed || locked}>
                      Test recipient mismatch
                    </Button>
                  </form>
                </details>
              )}
              <ErrorAlert error={tamperedError} />
            </>
          )}
        </>
      )}
    </div>
  );
}

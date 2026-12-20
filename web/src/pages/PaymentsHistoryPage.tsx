import { Modal } from '../components/Feedback';
import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { AddressChip } from '../components/AddressChip.tsx';
import { Button } from '../components/Button.tsx';
import { Card, Fact } from '../components/Card.tsx';
import { ErrorAlert } from '../components/ErrorAlert.tsx';
import { SectionHeader } from '../components/SectionHeader.tsx';
import { DEFAULT_ASSET_DECIMALS, formatAtomicToDecimal } from '../lib/amount/index.ts';
import type { PaymentCacheRecord, SyncRefreshResult, TxState } from '../lib/api/types.ts';
import { explorerTxUrl, getAppConfig } from '../lib/config.ts';
import { mapRouteSealError } from '../lib/errors/index.ts';
import { buildPaymentsCsv, triggerCsvDownload } from '../lib/export/csv.ts';
import type { RouteSealUiError } from '../lib/types.ts';
import type { WorkspacePageProps } from './OnboardingSettingsPage.tsx';

export type { WorkspacePageProps };

const TX_STATE_META: Record<TxState, { label: string; badgeClass: string; description: string }> = {
  submitted: {
    label: 'Submitted',
    badgeClass: 'bg-blue-50 text-blue-900',
    description: 'Submitted to Stellar Testnet; awaiting ledger confirmation.',
  },
  pending_confirmation: {
    label: 'Pending Confirmation',
    badgeClass: 'bg-warning-soft text-warning',
    description: 'Awaiting final Testnet RPC settlement verification.',
  },
  verified_settlement: {
    label: 'Verified Settlement',
    badgeClass: 'bg-success-soft text-success',
    description: 'Settlement confirmed on-chain with a RouteSeal receipt.',
  },
  unknown: {
    label: 'Unknown',
    badgeClass: 'bg-unknown-soft text-unknown',
    description: 'Status could not be confirmed within current Testnet RPC retention.',
  },
};

function buildVerifyPath(payment: PaymentCacheRecord): string {
  const base = `/verify/${encodeURIComponent(payment.mandateIdHex)}`;
  return payment.txHash ? `${base}?tx=${encodeURIComponent(payment.txHash)}` : base;
}

export function PaymentsHistoryPage({ apiClient, contractClient, onNavigate }: WorkspacePageProps) {
  const appConfig = getAppConfig();

  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<RouteSealUiError | null>(null);
  const [syncResult, setSyncResult] = useState<SyncRefreshResult | null>(null);

  const [payments, setPayments] = useState<PaymentCacheRecord[]>([]);
  const [statusFilter, setStatusFilter] = useState<TxState | ''>('');
  const [searchQuery, setSearchQuery] = useState('');
  const [fromDate, setFromDate] = useState('');
  const [toDate, setToDate] = useState('');

  // Printable receipt state
  const [receiptTarget, setReceiptTarget] = useState<PaymentCacheRecord | null>(null);
  const [receiptRouteVersion, setReceiptRouteVersion] = useState<number | null>(null);
  const [receiptSettledAt, setReceiptSettledAt] = useState<number | null>(null);
  const [loadingReceiptMeta, setLoadingReceiptMeta] = useState(false);

  const loadPayments = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const list = await apiClient.listPayments({
        status: statusFilter,
        q: searchQuery.trim() || undefined,
        from: fromDate || undefined,
        to: toDate || undefined,
      });
      setPayments(list);
    } catch (err) {
      setError(mapRouteSealError(err));
    } finally {
      setLoading(false);
    }
  }, [apiClient, fromDate, searchQuery, statusFilter, toDate]);

  useEffect(() => {
    void loadPayments();
  }, [loadPayments]);

  async function handleRefreshFromChain() {
    setRefreshing(true);
    setError(null);
    try {
      const res = await apiClient.syncRefresh();
      setSyncResult(res);
      await loadPayments();
    } catch (err) {
      setError(mapRouteSealError(err));
    } finally {
      setRefreshing(false);
    }
  }

  function handleFilterSubmit(e: FormEvent) {
    e.preventDefault();
    void loadPayments();
  }

  function handleExportCsv() {
    const origin = typeof window !== 'undefined' ? window.location.origin : '';
    const csv = buildPaymentsCsv(payments, {
      baseUrl: origin,
      assetDecimals: appConfig.allowedAssetDecimals,
      assetLabel: appConfig.allowedAssetLabel,
    });
    const stamp = new Date().toISOString().slice(0, 10);
    triggerCsvDownload(csv, `routeseal-payments-${stamp}.csv`);
  }

  async function openReceipt(payment: PaymentCacheRecord) {
    setReceiptTarget(payment);
    setReceiptRouteVersion(null);
    setReceiptSettledAt(null);
    setLoadingReceiptMeta(true);
    try {
      const receipt = await contractClient.getReceipt(payment.mandateIdHex);
      if (receipt) {
        setReceiptRouteVersion(receipt.routeVersion);
        setReceiptSettledAt(receipt.settledAt);
      } else {
        const mandate = await contractClient.getMandate(payment.mandateIdHex);
        if (mandate) {
          setReceiptRouteVersion(mandate.routeVersion);
          setReceiptSettledAt(mandate.settledAt);
        }
      }
    } catch {
      // Non-fatal: printable receipt still renders cached ledger & payment facts.
    } finally {
      setLoadingReceiptMeta(false);
    }
  }

  const origin = typeof window !== 'undefined' ? window.location.origin : '';

  return (
    <div className="space-y-6">
      <div className="no-print space-y-6">
        <div className="flex flex-wrap items-end justify-between gap-4">
          <SectionHeader
            kicker="Testnet ledger"
            title="Payment history"
            description="Check transaction status, print receipts or export the filtered list."
          />
          <div className="actions">
            <Button className="brand" busy={refreshing} onClick={handleRefreshFromChain}>
              {refreshing ? 'Refreshing from Chain…' : 'Refresh from Chain'}
            </Button>
            <Button
              className="outline-btn"
              disabled={payments.length === 0}
              onClick={handleExportCsv}
            >
              Export CSV
            </Button>
          </div>
        </div>

        {apiClient.isLocalPreview && (
          <div className="warning" role="status">
            Local Dev Preview Mode — No Cloud Credentials Connected
          </div>
        )}

        <div className="notice" role="status">
          <strong>History may be incomplete.</strong> Refresh from Chain checks up to 100 events
          within the Testnet RPC retention window of about 7 days. Open a proof to verify a
          settlement independently.
        </div>

        {syncResult && (
          <div className={syncResult.gapDetected ? 'warning' : 'success'} role="status">
            <p className="font-semibold">
              Synced {syncResult.syncedCount} record{syncResult.syncedCount === 1 ? '' : 's'}
              {syncResult.lastSyncedLedger !== null
                ? ` up to ledger ${syncResult.lastSyncedLedger}`
                : syncResult.latestLedger !== undefined
                  ? ` up to ledger ${syncResult.latestLedger}`
                  : ''}
              .
            </p>
            <p className="text-xs">{syncResult.retentionNotice}</p>
            {syncResult.gapDetected && (
              <p className="mt-1 text-xs font-semibold">
                Ledger retention gap detected (oldest available RPC ledger:{' '}
                {syncResult.oldestLedger}).
              </p>
            )}
          </div>
        )}

        <ErrorAlert error={error} onDismiss={() => setError(null)} />

        <Card>
          <form
            onSubmit={handleFilterSubmit}
            className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-5"
          >
            <div className="space-y-1">
              <label htmlFor="pmt-search">Search</label>
              <input
                id="pmt-search"
                type="search"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Mandate ID, G..., tx"
              />
            </div>

            <div className="space-y-1">
              <label htmlFor="pmt-status">Transaction state</label>
              <select
                id="pmt-status"
                value={statusFilter}
                onChange={(e) => setStatusFilter(e.target.value as TxState | '')}
              >
                <option value="">All states</option>
                <option value="verified_settlement">Verified Settlement</option>
                <option value="pending_confirmation">Pending Confirmation</option>
                <option value="submitted">Submitted</option>
                <option value="unknown">Unknown</option>
              </select>
            </div>

            <div className="space-y-1">
              <label htmlFor="pmt-from">From date</label>
              <input
                id="pmt-from"
                type="date"
                value={fromDate}
                onChange={(e) => setFromDate(e.target.value)}
              />
            </div>

            <div className="space-y-1">
              <label htmlFor="pmt-to">To date</label>
              <input
                id="pmt-to"
                type="date"
                value={toDate}
                onChange={(e) => setToDate(e.target.value)}
              />
            </div>

            <div className="flex items-end gap-2">
              <Button type="submit" className="outline-btn w-full">
                Apply Filters
              </Button>
            </div>
          </form>

          <div className="mt-4 grid grid-cols-1 gap-2 border-t border-line pt-4 sm:grid-cols-2 lg:grid-cols-4">
            {(Object.keys(TX_STATE_META) as TxState[]).map((key) => {
              const meta = TX_STATE_META[key];
              return (
                <div key={key} className="text-xs text-secondary">
                  <span
                    className={`mb-1 inline-flex rounded-full px-2 py-0.5 font-semibold ${meta.badgeClass}`}
                  >
                    {meta.label}
                  </span>
                  <p>{meta.description}</p>
                </div>
              );
            })}
          </div>
        </Card>

        {loading ? (
          <Card>
            <p className="muted">Loading payment history…</p>
          </Card>
        ) : payments.length === 0 ? (
          <Card>
            <div className="notice space-y-2">
              <p>No cached payments match your filters.</p>
              <Button className="outline-btn small" onClick={handleRefreshFromChain}>
                Refresh from Chain
              </Button>
            </div>
          </Card>
        ) : (
          <div className="ledger">
            {payments.map((payment) => {
              const meta = TX_STATE_META[payment.txState] ?? TX_STATE_META.unknown;
              const verifyPath = buildVerifyPath(payment);

              return (
                <Card key={payment.mandateIdHex}>
                  <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
                    <div className="space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span
                          className={`inline-flex items-center rounded-full px-2.5 py-0.5 text-xs font-semibold ${meta.badgeClass}`}
                        >
                          {meta.label}
                        </span>
                        <span className="font-mono text-xs text-secondary">
                          On-chain: {payment.onchainStatus}
                        </span>
                      </div>
                      <p className="font-mono text-xl font-bold">
                        {formatAtomicToDecimal(payment.amountAtomic, DEFAULT_ASSET_DECIMALS)} RSDEMO
                        (Demo Token — Not USDC)
                      </p>
                    </div>

                    <div className="actions">
                      <Button
                        className="outline-btn small"
                        onClick={() => void openReceipt(payment)}
                      >
                        Printable Receipt
                      </Button>
                      <Button className="brand small" onClick={() => onNavigate(verifyPath)}>
                        Verify Proof
                      </Button>
                    </div>
                  </div>

                  <details>
                    <summary className="text-sm">Accounts, ledger and transaction</summary>
                    <dl className="facts">
                      <Fact label="Mandate ID">
                        <AddressChip value={payment.mandateIdHex} compact label="mandate ID" />
                      </Fact>
                      <Fact label="Recipient">
                        <AddressChip value={payment.recipientAddress} compact label="recipient" />
                      </Fact>
                      <Fact label="Buyer">
                        <AddressChip value={payment.buyerAddress} compact label="buyer" />
                      </Fact>
                      <Fact label="Ledger / Verified At">
                        <span className="font-mono">
                          {payment.settledLedger !== null
                            ? `Settled ledger #${payment.settledLedger}`
                            : payment.createdLedger !== null
                              ? `Created ledger #${payment.createdLedger}`
                              : 'Ledger pending'}
                        </span>{' '}
                        · {new Date(payment.verifiedAt).toLocaleString()}
                      </Fact>
                      {payment.txHash && (
                        <Fact label="Transaction Hash">
                          <div className="flex flex-wrap items-center gap-2">
                            <AddressChip value={payment.txHash} compact label="transaction hash" />
                            <a
                              href={explorerTxUrl(payment.txHash, appConfig.explorerBaseUrl)}
                              target="_blank"
                              rel="noreferrer"
                              className="text-xs font-semibold underline"
                            >
                              Stellar Expert
                            </a>
                          </div>
                        </Fact>
                      )}
                    </dl>
                  </details>
                </Card>
              );
            })}
          </div>
        )}
      </div>

      {receiptTarget && (
        <Modal titleId="printable-receipt-title" close={() => setReceiptTarget(null)}>
          <Card className="print-receipt max-h-[90vh] w-full max-w-2xl overflow-y-auto print:max-h-none print:overflow-visible">
            <div className="flex flex-wrap items-start justify-between gap-3 border-b border-line pb-4">
              <div>
                <p className="eyebrow">
                  RouteSeal · Payment history{' '}
                  {apiClient.isLocalPreview && '· Local preview fixture'}
                </p>
                <h2 id="printable-receipt-title">Stellar Testnet Payment Receipt</h2>
                <p className="muted text-xs">
                  Demo issuer attested · No funds reserved / Zero Escrow ·{' '}
                  {appConfig.networkPassphrase}
                </p>
              </div>
              <div className="no-print flex flex-wrap gap-2">
                <Button className="brand small" onClick={() => window.print()}>
                  Print Receipt
                </Button>
                <Button className="outline-btn small" onClick={() => setReceiptTarget(null)}>
                  Close
                </Button>
              </div>
            </div>

            {loadingReceiptMeta && (
              <p className="no-print muted mt-3 text-xs">
                Loading on-chain route version & timestamp…
              </p>
            )}

            <dl className="facts mt-4">
              <Fact label="Status">
                {TX_STATE_META[receiptTarget.txState]?.label ?? receiptTarget.txState} (
                {receiptTarget.onchainStatus})
              </Fact>
              <Fact label="Amount">
                <span className="font-mono font-bold">
                  {formatAtomicToDecimal(receiptTarget.amountAtomic, DEFAULT_ASSET_DECIMALS)} RSDEMO
                  (Demo Token — Not USDC)
                </span>
              </Fact>
              <Fact label="Recipient">
                <code className="font-mono text-xs">{receiptTarget.recipientAddress}</code>
              </Fact>
              <Fact label="Buyer">
                <code className="font-mono text-xs">{receiptTarget.buyerAddress}</code>
              </Fact>
              <Fact label="Route Version">
                {receiptRouteVersion !== null ? `v${receiptRouteVersion}` : 'Check /verify link'}
              </Fact>
              <Fact label="Mandate ID">
                <code className="font-mono text-xs">{receiptTarget.mandateIdHex}</code>
              </Fact>
              <Fact label="Transaction Hash">
                <code className="font-mono text-xs">
                  {receiptTarget.txHash ?? 'Pending / not cached'}
                </code>
              </Fact>
              <Fact label="Settlement Ledger / Time">
                {receiptTarget.settledLedger !== null
                  ? `Ledger #${receiptTarget.settledLedger}`
                  : receiptTarget.createdLedger !== null
                    ? `Created ledger #${receiptTarget.createdLedger}`
                    : 'Ledger pending'}{' '}
                ·{' '}
                {receiptSettledAt
                  ? new Date(receiptSettledAt * 1000).toISOString()
                  : receiptTarget.verifiedAt}
              </Fact>
              <Fact label="Trustless Verify URL">
                <code className="font-mono text-xs">
                  {`${origin}${buildVerifyPath(receiptTarget)}`}
                </code>
              </Fact>
            </dl>
          </Card>
        </Modal>
      )}
    </div>
  );
}

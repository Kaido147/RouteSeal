import { useCallback, useEffect, useState } from 'react';
import { AddressChip } from '../components/AddressChip.tsx';
import { Button } from '../components/Button.tsx';
import { Card } from '../components/Card.tsx';
import { ErrorAlert } from '../components/ErrorAlert.tsx';
import { SectionHeader } from '../components/SectionHeader.tsx';
import { StatusBadge, type BadgeStatus } from '../components/StatusBadge.tsx';
import { DEFAULT_ASSET_DECIMALS, formatAtomicToDecimal } from '../lib/amount/index.ts';
import type {
  DashboardSummary,
  InvoiceRecord,
  InvoiceStatus,
  PaymentCacheRecord,
  TxState,
} from '../lib/api/types.ts';
import { mapRouteSealError } from '../lib/errors/index.ts';
import type { RouteSealUiError } from '../lib/types.ts';
import type { WorkspacePageProps } from './OnboardingSettingsPage.tsx';

export type { WorkspacePageProps };

function mapInvoiceStatusToBadge(status: InvoiceStatus): BadgeStatus {
  switch (status) {
    case 'settled':
      return 'Settled';
    case 'cancelled':
      return 'Cancelled';
    case 'expired':
      return 'Expired';
    default:
      return 'Active';
  }
}

function txStateLabel(txState: TxState): string {
  switch (txState) {
    case 'verified_settlement':
      return 'Verified Settlement';
    case 'pending_confirmation':
      return 'Pending Confirmation';
    case 'submitted':
      return 'Submitted';
    case 'unknown':
    default:
      return 'Unknown';
  }
}

function txStateClass(txState: TxState): string {
  switch (txState) {
    case 'verified_settlement':
      return 'bg-success-soft text-success';
    case 'pending_confirmation':
      return 'bg-warning-soft text-warning';
    case 'submitted':
      return 'bg-blue-50 text-blue-900';
    case 'unknown':
    default:
      return 'bg-unknown-soft text-unknown';
  }
}

export function DashboardPage({ apiClient, onNavigate }: WorkspacePageProps) {
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<RouteSealUiError | null>(null);
  const [summary, setSummary] = useState<DashboardSummary | null>(null);
  const [recentInvoices, setRecentInvoices] = useState<InvoiceRecord[]>([]);
  const [contactsCount, setContactsCount] = useState<number>(0);

  const loadDashboard = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [dash, invoices, contacts] = await Promise.all([
        apiClient.getDashboard(),
        apiClient.listInvoices(),
        apiClient.listContacts(),
      ]);
      setSummary(dash);
      setRecentInvoices(invoices.slice(0, 5));
      setContactsCount(contacts.length);
    } catch (err) {
      setError(mapRouteSealError(err));
    } finally {
      setLoading(false);
    }
  }, [apiClient]);

  useEffect(() => {
    void loadDashboard();
  }, [loadDashboard]);

  const actionQueue: Array<{ title: string; detail: string; cta: string; path: string }> = [];
  if (summary) {
    if (!summary.profile) {
      actionQueue.push({
        title: 'Complete your business profile',
        detail: 'Add your business name and optional Testnet wallet defaults.',
        cta: 'Complete Onboarding',
        path: '/app/onboarding',
      });
    }
    if (contactsCount === 0) {
      actionQueue.push({
        title: 'Add your first contact',
        detail: 'Save buyer or supplier addresses for one-click invoice creation.',
        cta: 'Add Contact',
        path: '/app/contacts',
      });
    }
    if (summary.totalInvoices === 0) {
      actionQueue.push({
        title: 'Create your first payment request',
        detail: 'Generate a shareable read-only /pay/:requestId link for a Testnet buyer.',
        cta: 'New Invoice',
        path: '/app/invoices/new',
      });
    }
    if (summary.openInvoices > 0) {
      actionQueue.push({
        title: `${summary.openInvoices} invoice${summary.openInvoices === 1 ? '' : 's'} awaiting payment`,
        detail: 'Share payment links or review open buyer approvals.',
        cta: 'Review Invoices',
        path: '/app/invoices',
      });
    }
    if (summary.pendingConfirmations > 0) {
      actionQueue.push({
        title: `${summary.pendingConfirmations} pending confirmation${summary.pendingConfirmations === 1 ? '' : 's'}`,
        detail: 'Refresh Testnet RPC status in Payment History.',
        cta: 'View Payments',
        path: '/app/payments',
      });
    }
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <SectionHeader
          kicker="Business Workspace"
          title={summary?.profile?.businessName || 'RouteSeal Workspace'}
          description="Your invoices and latest Testnet activity."
        />
        <div className="actions">
          <Button className="brand" onClick={() => onNavigate('/app/invoices/new')}>
            New Invoice
          </Button>
          <Button className="outline-btn" onClick={() => onNavigate('/app/contacts')}>
            Contacts
          </Button>
          <Button className="outline-btn" onClick={() => onNavigate('/app/payments')}>
            Payment History
          </Button>
        </div>
      </div>

      {apiClient.isLocalPreview && (
        <div className="warning" role="status">
          Local Dev Preview Mode — No Cloud Credentials Connected
        </div>
      )}

      <ErrorAlert error={error} onDismiss={() => setError(null)} />

      {loading ? (
        <Card>
          <p className="muted">Loading workspace summary…</p>
        </Card>
      ) : !summary ? (
        <Card>
          <p className="muted">No dashboard data available yet.</p>
          <Button className="outline-btn small mt-3" onClick={loadDashboard}>
            Retry
          </Button>
        </Card>
      ) : (
        <>
          <div className="metrics">
            <Card>
              <p className="eyebrow">Awaiting Payment</p>
              <p className="amount mt-2">{summary.openInvoices}</p>
              <p className="muted mt-1">Open or approved requests</p>
            </Card>
            <Card>
              <p className="eyebrow">Verified Settlements</p>
              <p className="amount mt-2 text-success">{summary.verifiedSettlements}</p>
              <p className="muted mt-1">Confirmed on Testnet</p>
            </Card>
            <Card>
              <p className="eyebrow">Total Invoices</p>
              <p className="amount mt-2">{summary.totalInvoices}</p>
              <p className="muted mt-1">Drafts, sent & settled</p>
            </Card>
            <Card>
              <p className="eyebrow">Saved Contacts</p>
              <p className="amount mt-2">{contactsCount}</p>
              <p className="muted mt-1">Suppliers & buyers</p>
            </Card>
          </div>

          {actionQueue.length > 0 && (
            <Card className="queue">
              <h2 className="mb-3">Action Queue</h2>
              <div className="divide-y divide-line">
                {actionQueue.map((item) => (
                  <div
                    key={item.title}
                    className="flex flex-col gap-3 py-3 first:pt-0 last:pb-0 sm:flex-row sm:items-center sm:justify-between"
                  >
                    <div>
                      <p className="font-semibold">{item.title}</p>
                      <p className="muted">{item.detail}</p>
                    </div>
                    <Button
                      className="outline-btn small shrink-0"
                      onClick={() => onNavigate(item.path)}
                    >
                      {item.cta}
                    </Button>
                  </div>
                ))}
              </div>
            </Card>
          )}

          <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
            <Card>
              <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                <h2>Recent Invoices</h2>
                <Button className="quiet small" onClick={() => onNavigate('/app/invoices')}>
                  View all
                </Button>
              </div>
              {recentInvoices.length === 0 ? (
                <div className="notice space-y-2">
                  <p>No invoices created yet.</p>
                  <Button className="brand small" onClick={() => onNavigate('/app/invoices/new')}>
                    Create First Invoice
                  </Button>
                </div>
              ) : (
                <div className="divide-y divide-line">
                  {recentInvoices.map((inv) => (
                    <div key={inv.id} className="flex flex-col gap-2 py-3 first:pt-0 last:pb-0">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="font-mono font-semibold">{inv.supplierInvoiceId}</span>
                        <StatusBadge
                          status={mapInvoiceStatusToBadge(inv.status)}
                          label={inv.status}
                        />
                      </div>
                      <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
                        <span className="font-mono font-semibold">
                          {formatAtomicToDecimal(inv.amountAtomic, DEFAULT_ASSET_DECIMALS, {
                            trimTrailingZeros: true,
                            minFractionDigits: 2,
                          })}{' '}
                          RSDEMO
                        </span>
                        <div className="flex flex-wrap gap-2">
                          {inv.status !== 'draft' && (
                            <Button
                              className="quiet small"
                              onClick={() =>
                                onNavigate(`/pay/${encodeURIComponent(inv.requestId)}`)
                              }
                            >
                              Pay Link
                            </Button>
                          )}
                          {inv.mandateIdHex && (
                            <Button
                              className="outline-btn small"
                              onClick={() =>
                                onNavigate(`/verify/${encodeURIComponent(inv.mandateIdHex!)}`)
                              }
                            >
                              Verify
                            </Button>
                          )}
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </Card>

            <Card>
              <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                <h2>Recent Payments</h2>
                <Button className="quiet small" onClick={() => onNavigate('/app/payments')}>
                  View all
                </Button>
              </div>
              {summary.recentPayments.length === 0 ? (
                <div className="notice space-y-2">
                  <p>No cached Testnet payments yet.</p>
                  <Button className="outline-btn small" onClick={() => onNavigate('/app/payments')}>
                    Open Payment History
                  </Button>
                </div>
              ) : (
                <div className="divide-y divide-line">
                  {summary.recentPayments.slice(0, 5).map((pmt: PaymentCacheRecord) => (
                    <div
                      key={pmt.mandateIdHex}
                      className="flex flex-col gap-2 py-3 first:pt-0 last:pb-0"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span
                          className={`inline-flex items-center rounded-full px-2.5 py-0.5 text-xs font-semibold ${txStateClass(pmt.txState)}`}
                        >
                          {txStateLabel(pmt.txState)}
                        </span>
                        <span className="font-mono text-sm font-semibold">
                          {formatAtomicToDecimal(pmt.amountAtomic, DEFAULT_ASSET_DECIMALS, {
                            trimTrailingZeros: true,
                            minFractionDigits: 2,
                          })}{' '}
                          RSDEMO
                        </span>
                      </div>
                      <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-secondary">
                        <AddressChip value={pmt.mandateIdHex} compact label="mandate ID" />
                        <Button
                          className="outline-btn small"
                          onClick={() =>
                            onNavigate(
                              `/verify/${encodeURIComponent(pmt.mandateIdHex)}${
                                pmt.txHash ? `?tx=${encodeURIComponent(pmt.txHash)}` : ''
                              }`,
                            )
                          }
                        >
                          Verify Proof
                        </Button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </Card>
          </div>
        </>
      )}
    </div>
  );
}

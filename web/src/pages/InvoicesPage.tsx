import { StrKey } from '@stellar/stellar-sdk';
import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { AddressChip, CopyButton } from '../components/AddressChip.tsx';
import { Button } from '../components/Button.tsx';
import { Card, Fact } from '../components/Card.tsx';
import { ErrorAlert } from '../components/ErrorAlert.tsx';
import { Field, account, hex } from '../components/Field.tsx';
import { SectionHeader } from '../components/SectionHeader.tsx';
import { StatusBadge, type BadgeStatus } from '../components/StatusBadge.tsx';
import {
  DEFAULT_ASSET_DECIMALS,
  formatAtomicToDecimal,
  parseDecimalToAtomic,
} from '../lib/amount/index.ts';
import type { BusinessProfile, Contact, InvoiceRecord, InvoiceStatus } from '../lib/api/types.ts';
import { getAppConfig } from '../lib/config.ts';
import { mapRouteSealError } from '../lib/errors/index.ts';
import type { Merchant, RouteSealUiError } from '../lib/types.ts';
import type { WorkspacePageProps } from './OnboardingSettingsPage.tsx';

export type { WorkspacePageProps };

export interface InvoicesPageProps extends WorkspacePageProps {
  initialMode?: 'list' | 'create';
}

type InvoiceFilterStatus = 'all' | InvoiceStatus | 'outdated_route';

const HEX_64_RE = /^[0-9a-fA-F]{64}$/;

function mapInvoiceBadge(status: InvoiceStatus, isOutdatedRoute: boolean): BadgeStatus {
  if (isOutdatedRoute && (status === 'sent' || status === 'approved')) {
    return 'Stale';
  }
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

function buildPublicPayUrl(requestId: string): string {
  const origin = typeof window !== 'undefined' ? window.location.origin : '';
  return `${origin}/pay/${encodeURIComponent(requestId)}`;
}

export function InvoicesPage({
  apiClient,
  contractClient,
  onNavigate,
  initialMode = 'list',
}: InvoicesPageProps) {
  const appConfig = getAppConfig();

  const [mode, setMode] = useState<'list' | 'create'>(initialMode);
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [actionBusyId, setActionBusyId] = useState<string | null>(null);
  const [error, setError] = useState<RouteSealUiError | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const [invoices, setInvoices] = useState<InvoiceRecord[]>([]);
  const [contacts, setContacts] = useState<Contact[]>([]);
  const [profile, setProfile] = useState<BusinessProfile | null>(null);
  const [merchantCache, setMerchantCache] = useState<Record<string, Merchant | null>>({});

  const [selectedInvoiceId, setSelectedInvoiceId] = useState<string | null>(null);
  const [statusFilter, setStatusFilter] = useState<InvoiceFilterStatus>('all');
  const [searchQuery, setSearchQuery] = useState('');

  // Create form state
  const [selectedContactId, setSelectedContactId] = useState('');
  const [supplierInvoiceId, setSupplierInvoiceId] = useState('');
  const [merchantIdHex, setMerchantIdHex] = useState('');
  const [expectedRecipient, setExpectedRecipient] = useState('');
  const [buyerAddress, setBuyerAddress] = useState('');
  const [amountDisplay, setAmountDisplay] = useState('25.00');
  const [expiryHours, setExpiryHours] = useState('24');
  const [memo, setMemo] = useState('');
  const [lookingUpMerchant, setLookingUpMerchant] = useState(false);

  useEffect(() => {
    setMode(initialMode);
  }, [initialMode]);

  const checkMerchantsForInvoices = useCallback(
    async (list: InvoiceRecord[]) => {
      const uniqueIds = Array.from(
        new Set(
          list.map((inv) => inv.merchantIdHex.toLowerCase()).filter((id) => HEX_64_RE.test(id)),
        ),
      );
      if (uniqueIds.length === 0) return;

      const entries = await Promise.all(
        uniqueIds.map(async (id) => {
          try {
            const m = await contractClient.getMerchant(id);
            return [id, m] as const;
          } catch {
            return [id, null] as const;
          }
        }),
      );
      setMerchantCache((prev) => ({ ...prev, ...Object.fromEntries(entries) }));
    },
    [contractClient],
  );

  const loadData = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [invList, contactList, prof] = await Promise.all([
        apiClient.listInvoices(),
        apiClient.listContacts(),
        apiClient.getProfile(),
      ]);
      setInvoices(invList);
      setContacts(contactList);
      setProfile(prof);
      if (prof?.merchantIdHex && !merchantIdHex) {
        setMerchantIdHex(prof.merchantIdHex);
      }
      if (prof?.linkedWalletAddress && !expectedRecipient) {
        setExpectedRecipient(prof.linkedWalletAddress);
      }
      if (invList.length > 0 && !selectedInvoiceId) {
        setSelectedInvoiceId(invList[0].id);
      }
      void checkMerchantsForInvoices(invList);
    } catch (err) {
      setError(mapRouteSealError(err));
    } finally {
      setLoading(false);
    }
  }, [apiClient, checkMerchantsForInvoices, expectedRecipient, merchantIdHex, selectedInvoiceId]);

  useEffect(() => {
    void loadData();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [apiClient]);

  function handleSelectContact(contactId: string) {
    setSelectedContactId(contactId);
    const contact = contacts.find((c) => c.id === contactId);
    if (!contact) return;
    if (contact.kind === 'buyer' && contact.walletAddress) {
      setBuyerAddress(contact.walletAddress);
    } else if (contact.kind === 'supplier') {
      if (contact.merchantIdHex) setMerchantIdHex(contact.merchantIdHex);
      if (contact.walletAddress) setExpectedRecipient(contact.walletAddress);
    }
  }

  async function handleLookupMerchantRecipient() {
    const id = merchantIdHex.trim().toLowerCase();
    if (!HEX_64_RE.test(id)) return;
    setLookingUpMerchant(true);
    setError(null);
    try {
      const m = await contractClient.getMerchant(id);
      setMerchantCache((prev) => ({ ...prev, [id]: m }));
      if (m?.activeRecipient) {
        setExpectedRecipient(m.activeRecipient);
        setNotice(`Loaded active recipient from on-chain Merchant v${m.routeVersion}.`);
      } else {
        setNotice('No active on-chain merchant found for that Merchant ID.');
      }
    } catch (err) {
      setError(mapRouteSealError(err));
    } finally {
      setLookingUpMerchant(false);
    }
  }

  async function submitCreateInvoice(targetStatus: 'draft' | 'sent') {
    setError(null);
    setNotice(null);

    const trimmedInvoiceId = supplierInvoiceId.trim();
    const trimmedMerchantId = merchantIdHex.trim().toLowerCase();
    const trimmedRecipient = expectedRecipient.trim();
    const trimmedBuyer = buyerAddress.trim();
    const hoursNum = Number.parseInt(expiryHours.trim(), 10);

    if (!trimmedInvoiceId) {
      setError(mapRouteSealError(new Error('Supplier invoice ID is required.')));
      return;
    }
    if (!HEX_64_RE.test(trimmedMerchantId)) {
      setError(mapRouteSealError(new Error('Merchant ID must be 64 hexadecimal characters.')));
      return;
    }
    if (!StrKey.isValidEd25519PublicKey(trimmedRecipient)) {
      setError(mapRouteSealError(new Error('Expected recipient must be a valid G-address.')));
      return;
    }
    if (!StrKey.isValidEd25519PublicKey(trimmedBuyer)) {
      setError(mapRouteSealError(new Error('Buyer address must be a valid G-address.')));
      return;
    }
    if (!Number.isFinite(hoursNum) || hoursNum <= 0) {
      setError(mapRouteSealError(new Error('Expiry hours must be a positive whole number.')));
      return;
    }

    let amountAtomic: string;
    try {
      amountAtomic = parseDecimalToAtomic(amountDisplay, DEFAULT_ASSET_DECIMALS);
    } catch (err) {
      setError(mapRouteSealError(err));
      return;
    }

    const expiresAt = Math.floor(Date.now() / 1000) + hoursNum * 3600;

    setSubmitting(true);
    try {
      const created = await apiClient.createInvoice({
        contactId: selectedContactId || null,
        merchantIdHex: trimmedMerchantId,
        supplierInvoiceId: trimmedInvoiceId,
        buyerAddress: trimmedBuyer,
        expectedRecipient: trimmedRecipient,
        assetContract: appConfig.allowedAssetContractId,
        amountAtomic,
        memo: memo.trim() || null,
        expiresAt,
        status: targetStatus,
      });

      setInvoices((prev) => [created, ...prev]);
      setSelectedInvoiceId(created.id);
      onNavigate('/app/invoices');
      setSupplierInvoiceId('');
      setMemo('');
      setNotice(
        targetStatus === 'sent'
          ? `Payment request "${created.supplierInvoiceId}" created and ready to share.`
          : `Draft invoice "${created.supplierInvoiceId}" saved.`,
      );
      void checkMerchantsForInvoices([created]);
    } catch (err) {
      setError(mapRouteSealError(err));
    } finally {
      setSubmitting(false);
    }
  }

  function handleFormSubmit(e: FormEvent) {
    e.preventDefault();
    void submitCreateInvoice('sent');
  }

  async function handleStatusAction(invoice: InvoiceRecord, nextStatus: 'sent' | 'cancelled') {
    setError(null);
    setNotice(null);
    setActionBusyId(invoice.id);
    try {
      const updated = await apiClient.updateInvoice(invoice.id, { status: nextStatus });
      setInvoices((prev) => prev.map((inv) => (inv.id === invoice.id ? updated : inv)));
      setNotice(
        nextStatus === 'sent'
          ? `Invoice "${updated.supplierInvoiceId}" marked as Sent.`
          : `Invoice "${updated.supplierInvoiceId}" cancelled.`,
      );
    } catch (err) {
      setError(mapRouteSealError(err));
    } finally {
      setActionBusyId(null);
    }
  }

  async function handleDeleteDraft(invoice: InvoiceRecord) {
    setError(null);
    setNotice(null);
    setActionBusyId(invoice.id);
    try {
      await apiClient.deleteInvoice(invoice.id);
      const remaining = invoices.filter((inv) => inv.id !== invoice.id);
      setInvoices(remaining);
      if (selectedInvoiceId === invoice.id) {
        setSelectedInvoiceId(remaining[0]?.id ?? null);
      }
      setNotice(`Draft "${invoice.supplierInvoiceId}" deleted.`);
    } catch (err) {
      setError(mapRouteSealError(err));
    } finally {
      setActionBusyId(null);
    }
  }

  function isInvoiceOutdatedRoute(inv: InvoiceRecord): boolean {
    if (inv.status !== 'sent' && inv.status !== 'approved') return false;
    const merchant = merchantCache[inv.merchantIdHex.toLowerCase()];
    if (!merchant) return false;
    return merchant.status !== 'Active' || merchant.activeRecipient !== inv.expectedRecipient;
  }

  const normalizedQuery = searchQuery.trim().toLowerCase();
  const filteredInvoices = invoices.filter((inv) => {
    const outdated = isInvoiceOutdatedRoute(inv);
    if (statusFilter === 'outdated_route') {
      if (!outdated) return false;
    } else if (statusFilter !== 'all' && inv.status !== statusFilter) {
      return false;
    }

    if (!normalizedQuery) return true;
    return (
      inv.supplierInvoiceId.toLowerCase().includes(normalizedQuery) ||
      (inv.memo ?? '').toLowerCase().includes(normalizedQuery) ||
      inv.buyerAddress.toLowerCase().includes(normalizedQuery) ||
      inv.requestId.toLowerCase().includes(normalizedQuery)
    );
  });

  const selectedInvoice =
    filteredInvoices.find((inv) => inv.id === selectedInvoiceId) ?? filteredInvoices[0] ?? null;
  const selectedOutdated = selectedInvoice ? isInvoiceOutdatedRoute(selectedInvoice) : false;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <SectionHeader
          kicker="Invoices & Payment Requests"
          title={mode === 'create' ? 'Create Payment Request' : 'Invoices'}
          description="Draft a request or send a read-only payment link. Only sent requests can be shared."
        />
        <div className="actions">
          {mode === 'create' ? (
            <Button className="outline-btn" onClick={() => onNavigate('/app/invoices')}>
              Back to Invoices
            </Button>
          ) : (
            <Button className="brand" onClick={() => onNavigate('/app/invoices/new')}>
              New Invoice
            </Button>
          )}
        </div>
      </div>

      {apiClient.isLocalPreview && (
        <div className="warning" role="status">
          Local Dev Preview Mode — No Cloud Credentials Connected
        </div>
      )}

      <ErrorAlert error={error} onDismiss={() => setError(null)} />
      {notice && (
        <div className="success" role="status">
          {notice}
        </div>
      )}

      {mode === 'create' ? (
        <div className="builder">
          <Card>
            <h2 className="mb-1">Invoice details</h2>
            <p className="muted mb-4">
              Amounts are converted to exact atomic units with zero floating-point math. Asset:{' '}
              <span className="font-semibold">RSDEMO (Demo Token — Not USDC)</span>.
            </p>

            <form onSubmit={handleFormSubmit} className="space-y-4">
              {contacts.length > 0 && (
                <div className="space-y-1.5">
                  <label htmlFor="invoice-contact-picker">
                    Prefill from saved contact (optional)
                  </label>
                  <select
                    id="invoice-contact-picker"
                    value={selectedContactId}
                    onChange={(e) => handleSelectContact(e.target.value)}
                  >
                    <option value="">Enter counterparty manually</option>
                    {contacts.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.displayName} ({c.kind})
                      </option>
                    ))}
                  </select>
                </div>
              )}

              <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
                <Field
                  label="Supplier invoice ID"
                  value={supplierInvoiceId}
                  change={setSupplierInvoiceId}
                  placeholder="INV-2026-042"
                />
                <Field
                  label="Amount (RSDEMO)"
                  value={amountDisplay}
                  change={setAmountDisplay}
                  placeholder="25.00"
                  hint="Up to 7 decimal places."
                />
              </div>

              <div className="space-y-2">
                <Field
                  label="Merchant ID (64-hex)"
                  value={merchantIdHex}
                  change={setMerchantIdHex}
                  pattern={hex}
                  placeholder="64 hexadecimal characters"
                />
                <div className="flex flex-wrap gap-2">
                  {profile?.merchantIdHex && profile.merchantIdHex !== merchantIdHex && (
                    <Button
                      className="outline-btn small"
                      onClick={() => setMerchantIdHex(profile.merchantIdHex!)}
                    >
                      Use Profile Merchant ID
                    </Button>
                  )}
                  {HEX_64_RE.test(merchantIdHex.trim()) && (
                    <Button
                      className="outline-btn small"
                      busy={lookingUpMerchant}
                      onClick={handleLookupMerchantRecipient}
                    >
                      {lookingUpMerchant ? 'Looking up…' : 'Load On-Chain Active Recipient'}
                    </Button>
                  )}
                </div>
              </div>

              <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
                <Field
                  label="Expected recipient"
                  value={expectedRecipient}
                  change={setExpectedRecipient}
                  pattern={account}
                  placeholder="G..."
                />
                <Field
                  label="Buyer address"
                  value={buyerAddress}
                  change={setBuyerAddress}
                  pattern={account}
                  placeholder="G..."
                />
              </div>

              <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
                <Field
                  label="Expires in (hours)"
                  type="number"
                  min={1}
                  step={1}
                  value={expiryHours}
                  change={setExpiryHours}
                />
                <Field
                  label="Memo"
                  value={memo}
                  change={setMemo}
                  required={false}
                  placeholder="Freight batch #42"
                />
              </div>

              <div className="actions pt-2">
                <Button type="submit" className="brand" busy={submitting}>
                  {submitting ? 'Creating…' : 'Send Payment Request'}
                </Button>
                <Button
                  className="outline-btn"
                  busy={submitting}
                  onClick={() => void submitCreateInvoice('draft')}
                >
                  Save as Draft
                </Button>
                <Button className="quiet" onClick={() => onNavigate('/app/invoices')}>
                  Cancel
                </Button>
              </div>
            </form>
          </Card>
          <aside className="card draft-preview">
            <p className="eyebrow">Buyer preview · Draft</p>
            <h2 className="mt-5">{profile?.businessName || 'Your business'}</h2>
            <p className="muted">{supplierInvoiceId || 'Invoice reference'}</p>
            <p className="mt-6 text-3xl font-bold tracking-tight">{amountDisplay || '—'} RSDEMO</p>
            <dl className="facts my-4">
              <Fact label="Buyer">{buyerAddress || 'Enter buyer address'}</Fact>
              <Fact label="Requested payout">{expectedRecipient || 'Enter receiving account'}</Fact>
              <Fact label="Merchant ID">{merchantIdHex || 'Enter merchant ID'}</Fact>
              <Fact label="Expires in">{expiryHours || '—'} hours</Fact>
              {memo && <Fact label="Public memo">{memo}</Fact>}
            </dl>
            <p className="notice">
              Anyone with the sent link can read these details. The buyer checks the live route
              before approval.
            </p>
          </aside>
        </div>
      ) : (
        <div className="space-y-4">
          <Card>
            <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
              <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
                <select
                  aria-label="Filter invoices by status"
                  value={statusFilter}
                  onChange={(e) => setStatusFilter(e.target.value as InvoiceFilterStatus)}
                  className="sm:w-48"
                >
                  <option value="all">All statuses</option>
                  <option value="draft">Draft</option>
                  <option value="sent">Sent</option>
                  <option value="approved">Approved</option>
                  <option value="settled">Settled</option>
                  <option value="outdated_route">Outdated Route</option>
                  <option value="expired">Expired</option>
                  <option value="cancelled">Cancelled</option>
                </select>
                <input
                  type="search"
                  aria-label="Search invoices"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Search invoice # or memo"
                  className="sm:w-64"
                />
              </div>
              <p className="muted text-xs">
                Showing {filteredInvoices.length} of {invoices.length} invoices
              </p>
            </div>
          </Card>

          {loading ? (
            <Card>
              <p className="muted">Loading invoices…</p>
            </Card>
          ) : filteredInvoices.length === 0 ? (
            <Card>
              <div className="notice space-y-2">
                <p>
                  {invoices.length === 0
                    ? 'No invoices created yet.'
                    : 'No invoices match the current filter.'}
                </p>
                {invoices.length === 0 && (
                  <Button className="brand small" onClick={() => onNavigate('/app/invoices/new')}>
                    Create First Invoice
                  </Button>
                )}
              </div>
            </Card>
          ) : (
            <div className="grid grid-cols-1 gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.15fr)]">
              <Card>
                <h2 className="mb-3">Invoice List</h2>
                <div className="divide-y divide-line">
                  {filteredInvoices.map((inv) => {
                    const outdated = isInvoiceOutdatedRoute(inv);
                    const isSelected = selectedInvoice?.id === inv.id;
                    return (
                      <button
                        key={inv.id}
                        type="button"
                        aria-pressed={isSelected}
                        onClick={() => setSelectedInvoiceId(inv.id)}
                        className={`flex w-full cursor-pointer flex-col gap-2 rounded-xl px-3 py-3 text-left transition-colors ${
                          isSelected ? 'bg-peach/60' : 'hover:bg-slate-50'
                        }`}
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <span className="font-mono font-semibold text-ink">
                            {inv.supplierInvoiceId}
                          </span>
                          <StatusBadge
                            label={outdated ? 'Outdated route' : inv.status}
                            status={mapInvoiceBadge(inv.status, outdated)}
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
                        </div>
                        {inv.memo && <p className="muted truncate text-xs">{inv.memo}</p>}
                      </button>
                    );
                  })}
                </div>
              </Card>

              {selectedInvoice && (
                <Card>
                  <div className="mb-4 flex flex-wrap items-start justify-between gap-2">
                    <div>
                      <p className="eyebrow">Invoice Detail</p>
                      <h2 className="font-mono">{selectedInvoice.supplierInvoiceId}</h2>
                    </div>
                    <StatusBadge
                      label={selectedOutdated ? 'Outdated route' : selectedInvoice.status}
                      status={mapInvoiceBadge(selectedInvoice.status, selectedOutdated)}
                    />
                  </div>

                  {selectedOutdated && (
                    <div className="warning mb-4" role="alert">
                      Supplier on-chain active recipient changed or was revoked since this invoice
                      was created. Do not settle against an outdated route.
                    </div>
                  )}

                  <dl className="facts">
                    <Fact label="Amount">
                      <span className="font-mono font-semibold">
                        {formatAtomicToDecimal(
                          selectedInvoice.amountAtomic,
                          DEFAULT_ASSET_DECIMALS,
                        )}{' '}
                        RSDEMO (Demo Token — Not USDC)
                      </span>
                    </Fact>
                    <Fact label="Status">
                      <span className="capitalize">{selectedInvoice.status}</span>
                    </Fact>
                    <Fact label="Buyer">
                      <AddressChip
                        value={selectedInvoice.buyerAddress}
                        compact
                        label="buyer address"
                      />
                    </Fact>
                    <Fact label="Expected Recipient">
                      <AddressChip
                        value={selectedInvoice.expectedRecipient}
                        compact
                        label="expected recipient"
                      />
                    </Fact>
                    <Fact label="Merchant ID">
                      <AddressChip
                        value={selectedInvoice.merchantIdHex}
                        compact
                        label="merchant ID"
                      />
                    </Fact>
                    <Fact label="Expires At">
                      {new Date(selectedInvoice.expiresAt * 1000).toLocaleString()}
                    </Fact>
                    {selectedInvoice.memo && <Fact label="Memo">{selectedInvoice.memo}</Fact>}
                    {selectedInvoice.mandateIdHex && (
                      <Fact label="Mandate ID">
                        <AddressChip
                          value={selectedInvoice.mandateIdHex}
                          compact
                          label="mandate ID"
                        />
                      </Fact>
                    )}
                  </dl>

                  {selectedInvoice.status !== 'draft' ? (
                    <div className="notice mt-4 space-y-2">
                      <p className="font-semibold text-ink">Shareable Payment Request Link</p>
                      <p className="text-xs">
                        Public link is read-only for non-draft invoices and never grants edit
                        access.
                      </p>
                      <div className="flex flex-wrap items-center gap-2">
                        <code className="text-xs">
                          {buildPublicPayUrl(selectedInvoice.requestId)}
                        </code>
                        <CopyButton
                          value={buildPublicPayUrl(selectedInvoice.requestId)}
                          label="payment link"
                        />
                      </div>
                    </div>
                  ) : (
                    <p className="notice mt-4 text-xs">
                      Draft invoices are private to your workspace. Mark as Sent to enable the
                      public <code className="font-mono">/pay/{selectedInvoice.requestId}</code>{' '}
                      link.
                    </p>
                  )}

                  <div className="actions mt-4">
                    {selectedInvoice.status !== 'draft' && (
                      <Button
                        className="outline-btn small"
                        onClick={() =>
                          onNavigate(`/pay/${encodeURIComponent(selectedInvoice.requestId)}`)
                        }
                      >
                        Open /pay Link
                      </Button>
                    )}
                    {selectedInvoice.status === 'draft' && (
                      <>
                        <Button
                          className="brand small"
                          busy={actionBusyId === selectedInvoice.id}
                          onClick={() => void handleStatusAction(selectedInvoice, 'sent')}
                        >
                          Mark as Sent
                        </Button>
                        <Button
                          className="danger small"
                          busy={actionBusyId === selectedInvoice.id}
                          onClick={() => void handleDeleteDraft(selectedInvoice)}
                        >
                          Delete Draft
                        </Button>
                      </>
                    )}
                    {(selectedInvoice.status === 'sent' ||
                      selectedInvoice.status === 'approved') && (
                      <Button
                        className="outline-btn small"
                        busy={actionBusyId === selectedInvoice.id}
                        onClick={() => void handleStatusAction(selectedInvoice, 'cancelled')}
                      >
                        Cancel Invoice
                      </Button>
                    )}
                    {selectedInvoice.mandateIdHex && (
                      <Button
                        className="brand small"
                        onClick={() =>
                          onNavigate(`/verify/${encodeURIComponent(selectedInvoice.mandateIdHex!)}`)
                        }
                      >
                        Verify Settlement Proof
                      </Button>
                    )}
                  </div>
                </Card>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
}

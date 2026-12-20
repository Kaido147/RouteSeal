import { StrKey } from '@stellar/stellar-sdk';
import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { AddressChip } from '../components/AddressChip.tsx';
import { Button } from '../components/Button.tsx';
import { Card } from '../components/Card.tsx';
import { ErrorAlert } from '../components/ErrorAlert.tsx';
import { Field, account, hex } from '../components/Field.tsx';
import { SectionHeader } from '../components/SectionHeader.tsx';
import { StatusBadge } from '../components/StatusBadge.tsx';
import type { Contact, ContactKind } from '../lib/api/types.ts';
import { mapRouteSealError } from '../lib/errors/index.ts';
import type { Merchant, RouteSealUiError } from '../lib/types.ts';
import type { WorkspacePageProps } from './OnboardingSettingsPage.tsx';

export type { WorkspacePageProps };

const HEX_64_RE = /^[0-9a-fA-F]{64}$/;

export function ContactsPage({ apiClient, contractClient, onNavigate }: WorkspacePageProps) {
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [error, setError] = useState<RouteSealUiError | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const [contacts, setContacts] = useState<Contact[]>([]);
  const [merchantMap, setMerchantMap] = useState<Record<string, Merchant | null>>({});
  const [checkingMerchants, setCheckingMerchants] = useState(false);

  const [filterKind, setFilterKind] = useState<'all' | ContactKind>('all');
  const [searchQuery, setSearchQuery] = useState('');

  const [editorOpen, setEditorOpen] = useState(false);
  // Create / Edit form state
  const [editingId, setEditingId] = useState<string | null>(null);
  const [kind, setKind] = useState<ContactKind>('supplier');
  const [displayName, setDisplayName] = useState('');
  const [email, setEmail] = useState('');
  const [walletAddress, setWalletAddress] = useState('');
  const [merchantIdHex, setMerchantIdHex] = useState('');
  const [notes, setNotes] = useState('');

  const verifySupplierMerchants = useCallback(
    async (list: Contact[]) => {
      const uniqueIds = Array.from(
        new Set(
          list
            .filter(
              (c) => c.kind === 'supplier' && c.merchantIdHex && HEX_64_RE.test(c.merchantIdHex),
            )
            .map((c) => c.merchantIdHex!.toLowerCase()),
        ),
      );
      if (uniqueIds.length === 0) {
        setMerchantMap({});
        return;
      }
      setCheckingMerchants(true);
      try {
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
        setMerchantMap(Object.fromEntries(entries));
      } finally {
        setCheckingMerchants(false);
      }
    },
    [contractClient],
  );

  const loadContacts = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const list = await apiClient.listContacts();
      setContacts(list);
      void verifySupplierMerchants(list);
    } catch (err) {
      setError(mapRouteSealError(err));
    } finally {
      setLoading(false);
    }
  }, [apiClient, verifySupplierMerchants]);

  useEffect(() => {
    void loadContacts();
  }, [loadContacts]);

  function resetForm() {
    setEditorOpen(false);
    setEditingId(null);
    setKind('supplier');
    setDisplayName('');
    setEmail('');
    setWalletAddress('');
    setMerchantIdHex('');
    setNotes('');
  }

  function startEdit(contact: Contact) {
    setEditorOpen(true);
    requestAnimationFrame(() => document.getElementById('contact-editor')?.focus());
    setEditingId(contact.id);
    setKind(contact.kind);
    setDisplayName(contact.displayName);
    setEmail(contact.email ?? '');
    setWalletAddress(contact.walletAddress ?? '');
    setMerchantIdHex(contact.merchantIdHex ?? '');
    setNotes(contact.notes ?? '');
    setNotice(null);
    setError(null);
  }

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setNotice(null);

    const trimmedName = displayName.trim();
    const trimmedWallet = walletAddress.trim();
    const trimmedMerchant = merchantIdHex.trim().toLowerCase();

    if (!trimmedName) {
      setError(mapRouteSealError(new Error('Display name is required.')));
      return;
    }
    if (trimmedWallet && !StrKey.isValidEd25519PublicKey(trimmedWallet)) {
      setError(mapRouteSealError(new Error('Wallet address must be a valid Stellar G-address.')));
      return;
    }
    if (trimmedMerchant && !HEX_64_RE.test(trimmedMerchant)) {
      setError(mapRouteSealError(new Error('Merchant ID must be 64 hexadecimal characters.')));
      return;
    }

    setSaving(true);
    try {
      if (editingId) {
        const updated = await apiClient.updateContact(editingId, {
          kind,
          displayName: trimmedName,
          email: email.trim() || null,
          walletAddress: trimmedWallet || null,
          merchantIdHex: trimmedMerchant || null,
          notes: notes.trim() || null,
        });
        const next = contacts.map((c) => (c.id === editingId ? updated : c));
        setContacts(next);
        setNotice(`Updated contact "${updated.displayName}".`);
        resetForm();
        void verifySupplierMerchants(next);
      } else {
        const created = await apiClient.createContact({
          kind,
          displayName: trimmedName,
          email: email.trim() || null,
          walletAddress: trimmedWallet || null,
          merchantIdHex: trimmedMerchant || null,
          notes: notes.trim() || null,
        });
        const next = [created, ...contacts];
        setContacts(next);
        setNotice(`Added ${created.kind} contact "${created.displayName}".`);
        resetForm();
        void verifySupplierMerchants(next);
      }
    } catch (err) {
      setError(mapRouteSealError(err));
    } finally {
      setSaving(false);
    }
  }

  async function handleDelete(contact: Contact) {
    setError(null);
    setNotice(null);
    setDeletingId(contact.id);
    try {
      await apiClient.deleteContact(contact.id);
      const next = contacts.filter((c) => c.id !== contact.id);
      setContacts(next);
      if (editingId === contact.id) {
        resetForm();
      }
      setNotice(`Deleted contact "${contact.displayName}".`);
    } catch (err) {
      setError(mapRouteSealError(err));
    } finally {
      setDeletingId(null);
    }
  }

  const normalizedSearch = searchQuery.trim().toLowerCase();
  const filteredContacts = contacts.filter((c) => {
    if (filterKind !== 'all' && c.kind !== filterKind) return false;
    if (!normalizedSearch) return true;
    return (
      c.displayName.toLowerCase().includes(normalizedSearch) ||
      (c.email ?? '').toLowerCase().includes(normalizedSearch) ||
      (c.walletAddress ?? '').toLowerCase().includes(normalizedSearch) ||
      (c.merchantIdHex ?? '').toLowerCase().includes(normalizedSearch)
    );
  });

  return (
    <div className="space-y-6">
      <SectionHeader
        kicker="Counterparty Directory"
        title="Contacts"
        description="Save buyers and suppliers. We check supplier merchant IDs against the Testnet registry."
      />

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

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-[minmax(0,22rem)_minmax(0,1fr)]">
        <div>
          <Button
            className="lg:hidden w-full"
            aria-expanded={editorOpen}
            aria-controls="contact-editor"
            onClick={() => setEditorOpen(!editorOpen)}
          >
            {editorOpen ? 'Hide form' : editingId ? 'Continue editing' : 'Add contact'}
          </Button>
          <Card
            className={'editor mt-3 lg:mt-0 lg:block ' + (editorOpen ? '' : 'hidden')}
            id="contact-editor"
            tabIndex={-1}
          >
            <h2 className="mb-1">{editingId ? 'Edit Contact' : 'Add Contact'}</h2>
            <p className="muted mb-4">
              Store off-chain contact details. On-chain attestation is always checked live from
              Soroban.
            </p>
            <form onSubmit={handleSubmit} className="space-y-4">
              <div className="space-y-1.5">
                <label htmlFor="contact-kind">Contact role</label>
                <select
                  id="contact-kind"
                  value={kind}
                  onChange={(e) => setKind(e.target.value as ContactKind)}
                >
                  <option value="supplier">Supplier (Payee)</option>
                  <option value="buyer">Buyer (Payer)</option>
                </select>
              </div>

              <Field
                label="Display name"
                value={displayName}
                change={setDisplayName}
                placeholder="Acme Freight Co."
              />

              <Field
                label="Email"
                type="email"
                value={email}
                change={setEmail}
                required={false}
                placeholder="ap@example.com"
              />

              <Field
                label="Stellar Testnet wallet"
                value={walletAddress}
                change={setWalletAddress}
                pattern={account}
                required={false}
                placeholder="G..."
              />

              <Field
                label="Merchant ID (64-hex)"
                value={merchantIdHex}
                change={setMerchantIdHex}
                pattern={hex}
                required={false}
                placeholder="64 hexadecimal characters"
                hint="For suppliers: enables live on-chain Verified Payout Account check."
              />

              <div className="space-y-1.5">
                <label htmlFor="contact-notes">Notes (optional)</label>
                <textarea
                  id="contact-notes"
                  rows={2}
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                  placeholder="Payment terms, route notes…"
                />
              </div>

              <div className="actions pt-1">
                <Button type="submit" className="brand" busy={saving}>
                  {saving ? 'Saving…' : editingId ? 'Save Changes' : 'Add Contact'}
                </Button>
                {editingId && (
                  <Button className="outline-btn" onClick={resetForm}>
                    Cancel Edit
                  </Button>
                )}
              </div>
            </form>
          </Card>
        </div>

        <Card>
          <div className="mb-4 flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
            <div>
              <h2>Saved Contacts ({filteredContacts.length})</h2>
              {checkingMerchants && (
                <p className="muted text-xs">Verifying supplier payout accounts on Testnet…</p>
              )}
            </div>
            <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
              <select
                aria-label="Filter contacts by role"
                value={filterKind}
                onChange={(e) => setFilterKind(e.target.value as 'all' | ContactKind)}
                className="sm:w-40"
              >
                <option value="all">All roles</option>
                <option value="supplier">Suppliers</option>
                <option value="buyer">Buyers</option>
              </select>
              <input
                type="search"
                aria-label="Search contacts"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search name, G..., or hex"
                className="sm:w-56"
              />
            </div>
          </div>

          {loading ? (
            <p className="muted">Loading contacts…</p>
          ) : filteredContacts.length === 0 ? (
            <div className="notice space-y-2">
              <p>
                {contacts.length === 0
                  ? 'No contacts saved yet. Add a supplier or buyer on the left.'
                  : 'No contacts match your current filter.'}
              </p>
            </div>
          ) : (
            <div className="divide-y divide-line">
              {filteredContacts.map((contact) => {
                const mId = contact.merchantIdHex?.toLowerCase();
                const merchant = mId ? merchantMap[mId] : undefined;
                const isSupplierWithMerchant = contact.kind === 'supplier' && Boolean(mId);

                return (
                  <article
                    key={contact.id}
                    className="contact-row space-y-3 py-4 first:pt-0 last:pb-0"
                  >
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <div>
                        <div className="flex flex-wrap items-center gap-2">
                          <h3 className="text-base font-semibold">{contact.displayName}</h3>
                          <span className="rounded-full bg-slate-100 px-2.5 py-0.5 text-xs font-semibold uppercase tracking-wide text-secondary">
                            {contact.kind}
                          </span>
                        </div>
                        {contact.email && <p className="muted text-xs">{contact.email}</p>}
                      </div>

                      <div className="flex flex-wrap gap-2">
                        <Button className="outline-btn small" onClick={() => startEdit(contact)}>
                          Edit
                        </Button>
                        <Button
                          className="quiet small text-danger"
                          busy={deletingId === contact.id}
                          onClick={() => void handleDelete(contact)}
                        >
                          {deletingId === contact.id ? 'Deleting…' : 'Delete'}
                        </Button>
                      </div>
                    </div>

                    {contact.walletAddress && (
                      <div className="text-sm">
                        <span className="text-secondary">Wallet: </span>
                        <AddressChip value={contact.walletAddress} compact label="contact wallet" />
                      </div>
                    )}

                    {contact.merchantIdHex && (
                      <div className="text-sm">
                        <span className="text-secondary">Merchant ID: </span>
                        <AddressChip value={contact.merchantIdHex} compact label="merchant ID" />
                      </div>
                    )}

                    {isSupplierWithMerchant && (
                      <div className="rounded-xl border border-line bg-canvas p-3 text-sm">
                        {merchant && merchant.status === 'Active' ? (
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <div className="space-y-1">
                              <div className="flex flex-wrap items-center gap-2">
                                <StatusBadge status="Active" />
                                <span className="font-semibold text-success">
                                  Verified Payout Account v{merchant.routeVersion}
                                </span>
                              </div>
                              <div className="text-xs text-secondary">
                                Active recipient:{' '}
                                <AddressChip
                                  value={merchant.activeRecipient}
                                  compact
                                  label="on-chain recipient"
                                />
                              </div>
                            </div>
                          </div>
                        ) : (
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <div>
                              <span className="font-semibold text-danger">
                                Not Attested / Revoked
                              </span>
                              <p className="muted text-xs">
                                This supplier is not currently active in the on-chain merchant
                                registry.
                              </p>
                            </div>
                            <Button
                              className="outline-btn small"
                              onClick={() => onNavigate('/issuer')}
                            >
                              Demo Issuer Helper
                            </Button>
                          </div>
                        )}
                      </div>
                    )}

                    {contact.notes && <p className="muted text-xs">{contact.notes}</p>}
                  </article>
                );
              })}
            </div>
          )}
        </Card>
      </div>
    </div>
  );
}

import type {
  BusinessProfile,
  Contact,
  CreateContactInput,
  CreateInvoiceInput,
  DashboardSummary,
  InvoiceListQuery,
  InvoiceRecord,
  PaymentCacheRecord,
  PaymentListQuery,
  PublicPaymentRequest,
  RouteSealApiClient,
  SyncRefreshResult,
  SyncTxRequest,
  SyncTxResult,
  UpdateContactInput,
  UpdateInvoiceInput,
  UpsertProfileInput,
} from './types.ts';

const DEMO_MERCHANT_ID = 'a'.repeat(64);
const DEMO_CONTRACT = 'CAJLHHEAJNT2E4KPN2BQIR5JOSUZECMAMZE6MIDMTH34AQU5MZOJTAWJ';
const DEMO_BUYER = 'GAAZI4TCR3TY5OJHCTJC2A4QSY6CJWJH5IAJTGKIN2ER7LBNVKOCCWN7';
const DEMO_RECIPIENT = 'GBZXN7PIRZGNMHGA7MUUUF4GWPY5AYPV6LY4UV2GL6VJGIQRXFDNMADI';

function nowIso(): string {
  return new Date().toISOString();
}

function makeHex64(seed: string): string {
  let out = '';
  for (let i = 0; i < 64; i++) {
    const code = seed.charCodeAt(i % seed.length) + i;
    out += (code % 16).toString(16);
  }
  return out;
}

/**
 * DEV-ONLY in-memory fixture store so local UI development and screenshots work
 * without Neon credentials. Never used in production builds.
 */
export function createLocalDevFixtureApiClient(): RouteSealApiClient {
  let seq = 3;
  const created = nowIso();

  let profile: BusinessProfile = {
    ownerUserId: 'dev-preview-owner-001',
    businessName: 'Northwind Freight Supply (Local Preview)',
    linkedWalletAddress: DEMO_RECIPIENT,
    merchantIdHex: DEMO_MERCHANT_ID,
    lastSyncedLedger: 6326872,
    createdAt: created,
    updatedAt: created,
  };

  let contacts: Contact[] = [
    {
      id: 'contact-dev-1',
      kind: 'buyer',
      displayName: 'Acme Logistics Testnet',
      email: 'ap@acme-logistics.example',
      walletAddress: DEMO_BUYER,
      merchantIdHex: null,
      notes: 'Local dev fixture buyer contact',
      createdAt: created,
      updatedAt: created,
    },
  ];

  let invoices: InvoiceRecord[] = [
    {
      id: 'inv-dev-1',
      requestId: 'req-dev-preview-001',
      contactId: 'contact-dev-1',
      merchantIdHex: DEMO_MERCHANT_ID,
      supplierInvoiceId: 'INV-2026-001',
      normalizedInvoiceId: 'INV-2026-001',
      invoiceKeyHex: makeHex64('INV-2026-001-key'),
      invoiceDigestHex: makeHex64('INV-2026-001-digest'),
      buyerAddress: DEMO_BUYER,
      expectedRecipient: DEMO_RECIPIENT,
      assetContract: DEMO_CONTRACT,
      amountAtomic: '250000000',
      memo: 'Freight batch #42 (Local Preview)',
      expiresAt: Math.floor(Date.now() / 1000) + 86400 * 7,
      status: 'sent',
      mandateIdHex: null,
      createdAt: created,
      updatedAt: created,
    },
  ];

  const payments: PaymentCacheRecord[] = [
    {
      mandateIdHex: makeHex64('mandate-dev-settled-1'),
      merchantIdHex: DEMO_MERCHANT_ID,
      buyerAddress: DEMO_BUYER,
      recipientAddress: DEMO_RECIPIENT,
      assetContract: DEMO_CONTRACT,
      amountAtomic: '150000000',
      txHash: makeHex64('tx-dev-settled-1'),
      onchainStatus: 'Settled',
      txState: 'verified_settlement',
      createdLedger: 6326800,
      settledLedger: 6326872,
      verifiedAt: created,
    },
  ];

  return {
    dataSource: 'local-dev-fixture',
    isLocalPreview: true,

    async getHealth() {
      return {
        ok: true,
        service: 'routeseal-local-dev-fixture',
        timestamp: nowIso(),
      };
    },

    async getProfile() {
      return { ...profile };
    },

    async upsertProfile(input: UpsertProfileInput) {
      profile = {
        ...profile,
        businessName: input.businessName.trim(),
        linkedWalletAddress: input.linkedWalletAddress ?? null,
        merchantIdHex: input.merchantIdHex ?? null,
        updatedAt: nowIso(),
      };
      return { ...profile };
    },

    async listContacts() {
      return contacts.map((c) => ({ ...c }));
    },

    async createContact(input: CreateContactInput) {
      const ts = nowIso();
      const contact: Contact = {
        id: `contact-dev-${++seq}`,
        kind: input.kind,
        displayName: input.displayName.trim(),
        email: input.email ?? null,
        walletAddress: input.walletAddress ?? null,
        merchantIdHex: input.merchantIdHex ?? null,
        notes: input.notes ?? null,
        createdAt: ts,
        updatedAt: ts,
      };
      contacts = [contact, ...contacts];
      return { ...contact };
    },

    async updateContact(id: string, input: UpdateContactInput) {
      const index = contacts.findIndex((c) => c.id === id);
      if (index === -1) throw new Error(`Contact ${id} not found`);
      const updated: Contact = {
        ...contacts[index],
        ...input,
        updatedAt: nowIso(),
      };
      contacts = contacts.map((c) => (c.id === id ? updated : c));
      return { ...updated };
    },

    async deleteContact(id: string) {
      contacts = contacts.filter((c) => c.id !== id);
    },

    async listInvoices(query?: InvoiceListQuery) {
      return invoices
        .filter((inv) => {
          if (query?.status && inv.status !== query.status) return false;
          if (query?.q) {
            const q = query.q.trim().toLowerCase();
            return (
              inv.supplierInvoiceId.toLowerCase().includes(q) ||
              inv.buyerAddress.toLowerCase().includes(q) ||
              inv.requestId.toLowerCase().includes(q)
            );
          }
          return true;
        })
        .map((inv) => ({ ...inv }));
    },

    async createInvoice(input: CreateInvoiceInput) {
      const ts = nowIso();
      const idNum = ++seq;
      const normalized = input.supplierInvoiceId.trim().replace(/\s+/g, ' ').toUpperCase();
      const record: InvoiceRecord = {
        id: `inv-dev-${idNum}`,
        requestId: `req-dev-preview-${idNum}`,
        contactId: input.contactId ?? null,
        merchantIdHex: input.merchantIdHex,
        supplierInvoiceId: input.supplierInvoiceId,
        normalizedInvoiceId: normalized,
        invoiceKeyHex: makeHex64(`${normalized}-key`),
        invoiceDigestHex: makeHex64(`${normalized}-digest`),
        buyerAddress: input.buyerAddress,
        expectedRecipient: input.expectedRecipient,
        assetContract: input.assetContract,
        amountAtomic: input.amountAtomic,
        memo: input.memo ?? null,
        expiresAt: input.expiresAt,
        status: input.status ?? 'sent',
        mandateIdHex: null,
        createdAt: ts,
        updatedAt: ts,
      };
      invoices = [record, ...invoices];
      return { ...record };
    },

    async getInvoice(id: string) {
      const found = invoices.find((inv) => inv.id === id);
      if (!found) throw new Error(`Invoice ${id} not found`);
      return { ...found };
    },

    async updateInvoice(id: string, input: UpdateInvoiceInput) {
      const index = invoices.findIndex((inv) => inv.id === id);
      if (index === -1) throw new Error(`Invoice ${id} not found`);
      const updated: InvoiceRecord = {
        ...invoices[index],
        ...input,
        updatedAt: nowIso(),
      };
      invoices = invoices.map((inv) => (inv.id === id ? updated : inv));
      return { ...updated };
    },

    async deleteInvoice(id: string) {
      invoices = invoices.filter((inv) => inv.id !== id);
    },

    async getPublicPayRequest(requestId: string): Promise<PublicPaymentRequest> {
      const found = invoices.find((inv) => inv.requestId === requestId && inv.status !== 'draft');
      if (!found) throw new Error(`Payment request ${requestId} not found`);
      return {
        requestId: found.requestId,
        merchantIdHex: found.merchantIdHex,
        supplierBusinessName: profile.businessName,
        supplierInvoiceId: found.supplierInvoiceId,
        invoiceKeyHex: found.invoiceKeyHex,
        invoiceDigestHex: found.invoiceDigestHex,
        buyerAddress: found.buyerAddress,
        expectedRecipient: found.expectedRecipient,
        assetContract: found.assetContract,
        amountAtomic: found.amountAtomic,
        memo: found.memo,
        expiresAt: found.expiresAt,
        status: found.status as Exclude<InvoiceRecord['status'], 'draft'>,
        mandateIdHex: found.mandateIdHex,
      };
    },

    async listPayments(query?: PaymentListQuery) {
      return payments
        .filter((p) => {
          if (query?.status && p.txState !== query.status) return false;
          if (query?.q) {
            const q = query.q.trim().toLowerCase();
            return (
              p.mandateIdHex.toLowerCase().includes(q) ||
              (p.txHash ?? '').toLowerCase().includes(q) ||
              p.buyerAddress.toLowerCase().includes(q)
            );
          }
          return true;
        })
        .map((p) => ({ ...p }));
    },

    async getDashboard(): Promise<DashboardSummary> {
      return {
        profile: { ...profile },
        totalInvoices: invoices.length,
        openInvoices: invoices.filter((i) => i.status === 'sent' || i.status === 'approved').length,
        settledInvoices: invoices.filter((i) => i.status === 'settled').length,
        verifiedSettlements: payments.filter((p) => p.txState === 'verified_settlement').length,
        pendingConfirmations: payments.filter((p) => p.txState === 'pending_confirmation').length,
        recentPayments: payments.slice(0, 5),
        lastSyncedLedger: profile.lastSyncedLedger,
      };
    },

    async syncTx(input: SyncTxRequest): Promise<SyncTxResult> {
      return {
        txHash: input.txHash,
        txState: 'submitted',
        mandateIdHex: null,
        onchainStatus: null,
        settledLedger: null,
        invoiceUpdated: false,
      };
    },

    async syncRefresh(): Promise<SyncRefreshResult> {
      return {
        syncedCount: 0,
        lastSyncedLedger: profile.lastSyncedLedger ?? 6326872,
        nextCursor: null,
        gapDetected: false,
        oldestLedger: 6205912,
        retentionNotice:
          'Local Dev Preview fixture — no live Stellar RPC scan executed. Production uses bounded ~7-day Testnet RPC retention.',
      };
    },
  };
}

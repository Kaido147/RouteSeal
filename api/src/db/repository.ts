import { withScopedSystemHttpTx, withUserHttpTx, type SqlRow } from './neon-tx.ts';
import type {
  ApplyVerifiedInvoiceSyncInput,
  ApplyVerifiedInvoiceSyncResult,
  BusinessProfile,
  Contact,
  ContactKind,
  CreateContactInput,
  CreateInvoiceRecordInput,
  DashboardSummary,
  DataStore,
  Invoice,
  InvoiceStatus,
  ListContactsFilter,
  ListInvoicesFilter,
  ListPaymentsFilter,
  OnChainMandateStatus,
  PaymentCacheRecord,
  PublicPaymentRequest,
  TxState,
  TxSubmissionRecord,
  UpdateContactInput,
  UpdateInvoiceRecordInput,
  UpsertBusinessProfileInput,
  UpsertPaymentCacheInput,
  UpsertTxSubmissionInput,
} from './types.ts';

function toIsoString(val: unknown): string {
  if (val instanceof Date) return val.toISOString();
  if (typeof val === 'string') return val;
  return new Date().toISOString();
}

function toNullableIsoString(val: unknown): string | null {
  if (val === null || val === undefined) return null;
  return toIsoString(val);
}

function toNullableNumber(val: unknown): number | null {
  if (val === null || val === undefined) return null;
  const n = typeof val === 'bigint' ? Number(val) : Number(val);
  return Number.isFinite(n) ? n : null;
}

function toNumber(val: unknown): number {
  const n = typeof val === 'bigint' ? Number(val) : Number(val);
  if (!Number.isFinite(n)) {
    throw new Error(`Expected finite numeric SQL column, got ${String(val)}`);
  }
  return n;
}

function mapProfileRow(row: SqlRow): BusinessProfile {
  return {
    ownerUserId: String(row.owner_user_id),
    businessName: String(row.business_name),
    displayEmail: row.display_email == null ? null : String(row.display_email),
    linkedWalletAddress:
      row.linked_wallet_address == null ? null : String(row.linked_wallet_address),
    merchantIdHex: row.merchant_id_hex == null ? null : String(row.merchant_id_hex),
    lastSyncedLedger: toNullableNumber(row.last_synced_ledger),
    createdAt: toIsoString(row.created_at),
    updatedAt: toIsoString(row.updated_at),
  };
}

function mapContactRow(row: SqlRow): Contact {
  return {
    id: String(row.id),
    ownerUserId: String(row.owner_user_id),
    kind: String(row.kind) as ContactKind,
    displayName: String(row.display_name),
    email: row.email == null ? null : String(row.email),
    walletAddress: row.wallet_address == null ? null : String(row.wallet_address),
    merchantIdHex: row.merchant_id_hex == null ? null : String(row.merchant_id_hex),
    notes: row.notes == null ? null : String(row.notes),
    createdAt: toIsoString(row.created_at),
    updatedAt: toIsoString(row.updated_at),
  };
}

function mapInvoiceRow(row: SqlRow): Invoice {
  return {
    id: String(row.id),
    ownerUserId: String(row.owner_user_id),
    requestId: String(row.request_id),
    contactId: row.contact_id == null ? null : String(row.contact_id),
    merchantIdHex: String(row.merchant_id_hex),
    supplierBusinessName: String(row.supplier_business_name),
    supplierInvoiceId: String(row.supplier_invoice_id),
    normalizedInvoiceId: String(row.normalized_invoice_id),
    invoiceKeyHex: String(row.invoice_key_hex),
    invoiceDigestHex: String(row.invoice_digest_hex),
    buyerAddress: String(row.buyer_address),
    expectedRecipient: String(row.expected_recipient),
    routeVersion: toNumber(row.route_version),
    assetContract: String(row.asset_contract),
    amountAtomic: String(row.amount_atomic),
    memo: row.memo == null ? null : String(row.memo),
    internalNotes: row.internal_notes == null ? null : String(row.internal_notes),
    expiresAt: toNumber(row.expires_at),
    status: String(row.status) as InvoiceStatus,
    mandateIdHex: row.mandate_id_hex == null ? null : String(row.mandate_id_hex),
    createdAt: toIsoString(row.created_at),
    updatedAt: toIsoString(row.updated_at),
  };
}

/**
 * Projects ONLY the exact 14 approved public fields (`HACK-04`).
 */
export function projectPublicPaymentRequest(row: SqlRow): PublicPaymentRequest {
  return {
    request_id: String(row.request_id),
    merchant_id_hex: String(row.merchant_id_hex),
    supplier_business_name: String(row.supplier_business_name),
    supplier_invoice_id: String(row.supplier_invoice_id),
    invoice_key_hex: String(row.invoice_key_hex),
    invoice_digest_hex: String(row.invoice_digest_hex),
    buyer_address: String(row.buyer_address),
    expected_recipient: String(row.expected_recipient),
    asset_contract: String(row.asset_contract),
    amount_atomic: String(row.amount_atomic),
    memo: row.memo == null ? null : String(row.memo),
    expires_at: toNumber(row.expires_at),
    status: String(row.status) as Exclude<InvoiceStatus, 'draft'>,
    mandate_id_hex: row.mandate_id_hex == null ? null : String(row.mandate_id_hex),
  };
}

function mapPaymentCacheRow(row: SqlRow): PaymentCacheRecord {
  return {
    mandateIdHex: String(row.mandate_id_hex),
    merchantIdHex: String(row.merchant_id_hex),
    buyerAddress: String(row.buyer_address),
    recipientAddress: String(row.recipient_address),
    assetContract: String(row.asset_contract),
    amountAtomic: String(row.amount_atomic),
    routeVersion: toNumber(row.route_version),
    invoiceKeyHex: String(row.invoice_key_hex),
    invoiceDigestHex: String(row.invoice_digest_hex),
    onchainStatus: String(row.onchain_status) as OnChainMandateStatus,
    txHash: row.tx_hash == null ? null : String(row.tx_hash),
    txState: String(row.tx_state) as TxState,
    createdLedger: toNullableNumber(row.created_ledger),
    settledLedger: toNullableNumber(row.settled_ledger),
    settledAt: toNullableNumber(row.settled_at),
    verifiedAt: toIsoString(row.verified_at),
    updatedAt: toIsoString(row.updated_at),
  };
}

function mapTxSubmissionRow(row: SqlRow): TxSubmissionRecord {
  return {
    txHash: String(row.tx_hash),
    ownerUserId: row.owner_user_id == null ? null : String(row.owner_user_id),
    invoiceId: row.invoice_id == null ? null : String(row.invoice_id),
    requestId: row.request_id == null ? null : String(row.request_id),
    mandateIdHex: row.mandate_id_hex == null ? null : String(row.mandate_id_hex),
    action: String(row.action),
    txState: String(row.tx_state) as TxState,
    ledger: toNullableNumber(row.ledger),
    errorCode: row.error_code == null ? null : String(row.error_code),
    errorMessage: row.error_message == null ? null : String(row.error_message),
    createdAt: toIsoString(row.created_at),
    verifiedAt: toNullableIsoString(row.verified_at),
  };
}

function sumAtomic(values: string[]): string {
  let total = 0n;
  for (const raw of values) {
    if (/^[0-9]+$/.test(raw)) {
      total += BigInt(raw);
    }
  }
  return total.toString(10);
}

function filterPaymentsByDateRange(
  payments: PaymentCacheRecord[],
  filter?: ListPaymentsFilter,
): PaymentCacheRecord[] {
  let out = payments;
  if (filter?.from && filter.from.trim().length > 0) {
    const fromMs = Date.parse(filter.from.trim());
    if (Number.isFinite(fromMs)) {
      out = out.filter((p) => {
        const ts = p.settledAt !== null ? p.settledAt * 1000 : Date.parse(p.verifiedAt);
        return Number.isFinite(ts) && ts >= fromMs;
      });
    }
  }
  if (filter?.to && filter.to.trim().length > 0) {
    const rawTo = filter.to.trim();
    const toMs = /^\d{4}-\d{2}-\d{2}$/.test(rawTo)
      ? Date.parse(`${rawTo}T23:59:59.999Z`)
      : Date.parse(rawTo);
    if (Number.isFinite(toMs)) {
      out = out.filter((p) => {
        const ts = p.settledAt !== null ? p.settledAt * 1000 : Date.parse(p.verifiedAt);
        return Number.isFinite(ts) && ts <= toMs;
      });
    }
  }
  return out;
}

function buildDashboardSummary(
  profile: BusinessProfile | null,
  contactsCount: number,
  invoices: Invoice[],
  payments: PaymentCacheRecord[],
): DashboardSummary {
  let draftInvoices = 0;
  let sentInvoices = 0;
  let approvedInvoices = 0;
  let settledInvoices = 0;
  let outdatedRouteInvoices = 0;
  const pendingAmounts: string[] = [];

  for (const inv of invoices) {
    switch (inv.status) {
      case 'draft':
        draftInvoices++;
        break;
      case 'sent':
        sentInvoices++;
        break;
      case 'approved':
        approvedInvoices++;
        pendingAmounts.push(inv.amountAtomic);
        break;
      case 'settled':
        settledInvoices++;
        break;
      case 'outdated_route':
        outdatedRouteInvoices++;
        break;
      default:
        break;
    }
  }

  let verifiedPayments = 0;
  let pendingPayments = 0;
  let pendingConfirmations = 0;
  const settledAmounts: string[] = [];

  for (const p of payments) {
    if (p.txState === 'verified_settlement') {
      verifiedPayments++;
      settledAmounts.push(p.amountAtomic);
    } else if (p.txState === 'submitted' || p.txState === 'pending_confirmation') {
      pendingPayments++;
      if (p.txState === 'pending_confirmation') {
        pendingConfirmations++;
      }
    }
  }

  return {
    profile,
    profileConfigured: profile !== null,
    linkedWalletAddress: profile?.linkedWalletAddress ?? null,
    merchantIdHex: profile?.merchantIdHex ?? null,
    lastSyncedLedger: profile?.lastSyncedLedger ?? null,
    totalInvoices: invoices.length,
    openInvoices: sentInvoices + approvedInvoices,
    settledInvoices,
    verifiedSettlements: verifiedPayments,
    pendingConfirmations,
    counts: {
      contacts: contactsCount,
      draftInvoices,
      sentInvoices,
      approvedInvoices,
      settledInvoices,
      outdatedRouteInvoices,
      verifiedPayments,
      pendingPayments,
    },
    totals: {
      verifiedSettledAtomic: sumAtomic(settledAmounts),
      pendingApprovedAtomic: sumAtomic(pendingAmounts),
    },
    recentInvoices: invoices.slice(0, 10),
    recentPayments: payments.slice(0, 10),
  };
}

/**
 * Production Neon PostgreSQL `DataStore` using `@neondatabase/serverless`.
 * Every tenant-table read and write executes inside `withUserHttpTx` so
 * `app.current_user_id` is transaction-local for `FORCE ROW LEVEL SECURITY`
 * under the `NOBYPASSRLS` role `routeseal_app`.
 */
export class NeonDataStore implements DataStore {
  private readonly databaseUrl: string;

  constructor(databaseUrl: string) {
    if (!databaseUrl || databaseUrl.trim().length === 0) {
      throw new Error('NeonDataStore requires a non-empty DATABASE_URL.');
    }
    this.databaseUrl = databaseUrl.trim();
  }

  async getProfile(userId: string): Promise<BusinessProfile | null> {
    const [rows] = await withUserHttpTx(this.databaseUrl, userId, (sql) => [
      sql`
        SELECT owner_user_id, business_name, display_email, linked_wallet_address,
               merchant_id_hex, last_synced_ledger, created_at, updated_at
        FROM business_profiles
        WHERE owner_user_id = ${userId}::text
        LIMIT 1
      `,
    ]);
    return rows.length > 0 ? mapProfileRow(rows[0]) : null;
  }

  async upsertProfile(
    userId: string,
    input: UpsertBusinessProfileInput,
  ): Promise<BusinessProfile> {
    const displayEmail = input.displayEmail ?? null;
    const linkedWallet = input.linkedWalletAddress ?? null;
    const merchantIdHex = input.merchantIdHex ?? null;

    const [rows] = await withUserHttpTx(this.databaseUrl, userId, (sql) => [
      sql`
        INSERT INTO business_profiles (
          owner_user_id, business_name, display_email, linked_wallet_address, merchant_id_hex
        ) VALUES (
          ${userId}::text,
          ${input.businessName}::text,
          ${displayEmail}::text,
          ${linkedWallet}::text,
          ${merchantIdHex}::text
        )
        ON CONFLICT (owner_user_id) DO UPDATE SET
          business_name = EXCLUDED.business_name,
          display_email = EXCLUDED.display_email,
          linked_wallet_address = EXCLUDED.linked_wallet_address,
          merchant_id_hex = EXCLUDED.merchant_id_hex,
          updated_at = now()
        RETURNING owner_user_id, business_name, display_email, linked_wallet_address,
                  merchant_id_hex, last_synced_ledger, created_at, updated_at
      `,
    ]);
    return mapProfileRow(rows[0]);
  }

  async updateLastSyncedLedger(userId: string, ledger: number): Promise<void> {
    await withUserHttpTx(this.databaseUrl, userId, (sql) => [
      sql`
        UPDATE business_profiles
        SET last_synced_ledger = GREATEST(COALESCE(last_synced_ledger, 0), ${ledger}::integer),
            updated_at = now()
        WHERE owner_user_id = ${userId}::text
      `,
    ]);
  }

  async listContacts(userId: string, filter?: ListContactsFilter): Promise<Contact[]> {
    const [rows] = await withUserHttpTx(this.databaseUrl, userId, (sql) => [
      sql`
        SELECT id, owner_user_id, kind, display_name, email, wallet_address,
               merchant_id_hex, notes, created_at, updated_at
        FROM contacts
        WHERE owner_user_id = ${userId}::text
        ORDER BY created_at DESC
      `,
    ]);
    let contacts = rows.map(mapContactRow);
    if (filter?.kind) {
      contacts = contacts.filter((c) => c.kind === filter.kind);
    }
    if (filter?.search && filter.search.trim().length > 0) {
      const q = filter.search.trim().toLowerCase();
      contacts = contacts.filter(
        (c) =>
          c.displayName.toLowerCase().includes(q) ||
          (c.email?.toLowerCase().includes(q) ?? false) ||
          (c.walletAddress?.toLowerCase().includes(q) ?? false) ||
          (c.merchantIdHex?.toLowerCase().includes(q) ?? false),
      );
    }
    return contacts;
  }

  async getContact(userId: string, id: string): Promise<Contact | null> {
    const [rows] = await withUserHttpTx(this.databaseUrl, userId, (sql) => [
      sql`
        SELECT id, owner_user_id, kind, display_name, email, wallet_address,
               merchant_id_hex, notes, created_at, updated_at
        FROM contacts
        WHERE id = ${id}::uuid
        LIMIT 1
      `,
    ]);
    return rows.length > 0 ? mapContactRow(rows[0]) : null;
  }

  async createContact(userId: string, input: CreateContactInput): Promise<Contact> {
    const [rows] = await withUserHttpTx(this.databaseUrl, userId, (sql) => [
      sql`
        INSERT INTO contacts (
          owner_user_id, kind, display_name, email, wallet_address, merchant_id_hex, notes
        ) VALUES (
          ${userId}::text,
          ${input.kind}::text,
          ${input.displayName}::text,
          ${input.email ?? null}::text,
          ${input.walletAddress ?? null}::text,
          ${input.merchantIdHex ?? null}::text,
          ${input.notes ?? null}::text
        )
        RETURNING id, owner_user_id, kind, display_name, email, wallet_address,
                  merchant_id_hex, notes, created_at, updated_at
      `,
    ]);
    return mapContactRow(rows[0]);
  }

  async updateContact(
    userId: string,
    id: string,
    patch: UpdateContactInput,
  ): Promise<Contact | null> {
    const existing = await this.getContact(userId, id);
    if (!existing) return null;

    const kind = patch.kind ?? existing.kind;
    const displayName = patch.displayName ?? existing.displayName;
    const email = patch.email !== undefined ? patch.email : existing.email;
    const walletAddress =
      patch.walletAddress !== undefined ? patch.walletAddress : existing.walletAddress;
    const merchantIdHex =
      patch.merchantIdHex !== undefined ? patch.merchantIdHex : existing.merchantIdHex;
    const notes = patch.notes !== undefined ? patch.notes : existing.notes;

    const [rows] = await withUserHttpTx(this.databaseUrl, userId, (sql) => [
      sql`
        UPDATE contacts
        SET kind = ${kind}::text,
            display_name = ${displayName}::text,
            email = ${email}::text,
            wallet_address = ${walletAddress}::text,
            merchant_id_hex = ${merchantIdHex}::text,
            notes = ${notes}::text,
            updated_at = now()
        WHERE id = ${id}::uuid
        RETURNING id, owner_user_id, kind, display_name, email, wallet_address,
                  merchant_id_hex, notes, created_at, updated_at
      `,
    ]);
    return rows.length > 0 ? mapContactRow(rows[0]) : null;
  }

  async deleteContact(userId: string, id: string): Promise<boolean> {
    const [rows] = await withUserHttpTx(this.databaseUrl, userId, (sql) => [
      sql`
        DELETE FROM contacts
        WHERE id = ${id}::uuid
        RETURNING id
      `,
    ]);
    return rows.length > 0;
  }

  async listInvoices(userId: string, filter?: ListInvoicesFilter): Promise<Invoice[]> {
    const [rows] = await withUserHttpTx(this.databaseUrl, userId, (sql) => [
      sql`
        SELECT id, owner_user_id, request_id, contact_id, merchant_id_hex,
               supplier_business_name, supplier_invoice_id, normalized_invoice_id,
               invoice_key_hex, invoice_digest_hex, buyer_address, expected_recipient,
               route_version, asset_contract, amount_atomic, memo, internal_notes,
               expires_at, status, mandate_id_hex, created_at, updated_at
        FROM invoices
        WHERE owner_user_id = ${userId}::text
        ORDER BY created_at DESC
      `,
    ]);
    let invoices = rows.map(mapInvoiceRow);
    if (filter?.status) {
      invoices = invoices.filter((i) => i.status === filter.status);
    }
    if (filter?.search && filter.search.trim().length > 0) {
      const q = filter.search.trim().toLowerCase();
      invoices = invoices.filter(
        (i) =>
          i.supplierInvoiceId.toLowerCase().includes(q) ||
          i.normalizedInvoiceId.toLowerCase().includes(q) ||
          i.supplierBusinessName.toLowerCase().includes(q) ||
          i.buyerAddress.toLowerCase().includes(q) ||
          i.requestId.toLowerCase().includes(q) ||
          (i.mandateIdHex?.toLowerCase().includes(q) ?? false),
      );
    }
    return invoices;
  }

  async getInvoice(userId: string, id: string): Promise<Invoice | null> {
    const [rows] = await withUserHttpTx(this.databaseUrl, userId, (sql) => [
      sql`
        SELECT id, owner_user_id, request_id, contact_id, merchant_id_hex,
               supplier_business_name, supplier_invoice_id, normalized_invoice_id,
               invoice_key_hex, invoice_digest_hex, buyer_address, expected_recipient,
               route_version, asset_contract, amount_atomic, memo, internal_notes,
               expires_at, status, mandate_id_hex, created_at, updated_at
        FROM invoices
        WHERE id = ${id}::uuid
        LIMIT 1
      `,
    ]);
    return rows.length > 0 ? mapInvoiceRow(rows[0]) : null;
  }

  async createInvoice(userId: string, input: CreateInvoiceRecordInput): Promise<Invoice> {
    const [rows] = await withUserHttpTx(this.databaseUrl, userId, (sql) => [
      sql`
        INSERT INTO invoices (
          owner_user_id, request_id, contact_id, merchant_id_hex, supplier_business_name,
          supplier_invoice_id, normalized_invoice_id, invoice_key_hex, invoice_digest_hex,
          buyer_address, expected_recipient, route_version, asset_contract, amount_atomic,
          memo, internal_notes, expires_at, status
        ) VALUES (
          ${userId}::text,
          ${input.requestId}::text,
          ${input.contactId}::uuid,
          ${input.merchantIdHex}::text,
          ${input.supplierBusinessName}::text,
          ${input.supplierInvoiceId}::text,
          ${input.normalizedInvoiceId}::text,
          ${input.invoiceKeyHex}::text,
          ${input.invoiceDigestHex}::text,
          ${input.buyerAddress}::text,
          ${input.expectedRecipient}::text,
          ${input.routeVersion}::integer,
          ${input.assetContract}::text,
          ${input.amountAtomic}::text,
          ${input.memo}::text,
          ${input.internalNotes}::text,
          ${input.expiresAt}::bigint,
          ${input.status}::text
        )
        RETURNING id, owner_user_id, request_id, contact_id, merchant_id_hex,
                  supplier_business_name, supplier_invoice_id, normalized_invoice_id,
                  invoice_key_hex, invoice_digest_hex, buyer_address, expected_recipient,
                  route_version, asset_contract, amount_atomic, memo, internal_notes,
                  expires_at, status, mandate_id_hex, created_at, updated_at
      `,
    ]);
    return mapInvoiceRow(rows[0]);
  }

  async updateInvoice(
    userId: string,
    id: string,
    patch: UpdateInvoiceRecordInput,
  ): Promise<Invoice | null> {
    const existing = await this.getInvoice(userId, id);
    if (!existing) return null;

    const contactId = patch.contactId !== undefined ? patch.contactId : existing.contactId;
    const supplierBusinessName = patch.supplierBusinessName ?? existing.supplierBusinessName;
    const supplierInvoiceId = patch.supplierInvoiceId ?? existing.supplierInvoiceId;
    const normalizedInvoiceId = patch.normalizedInvoiceId ?? existing.normalizedInvoiceId;
    const invoiceKeyHex = patch.invoiceKeyHex ?? existing.invoiceKeyHex;
    const invoiceDigestHex = patch.invoiceDigestHex ?? existing.invoiceDigestHex;
    const buyerAddress = patch.buyerAddress ?? existing.buyerAddress;
    const expectedRecipient = patch.expectedRecipient ?? existing.expectedRecipient;
    const routeVersion = patch.routeVersion ?? existing.routeVersion;
    const amountAtomic = patch.amountAtomic ?? existing.amountAtomic;
    const memo = patch.memo !== undefined ? patch.memo : existing.memo;
    const internalNotes =
      patch.internalNotes !== undefined ? patch.internalNotes : existing.internalNotes;
    const expiresAt = patch.expiresAt ?? existing.expiresAt;
    const status = patch.status ?? existing.status;

    const [rows] = await withUserHttpTx(this.databaseUrl, userId, (sql) => [
      sql`
        UPDATE invoices
        SET contact_id = ${contactId}::uuid,
            supplier_business_name = ${supplierBusinessName}::text,
            supplier_invoice_id = ${supplierInvoiceId}::text,
            normalized_invoice_id = ${normalizedInvoiceId}::text,
            invoice_key_hex = ${invoiceKeyHex}::text,
            invoice_digest_hex = ${invoiceDigestHex}::text,
            buyer_address = ${buyerAddress}::text,
            expected_recipient = ${expectedRecipient}::text,
            route_version = ${routeVersion}::integer,
            amount_atomic = ${amountAtomic}::text,
            memo = ${memo}::text,
            internal_notes = ${internalNotes}::text,
            expires_at = ${expiresAt}::bigint,
            status = ${status}::text,
            updated_at = now()
        WHERE id = ${id}::uuid
        RETURNING id, owner_user_id, request_id, contact_id, merchant_id_hex,
                  supplier_business_name, supplier_invoice_id, normalized_invoice_id,
                  invoice_key_hex, invoice_digest_hex, buyer_address, expected_recipient,
                  route_version, asset_contract, amount_atomic, memo, internal_notes,
                  expires_at, status, mandate_id_hex, created_at, updated_at
      `,
    ]);
    return rows.length > 0 ? mapInvoiceRow(rows[0]) : null;
  }

  async deleteDraftInvoice(
    userId: string,
    id: string,
  ): Promise<'deleted' | 'not_found' | 'not_draft'> {
    const existing = await this.getInvoice(userId, id);
    if (!existing) return 'not_found';
    if (existing.status !== 'draft') return 'not_draft';

    const [rows] = await withUserHttpTx(this.databaseUrl, userId, (sql) => [
      sql`
        DELETE FROM invoices
        WHERE id = ${id}::uuid
          AND status = 'draft'
        RETURNING id
      `,
    ]);
    return rows.length > 0 ? 'deleted' : 'not_draft';
  }

  async getPublicPaymentRequest(requestId: string): Promise<PublicPaymentRequest | null> {
    const [rows] = await withScopedSystemHttpTx(this.databaseUrl, (sql) => [
      sql`SELECT * FROM get_public_payment_request(${requestId}::text)`,
    ]);
    return rows.length > 0 ? projectPublicPaymentRequest(rows[0]) : null;
  }

  async upsertPaymentCache(input: UpsertPaymentCacheInput): Promise<PaymentCacheRecord> {
    const verifiedAt = input.verifiedAt ?? new Date().toISOString();
    const [rows] = await withScopedSystemHttpTx(this.databaseUrl, (sql) => [
      sql`
        INSERT INTO payments_cache (
          mandate_id_hex, merchant_id_hex, buyer_address, recipient_address,
          asset_contract, amount_atomic, route_version, invoice_key_hex,
          invoice_digest_hex, onchain_status, tx_hash, tx_state,
          created_ledger, settled_ledger, settled_at, verified_at
        ) VALUES (
          ${input.mandateIdHex}::text,
          ${input.merchantIdHex}::text,
          ${input.buyerAddress}::text,
          ${input.recipientAddress}::text,
          ${input.assetContract}::text,
          ${input.amountAtomic}::text,
          ${input.routeVersion}::integer,
          ${input.invoiceKeyHex}::text,
          ${input.invoiceDigestHex}::text,
          ${input.onchainStatus}::text,
          ${input.txHash}::text,
          ${input.txState}::text,
          ${input.createdLedger}::integer,
          ${input.settledLedger}::integer,
          ${input.settledAt}::bigint,
          ${verifiedAt}::timestamptz
        )
        ON CONFLICT (mandate_id_hex) DO UPDATE SET
          onchain_status = EXCLUDED.onchain_status,
          tx_hash = COALESCE(EXCLUDED.tx_hash, payments_cache.tx_hash),
          tx_state = CASE
            WHEN payments_cache.tx_state = 'verified_settlement' THEN 'verified_settlement'
            ELSE EXCLUDED.tx_state
          END,
          created_ledger = COALESCE(EXCLUDED.created_ledger, payments_cache.created_ledger),
          settled_ledger = COALESCE(EXCLUDED.settled_ledger, payments_cache.settled_ledger),
          settled_at = COALESCE(EXCLUDED.settled_at, payments_cache.settled_at),
          verified_at = EXCLUDED.verified_at,
          updated_at = now()
        RETURNING mandate_id_hex, merchant_id_hex, buyer_address, recipient_address,
                  asset_contract, amount_atomic, route_version, invoice_key_hex,
                  invoice_digest_hex, onchain_status, tx_hash, tx_state,
                  created_ledger, settled_ledger, settled_at, verified_at, updated_at
      `,
    ]);
    return mapPaymentCacheRow(rows[0]);
  }

  async listOwnerPayments(
    userId: string,
    filter?: ListPaymentsFilter,
  ): Promise<PaymentCacheRecord[]> {
    const [rows] = await withUserHttpTx(this.databaseUrl, userId, (sql) => [
      sql`
        SELECT DISTINCT pc.mandate_id_hex, pc.merchant_id_hex, pc.buyer_address,
               pc.recipient_address, pc.asset_contract, pc.amount_atomic,
               pc.route_version, pc.invoice_key_hex, pc.invoice_digest_hex,
               pc.onchain_status, pc.tx_hash, pc.tx_state, pc.created_ledger,
               pc.settled_ledger, pc.settled_at, pc.verified_at, pc.updated_at
        FROM payments_cache AS pc
        WHERE EXISTS (
          SELECT 1 FROM business_profiles AS bp
          WHERE bp.owner_user_id = ${userId}::text
            AND (
              (bp.merchant_id_hex IS NOT NULL AND bp.merchant_id_hex = pc.merchant_id_hex)
              OR (bp.linked_wallet_address IS NOT NULL AND (
                    bp.linked_wallet_address = pc.buyer_address
                 OR bp.linked_wallet_address = pc.recipient_address
              ))
            )
        )
        OR EXISTS (
          SELECT 1 FROM invoices AS i
          WHERE i.owner_user_id = ${userId}::text
            AND (
              i.mandate_id_hex = pc.mandate_id_hex
              OR (i.merchant_id_hex = pc.merchant_id_hex AND i.invoice_key_hex = pc.invoice_key_hex)
            )
        )
        ORDER BY pc.settled_ledger DESC NULLS LAST, pc.updated_at DESC
      `,
    ]);

    let payments = rows.map(mapPaymentCacheRow);
    if (filter?.txState) {
      payments = payments.filter((p) => p.txState === filter.txState);
    }
    if (filter?.search && filter.search.trim().length > 0) {
      const q = filter.search.trim().toLowerCase();
      payments = payments.filter(
        (p) =>
          p.mandateIdHex.toLowerCase().includes(q) ||
          p.merchantIdHex.toLowerCase().includes(q) ||
          p.buyerAddress.toLowerCase().includes(q) ||
          p.recipientAddress.toLowerCase().includes(q) ||
          (p.txHash?.toLowerCase().includes(q) ?? false),
      );
    }
    payments = filterPaymentsByDateRange(payments, filter);
    return payments;
  }

  async getPaymentByMandateId(mandateIdHex: string): Promise<PaymentCacheRecord | null> {
    const [rows] = await withScopedSystemHttpTx(this.databaseUrl, (sql) => [
      sql`
        SELECT mandate_id_hex, merchant_id_hex, buyer_address, recipient_address,
               asset_contract, amount_atomic, route_version, invoice_key_hex,
               invoice_digest_hex, onchain_status, tx_hash, tx_state,
               created_ledger, settled_ledger, settled_at, verified_at, updated_at
        FROM payments_cache
        WHERE mandate_id_hex = ${mandateIdHex}::text
        LIMIT 1
      `,
    ]);
    return rows.length > 0 ? mapPaymentCacheRow(rows[0]) : null;
  }

  async recordTxSubmission(input: UpsertTxSubmissionInput): Promise<TxSubmissionRecord | null> {
    if (input.ownerUserId) {
      const [rows] = await withUserHttpTx(this.databaseUrl, input.ownerUserId, (sql) => [
        sql`
          INSERT INTO tx_submissions (
            tx_hash, owner_user_id, invoice_id, request_id, mandate_id_hex,
            action, tx_state, ledger, error_code, error_message, verified_at
          ) VALUES (
            ${input.txHash}::text,
            ${input.ownerUserId}::text,
            ${input.invoiceId ?? null}::uuid,
            ${input.requestId ?? null}::text,
            ${input.mandateIdHex ?? null}::text,
            ${input.action}::text,
            ${input.txState}::text,
            ${input.ledger ?? null}::integer,
            ${input.errorCode ?? null}::text,
            ${input.errorMessage ?? null}::text,
            ${input.verifiedAt ?? null}::timestamptz
          )
          ON CONFLICT (tx_hash) DO UPDATE SET
            mandate_id_hex = COALESCE(EXCLUDED.mandate_id_hex, tx_submissions.mandate_id_hex),
            tx_state = EXCLUDED.tx_state,
            ledger = COALESCE(EXCLUDED.ledger, tx_submissions.ledger),
            error_code = EXCLUDED.error_code,
            error_message = EXCLUDED.error_message,
            verified_at = COALESCE(EXCLUDED.verified_at, tx_submissions.verified_at)
          RETURNING tx_hash, owner_user_id, invoice_id, request_id, mandate_id_hex,
                    action, tx_state, ledger, error_code, error_message, created_at, verified_at
        `,
      ]);
      return rows.length > 0 ? mapTxSubmissionRow(rows[0]) : null;
    }

    if (!input.requestId) {
      return null;
    }

    await withScopedSystemHttpTx(this.databaseUrl, (sql) => [
      sql`
        SELECT record_guest_tx_submission(
          ${input.txHash}::text,
          ${input.requestId}::text,
          ${input.mandateIdHex ?? null}::text,
          ${input.action}::text,
          ${input.txState}::text,
          ${input.ledger ?? null}::integer,
          ${input.errorCode ?? null}::text,
          ${input.errorMessage ?? null}::text,
          ${input.verifiedAt ?? null}::timestamptz
        )
      `,
    ]);

    return {
      txHash: input.txHash,
      ownerUserId: null,
      invoiceId: input.invoiceId ?? null,
      requestId: input.requestId,
      mandateIdHex: input.mandateIdHex ?? null,
      action: input.action,
      txState: input.txState,
      ledger: input.ledger ?? null,
      errorCode: input.errorCode ?? null,
      errorMessage: input.errorMessage ?? null,
      createdAt: new Date().toISOString(),
      verifiedAt: input.verifiedAt ?? null,
    };
  }

  async listOwnerTxSubmissions(userId: string): Promise<TxSubmissionRecord[]> {
    const [rows] = await withUserHttpTx(this.databaseUrl, userId, (sql) => [
      sql`
        SELECT tx_hash, owner_user_id, invoice_id, request_id, mandate_id_hex,
               action, tx_state, ledger, error_code, error_message, created_at, verified_at
        FROM tx_submissions
        WHERE owner_user_id = ${userId}::text
        ORDER BY created_at DESC
        LIMIT 100
      `,
    ]);
    return rows.map(mapTxSubmissionRow);
  }

  async applyVerifiedInvoiceSync(
    input: ApplyVerifiedInvoiceSyncInput,
  ): Promise<ApplyVerifiedInvoiceSyncResult> {
    if (input.requestId) {
      const [rows] = await withScopedSystemHttpTx(this.databaseUrl, (sql) => [
        sql`
          SELECT matched_invoice_id, updated_status
          FROM apply_verified_invoice_sync(
            ${input.requestId}::text,
            ${input.merchantIdHex}::text,
            ${input.invoiceKeyHex}::text,
            ${input.mandateIdHex}::text,
            ${input.newStatus}::text
          )
        `,
      ]);
      if (rows.length === 0) {
        return { matched: false, invoiceId: null, updatedStatus: null };
      }
      return {
        matched: true,
        invoiceId: String(rows[0].matched_invoice_id),
        updatedStatus: String(rows[0].updated_status) as InvoiceStatus,
      };
    }

    if (!input.ownerUserId) {
      return { matched: false, invoiceId: null, updatedStatus: null };
    }

    const [rows] = await withUserHttpTx(this.databaseUrl, input.ownerUserId, (sql) => [
      sql`
        UPDATE invoices
        SET status = ${input.newStatus}::text,
            mandate_id_hex = ${input.mandateIdHex}::text,
            updated_at = now()
        WHERE owner_user_id = ${input.ownerUserId}::text
          AND status <> 'draft'
          AND merchant_id_hex = ${input.merchantIdHex}::text
          AND invoice_key_hex = ${input.invoiceKeyHex}::text
          AND (mandate_id_hex IS NULL OR mandate_id_hex = ${input.mandateIdHex}::text)
        RETURNING id, status
      `,
    ]);

    if (rows.length === 0) {
      return { matched: false, invoiceId: null, updatedStatus: null };
    }
    return {
      matched: true,
      invoiceId: String(rows[0].id),
      updatedStatus: String(rows[0].status) as InvoiceStatus,
    };
  }

  async getDashboardSummary(userId: string): Promise<DashboardSummary> {
    const [profileRows, contactCountRows, invoiceRows, paymentRows] = await withUserHttpTx(
      this.databaseUrl,
      userId,
      (sql) => [
        sql`
          SELECT owner_user_id, business_name, display_email, linked_wallet_address,
                 merchant_id_hex, last_synced_ledger, created_at, updated_at
          FROM business_profiles
          WHERE owner_user_id = ${userId}::text
          LIMIT 1
        `,
        sql`SELECT COUNT(*)::int AS count FROM contacts WHERE owner_user_id = ${userId}::text`,
        sql`
          SELECT id, owner_user_id, request_id, contact_id, merchant_id_hex,
                 supplier_business_name, supplier_invoice_id, normalized_invoice_id,
                 invoice_key_hex, invoice_digest_hex, buyer_address, expected_recipient,
                 route_version, asset_contract, amount_atomic, memo, internal_notes,
                 expires_at, status, mandate_id_hex, created_at, updated_at
          FROM invoices
          WHERE owner_user_id = ${userId}::text
          ORDER BY created_at DESC
        `,
        sql`
          SELECT DISTINCT pc.mandate_id_hex, pc.merchant_id_hex, pc.buyer_address,
                 pc.recipient_address, pc.asset_contract, pc.amount_atomic,
                 pc.route_version, pc.invoice_key_hex, pc.invoice_digest_hex,
                 pc.onchain_status, pc.tx_hash, pc.tx_state, pc.created_ledger,
                 pc.settled_ledger, pc.settled_at, pc.verified_at, pc.updated_at
          FROM payments_cache AS pc
          WHERE EXISTS (
            SELECT 1 FROM business_profiles AS bp
            WHERE bp.owner_user_id = ${userId}::text
              AND (
                (bp.merchant_id_hex IS NOT NULL AND bp.merchant_id_hex = pc.merchant_id_hex)
                OR (bp.linked_wallet_address IS NOT NULL AND (
                      bp.linked_wallet_address = pc.buyer_address
                   OR bp.linked_wallet_address = pc.recipient_address
                ))
              )
          )
          OR EXISTS (
            SELECT 1 FROM invoices AS i
            WHERE i.owner_user_id = ${userId}::text
              AND (
                i.mandate_id_hex = pc.mandate_id_hex
                OR (i.merchant_id_hex = pc.merchant_id_hex AND i.invoice_key_hex = pc.invoice_key_hex)
              )
          )
          ORDER BY pc.settled_ledger DESC NULLS LAST, pc.updated_at DESC
        `,
      ],
    );

    const profile = profileRows.length > 0 ? mapProfileRow(profileRows[0]) : null;
    const contactsCount =
      contactCountRows.length > 0 ? toNumber(contactCountRows[0].count) : 0;
    const invoices = invoiceRows.map(mapInvoiceRow);
    const payments = paymentRows.map(mapPaymentCacheRow);

    return buildDashboardSummary(profile, contactsCount, invoices, payments);
  }
}

/**
 * STRICTLY FOR UNIT TESTS & LOCAL IN-MEMORY DEVELOPMENT.
 * WARNING: `InMemoryDevStore` implements application-level `ownerUserId` checks
 * for deterministic unit tests and MUST NEVER be cited as proof of PostgreSQL
 * `NOBYPASSRLS` / `FORCE ROW LEVEL SECURITY` enforcement. Real PostgreSQL RLS
 * verification lives in `api/src/db/rls.postgres.test.ts`.
 */
export class InMemoryDevStore implements DataStore {
  private readonly profiles = new Map<string, BusinessProfile>();
  private readonly contacts = new Map<string, Contact>();
  private readonly invoices = new Map<string, Invoice>();
  private readonly payments = new Map<string, PaymentCacheRecord>();
  private readonly txSubmissions = new Map<string, TxSubmissionRecord>();

  async getProfile(userId: string): Promise<BusinessProfile | null> {
    return this.profiles.get(userId) ?? null;
  }

  async upsertProfile(
    userId: string,
    input: UpsertBusinessProfileInput,
  ): Promise<BusinessProfile> {
    const now = new Date().toISOString();
    const existing = this.profiles.get(userId);
    const record: BusinessProfile = {
      ownerUserId: userId,
      businessName: input.businessName,
      displayEmail: input.displayEmail ?? null,
      linkedWalletAddress: input.linkedWalletAddress ?? null,
      merchantIdHex: input.merchantIdHex ?? null,
      lastSyncedLedger: existing?.lastSyncedLedger ?? null,
      createdAt: existing?.createdAt ?? now,
      updatedAt: now,
    };
    this.profiles.set(userId, record);
    return { ...record };
  }

  async updateLastSyncedLedger(userId: string, ledger: number): Promise<void> {
    const existing = this.profiles.get(userId);
    if (!existing) return;
    existing.lastSyncedLedger = Math.max(existing.lastSyncedLedger ?? 0, ledger);
    existing.updatedAt = new Date().toISOString();
  }

  async listContacts(userId: string, filter?: ListContactsFilter): Promise<Contact[]> {
    let list = Array.from(this.contacts.values())
      .filter((c) => c.ownerUserId === userId)
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt));

    if (filter?.kind) {
      list = list.filter((c) => c.kind === filter.kind);
    }
    if (filter?.search && filter.search.trim().length > 0) {
      const q = filter.search.trim().toLowerCase();
      list = list.filter(
        (c) =>
          c.displayName.toLowerCase().includes(q) ||
          (c.email?.toLowerCase().includes(q) ?? false) ||
          (c.walletAddress?.toLowerCase().includes(q) ?? false) ||
          (c.merchantIdHex?.toLowerCase().includes(q) ?? false),
      );
    }
    return list.map((c) => ({ ...c }));
  }

  async getContact(userId: string, id: string): Promise<Contact | null> {
    const found = this.contacts.get(id);
    if (!found || found.ownerUserId !== userId) return null;
    return { ...found };
  }

  async createContact(userId: string, input: CreateContactInput): Promise<Contact> {
    const now = new Date().toISOString();
    const record: Contact = {
      id: globalThis.crypto.randomUUID(),
      ownerUserId: userId,
      kind: input.kind,
      displayName: input.displayName,
      email: input.email ?? null,
      walletAddress: input.walletAddress ?? null,
      merchantIdHex: input.merchantIdHex ?? null,
      notes: input.notes ?? null,
      createdAt: now,
      updatedAt: now,
    };
    this.contacts.set(record.id, record);
    return { ...record };
  }

  async updateContact(
    userId: string,
    id: string,
    patch: UpdateContactInput,
  ): Promise<Contact | null> {
    const existing = this.contacts.get(id);
    if (!existing || existing.ownerUserId !== userId) return null;

    const updated: Contact = {
      ...existing,
      kind: patch.kind ?? existing.kind,
      displayName: patch.displayName ?? existing.displayName,
      email: patch.email !== undefined ? patch.email : existing.email,
      walletAddress:
        patch.walletAddress !== undefined ? patch.walletAddress : existing.walletAddress,
      merchantIdHex:
        patch.merchantIdHex !== undefined ? patch.merchantIdHex : existing.merchantIdHex,
      notes: patch.notes !== undefined ? patch.notes : existing.notes,
      updatedAt: new Date().toISOString(),
    };
    this.contacts.set(id, updated);
    return { ...updated };
  }

  async deleteContact(userId: string, id: string): Promise<boolean> {
    const existing = this.contacts.get(id);
    if (!existing || existing.ownerUserId !== userId) return false;
    this.contacts.delete(id);
    return true;
  }

  async listInvoices(userId: string, filter?: ListInvoicesFilter): Promise<Invoice[]> {
    let list = Array.from(this.invoices.values())
      .filter((i) => i.ownerUserId === userId)
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt));

    if (filter?.status) {
      list = list.filter((i) => i.status === filter.status);
    }
    if (filter?.search && filter.search.trim().length > 0) {
      const q = filter.search.trim().toLowerCase();
      list = list.filter(
        (i) =>
          i.supplierInvoiceId.toLowerCase().includes(q) ||
          i.normalizedInvoiceId.toLowerCase().includes(q) ||
          i.supplierBusinessName.toLowerCase().includes(q) ||
          i.buyerAddress.toLowerCase().includes(q) ||
          i.requestId.toLowerCase().includes(q) ||
          (i.mandateIdHex?.toLowerCase().includes(q) ?? false),
      );
    }
    return list.map((i) => ({ ...i }));
  }

  async getInvoice(userId: string, id: string): Promise<Invoice | null> {
    const found = this.invoices.get(id);
    if (!found || found.ownerUserId !== userId) return null;
    return { ...found };
  }

  async createInvoice(userId: string, input: CreateInvoiceRecordInput): Promise<Invoice> {
    const now = new Date().toISOString();
    const record: Invoice = {
      id: globalThis.crypto.randomUUID(),
      ownerUserId: userId,
      requestId: input.requestId,
      contactId: input.contactId,
      merchantIdHex: input.merchantIdHex,
      supplierBusinessName: input.supplierBusinessName,
      supplierInvoiceId: input.supplierInvoiceId,
      normalizedInvoiceId: input.normalizedInvoiceId,
      invoiceKeyHex: input.invoiceKeyHex,
      invoiceDigestHex: input.invoiceDigestHex,
      buyerAddress: input.buyerAddress,
      expectedRecipient: input.expectedRecipient,
      routeVersion: input.routeVersion,
      assetContract: input.assetContract,
      amountAtomic: input.amountAtomic,
      memo: input.memo,
      internalNotes: input.internalNotes,
      expiresAt: input.expiresAt,
      status: input.status,
      mandateIdHex: null,
      createdAt: now,
      updatedAt: now,
    };
    this.invoices.set(record.id, record);
    return { ...record };
  }

  async updateInvoice(
    userId: string,
    id: string,
    patch: UpdateInvoiceRecordInput,
  ): Promise<Invoice | null> {
    const existing = this.invoices.get(id);
    if (!existing || existing.ownerUserId !== userId) return null;

    const updated: Invoice = {
      ...existing,
      contactId: patch.contactId !== undefined ? patch.contactId : existing.contactId,
      supplierBusinessName: patch.supplierBusinessName ?? existing.supplierBusinessName,
      supplierInvoiceId: patch.supplierInvoiceId ?? existing.supplierInvoiceId,
      normalizedInvoiceId: patch.normalizedInvoiceId ?? existing.normalizedInvoiceId,
      invoiceKeyHex: patch.invoiceKeyHex ?? existing.invoiceKeyHex,
      invoiceDigestHex: patch.invoiceDigestHex ?? existing.invoiceDigestHex,
      buyerAddress: patch.buyerAddress ?? existing.buyerAddress,
      expectedRecipient: patch.expectedRecipient ?? existing.expectedRecipient,
      routeVersion: patch.routeVersion ?? existing.routeVersion,
      amountAtomic: patch.amountAtomic ?? existing.amountAtomic,
      memo: patch.memo !== undefined ? patch.memo : existing.memo,
      internalNotes:
        patch.internalNotes !== undefined ? patch.internalNotes : existing.internalNotes,
      expiresAt: patch.expiresAt ?? existing.expiresAt,
      status: patch.status ?? existing.status,
      updatedAt: new Date().toISOString(),
    };
    this.invoices.set(id, updated);
    return { ...updated };
  }

  async deleteDraftInvoice(
    userId: string,
    id: string,
  ): Promise<'deleted' | 'not_found' | 'not_draft'> {
    const existing = this.invoices.get(id);
    if (!existing || existing.ownerUserId !== userId) return 'not_found';
    if (existing.status !== 'draft') return 'not_draft';
    this.invoices.delete(id);
    return 'deleted';
  }

  async getPublicPaymentRequest(requestId: string): Promise<PublicPaymentRequest | null> {
    for (const inv of this.invoices.values()) {
      if (inv.requestId === requestId && inv.status !== 'draft') {
        return {
          request_id: inv.requestId,
          merchant_id_hex: inv.merchantIdHex,
          supplier_business_name: inv.supplierBusinessName,
          supplier_invoice_id: inv.supplierInvoiceId,
          invoice_key_hex: inv.invoiceKeyHex,
          invoice_digest_hex: inv.invoiceDigestHex,
          buyer_address: inv.buyerAddress,
          expected_recipient: inv.expectedRecipient,
          asset_contract: inv.assetContract,
          amount_atomic: inv.amountAtomic,
          memo: inv.memo,
          expires_at: inv.expiresAt,
          status: inv.status,
          mandate_id_hex: inv.mandateIdHex,
        };
      }
    }
    return null;
  }

  async upsertPaymentCache(input: UpsertPaymentCacheInput): Promise<PaymentCacheRecord> {
    const now = new Date().toISOString();
    const existing = this.payments.get(input.mandateIdHex);
    const record: PaymentCacheRecord = {
      mandateIdHex: input.mandateIdHex,
      merchantIdHex: input.merchantIdHex,
      buyerAddress: input.buyerAddress,
      recipientAddress: input.recipientAddress,
      assetContract: input.assetContract,
      amountAtomic: input.amountAtomic,
      routeVersion: input.routeVersion,
      invoiceKeyHex: input.invoiceKeyHex,
      invoiceDigestHex: input.invoiceDigestHex,
      onchainStatus: input.onchainStatus,
      txHash: input.txHash ?? existing?.txHash ?? null,
      txState:
        existing?.txState === 'verified_settlement' ? 'verified_settlement' : input.txState,
      createdLedger: input.createdLedger ?? existing?.createdLedger ?? null,
      settledLedger: input.settledLedger ?? existing?.settledLedger ?? null,
      settledAt: input.settledAt ?? existing?.settledAt ?? null,
      verifiedAt: input.verifiedAt ?? now,
      updatedAt: now,
    };
    this.payments.set(record.mandateIdHex, record);
    return { ...record };
  }

  async listOwnerPayments(
    userId: string,
    filter?: ListPaymentsFilter,
  ): Promise<PaymentCacheRecord[]> {
    const profile = this.profiles.get(userId);
    const ownerInvoices = Array.from(this.invoices.values()).filter(
      (i) => i.ownerUserId === userId,
    );

    let list = Array.from(this.payments.values()).filter((pc) => {
      if (profile?.merchantIdHex && profile.merchantIdHex === pc.merchantIdHex) return true;
      if (
        profile?.linkedWalletAddress &&
        (profile.linkedWalletAddress === pc.buyerAddress ||
          profile.linkedWalletAddress === pc.recipientAddress)
      ) {
        return true;
      }
      return ownerInvoices.some(
        (inv) =>
          inv.mandateIdHex === pc.mandateIdHex ||
          (inv.merchantIdHex === pc.merchantIdHex && inv.invoiceKeyHex === pc.invoiceKeyHex),
      );
    });

    list.sort((a, b) => {
      const ledgerDiff = (b.settledLedger ?? -1) - (a.settledLedger ?? -1);
      return ledgerDiff !== 0 ? ledgerDiff : b.updatedAt.localeCompare(a.updatedAt);
    });

    if (filter?.txState) {
      list = list.filter((p) => p.txState === filter.txState);
    }
    if (filter?.search && filter.search.trim().length > 0) {
      const q = filter.search.trim().toLowerCase();
      list = list.filter(
        (p) =>
          p.mandateIdHex.toLowerCase().includes(q) ||
          p.merchantIdHex.toLowerCase().includes(q) ||
          p.buyerAddress.toLowerCase().includes(q) ||
          p.recipientAddress.toLowerCase().includes(q) ||
          (p.txHash?.toLowerCase().includes(q) ?? false),
      );
    }
    list = filterPaymentsByDateRange(list, filter);
    return list.map((p) => ({ ...p }));
  }

  async getPaymentByMandateId(mandateIdHex: string): Promise<PaymentCacheRecord | null> {
    const found = this.payments.get(mandateIdHex);
    return found ? { ...found } : null;
  }

  async recordTxSubmission(input: UpsertTxSubmissionInput): Promise<TxSubmissionRecord | null> {
    const now = new Date().toISOString();
    let resolvedInvoiceId = input.invoiceId ?? null;

    if (!input.ownerUserId) {
      if (!input.requestId) return null;
      const target = Array.from(this.invoices.values()).find(
        (i) => i.requestId === input.requestId && i.status !== 'draft',
      );
      if (!target) return null;
      resolvedInvoiceId = target.id;
    }

    const existing = this.txSubmissions.get(input.txHash);
    if (existing && existing.ownerUserId !== input.ownerUserId) {
      return null;
    }

    const record: TxSubmissionRecord = {
      txHash: input.txHash,
      ownerUserId: input.ownerUserId,
      invoiceId: resolvedInvoiceId ?? existing?.invoiceId ?? null,
      requestId: input.requestId ?? existing?.requestId ?? null,
      mandateIdHex: input.mandateIdHex ?? existing?.mandateIdHex ?? null,
      action: input.action,
      txState: input.txState,
      ledger: input.ledger ?? existing?.ledger ?? null,
      errorCode: input.errorCode ?? null,
      errorMessage: input.errorMessage ?? null,
      createdAt: existing?.createdAt ?? now,
      verifiedAt: input.verifiedAt ?? existing?.verifiedAt ?? null,
    };
    this.txSubmissions.set(record.txHash, record);
    return { ...record };
  }

  async listOwnerTxSubmissions(userId: string): Promise<TxSubmissionRecord[]> {
    return Array.from(this.txSubmissions.values())
      .filter((t) => t.ownerUserId === userId)
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
      .slice(0, 100)
      .map((t) => ({ ...t }));
  }

  async applyVerifiedInvoiceSync(
    input: ApplyVerifiedInvoiceSyncInput,
  ): Promise<ApplyVerifiedInvoiceSyncResult> {
    for (const inv of this.invoices.values()) {
      if (inv.status === 'draft') continue;
      if (input.requestId && inv.requestId !== input.requestId) continue;
      if (!input.requestId && input.ownerUserId && inv.ownerUserId !== input.ownerUserId) {
        continue;
      }
      if (inv.merchantIdHex !== input.merchantIdHex) continue;
      if (inv.invoiceKeyHex !== input.invoiceKeyHex) continue;
      if (inv.mandateIdHex !== null && inv.mandateIdHex !== input.mandateIdHex) continue;

      inv.status = input.newStatus;
      inv.mandateIdHex = input.mandateIdHex;
      inv.updatedAt = new Date().toISOString();
      return {
        matched: true,
        invoiceId: inv.id,
        updatedStatus: inv.status,
      };
    }

    return { matched: false, invoiceId: null, updatedStatus: null };
  }

  async getDashboardSummary(userId: string): Promise<DashboardSummary> {
    const profile = await this.getProfile(userId);
    const contacts = await this.listContacts(userId);
    const invoices = await this.listInvoices(userId);
    const payments = await this.listOwnerPayments(userId);
    return buildDashboardSummary(profile, contacts.length, invoices, payments);
  }
}

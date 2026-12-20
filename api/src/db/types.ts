export type ContactKind = 'supplier' | 'buyer';

export type InvoiceStatus =
  | 'draft'
  | 'sent'
  | 'approved'
  | 'settled'
  | 'outdated_route'
  | 'expired'
  | 'cancelled';

export type TxState =
  | 'submitted'
  | 'pending_confirmation'
  | 'verified_settlement'
  | 'unknown';

export type OnChainMandateStatus = 'Active' | 'Settled' | 'Cancelled' | 'Expired';

export interface BusinessProfile {
  ownerUserId: string;
  businessName: string;
  displayEmail: string | null;
  linkedWalletAddress: string | null;
  merchantIdHex: string | null;
  lastSyncedLedger: number | null;
  createdAt: string;
  updatedAt: string;
}

export interface UpsertBusinessProfileInput {
  businessName: string;
  displayEmail?: string | null;
  linkedWalletAddress?: string | null;
  merchantIdHex?: string | null;
}

export interface Contact {
  id: string;
  ownerUserId: string;
  kind: ContactKind;
  displayName: string;
  email: string | null;
  walletAddress: string | null;
  merchantIdHex: string | null;
  notes: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface CreateContactInput {
  kind: ContactKind;
  displayName: string;
  email?: string | null;
  walletAddress?: string | null;
  merchantIdHex?: string | null;
  notes?: string | null;
}

export interface UpdateContactInput {
  kind?: ContactKind;
  displayName?: string;
  email?: string | null;
  walletAddress?: string | null;
  merchantIdHex?: string | null;
  notes?: string | null;
}

export interface Invoice {
  id: string;
  ownerUserId: string;
  requestId: string;
  contactId: string | null;
  merchantIdHex: string;
  supplierBusinessName: string;
  supplierInvoiceId: string;
  normalizedInvoiceId: string;
  invoiceKeyHex: string;
  invoiceDigestHex: string;
  buyerAddress: string;
  expectedRecipient: string;
  routeVersion: number;
  assetContract: string;
  amountAtomic: string;
  memo: string | null;
  internalNotes: string | null;
  expiresAt: number;
  status: InvoiceStatus;
  mandateIdHex: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface CreateInvoiceRecordInput {
  requestId: string;
  contactId: string | null;
  merchantIdHex: string;
  supplierBusinessName: string;
  supplierInvoiceId: string;
  normalizedInvoiceId: string;
  invoiceKeyHex: string;
  invoiceDigestHex: string;
  buyerAddress: string;
  expectedRecipient: string;
  routeVersion: number;
  assetContract: string;
  amountAtomic: string;
  memo: string | null;
  internalNotes: string | null;
  expiresAt: number;
  status: 'draft' | 'sent';
}

export interface UpdateInvoiceRecordInput {
  contactId?: string | null;
  supplierBusinessName?: string;
  supplierInvoiceId?: string;
  normalizedInvoiceId?: string;
  invoiceKeyHex?: string;
  invoiceDigestHex?: string;
  buyerAddress?: string;
  expectedRecipient?: string;
  routeVersion?: number;
  amountAtomic?: string;
  memo?: string | null;
  internalNotes?: string | null;
  expiresAt?: number;
  status?: InvoiceStatus;
}

/**
 * Exact 14 public fields permitted on `GET /api/public/pay/:requestId` for
 * non-draft invoices (`HACK-04`). Never add private owner fields here.
 */
export interface PublicPaymentRequest {
  request_id: string;
  merchant_id_hex: string;
  supplier_business_name: string;
  supplier_invoice_id: string;
  invoice_key_hex: string;
  invoice_digest_hex: string;
  buyer_address: string;
  expected_recipient: string;
  asset_contract: string;
  amount_atomic: string;
  memo: string | null;
  expires_at: number;
  status: Exclude<InvoiceStatus, 'draft'>;
  mandate_id_hex: string | null;
}

export interface PaymentCacheRecord {
  mandateIdHex: string;
  merchantIdHex: string;
  buyerAddress: string;
  recipientAddress: string;
  assetContract: string;
  amountAtomic: string;
  routeVersion: number;
  invoiceKeyHex: string;
  invoiceDigestHex: string;
  onchainStatus: OnChainMandateStatus;
  txHash: string | null;
  txState: TxState;
  createdLedger: number | null;
  settledLedger: number | null;
  settledAt: number | null;
  verifiedAt: string;
  updatedAt: string;
}

export interface UpsertPaymentCacheInput {
  mandateIdHex: string;
  merchantIdHex: string;
  buyerAddress: string;
  recipientAddress: string;
  assetContract: string;
  amountAtomic: string;
  routeVersion: number;
  invoiceKeyHex: string;
  invoiceDigestHex: string;
  onchainStatus: OnChainMandateStatus;
  txHash: string | null;
  txState: TxState;
  createdLedger: number | null;
  settledLedger: number | null;
  settledAt: number | null;
  verifiedAt?: string;
}

export interface TxSubmissionRecord {
  txHash: string;
  ownerUserId: string | null;
  invoiceId: string | null;
  requestId: string | null;
  mandateIdHex: string | null;
  action: string;
  txState: TxState;
  ledger: number | null;
  errorCode: string | null;
  errorMessage: string | null;
  createdAt: string;
  verifiedAt: string | null;
}

export interface UpsertTxSubmissionInput {
  txHash: string;
  ownerUserId: string | null;
  invoiceId?: string | null;
  requestId?: string | null;
  mandateIdHex?: string | null;
  action: string;
  txState: TxState;
  ledger?: number | null;
  errorCode?: string | null;
  errorMessage?: string | null;
  verifiedAt?: string | null;
}

export interface ApplyVerifiedInvoiceSyncInput {
  requestId?: string | null;
  ownerUserId?: string | null;
  merchantIdHex: string;
  invoiceKeyHex: string;
  mandateIdHex: string;
  newStatus: Exclude<InvoiceStatus, 'draft' | 'sent'>;
}

export interface ApplyVerifiedInvoiceSyncResult {
  matched: boolean;
  invoiceId: string | null;
  updatedStatus: InvoiceStatus | null;
}

export interface DashboardSummary {
  profile: BusinessProfile | null;
  profileConfigured: boolean;
  linkedWalletAddress: string | null;
  merchantIdHex: string | null;
  lastSyncedLedger: number | null;
  totalInvoices: number;
  openInvoices: number;
  settledInvoices: number;
  verifiedSettlements: number;
  pendingConfirmations: number;
  counts: {
    contacts: number;
    draftInvoices: number;
    sentInvoices: number;
    approvedInvoices: number;
    settledInvoices: number;
    outdatedRouteInvoices: number;
    verifiedPayments: number;
    pendingPayments: number;
  };
  totals: {
    verifiedSettledAtomic: string;
    pendingApprovedAtomic: string;
  };
  recentInvoices: Invoice[];
  recentPayments: PaymentCacheRecord[];
}

export interface ListContactsFilter {
  kind?: ContactKind;
  search?: string;
}

export interface ListInvoicesFilter {
  status?: InvoiceStatus;
  search?: string;
}

export interface ListPaymentsFilter {
  txState?: TxState;
  search?: string;
  from?: string;
  to?: string;
}

export interface DataStore {
  getProfile(userId: string): Promise<BusinessProfile | null>;
  upsertProfile(userId: string, input: UpsertBusinessProfileInput): Promise<BusinessProfile>;
  updateLastSyncedLedger(userId: string, ledger: number): Promise<void>;

  listContacts(userId: string, filter?: ListContactsFilter): Promise<Contact[]>;
  getContact(userId: string, id: string): Promise<Contact | null>;
  createContact(userId: string, input: CreateContactInput): Promise<Contact>;
  updateContact(userId: string, id: string, patch: UpdateContactInput): Promise<Contact | null>;
  deleteContact(userId: string, id: string): Promise<boolean>;

  listInvoices(userId: string, filter?: ListInvoicesFilter): Promise<Invoice[]>;
  getInvoice(userId: string, id: string): Promise<Invoice | null>;
  createInvoice(userId: string, input: CreateInvoiceRecordInput): Promise<Invoice>;
  updateInvoice(userId: string, id: string, patch: UpdateInvoiceRecordInput): Promise<Invoice | null>;
  deleteDraftInvoice(userId: string, id: string): Promise<'deleted' | 'not_found' | 'not_draft'>;

  getPublicPaymentRequest(requestId: string): Promise<PublicPaymentRequest | null>;

  upsertPaymentCache(input: UpsertPaymentCacheInput): Promise<PaymentCacheRecord>;
  listOwnerPayments(userId: string, filter?: ListPaymentsFilter): Promise<PaymentCacheRecord[]>;
  getPaymentByMandateId(mandateIdHex: string): Promise<PaymentCacheRecord | null>;

  recordTxSubmission(input: UpsertTxSubmissionInput): Promise<TxSubmissionRecord | null>;
  listOwnerTxSubmissions(userId: string): Promise<TxSubmissionRecord[]>;

  applyVerifiedInvoiceSync(
    input: ApplyVerifiedInvoiceSyncInput,
  ): Promise<ApplyVerifiedInvoiceSyncResult>;

  getDashboardSummary(userId: string): Promise<DashboardSummary>;
}

export type TxState =
  | 'submitted'
  | 'pending_confirmation'
  | 'verified_settlement'
  | 'unknown';

export type InvoiceStatus =
  | 'draft'
  | 'sent'
  | 'approved'
  | 'settled'
  | 'outdated_route'
  | 'expired'
  | 'cancelled';

export type ContactKind = 'supplier' | 'buyer';

export interface HealthResponse {
  readonly ok: boolean;
  readonly service?: string;
  readonly timestamp?: string;
}

export interface BusinessProfile {
  readonly ownerUserId: string;
  readonly businessName: string;
  readonly displayEmail?: string | null;
  readonly linkedWalletAddress: string | null;
  readonly merchantIdHex: string | null;
  readonly lastSyncedLedger: number | null;
  readonly createdAt: string;
  readonly updatedAt: string;
}

export interface UpsertProfileInput {
  readonly businessName: string;
  readonly linkedWalletAddress?: string | null;
  readonly merchantIdHex?: string | null;
}

export interface Contact {
  readonly id: string;
  readonly kind: ContactKind;
  readonly displayName: string;
  readonly email: string | null;
  readonly walletAddress: string | null;
  readonly merchantIdHex: string | null;
  readonly notes: string | null;
  readonly createdAt: string;
  readonly updatedAt: string;
}

export interface CreateContactInput {
  readonly kind: ContactKind;
  readonly displayName: string;
  readonly email?: string | null;
  readonly walletAddress?: string | null;
  readonly merchantIdHex?: string | null;
  readonly notes?: string | null;
}

export interface UpdateContactInput {
  readonly kind?: ContactKind;
  readonly displayName?: string;
  readonly email?: string | null;
  readonly walletAddress?: string | null;
  readonly merchantIdHex?: string | null;
  readonly notes?: string | null;
}

export interface InvoiceRecord {
  readonly id: string;
  readonly requestId: string;
  readonly contactId: string | null;
  readonly merchantIdHex: string;
  readonly supplierInvoiceId: string;
  readonly normalizedInvoiceId: string;
  readonly invoiceKeyHex: string;
  readonly invoiceDigestHex: string;
  readonly buyerAddress: string;
  readonly expectedRecipient: string;
  readonly assetContract: string;
  readonly amountAtomic: string;
  readonly memo: string | null;
  readonly expiresAt: number;
  readonly status: InvoiceStatus;
  readonly mandateIdHex: string | null;
  readonly createdAt: string;
  readonly updatedAt: string;
}

export interface CreateInvoiceInput {
  readonly contactId?: string | null;
  readonly merchantIdHex: string;
  readonly supplierInvoiceId: string;
  readonly buyerAddress: string;
  readonly expectedRecipient: string;
  readonly assetContract: string;
  readonly amountAtomic: string;
  readonly memo?: string | null;
  readonly expiresAt: number;
  readonly status?: 'draft' | 'sent';
}

export interface UpdateInvoiceInput {
  readonly contactId?: string | null;
  readonly buyerAddress?: string;
  readonly expectedRecipient?: string;
  readonly amountAtomic?: string;
  readonly memo?: string | null;
  readonly expiresAt?: number;
  readonly status?: InvoiceStatus;
}

export interface InvoiceListQuery {
  readonly status?: InvoiceStatus | '';
  readonly q?: string;
}

/**
 * Exact 14 public fields permitted for non-draft `/pay/:requestId` reads (HACK-04).
 */
export interface PublicPaymentRequest {
  readonly requestId: string;
  readonly merchantIdHex: string;
  readonly supplierBusinessName: string;
  readonly supplierInvoiceId: string;
  readonly invoiceKeyHex: string;
  readonly invoiceDigestHex: string;
  readonly buyerAddress: string;
  readonly expectedRecipient: string;
  readonly assetContract: string;
  readonly amountAtomic: string;
  readonly memo: string | null;
  readonly expiresAt: number;
  readonly status: Exclude<InvoiceStatus, 'draft'>;
  readonly mandateIdHex: string | null;
}

export interface PaymentCacheRecord {
  readonly mandateIdHex: string;
  readonly merchantIdHex: string;
  readonly buyerAddress: string;
  readonly recipientAddress: string;
  readonly assetContract: string;
  readonly amountAtomic: string;
  readonly routeVersion?: number | null;
  readonly invoiceKeyHex?: string;
  readonly invoiceDigestHex?: string;
  readonly txHash: string | null;
  readonly onchainStatus: string;
  readonly txState: TxState;
  readonly createdLedger: number | null;
  readonly settledLedger: number | null;
  readonly settledAt?: number | null;
  readonly verifiedAt: string;
  readonly updatedAt?: string;
}

export interface PaymentListQuery {
  readonly status?: TxState | '';
  readonly q?: string;
  readonly from?: string;
  readonly to?: string;
}

export interface DashboardSummary {
  readonly profile: BusinessProfile | null;
  readonly profileConfigured?: boolean;
  readonly linkedWalletAddress?: string | null;
  readonly merchantIdHex?: string | null;
  readonly totalInvoices: number;
  readonly openInvoices: number;
  readonly settledInvoices: number;
  readonly verifiedSettlements: number;
  readonly pendingConfirmations: number;
  readonly counts?: {
    readonly contacts: number;
    readonly draftInvoices: number;
    readonly sentInvoices: number;
    readonly approvedInvoices: number;
    readonly settledInvoices: number;
    readonly outdatedRouteInvoices: number;
    readonly verifiedPayments: number;
    readonly pendingPayments: number;
  };
  readonly totals?: {
    readonly verifiedSettledAtomic: string;
    readonly pendingApprovedAtomic: string;
  };
  readonly recentInvoices?: readonly InvoiceRecord[];
  readonly recentPayments: readonly PaymentCacheRecord[];
  readonly lastSyncedLedger: number | null;
}

export interface SyncTxRequest {
  readonly txHash: string;
  readonly requestId?: string;
  readonly action?: string;
}

export interface SyncTxResult {
  readonly txHash: string;
  readonly txState: TxState;
  readonly mandateIdHex?: string | null;
  readonly onchainStatus?: string | null;
  readonly settledLedger?: number | null;
  readonly invoiceUpdated: boolean;
}

export interface SyncRefreshRequest {
  readonly cursor?: string;
}

export interface SyncRefreshResult {
  readonly syncedCount: number;
  readonly lastSyncedLedger: number | null;
  readonly nextCursor: string | null;
  readonly gapDetected: boolean;
  readonly oldestLedger: number;
  readonly latestLedger?: number;
  readonly retentionNotice: string;
}

export type ApiDataSource = 'api' | 'local-dev-fixture';

export interface RouteSealApiClient {
  readonly dataSource: ApiDataSource;
  readonly isLocalPreview: boolean;
  getHealth(): Promise<HealthResponse>;
  getProfile(): Promise<BusinessProfile | null>;
  upsertProfile(input: UpsertProfileInput): Promise<BusinessProfile>;
  listContacts(): Promise<Contact[]>;
  createContact(input: CreateContactInput): Promise<Contact>;
  updateContact(id: string, input: UpdateContactInput): Promise<Contact>;
  deleteContact(id: string): Promise<void>;
  listInvoices(query?: InvoiceListQuery): Promise<InvoiceRecord[]>;
  createInvoice(input: CreateInvoiceInput): Promise<InvoiceRecord>;
  getInvoice(id: string): Promise<InvoiceRecord>;
  updateInvoice(id: string, input: UpdateInvoiceInput): Promise<InvoiceRecord>;
  deleteInvoice(id: string): Promise<void>;
  getPublicPayRequest(requestId: string): Promise<PublicPaymentRequest>;
  listPayments(query?: PaymentListQuery): Promise<PaymentCacheRecord[]>;
  getDashboard(): Promise<DashboardSummary>;
  syncTx(input: SyncTxRequest): Promise<SyncTxResult>;
  syncRefresh(input?: SyncRefreshRequest): Promise<SyncRefreshResult>;
}

import type { AuthMode } from '../auth/index.ts';
import { createLocalDevFixtureApiClient } from './devFixtureStore.ts';
import type {
  BusinessProfile,
  Contact,
  CreateContactInput,
  CreateInvoiceInput,
  DashboardSummary,
  HealthResponse,
  InvoiceListQuery,
  InvoiceRecord,
  PaymentCacheRecord,
  PaymentListQuery,
  PublicPaymentRequest,
  RouteSealApiClient,
  SyncRefreshRequest,
  SyncRefreshResult,
  SyncTxRequest,
  SyncTxResult,
  UpdateContactInput,
  UpdateInvoiceInput,
  UpsertProfileInput,
} from './types.ts';

export class ApiClientError extends Error {
  readonly status: number;
  readonly code: string;
  readonly requestId?: string;

  constructor(status: number, code: string, message: string, requestId?: string) {
    super(message);
    this.name = 'ApiClientError';
    this.status = status;
    this.code = code;
    this.requestId = requestId;
  }
}

export interface CreateApiClientOptions {
  readonly baseUrl?: string;
  readonly mode?: AuthMode;
  readonly isDev?: boolean;
  readonly getAccessToken?: () => Promise<string | null>;
  readonly onUnauthorized?: () => void;
  readonly fetchFn?: typeof fetch;
}

function readViteEnv(key: string): string | undefined {
  const metaEnv = (import.meta as unknown as { env?: Record<string, unknown> }).env;
  const val = metaEnv?.[key];
  return typeof val === 'string' && val.trim().length > 0 ? val.trim() : undefined;
}

function readIsDev(): boolean {
  const metaEnv = (import.meta as unknown as { env?: Record<string, unknown> }).env;
  return metaEnv?.DEV === true;
}

function buildQuery(params: Record<string, string | undefined>): string {
  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined && value.length > 0) {
      search.set(key, value);
    }
  }
  const encoded = search.toString();
  return encoded.length > 0 ? `?${encoded}` : '';
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function unwrapHealthResponse(raw: unknown): HealthResponse {
  if (!isRecord(raw)) {
    return { ok: false };
  }
  const ok =
    typeof raw.ok === 'boolean' ? raw.ok : typeof raw.status === 'string' && raw.status === 'ok';
  return {
    ok,
    ...(typeof raw.service === 'string' ? { service: raw.service } : {}),
    ...(typeof raw.timestamp === 'string' ? { timestamp: raw.timestamp } : {}),
  };
}

function unwrapProfileResponse(raw: unknown): BusinessProfile | null {
  if (raw === null || raw === undefined) return null;
  if (isRecord(raw) && 'profile' in raw) {
    return (raw.profile as BusinessProfile | null) ?? null;
  }
  return raw as BusinessProfile;
}

function unwrapArrayField<T>(raw: unknown, key: string): T[] {
  if (Array.isArray(raw)) return raw as T[];
  if (isRecord(raw) && Array.isArray(raw[key])) {
    return raw[key] as T[];
  }
  return [];
}

function unwrapItemField<T>(raw: unknown, key: string): T {
  if (isRecord(raw) && key in raw && raw[key] !== undefined) {
    return raw[key] as T;
  }
  return raw as T;
}

function normalizePublicPayRequestDto(raw: unknown): PublicPaymentRequest {
  const rec = isRecord(raw) ? raw : {};
  const str = (camel: string, snake: string): string => {
    const val = rec[camel] ?? rec[snake];
    return typeof val === 'string' ? val : '';
  };
  const nullableStr = (camel: string, snake: string): string | null => {
    const val = rec[camel] ?? rec[snake];
    return typeof val === 'string' && val.length > 0 ? val : null;
  };
  const rawExpires = rec.expiresAt ?? rec.expires_at;
  const expiresAt = typeof rawExpires === 'number' ? rawExpires : Number(rawExpires ?? 0);

  return {
    requestId: str('requestId', 'request_id'),
    merchantIdHex: str('merchantIdHex', 'merchant_id_hex').toLowerCase(),
    supplierBusinessName: str('supplierBusinessName', 'supplier_business_name'),
    supplierInvoiceId: str('supplierInvoiceId', 'supplier_invoice_id'),
    invoiceKeyHex: str('invoiceKeyHex', 'invoice_key_hex').toLowerCase(),
    invoiceDigestHex: str('invoiceDigestHex', 'invoice_digest_hex').toLowerCase(),
    buyerAddress: str('buyerAddress', 'buyer_address'),
    expectedRecipient: str('expectedRecipient', 'expected_recipient'),
    assetContract: str('assetContract', 'asset_contract'),
    amountAtomic: String(rec.amountAtomic ?? rec.amount_atomic ?? ''),
    memo: nullableStr('memo', 'memo'),
    expiresAt,
    status: (str('status', 'status') || 'sent') as PublicPaymentRequest['status'],
    mandateIdHex: nullableStr('mandateIdHex', 'mandate_id_hex'),
  };
}

function unwrapDashboardResponse(raw: unknown): DashboardSummary {
  const source = isRecord(raw) && isRecord(raw.summary) ? raw.summary : isRecord(raw) ? raw : {};
  const counts = isRecord(source.counts) ? source.counts : null;

  const num = (val: unknown, fallback = 0): number =>
    typeof val === 'number' && Number.isFinite(val) ? val : fallback;

  const draftInvoices = counts ? num(counts.draftInvoices) : 0;
  const sentInvoices = counts ? num(counts.sentInvoices) : 0;
  const approvedInvoices = counts ? num(counts.approvedInvoices) : 0;
  const settledInvoices =
    typeof source.settledInvoices === 'number'
      ? source.settledInvoices
      : counts
        ? num(counts.settledInvoices)
        : 0;
  const outdatedRouteInvoices = counts ? num(counts.outdatedRouteInvoices) : 0;

  const totalInvoices =
    typeof source.totalInvoices === 'number'
      ? source.totalInvoices
      : draftInvoices + sentInvoices + approvedInvoices + settledInvoices + outdatedRouteInvoices;

  const openInvoices =
    typeof source.openInvoices === 'number'
      ? source.openInvoices
      : sentInvoices + approvedInvoices;

  const verifiedSettlements =
    typeof source.verifiedSettlements === 'number'
      ? source.verifiedSettlements
      : counts
        ? num(counts.verifiedPayments)
        : 0;

  const pendingConfirmations =
    typeof source.pendingConfirmations === 'number'
      ? source.pendingConfirmations
      : counts
        ? num(counts.pendingPayments)
        : 0;

  const recentPayments = Array.isArray(source.recentPayments)
    ? (source.recentPayments as PaymentCacheRecord[])
    : [];

  return {
    profile: (source.profile as BusinessProfile | null | undefined) ?? null,
    ...(typeof source.profileConfigured === 'boolean'
      ? { profileConfigured: source.profileConfigured }
      : {}),
    ...(source.linkedWalletAddress !== undefined
      ? { linkedWalletAddress: source.linkedWalletAddress as string | null }
      : {}),
    ...(source.merchantIdHex !== undefined
      ? { merchantIdHex: source.merchantIdHex as string | null }
      : {}),
    totalInvoices,
    openInvoices,
    settledInvoices,
    verifiedSettlements,
    pendingConfirmations,
    ...(counts ? { counts: counts as DashboardSummary['counts'] } : {}),
    ...(isRecord(source.totals) ? { totals: source.totals as DashboardSummary['totals'] } : {}),
    ...(Array.isArray(source.recentInvoices)
      ? { recentInvoices: source.recentInvoices as InvoiceRecord[] }
      : {}),
    recentPayments,
    lastSyncedLedger:
      typeof source.lastSyncedLedger === 'number' ? source.lastSyncedLedger : null,
  };
}

function normalizeSyncTxResult(raw: unknown): SyncTxResult {
  const rec = isRecord(raw) ? raw : {};
  const payment = isRecord(rec.payment) ? rec.payment : null;
  const settledLedger =
    typeof rec.settledLedger === 'number'
      ? rec.settledLedger
      : typeof payment?.settledLedger === 'number'
        ? payment.settledLedger
        : typeof rec.ledger === 'number' && rec.txState === 'verified_settlement'
          ? rec.ledger
          : null;

  return {
    txHash: typeof rec.txHash === 'string' ? rec.txHash : '',
    txState: (typeof rec.txState === 'string' ? rec.txState : 'unknown') as SyncTxResult['txState'],
    mandateIdHex: typeof rec.mandateIdHex === 'string' ? rec.mandateIdHex : null,
    onchainStatus: typeof rec.onchainStatus === 'string' ? rec.onchainStatus : null,
    settledLedger,
    invoiceUpdated: Boolean(rec.invoiceUpdated),
  };
}

async function parseErrorResponse(response: Response): Promise<ApiClientError> {
  let code = `HTTP_${response.status}`;
  let message = `API request failed (${response.status}).`;
  let requestId: string | undefined;
  try {
    const body = (await response.json()) as Record<string, unknown>;
    if (isRecord(body.error)) {
      if (typeof body.error.code === 'string' && body.error.code.length > 0) {
        code = body.error.code;
      }
      if (typeof body.error.message === 'string' && body.error.message.length > 0) {
        message = body.error.message;
      }
      if (typeof body.error.requestId === 'string' && body.error.requestId.length > 0) {
        requestId = body.error.requestId;
      }
    } else {
      if (typeof body.code === 'string' && body.code.length > 0) code = body.code;
      if (typeof body.error === 'string' && body.error.length > 0) message = body.error;
      if (typeof body.message === 'string' && body.message.length > 0) message = body.message;
    }
  } catch {
    // Ignore non-JSON error bodies
  }
  if (response.status === 401 && code === 'HTTP_401') {
    code = 'UNAUTHORIZED';
  }
  return new ApiClientError(response.status, code, message, requestId);
}

/**
 * Creates the typed Track A API client.
 *
 * Security invariants:
 * - Production builds (`!isDev`) ALWAYS call real `/api/*` endpoints and NEVER return dev fixtures.
 * - Authenticated routes attach `Authorization: Bearer <token>` and trigger `onUnauthorized` on `401`.
 */
export function createApiClient(options: CreateApiClientOptions = {}): RouteSealApiClient {
  const isDev = options.isDev ?? readIsDev();
  if (isDev && options.mode === 'local-dev-preview') {
    return createLocalDevFixtureApiClient();
  }

  const rawBaseUrl = options.baseUrl ?? readViteEnv('VITE_API_BASE_URL') ?? '';
  const baseUrl = rawBaseUrl.replace(/\/+$/, '');
  const fetchFn = options.fetchFn ?? globalThis.fetch.bind(globalThis);

  const request = async <T>(
    path: string,
    init: RequestInit = {},
    { auth = true, optionalAuth = false }: { auth?: boolean; optionalAuth?: boolean } = {},
  ): Promise<T> => {
    const headers = new Headers(init.headers);
    if (init.body !== undefined && !headers.has('Content-Type')) {
      headers.set('Content-Type', 'application/json');
    }

    if (auth || optionalAuth) {
      const token = options.getAccessToken ? await options.getAccessToken() : null;
      if (token) {
        headers.set('Authorization', `Bearer ${token}`);
      } else if (auth) {
        options.onUnauthorized?.();
        throw new ApiClientError(401, 'UNAUTHORIZED', 'Website session expired. Please sign in.');
      }
    }

    const response = await fetchFn(`${baseUrl}${path}`, {
      ...init,
      headers,
    });

    if (response.status === 401) {
      options.onUnauthorized?.();
      throw await parseErrorResponse(response);
    }

    if (!response.ok) {
      throw await parseErrorResponse(response);
    }

    if (response.status === 204) {
      return undefined as T;
    }

    return (await response.json()) as T;
  };

  return {
    dataSource: 'api',
    isLocalPreview: false,

    async getHealth() {
      const raw = await request<unknown>('/api/health', { method: 'GET' }, { auth: false });
      return unwrapHealthResponse(raw);
    },

    async getProfile() {
      const raw = await request<unknown>('/api/profile', { method: 'GET' });
      return unwrapProfileResponse(raw);
    },

    async upsertProfile(input: UpsertProfileInput) {
      const raw = await request<unknown>('/api/profile', {
        method: 'PUT',
        body: JSON.stringify(input),
      });
      return unwrapItemField<BusinessProfile>(raw, 'profile');
    },

    async listContacts() {
      const raw = await request<unknown>('/api/contacts', { method: 'GET' });
      return unwrapArrayField<Contact>(raw, 'contacts');
    },

    async createContact(input: CreateContactInput) {
      const raw = await request<unknown>('/api/contacts', {
        method: 'POST',
        body: JSON.stringify(input),
      });
      return unwrapItemField<Contact>(raw, 'contact');
    },

    async updateContact(id: string, input: UpdateContactInput) {
      const raw = await request<unknown>(`/api/contacts/${encodeURIComponent(id)}`, {
        method: 'PATCH',
        body: JSON.stringify(input),
      });
      return unwrapItemField<Contact>(raw, 'contact');
    },

    async deleteContact(id: string) {
      await request<unknown>(`/api/contacts/${encodeURIComponent(id)}`, {
        method: 'DELETE',
      });
    },

    async listInvoices(query?: InvoiceListQuery) {
      const qs = buildQuery({ status: query?.status, q: query?.q });
      const raw = await request<unknown>(`/api/invoices${qs}`, { method: 'GET' });
      return unwrapArrayField<InvoiceRecord>(raw, 'invoices');
    },

    async createInvoice(input: CreateInvoiceInput) {
      const raw = await request<unknown>('/api/invoices', {
        method: 'POST',
        body: JSON.stringify(input),
      });
      return unwrapItemField<InvoiceRecord>(raw, 'invoice');
    },

    async getInvoice(id: string) {
      const raw = await request<unknown>(`/api/invoices/${encodeURIComponent(id)}`, {
        method: 'GET',
      });
      return unwrapItemField<InvoiceRecord>(raw, 'invoice');
    },

    async updateInvoice(id: string, input: UpdateInvoiceInput) {
      const raw = await request<unknown>(`/api/invoices/${encodeURIComponent(id)}`, {
        method: 'PATCH',
        body: JSON.stringify(input),
      });
      return unwrapItemField<InvoiceRecord>(raw, 'invoice');
    },

    async deleteInvoice(id: string) {
      await request<unknown>(`/api/invoices/${encodeURIComponent(id)}`, {
        method: 'DELETE',
      });
    },

    async getPublicPayRequest(requestId: string) {
      const raw = await request<unknown>(
        `/api/public/pay/${encodeURIComponent(requestId)}`,
        { method: 'GET' },
        { auth: false },
      );
      return normalizePublicPayRequestDto(raw);
    },

    async listPayments(query?: PaymentListQuery) {
      const qs = buildQuery({
        status: query?.status,
        q: query?.q,
        from: query?.from,
        to: query?.to,
      });
      const raw = await request<unknown>(`/api/payments${qs}`, { method: 'GET' });
      return unwrapArrayField<PaymentCacheRecord>(raw, 'payments');
    },

    async getDashboard() {
      const raw = await request<unknown>('/api/dashboard', { method: 'GET' });
      return unwrapDashboardResponse(raw);
    },

    async syncTx(input: SyncTxRequest) {
      const raw = await request<unknown>(
        '/api/sync/tx',
        {
          method: 'POST',
          body: JSON.stringify(input),
        },
        { auth: false, optionalAuth: true },
      );
      return normalizeSyncTxResult(raw);
    },

    syncRefresh(input?: SyncRefreshRequest) {
      return request<SyncRefreshResult>('/api/sync/refresh', {
        method: 'POST',
        body: JSON.stringify(input ?? {}),
      });
    },
  };
}

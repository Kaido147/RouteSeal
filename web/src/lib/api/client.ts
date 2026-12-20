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

  constructor(status: number, code: string, message: string) {
    super(message);
    this.name = 'ApiClientError';
    this.status = status;
    this.code = code;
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

async function parseErrorResponse(response: Response): Promise<ApiClientError> {
  let code = `HTTP_${response.status}`;
  let message = `API request failed (${response.status}).`;
  try {
    const body = (await response.json()) as Record<string, unknown>;
    if (typeof body.code === 'string' && body.code.length > 0) code = body.code;
    if (typeof body.error === 'string' && body.error.length > 0) message = body.error;
    if (typeof body.message === 'string' && body.message.length > 0) message = body.message;
  } catch {
    // Ignore non-JSON error bodies
  }
  if (response.status === 401 && code === 'HTTP_401') {
    code = 'UNAUTHORIZED';
  }
  return new ApiClientError(response.status, code, message);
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

    getHealth() {
      return request<HealthResponse>('/api/health', { method: 'GET' }, { auth: false });
    },

    getProfile() {
      return request<BusinessProfile | null>('/api/profile', { method: 'GET' });
    },

    upsertProfile(input: UpsertProfileInput) {
      return request<BusinessProfile>('/api/profile', {
        method: 'PUT',
        body: JSON.stringify(input),
      });
    },

    listContacts() {
      return request<Contact[]>('/api/contacts', { method: 'GET' });
    },

    createContact(input: CreateContactInput) {
      return request<Contact>('/api/contacts', {
        method: 'POST',
        body: JSON.stringify(input),
      });
    },

    updateContact(id: string, input: UpdateContactInput) {
      return request<Contact>(`/api/contacts/${encodeURIComponent(id)}`, {
        method: 'PATCH',
        body: JSON.stringify(input),
      });
    },

    deleteContact(id: string) {
      return request<void>(`/api/contacts/${encodeURIComponent(id)}`, {
        method: 'DELETE',
      });
    },

    listInvoices(query?: InvoiceListQuery) {
      const qs = buildQuery({ status: query?.status, q: query?.q });
      return request<InvoiceRecord[]>(`/api/invoices${qs}`, { method: 'GET' });
    },

    createInvoice(input: CreateInvoiceInput) {
      return request<InvoiceRecord>('/api/invoices', {
        method: 'POST',
        body: JSON.stringify(input),
      });
    },

    getInvoice(id: string) {
      return request<InvoiceRecord>(`/api/invoices/${encodeURIComponent(id)}`, {
        method: 'GET',
      });
    },

    updateInvoice(id: string, input: UpdateInvoiceInput) {
      return request<InvoiceRecord>(`/api/invoices/${encodeURIComponent(id)}`, {
        method: 'PATCH',
        body: JSON.stringify(input),
      });
    },

    deleteInvoice(id: string) {
      return request<void>(`/api/invoices/${encodeURIComponent(id)}`, {
        method: 'DELETE',
      });
    },

    getPublicPayRequest(requestId: string) {
      return request<PublicPaymentRequest>(
        `/api/public/pay/${encodeURIComponent(requestId)}`,
        { method: 'GET' },
        { auth: false },
      );
    },

    listPayments(query?: PaymentListQuery) {
      const qs = buildQuery({
        status: query?.status,
        q: query?.q,
        from: query?.from,
        to: query?.to,
      });
      return request<PaymentCacheRecord[]>(`/api/payments${qs}`, { method: 'GET' });
    },

    getDashboard() {
      return request<DashboardSummary>('/api/dashboard', { method: 'GET' });
    },

    syncTx(input: SyncTxRequest) {
      return request<SyncTxResult>(
        '/api/sync/tx',
        {
          method: 'POST',
          body: JSON.stringify(input),
        },
        { auth: false, optionalAuth: true },
      );
    },

    syncRefresh(input?: SyncRefreshRequest) {
      return request<SyncRefreshResult>('/api/sync/refresh', {
        method: 'POST',
        body: JSON.stringify(input ?? {}),
      });
    },
  };
}

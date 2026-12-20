import { describe, expect, it, vi } from 'vitest';
import { ApiClientError, createApiClient } from './client.ts';

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

describe('Track A Typed API Client', () => {
  it('NEVER uses dev fixtures when isDev is false even if mode is local-dev-preview', async () => {
    const fetchMock = vi.fn<typeof fetch>().mockResolvedValueOnce(
      jsonResponse({ ok: true, service: 'routeseal-api' }),
    );

    const api = createApiClient({
      isDev: false,
      mode: 'local-dev-preview',
      fetchFn: fetchMock,
    });

    expect(api.dataSource).toBe('api');
    expect(api.isLocalPreview).toBe(false);

    const health = await api.getHealth();
    expect(health.ok).toBe(true);
    expect(fetchMock).toHaveBeenCalledWith(
      '/api/health',
      expect.objectContaining({ method: 'GET' }),
    );
  });

  it('attaches Bearer token on authenticated routes and triggers onUnauthorized on 401', async () => {
    const onUnauthorized = vi.fn();
    const fetchMock = vi.fn<typeof fetch>();

    fetchMock.mockResolvedValueOnce(
      jsonResponse({
        ownerUserId: 'usr_1',
        businessName: 'Acme Corp',
        linkedWalletAddress: null,
        merchantIdHex: null,
        lastSyncedLedger: null,
        createdAt: '2026-12-20T00:00:00Z',
        updatedAt: '2026-12-20T00:00:00Z',
      }),
    );

    fetchMock.mockResolvedValueOnce(jsonResponse({ error: 'Token expired' }, 401));

    const api = createApiClient({
      isDev: false,
      baseUrl: 'https://api.routeseal.test',
      getAccessToken: async () => 'jwt-abc-123',
      onUnauthorized,
      fetchFn: fetchMock,
    });

    const profile = await api.getProfile();
    expect(profile?.businessName).toBe('Acme Corp');

    const [, init] = fetchMock.mock.calls[0];
    const headers = new Headers(init?.headers);
    expect(headers.get('Authorization')).toBe('Bearer jwt-abc-123');

    await expect(api.listContacts()).rejects.toMatchObject({
      name: 'ApiClientError',
      status: 401,
      code: 'UNAUTHORIZED',
    });
    expect(onUnauthorized).toHaveBeenCalledTimes(1);
  });

  it('allows public /api/public/pay/:requestId and guest /api/sync/tx without auth token', async () => {
    const fetchMock = vi.fn<typeof fetch>();
    fetchMock.mockResolvedValueOnce(
      jsonResponse({
        requestId: 'req-123',
        merchantIdHex: 'a'.repeat(64),
        supplierBusinessName: 'Acme',
        supplierInvoiceId: 'INV-1',
        invoiceKeyHex: 'b'.repeat(64),
        invoiceDigestHex: 'c'.repeat(64),
        buyerAddress: 'GAAZI4TCR3TY5OJHCTJC2A4QSY6CJWJH5IAJTGKIN2ER7LBNVKOCCWN7',
        expectedRecipient: 'GBZXN7PIRZGNMHGA7MUUUF4GWPY5AYPV6LY4UV2GL6VJGIQRXFDNMADI',
        assetContract: 'CAJLHHEAJNT2E4KPN2BQIR5JOSUZECMAMZE6MIDMTH34AQU5MZOJTAWJ',
        amountAtomic: '10000000',
        memo: null,
        expiresAt: 1893456000,
        status: 'sent',
        mandateIdHex: null,
      }),
    );
    fetchMock.mockResolvedValueOnce(
      jsonResponse({
        txHash: 'd'.repeat(64),
        txState: 'verified_settlement',
        mandateIdHex: 'e'.repeat(64),
        onchainStatus: 'Settled',
        settledLedger: 6326872,
        invoiceUpdated: true,
      }),
    );

    const api = createApiClient({
      isDev: false,
      getAccessToken: async () => null,
      fetchFn: fetchMock,
    });

    const pub = await api.getPublicPayRequest('req-123');
    expect(Object.keys(pub)).toHaveLength(14);
    expect(pub.requestId).toBe('req-123');

    const syncResult = await api.syncTx({ txHash: 'd'.repeat(64), requestId: 'req-123' });
    expect(syncResult.txState).toBe('verified_settlement');
    expect(syncResult.invoiceUpdated).toBe(true);
  });

  it('uses LocalDevFixtureApiClient only when isDev is true and mode is local-dev-preview', async () => {
    const api = createApiClient({
      isDev: true,
      mode: 'local-dev-preview',
    });

    expect(api.dataSource).toBe('local-dev-fixture');
    expect(api.isLocalPreview).toBe(true);

    const health = await api.getHealth();
    expect(health.ok).toBe(true);

    const contacts = await api.listContacts();
    expect(contacts.length).toBeGreaterThan(0);

    const created = await api.createContact({
      kind: 'supplier',
      displayName: 'Testnet Freight Co',
      email: 'billing@freight.example',
    });
    expect(created.displayName).toBe('Testnet Freight Co');

    const pub = await api.getPublicPayRequest('req-dev-preview-001');
    expect(Object.keys(pub)).toHaveLength(14);

    const refresh = await api.syncRefresh();
    expect(refresh.gapDetected).toBe(false);
    expect(refresh.retentionNotice).toContain('Local Dev Preview');
  });

  it('throws ApiClientError when authenticated endpoint is called without a token', async () => {
    const onUnauthorized = vi.fn();
    const api = createApiClient({
      isDev: false,
      getAccessToken: async () => null,
      onUnauthorized,
    });

    await expect(api.getDashboard()).rejects.toBeInstanceOf(ApiClientError);
    expect(onUnauthorized).toHaveBeenCalledTimes(1);
  });
});

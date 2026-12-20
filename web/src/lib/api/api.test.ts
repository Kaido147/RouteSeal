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

  it('unwraps real Hono API envelope shapes and nested { error: { code, message, requestId } } responses', async () => {
    const fetchMock = vi.fn<typeof fetch>();

    // 1. GET /api/dashboard -> { summary: { ... } }
    fetchMock.mockResolvedValueOnce(
      jsonResponse({
        summary: {
          profile: {
            ownerUserId: 'usr_1',
            businessName: 'Northwind Freight',
            linkedWalletAddress: null,
            merchantIdHex: null,
            lastSyncedLedger: 500150,
            createdAt: '2026-12-20T00:00:00Z',
            updatedAt: '2026-12-20T00:00:00Z',
          },
          profileConfigured: true,
          lastSyncedLedger: 500150,
          counts: {
            contacts: 2,
            draftInvoices: 1,
            sentInvoices: 2,
            approvedInvoices: 1,
            settledInvoices: 3,
            outdatedRouteInvoices: 0,
            verifiedPayments: 3,
            pendingPayments: 1,
          },
          recentPayments: [],
        },
      }),
    );

    // 2. GET /api/profile -> { profile: null, identityLayers: {...} }
    fetchMock.mockResolvedValueOnce(
      jsonResponse({ profile: null, identityLayers: { notice: 'Separate layers' } }),
    );

    // 3. GET /api/contacts -> { contacts: [...] }
    fetchMock.mockResolvedValueOnce(
      jsonResponse({
        contacts: [
          {
            id: 'c-1',
            kind: 'buyer',
            displayName: 'Acme Buyer',
            email: null,
            walletAddress: null,
            merchantIdHex: null,
            notes: null,
            createdAt: '2026-12-20T00:00:00Z',
            updatedAt: '2026-12-20T00:00:00Z',
          },
        ],
      }),
    );

    // 4. GET /api/invoices -> { invoices: [...] }
    fetchMock.mockResolvedValueOnce(
      jsonResponse({
        invoices: [
          {
            id: 'inv-1',
            requestId: 'req-123',
            contactId: null,
            merchantIdHex: 'a'.repeat(64),
            supplierInvoiceId: 'INV-1',
            normalizedInvoiceId: 'INV-1',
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
            createdAt: '2026-12-20T00:00:00Z',
            updatedAt: '2026-12-20T00:00:00Z',
          },
        ],
      }),
    );

    // 5. GET /api/payments -> { payments: [...], lastSyncedLedger, gapDetected, rpcRetentionNotice }
    fetchMock.mockResolvedValueOnce(
      jsonResponse({
        payments: [
          {
            mandateIdHex: 'e'.repeat(64),
            merchantIdHex: 'a'.repeat(64),
            buyerAddress: 'GAAZI4TCR3TY5OJHCTJC2A4QSY6CJWJH5IAJTGKIN2ER7LBNVKOCCWN7',
            recipientAddress: 'GBZXN7PIRZGNMHGA7MUUUF4GWPY5AYPV6LY4UV2GL6VJGIQRXFDNMADI',
            assetContract: 'CAJLHHEAJNT2E4KPN2BQIR5JOSUZECMAMZE6MIDMTH34AQU5MZOJTAWJ',
            amountAtomic: '10000000',
            txHash: 'd'.repeat(64),
            onchainStatus: 'Settled',
            txState: 'verified_settlement',
            createdLedger: 500100,
            settledLedger: 500150,
            verifiedAt: '2026-12-20T00:00:00Z',
          },
        ],
        lastSyncedLedger: 500150,
        gapDetected: false,
        rpcRetentionNotice: '7-day retention',
      }),
    );

    // 6. GET /api/public/pay/:requestId -> snake_case 14 fields
    fetchMock.mockResolvedValueOnce(
      jsonResponse({
        request_id: 'req-snake-123',
        merchant_id_hex: 'a'.repeat(64),
        supplier_business_name: 'Northwind',
        supplier_invoice_id: 'INV-SNAKE',
        invoice_key_hex: 'b'.repeat(64),
        invoice_digest_hex: 'c'.repeat(64),
        buyer_address: 'GAAZI4TCR3TY5OJHCTJC2A4QSY6CJWJH5IAJTGKIN2ER7LBNVKOCCWN7',
        expected_recipient: 'GBZXN7PIRZGNMHGA7MUUUF4GWPY5AYPV6LY4UV2GL6VJGIQRXFDNMADI',
        asset_contract: 'CAJLHHEAJNT2E4KPN2BQIR5JOSUZECMAMZE6MIDMTH34AQU5MZOJTAWJ',
        amount_atomic: '10000000',
        memo: null,
        expires_at: 1893456000,
        status: 'sent',
        mandate_id_hex: null,
      }),
    );

    // 7. Nested 500 error envelope
    fetchMock.mockResolvedValueOnce(
      jsonResponse(
        {
          error: {
            code: 'INTERNAL_ERROR',
            message: 'An unexpected server error occurred.',
            requestId: 'ray-12345',
          },
        },
        500,
      ),
    );

    const api = createApiClient({
      isDev: false,
      getAccessToken: async () => 'jwt-token',
      fetchFn: fetchMock,
    });

    const dash = await api.getDashboard();
    expect(dash.profile?.businessName).toBe('Northwind Freight');
    expect(dash.totalInvoices).toBe(7);
    expect(dash.openInvoices).toBe(3);
    expect(dash.settledInvoices).toBe(3);
    expect(dash.verifiedSettlements).toBe(3);
    expect(dash.pendingConfirmations).toBe(1);

    expect(await api.getProfile()).toBeNull();
    expect((await api.listContacts())[0].displayName).toBe('Acme Buyer');
    expect((await api.listInvoices())[0].supplierInvoiceId).toBe('INV-1');
    expect((await api.listPayments())[0].txState).toBe('verified_settlement');

    const pub = await api.getPublicPayRequest('req-snake-123');
    expect(pub.requestId).toBe('req-snake-123');
    expect(pub.supplierBusinessName).toBe('Northwind');

    await expect(api.getDashboard()).rejects.toMatchObject({
      name: 'ApiClientError',
      status: 500,
      code: 'INTERNAL_ERROR',
      message: 'An unexpected server error occurred.',
      requestId: 'ray-12345',
    });
  });
});

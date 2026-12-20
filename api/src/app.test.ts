import { generateKeyPair, SignJWT } from 'jose';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import { createApiApp } from './app.ts';
import type { JwtVerificationKey } from './auth/jwt.ts';
import {
  DEFAULT_ALLOWED_ASSET_CONTRACT_ID,
  DEFAULT_ROUTESEAL_CONTRACT_ID,
  DEFAULT_TESTNET_RPC_URL,
  EXPECTED_TESTNET_PASSPHRASE,
  type ApiConfig,
} from './config.ts';
import { InMemoryDevStore } from './db/repository.ts';

const TEST_ISSUER = 'https://ep-test.neonauth.us-east-2.aws.neon.tech';
const TEST_CONFIG: ApiConfig = {
  databaseUrl: null,
  neonAuthBaseUrl: `${TEST_ISSUER}/neondb/auth`,
  neonAuthJwksUrl: `${TEST_ISSUER}/neondb/auth/.well-known/jwks.json`,
  neonAuthIssuer: TEST_ISSUER,
  stellarNetworkPassphrase: EXPECTED_TESTNET_PASSPHRASE,
  stellarRpcUrl: DEFAULT_TESTNET_RPC_URL,
  routesealContractId: DEFAULT_ROUTESEAL_CONTRACT_ID,
  allowedAssetContractId: DEFAULT_ALLOWED_ASSET_CONTRACT_ID,
};

const BUYER_G = 'GAAZI4TCR3TY5OJHCTJC2A4QSY6CJWJH5IAJTGKIN2ER7LBNVKOCCWN7';
const RECIPIENT_G = 'GB7TAYRUZGE6TVT7NHP5SMIZRNQA6PLM423EYISAOAP3MKYIQMVYP2JO';
const MERCHANT_ID_HEX = '0102030405060708090a0b0c0d0e0f101112131415161718191a1b1c1d1e1f20';

const EXACT_14_PUBLIC_FIELDS = [
  'amount_atomic',
  'asset_contract',
  'buyer_address',
  'expected_recipient',
  'expires_at',
  'invoice_digest_hex',
  'invoice_key_hex',
  'mandate_id_hex',
  'memo',
  'merchant_id_hex',
  'request_id',
  'status',
  'supplier_business_name',
  'supplier_invoice_id',
];

describe('api/src/app — Public /pay/:requestId scoping, draft hiding & cross-tenant isolation', () => {
  let privateKey: Parameters<SignJWT['sign']>[0];
  let publicKey: JwtVerificationKey;

  beforeAll(async () => {
    const pair = await generateKeyPair('EdDSA', { crv: 'Ed25519' });
    privateKey = pair.privateKey;
    publicKey = pair.publicKey;
  });

  async function signUserJwt(userId: string): Promise<string> {
    return new SignJWT({ email: `${userId}@example.test` })
      .setProtectedHeader({ alg: 'EdDSA', typ: 'JWT' })
      .setIssuer(TEST_ISSUER)
      .setSubject(userId)
      .setIssuedAt()
      .setExpirationTime('15m')
      .sign(privateKey);
  }

  it('serves GET /api/health with Testnet-only metadata and zero secrets', async () => {
    const app = createApiApp({
      config: TEST_CONFIG,
      store: new InMemoryDevStore(),
      verificationKey: publicKey,
    });

    const res = await app.request('/api/health');
    expect(res.status).toBe(200);
    const body = (await res.json()) as Record<string, unknown>;
    expect(body.status).toBe('ok');
    expect(body.testnetOnly).toBe(true);
    expect(body.authoritative).toBe(false);
    expect(body.networkPassphrase).toBe(EXPECTED_TESTNET_PASSPHRASE);
  });

  it('enforces exact 14-field public projection and hides draft invoices on GET /api/public/pay/:requestId', async () => {
    const store = new InMemoryDevStore();
    const app = createApiApp({
      config: TEST_CONFIG,
      store,
      verificationKey: publicKey,
    });

    const tokenA = await signUserJwt('tenant-a');

    // Configure Tenant A business profile
    const profRes = await app.request('/api/profile', {
      method: 'PUT',
      headers: {
        Authorization: `Bearer ${tokenA}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        businessName: 'Northwind Logistics LLC',
        displayEmail: 'billing@northwind.test',
        linkedWalletAddress: RECIPIENT_G,
        merchantIdHex: MERCHANT_ID_HEX,
      }),
    });
    expect(profRes.status).toBe(200);

    // Create a DRAFT invoice with private internalNotes
    const draftRes = await app.request('/api/invoices', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${tokenA}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        merchantIdHex: MERCHANT_ID_HEX,
        supplierInvoiceId: '  inv-2026-0042  ',
        buyerAddress: BUYER_G,
        expectedRecipient: RECIPIENT_G,
        routeVersion: 1,
        amountAtomic: '1250000000',
        memo: 'Q4 Freight',
        internalNotes: 'CONFIDENTIAL MARGIN 18% — NEVER PUBLIC',
        expiresAt: 1797724800,
        status: 'draft',
      }),
    });
    expect(draftRes.status).toBe(201);
    const { invoice: draftInvoice } = (await draftRes.json()) as {
      invoice: {
        id: string;
        requestId: string;
        normalizedInvoiceId: string;
        invoiceKeyHex: string;
        invoiceDigestHex: string;
      };
    };

    expect(draftInvoice.normalizedInvoiceId).toBe('INV-2026-0042');
    expect(draftInvoice.invoiceKeyHex).toMatch(/^[0-9a-f]{64}$/);
    expect(draftInvoice.invoiceDigestHex).toMatch(/^[0-9a-f]{64}$/);
    expect(draftInvoice.requestId.length).toBeGreaterThanOrEqual(22);

    // Draft MUST return 404 on public endpoint
    const publicDraftRes = await app.request(`/api/public/pay/${draftInvoice.requestId}`);
    expect(publicDraftRes.status).toBe(404);

    // Transition draft -> sent
    const sendRes = await app.request(`/api/invoices/${draftInvoice.id}`, {
      method: 'PATCH',
      headers: {
        Authorization: `Bearer ${tokenA}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ status: 'sent' }),
    });
    expect(sendRes.status).toBe(200);

    // Now public endpoint returns EXACTLY the 14 approved fields (HACK-04)
    const publicSentRes = await app.request(`/api/public/pay/${draftInvoice.requestId}`);
    expect(publicSentRes.status).toBe(200);
    const publicBody = (await publicSentRes.json()) as Record<string, unknown>;

    expect(Object.keys(publicBody).sort()).toEqual(EXACT_14_PUBLIC_FIELDS);
    expect(publicBody.request_id).toBe(draftInvoice.requestId);
    expect(publicBody.supplier_business_name).toBe('Northwind Logistics LLC');
    expect(publicBody.status).toBe('sent');
    expect(publicBody).not.toHaveProperty('id');
    expect(publicBody).not.toHaveProperty('owner_user_id');
    expect(publicBody).not.toHaveProperty('ownerUserId');
    expect(publicBody).not.toHaveProperty('internal_notes');
    expect(publicBody).not.toHaveProperty('internalNotes');
    expect(publicBody).not.toHaveProperty('contact_id');
    expect(JSON.stringify(publicBody)).not.toContain('CONFIDENTIAL MARGIN');
  });

  it('prevents Tenant B from reading, modifying, or deleting Tenant A contacts and invoices', async () => {
    const store = new InMemoryDevStore();
    const app = createApiApp({
      config: TEST_CONFIG,
      store,
      verificationKey: publicKey,
    });

    const tokenA = await signUserJwt('tenant-a');
    const tokenB = await signUserJwt('tenant-b');

    // Tenant A creates contact & invoice
    const contactRes = await app.request('/api/contacts', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${tokenA}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        kind: 'buyer',
        displayName: 'Acme Buyer',
        email: 'ap@acme.test',
        walletAddress: BUYER_G,
        notes: 'VIP buyer',
      }),
    });
    expect(contactRes.status).toBe(201);
    const { contact: contactA } = (await contactRes.json()) as { contact: { id: string } };

    const invRes = await app.request('/api/invoices', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${tokenA}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        contactId: contactA.id,
        merchantIdHex: MERCHANT_ID_HEX,
        supplierBusinessName: 'Tenant A Corp',
        supplierInvoiceId: 'INV-A-001',
        buyerAddress: BUYER_G,
        expectedRecipient: RECIPIENT_G,
        routeVersion: 1,
        amountAtomic: '50000000',
        expiresAt: 1797724800,
        status: 'draft',
      }),
    });
    expect(invRes.status).toBe(201);
    const { invoice: invoiceA } = (await invRes.json()) as { invoice: { id: string } };

    // Tenant B lists contacts -> empty
    const listB = await app.request('/api/contacts', {
      headers: { Authorization: `Bearer ${tokenB}` },
    });
    expect(listB.status).toBe(200);
    expect(((await listB.json()) as { contacts: unknown[] }).contacts).toHaveLength(0);

    // Tenant B cannot PATCH or DELETE Tenant A's contact
    const patchContactB = await app.request(`/api/contacts/${contactA.id}`, {
      method: 'PATCH',
      headers: {
        Authorization: `Bearer ${tokenB}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ displayName: 'Hijacked' }),
    });
    expect(patchContactB.status).toBe(404);

    const delContactB = await app.request(`/api/contacts/${contactA.id}`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${tokenB}` },
    });
    expect(delContactB.status).toBe(404);

    // Tenant B cannot GET, PATCH, or DELETE Tenant A's invoice
    const getInvB = await app.request(`/api/invoices/${invoiceA.id}`, {
      headers: { Authorization: `Bearer ${tokenB}` },
    });
    expect(getInvB.status).toBe(404);

    const patchInvB = await app.request(`/api/invoices/${invoiceA.id}`, {
      method: 'PATCH',
      headers: {
        Authorization: `Bearer ${tokenB}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ status: 'cancelled' }),
    });
    expect(patchInvB.status).toBe(404);

    const delInvB = await app.request(`/api/invoices/${invoiceA.id}`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${tokenB}` },
    });
    expect(delInvB.status).toBe(404);

    // Tenant A still owns untouched draft invoice and can delete it
    const delDraftA = await app.request(`/api/invoices/${invoiceA.id}`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${tokenA}` },
    });
    expect(delDraftA.status).toBe(200);
  });

  it('forbids deleting non-draft invoices (409) and forbids spoofing settled status via PATCH', async () => {
    const store = new InMemoryDevStore();
    const app = createApiApp({
      config: TEST_CONFIG,
      store,
      verificationKey: publicKey,
    });
    const tokenA = await signUserJwt('tenant-a');

    const res = await app.request('/api/invoices', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${tokenA}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        merchantIdHex: MERCHANT_ID_HEX,
        supplierBusinessName: 'Tenant A Corp',
        supplierInvoiceId: 'INV-LOCKED-01',
        buyerAddress: BUYER_G,
        expectedRecipient: RECIPIENT_G,
        routeVersion: 1,
        amountAtomic: '99000000',
        expiresAt: 1797724800,
        status: 'sent',
      }),
    });
    expect(res.status).toBe(201);
    const { invoice } = (await res.json()) as { invoice: { id: string } };

    // Attempting to delete a sent invoice -> 409 Conflict
    const delSent = await app.request(`/api/invoices/${invoice.id}`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${tokenA}` },
    });
    expect(delSent.status).toBe(409);

    // Attempting to spoof status='settled' via PATCH -> 400 Validation Error
    const spoofSettled = await app.request(`/api/invoices/${invoice.id}`, {
      method: 'PATCH',
      headers: {
        Authorization: `Bearer ${tokenA}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ status: 'settled' }),
    });
    expect(spoofSettled.status).toBe(400);

    // Attempting to alter amount after sending -> 409 Locked
    const editLocked = await app.request(`/api/invoices/${invoice.id}`, {
      method: 'PATCH',
      headers: {
        Authorization: `Bearer ${tokenA}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ amountAtomic: '10000000' }),
    });
    expect(editLocked.status).toBe(409);
  });

  it('returns aligned response shapes across dashboard, profile, contacts, invoices, and payments', async () => {
    const store = new InMemoryDevStore();
    const app = createApiApp({
      config: TEST_CONFIG,
      store,
      verificationKey: publicKey,
    });
    const token = await signUserJwt('aligned-user');

    // Health includes both ok: true and status: 'ok'
    const healthRes = await app.request('/api/health');
    expect(healthRes.status).toBe(200);
    const health = (await healthRes.json()) as Record<string, unknown>;
    expect(health.ok).toBe(true);
    expect(health.status).toBe('ok');

    // Empty profile & dashboard for brand-new user
    const emptyProfileRes = await app.request('/api/profile', {
      headers: { Authorization: `Bearer ${token}` },
    });
    expect(emptyProfileRes.status).toBe(200);
    expect(((await emptyProfileRes.json()) as { profile: unknown }).profile).toBeNull();

    const emptyDashRes = await app.request('/api/dashboard', {
      headers: { Authorization: `Bearer ${token}` },
    });
    expect(emptyDashRes.status).toBe(200);
    const { summary: emptySummary } = (await emptyDashRes.json()) as {
      summary: Record<string, unknown>;
    };
    expect(emptySummary.profile).toBeNull();
    expect(emptySummary.profileConfigured).toBe(false);
    expect(emptySummary.totalInvoices).toBe(0);
    expect(emptySummary.openInvoices).toBe(0);
    expect(emptySummary.settledInvoices).toBe(0);
    expect(emptySummary.verifiedSettlements).toBe(0);
    expect(emptySummary.pendingConfirmations).toBe(0);
    expect(emptySummary.recentPayments).toEqual([]);
    expect(emptySummary.lastSyncedLedger).toBeNull();

    // Populate profile, contact, invoice, and cached payment
    await app.request('/api/profile', {
      method: 'PUT',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        businessName: 'Aligned Logistics LLC',
        linkedWalletAddress: RECIPIENT_G,
        merchantIdHex: MERCHANT_ID_HEX,
      }),
    });

    await app.request('/api/contacts', {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        kind: 'buyer',
        displayName: 'Acme Corp',
        walletAddress: BUYER_G,
      }),
    });

    await app.request('/api/invoices', {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        merchantIdHex: MERCHANT_ID_HEX,
        supplierInvoiceId: 'INV-ALIGN-01',
        buyerAddress: BUYER_G,
        expectedRecipient: RECIPIENT_G,
        amountAtomic: '100000000',
        expiresAt: 1893456000,
        status: 'sent',
      }),
    });

    await store.upsertPaymentCache({
      mandateIdHex: '1'.repeat(64),
      merchantIdHex: MERCHANT_ID_HEX,
      buyerAddress: BUYER_G,
      recipientAddress: RECIPIENT_G,
      assetContract: DEFAULT_ALLOWED_ASSET_CONTRACT_ID,
      amountAtomic: '100000000',
      routeVersion: 1,
      invoiceKeyHex: '2'.repeat(64),
      invoiceDigestHex: '3'.repeat(64),
      onchainStatus: 'Settled',
      txHash: '4'.repeat(64),
      txState: 'verified_settlement',
      createdLedger: 500100,
      settledLedger: 500150,
      settledAt: 1797600500,
    });

    // Dashboard includes profile + top-level metrics + counts
    const dashRes = await app.request('/api/dashboard', {
      headers: { Authorization: `Bearer ${token}` },
    });
    expect(dashRes.status).toBe(200);
    const { summary } = (await dashRes.json()) as {
      summary: {
        profile: { businessName: string } | null;
        totalInvoices: number;
        openInvoices: number;
        settledInvoices: number;
        verifiedSettlements: number;
        pendingConfirmations: number;
        counts: { contacts: number; sentInvoices: number; verifiedPayments: number };
        recentPayments: Array<{ mandateIdHex: string }>;
      };
    };
    expect(summary.profile?.businessName).toBe('Aligned Logistics LLC');
    expect(summary.totalInvoices).toBe(1);
    expect(summary.openInvoices).toBe(1);
    expect(summary.verifiedSettlements).toBe(1);
    expect(summary.counts.contacts).toBe(1);
    expect(summary.recentPayments).toHaveLength(1);

    // Payments endpoint supports status & q aliases and returns metadata wrapper
    const paymentsRes = await app.request(
      `/api/payments?status=verified_settlement&q=${'1'.repeat(8)}`,
      { headers: { Authorization: `Bearer ${token}` } },
    );
    expect(paymentsRes.status).toBe(200);
    const paymentsBody = (await paymentsRes.json()) as {
      payments: unknown[];
      lastSyncedLedger: number | null;
      gapDetected: boolean;
      rpcRetentionNotice: string;
    };
    expect(paymentsBody.payments).toHaveLength(1);
    expect(paymentsBody.gapDetected).toBe(false);
    expect(paymentsBody.rpcRetentionNotice).toContain('7-day');

    // Invoices endpoint supports ?q= alias
    const invoicesRes = await app.request('/api/invoices?q=INV-ALIGN', {
      headers: { Authorization: `Bearer ${token}` },
    });
    expect(invoicesRes.status).toBe(200);
    expect(((await invoicesRes.json()) as { invoices: unknown[] }).invoices).toHaveLength(1);
  });

  it('logs sanitized structured DB diagnostics on 500 without leaking DATABASE_URL or tokens', async () => {
    const failingStore = new InMemoryDevStore();
    const pgError = Object.assign(
      new Error(
        'permission denied for table business_profiles (postgresql://routeseal_app:supersecret@ep-x.neon.tech/neondb)',
      ),
      {
        name: 'NeonDbError',
        code: '42501',
        severity: 'ERROR',
        detail: 'Bearer eyJhbGciOiJFZERTQSJ9.secret.sig',
      },
    );
    failingStore.getDashboardSummary = vi.fn().mockRejectedValueOnce(pgError);

    const consoleSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      const app = createApiApp({
        config: TEST_CONFIG,
        store: failingStore,
        verificationKey: publicKey,
      });
      const token = await signUserJwt('error-user');

      const res = await app.request('/api/dashboard', {
        headers: { Authorization: `Bearer ${token}` },
      });
      expect(res.status).toBe(500);
      const body = (await res.json()) as {
        error: { code: string; message: string; requestId?: string };
      };
      expect(body.error.code).toBe('INTERNAL_ERROR');
      expect(body.error.message).toBe('An unexpected server error occurred.');
      expect(typeof body.error.requestId).toBe('string');
      expect(JSON.stringify(body)).not.toContain('supersecret');
      expect(JSON.stringify(body)).not.toContain('42501');

      expect(consoleSpy).toHaveBeenCalledTimes(1);
      const [prefix, logged] = consoleSpy.mock.calls[0] as [string, Record<string, unknown>];
      expect(prefix).toBe('[api:error]');
      expect(logged.path).toBe('/api/dashboard');
      expect(logged.method).toBe('GET');
      expect(logged.pgCode).toBe('42501');
      expect(logged.requestId).toBe(body.error.requestId);
      expect(JSON.stringify(logged)).not.toContain('supersecret');
      expect(JSON.stringify(logged)).not.toContain('eyJhbGciOiJFZERTQSJ9');
    } finally {
      consoleSpy.mockRestore();
    }
  });
});

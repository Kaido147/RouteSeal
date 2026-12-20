import { neonConfig } from '@neondatabase/serverless';
import { afterEach, describe, expect, it } from 'vitest';
import { normalizeNeonHttpDatabaseUrl } from './neon-tx.ts';
import { NeonDataStore } from './repository.ts';

interface CapturedNeonBatch {
  url: string;
  connectionStringHeader: string;
  queries: Array<{ query: string; params: unknown[] }>;
}

const TEST_DB_URL =
  'postgresql://routeseal_app:secretpass@ep-test-123-pooler.us-east-2.aws.neon.tech/neondb?sslmode=require&channel_binding=require';

const BUYER_G = 'GAAZI4TCR3TY5OJHCTJC2A4QSY6CJWJH5IAJTGKIN2ER7LBNVKOCCWN7';
const RECIPIENT_G = 'GB7TAYRUZGE6TVT7NHP5SMIZRNQA6PLM423EYISAOAP3MKYIQMVYP2JO';
const ASSET_C = 'CAJLHHEAJNT2E4KPN2BQIR5JOSUZECMAMZE6MIDMTH34AQU5MZOJTAWJ';
const MERCHANT_HEX = '0102030405060708090a0b0c0d0e0f101112131415161718191a1b1c1d1e1f20';
const KEY_HEX = '1b3c4c3f9615fb5fbda8634a6169f0a2cc7b8d44e3403e38acb9c875737f7481';
const DIGEST_HEX = '91324e6d2c11d27abc0234d084f9422c75c814519bb642410d634c4497ca1f98';
const MANDATE_HEX = '1111111111111111111111111111111111111111111111111111111111111111';
const TX_HASH = '9549d798939b8318d9f17eb3f703f6d2b2c24bf7bff5171e0a50ad6132710ad6';
const UUID_1 = '11111111-1111-4111-8111-111111111111';
const UUID_2 = '22222222-2222-4222-8222-222222222222';
const REQ_ID = 'req_test_opaque_123456789012';

const PG_TEXT_OID = 25;
const PG_INT4_OID = 23;
const PG_INT8_OID = 20;

function makeNeonResult(rows: Record<string, unknown>[]) {
  if (rows.length === 0) {
    return { fields: [], rows: [] };
  }
  const cols = Object.keys(rows[0]);
  return {
    fields: cols.map((name) => ({
      name,
      dataTypeID:
        typeof rows[0][name] === 'number'
          ? name.endsWith('_at')
            ? PG_INT8_OID
            : PG_INT4_OID
          : PG_TEXT_OID,
    })),
    rows: rows.map((row) =>
      cols.map((c) => {
        const v = row[c];
        return v === null || v === undefined ? null : String(v);
      }),
    ),
  };
}

/**
 * Verifies every `$N` placeholder in a SQL statement has an explicit PostgreSQL type cast
 * (`::text`, `::uuid`, `::integer`, `::bigint`, `::timestamptz`, etc.).
 */
function assertAllPlaceholdersExplicitlyCast(query: string): void {
  const placeholders = [...query.matchAll(/\$(\d+)(::[a-z_]+(?:\[\])?)?/gi)];
  for (const match of placeholders) {
    expect(
      match[2],
      `SQL placeholder ${match[0]} is missing an explicit Postgres cast in:\n${query}`,
    ).toBeTruthy();
  }
}

describe('NeonDataStore & withUserHttpTx SQL parameterization audit', () => {
  const originalFetchFunction = neonConfig.fetchFunction;

  afterEach(() => {
    neonConfig.fetchFunction = originalFetchFunction;
  });

  function installNeonSpy(
    responder: (queries: Array<{ query: string; params: unknown[] }>) => Record<string, unknown>[][],
  ): CapturedNeonBatch[] {
    const captured: CapturedNeonBatch[] = [];
    neonConfig.fetchFunction = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const headers = new Headers(init?.headers);
      const body = JSON.parse(String(init?.body ?? '{}')) as {
        queries: Array<{ query: string; params: unknown[] }>;
      };
      captured.push({
        url: String(input),
        connectionStringHeader: headers.get('Neon-Connection-String') ?? '',
        queries: body.queries,
      });

      const queryResults = responder(body.queries);
      return new Response(
        JSON.stringify({
          results: queryResults.map((rows) => makeNeonResult(rows)),
        }),
        { status: 200, headers: { 'content-type': 'application/json' } },
      );
    }) as typeof fetch;
    return captured;
  }

  it('strips channel_binding=require for Neon HTTP transport while preserving sslmode=require', () => {
    const normalized = normalizeNeonHttpDatabaseUrl(TEST_DB_URL);
    expect(normalized).not.toContain('channel_binding');
    expect(normalized).toContain('sslmode=require');
    expect(normalized).toContain('postgresql://routeseal_app:secretpass@ep-test-123-pooler');

    const unchanged = normalizeNeonHttpDatabaseUrl(
      'postgresql://routeseal_app:pass@ep-test.us-east-2.aws.neon.tech/neondb?sslmode=require',
    );
    expect(unchanged).toBe(
      'postgresql://routeseal_app:pass@ep-test.us-east-2.aws.neon.tech/neondb?sslmode=require',
    );
  });

  it('executes every NeonDataStore query inside a transaction with set_config + explicit PG casts', async () => {
    const nowIso = '2026-12-20T12:00:00.000Z';
    const profileRow = {
      owner_user_id: 'usr-1',
      business_name: 'Northwind Freight',
      display_email: 'ap@northwind.test',
      linked_wallet_address: RECIPIENT_G,
      merchant_id_hex: MERCHANT_HEX,
      last_synced_ledger: 500200,
      created_at: nowIso,
      updated_at: nowIso,
    };
    const contactRow = {
      id: UUID_1,
      owner_user_id: 'usr-1',
      kind: 'buyer',
      display_name: 'Acme Buyer',
      email: 'ap@acme.test',
      wallet_address: BUYER_G,
      merchant_id_hex: null,
      notes: null,
      created_at: nowIso,
      updated_at: nowIso,
    };
    const invoiceRow = {
      id: UUID_2,
      owner_user_id: 'usr-1',
      request_id: REQ_ID,
      contact_id: UUID_1,
      merchant_id_hex: MERCHANT_HEX,
      supplier_business_name: 'Northwind Freight',
      supplier_invoice_id: 'INV-100',
      normalized_invoice_id: 'INV-100',
      invoice_key_hex: KEY_HEX,
      invoice_digest_hex: DIGEST_HEX,
      buyer_address: BUYER_G,
      expected_recipient: RECIPIENT_G,
      route_version: 1,
      asset_contract: ASSET_C,
      amount_atomic: '250000000',
      memo: 'Batch 1',
      internal_notes: null,
      expires_at: 1893456000,
      status: 'draft',
      mandate_id_hex: null,
      created_at: nowIso,
      updated_at: nowIso,
    };
    const paymentRow = {
      mandate_id_hex: MANDATE_HEX,
      merchant_id_hex: MERCHANT_HEX,
      buyer_address: BUYER_G,
      recipient_address: RECIPIENT_G,
      asset_contract: ASSET_C,
      amount_atomic: '250000000',
      route_version: 1,
      invoice_key_hex: KEY_HEX,
      invoice_digest_hex: DIGEST_HEX,
      onchain_status: 'Settled',
      tx_hash: TX_HASH,
      tx_state: 'verified_settlement',
      created_ledger: 500100,
      settled_ledger: 500175,
      settled_at: 1797600999,
      verified_at: nowIso,
      updated_at: nowIso,
    };
    const txSubRow = {
      tx_hash: TX_HASH,
      owner_user_id: 'usr-1',
      invoice_id: UUID_2,
      request_id: REQ_ID,
      mandate_id_hex: MANDATE_HEX,
      action: 'settle_mandate',
      tx_state: 'verified_settlement',
      ledger: 500175,
      error_code: null,
      error_message: null,
      created_at: nowIso,
      verified_at: nowIso,
    };

    const captured = installNeonSpy((queries) => {
      return queries.map((q) => {
        const sqlText = q.query;
        if (sqlText.includes('set_config')) return [{ set_config: String(q.params[0] ?? '') }];
        if (sqlText.includes('COUNT(*)::int AS count FROM contacts')) return [{ count: 1 }];
        if (sqlText.includes('FROM payments_cache') || sqlText.includes('INTO payments_cache'))
          return [paymentRow];
        if (sqlText.includes('FROM business_profiles') || sqlText.includes('INTO business_profiles'))
          return [profileRow];
        if (sqlText.includes('UPDATE business_profiles')) return [];
        if (sqlText.includes('DELETE FROM contacts')) return [{ id: UUID_1 }];
        if (sqlText.includes('FROM contacts') || sqlText.includes('INTO contacts') || sqlText.includes('UPDATE contacts'))
          return [contactRow];
        if (sqlText.includes('DELETE FROM invoices')) return [{ id: UUID_2 }];
        if (sqlText.includes('FROM apply_verified_invoice_sync'))
          return [{ matched_invoice_id: UUID_2, updated_status: 'settled' }];
        if (sqlText.includes('UPDATE invoices') && sqlText.includes('RETURNING id, status'))
          return [{ id: UUID_2, status: 'settled' }];
        if (sqlText.includes('FROM invoices') || sqlText.includes('INTO invoices') || sqlText.includes('UPDATE invoices'))
          return [invoiceRow];
        if (sqlText.includes('get_public_payment_request')) {
          return [
            {
              request_id: REQ_ID,
              merchant_id_hex: MERCHANT_HEX,
              supplier_business_name: 'Northwind Freight',
              supplier_invoice_id: 'INV-100',
              invoice_key_hex: KEY_HEX,
              invoice_digest_hex: DIGEST_HEX,
              buyer_address: BUYER_G,
              expected_recipient: RECIPIENT_G,
              asset_contract: ASSET_C,
              amount_atomic: '250000000',
              memo: 'Batch 1',
              expires_at: 1893456000,
              status: 'sent',
              mandate_id_hex: null,
            },
          ];
        }
        if (sqlText.includes('record_guest_tx_submission')) return [{ record_guest_tx_submission: true }];
        if (sqlText.includes('FROM tx_submissions') || sqlText.includes('INTO tx_submissions'))
          return [txSubRow];
        return [];
      });
    });

    const store = new NeonDataStore(TEST_DB_URL);

    // Exercise EVERY NeonDataStore method
    const dash = await store.getDashboardSummary('usr-1');
    expect(dash.profile?.businessName).toBe('Northwind Freight');
    expect(dash.totalInvoices).toBe(1);
    expect(dash.verifiedSettlements).toBe(1);
    expect(dash.counts.contacts).toBe(1);
    expect(dash.recentPayments).toHaveLength(1);

    expect((await store.getProfile('usr-1'))?.ownerUserId).toBe('usr-1');
    expect(
      (await store.upsertProfile('usr-1', { businessName: 'Northwind Freight' })).businessName,
    ).toBe('Northwind Freight');
    await store.updateLastSyncedLedger('usr-1', 500250);

    expect(await store.listContacts('usr-1')).toHaveLength(1);
    expect((await store.getContact('usr-1', UUID_1))?.id).toBe(UUID_1);
    expect(
      (await store.createContact('usr-1', { kind: 'buyer', displayName: 'Acme Buyer' })).id,
    ).toBe(UUID_1);
    expect((await store.updateContact('usr-1', UUID_1, { displayName: 'Acme Updated' }))?.id).toBe(
      UUID_1,
    );
    expect(await store.deleteContact('usr-1', UUID_1)).toBe(true);

    expect(await store.listInvoices('usr-1')).toHaveLength(1);
    expect((await store.getInvoice('usr-1', UUID_2))?.id).toBe(UUID_2);
    expect(
      (
        await store.createInvoice('usr-1', {
          requestId: REQ_ID,
          contactId: null,
          merchantIdHex: MERCHANT_HEX,
          supplierBusinessName: 'Northwind Freight',
          supplierInvoiceId: 'INV-100',
          normalizedInvoiceId: 'INV-100',
          invoiceKeyHex: KEY_HEX,
          invoiceDigestHex: DIGEST_HEX,
          buyerAddress: BUYER_G,
          expectedRecipient: RECIPIENT_G,
          routeVersion: 1,
          assetContract: ASSET_C,
          amountAtomic: '250000000',
          memo: null,
          internalNotes: null,
          expiresAt: 1893456000,
          status: 'draft',
        })
      ).id,
    ).toBe(UUID_2);
    expect((await store.updateInvoice('usr-1', UUID_2, { status: 'sent' }))?.id).toBe(UUID_2);
    expect(await store.deleteDraftInvoice('usr-1', UUID_2)).toBe('deleted');

    expect((await store.getPublicPaymentRequest(REQ_ID))?.request_id).toBe(REQ_ID);
    expect(
      (
        await store.upsertPaymentCache({
          mandateIdHex: MANDATE_HEX,
          merchantIdHex: MERCHANT_HEX,
          buyerAddress: BUYER_G,
          recipientAddress: RECIPIENT_G,
          assetContract: ASSET_C,
          amountAtomic: '250000000',
          routeVersion: 1,
          invoiceKeyHex: KEY_HEX,
          invoiceDigestHex: DIGEST_HEX,
          onchainStatus: 'Settled',
          txHash: TX_HASH,
          txState: 'verified_settlement',
          createdLedger: 500100,
          settledLedger: 500175,
          settledAt: 1797600999,
        })
      ).mandateIdHex,
    ).toBe(MANDATE_HEX);
    expect(await store.listOwnerPayments('usr-1')).toHaveLength(1);
    expect((await store.getPaymentByMandateId(MANDATE_HEX))?.mandateIdHex).toBe(MANDATE_HEX);

    expect(
      (
        await store.recordTxSubmission({
          txHash: TX_HASH,
          ownerUserId: 'usr-1',
          action: 'settle_mandate',
          txState: 'verified_settlement',
          ledger: 500175,
        })
      )?.txHash,
    ).toBe(TX_HASH);
    expect(
      (
        await store.recordTxSubmission({
          txHash: TX_HASH,
          ownerUserId: null,
          requestId: REQ_ID,
          action: 'settle_mandate',
          txState: 'submitted',
          ledger: null,
        })
      )?.requestId,
    ).toBe(REQ_ID);
    expect(await store.listOwnerTxSubmissions('usr-1')).toHaveLength(1);

    expect(
      (
        await store.applyVerifiedInvoiceSync({
          requestId: REQ_ID,
          merchantIdHex: MERCHANT_HEX,
          invoiceKeyHex: KEY_HEX,
          mandateIdHex: MANDATE_HEX,
          newStatus: 'settled',
        })
      ).matched,
    ).toBe(true);
    expect(
      (
        await store.applyVerifiedInvoiceSync({
          ownerUserId: 'usr-1',
          merchantIdHex: MERCHANT_HEX,
          invoiceKeyHex: KEY_HEX,
          mandateIdHex: MANDATE_HEX,
          newStatus: 'settled',
        })
      ).matched,
    ).toBe(true);

    // Every single batch must:
    // 1. Strip channel_binding from Neon-Connection-String
    // 2. Start with transaction-local set_config('app.current_user_id', ..., true)
    // 3. Explicitly cast every $N SQL placeholder
    expect(captured.length).toBeGreaterThanOrEqual(20);
    for (const batch of captured) {
      expect(batch.connectionStringHeader).not.toContain('channel_binding');
      expect(batch.queries.length).toBeGreaterThanOrEqual(2);
      expect(batch.queries[0].query).toContain("set_config('app.current_user_id'");
      expect(batch.queries[0].query).toContain(', true)');
      for (const q of batch.queries) {
        assertAllPlaceholdersExplicitlyCast(q.query);
      }
    }
  });
});

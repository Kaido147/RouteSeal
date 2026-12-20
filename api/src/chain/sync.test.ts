import {
  Account,
  Address,
  BASE_FEE,
  Contract,
  TransactionBuilder,
  nativeToScVal,
  rpc,
  xdr,
} from '@stellar/stellar-sdk';
import { generateKeyPair, SignJWT } from 'jose';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import { createApiApp } from '../app.ts';
import type { JwtVerificationKey } from '../auth/jwt.ts';
import {
  DEFAULT_ALLOWED_ASSET_CONTRACT_ID,
  DEFAULT_ROUTESEAL_CONTRACT_ID,
  DEFAULT_TESTNET_RPC_URL,
  EXPECTED_TESTNET_PASSPHRASE,
  type ApiConfig,
} from '../config.ts';
import { InMemoryDevStore } from '../db/repository.ts';
import { hexToBytes32 } from '../invoice/canonical.ts';
import type {
  StellarSyncRpcClient,
  SyncEventRecord,
  SyncGetEventsResponse,
  SyncGetTransactionResponse,
} from './sync.ts';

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
const ISSUER_G = 'GCEZWKCA5VLDNRLN3RPRJMRZOX3Z6G5CHCGSNFHEYVXM3XOJMDS674JZ';
const OTHER_CONTRACT_ID = 'CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC';

const MERCHANT_ID_HEX = '0102030405060708090a0b0c0d0e0f101112131415161718191a1b1c1d1e1f20';
const OTHER_MERCHANT_ID_HEX = 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa';
const MANDATE_ID_HEX = '1111111111111111111111111111111111111111111111111111111111111111';
const IDENTITY_DIGEST_HEX = '2222222222222222222222222222222222222222222222222222222222222222';
const TX_HASH_SETTLE = '9549d798939b8318d9f17eb3f703f6d2b2c24bf7bff5171e0a50ad6132710ad6';
const TX_HASH_CREATE = '3333333333333333333333333333333333333333333333333333333333333333';

function sortedMap(entries: Array<[string, xdr.ScVal]>): xdr.ScVal {
  const sorted = [...entries].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  return xdr.ScVal.scvMap(
    sorted.map(([k, v]) => new xdr.ScMapEntry({ key: xdr.ScVal.scvSymbol(k), val: v })),
  );
}

function makeInvokeEnvelope(contractId: string, fnName: string): xdr.TransactionEnvelope {
  const source = new Account(BUYER_G, '1');
  const contract = new Contract(contractId);
  const tx = new TransactionBuilder(source, {
    fee: BASE_FEE,
    networkPassphrase: EXPECTED_TESTNET_PASSPHRASE,
  })
    .addOperation(contract.call(fnName, xdr.ScVal.scvBytes(hexToBytes32(MANDATE_ID_HEX))))
    .setTimeout(30)
    .build();
  return tx.toEnvelope();
}

function encodeMandateScVal(params: {
  mandateId: string;
  merchantId: string;
  invoiceKey: string;
  invoiceDigest: string;
  status: 1 | 2 | 3 | 4;
  settledLedger: number | null;
  settledAt: number | null;
}): xdr.ScVal {
  return sortedMap([
    ['mandate_id', xdr.ScVal.scvBytes(hexToBytes32(params.mandateId))],
    ['buyer', Address.fromString(BUYER_G).toScVal()],
    ['merchant_id', xdr.ScVal.scvBytes(hexToBytes32(params.merchantId))],
    ['invoice_key', xdr.ScVal.scvBytes(hexToBytes32(params.invoiceKey))],
    ['invoice_digest', xdr.ScVal.scvBytes(hexToBytes32(params.invoiceDigest))],
    ['asset', Address.fromString(DEFAULT_ALLOWED_ASSET_CONTRACT_ID).toScVal()],
    ['amount_atomic', nativeToScVal(1250000000n, { type: 'i128' })],
    ['recipient', Address.fromString(RECIPIENT_G).toScVal()],
    ['route_version', xdr.ScVal.scvU32(1)],
    ['expires_at', nativeToScVal(1797724800n, { type: 'u64' })],
    ['created_ledger', xdr.ScVal.scvU32(500100)],
    ['created_at', nativeToScVal(1797600000n, { type: 'u64' })],
    ['status', xdr.ScVal.scvU32(params.status)],
    [
      'settled_ledger',
      params.settledLedger === null ? xdr.ScVal.scvVoid() : xdr.ScVal.scvU32(params.settledLedger),
    ],
    [
      'settled_at',
      params.settledAt === null
        ? xdr.ScVal.scvVoid()
        : nativeToScVal(BigInt(params.settledAt), { type: 'u64' }),
    ],
  ]);
}

function encodeReceiptScVal(params: {
  mandateId: string;
  merchantId: string;
  invoiceDigest: string;
  settledLedger: number;
  settledAt: number;
}): xdr.ScVal {
  return sortedMap([
    ['mandate_id', xdr.ScVal.scvBytes(hexToBytes32(params.mandateId))],
    ['merchant_id', xdr.ScVal.scvBytes(hexToBytes32(params.merchantId))],
    ['invoice_digest', xdr.ScVal.scvBytes(hexToBytes32(params.invoiceDigest))],
    ['buyer', Address.fromString(BUYER_G).toScVal()],
    ['recipient', Address.fromString(RECIPIENT_G).toScVal()],
    ['route_version', xdr.ScVal.scvU32(1)],
    ['asset', Address.fromString(DEFAULT_ALLOWED_ASSET_CONTRACT_ID).toScVal()],
    ['amount_atomic', nativeToScVal(1250000000n, { type: 'i128' })],
    ['settled_ledger', xdr.ScVal.scvU32(params.settledLedger)],
    ['settled_at', nativeToScVal(BigInt(params.settledAt), { type: 'u64' })],
    ['issuer', Address.fromString(ISSUER_G).toScVal()],
    ['identity_digest_snapshot', xdr.ScVal.scvBytes(hexToBytes32(IDENTITY_DIGEST_HEX))],
  ]);
}

function makeSettledEvent(params: {
  txHash: string;
  ledger: number;
  mandateId: string;
  merchantId: string;
  invoiceDigest: string;
  id?: string;
}): SyncEventRecord {
  return {
    id: params.id ?? `${params.ledger}-0001`,
    ledger: params.ledger,
    txHash: params.txHash,
    contractId: DEFAULT_ROUTESEAL_CONTRACT_ID,
    topic: [
      xdr.ScVal.scvSymbol('mandate_settled'),
      xdr.ScVal.scvBytes(hexToBytes32(params.mandateId)),
      xdr.ScVal.scvBytes(hexToBytes32(params.merchantId)),
      Address.fromString(BUYER_G).toScVal(),
    ],
    value: sortedMap([
      ['recipient', Address.fromString(RECIPIENT_G).toScVal()],
      ['asset', Address.fromString(DEFAULT_ALLOWED_ASSET_CONTRACT_ID).toScVal()],
      ['amount_atomic', nativeToScVal(1250000000n, { type: 'i128' })],
      ['route_version', xdr.ScVal.scvU32(1)],
      ['invoice_digest', xdr.ScVal.scvBytes(hexToBytes32(params.invoiceDigest))],
      ['settled_ledger', xdr.ScVal.scvU32(params.ledger)],
    ]),
  };
}

function makeCreatedEvent(params: {
  txHash: string;
  ledger: number;
  mandateId: string;
  merchantId: string;
  invoiceKey: string;
  invoiceDigest: string;
}): SyncEventRecord {
  return {
    id: `${params.ledger}-0002`,
    ledger: params.ledger,
    txHash: params.txHash,
    contractId: DEFAULT_ROUTESEAL_CONTRACT_ID,
    topic: [
      xdr.ScVal.scvSymbol('mandate_created'),
      xdr.ScVal.scvBytes(hexToBytes32(params.mandateId)),
      Address.fromString(BUYER_G).toScVal(),
      xdr.ScVal.scvBytes(hexToBytes32(params.merchantId)),
    ],
    value: sortedMap([
      ['invoice_key', xdr.ScVal.scvBytes(hexToBytes32(params.invoiceKey))],
      ['invoice_digest', xdr.ScVal.scvBytes(hexToBytes32(params.invoiceDigest))],
      ['asset', Address.fromString(DEFAULT_ALLOWED_ASSET_CONTRACT_ID).toScVal()],
      ['amount_atomic', nativeToScVal(1250000000n, { type: 'i128' })],
      ['recipient', Address.fromString(RECIPIENT_G).toScVal()],
      ['route_version', xdr.ScVal.scvU32(1)],
      ['expires_at', nativeToScVal(1797724800n, { type: 'u64' })],
    ]),
  };
}

function inspectSimMethod(tx: Parameters<StellarSyncRpcClient['simulateTransaction']>[0]): string {
  const op = tx.operations[0];
  if (op?.type === 'invokeHostFunction' && op.func?.type === 'hostFunctionTypeInvokeContract') {
    return op.func.invokeContract.functionName.toString();
  }
  return '';
}

function okSim(retval: xdr.ScVal): rpc.Api.SimulateTransactionResponse {
  return {
    id: 'sim-1',
    latestLedger: 500200,
    events: [],
    result: {
      retval,
      auth: [],
    },
    minResourceFee: '100',
    transactionData: {} as never,
    stateChanges: [],
  } as unknown as rpc.Api.SimulateTransactionResponse;
}

describe('api/src/chain/sync — Anti-spoofing POST /api/sync/tx & bounded POST /api/sync/refresh', () => {
  let privateKey: Parameters<SignJWT['sign']>[0];
  let publicKey: JwtVerificationKey;

  beforeAll(async () => {
    const pair = await generateKeyPair('EdDSA', { crv: 'Ed25519' });
    privateKey = pair.privateKey;
    publicKey = pair.publicKey;
  });

  async function signUserJwt(userId: string): Promise<string> {
    return new SignJWT({})
      .setProtectedHeader({ alg: 'EdDSA', typ: 'JWT' })
      .setIssuer(TEST_ISSUER)
      .setSubject(userId)
      .setIssuedAt()
      .setExpirationTime('15m')
      .sign(privateKey);
  }

  async function createSentInvoice(
    app: ReturnType<typeof createApiApp>,
    token: string,
  ): Promise<{ id: string; requestId: string; invoiceKeyHex: string; invoiceDigestHex: string }> {
    const res = await app.request('/api/invoices', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        merchantIdHex: MERCHANT_ID_HEX,
        supplierBusinessName: 'Acme Supplier',
        supplierInvoiceId: 'INV-SYNC-001',
        buyerAddress: BUYER_G,
        expectedRecipient: RECIPIENT_G,
        routeVersion: 1,
        amountAtomic: '1250000000',
        expiresAt: 1797724800,
        status: 'sent',
      }),
    });
    expect(res.status).toBe(201);
    const body = (await res.json()) as {
      invoice: { id: string; requestId: string; invoiceKeyHex: string; invoiceDigestHex: string };
    };
    return body.invoice;
  }

  it('ignores spoofed settled claims in body when RPC returns NOT_FOUND (records submitted only)', async () => {
    const store = new InMemoryDevStore();
    const rpcClient: StellarSyncRpcClient = {
      getTransaction: vi.fn(async () => ({ status: 'NOT_FOUND', txHash: TX_HASH_SETTLE })),
      getEvents: vi.fn(async () => ({ events: [] })),
      getHealth: vi.fn(async () => ({ status: 'healthy', oldestLedger: 400000, latestLedger: 500200 })),
      simulateTransaction: vi.fn(),
    };
    const app = createApiApp({ config: TEST_CONFIG, store, rpcClient, verificationKey: publicKey });
    const token = await signUserJwt('owner-1');
    const inv = await createSentInvoice(app, token);

    // Guest sends spoofed settled fields in JSON payload — MUST be ignored
    const res = await app.request('/api/sync/tx', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        txHash: TX_HASH_SETTLE,
        requestId: inv.requestId,
        status: 'settled',
        txState: 'verified_settlement',
        amountAtomic: '9999999999',
      }),
    });

    expect(res.status).toBe(200);
    const body = (await res.json()) as { txState: string; invoiceUpdated: boolean };
    expect(body.txState).toBe('submitted');
    expect(body.invoiceUpdated).toBe(false);

    // Invoice MUST still be 'sent'
    const publicReq = await store.getPublicPaymentRequest(inv.requestId);
    expect(publicReq?.status).toBe('sent');
    expect(publicReq?.mandate_id_hex).toBeNull();
  });

  it('rejects a SUCCESS transaction targeting the wrong contract with 409 CONTRACT_MISMATCH', async () => {
    const store = new InMemoryDevStore();
    const rpcClient: StellarSyncRpcClient = {
      getTransaction: vi.fn(async (): Promise<SyncGetTransactionResponse> => ({
        status: 'SUCCESS',
        ledger: 500150,
        txHash: TX_HASH_SETTLE,
        envelopeXdr: makeInvokeEnvelope(OTHER_CONTRACT_ID, 'settle_mandate'),
      })),
      getEvents: vi.fn(async () => ({ events: [] })),
      getHealth: vi.fn(async () => ({ status: 'healthy', oldestLedger: 400000, latestLedger: 500200 })),
      simulateTransaction: vi.fn(),
    };
    const app = createApiApp({ config: TEST_CONFIG, store, rpcClient, verificationKey: publicKey });
    const token = await signUserJwt('owner-1');
    const inv = await createSentInvoice(app, token);

    const res = await app.request('/api/sync/tx', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ txHash: TX_HASH_SETTLE, requestId: inv.requestId }),
    });

    expect(res.status).toBe(409);
    const body = (await res.json()) as { error: { code: string } };
    expect(body.error.code).toBe('CONTRACT_MISMATCH');

    const publicReq = await store.getPublicPaymentRequest(inv.requestId);
    expect(publicReq?.status).toBe('sent');
  });

  it('rejects guest tx whose on-chain (merchant_id, invoice_key) does not match target requestId with 409', async () => {
    const store = new InMemoryDevStore();
    const settledLedger = 500155;

    const app = createApiApp({
      config: TEST_CONFIG,
      store,
      verificationKey: publicKey,
      rpcClient: {
        getTransaction: vi.fn(async () => ({
          status: 'SUCCESS',
          ledger: settledLedger,
          txHash: TX_HASH_SETTLE,
          envelopeXdr: makeInvokeEnvelope(DEFAULT_ROUTESEAL_CONTRACT_ID, 'settle_mandate'),
        })),
        getEvents: vi.fn(async () => ({
          events: [
            makeSettledEvent({
              txHash: TX_HASH_SETTLE,
              ledger: settledLedger,
              mandateId: MANDATE_ID_HEX,
              merchantId: OTHER_MERCHANT_ID_HEX,
              invoiceDigest: IDENTITY_DIGEST_HEX,
            }),
          ],
        })),
        getHealth: vi.fn(async () => ({ status: 'healthy', oldestLedger: 400000, latestLedger: 500200 })),
        simulateTransaction: vi.fn(async (tx) => {
          const fn = inspectSimMethod(tx);
          if (fn === 'get_mandate') {
            return okSim(
              encodeMandateScVal({
                mandateId: MANDATE_ID_HEX,
                merchantId: OTHER_MERCHANT_ID_HEX,
                invoiceKey: IDENTITY_DIGEST_HEX,
                invoiceDigest: IDENTITY_DIGEST_HEX,
                status: 2,
                settledLedger,
                settledAt: 1797600500,
              }),
            );
          }
          return okSim(
            encodeReceiptScVal({
              mandateId: MANDATE_ID_HEX,
              merchantId: OTHER_MERCHANT_ID_HEX,
              invoiceDigest: IDENTITY_DIGEST_HEX,
              settledLedger,
              settledAt: 1797600500,
            }),
          );
        }),
      },
    });

    const token = await signUserJwt('owner-1');
    const inv = await createSentInvoice(app, token);

    const res = await app.request('/api/sync/tx', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ txHash: TX_HASH_SETTLE, requestId: inv.requestId }),
    });

    expect(res.status).toBe(409);
    const body = (await res.json()) as { error: { code: string } };
    expect(body.error.code).toBe('INVOICE_BINDING_MISMATCH');

    // Target invoice MUST remain unmodified
    const publicReq = await store.getPublicPaymentRequest(inv.requestId);
    expect(publicReq?.status).toBe('sent');
    expect(publicReq?.mandate_id_hex).toBeNull();
  });

  it('rejects MandateSettled when get_receipt().settledLedger !== tx.ledger with 409 RECEIPT_LEDGER_MISMATCH', async () => {
    const store = new InMemoryDevStore();
    const token = await signUserJwt('owner-1');
    const txLedger = 500160;
    let targetInvoiceKey = '';
    let targetInvoiceDigest = '';

    const rpcClient: StellarSyncRpcClient = {
      getTransaction: vi.fn(async () => ({
        status: 'SUCCESS',
        ledger: txLedger,
        txHash: TX_HASH_SETTLE,
        envelopeXdr: makeInvokeEnvelope(DEFAULT_ROUTESEAL_CONTRACT_ID, 'settle_mandate'),
      })),
      getEvents: vi.fn(async () => ({
        events: [
          makeSettledEvent({
            txHash: TX_HASH_SETTLE,
            ledger: txLedger,
            mandateId: MANDATE_ID_HEX,
            merchantId: MERCHANT_ID_HEX,
            invoiceDigest: targetInvoiceDigest,
          }),
        ],
      })),
      getHealth: vi.fn(async () => ({ status: 'healthy', oldestLedger: 400000, latestLedger: 500200 })),
      simulateTransaction: vi.fn(async (tx) => {
        const fn = inspectSimMethod(tx);
        if (fn === 'get_mandate') {
          return okSim(
            encodeMandateScVal({
              mandateId: MANDATE_ID_HEX,
              merchantId: MERCHANT_ID_HEX,
              invoiceKey: targetInvoiceKey,
              invoiceDigest: targetInvoiceDigest,
              status: 2,
              settledLedger: txLedger - 5, // mismatched ledger!
              settledAt: 1797600500,
            }),
          );
        }
        return okSim(
          encodeReceiptScVal({
            mandateId: MANDATE_ID_HEX,
            merchantId: MERCHANT_ID_HEX,
            invoiceDigest: targetInvoiceDigest,
            settledLedger: txLedger - 5, // mismatched ledger!
            settledAt: 1797600500,
          }),
        );
      }),
    };

    const app = createApiApp({ config: TEST_CONFIG, store, rpcClient, verificationKey: publicKey });
    const inv = await createSentInvoice(app, token);
    targetInvoiceKey = inv.invoiceKeyHex;
    targetInvoiceDigest = inv.invoiceDigestHex;

    const res = await app.request('/api/sync/tx', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ txHash: TX_HASH_SETTLE, requestId: inv.requestId }),
    });

    expect(res.status).toBe(409);
    const body = (await res.json()) as { error: { code: string } };
    expect(body.error.code).toBe('RECEIPT_LEDGER_MISMATCH');
  });

  it('accepts valid MandateCreated then MandateSettled + get_receipt cross-check for guest /pay/:requestId', async () => {
    const store = new InMemoryDevStore();
    const token = await signUserJwt('owner-1');
    const createLedger = 500110;
    const settleLedger = 500175;
    let targetInvoiceKey = '';
    let targetInvoiceDigest = '';
    let phase: 'create' | 'settle' = 'create';

    const rpcClient: StellarSyncRpcClient = {
      getTransaction: vi.fn(async (hash) => ({
        status: 'SUCCESS',
        ledger: phase === 'create' ? createLedger : settleLedger,
        txHash: hash,
        envelopeXdr: makeInvokeEnvelope(
          DEFAULT_ROUTESEAL_CONTRACT_ID,
          phase === 'create' ? 'create_mandate' : 'settle_mandate',
        ),
      })),
      getEvents: vi.fn(async () => ({
        events:
          phase === 'create'
            ? [
                makeCreatedEvent({
                  txHash: TX_HASH_CREATE,
                  ledger: createLedger,
                  mandateId: MANDATE_ID_HEX,
                  merchantId: MERCHANT_ID_HEX,
                  invoiceKey: targetInvoiceKey,
                  invoiceDigest: targetInvoiceDigest,
                }),
              ]
            : [
                makeSettledEvent({
                  txHash: TX_HASH_SETTLE,
                  ledger: settleLedger,
                  mandateId: MANDATE_ID_HEX,
                  merchantId: MERCHANT_ID_HEX,
                  invoiceDigest: targetInvoiceDigest,
                }),
              ],
      })),
      getHealth: vi.fn(async () => ({ status: 'healthy', oldestLedger: 400000, latestLedger: 500200 })),
      simulateTransaction: vi.fn(async (tx) => {
        const fn = inspectSimMethod(tx);
        if (fn === 'get_mandate') {
          return okSim(
            encodeMandateScVal({
              mandateId: MANDATE_ID_HEX,
              merchantId: MERCHANT_ID_HEX,
              invoiceKey: targetInvoiceKey,
              invoiceDigest: targetInvoiceDigest,
              status: phase === 'create' ? 1 : 2,
              settledLedger: phase === 'create' ? null : settleLedger,
              settledAt: phase === 'create' ? null : 1797600999,
            }),
          );
        }
        return okSim(
          encodeReceiptScVal({
            mandateId: MANDATE_ID_HEX,
            merchantId: MERCHANT_ID_HEX,
            invoiceDigest: targetInvoiceDigest,
            settledLedger: settleLedger,
            settledAt: 1797600999,
          }),
        );
      }),
    };

    const app = createApiApp({ config: TEST_CONFIG, store, rpcClient, verificationKey: publicKey });
    const inv = await createSentInvoice(app, token);
    targetInvoiceKey = inv.invoiceKeyHex;
    targetInvoiceDigest = inv.invoiceDigestHex;

    // 1. Guest syncs MandateCreated -> invoice becomes approved, txState = pending_confirmation
    const createSyncRes = await app.request('/api/sync/tx', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ txHash: TX_HASH_CREATE, requestId: inv.requestId }),
    });
    expect(createSyncRes.status).toBe(200);
    const createBody = (await createSyncRes.json()) as {
      txState: string;
      invoiceStatus: string;
      mandateIdHex: string;
    };
    expect(createBody.txState).toBe('pending_confirmation');
    expect(createBody.invoiceStatus).toBe('approved');
    expect(createBody.mandateIdHex).toBe(MANDATE_ID_HEX);

    // 2. Guest syncs MandateSettled -> invoice becomes settled, txState = verified_settlement
    phase = 'settle';
    const settleSyncRes = await app.request('/api/sync/tx', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ txHash: TX_HASH_SETTLE, requestId: inv.requestId }),
    });
    expect(settleSyncRes.status).toBe(200);
    const settleBody = (await settleSyncRes.json()) as {
      txState: string;
      invoiceUpdated: boolean;
      invoiceStatus: string;
      ledger: number;
    };
    expect(settleBody.txState).toBe('verified_settlement');
    expect(settleBody.invoiceUpdated).toBe(true);
    expect(settleBody.invoiceStatus).toBe('settled');
    expect(settleBody.ledger).toBe(settleLedger);

    // Owner dashboard & payments reflect verified settlement
    const paymentsRes = await app.request('/api/payments', {
      headers: { Authorization: `Bearer ${token}` },
    });
    expect(paymentsRes.status).toBe(200);
    const { payments } = (await paymentsRes.json()) as {
      payments: Array<{ mandateIdHex: string; txState: string; settledLedger: number }>;
    };
    expect(payments).toHaveLength(1);
    expect(payments[0].txState).toBe('verified_settlement');
    expect(payments[0].settledLedger).toBe(settleLedger);
  });

  it('POST /api/sync/refresh detects 7-day RPC retention gap, clamps startLedger, and supports cursor pagination without startLedger', async () => {
    const store = new InMemoryDevStore();
    const token = await signUserJwt('owner-refresh');

    await store.upsertProfile('owner-refresh', {
      businessName: 'Refresh Test Co',
      linkedWalletAddress: RECIPIENT_G,
      merchantIdHex: MERCHANT_ID_HEX,
    });
    // Set an old watermark well before oldestLedger to trigger gapDetected
    await store.updateLastSyncedLedger('owner-refresh', 250000);

    const capturedGetEventsCalls: rpc.Api.GetEventsRequest[] = [];
    let callCount = 0;

    const rpcClient: StellarSyncRpcClient = {
      getTransaction: vi.fn(),
      getHealth: vi.fn(async () => ({
        status: 'healthy',
        oldestLedger: 400000,
        latestLedger: 520000,
        ledgerRetentionWindow: 120960,
      })),
      getEvents: vi.fn(async (req): Promise<SyncGetEventsResponse> => {
        capturedGetEventsCalls.push(req);
        callCount++;
        if (callCount === 1) {
          // Simulate full 100-event page requiring continuation cursor
          const events: SyncEventRecord[] = Array.from({ length: 100 }, (_, i) => ({
            id: `evt-page1-${i}`,
            ledger: 400000 + i,
            txHash: TX_HASH_SETTLE,
            contractId: DEFAULT_ROUTESEAL_CONTRACT_ID,
            topic: [xdr.ScVal.scvSymbol('merchant_proposed')],
            value: xdr.ScVal.scvVoid(),
          }));
          return {
            events,
            cursor: 'cursor-page-2-token',
            oldestLedger: 400000,
            latestLedger: 520000,
          };
        }

        // Second call (cursor continuation): return 1 matching MandateSettled event
        return {
          events: [
            makeSettledEvent({
              id: 'evt-page2-0',
              txHash: TX_HASH_SETTLE,
              ledger: 519990,
              mandateId: MANDATE_ID_HEX,
              merchantId: MERCHANT_ID_HEX,
              invoiceDigest: IDENTITY_DIGEST_HEX,
            }),
          ],
          cursor: 'cursor-end',
          oldestLedger: 400000,
          latestLedger: 520000,
        };
      }),
      simulateTransaction: vi.fn(async (tx) => {
        const fn = inspectSimMethod(tx);
        if (fn === 'get_mandate') {
          return okSim(
            encodeMandateScVal({
              mandateId: MANDATE_ID_HEX,
              merchantId: MERCHANT_ID_HEX,
              invoiceKey: IDENTITY_DIGEST_HEX,
              invoiceDigest: IDENTITY_DIGEST_HEX,
              status: 2,
              settledLedger: 519990,
              settledAt: 1797601000,
            }),
          );
        }
        return okSim(
          encodeReceiptScVal({
            mandateId: MANDATE_ID_HEX,
            merchantId: MERCHANT_ID_HEX,
            invoiceDigest: IDENTITY_DIGEST_HEX,
            settledLedger: 519990,
            settledAt: 1797601000,
          }),
        );
      }),
    };

    const app = createApiApp({ config: TEST_CONFIG, store, rpcClient, verificationKey: publicKey });

    // Page 1: gapDetected = true, startLedger clamped to oldestLedger (400000), nextCursor returned
    const page1Res = await app.request('/api/sync/refresh', {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}` },
    });
    expect(page1Res.status).toBe(200);
    const page1 = (await page1Res.json()) as {
      syncedCount: number;
      scannedEvents: number;
      gapDetected: boolean;
      nextCursor: string | null;
      lastSyncedLedger: number | null;
      oldestLedger: number;
      retentionNotice: string;
    };

    expect(page1.gapDetected).toBe(true);
    expect(page1.scannedEvents).toBe(100);
    expect(page1.nextCursor).toBe('cursor-page-2-token');
    expect(page1.oldestLedger).toBe(400000);
    expect(page1.retentionNotice).toContain('gap detected');
    // Must NOT prematurely advance lastSyncedLedger before pagination finishes
    expect(page1.lastSyncedLedger).toBe(250000);

    expect(capturedGetEventsCalls[0]).toMatchObject({
      startLedger: 400000,
      limit: 100,
    });
    expect('cursor' in capturedGetEventsCalls[0]).toBe(false);

    // Page 2: pass cursor -> MUST omit startLedger and sync the verified settlement!
    const page2Res = await app.request('/api/sync/refresh', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ cursor: page1.nextCursor }),
    });
    expect(page2Res.status).toBe(200);
    const page2 = (await page2Res.json()) as {
      syncedCount: number;
      nextCursor: string | null;
      lastSyncedLedger: number | null;
    };

    expect(page2.syncedCount).toBe(1);
    expect(page2.nextCursor).toBeNull();
    expect(page2.lastSyncedLedger).toBe(520000);

    expect(capturedGetEventsCalls[1]).toMatchObject({
      cursor: 'cursor-page-2-token',
      limit: 100,
    });
    expect('startLedger' in capturedGetEventsCalls[1]).toBe(false);
    expect('endLedger' in capturedGetEventsCalls[1]).toBe(false);
  });
});

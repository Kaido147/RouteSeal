import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  Account,
  Address,
  BASE_FEE,
  Contract,
  Transaction,
  TransactionBuilder,
  nativeToScVal,
  rpc,
  scValToNative,
  xdr,
} from '@stellar/stellar-sdk';
import { describe, expect, it, vi } from 'vitest';
import { formatAtomicToDecimal } from '../amount/index.ts';
import { EXPECTED_TESTNET_PASSPHRASE, explorerTxUrl } from '../config.ts';
import {
  encodeContractConfig,
  encodeInvoiceIndex,
  encodeMandate,
  encodeMerchant,
  encodeSettlementReceipt,
} from '../contract/scval.ts';
import {
  DEMO_VERIFIED_INVOICE_ID,
  DEMO_VERIFIED_MANDATE_ID,
  DEMO_VERIFIED_TX_HASH,
  READONLY_SOURCE_ACCOUNT,
  formatAtomicAmount,
  verifyMandateProof,
  type VerifierDeps,
  type VerifierGetEventsResponse,
  type VerifierGetTransactionResponse,
  type VerifierHealthResponse,
  type VerifierRpcClient,
} from './index.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const EVIDENCE_PATH = path.resolve(__dirname, '../../../../deployments/testnet-evidence.json');

interface EvidenceFixture {
  runId: string;
  network: {
    passphrase: string;
    rpcUrl: string;
    horizonUrl: string;
  };
  deployment: {
    contractId: string;
    assetContractId: string;
    assetCode: string;
    assetIssuer: string;
  };
  sec04: {
    health: {
      status: string;
      latestLedger: number;
      latestLedgerCloseTime: string;
      oldestLedger: number;
      ledgerRetentionWindow: number;
    };
    config: {
      allowed_asset: string;
      issuer: string;
      schema_version: number;
    };
    merchantId: string;
    ledgers: {
      acceptMerchant: number;
      createMandateV1: number;
      settleMandateV1: number;
    };
  };
  sec01: {
    happyPathV1: {
      mandateId: string;
      invoiceKey: string;
      invoiceDigest: string;
      amountAtomic: string;
      settleTxHash: string;
      settledLedger: number;
      receipt: {
        amount_atomic: string;
        asset: string;
        buyer: string;
        identity_digest_snapshot: string;
        invoice_digest: string;
        issuer: string;
        mandate_id: string;
        merchant_id: string;
        recipient: string;
        route_version: number;
        settled_at: string;
        settled_ledger: number;
      };
      invoiceIndex: {
        active_mandate: string | null;
        buyer: string;
        invoice_key: string;
        merchant_id: string;
        revision: number;
        settled_mandate: string | null;
      };
      mandateSettledEvent: {
        eventId: string;
        ledger: number;
        txHash: string;
      };
    };
  };
}

const EVIDENCE: EvidenceFixture = JSON.parse(fs.readFileSync(EVIDENCE_PATH, 'utf8'));

function hexToBytes(hex: string): Uint8Array {
  const out = new Uint8Array(hex.length / 2);
  for (let i = 0; i < out.length; i++) {
    out[i] = Number.parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  }
  return out;
}

function scMapStruct(entries: Array<[string, xdr.ScVal]>): xdr.ScVal {
  const sorted = [...entries].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  return xdr.ScVal.scvMap(
    sorted.map(
      ([k, v]) =>
        new xdr.ScMapEntry({
          key: xdr.ScVal.scvSymbol(k),
          val: v,
        }),
    ),
  );
}

function encodeConfigScVal(cfg: {
  issuer: string;
  allowed_asset: string;
  schema_version: number;
}): xdr.ScVal {
  return scMapStruct([
    ['issuer', Address.fromString(cfg.issuer).toScVal()],
    ['allowed_asset', Address.fromString(cfg.allowed_asset).toScVal()],
    ['schema_version', nativeToScVal(cfg.schema_version, { type: 'u32' })],
  ]);
}

function encodeMerchantScVal(m: {
  merchant_id: string;
  issuer: string;
  admin: string;
  identity_digest: string;
  active_recipient: string;
  route_version: number;
  status: number;
  created_ledger: number;
  updated_ledger: number;
}): xdr.ScVal {
  return scMapStruct([
    ['merchant_id', xdr.ScVal.scvBytes(hexToBytes(m.merchant_id))],
    ['issuer', Address.fromString(m.issuer).toScVal()],
    ['admin', Address.fromString(m.admin).toScVal()],
    ['identity_digest', xdr.ScVal.scvBytes(hexToBytes(m.identity_digest))],
    ['active_recipient', Address.fromString(m.active_recipient).toScVal()],
    ['route_version', nativeToScVal(m.route_version, { type: 'u32' })],
    ['status', nativeToScVal(m.status, { type: 'u32' })],
    ['created_ledger', nativeToScVal(m.created_ledger, { type: 'u32' })],
    ['updated_ledger', nativeToScVal(m.updated_ledger, { type: 'u32' })],
  ]);
}

function encodeMandateScVal(m: {
  mandate_id: string;
  buyer: string;
  merchant_id: string;
  invoice_key: string;
  invoice_digest: string;
  asset: string;
  amount_atomic: string;
  recipient: string;
  route_version: number;
  expires_at: number;
  created_ledger: number;
  created_at: number;
  status: number;
  settled_ledger: number | null;
  settled_at: number | null;
}): xdr.ScVal {
  return scMapStruct([
    ['mandate_id', xdr.ScVal.scvBytes(hexToBytes(m.mandate_id))],
    ['buyer', Address.fromString(m.buyer).toScVal()],
    ['merchant_id', xdr.ScVal.scvBytes(hexToBytes(m.merchant_id))],
    ['invoice_key', xdr.ScVal.scvBytes(hexToBytes(m.invoice_key))],
    ['invoice_digest', xdr.ScVal.scvBytes(hexToBytes(m.invoice_digest))],
    ['asset', Address.fromString(m.asset).toScVal()],
    ['amount_atomic', nativeToScVal(BigInt(m.amount_atomic), { type: 'i128' })],
    ['recipient', Address.fromString(m.recipient).toScVal()],
    ['route_version', nativeToScVal(m.route_version, { type: 'u32' })],
    ['expires_at', nativeToScVal(BigInt(m.expires_at), { type: 'u64' })],
    ['created_ledger', nativeToScVal(m.created_ledger, { type: 'u32' })],
    ['created_at', nativeToScVal(BigInt(m.created_at), { type: 'u64' })],
    ['status', nativeToScVal(m.status, { type: 'u32' })],
    [
      'settled_ledger',
      m.settled_ledger === null
        ? xdr.ScVal.scvVoid()
        : nativeToScVal(m.settled_ledger, { type: 'u32' }),
    ],
    [
      'settled_at',
      m.settled_at === null
        ? xdr.ScVal.scvVoid()
        : nativeToScVal(BigInt(m.settled_at), { type: 'u64' }),
    ],
  ]);
}

function encodeInvoiceIndexScVal(idx: {
  buyer: string;
  merchant_id: string;
  invoice_key: string;
  active_mandate: string | null;
  settled_mandate: string | null;
  revision: number;
}): xdr.ScVal {
  return scMapStruct([
    ['buyer', Address.fromString(idx.buyer).toScVal()],
    ['merchant_id', xdr.ScVal.scvBytes(hexToBytes(idx.merchant_id))],
    ['invoice_key', xdr.ScVal.scvBytes(hexToBytes(idx.invoice_key))],
    [
      'active_mandate',
      idx.active_mandate === null
        ? xdr.ScVal.scvVoid()
        : xdr.ScVal.scvBytes(hexToBytes(idx.active_mandate)),
    ],
    [
      'settled_mandate',
      idx.settled_mandate === null
        ? xdr.ScVal.scvVoid()
        : xdr.ScVal.scvBytes(hexToBytes(idx.settled_mandate)),
    ],
    ['revision', nativeToScVal(idx.revision, { type: 'u32' })],
  ]);
}

function encodeReceiptScVal(r: {
  mandate_id: string;
  merchant_id: string;
  invoice_digest: string;
  buyer: string;
  recipient: string;
  route_version: number;
  asset: string;
  amount_atomic: string;
  settled_ledger: number;
  settled_at: number;
  issuer: string;
  identity_digest_snapshot: string;
}): xdr.ScVal {
  return scMapStruct([
    ['mandate_id', xdr.ScVal.scvBytes(hexToBytes(r.mandate_id))],
    ['merchant_id', xdr.ScVal.scvBytes(hexToBytes(r.merchant_id))],
    ['invoice_digest', xdr.ScVal.scvBytes(hexToBytes(r.invoice_digest))],
    ['buyer', Address.fromString(r.buyer).toScVal()],
    ['recipient', Address.fromString(r.recipient).toScVal()],
    ['route_version', nativeToScVal(r.route_version, { type: 'u32' })],
    ['asset', Address.fromString(r.asset).toScVal()],
    ['amount_atomic', nativeToScVal(BigInt(r.amount_atomic), { type: 'i128' })],
    ['settled_ledger', nativeToScVal(r.settled_ledger, { type: 'u32' })],
    ['settled_at', nativeToScVal(BigInt(r.settled_at), { type: 'u64' })],
    ['issuer', Address.fromString(r.issuer).toScVal()],
    ['identity_digest_snapshot', xdr.ScVal.scvBytes(hexToBytes(r.identity_digest_snapshot))],
  ]);
}

function makeSimSuccess(retval: xdr.ScVal): rpc.Api.SimulateTransactionSuccessResponse {
  return {
    id: 'sim-1',
    latestLedger: EVIDENCE.sec04.health.latestLedger,
    events: [],
    _parsed: true,
    transactionData: {} as rpc.Api.SimulateTransactionSuccessResponse['transactionData'],
    minResourceFee: '100',
    result: {
      auth: [],
      retval,
    },
  };
}

function makeSimError(error: string): rpc.Api.SimulateTransactionErrorResponse {
  return {
    id: 'sim-err',
    latestLedger: EVIDENCE.sec04.health.latestLedger,
    events: [],
    _parsed: true,
    error,
  };
}

function extractSimulatedMethod(tx: Parameters<VerifierRpcClient['simulateTransaction']>[0]): {
  source: string;
  contractId: string;
  fnName: string;
  args: xdr.ScVal[];
} {
  if (!(tx instanceof Transaction)) {
    throw new Error('Expected inner Transaction, not FeeBumpTransaction');
  }
  const op = tx.operations[0];
  if (!op || op.type !== 'invokeHostFunction' || op.func.type !== 'hostFunctionTypeInvokeContract') {
    throw new Error('Expected invokeContract operation');
  }
  const invoke = op.func.invokeContract;
  return {
    source: tx.source,
    contractId: Address.fromScAddress(invoke.contractAddress).toString(),
    fnName: invoke.functionName.toString(),
    args: invoke.args,
  };
}

function buildSettlementEnvelopeXdr(contractId: string, mandateIdHex: string): string {
  const source = new Account(EVIDENCE.sec01.happyPathV1.receipt.buyer, '1');
  const contract = new Contract(contractId);
  const tx = new TransactionBuilder(source, {
    fee: BASE_FEE,
    networkPassphrase: EXPECTED_TESTNET_PASSPHRASE,
  })
    .addOperation(contract.call('settle_mandate', xdr.ScVal.scvBytes(hexToBytes(mandateIdHex))))
    .setTimeout(30)
    .build();
  return tx.toXDR();
}

const WS4_EXPIRES_AT = Number(EVIDENCE.sec04.health.latestLedgerCloseTime) + 3600;
const WS4_ADMIN = 'GCJV7RAA5SOWGE56AX4JLLZXRJ4QWVE42FVSTAUGIJEHMPKNBS4VDZU7';

function buildWs4MockState(overrides?: {
  config?: Partial<EvidenceFixture['sec04']['config']>;
  merchant?: Partial<{
    status: number;
    route_version: number;
    active_recipient: string;
  }> | null;
  mandate?: Partial<{
    status: number;
    settled_ledger: number | null;
    settled_at: number | null;
    expires_at: number;
    route_version: number;
    recipient: string;
  }> | null;
  invoiceIndex?: Partial<{
    active_mandate: string | null;
    settled_mandate: string | null;
    revision: number;
  }> | null;
  receipt?: Partial<{
    recipient: string;
    amount_atomic: string;
    settled_ledger: number;
    settled_at: number;
  }> | null;
  health?: Partial<VerifierHealthResponse>;
  events?: VerifierGetEventsResponse;
  txByHash?: Record<string, VerifierGetTransactionResponse>;
  fetchHandler?: VerifierDeps['fetch'];
  throwOnMethod?: Record<string, Error>;
}) {
  const hp = EVIDENCE.sec01.happyPathV1;
  const r = hp.receipt;

  const configData = {
    ...EVIDENCE.sec04.config,
    ...overrides?.config,
  };

  const merchantData =
    overrides?.merchant === null
      ? null
      : {
          merchant_id: r.merchant_id,
          issuer: r.issuer,
          admin: WS4_ADMIN,
          identity_digest: r.identity_digest_snapshot,
          active_recipient: r.recipient,
          route_version: r.route_version,
          status: 1, // Active
          created_ledger: EVIDENCE.sec04.ledgers.acceptMerchant,
          updated_ledger: EVIDENCE.sec04.ledgers.acceptMerchant,
          ...overrides?.merchant,
        };

  const mandateData =
    overrides?.mandate === null
      ? null
      : {
          mandate_id: hp.mandateId,
          buyer: r.buyer,
          merchant_id: r.merchant_id,
          invoice_key: hp.invoiceKey,
          invoice_digest: hp.invoiceDigest,
          asset: r.asset,
          amount_atomic: r.amount_atomic,
          recipient: r.recipient,
          route_version: r.route_version,
          expires_at: WS4_EXPIRES_AT,
          created_ledger: EVIDENCE.sec04.ledgers.createMandateV1,
          created_at: Number(EVIDENCE.sec04.health.latestLedgerCloseTime) + 10,
          status: 2, // Settled
          settled_ledger: r.settled_ledger,
          settled_at: Number(r.settled_at),
          ...overrides?.mandate,
        };

  const indexData =
    overrides?.invoiceIndex === null
      ? null
      : {
          buyer: hp.invoiceIndex.buyer,
          merchant_id: hp.invoiceIndex.merchant_id,
          invoice_key: hp.invoiceIndex.invoice_key,
          active_mandate: hp.invoiceIndex.active_mandate,
          settled_mandate: hp.invoiceIndex.settled_mandate,
          revision: hp.invoiceIndex.revision,
          ...overrides?.invoiceIndex,
        };

  const receiptData =
    overrides?.receipt === null
      ? null
      : {
          mandate_id: r.mandate_id,
          merchant_id: r.merchant_id,
          invoice_digest: r.invoice_digest,
          buyer: r.buyer,
          recipient: r.recipient,
          route_version: r.route_version,
          asset: r.asset,
          amount_atomic: r.amount_atomic,
          settled_ledger: r.settled_ledger,
          settled_at: Number(r.settled_at),
          issuer: r.issuer,
          identity_digest_snapshot: r.identity_digest_snapshot,
          ...overrides?.receipt,
        };

  const health: VerifierHealthResponse = {
    status: EVIDENCE.sec04.health.status,
    latestLedger: EVIDENCE.sec04.health.latestLedger + 10,
    oldestLedger: EVIDENCE.sec04.health.oldestLedger,
    ledgerRetentionWindow: EVIDENCE.sec04.health.ledgerRetentionWindow,
    ...overrides?.health,
  };

  const eventsResponse: VerifierGetEventsResponse = overrides?.events ?? {
    events: [
      {
        id: hp.mandateSettledEvent.eventId,
        ledger: hp.mandateSettledEvent.ledger,
        txHash: hp.mandateSettledEvent.txHash,
        contractId: EVIDENCE.deployment.contractId,
      },
    ],
    latestLedger: health.latestLedger,
    oldestLedger: health.oldestLedger,
  };

  const txMap: Record<string, VerifierGetTransactionResponse> = overrides?.txByHash ?? {
    [hp.settleTxHash]: {
      status: rpc.Api.GetTransactionStatus.SUCCESS,
      ledger: hp.settledLedger,
      txHash: hp.settleTxHash,
    },
  };

  const simulatedSources: string[] = [];

  const rpcServer: VerifierRpcClient = {
    simulateTransaction: vi.fn(async (tx) => {
      const { source, fnName } = extractSimulatedMethod(tx);
      simulatedSources.push(source);

      if (overrides?.throwOnMethod?.[fnName]) {
        throw overrides.throwOnMethod[fnName];
      }

      switch (fnName) {
        case 'get_config':
          return makeSimSuccess(encodeConfigScVal(configData));
        case 'get_mandate':
          if (mandateData === null) {
            return makeSimError('HostError: Error(Contract, #7)');
          }
          return makeSimSuccess(encodeMandateScVal(mandateData));
        case 'get_merchant':
          if (merchantData === null) {
            return makeSimError('HostError: Error(Contract, #2)');
          }
          return makeSimSuccess(encodeMerchantScVal(merchantData));
        case 'get_invoice_index':
          if (indexData === null) {
            return makeSimSuccess(xdr.ScVal.scvVoid());
          }
          return makeSimSuccess(encodeInvoiceIndexScVal(indexData));
        case 'get_receipt':
          if (receiptData === null) {
            return makeSimError('HostError: Error(Contract, #7)');
          }
          return makeSimSuccess(encodeReceiptScVal(receiptData));
        default:
          return makeSimError(`Unexpected method ${fnName}`);
      }
    }),
    getHealth: vi.fn(async () => health),
    getEvents: vi.fn(async () => eventsResponse),
    getTransaction: vi.fn(async (hash: string) => {
      return (
        txMap[hash.toLowerCase()] ?? {
          status: rpc.Api.GetTransactionStatus.NOT_FOUND,
          txHash: hash,
        }
      );
    }),
  };

  const fetchMock: VerifierDeps['fetch'] =
    overrides?.fetchHandler ??
    vi.fn(async () => new Response(JSON.stringify({}), { status: 404 }));

  return {
    rpcServer,
    fetch: fetchMock,
    simulatedSources,
  };
}

describe('WS-5C Walletless Proof Verification Engine (SEC-03 / I-10 / DEC-11)', () => {
  it('verifies the real WS-4 Testnet evidence fixture end-to-end with DEC-03/JCS commitment reconstruction', async () => {
    const mocks = buildWs4MockState();
    const hp = EVIDENCE.sec01.happyPathV1;

    expect(DEMO_VERIFIED_MANDATE_ID).toBe(hp.mandateId);
    expect(DEMO_VERIFIED_TX_HASH).toBe(hp.settleTxHash);
    expect(DEMO_VERIFIED_INVOICE_ID).toBe(`INV-SEC01-V1-${EVIDENCE.runId}`);

    const result = await verifyMandateProof(
      {
        mandateId: hp.mandateId,
        txHashParam: hp.settleTxHash,
        supplierInvoiceId: `  inv-sec01-v1-${EVIDENCE.runId}  `, // lowercase + whitespace tests DEC-03 normalization
        config: {
          contractId: EVIDENCE.deployment.contractId,
          allowedAssetContractId: EVIDENCE.deployment.assetContractId,
        },
      },
      { rpcServer: mocks.rpcServer, fetch: mocks.fetch },
    );

    expect(result.verdict).toBe('VERIFIED');
    expect(result.derivedStatus).toBe('Settled');
    expect(result.mandateId).toBe(hp.mandateId);
    expect(result.contractId).toBe(EVIDENCE.deployment.contractId);
    expect(result.networkPassphrase).toBe(EXPECTED_TESTNET_PASSPHRASE);
    expect(result.config).toEqual({
      issuer: EVIDENCE.sec04.config.issuer,
      allowedAsset: EVIDENCE.sec04.config.allowed_asset,
      schemaVersion: 1,
    });
    expect(result.receipt?.settledLedger).toBe(6326872);
    expect(result.receipt?.recipient).toBe(hp.receipt.recipient);
    expect(result.receipt?.amountAtomic).toBe('10000000');
    expect(result.invoiceIndex?.settledMandate).toBe(hp.mandateId);
    expect(result.txHash).toBe(hp.settleTxHash);
    expect(result.txSource).toBe('rpc-events');
    expect(result.txConfirmedLedger).toBe(6326872);
    expect(result.explorerTxUrl).toBe(explorerTxUrl(hp.settleTxHash));
    expect(result.recomputedInvoiceKey).toBe(hp.invoiceKey);
    expect(result.recomputedInvoiceDigest).toBe(hp.invoiceDigest);
    expect(result.commitmentMatched).toBe(true);
    expect(result.error).toBeNull();

    // Strictly walletless: every read-only simulation used dummy source account
    expect(mocks.simulatedSources.length).toBeGreaterThanOrEqual(5);
    expect(new Set(mocks.simulatedSources)).toEqual(new Set([READONLY_SOURCE_ACCOUNT]));

    // Confirm getEvents was called with exact single-ledger window [6326872, 6326873)
    expect(mocks.rpcServer.getEvents).toHaveBeenCalledTimes(1);
    const getEventsCall = vi.mocked(mocks.rpcServer.getEvents).mock.calls[0][0];
    expect('startLedger' in getEventsCall && getEventsCall.startLedger).toBe(6326872);
    expect('endLedger' in getEventsCall && getEventsCall.endLedger).toBe(6326873);
  });

  it('preserves VERIFIED verdict for historical settlement even after merchant route rotation or revocation', async () => {
    const mocks = buildWs4MockState({
      merchant: {
        status: 2, // Revoked later
        route_version: 3, // Rotated later
        active_recipient: 'GDXZ5OUN3U6JGBO6JKFS55UBTPRKWFV4W3ZKJTKSW3OAC3PWDP4RBSIS',
      },
    });

    const result = await verifyMandateProof(
      { mandateId: EVIDENCE.sec01.happyPathV1.mandateId },
      { rpcServer: mocks.rpcServer, fetch: mocks.fetch },
    );

    expect(result.verdict).toBe('VERIFIED');
    expect(result.derivedStatus).toBe('Settled');
    expect(result.commitmentMatched).toBeNull();
    const historyCheck = result.checks.find((c) => c.id === 'merchant-history');
    expect(historyCheck?.status).toBe('pass');
    expect(historyCheck?.detail).toContain('Revoked');
  });

  it('returns PENDING (never VERIFIED) for an Active mandate even when caller supplies a fake/unrelated ?tx= hash (I-10)', async () => {
    const hp = EVIDENCE.sec01.happyPathV1;
    const fakeTxHash = 'a'.repeat(64);
    const mocks = buildWs4MockState({
      mandate: {
        status: 1, // Active
        settled_ledger: null,
        settled_at: null,
      },
      invoiceIndex: {
        active_mandate: hp.mandateId,
        settled_mandate: null,
      },
      receipt: null,
    });

    const result = await verifyMandateProof(
      {
        mandateId: hp.mandateId,
        txHashParam: fakeTxHash,
        nowUnixSecs: WS4_EXPIRES_AT - 100,
      },
      { rpcServer: mocks.rpcServer, fetch: mocks.fetch },
    );

    expect(result.verdict).toBe('PENDING');
    expect(result.derivedStatus).toBe('Active');
    expect(result.txHash).toBeNull();
    expect(result.explorerTxUrl).toBeNull();
    expect(result.txSource).toBe('unavailable');
    const txCheck = result.checks.find((c) => c.id === 'tx-hash-evidence');
    expect(txCheck?.status).toBe('warn');
    expect(txCheck?.detail).toContain('NOT accepted as proof of settlement');
  });

  it('distinguishes derived Stale and Blocked states on unsettled Active mandates as PENDING', async () => {
    const hp = EVIDENCE.sec01.happyPathV1;

    const staleMocks = buildWs4MockState({
      mandate: { status: 1, settled_ledger: null, settled_at: null },
      merchant: { route_version: 2, status: 1 },
      invoiceIndex: { active_mandate: hp.mandateId, settled_mandate: null },
      receipt: null,
    });
    const staleResult = await verifyMandateProof(
      { mandateId: hp.mandateId, nowUnixSecs: WS4_EXPIRES_AT - 100 },
      { rpcServer: staleMocks.rpcServer, fetch: staleMocks.fetch },
    );
    expect(staleResult.verdict).toBe('PENDING');
    expect(staleResult.derivedStatus).toBe('Stale');

    const blockedMocks = buildWs4MockState({
      mandate: { status: 1, settled_ledger: null, settled_at: null },
      merchant: { status: 2 },
      invoiceIndex: { active_mandate: hp.mandateId, settled_mandate: null },
      receipt: null,
    });
    const blockedResult = await verifyMandateProof(
      { mandateId: hp.mandateId, nowUnixSecs: WS4_EXPIRES_AT - 100 },
      { rpcServer: blockedMocks.rpcServer, fetch: blockedMocks.fetch },
    );
    expect(blockedResult.verdict).toBe('PENDING');
    expect(blockedResult.derivedStatus).toBe('Blocked');
  });

  it('returns FAILED for Cancelled and Expired mandates without settlement', async () => {
    const hp = EVIDENCE.sec01.happyPathV1;

    const cancelledMocks = buildWs4MockState({
      mandate: { status: 3, settled_ledger: null, settled_at: null },
      invoiceIndex: { active_mandate: null, settled_mandate: null },
      receipt: null,
    });
    const cancelledRes = await verifyMandateProof(
      { mandateId: hp.mandateId },
      { rpcServer: cancelledMocks.rpcServer, fetch: cancelledMocks.fetch },
    );
    expect(cancelledRes.verdict).toBe('FAILED');
    expect(cancelledRes.derivedStatus).toBe('Cancelled');
    expect(cancelledRes.receipt).toBeNull();

    const expiredMocks = buildWs4MockState({
      mandate: { status: 4, settled_ledger: null, settled_at: null },
      invoiceIndex: { active_mandate: null, settled_mandate: null },
      receipt: null,
    });
    const expiredRes = await verifyMandateProof(
      { mandateId: hp.mandateId },
      { rpcServer: expiredMocks.rpcServer, fetch: expiredMocks.fetch },
    );
    expect(expiredRes.verdict).toBe('FAILED');
    expect(expiredRes.derivedStatus).toBe('Expired');
    expect(expiredRes.receipt).toBeNull();
  });

  it('rejects mismatched ?tx= hash contradicting Tier 1 MandateSettled event as FAILED', async () => {
    const hp = EVIDENCE.sec01.happyPathV1;
    const wrongTxHash = 'f'.repeat(64);
    const mocks = buildWs4MockState();

    const result = await verifyMandateProof(
      { mandateId: hp.mandateId, txHashParam: wrongTxHash },
      { rpcServer: mocks.rpcServer, fetch: mocks.fetch },
    );

    expect(result.verdict).toBe('FAILED');
    expect(result.txHash).toBeNull();
    expect(result.explorerTxUrl).toBeNull();
    expect(result.txSource).toBe('unavailable');
    const txCheck = result.checks.find((c) => c.id === 'tx-hash-evidence');
    expect(txCheck?.status).toBe('fail');
    expect(txCheck?.detail).toContain('contradicts');
  });

  it('rejects ?tx= hash pointing to a failed tx, wrong ledger, or wrong contract on Horizon as FAILED', async () => {
    const hp = EVIDENCE.sec01.happyPathV1;
    const candidateTx = 'b'.repeat(64);
    const prunedHealth = {
      oldestLedger: hp.settledLedger + 500,
      latestLedger: hp.settledLedger + 2000,
    };

    // Case 1: failed on-chain tx (successful: false)
    const failedTxMocks = buildWs4MockState({
      health: prunedHealth,
      fetchHandler: vi.fn(async () =>
        new Response(
          JSON.stringify({
            hash: candidateTx,
            successful: false,
            ledger: hp.settledLedger,
          }),
          { status: 200 },
        ),
      ),
    });
    const failedTxRes = await verifyMandateProof(
      { mandateId: hp.mandateId, txHashParam: candidateTx },
      { rpcServer: failedTxMocks.rpcServer, fetch: failedTxMocks.fetch },
    );
    expect(failedTxRes.verdict).toBe('FAILED');
    expect(failedTxRes.txHash).toBeNull();
    expect(failedTxRes.explorerTxUrl).toBeNull();

    // Case 2: wrong ledger
    const wrongLedgerMocks = buildWs4MockState({
      health: prunedHealth,
      fetchHandler: vi.fn(async () =>
        new Response(
          JSON.stringify({
            hash: candidateTx,
            successful: true,
            ledger: hp.settledLedger + 99,
          }),
          { status: 200 },
        ),
      ),
    });
    const wrongLedgerRes = await verifyMandateProof(
      { mandateId: hp.mandateId, txHashParam: candidateTx },
      { rpcServer: wrongLedgerMocks.rpcServer, fetch: wrongLedgerMocks.fetch },
    );
    expect(wrongLedgerRes.verdict).toBe('FAILED');
    expect(wrongLedgerRes.txHash).toBeNull();

    // Case 3: wrong contract invoked in envelope_xdr
    const wrongContractEnvelope = buildSettlementEnvelopeXdr(
      EVIDENCE.deployment.assetContractId, // SAC contract instead of RouteSeal contract!
      hp.mandateId,
    );
    const wrongContractMocks = buildWs4MockState({
      health: prunedHealth,
      fetchHandler: vi.fn(async () =>
        new Response(
          JSON.stringify({
            hash: candidateTx,
            successful: true,
            ledger: hp.settledLedger,
            envelope_xdr: wrongContractEnvelope,
          }),
          { status: 200 },
        ),
      ),
    });
    const wrongContractRes = await verifyMandateProof(
      { mandateId: hp.mandateId, txHashParam: candidateTx },
      { rpcServer: wrongContractMocks.rpcServer, fetch: wrongContractMocks.fetch },
    );
    expect(wrongContractRes.verdict).toBe('FAILED');
    expect(wrongContractRes.txHash).toBeNull();
    expect(wrongContractRes.checks.find((c) => c.id === 'tx-hash-evidence')?.status).toBe('fail');
  });

  it('returns FAILED when off-chain supplierInvoiceId does not match on-chain commitment (SEC-03)', async () => {
    const hp = EVIDENCE.sec01.happyPathV1;
    const mocks = buildWs4MockState();

    const result = await verifyMandateProof(
      {
        mandateId: hp.mandateId,
        supplierInvoiceId: 'INV-TAMPERED-WRONG-REFERENCE',
      },
      { rpcServer: mocks.rpcServer, fetch: mocks.fetch },
    );

    expect(result.verdict).toBe('FAILED');
    expect(result.commitmentMatched).toBe(false);
    expect(result.recomputedInvoiceKey).not.toBe(hp.invoiceKey);
    expect(result.recomputedInvoiceDigest).not.toBe(hp.invoiceDigest);
    expect(result.checks.find((c) => c.id === 'invoice-commitment')?.status).toBe('fail');
  });

  it('returns FAILED if SettlementReceipt or InvoiceIndex disagrees with Mandate', async () => {
    const hp = EVIDENCE.sec01.happyPathV1;
    const tamperedReceiptMocks = buildWs4MockState({
      receipt: {
        recipient: 'GCJJ7YYUCYMM7RUWLS4O6X6WBQLHMLT5BRWR7WQUVQCLCBNJ7XSF35J5',
      },
    });
    const res = await verifyMandateProof(
      { mandateId: hp.mandateId },
      { rpcServer: tamperedReceiptMocks.rpcServer, fetch: tamperedReceiptMocks.fetch },
    );
    expect(res.verdict).toBe('FAILED');
    expect(res.checks.find((c) => c.id === 'receipt-match')?.status).toBe('fail');
  });

  it('uses Tier 2 Horizon ledger fallback when settledLedger < health.oldestLedger (7-day RPC pruning) and surfaces rpcRetentionNotice', async () => {
    const hp = EVIDENCE.sec01.happyPathV1;
    const validEnvelope = buildSettlementEnvelopeXdr(EVIDENCE.deployment.contractId, hp.mandateId);

    const fetchMock = vi.fn(async (input: string | URL | Request) => {
      const url = String(input);
      expect(url).toContain(`/ledgers/${hp.settledLedger}/transactions?limit=200`);
      return new Response(
        JSON.stringify({
          _embedded: {
            records: [
              {
                hash: '0'.repeat(64),
                successful: false,
                ledger: hp.settledLedger,
              },
              {
                hash: hp.settleTxHash,
                successful: true,
                ledger: hp.settledLedger,
                source_account: hp.receipt.buyer,
                envelope_xdr: validEnvelope,
              },
            ],
          },
        }),
        { status: 200 },
      );
    });

    const mocks = buildWs4MockState({
      health: {
        oldestLedger: hp.settledLedger + 1000,
        latestLedger: hp.settledLedger + 121_960,
      },
      fetchHandler: fetchMock,
    });

    const result = await verifyMandateProof(
      { mandateId: hp.mandateId },
      { rpcServer: mocks.rpcServer, fetch: mocks.fetch },
    );

    expect(result.verdict).toBe('VERIFIED');
    expect(result.txHash).toBe(hp.settleTxHash);
    expect(result.txSource).toBe('horizon-ledger');
    expect(result.txConfirmedLedger).toBe(hp.settledLedger);
    expect(result.explorerTxUrl).toBe(explorerTxUrl(hp.settleTxHash));
    expect(result.rpcRetentionNotice).toContain('pruned');
    expect(result.rpcRetentionNotice).toContain('Horizon');
    // Must NOT call rpc.getEvents when settledLedger < oldestLedger (prevents -32600)
    expect(mocks.rpcServer.getEvents).not.toHaveBeenCalled();
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('cross-verifies a valid ?tx= param via Horizon Tier 3 when RPC events are pruned', async () => {
    const hp = EVIDENCE.sec01.happyPathV1;
    const validEnvelope = buildSettlementEnvelopeXdr(EVIDENCE.deployment.contractId, hp.mandateId);

    const fetchMock = vi.fn(async (input: string | URL | Request) => {
      const url = String(input);
      expect(url).toContain(`/transactions/${hp.settleTxHash}`);
      return new Response(
        JSON.stringify({
          hash: hp.settleTxHash,
          successful: true,
          ledger: hp.settledLedger,
          envelope_xdr: validEnvelope,
        }),
        { status: 200 },
      );
    });

    const mocks = buildWs4MockState({
      health: {
        oldestLedger: hp.settledLedger + 1000,
        latestLedger: hp.settledLedger + 121_960,
      },
      fetchHandler: fetchMock,
    });

    const result = await verifyMandateProof(
      { mandateId: hp.mandateId, txHashParam: hp.settleTxHash },
      { rpcServer: mocks.rpcServer, fetch: mocks.fetch },
    );

    expect(result.verdict).toBe('VERIFIED');
    expect(result.txHash).toBe(hp.settleTxHash);
    expect(result.txSource).toBe('url-param-cross-verified');
    expect(result.explorerTxUrl).toBe(explorerTxUrl(hp.settleTxHash));
    expect(result.rpcRetentionNotice).toContain('pruned');
  });

  it('returns UNVERIFIABLE on RPC outage and on missing/archived mandate', async () => {
    const hp = EVIDENCE.sec01.happyPathV1;

    // RPC outage
    const outageMocks = buildWs4MockState({
      throwOnMethod: {
        get_config: new Error('ECONNREFUSED: Stellar Testnet RPC unreachable'),
      },
    });
    const outageRes = await verifyMandateProof(
      { mandateId: hp.mandateId },
      { rpcServer: outageMocks.rpcServer, fetch: outageMocks.fetch },
    );
    expect(outageRes.verdict).toBe('UNVERIFIABLE');
    expect(outageRes.error?.prdCode).toBe('ERR_STORAGE_UNAVAILABLE');
    expect(outageRes.rpcRetentionNotice).toBeTruthy();

    // Missing / archived / post-reset mandate
    const missingMocks = buildWs4MockState({
      mandate: null,
    });
    const missingRes = await verifyMandateProof(
      { mandateId: hp.mandateId },
      { rpcServer: missingMocks.rpcServer, fetch: missingMocks.fetch },
    );
    expect(missingRes.verdict).toBe('UNVERIFIABLE');
    expect(missingRes.error?.prdCode).toBe('ERR_STORAGE_UNAVAILABLE');
    expect(missingRes.rpcRetentionNotice).toContain('Testnet');
  });

  it('fails safely without throwing on malformed mandateId, malformed ?tx=, or Mainnet config', async () => {
    const badMandate = await verifyMandateProof({ mandateId: 'not-a-valid-hex' });
    expect(badMandate.verdict).toBe('FAILED');
    expect(badMandate.checks[0]?.id).toBe('mandate-id-format');
    expect(badMandate.checks[0]?.status).toBe('fail');

    const badTx = await verifyMandateProof({
      mandateId: EVIDENCE.sec01.happyPathV1.mandateId,
      txHashParam: 'xyz-invalid-tx',
    });
    expect(badTx.verdict).toBe('FAILED');
    expect(badTx.checks.find((c) => c.id === 'tx-hash-evidence')?.status).toBe('fail');

    const mainnetAttempt = await verifyMandateProof({
      mandateId: EVIDENCE.sec01.happyPathV1.mandateId,
      config: { networkPassphrase: 'Public Global Stellar Network ; September 2015' },
    });
    expect(mainnetAttempt.verdict).toBe('FAILED');
    expect(mainnetAttempt.checks[0]?.id).toBe('network-config');
  });

  it('formats atomic token amounts using exact integer string math (no floating point)', () => {
    expect(formatAtomicAmount('10000000', 7)).toBe('1.0000000');
    expect(formatAtomicAmount('1', 7)).toBe('0.0000001');
    expect(formatAtomicAmount('9223372036854775807', 7)).toBe('922337203685.4775807');
    expect(formatAtomicAmount('42', 0)).toBe('42');
  });

  // Sanity check that our test helper scValToNative round-trips MandateStatus enum as u32
  it('encodes MandateStatus enum as u32 matching Soroban #[repr(u32)] ABI', () => {
    const val = nativeToScVal(2, { type: 'u32' });
    expect(scValToNative(val)).toBe(2);
  });

  it('returns UNVERIFIABLE (never FAILED or VERIFIED) when archived ledger entries trigger a SimulationRestore response', async () => {
    const hp = EVIDENCE.sec01.happyPathV1;
    const baseMocks = buildWs4MockState();
    const origSim = baseMocks.rpcServer.simulateTransaction;

    const restoreRpc: VerifierRpcClient = {
      ...baseMocks.rpcServer,
      simulateTransaction: vi.fn(async (tx) => {
        const { fnName } = extractSimulatedMethod(tx);
        if (fnName === 'get_receipt' || fnName === 'get_invoice_index') {
          return {
            id: 'sim-restore',
            latestLedger: EVIDENCE.sec04.health.latestLedger,
            events: [],
            _parsed: true,
            transactionData: {} as rpc.Api.SimulateTransactionRestoreResponse['transactionData'],
            minResourceFee: '100',
            result: {
              auth: [],
              retval: xdr.ScVal.scvVoid(),
            },
            restorePreamble: {
              minResourceFee: '100',
              transactionData: {} as rpc.Api.SimulateTransactionRestoreResponse['transactionData'],
            },
          } satisfies rpc.Api.SimulateTransactionRestoreResponse;
        }
        return origSim(tx);
      }),
    };

    const res = await verifyMandateProof(
      { mandateId: hp.mandateId },
      { rpcServer: restoreRpc, fetch: baseMocks.fetch },
    );
    expect(res.verdict).toBe('UNVERIFIABLE');
    expect(res.error?.prdCode).toBe('ERR_STORAGE_UNAVAILABLE');
    expect(res.rpcRetentionNotice).toBeTruthy();
    expect(res.archivalNotice).toMatchObject({
      archived: true,
      minResourceFee: '100',
    });
    expect(res.archivalNotice?.message).toContain('archived');
    expect(res.archivalNotice?.recoveryHint).toContain('RestoreFootprintOp');
    expect(res.archivalNotice?.recoveryHint).toContain('Any Stellar Testnet account');
  });

  it('returns structured archivalNotice on get_config and get_mandate SimulationRestore while remaining strictly walletless (PROD-05)', async () => {
    const hp = EVIDENCE.sec01.happyPathV1;

    for (const archivedMethod of ['get_config', 'get_mandate'] as const) {
      const baseMocks = buildWs4MockState();
      const origSim = baseMocks.rpcServer.simulateTransaction;
      const seenSources: string[] = [];

      const restoreRpc: VerifierRpcClient = {
        ...baseMocks.rpcServer,
        simulateTransaction: vi.fn(async (tx) => {
          const { source, fnName } = extractSimulatedMethod(tx);
          seenSources.push(source);
          if (fnName === archivedMethod) {
            return {
              id: `sim-restore-${archivedMethod}`,
              latestLedger: EVIDENCE.sec04.health.latestLedger,
              events: [],
              _parsed: true,
              transactionData: {} as rpc.Api.SimulateTransactionRestoreResponse['transactionData'],
              minResourceFee: '100',
              result: {
                auth: [],
                retval: xdr.ScVal.scvVoid(),
              },
              restorePreamble: {
                minResourceFee: '54321',
                transactionData: {} as rpc.Api.SimulateTransactionRestoreResponse['transactionData'],
              },
            } satisfies rpc.Api.SimulateTransactionRestoreResponse;
          }
          return origSim(tx);
        }),
      };

      const res = await verifyMandateProof(
        { mandateId: hp.mandateId },
        { rpcServer: restoreRpc, fetch: baseMocks.fetch },
      );
      expect(res.verdict).toBe('UNVERIFIABLE');
      expect(res.error?.prdCode).toBe('ERR_STORAGE_UNAVAILABLE');
      expect(res.archivalNotice).toEqual({
        archived: true,
        method: archivedMethod,
        minResourceFee: '54321',
        message: expect.stringContaining('archived'),
        recoveryHint: expect.stringContaining('RestoreFootprintOp'),
      });
      expect(new Set(seenSources)).toEqual(new Set([READONLY_SOURCE_ACCOUNT]));
    }
  });

  it('decodes all contract records through the shared scval.ts decoders and delegates amount formatting to amount/index.ts (PROD-10)', async () => {
    const hp = EVIDENCE.sec01.happyPathV1;
    const r = hp.receipt;

    const sharedConfig = {
      issuer: EVIDENCE.sec04.config.issuer,
      allowedAsset: EVIDENCE.sec04.config.allowed_asset,
      schemaVersion: EVIDENCE.sec04.config.schema_version,
    };
    const sharedMerchant = {
      merchantId: r.merchant_id,
      issuer: r.issuer,
      admin: WS4_ADMIN,
      identityDigest: r.identity_digest_snapshot,
      activeRecipient: r.recipient,
      routeVersion: r.route_version,
      status: 'Active' as const,
      createdLedger: EVIDENCE.sec04.ledgers.acceptMerchant,
      updatedLedger: EVIDENCE.sec04.ledgers.acceptMerchant,
    };
    const sharedMandate = {
      mandateId: hp.mandateId,
      buyer: r.buyer,
      merchantId: r.merchant_id,
      invoiceKey: hp.invoiceKey,
      invoiceDigest: hp.invoiceDigest,
      asset: r.asset,
      amountAtomic: r.amount_atomic,
      recipient: r.recipient,
      routeVersion: r.route_version,
      expiresAt: WS4_EXPIRES_AT,
      createdLedger: EVIDENCE.sec04.ledgers.createMandateV1,
      createdAt: Number(EVIDENCE.sec04.health.latestLedgerCloseTime) + 10,
      status: 'Settled' as const,
      settledLedger: r.settled_ledger,
      settledAt: Number(r.settled_at),
    };
    const sharedIndex = {
      buyer: hp.invoiceIndex.buyer,
      merchantId: hp.invoiceIndex.merchant_id,
      invoiceKey: hp.invoiceIndex.invoice_key,
      activeMandate: hp.invoiceIndex.active_mandate,
      settledMandate: hp.invoiceIndex.settled_mandate,
      revision: hp.invoiceIndex.revision,
    };
    const sharedReceipt = {
      mandateId: r.mandate_id,
      merchantId: r.merchant_id,
      invoiceDigest: r.invoice_digest,
      buyer: r.buyer,
      recipient: r.recipient,
      routeVersion: r.route_version,
      asset: r.asset,
      amountAtomic: r.amount_atomic,
      settledLedger: r.settled_ledger,
      settledAt: Number(r.settled_at),
      issuer: r.issuer,
      identityDigestSnapshot: r.identity_digest_snapshot,
    };

    const baseMocks = buildWs4MockState();
    const sharedEncoderRpc: VerifierRpcClient = {
      ...baseMocks.rpcServer,
      simulateTransaction: vi.fn(async (tx) => {
        const { fnName } = extractSimulatedMethod(tx);
        switch (fnName) {
          case 'get_config':
            return makeSimSuccess(encodeContractConfig(sharedConfig));
          case 'get_merchant':
            return makeSimSuccess(encodeMerchant(sharedMerchant));
          case 'get_mandate':
            return makeSimSuccess(encodeMandate(sharedMandate));
          case 'get_invoice_index':
            return makeSimSuccess(encodeInvoiceIndex(sharedIndex));
          case 'get_receipt':
            return makeSimSuccess(encodeSettlementReceipt(sharedReceipt));
          default:
            return makeSimError(`Unexpected method ${fnName}`);
        }
      }),
    };

    const res = await verifyMandateProof(
      { mandateId: hp.mandateId },
      { rpcServer: sharedEncoderRpc, fetch: baseMocks.fetch },
    );

    expect(res.verdict).toBe('VERIFIED');
    expect(res.archivalNotice).toBeNull();
    expect(res.config).toEqual(sharedConfig);
    expect(res.merchant).toEqual(sharedMerchant);
    expect(res.mandate).toEqual(sharedMandate);
    expect(res.invoiceIndex).toEqual(sharedIndex);
    expect(res.receipt).toEqual(sharedReceipt);
    expect(formatAtomicAmount('1250000000', 7)).toBe(formatAtomicToDecimal('1250000000', 7));
  });

  it('returns FAILED if Active mandate is read against a mismatched allowed_asset config', async () => {
    const hp = EVIDENCE.sec01.happyPathV1;
    const mocks = buildWs4MockState({
      config: {
        allowed_asset: 'CAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAABSC4',
      },
      mandate: { status: 1, settled_ledger: null, settled_at: null },
      invoiceIndex: { active_mandate: hp.mandateId, settled_mandate: null },
      receipt: null,
    });

    const res = await verifyMandateProof(
      { mandateId: hp.mandateId, nowUnixSecs: WS4_EXPIRES_AT - 100 },
      { rpcServer: mocks.rpcServer, fetch: mocks.fetch },
    );
    expect(res.verdict).toBe('FAILED');
    expect(res.checks.find((c) => c.id === 'contract-config')?.status).toBe('fail');
  });

  it('rejects Tier 3 ?tx= invoking settle_mandate with a non-bytes32 first argument as FAILED', async () => {
    const hp = EVIDENCE.sec01.happyPathV1;
    const candidateTx = 'c'.repeat(64);
    const source = new Account(hp.receipt.buyer, '1');
    const contract = new Contract(EVIDENCE.deployment.contractId);
    const malformedSettleEnvelope = new TransactionBuilder(source, {
      fee: BASE_FEE,
      networkPassphrase: EXPECTED_TESTNET_PASSPHRASE,
    })
      .addOperation(contract.call('settle_mandate', nativeToScVal(123, { type: 'u32' })))
      .setTimeout(30)
      .build()
      .toXDR();

    const mocks = buildWs4MockState({
      health: {
        oldestLedger: hp.settledLedger + 500,
        latestLedger: hp.settledLedger + 2000,
      },
      fetchHandler: vi.fn(async () =>
        new Response(
          JSON.stringify({
            hash: candidateTx,
            successful: true,
            ledger: hp.settledLedger,
            envelope_xdr: malformedSettleEnvelope,
          }),
          { status: 200 },
        ),
      ),
    });

    const res = await verifyMandateProof(
      { mandateId: hp.mandateId, txHashParam: candidateTx },
      { rpcServer: mocks.rpcServer, fetch: mocks.fetch },
    );
    expect(res.verdict).toBe('FAILED');
    expect(res.txHash).toBeNull();
    expect(res.checks.find((c) => c.id === 'tx-hash-evidence')?.status).toBe('fail');
  });

  it('returns UNVERIFIABLE (never VERIFIED) when RPC times out on dependent reads', async () => {
    const hp = EVIDENCE.sec01.happyPathV1;
    for (const method of ['get_mandate', 'get_merchant', 'get_invoice_index', 'get_receipt']) {
      const mocks = buildWs4MockState({
        throwOnMethod: {
          [method]: new Error(`Request timed out calling ${method}`),
        },
      });
      const res = await verifyMandateProof(
        { mandateId: hp.mandateId },
        { rpcServer: mocks.rpcServer, fetch: mocks.fetch },
      );
      expect(res.verdict).toBe('UNVERIFIABLE');
      expect(res.error?.prdCode).toBe('ERR_STORAGE_UNAVAILABLE');
    }
  });
});

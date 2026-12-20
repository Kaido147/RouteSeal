import {
  Account,
  Address,
  BASE_FEE,
  Contract,
  FeeBumpTransaction,
  Transaction,
  TransactionBuilder,
  rpc,
  xdr,
} from '@stellar/stellar-sdk';
import type { ApiConfig } from '../config.ts';
import type { DataStore, InvoiceStatus, PaymentCacheRecord, TxState } from '../db/types.ts';
import {
  bytes32HexToScVal,
  decodeMandateScVal,
  decodeReceiptScVal,
  parseRouteSealEvent,
  type OnChainMandate,
  type OnChainSettlementReceipt,
  type ParsedRouteSealEvent,
  type RouteSealEventKind,
} from './scval.ts';

/**
 * Deterministic dummy source account for read-only `simulateTransaction` queries.
 * Holds zero keys and never signs anything.
 */
export const READONLY_SOURCE_ACCOUNT =
  'GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHF';

const HEX_64_RE = /^[0-9a-f]{64}$/i;
const MAX_REFRESH_EVENT_LIMIT = 100;

export interface SyncHealthResponse {
  status: string;
  latestLedger: number;
  oldestLedger: number;
  ledgerRetentionWindow?: number;
}

export interface SyncEventRecord {
  id?: string;
  ledger: number;
  txHash: string;
  contractId?: string | Contract | { contractId(): string };
  topic?: xdr.ScVal[];
  value?: xdr.ScVal;
}

export interface SyncGetEventsResponse {
  events: SyncEventRecord[];
  cursor?: string;
  latestLedger?: number;
  oldestLedger?: number;
}

export interface SyncGetTransactionResponse {
  status: string;
  ledger?: number;
  txHash?: string;
  envelopeXdr?: string | xdr.TransactionEnvelope;
}

export interface StellarSyncRpcClient {
  getTransaction(txHash: string): Promise<SyncGetTransactionResponse>;
  getEvents(request: rpc.Api.GetEventsRequest): Promise<SyncGetEventsResponse>;
  getHealth(): Promise<SyncHealthResponse>;
  simulateTransaction(
    tx: Transaction | FeeBumpTransaction,
  ): Promise<rpc.Api.SimulateTransactionResponse>;
}

export class SyncError extends Error {
  readonly statusCode: 400 | 404 | 409 | 502;
  readonly code: string;

  constructor(statusCode: 400 | 404 | 409 | 502, code: string, message: string) {
    super(message);
    this.name = 'SyncError';
    this.statusCode = statusCode;
    this.code = code;
  }
}

export interface SyncTransactionInput {
  txHash: string;
  requestId?: string | null;
  ownerUserId?: string | null;
  action?: string;
  /** Set true if caller knows transaction timebounds already elapsed on NOT_FOUND. */
  expired?: boolean;
  config: ApiConfig;
  rpcClient: StellarSyncRpcClient;
  store: DataStore;
}

export interface SyncTransactionResult {
  txHash: string;
  txState: TxState;
  onchainStatus: OnChainMandate['status'] | null;
  ledger: number | null;
  settledLedger: number | null;
  mandateIdHex: string | null;
  payment: PaymentCacheRecord | null;
  invoiceUpdated: boolean;
  invoiceStatus: InvoiceStatus | null;
  errorCode: string | null;
  message: string;
}

export interface RefreshOwnerPaymentsInput {
  ownerUserId: string;
  cursor?: string | null;
  config: ApiConfig;
  rpcClient: StellarSyncRpcClient;
  store: DataStore;
}

export interface RefreshOwnerPaymentsResult {
  syncedCount: number;
  scannedEvents: number;
  lastSyncedLedger: number | null;
  nextCursor: string | null;
  gapDetected: boolean;
  oldestLedger: number;
  latestLedger: number;
  retentionNotice: string;
}

export function createDefaultRpcClient(config: ApiConfig): StellarSyncRpcClient {
  return new rpc.Server(config.stellarRpcUrl, { allowHttp: false });
}

function extractEventContractId(
  field: SyncEventRecord['contractId'],
): string | null {
  if (!field) return null;
  if (typeof field === 'string') return field;
  if (typeof field.contractId === 'function') {
    return field.contractId();
  }
  return null;
}

function extractInvokedContractId(
  envelopeXdr: string | xdr.TransactionEnvelope | undefined,
  networkPassphrase: string,
): string | null {
  if (!envelopeXdr) return null;
  try {
    const parsed = TransactionBuilder.fromXDR(envelopeXdr, networkPassphrase);
    const innerTx = parsed instanceof FeeBumpTransaction ? parsed.innerTransaction : parsed;
    for (const op of innerTx.operations) {
      if (op.type !== 'invokeHostFunction') continue;
      if (op.func?.type !== 'hostFunctionTypeInvokeContract') continue;
      return Address.fromScAddress(op.func.invokeContract.contractAddress).toString();
    }
    return null;
  } catch {
    return null;
  }
}

async function simulateReadOnlyContractCall(
  rpcClient: StellarSyncRpcClient,
  config: ApiConfig,
  method: 'get_mandate' | 'get_receipt',
  mandateIdHex: string,
): Promise<xdr.ScVal | null> {
  const source = new Account(READONLY_SOURCE_ACCOUNT, '0');
  const contract = new Contract(config.routesealContractId);
  const tx = new TransactionBuilder(source, {
    fee: BASE_FEE,
    networkPassphrase: config.stellarNetworkPassphrase,
  })
    .addOperation(contract.call(method, bytes32HexToScVal(mandateIdHex)))
    .setTimeout(30)
    .build();

  const sim = await rpcClient.simulateTransaction(tx);
  if (rpc.Api.isSimulationError(sim)) {
    const errorText = String(sim.error ?? 'Unknown simulation error');
    if (/Error\(Contract,\s*#7\)/i.test(errorText)) {
      return null;
    }
    throw new SyncError(
      502,
      'RPC_SIMULATION_FAILED',
      `Read-only ${method} failed on Stellar Testnet RPC: ${errorText}`,
    );
  }

  return sim.result?.retval ?? null;
}

async function readOnChainMandate(
  rpcClient: StellarSyncRpcClient,
  config: ApiConfig,
  mandateIdHex: string,
): Promise<OnChainMandate | null> {
  const retval = await simulateReadOnlyContractCall(
    rpcClient,
    config,
    'get_mandate',
    mandateIdHex,
  );
  if (!retval || retval.type === 'scvVoid') return null;
  return decodeMandateScVal(retval);
}

async function readOnChainReceipt(
  rpcClient: StellarSyncRpcClient,
  config: ApiConfig,
  mandateIdHex: string,
): Promise<OnChainSettlementReceipt | null> {
  const retval = await simulateReadOnlyContractCall(
    rpcClient,
    config,
    'get_receipt',
    mandateIdHex,
  );
  if (!retval || retval.type === 'scvVoid') return null;
  return decodeReceiptScVal(retval);
}

const EVENT_PRIORITY: Record<RouteSealEventKind, number> = {
  mandate_settled: 4,
  mandate_cancelled: 3,
  mandate_expired: 2,
  mandate_created: 1,
};

function selectPrimaryRouteSealEvent(events: ParsedRouteSealEvent[]): ParsedRouteSealEvent | null {
  if (events.length === 0) return null;
  return [...events].sort((a, b) => EVENT_PRIORITY[b.kind] - EVENT_PRIORITY[a.kind])[0];
}

function mapMandateToInvoiceStatus(
  status: OnChainMandate['status'],
): Exclude<InvoiceStatus, 'draft' | 'sent'> {
  switch (status) {
    case 'Settled':
      return 'settled';
    case 'Cancelled':
      return 'cancelled';
    case 'Expired':
      return 'expired';
    case 'Active':
    default:
      return 'approved';
  }
}

function assertReceiptMatchesMandateAndConfig(
  mandate: OnChainMandate,
  receipt: OnChainSettlementReceipt,
  config: ApiConfig,
  expectedTxLedger?: number,
): void {
  if (mandate.status !== 'Settled') {
    throw new SyncError(
      409,
      'MANDATE_NOT_SETTLED',
      `On-chain mandate ${mandate.mandateId} status is ${mandate.status}, not Settled.`,
    );
  }
  if (
    receipt.mandateId !== mandate.mandateId ||
    receipt.merchantId !== mandate.merchantId ||
    receipt.buyer !== mandate.buyer ||
    receipt.recipient !== mandate.recipient ||
    receipt.amountAtomic !== mandate.amountAtomic ||
    receipt.asset !== config.allowedAssetContractId ||
    mandate.asset !== config.allowedAssetContractId
  ) {
    throw new SyncError(
      409,
      'RECEIPT_MISMATCH',
      'On-chain SettlementReceipt fields do not match Mandate or allowed asset.',
    );
  }
  if (expectedTxLedger !== undefined && receipt.settledLedger !== expectedTxLedger) {
    throw new SyncError(
      409,
      'RECEIPT_LEDGER_MISMATCH',
      `On-chain receipt.settledLedger (${receipt.settledLedger}) does not match transaction ledger (${expectedTxLedger}).`,
    );
  }
}

/**
 * Anti-spoofing Stellar Testnet RPC transaction verification (`TDN §9.4`, `HACK-04`, `HACK-05`).
 *
 * Never trusts caller-supplied amounts, recipients, or settled flags:
 * 1. Calls `rpc.getTransaction(txHash)`.
 * 2. Verifies `envelopeXdr` targeted `config.routesealContractId`.
 * 3. Fetches 1-ledger `rpc.getEvents` filtered strictly to `txHash`.
 * 4. Reads authoritative `get_mandate` + `get_receipt` via read-only `simulateTransaction`.
 * 5. Asserts `receipt.settledLedger === tx.ledger` before marking `verified_settlement`.
 * 6. When `requestId` is provided, binds on-chain `(merchant_id, invoice_key)` / `mandate_id`
 *    strictly to the target invoice (`409 Conflict` on mismatch).
 */
export async function syncTransactionByHash(
  input: SyncTransactionInput,
): Promise<SyncTransactionResult> {
  const { config, rpcClient, store } = input;
  const rawHash = typeof input.txHash === 'string' ? input.txHash.trim() : '';
  if (!HEX_64_RE.test(rawHash)) {
    throw new SyncError(
      400,
      'INVALID_TX_HASH',
      'txHash must be a 64-character hexadecimal Stellar transaction hash.',
    );
  }
  const txHash = rawHash.toLowerCase();
  const requestId = input.requestId?.trim() || null;
  const ownerUserId = input.ownerUserId?.trim() || null;
  const action = input.action?.trim() || 'sync_tx';

  let targetPublicRequest = null;
  if (requestId) {
    targetPublicRequest = await store.getPublicPaymentRequest(requestId);
    if (!targetPublicRequest) {
      throw new SyncError(
        404,
        'PAYMENT_REQUEST_NOT_FOUND',
        'Payment request not found or is still a private draft.',
      );
    }
  }

  let txRes: SyncGetTransactionResponse;
  try {
    txRes = await rpcClient.getTransaction(txHash);
  } catch (err) {
    const detail = err instanceof Error ? err.message : String(err);
    await store.recordTxSubmission({
      txHash,
      ownerUserId,
      requestId,
      action,
      txState: 'unknown',
      errorCode: 'RPC_ERROR',
      errorMessage: detail.slice(0, 500),
    });
    throw new SyncError(502, 'RPC_ERROR', `Failed to query Stellar Testnet RPC: ${detail}`);
  }

  if (txRes.status === 'NOT_FOUND') {
    const txState: TxState = input.expired ? 'unknown' : 'submitted';
    await store.recordTxSubmission({
      txHash,
      ownerUserId,
      requestId,
      action,
      txState,
    });
    return {
      txHash,
      txState,
      onchainStatus: null,
      ledger: null,
      settledLedger: null,
      mandateIdHex: null,
      payment: null,
      invoiceUpdated: false,
      invoiceStatus: null,
      errorCode: null,
      message:
        txState === 'submitted'
          ? 'Transaction not yet confirmed on Stellar Testnet RPC. State remains Submitted.'
          : 'Transaction not found within expected confirmation window. State is Unknown.',
    };
  }

  if (txRes.status === 'FAILED') {
    const ledger = typeof txRes.ledger === 'number' ? txRes.ledger : null;
    await store.recordTxSubmission({
      txHash,
      ownerUserId,
      requestId,
      action,
      txState: 'unknown',
      ledger,
      errorCode: 'TX_FAILED',
      errorMessage: 'Transaction failed on Stellar Testnet.',
    });
    return {
      txHash,
      txState: 'unknown',
      onchainStatus: null,
      ledger,
      settledLedger: null,
      mandateIdHex: null,
      payment: null,
      invoiceUpdated: false,
      invoiceStatus: null,
      errorCode: 'TX_FAILED',
      message: 'Transaction failed on Stellar Testnet; no settlement occurred.',
    };
  }

  if (txRes.status !== 'SUCCESS' || typeof txRes.ledger !== 'number' || txRes.ledger <= 0) {
    await store.recordTxSubmission({
      txHash,
      ownerUserId,
      requestId,
      action,
      txState: 'unknown',
      errorCode: 'UNEXPECTED_TX_STATUS',
      errorMessage: `Unexpected RPC transaction status: ${String(txRes.status)}`,
    });
    return {
      txHash,
      txState: 'unknown',
      onchainStatus: null,
      ledger: null,
      settledLedger: null,
      mandateIdHex: null,
      payment: null,
      invoiceUpdated: false,
      invoiceStatus: null,
      errorCode: 'UNEXPECTED_TX_STATUS',
      message: 'Transaction finality could not be confirmed from Stellar Testnet RPC.',
    };
  }

  const txLedger = txRes.ledger;

  // 1. Verify envelopeXdr invoked the configured RouteSeal contract (anti-spoofing)
  const invokedContractId = extractInvokedContractId(
    txRes.envelopeXdr,
    config.stellarNetworkPassphrase,
  );
  if (invokedContractId !== config.routesealContractId) {
    throw new SyncError(
      409,
      'CONTRACT_MISMATCH',
      `Transaction envelope did not invoke RouteSealContract (${config.routesealContractId}).`,
    );
  }

  // 2. Fetch 1-ledger events filtered strictly to this txHash and RouteSealContract
  const eventsRes = await rpcClient.getEvents({
    startLedger: txLedger,
    endLedger: txLedger + 1,
    filters: [{ type: 'contract', contractIds: [config.routesealContractId] }],
    limit: MAX_REFRESH_EVENT_LIMIT,
  });

  const matchingEvents: ParsedRouteSealEvent[] = [];
  for (const ev of eventsRes.events) {
    if (ev.txHash.toLowerCase() !== txHash) continue;
    const evContract = extractEventContractId(ev.contractId);
    if (evContract && evContract !== config.routesealContractId) continue;
    const parsed = parseRouteSealEvent(ev);
    if (parsed) {
      matchingEvents.push(parsed);
    }
  }

  const primaryEvent = selectPrimaryRouteSealEvent(matchingEvents);
  if (!primaryEvent) {
    throw new SyncError(
      409,
      'NO_ROUTESEAL_EVENT',
      'Transaction succeeded on-chain but emitted no verifiable RouteSeal mandate event.',
    );
  }

  // 3. Read authoritative on-chain Mandate state
  const mandate = await readOnChainMandate(rpcClient, config, primaryEvent.mandateIdHex);
  if (!mandate) {
    throw new SyncError(
      409,
      'MANDATE_NOT_FOUND_ONCHAIN',
      `On-chain mandate ${primaryEvent.mandateIdHex} could not be read from RouteSealContract.`,
    );
  }
  if (mandate.asset !== config.allowedAssetContractId) {
    throw new SyncError(
      409,
      'ASSET_MISMATCH',
      `On-chain mandate asset (${mandate.asset}) does not match configured allowed asset.`,
    );
  }

  // 4. Cross-check SettlementReceipt whenever claiming settlement
  let receipt: OnChainSettlementReceipt | null = null;
  let txState: TxState = 'pending_confirmation';

  if (primaryEvent.kind === 'mandate_settled') {
    receipt = await readOnChainReceipt(rpcClient, config, mandate.mandateId);
    if (!receipt) {
      throw new SyncError(
        409,
        'RECEIPT_NOT_FOUND',
        'MandateSettled event observed, but get_receipt() returned no authoritative receipt.',
      );
    }
    assertReceiptMatchesMandateAndConfig(mandate, receipt, config, txLedger);
    txState = 'verified_settlement';
  } else if (mandate.status === 'Settled') {
    receipt = await readOnChainReceipt(rpcClient, config, mandate.mandateId);
    if (receipt) {
      assertReceiptMatchesMandateAndConfig(mandate, receipt, config);
      if (receipt.settledLedger === txLedger) {
        txState = 'verified_settlement';
      }
    }
  }

  // 5. Guest / target payment request binding check (`HACK-04`)
  if (targetPublicRequest) {
    const merchantMatches = mandate.merchantId === targetPublicRequest.merchant_id_hex;
    const keyMatches = mandate.invoiceKey === targetPublicRequest.invoice_key_hex;
    const mandateMatches =
      targetPublicRequest.mandate_id_hex === null ||
      targetPublicRequest.mandate_id_hex === mandate.mandateId;

    if (!merchantMatches || !keyMatches || !mandateMatches) {
      throw new SyncError(
        409,
        'INVOICE_BINDING_MISMATCH',
        'On-chain mandate (merchant_id, invoice_key, mandate_id) does not match the target payment request.',
      );
    }
  }

  const verifiedAt = new Date().toISOString();

  // 6. Persist verified mirror in payments_cache
  const payment = await store.upsertPaymentCache({
    mandateIdHex: mandate.mandateId,
    merchantIdHex: mandate.merchantId,
    buyerAddress: mandate.buyer,
    recipientAddress: mandate.recipient,
    assetContract: mandate.asset,
    amountAtomic: mandate.amountAtomic,
    routeVersion: mandate.routeVersion,
    invoiceKeyHex: mandate.invoiceKey,
    invoiceDigestHex: mandate.invoiceDigest,
    onchainStatus: mandate.status,
    txHash: txState === 'verified_settlement' ? txHash : primaryEvent.kind === 'mandate_created' ? txHash : null,
    txState,
    createdLedger: mandate.createdLedger,
    settledLedger: receipt?.settledLedger ?? mandate.settledLedger,
    settledAt: receipt?.settledAt ?? mandate.settledAt,
    verifiedAt,
  });

  // 7. Update bound invoice status & mandate_id_hex
  const mappedInvoiceStatus = mapMandateToInvoiceStatus(mandate.status);
  const syncInvoiceResult = await store.applyVerifiedInvoiceSync({
    requestId,
    ownerUserId,
    merchantIdHex: mandate.merchantId,
    invoiceKeyHex: mandate.invoiceKey,
    mandateIdHex: mandate.mandateId,
    newStatus: mappedInvoiceStatus,
  });

  // 8. Record verified submission
  await store.recordTxSubmission({
    txHash,
    ownerUserId,
    invoiceId: syncInvoiceResult.invoiceId,
    requestId,
    mandateIdHex: mandate.mandateId,
    action: primaryEvent.kind,
    txState,
    ledger: txLedger,
    verifiedAt,
  });

  return {
    txHash,
    txState,
    onchainStatus: mandate.status,
    ledger: txLedger,
    settledLedger: payment.settledLedger,
    mandateIdHex: mandate.mandateId,
    payment,
    invoiceUpdated: syncInvoiceResult.matched,
    invoiceStatus: syncInvoiceResult.updatedStatus,
    errorCode: null,
    message:
      txState === 'verified_settlement'
        ? `Verified on-chain settlement at ledger ${txLedger} via get_mandate + get_receipt.`
        : `Confirmed on-chain ${primaryEvent.kind} at ledger ${txLedger} (mandate status: ${mandate.status}).`,
  };
}

/**
 * Bounded on-demand owner payment history refresh (`TDN §9.4`, `HACK-05`).
 * Executes AT MOST ONE `rpc.getEvents` call (`limit <= 100`) per invocation,
 * clamping `startLedger` to `getHealth().oldestLedger` (or using `cursor` while
 * omitting `startLedger`), and returning an explicit `gapDetected` flag whenever
 * `lastSyncedLedger + 1 < oldestLedger`.
 */
export async function refreshOwnerPayments(
  input: RefreshOwnerPaymentsInput,
): Promise<RefreshOwnerPaymentsResult> {
  const { ownerUserId, config, rpcClient, store } = input;
  const cursor = input.cursor?.trim() || null;

  const [profile, ownerInvoices, health] = await Promise.all([
    store.getProfile(ownerUserId),
    store.listInvoices(ownerUserId),
    rpcClient.getHealth(),
  ]);

  const oldestLedger = health.oldestLedger;
  const latestLedger = health.latestLedger;
  const previousSyncedLedger = profile?.lastSyncedLedger ?? null;
  const gapDetected =
    !cursor && previousSyncedLedger !== null && previousSyncedLedger + 1 < oldestLedger;

  const retentionNotice = gapDetected
    ? `RPC retention gap detected: last synced ledger (${previousSyncedLedger}) predates Stellar Testnet RPC oldestLedger (${oldestLedger}). Events older than ~7 days may be missing from this workspace cache; individual receipts remain independently verifiable at /verify/:mandateId.`
    : `Bounded on-demand sync (max ${MAX_REFRESH_EVENT_LIMIT} events per call within Stellar Testnet RPC retention ledgers ${oldestLedger}..${latestLedger}). This is not a continuous blockchain indexer.`;

  // Already caught up to latest ledger (avoid out-of-range startLedger RPC error)
  if (!cursor && previousSyncedLedger !== null && previousSyncedLedger >= latestLedger) {
    return {
      syncedCount: 0,
      scannedEvents: 0,
      lastSyncedLedger: previousSyncedLedger,
      nextCursor: null,
      gapDetected: false,
      oldestLedger,
      latestLedger,
      retentionNotice,
    };
  }

  // Strictly 1 bounded rpc.getEvents call (limit <= 100)
  let eventsRequest: rpc.Api.GetEventsRequest;
  if (cursor) {
    // Cursor pagination mode MUST omit startLedger and endLedger
    eventsRequest = {
      filters: [{ type: 'contract', contractIds: [config.routesealContractId] }],
      cursor,
      limit: MAX_REFRESH_EVENT_LIMIT,
    };
  } else {
    const requestedStart =
      previousSyncedLedger !== null ? previousSyncedLedger + 1 : oldestLedger;
    const clampedStartLedger = Math.min(Math.max(requestedStart, oldestLedger), latestLedger);
    eventsRequest = {
      filters: [{ type: 'contract', contractIds: [config.routesealContractId] }],
      startLedger: clampedStartLedger,
      limit: MAX_REFRESH_EVENT_LIMIT,
    };
  }

  const eventsRes = await rpcClient.getEvents(eventsRequest);

  const ownerMerchantId = profile?.merchantIdHex ?? null;
  const ownerWallet = profile?.linkedWalletAddress ?? null;
  const ownedMandateIds = new Set(
    ownerInvoices
      .map((i) => i.mandateIdHex)
      .filter((id): id is string => typeof id === 'string'),
  );
  const ownedInvoiceKeys = new Set(
    ownerInvoices.map((i) => `${i.merchantIdHex}:${i.invoiceKeyHex}`),
  );

  // Deduplicate touched mandates relevant to this owner (keeping highest-priority event)
  const touchedByMandate = new Map<string, ParsedRouteSealEvent>();

  for (const rawEv of eventsRes.events) {
    const evContract = extractEventContractId(rawEv.contractId);
    if (evContract && evContract !== config.routesealContractId) continue;

    const parsed = parseRouteSealEvent(rawEv);
    if (!parsed) continue;

    const matchesOwner =
      (ownerMerchantId !== null && parsed.merchantIdHex === ownerMerchantId) ||
      (ownerWallet !== null &&
        (parsed.buyerAddress === ownerWallet || parsed.recipientAddress === ownerWallet)) ||
      ownedMandateIds.has(parsed.mandateIdHex) ||
      (parsed.merchantIdHex !== null &&
        parsed.invoiceKeyHex !== null &&
        ownedInvoiceKeys.has(`${parsed.merchantIdHex}:${parsed.invoiceKeyHex}`));

    if (!matchesOwner) continue;

    const existing = touchedByMandate.get(parsed.mandateIdHex);
    if (!existing || EVENT_PRIORITY[parsed.kind] >= EVENT_PRIORITY[existing.kind]) {
      touchedByMandate.set(parsed.mandateIdHex, parsed);
    }
  }

  let syncedCount = 0;
  const verifiedAt = new Date().toISOString();

  for (const [mandateIdHex, ev] of touchedByMandate.entries()) {
    const mandate = await readOnChainMandate(rpcClient, config, mandateIdHex);
    if (!mandate || mandate.asset !== config.allowedAssetContractId) continue;

    let receipt: OnChainSettlementReceipt | null = null;
    let txState: TxState = 'pending_confirmation';

    if (mandate.status === 'Settled') {
      receipt = await readOnChainReceipt(rpcClient, config, mandateIdHex);
      if (receipt) {
        try {
          assertReceiptMatchesMandateAndConfig(
            mandate,
            receipt,
            config,
            ev.kind === 'mandate_settled' ? ev.ledger : undefined,
          );
          txState = 'verified_settlement';
        } catch {
          // Do not promote unverified settlement
          txState = 'unknown';
        }
      } else {
        txState = 'unknown';
      }
    }

    await store.upsertPaymentCache({
      mandateIdHex: mandate.mandateId,
      merchantIdHex: mandate.merchantId,
      buyerAddress: mandate.buyer,
      recipientAddress: mandate.recipient,
      assetContract: mandate.asset,
      amountAtomic: mandate.amountAtomic,
      routeVersion: mandate.routeVersion,
      invoiceKeyHex: mandate.invoiceKey,
      invoiceDigestHex: mandate.invoiceDigest,
      onchainStatus: mandate.status,
      txHash: ev.txHash,
      txState,
      createdLedger: mandate.createdLedger,
      settledLedger: receipt?.settledLedger ?? mandate.settledLedger,
      settledAt: receipt?.settledAt ?? mandate.settledAt,
      verifiedAt,
    });

    await store.applyVerifiedInvoiceSync({
      ownerUserId,
      merchantIdHex: mandate.merchantId,
      invoiceKeyHex: mandate.invoiceKey,
      mandateIdHex: mandate.mandateId,
      newStatus: mapMandateToInvoiceStatus(mandate.status),
    });

    syncedCount++;
  }

  const hasMore = eventsRes.events.length >= MAX_REFRESH_EVENT_LIMIT;
  const nextCursor = hasMore
    ? eventsRes.cursor || eventsRes.events[eventsRes.events.length - 1]?.id || null
    : null;

  let newLastSyncedLedger = previousSyncedLedger;
  if (!nextCursor) {
    newLastSyncedLedger = latestLedger;
    if (profile) {
      await store.updateLastSyncedLedger(ownerUserId, latestLedger);
    }
  }

  return {
    syncedCount,
    scannedEvents: eventsRes.events.length,
    lastSyncedLedger: newLastSyncedLedger,
    nextCursor,
    gapDetected,
    oldestLedger,
    latestLedger,
    retentionNotice,
  };
}

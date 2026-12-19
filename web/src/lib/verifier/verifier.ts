import {
  Account,
  Address,
  BASE_FEE,
  Contract,
  FeeBumpTransaction,
  Transaction,
  TransactionBuilder,
  rpc,
  scValToNative,
  xdr,
} from '@stellar/stellar-sdk';
import {
  DEFAULT_TESTNET_CONFIG,
  explorerContractUrl,
  explorerTxUrl,
  getAppConfig,
  type RouteSealAppConfig,
} from '../config.ts';
import {
  InvoiceValidationError,
  bytesToHex,
  computeInvoiceDigest,
  computeInvoiceKey,
} from '../invoice/index.ts';
import {
  deriveMandateStatus,
  type ContractConfig,
  type DerivedMandateStatus,
  type InvoiceIndex,
  type Mandate,
  type MandateStatus,
  type Merchant,
  type MerchantStatus,
  type RouteSealUiError,
  type SettlementReceipt,
  type TxEvidenceSource,
  type VerificationCheckItem,
  type VerificationResult,
} from '../types.ts';

/**
 * Deterministic read-only Stellar account used solely as the dummy source account
 * for Soroban `simulateTransaction` queries. Never signs anything and never requires a wallet.
 */
export const READONLY_SOURCE_ACCOUNT =
  'GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHF';

/**
 * Public live Stellar Testnet WS-4 settled mandate constants from
 * `deployments/testnet-evidence.json` (zero secrets).
 */
export const DEMO_VERIFIED_MANDATE_ID =
  'df6e592bf07706eaf03d0e1c1e371213d8139d8a9c3e6d461ed7d0b2a43e0f62';
export const DEMO_VERIFIED_TX_HASH =
  '9549d798939b8318d9f17eb3f703f6d2b2c24bf7bff5171e0a50ad6132710ad6';
export const DEMO_VERIFIED_INVOICE_ID = 'INV-SEC01-V1-1797657994023-2568c1b8';

const HEX_64_RE = /^[0-9a-f]{64}$/i;
const EXPECTED_SCHEMA_VERSION = 1;
const HORIZON_LEDGER_TX_LIMIT = 200;

export interface VerifyMandateProofParams {
  mandateId: string;
  txHashParam?: string | null;
  supplierInvoiceId?: string | null;
  config?: Partial<RouteSealAppConfig>;
  nowUnixSecs?: number;
}

export interface VerifierHealthResponse {
  status: string;
  latestLedger: number;
  oldestLedger: number;
  ledgerRetentionWindow?: number;
}

export interface VerifierEventRecord {
  id?: string;
  ledger: number;
  txHash: string;
  contractId?: string | Contract | { contractId(): string };
  topic?: xdr.ScVal[];
  value?: xdr.ScVal;
}

export interface VerifierGetEventsResponse {
  events: VerifierEventRecord[];
  latestLedger?: number;
  oldestLedger?: number;
}

export interface VerifierGetTransactionResponse {
  status: string;
  ledger?: number;
  txHash?: string;
  envelopeXdr?: xdr.TransactionEnvelope;
}

export interface VerifierRpcClient {
  simulateTransaction(
    tx: Transaction | FeeBumpTransaction,
  ): Promise<rpc.Api.SimulateTransactionResponse>;
  getHealth(): Promise<VerifierHealthResponse>;
  getEvents(request: rpc.Api.GetEventsRequest): Promise<VerifierGetEventsResponse>;
  getTransaction(hash: string): Promise<VerifierGetTransactionResponse>;
}

export type VerifierFetchFn = (
  input: string | URL | Request,
  init?: RequestInit,
) => Promise<Response>;

export interface VerifierDeps {
  rpcServer?: VerifierRpcClient;
  fetch?: VerifierFetchFn;
}

interface HorizonTxRecord {
  hash?: string;
  successful?: boolean;
  ledger?: number;
  source_account?: string;
  envelope_xdr?: string;
}

interface HorizonLedgerTxsResponse {
  _embedded?: {
    records?: HorizonTxRecord[];
  };
}

interface EnvelopeInspection {
  contractId: string | null;
  functionName: string | null;
  firstArgHex: string | null;
  matchesContract: boolean;
  matchesSettlementMandate: boolean | null;
}

type SimReadResult =
  | { kind: 'ok'; value: unknown }
  | { kind: 'not-found'; contractErrorCode: number; message: string }
  | { kind: 'contract-error'; contractErrorCode: number; message: string }
  | { kind: 'rpc-error'; message: string };

/**
 * Pure integer decimal formatter for atomic token amounts (no floating point).
 */
export function formatAtomicAmount(amountAtomic: string, decimals: number): string {
  const trimmed = amountAtomic.trim();
  if (!/^-?[0-9]+$/.test(trimmed)) {
    return amountAtomic;
  }
  const negative = trimmed.startsWith('-');
  const digits = negative ? trimmed.slice(1) : trimmed;
  if (decimals <= 0) {
    return negative ? `-${digits}` : digits;
  }
  const padded = digits.padStart(decimals + 1, '0');
  const intPart = padded.slice(0, padded.length - decimals);
  const fracPart = padded.slice(padded.length - decimals);
  return `${negative ? '-' : ''}${intPart}.${fracPart}`;
}

function hexToUint8Array(hex: string): Uint8Array {
  const normalized = hex.trim().toLowerCase();
  const out = new Uint8Array(normalized.length / 2);
  for (let i = 0; i < out.length; i++) {
    out[i] = Number.parseInt(normalized.slice(i * 2, i * 2 + 2), 16);
  }
  return out;
}

function toHex32(value: unknown, field: string): string {
  if (value instanceof Uint8Array) {
    const hex = bytesToHex(value);
    if (!HEX_64_RE.test(hex)) {
      throw new Error(`Expected 32 bytes for ${field}, got ${value.length} bytes.`);
    }
    return hex.toLowerCase();
  }
  if (typeof value === 'string' && HEX_64_RE.test(value.trim())) {
    return value.trim().toLowerCase();
  }
  throw new Error(`Invalid bytes32 representation for ${field}.`);
}

function toOptionalHex32(value: unknown, field: string): string | null {
  if (value === null || value === undefined) {
    return null;
  }
  return toHex32(value, field);
}

function toNumberRequired(value: unknown, field: string): number {
  if (typeof value === 'number' && Number.isFinite(value)) {
    return value;
  }
  if (typeof value === 'bigint') {
    return Number(value);
  }
  if (typeof value === 'string' && /^[0-9]+$/.test(value.trim())) {
    return Number(value.trim());
  }
  throw new Error(`Invalid numeric value for ${field}.`);
}

function toOptionalNumber(value: unknown, field: string): number | null {
  if (value === null || value === undefined) {
    return null;
  }
  return toNumberRequired(value, field);
}

function toAtomicString(value: unknown, field: string): string {
  if (typeof value === 'bigint') {
    return value.toString(10);
  }
  if (typeof value === 'number' && Number.isSafeInteger(value)) {
    return String(value);
  }
  if (typeof value === 'string' && /^-?[0-9]+$/.test(value.trim())) {
    return value.trim();
  }
  throw new Error(`Invalid atomic integer value for ${field}.`);
}

function toAddressString(value: unknown, field: string): string {
  if (typeof value === 'string' && value.length > 0) {
    return value;
  }
  if (value && typeof (value as { toString?: () => string }).toString === 'function') {
    const str = String(value);
    if (/^[GC][A-Z2-7]{55}$/.test(str)) {
      return str;
    }
  }
  throw new Error(`Invalid Stellar address for ${field}.`);
}

function decodeMerchantStatus(raw: unknown): MerchantStatus {
  const unwrapped = Array.isArray(raw) ? raw[0] : raw;
  if (unwrapped === 1 || unwrapped === 1n || unwrapped === 'Active') return 'Active';
  if (unwrapped === 2 || unwrapped === 2n || unwrapped === 'Revoked') return 'Revoked';
  throw new Error(`Unknown MerchantStatus value: ${String(raw)}`);
}

function decodeMandateStatus(raw: unknown): MandateStatus {
  const unwrapped = Array.isArray(raw) ? raw[0] : raw;
  if (unwrapped === 1 || unwrapped === 1n || unwrapped === 'Active') return 'Active';
  if (unwrapped === 2 || unwrapped === 2n || unwrapped === 'Settled') return 'Settled';
  if (unwrapped === 3 || unwrapped === 3n || unwrapped === 'Cancelled') return 'Cancelled';
  if (unwrapped === 4 || unwrapped === 4n || unwrapped === 'Expired') return 'Expired';
  throw new Error(`Unknown MandateStatus value: ${String(raw)}`);
}

function asRecord(value: unknown, name: string): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new Error(`Expected struct object for ${name}.`);
  }
  return value as Record<string, unknown>;
}

function decodeContractConfig(raw: unknown): ContractConfig {
  const obj = asRecord(raw, 'Config');
  return {
    issuer: toAddressString(obj.issuer, 'Config.issuer'),
    allowedAsset: toAddressString(obj.allowed_asset ?? obj.allowedAsset, 'Config.allowed_asset'),
    schemaVersion: toNumberRequired(
      obj.schema_version ?? obj.schemaVersion,
      'Config.schema_version',
    ),
  };
}

function decodeMerchant(raw: unknown): Merchant {
  const obj = asRecord(raw, 'Merchant');
  return {
    merchantId: toHex32(obj.merchant_id ?? obj.merchantId, 'Merchant.merchant_id'),
    issuer: toAddressString(obj.issuer, 'Merchant.issuer'),
    admin: toAddressString(obj.admin, 'Merchant.admin'),
    identityDigest: toHex32(obj.identity_digest ?? obj.identityDigest, 'Merchant.identity_digest'),
    activeRecipient: toAddressString(
      obj.active_recipient ?? obj.activeRecipient,
      'Merchant.active_recipient',
    ),
    routeVersion: toNumberRequired(obj.route_version ?? obj.routeVersion, 'Merchant.route_version'),
    status: decodeMerchantStatus(obj.status),
    createdLedger: toNumberRequired(
      obj.created_ledger ?? obj.createdLedger,
      'Merchant.created_ledger',
    ),
    updatedLedger: toNumberRequired(
      obj.updated_ledger ?? obj.updatedLedger,
      'Merchant.updated_ledger',
    ),
  };
}

function decodeMandate(raw: unknown): Mandate {
  const obj = asRecord(raw, 'Mandate');
  return {
    mandateId: toHex32(obj.mandate_id ?? obj.mandateId, 'Mandate.mandate_id'),
    buyer: toAddressString(obj.buyer, 'Mandate.buyer'),
    merchantId: toHex32(obj.merchant_id ?? obj.merchantId, 'Mandate.merchant_id'),
    invoiceKey: toHex32(obj.invoice_key ?? obj.invoiceKey, 'Mandate.invoice_key'),
    invoiceDigest: toHex32(obj.invoice_digest ?? obj.invoiceDigest, 'Mandate.invoice_digest'),
    asset: toAddressString(obj.asset, 'Mandate.asset'),
    amountAtomic: toAtomicString(obj.amount_atomic ?? obj.amountAtomic, 'Mandate.amount_atomic'),
    recipient: toAddressString(obj.recipient, 'Mandate.recipient'),
    routeVersion: toNumberRequired(obj.route_version ?? obj.routeVersion, 'Mandate.route_version'),
    expiresAt: toNumberRequired(obj.expires_at ?? obj.expiresAt, 'Mandate.expires_at'),
    createdLedger: toNumberRequired(
      obj.created_ledger ?? obj.createdLedger,
      'Mandate.created_ledger',
    ),
    createdAt: toNumberRequired(obj.created_at ?? obj.createdAt, 'Mandate.created_at'),
    status: decodeMandateStatus(obj.status),
    settledLedger: toOptionalNumber(
      obj.settled_ledger ?? obj.settledLedger,
      'Mandate.settled_ledger',
    ),
    settledAt: toOptionalNumber(obj.settled_at ?? obj.settledAt, 'Mandate.settled_at'),
  };
}

function decodeInvoiceIndex(raw: unknown): InvoiceIndex | null {
  if (raw === null || raw === undefined) {
    return null;
  }
  const obj = asRecord(raw, 'InvoiceIndex');
  return {
    buyer: toAddressString(obj.buyer, 'InvoiceIndex.buyer'),
    merchantId: toHex32(obj.merchant_id ?? obj.merchantId, 'InvoiceIndex.merchant_id'),
    invoiceKey: toHex32(obj.invoice_key ?? obj.invoiceKey, 'InvoiceIndex.invoice_key'),
    activeMandate: toOptionalHex32(
      obj.active_mandate ?? obj.activeMandate,
      'InvoiceIndex.active_mandate',
    ),
    settledMandate: toOptionalHex32(
      obj.settled_mandate ?? obj.settledMandate,
      'InvoiceIndex.settled_mandate',
    ),
    revision: toNumberRequired(obj.revision, 'InvoiceIndex.revision'),
  };
}

function decodeReceipt(raw: unknown): SettlementReceipt {
  const obj = asRecord(raw, 'SettlementReceipt');
  return {
    mandateId: toHex32(obj.mandate_id ?? obj.mandateId, 'SettlementReceipt.mandate_id'),
    merchantId: toHex32(obj.merchant_id ?? obj.merchantId, 'SettlementReceipt.merchant_id'),
    invoiceDigest: toHex32(
      obj.invoice_digest ?? obj.invoiceDigest,
      'SettlementReceipt.invoice_digest',
    ),
    buyer: toAddressString(obj.buyer, 'SettlementReceipt.buyer'),
    recipient: toAddressString(obj.recipient, 'SettlementReceipt.recipient'),
    routeVersion: toNumberRequired(
      obj.route_version ?? obj.routeVersion,
      'SettlementReceipt.route_version',
    ),
    asset: toAddressString(obj.asset, 'SettlementReceipt.asset'),
    amountAtomic: toAtomicString(
      obj.amount_atomic ?? obj.amountAtomic,
      'SettlementReceipt.amount_atomic',
    ),
    settledLedger: toNumberRequired(
      obj.settled_ledger ?? obj.settledLedger,
      'SettlementReceipt.settled_ledger',
    ),
    settledAt: toNumberRequired(obj.settled_at ?? obj.settledAt, 'SettlementReceipt.settled_at'),
    issuer: toAddressString(obj.issuer, 'SettlementReceipt.issuer'),
    identityDigestSnapshot: toHex32(
      obj.identity_digest_snapshot ?? obj.identityDigestSnapshot,
      'SettlementReceipt.identity_digest_snapshot',
    ),
  };
}

function buildReadOnlyCallTx(
  cfg: RouteSealAppConfig,
  method: string,
  args: xdr.ScVal[],
): Transaction {
  const source = new Account(READONLY_SOURCE_ACCOUNT, '0');
  const contract = new Contract(cfg.contractId);
  return new TransactionBuilder(source, {
    fee: BASE_FEE,
    networkPassphrase: cfg.networkPassphrase,
  })
    .addOperation(contract.call(method, ...args))
    .setTimeout(30)
    .build();
}

async function simulateContractRead(
  rpcServer: VerifierRpcClient,
  cfg: RouteSealAppConfig,
  method: string,
  args: xdr.ScVal[] = [],
): Promise<SimReadResult> {
  try {
    const tx = buildReadOnlyCallTx(cfg, method, args);
    const sim = await rpcServer.simulateTransaction(tx);

    if (rpc.Api.isSimulationError(sim)) {
      const errorText = String(sim.error ?? 'Unknown RPC simulation error');
      const match = errorText.match(/Error\(Contract,\s*#(\d+)\)/i);
      if (match) {
        const code = Number(match[1]);
        if (code === 7 || code === 2) {
          return { kind: 'not-found', contractErrorCode: code, message: errorText };
        }
        return { kind: 'contract-error', contractErrorCode: code, message: errorText };
      }
      return { kind: 'rpc-error', message: errorText };
    }

    if (
      rpc.Api.isSimulationRestore(sim) ||
      ('restorePreamble' in sim && Boolean((sim as { restorePreamble?: unknown }).restorePreamble))
    ) {
      return {
        kind: 'rpc-error',
        message: `Archived ledger entry requires restoreFootprint before ${method} can be read.`,
      };
    }

    const retval = sim.result?.retval;
    if (!retval) {
      return { kind: 'ok', value: null };
    }

    return { kind: 'ok', value: scValToNative(retval) };
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    return { kind: 'rpc-error', message };
  }
}

function makeStorageError(title: string, message: string, technicalDetails?: string): RouteSealUiError {
  return {
    layer: 'rpc-storage',
    prdCode: 'ERR_STORAGE_UNAVAILABLE',
    title,
    message,
    recommendedAction:
      'Verify Stellar Testnet RPC connectivity and retry. Never assume payment succeeded or failed without on-chain confirmation.',
    technicalDetails,
  };
}

function makeValidationError(title: string, message: string, technicalDetails?: string): RouteSealUiError {
  return {
    layer: 'validation',
    prdCode: 'ERR_VALIDATION',
    title,
    message,
    recommendedAction: 'Check the mandate ID, transaction hash, and invoice reference inputs and retry.',
    technicalDetails,
  };
}

function extractEventContractId(
  contractIdField: VerifierEventRecord['contractId'],
): string | null {
  if (!contractIdField) return null;
  if (typeof contractIdField === 'string') return contractIdField;
  if (typeof contractIdField.contractId === 'function') {
    return contractIdField.contractId();
  }
  return null;
}

function inspectEnvelopeForSettlement(
  envelopeInput: string | xdr.TransactionEnvelope | undefined,
  networkPassphrase: string,
  expectedContractId: string,
  expectedMandateId: string,
): EnvelopeInspection | null {
  if (!envelopeInput) return null;
  try {
    const parsed = TransactionBuilder.fromXDR(envelopeInput, networkPassphrase);
    const innerTx = parsed instanceof FeeBumpTransaction ? parsed.innerTransaction : parsed;
    for (const op of innerTx.operations) {
      if (op.type !== 'invokeHostFunction') continue;
      const func = op.func;
      if (!func || func.type !== 'hostFunctionTypeInvokeContract') continue;
      const invokeArgs = func.invokeContract;
      const contractId = Address.fromScAddress(invokeArgs.contractAddress).toString();
      const functionName = invokeArgs.functionName.toString();
      const args = invokeArgs.args;
      let firstArgHex: string | null = null;
      if (args.length > 0) {
        try {
          const nativeArg0 = scValToNative(args[0]);
          if (nativeArg0 instanceof Uint8Array && nativeArg0.length === 32) {
            firstArgHex = bytesToHex(nativeArg0).toLowerCase();
          }
        } catch {
          // Non-bytes first arg; leave null
        }
      }
      const matchesContract = contractId === expectedContractId;
      const matchesSettlementMandate =
        matchesContract &&
        functionName === 'settle_mandate' &&
        firstArgHex !== null &&
        firstArgHex === expectedMandateId;

      return {
        contractId,
        functionName,
        firstArgHex,
        matchesContract,
        matchesSettlementMandate,
      };
    }
    return {
      contractId: null,
      functionName: null,
      firstArgHex: null,
      matchesContract: false,
      matchesSettlementMandate: false,
    };
  } catch {
    return null;
  }
}

async function fetchHorizonJson<T>(
  fetchFn: VerifierFetchFn,
  url: string,
): Promise<{ ok: true; status: number; data: T } | { ok: false; status: number; message: string }> {
  try {
    const res = await fetchFn(url, {
      method: 'GET',
      headers: { Accept: 'application/json' },
    });
    if (!res.ok) {
      return { ok: false, status: res.status, message: `Horizon HTTP ${res.status}` };
    }
    const data = (await res.json()) as T;
    return { ok: true, status: res.status, data };
  } catch (err) {
    return {
      ok: false,
      status: 0,
      message: err instanceof Error ? err.message : String(err),
    };
  }
}

function buildBaseResult(
  mandateId: string,
  cfg: RouteSealAppConfig,
): VerificationResult {
  return {
    verdict: 'UNVERIFIABLE',
    summary: '',
    mandateId,
    contractId: cfg.contractId,
    networkPassphrase: cfg.networkPassphrase,
    derivedStatus: null,
    config: null,
    mandate: null,
    merchant: null,
    receipt: null,
    invoiceIndex: null,
    txHash: null,
    txSource: 'unavailable',
    txConfirmedLedger: null,
    explorerTxUrl: null,
    explorerContractUrl: explorerContractUrl(cfg.contractId, cfg.explorerBaseUrl),
    rpcRetentionNotice: null,
    recomputedInvoiceKey: null,
    recomputedInvoiceDigest: null,
    commitmentMatched: null,
    checks: [],
    error: null,
  };
}

/**
 * Strictly walletless on-chain proof verification engine (`SEC-03` / `I-10` / `DEC-11`).
 * Queries Stellar Testnet RPC directly (plus Horizon fallback when RPC event retention has pruned)
 * and never touches a browser wallet or secret key.
 */
export async function verifyMandateProof(
  params: VerifyMandateProofParams,
  deps: VerifierDeps = {},
): Promise<VerificationResult> {
  const rawMandateId = typeof params.mandateId === 'string' ? params.mandateId.trim() : '';
  const normalizedMandateId = rawMandateId.toLowerCase();
  const rawTxHashParam =
    typeof params.txHashParam === 'string' && params.txHashParam.trim().length > 0
      ? params.txHashParam.trim()
      : null;
  const normalizedTxHashParam = rawTxHashParam ? rawTxHashParam.toLowerCase() : null;
  const rawSupplierInvoiceId =
    typeof params.supplierInvoiceId === 'string' && params.supplierInvoiceId.trim().length > 0
      ? params.supplierInvoiceId
      : null;

  // 0. Resolve & enforce Testnet-only configuration
  let cfg: RouteSealAppConfig;
  try {
    cfg = getAppConfig(params.config);
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    const fallbackResult = buildBaseResult(normalizedMandateId, DEFAULT_TESTNET_CONFIG);
    fallbackResult.verdict = 'FAILED';
    fallbackResult.summary = 'Invalid network configuration. RouteSeal verifier is restricted strictly to Stellar Testnet.';
    fallbackResult.checks.push({
      id: 'network-config',
      label: 'Stellar Testnet configuration',
      status: 'fail',
      detail: message,
    });
    fallbackResult.error = makeValidationError(
      'Unsupported network configuration',
      message,
      message,
    );
    return fallbackResult;
  }

  const result = buildBaseResult(normalizedMandateId, cfg);

  // 1. Validate mandateId format (strict 64-char hex, never crash)
  if (!HEX_64_RE.test(normalizedMandateId)) {
    result.verdict = 'FAILED';
    result.summary = 'Invalid mandate ID format. Expected a 64-character hexadecimal identifier.';
    result.checks.push({
      id: 'mandate-id-format',
      label: 'Mandate ID format',
      status: 'fail',
      detail: `Received "${rawMandateId || '(empty)'}". Mandate ID must be exactly 64 hex characters (32 bytes).`,
    });
    result.error = makeValidationError(
      'Malformed mandate ID',
      'Mandate ID must be a 64-character hexadecimal string.',
    );
    return result;
  }

  result.checks.push({
    id: 'mandate-id-format',
    label: 'Mandate ID format',
    status: 'pass',
    detail: 'Valid 32-byte (64-char hex) mandate identifier.',
  });

  // Validate optional ?tx= format early so malformed user input fails safely without crashing
  if (normalizedTxHashParam !== null && !HEX_64_RE.test(normalizedTxHashParam)) {
    result.verdict = 'FAILED';
    result.summary =
      'Invalid transaction hash parameter. Expected a 64-character hexadecimal Stellar transaction hash.';
    result.checks.push({
      id: 'tx-hash-evidence',
      label: 'Transaction hash evidence',
      status: 'fail',
      detail: `Supplied ?tx= parameter ("${rawTxHashParam}") is not a valid 64-character hexadecimal hash.`,
    });
    result.error = makeValidationError(
      'Malformed transaction hash',
      'Transaction hash parameter must be a 64-character hexadecimal string.',
    );
    return result;
  }

  const rpcServer: VerifierRpcClient =
    deps.rpcServer ?? new rpc.Server(cfg.rpcUrl, { allowHttp: false });
  const fetchFn: VerifierFetchFn = deps.fetch ?? globalThis.fetch.bind(globalThis);
  const mandateIdBytes = hexToUint8Array(normalizedMandateId);

  // 2. Read authoritative Contract Config and Mandate in parallel
  const [configSim, mandateSim] = await Promise.all([
    simulateContractRead(rpcServer, cfg, 'get_config', []),
    simulateContractRead(rpcServer, cfg, 'get_mandate', [xdr.ScVal.scvBytes(mandateIdBytes)]),
  ]);

  if (configSim.kind === 'rpc-error') {
    result.verdict = 'UNVERIFIABLE';
    result.summary =
      'Cannot verify on-chain state because Stellar Testnet RPC is unreachable or returned a storage error.';
    result.rpcRetentionNotice =
      'Stellar Testnet RPC query failed. RouteSeal never infers settlement or non-settlement when live contract state cannot be read.';
    result.checks.push({
      id: 'contract-config',
      label: 'Contract configuration',
      status: 'fail',
      detail: `RPC read failed for get_config(): ${configSim.message}`,
    });
    result.error = makeStorageError(
      'Cannot verify on-chain state',
      'Stellar Testnet RPC is currently unreachable or contract storage is unavailable.',
      configSim.message,
    );
    return result;
  }

  if (configSim.kind !== 'ok') {
    result.verdict = 'UNVERIFIABLE';
    result.summary = 'Contract configuration could not be read from the configured RouteSeal contract.';
    result.checks.push({
      id: 'contract-config',
      label: 'Contract configuration',
      status: 'fail',
      detail: `get_config() returned contract error: ${configSim.message}`,
    });
    result.error = makeStorageError(
      'Contract configuration unavailable',
      'Unable to load get_config() from the configured RouteSeal contract.',
      configSim.message,
    );
    return result;
  }

  let contractConfig: ContractConfig;
  try {
    contractConfig = decodeContractConfig(configSim.value);
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    result.verdict = 'UNVERIFIABLE';
    result.summary = 'Failed to decode on-chain contract configuration.';
    result.checks.push({
      id: 'contract-config',
      label: 'Contract configuration',
      status: 'fail',
      detail: message,
    });
    result.error = makeStorageError('Contract decode error', message, message);
    return result;
  }

  result.config = contractConfig;

  const configIssues: string[] = [];
  if (contractConfig.schemaVersion !== EXPECTED_SCHEMA_VERSION) {
    configIssues.push(
      `schema_version=${contractConfig.schemaVersion} (expected ${EXPECTED_SCHEMA_VERSION})`,
    );
  }
  if (contractConfig.allowedAsset !== cfg.allowedAssetContractId) {
    configIssues.push(
      `allowed_asset=${contractConfig.allowedAsset} (expected ${cfg.allowedAssetContractId})`,
    );
  }

  const configValid = configIssues.length === 0;
  result.checks.push({
    id: 'contract-config',
    label: 'Contract configuration',
    status: configValid ? 'pass' : 'fail',
    detail: configValid
      ? `schema_version=${contractConfig.schemaVersion}, allowed_asset=${contractConfig.allowedAsset} (${cfg.allowedAssetLabel}), demo issuer=${contractConfig.issuer}.`
      : `Contract configuration mismatch: ${configIssues.join('; ')}.`,
  });

  // Handle get_mandate outcome
  if (mandateSim.kind === 'rpc-error') {
    result.verdict = 'UNVERIFIABLE';
    result.summary =
      'Cannot read mandate from Stellar Testnet RPC. Storage may be archived or RPC is temporarily unavailable.';
    result.rpcRetentionNotice =
      'Stellar Testnet RPC failed to read Mandate storage. RouteSeal never infers settlement or non-settlement when storage is unreachable.';
    result.checks.push({
      id: 'mandate-record',
      label: 'On-chain mandate record',
      status: 'fail',
      detail: `RPC read failed for get_mandate(): ${mandateSim.message}`,
    });
    result.error = makeStorageError(
      'Mandate state unavailable',
      'Unable to query get_mandate() on Stellar Testnet RPC.',
      mandateSim.message,
    );
    return result;
  }

  if (mandateSim.kind === 'not-found') {
    result.verdict = 'UNVERIFIABLE';
    result.summary =
      'Mandate not found on current Stellar Testnet ledger (invalid ID, never created, archived, or cleared after a Testnet reset).';
    result.rpcRetentionNotice =
      'Stellar Testnet resets periodically and archives inactive persistent storage. Absence from current RPC state is not proof of non-settlement.';
    result.checks.push({
      id: 'mandate-record',
      label: 'On-chain mandate record',
      status: 'warn',
      detail:
        'Mandate ID was not found on current Testnet contract state (MandateUnknown). It may never have been created, may be archived, or may predate a Testnet reset.',
    });
    result.error = makeStorageError(
      'Mandate not found on current Testnet ledger',
      'No active or historical mandate with this ID was returned by current Testnet RPC.',
      mandateSim.message,
    );
    return result;
  }

  if (mandateSim.kind !== 'ok') {
    result.verdict = 'UNVERIFIABLE';
    result.summary = 'Contract returned an unexpected error while reading mandate state.';
    result.checks.push({
      id: 'mandate-record',
      label: 'On-chain mandate record',
      status: 'fail',
      detail: mandateSim.message,
    });
    result.error = makeStorageError(
      'Mandate query failed',
      'Unexpected contract error while reading mandate.',
      mandateSim.message,
    );
    return result;
  }

  let mandate: Mandate;
  try {
    mandate = decodeMandate(mandateSim.value);
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    result.verdict = 'UNVERIFIABLE';
    result.summary = 'Failed to decode on-chain Mandate record.';
    result.checks.push({
      id: 'mandate-record',
      label: 'On-chain mandate record',
      status: 'fail',
      detail: message,
    });
    result.error = makeStorageError('Mandate decode error', message, message);
    return result;
  }

  result.mandate = mandate;
  const mandateIdMatchesStored = mandate.mandateId === normalizedMandateId;
  result.checks.push({
    id: 'mandate-record',
    label: 'On-chain mandate record',
    status: mandateIdMatchesStored ? 'pass' : 'fail',
    detail: mandateIdMatchesStored
      ? `Loaded mandate created at ledger ${mandate.createdLedger} (stored status: ${mandate.status}, route v${mandate.routeVersion}).`
      : `Stored mandate_id (${mandate.mandateId}) does not match queried mandateId (${normalizedMandateId}).`,
  });

  // 3. Read Merchant, InvoiceIndex, and (if Settled) SettlementReceipt in parallel
  const merchantIdBytes = hexToUint8Array(mandate.merchantId);
  const invoiceKeyBytes = hexToUint8Array(mandate.invoiceKey);

  const [merchantSim, invoiceIndexSim, receiptSim] = await Promise.all([
    simulateContractRead(rpcServer, cfg, 'get_merchant', [xdr.ScVal.scvBytes(merchantIdBytes)]),
    simulateContractRead(rpcServer, cfg, 'get_invoice_index', [
      Address.fromString(mandate.buyer).toScVal(),
      xdr.ScVal.scvBytes(merchantIdBytes),
      xdr.ScVal.scvBytes(invoiceKeyBytes),
    ]),
    mandate.status === 'Settled'
      ? simulateContractRead(rpcServer, cfg, 'get_receipt', [xdr.ScVal.scvBytes(mandateIdBytes)])
      : Promise.resolve<SimReadResult | null>(null),
  ]);

  if (
    merchantSim.kind === 'rpc-error' ||
    invoiceIndexSim.kind === 'rpc-error' ||
    (receiptSim !== null && receiptSim.kind === 'rpc-error')
  ) {
    const firstErr =
      merchantSim.kind === 'rpc-error'
        ? `get_merchant(): ${merchantSim.message}`
        : invoiceIndexSim.kind === 'rpc-error'
          ? `get_invoice_index(): ${invoiceIndexSim.message}`
          : `get_receipt(): ${(receiptSim as { kind: 'rpc-error'; message: string }).message}`;

    result.verdict = 'UNVERIFIABLE';
    result.summary =
      'Cannot complete on-chain proof verification because Stellar Testnet RPC failed on a required contract read.';
    result.rpcRetentionNotice =
      'Partial contract reads succeeded, but dependent on-chain records could not be loaded from RPC. Verification is halted as UNVERIFIABLE.';
    result.checks.push({
      id: 'dependent-state-reads',
      label: 'Merchant, invoice index & receipt reads',
      status: 'fail',
      detail: firstErr,
    });
    result.error = makeStorageError(
      'Incomplete on-chain verification',
      'Required contract storage entries could not be read from Stellar Testnet RPC.',
      firstErr,
    );
    return result;
  }

  let merchant: Merchant | null = null;
  if (merchantSim.kind === 'ok' && merchantSim.value !== null) {
    try {
      merchant = decodeMerchant(merchantSim.value);
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      result.verdict = 'UNVERIFIABLE';
      result.summary = 'Failed to decode on-chain Merchant record.';
      result.error = makeStorageError('Merchant decode error', message, message);
      return result;
    }
  }
  result.merchant = merchant;

  let invoiceIndex: InvoiceIndex | null = null;
  if (invoiceIndexSim.kind === 'ok') {
    try {
      invoiceIndex = decodeInvoiceIndex(invoiceIndexSim.value);
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      result.verdict = 'UNVERIFIABLE';
      result.summary = 'Failed to decode on-chain InvoiceIndex record.';
      result.error = makeStorageError('InvoiceIndex decode error', message, message);
      return result;
    }
  }
  result.invoiceIndex = invoiceIndex;

  const nowUnixSecs = params.nowUnixSecs ?? Math.floor(Date.now() / 1000);
  const derivedStatus: DerivedMandateStatus = deriveMandateStatus(mandate, merchant, nowUnixSecs);
  result.derivedStatus = derivedStatus;

  // 4. Branch by authoritative stored Mandate.status
  // ---------------------------------------------------------------------------
  // Case A: Active (including derived Active, Stale, Blocked, Expired) -> PENDING (never VERIFIED! I-10)
  // ---------------------------------------------------------------------------
  if (mandate.status === 'Active') {
    let statusDetail: string;
    if (derivedStatus === 'Stale') {
      statusDetail = `Mandate is Approved (not paid) and currently Stale: bound to route v${mandate.routeVersion}, while merchant active route is now v${merchant?.routeVersion ?? '?'}. Buyer must cancel and reapprove; no funds were reserved or transferred.`;
    } else if (derivedStatus === 'Blocked') {
      statusDetail =
        'Mandate is Approved (not paid) and currently Blocked: merchant authority has been revoked by the demo issuer. Settlement is blocked and no funds moved.';
    } else if (derivedStatus === 'Expired') {
      statusDetail = `Mandate approval expired at Unix ${mandate.expiresAt} without settlement (awaiting on-chain expire_mandate or cancel_mandate). No funds moved.`;
    } else {
      statusDetail =
        'Mandate is Approved — not yet paid. Creating a mandate moves and reserves zero funds on-chain.';
    }

    result.checks.push({
      id: 'mandate-status',
      label: 'Settlement status (I-10)',
      status: 'warn',
      detail: statusDetail,
    });

    if (normalizedTxHashParam !== null) {
      result.checks.push({
        id: 'tx-hash-evidence',
        label: 'Transaction hash evidence (I-10)',
        status: 'warn',
        detail: `Supplied ?tx=${normalizedTxHashParam} is NOT accepted as proof of settlement because the on-chain mandate is still Active (unsettled). Approval or an unconfirmed/unrelated transaction hash is never proof of payment.`,
      });
    } else {
      result.checks.push({
        id: 'tx-hash-evidence',
        label: 'Transaction hash evidence',
        status: 'na',
        detail: 'No settlement transaction exists yet because the mandate has not settled.',
      });
    }

    // Optional off-chain commitment preview check against Active mandate terms
    if (rawSupplierInvoiceId !== null) {
      await evaluateCommitmentCheck(result, cfg, {
        supplierInvoiceId: rawSupplierInvoiceId,
        assetContractId: mandate.asset,
        buyer: mandate.buyer,
        recipient: mandate.recipient,
        merchantId: mandate.merchantId,
        routeVersion: mandate.routeVersion,
        amountAtomic: mandate.amountAtomic,
        expiresAt: mandate.expiresAt,
        expectedInvoiceKey: mandate.invoiceKey,
        expectedInvoiceDigest: mandate.invoiceDigest,
      });
    } else {
      result.checks.push({
        id: 'invoice-commitment',
        label: 'Off-chain invoice commitment (SEC-03)',
        status: 'na',
        detail:
          'Optional supplierInvoiceId not supplied. Provide it to recompute and cross-check invoice_key and invoice_digest.',
      });
    }

    if (!configValid || !mandateIdMatchesStored) {
      result.verdict = 'FAILED';
      result.summary =
        'Verification failed: on-chain contract configuration or mandate identity record failed validation.';
      return result;
    }

    result.verdict = 'PENDING';
    result.summary =
      derivedStatus === 'Active'
        ? 'Approved — not yet paid. On-chain mandate is active with zero funds reserved or settled.'
        : `Not paid — mandate is currently ${derivedStatus} on-chain and cannot be treated as settled.`;
    return result;
  }

  // ---------------------------------------------------------------------------
  // Case B: Cancelled or Expired -> FAILED (terminated without settlement)
  // ---------------------------------------------------------------------------
  if (mandate.status === 'Cancelled' || mandate.status === 'Expired') {
    result.verdict = 'FAILED';
    result.summary =
      mandate.status === 'Cancelled'
        ? 'Mandate was cancelled by the buyer without settlement. No payment occurred and no settlement receipt exists.'
        : 'Mandate expired without settlement. No payment occurred and no settlement receipt exists.';

    result.checks.push({
      id: 'mandate-status',
      label: 'Settlement status',
      status: 'fail',
      detail: `On-chain mandate terminated with status ${mandate.status} (no SettlementReceipt recorded).`,
    });

    if (normalizedTxHashParam !== null) {
      result.checks.push({
        id: 'tx-hash-evidence',
        label: 'Transaction hash evidence (I-10)',
        status: 'fail',
        detail: `Supplied ?tx=${normalizedTxHashParam} rejected: mandate is terminally ${mandate.status} and was never settled.`,
      });
    } else {
      result.checks.push({
        id: 'tx-hash-evidence',
        label: 'Transaction hash evidence',
        status: 'na',
        detail: 'No settlement transaction exists for a non-settled terminal mandate.',
      });
    }

    if (rawSupplierInvoiceId !== null) {
      await evaluateCommitmentCheck(result, cfg, {
        supplierInvoiceId: rawSupplierInvoiceId,
        assetContractId: mandate.asset,
        buyer: mandate.buyer,
        recipient: mandate.recipient,
        merchantId: mandate.merchantId,
        routeVersion: mandate.routeVersion,
        amountAtomic: mandate.amountAtomic,
        expiresAt: mandate.expiresAt,
        expectedInvoiceKey: mandate.invoiceKey,
        expectedInvoiceDigest: mandate.invoiceDigest,
      });
    }

    return result;
  }

  // ---------------------------------------------------------------------------
  // Case C: Settled -> Full Authoritative Cross-Checks + 3-Tier DEC-11 Tx Discovery + SEC-03 Commitment
  // ---------------------------------------------------------------------------
  let hasFailure = !configValid || !mandateIdMatchesStored;

  result.checks.push({
    id: 'mandate-status',
    label: 'Settlement status',
    status: 'pass',
    detail: `On-chain mandate status is Settled (ledger ${mandate.settledLedger ?? 'unknown'}).`,
  });

  // Asset check against allowlisted demo asset
  if (mandate.asset !== cfg.allowedAssetContractId) {
    hasFailure = true;
    result.checks.push({
      id: 'allowed-asset',
      label: 'Allowlisted settlement asset',
      status: 'fail',
      detail: `Mandate asset (${mandate.asset}) does not match configured allowed asset (${cfg.allowedAssetContractId}).`,
    });
  } else {
    result.checks.push({
      id: 'allowed-asset',
      label: 'Allowlisted settlement asset',
      status: 'pass',
      detail: `Settlement asset matches ${cfg.allowedAssetLabel} (${cfg.allowedAssetContractId}).`,
    });
  }

  // Decode and cross-check SettlementReceipt
  let receipt: SettlementReceipt | null = null;
  if (receiptSim && receiptSim.kind === 'ok' && receiptSim.value !== null) {
    try {
      receipt = decodeReceipt(receiptSim.value);
    } catch (err) {
      hasFailure = true;
      const message = err instanceof Error ? err.message : String(err);
      result.checks.push({
        id: 'receipt-match',
        label: 'On-chain settlement receipt cross-check',
        status: 'fail',
        detail: `Failed to decode SettlementReceipt: ${message}`,
      });
    }
  } else {
    hasFailure = true;
    result.checks.push({
      id: 'receipt-match',
      label: 'On-chain settlement receipt cross-check',
      status: 'fail',
      detail: 'Mandate is marked Settled, but get_receipt(mandateId) returned no SettlementReceipt.',
    });
  }

  result.receipt = receipt;

  if (receipt !== null) {
    const mismatches: string[] = [];
    if (receipt.mandateId !== mandate.mandateId) mismatches.push('mandateId');
    if (receipt.merchantId !== mandate.merchantId) mismatches.push('merchantId');
    if (receipt.invoiceDigest !== mandate.invoiceDigest) mismatches.push('invoiceDigest');
    if (receipt.buyer !== mandate.buyer) mismatches.push('buyer');
    if (receipt.recipient !== mandate.recipient) mismatches.push('recipient');
    if (receipt.routeVersion !== mandate.routeVersion) mismatches.push('routeVersion');
    if (receipt.asset !== mandate.asset) mismatches.push('asset');
    if (receipt.amountAtomic !== mandate.amountAtomic) mismatches.push('amountAtomic');
    if (mandate.settledLedger === null || receipt.settledLedger !== mandate.settledLedger) {
      mismatches.push('settledLedger');
    }
    if (mandate.settledAt === null || receipt.settledAt !== mandate.settledAt) {
      mismatches.push('settledAt');
    }
    if (receipt.issuer !== contractConfig.issuer) {
      mismatches.push('issuer');
    }

    if (mismatches.length > 0) {
      hasFailure = true;
      result.checks.push({
        id: 'receipt-match',
        label: 'On-chain settlement receipt cross-check',
        status: 'fail',
        detail: `Discrepancy between Mandate and SettlementReceipt fields: ${mismatches.join(', ')}.`,
      });
    } else {
      result.checks.push({
        id: 'receipt-match',
        label: 'On-chain settlement receipt cross-check',
        status: 'pass',
        detail: `SettlementReceipt matches Mandate across all 10 fields (buyer, recipient, route v${receipt.routeVersion}, ${formatAtomicAmount(receipt.amountAtomic, cfg.allowedAssetDecimals)} ${cfg.allowedAssetCode}, ledger ${receipt.settledLedger}).`,
      });
    }
  }

  // Cross-check InvoiceIndex lock
  const invoiceIndexValid =
    invoiceIndex !== null &&
    invoiceIndex.settledMandate === mandate.mandateId &&
    invoiceIndex.activeMandate === null &&
    invoiceIndex.buyer === mandate.buyer &&
    invoiceIndex.merchantId === mandate.merchantId &&
    invoiceIndex.invoiceKey === mandate.invoiceKey;

  if (!invoiceIndexValid || invoiceIndex === null) {
    hasFailure = true;
    result.checks.push({
      id: 'invoice-index-lock',
      label: 'Invoice deduplication lock (InvoiceIndex)',
      status: 'fail',
      detail:
        invoiceIndex === null
          ? 'InvoiceIndex record is missing for a Settled mandate.'
          : `InvoiceIndex mismatch: settled_mandate=${invoiceIndex.settledMandate ?? 'null'}, active_mandate=${invoiceIndex.activeMandate ?? 'null'} (expected settled_mandate=${mandate.mandateId}, active_mandate=null).`,
    });
  } else {
    result.checks.push({
      id: 'invoice-index-lock',
      label: 'Invoice deduplication lock (InvoiceIndex)',
      status: 'pass',
      detail: `InvoiceIndex permanently locked to settled mandate (revision ${invoiceIndex.revision}, active_mandate=null).`,
    });
  }

  // Historical merchant context (PRD §5.8 / §12.4: later route rotation or revocation does NOT invalidate historical settlement)
  if (receipt !== null) {
    if (merchant === null) {
      result.checks.push({
        id: 'merchant-history',
        label: 'Historical merchant & demo issuer snapshot',
        status: 'warn',
        detail: `Current merchant record unavailable; historical proof relies on receipt snapshot (demo issuer ${receipt.issuer}, identity digest ${receipt.identityDigestSnapshot.slice(0, 12)}…).`,
      });
    } else if (merchant.status === 'Revoked') {
      result.checks.push({
        id: 'merchant-history',
        label: 'Historical merchant & demo issuer snapshot',
        status: 'pass',
        detail: `Settled validly at route v${receipt.routeVersion} under demo issuer ${receipt.issuer}. Note: merchant was subsequently Revoked (does not retroactively invalidate historical settlement).`,
      });
    } else if (merchant.routeVersion !== receipt.routeVersion) {
      result.checks.push({
        id: 'merchant-history',
        label: 'Historical merchant & demo issuer snapshot',
        status: 'pass',
        detail: `Settled validly at historical route v${receipt.routeVersion} (${receipt.recipient}). Merchant currently uses route v${merchant.routeVersion} (${merchant.activeRecipient}).`,
      });
    } else {
      result.checks.push({
        id: 'merchant-history',
        label: 'Historical merchant & demo issuer snapshot',
        status: 'pass',
        detail: `Merchant active at route v${merchant.routeVersion} under demo issuer ${receipt.issuer} (Demo issuer attested).`,
      });
    }
  }

  // ---------------------------------------------------------------------------
  // 3-Tier DEC-11 Transaction Hash Discovery & Cross-Verification
  // ---------------------------------------------------------------------------
  if (receipt !== null) {
    const txOutcome = await resolveAndVerifyTransactionHash({
      rpcServer,
      fetchFn,
      cfg,
      mandateId: normalizedMandateId,
      mandateIdBytes,
      receipt,
      txHashParam: normalizedTxHashParam,
    });

    result.txHash = txOutcome.txHash;
    result.txSource = txOutcome.txSource;
    result.txConfirmedLedger = txOutcome.txConfirmedLedger;
    result.explorerTxUrl = txOutcome.txHash
      ? explorerTxUrl(txOutcome.txHash, cfg.explorerBaseUrl)
      : null;
    if (txOutcome.rpcRetentionNotice) {
      result.rpcRetentionNotice = txOutcome.rpcRetentionNotice;
    }
    result.checks.push(txOutcome.check);
    if (txOutcome.contradictionFailure) {
      hasFailure = true;
    }
  }

  // ---------------------------------------------------------------------------
  // Optional Off-Chain Commercial Commitment Reconstruction (SEC-03 / I-10)
  // ---------------------------------------------------------------------------
  if (rawSupplierInvoiceId !== null && receipt !== null) {
    const matched = await evaluateCommitmentCheck(result, cfg, {
      supplierInvoiceId: rawSupplierInvoiceId,
      assetContractId: receipt.asset,
      buyer: receipt.buyer,
      recipient: receipt.recipient,
      merchantId: receipt.merchantId,
      routeVersion: receipt.routeVersion,
      amountAtomic: receipt.amountAtomic,
      expiresAt: mandate.expiresAt,
      expectedInvoiceKey: mandate.invoiceKey,
      expectedInvoiceDigest: receipt.invoiceDigest,
    });
    if (!matched) {
      hasFailure = true;
    }
  } else {
    result.checks.push({
      id: 'invoice-commitment',
      label: 'Off-chain invoice commitment (SEC-03)',
      status: 'na',
      detail:
        'Optional supplierInvoiceId not provided. Enter the off-chain invoice reference to independently reconstruct and verify invoice_key and RFC 8785 JCS invoice_digest.',
    });
  }

  // Final verdict for Settled mandate
  if (hasFailure) {
    result.verdict = 'FAILED';
    result.summary =
      'Verification failed: one or more on-chain cross-checks, supplied transaction hash evidence, or off-chain invoice commitments contradicted the recorded settlement.';
  } else {
    result.verdict = 'VERIFIED';
    result.summary = `Paid on Stellar Testnet at ledger ${receipt!.settledLedger}: on-chain Mandate, SettlementReceipt, and InvoiceIndex are consistent and verified.`;
  }

  return result;
}

interface CommitmentInput {
  supplierInvoiceId: string;
  assetContractId: string;
  buyer: string;
  recipient: string;
  merchantId: string;
  routeVersion: number;
  amountAtomic: string;
  expiresAt: number;
  expectedInvoiceKey: string;
  expectedInvoiceDigest: string;
}

async function evaluateCommitmentCheck(
  result: VerificationResult,
  cfg: RouteSealAppConfig,
  input: CommitmentInput,
): Promise<boolean> {
  try {
    const [keyRes, digestRes] = await Promise.all([
      computeInvoiceKey({
        network: cfg.networkPassphrase,
        contractId: cfg.contractId,
        buyer: input.buyer,
        merchantId: input.merchantId,
        supplierInvoiceId: input.supplierInvoiceId,
      }),
      computeInvoiceDigest({
        network: cfg.networkPassphrase,
        contractId: cfg.contractId,
        assetContractId: input.assetContractId,
        buyer: input.buyer,
        recipient: input.recipient,
        merchantId: input.merchantId,
        supplierInvoiceId: input.supplierInvoiceId,
        amountAtomic: input.amountAtomic,
        routeVersion: input.routeVersion,
        expiresAt: input.expiresAt,
      }),
    ]);

    result.recomputedInvoiceKey = keyRes.invoiceKeyHex;
    result.recomputedInvoiceDigest = digestRes.invoiceDigestHex;

    const keyMatch = keyRes.invoiceKeyHex === input.expectedInvoiceKey;
    const digestMatch = digestRes.invoiceDigestHex === input.expectedInvoiceDigest;
    const matched = keyMatch && digestMatch;
    result.commitmentMatched = matched;

    if (matched) {
      result.checks.push({
        id: 'invoice-commitment',
        label: 'Off-chain invoice commitment (SEC-03)',
        status: 'pass',
        detail: `Reconstructed invoice_key and RFC 8785 JCS invoice_digest for "${keyRes.normalizedSupplierInvoiceId}" match on-chain Mandate and SettlementReceipt byte-for-byte.`,
      });
    } else {
      const reasons: string[] = [];
      if (!keyMatch) {
        reasons.push(
          `invoice_key mismatch (computed ${keyRes.invoiceKeyHex.slice(0, 12)}… vs on-chain ${input.expectedInvoiceKey.slice(0, 12)}…)`,
        );
      }
      if (!digestMatch) {
        reasons.push(
          `invoice_digest mismatch (computed ${digestRes.invoiceDigestHex.slice(0, 12)}… vs on-chain ${input.expectedInvoiceDigest.slice(0, 12)}…)`,
        );
      }
      result.checks.push({
        id: 'invoice-commitment',
        label: 'Off-chain invoice commitment (SEC-03)',
        status: 'fail',
        detail: `Supplied supplierInvoiceId ("${keyRes.normalizedSupplierInvoiceId}") does not match on-chain commitment: ${reasons.join('; ')}.`,
      });
    }

    return matched;
  } catch (err) {
    result.commitmentMatched = false;
    const detail =
      err instanceof InvoiceValidationError
        ? `Invalid supplierInvoiceId (${err.code}): ${err.message}`
        : `Commitment reconstruction error: ${err instanceof Error ? err.message : String(err)}`;
    result.checks.push({
      id: 'invoice-commitment',
      label: 'Off-chain invoice commitment (SEC-03)',
      status: 'fail',
      detail,
    });
    return false;
  }
}

interface TxResolutionParams {
  rpcServer: VerifierRpcClient;
  fetchFn: VerifierFetchFn;
  cfg: RouteSealAppConfig;
  mandateId: string;
  mandateIdBytes: Uint8Array;
  receipt: SettlementReceipt;
  txHashParam: string | null;
}

interface TxResolutionOutcome {
  txHash: string | null;
  txSource: TxEvidenceSource;
  txConfirmedLedger: number | null;
  rpcRetentionNotice: string | null;
  check: VerificationCheckItem;
  contradictionFailure: boolean;
}

async function resolveAndVerifyTransactionHash(
  params: TxResolutionParams,
): Promise<TxResolutionOutcome> {
  const { rpcServer, fetchFn, cfg, mandateId, mandateIdBytes, receipt, txHashParam } = params;
  const settledLedger = receipt.settledLedger;

  let health: VerifierHealthResponse | null = null;
  let rpcRetentionNotice: string | null = null;

  try {
    health = await rpcServer.getHealth();
  } catch {
    rpcRetentionNotice =
      'Stellar Testnet RPC getHealth() was unavailable; attempting Horizon fallback to resolve the settlement transaction hash.';
  }

  const withinRpcRetention = health !== null && settledLedger >= health.oldestLedger;
  let tier1TxHash: string | null = null;

  // ---------------------------------------------------------------------------
  // Tier 1: Exact-ledger RPC `getEvents` within ~7-day RPC retention window
  // ---------------------------------------------------------------------------
  if (withinRpcRetention) {
    try {
      const topic0 = xdr.ScVal.scvSymbol('mandate_settled').toXDR('base64');
      const topic1 = xdr.ScVal.scvBytes(mandateIdBytes).toXDR('base64');

      const eventsRes = await rpcServer.getEvents({
        startLedger: settledLedger,
        endLedger: settledLedger + 1,
        filters: [
          {
            type: 'contract',
            contractIds: [cfg.contractId],
            topics: [[topic0, topic1, '**']],
          },
        ],
        limit: 10,
      });

      const matchedEvent = (eventsRes.events ?? []).find((ev) => {
        if (ev.ledger !== settledLedger) return false;
        const evContract = extractEventContractId(ev.contractId);
        if (evContract !== null && evContract !== cfg.contractId) return false;
        return typeof ev.txHash === 'string' && HEX_64_RE.test(ev.txHash);
      });

      if (matchedEvent) {
        const candidateHash = matchedEvent.txHash.toLowerCase();
        const txResp = await rpcServer.getTransaction(candidateHash);
        const txOk =
          txResp.status === rpc.Api.GetTransactionStatus.SUCCESS &&
          txResp.ledger === settledLedger;

        if (!txOk) {
          return {
            txHash: null,
            txSource: 'unavailable',
            txConfirmedLedger: null,
            rpcRetentionNotice,
            contradictionFailure: true,
            check: {
              id: 'tx-hash-evidence',
              label: 'Transaction hash evidence (DEC-11)',
              status: 'fail',
              detail: `RPC MandateSettled event txHash (${candidateHash}) failed getTransaction cross-verification (status=${txResp.status}, ledger=${txResp.ledger ?? 'none'}, expected ledger=${settledLedger}).`,
            },
          };
        }

        tier1TxHash = candidateHash;
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      rpcRetentionNotice = `RPC getEvents lookup for ledger ${settledLedger} failed (${msg}); falling back to Horizon.`;
    }
  } else if (health !== null && settledLedger < health.oldestLedger) {
    rpcRetentionNotice = `RPC 7-day event history pruned ledger ${settledLedger} (RPC oldestLedger=${health.oldestLedger}). Using Horizon fallback per DEC-11; authoritative proof comes from live contract storage.`;
  }

  // If Tier 1 found an authoritative txHash:
  if (tier1TxHash !== null) {
    if (txHashParam !== null && txHashParam !== tier1TxHash) {
      return {
        txHash: null,
        txSource: 'unavailable',
        txConfirmedLedger: null,
        rpcRetentionNotice,
        contradictionFailure: true,
        check: {
          id: 'tx-hash-evidence',
          label: 'Transaction hash evidence (DEC-11)',
          status: 'fail',
          detail: `Supplied ?tx=${txHashParam} contradicts authoritative MandateSettled event txHash (${tier1TxHash}) at ledger ${settledLedger}. Rejected per I-10.`,
        },
      };
    }

    return {
      txHash: tier1TxHash,
      txSource: 'rpc-events',
      txConfirmedLedger: settledLedger,
      rpcRetentionNotice,
      contradictionFailure: false,
      check: {
        id: 'tx-hash-evidence',
        label: 'Transaction hash evidence (DEC-11 Tier 1)',
        status: 'pass',
        detail:
          txHashParam !== null
            ? `Confirmed tx ${tier1TxHash} at ledger ${settledLedger} via RPC getEvents + getTransaction; supplied ?tx= parameter matched.`
            : `Discovered and verified tx ${tier1TxHash} at ledger ${settledLedger} via RPC MandateSettled event + getTransaction.`,
      },
    };
  }

  // ---------------------------------------------------------------------------
  // Tier 3 (when user explicitly supplied ?tx= and Tier 1 did not yield a match)
  // ---------------------------------------------------------------------------
  const horizonBase = cfg.horizonUrl.replace(/\/$/, '');

  if (txHashParam !== null) {
    // First try RPC getTransaction if still within RPC retention window
    if (withinRpcRetention) {
      try {
        const rpcTx = await rpcServer.getTransaction(txHashParam);
        if (rpcTx.status === rpc.Api.GetTransactionStatus.FAILED) {
          return {
            txHash: null,
            txSource: 'unavailable',
            txConfirmedLedger: null,
            rpcRetentionNotice,
            contradictionFailure: true,
            check: {
              id: 'tx-hash-evidence',
              label: 'Transaction hash evidence (DEC-11 Tier 3)',
              status: 'fail',
              detail: `Supplied ?tx=${txHashParam} failed on-chain (status=FAILED). Rejected per I-10.`,
            },
          };
        }
        if (rpcTx.status === rpc.Api.GetTransactionStatus.SUCCESS) {
          const envCheck = inspectEnvelopeForSettlement(
            rpcTx.envelopeXdr,
            cfg.networkPassphrase,
            cfg.contractId,
            mandateId,
          );
          if (rpcTx.ledger !== settledLedger) {
            return {
              txHash: null,
              txSource: 'unavailable',
              txConfirmedLedger: null,
              rpcRetentionNotice,
              contradictionFailure: true,
              check: {
                id: 'tx-hash-evidence',
                label: 'Transaction hash evidence (DEC-11 Tier 3)',
                status: 'fail',
                detail: `Supplied ?tx=${txHashParam} confirmed at ledger ${rpcTx.ledger ?? 'unknown'}, which does not match receipt settledLedger ${settledLedger}. Rejected per I-10.`,
              },
            };
          }
          if (envCheck && (!envCheck.matchesContract || envCheck.matchesSettlementMandate === false)) {
            return {
              txHash: null,
              txSource: 'unavailable',
              txConfirmedLedger: null,
              rpcRetentionNotice,
              contradictionFailure: true,
              check: {
                id: 'tx-hash-evidence',
                label: 'Transaction hash evidence (DEC-11 Tier 3)',
                status: 'fail',
                detail: `Supplied ?tx=${txHashParam} does not invoke settle_mandate(${mandateId.slice(0, 12)}…) on contract ${cfg.contractId}. Rejected per I-10.`,
              },
            };
          }
          return {
            txHash: txHashParam,
            txSource: 'url-param-cross-verified',
            txConfirmedLedger: settledLedger,
            rpcRetentionNotice,
            contradictionFailure: false,
            check: {
              id: 'tx-hash-evidence',
              label: 'Transaction hash evidence (DEC-11 Tier 3)',
              status: 'pass',
              detail: `Supplied ?tx=${txHashParam} cross-verified via RPC getTransaction (SUCCESS at ledger ${settledLedger}).`,
            },
          };
        }
      } catch {
        // Fall through to Horizon /transactions/{hash}
      }
    }

    // Cross-verify supplied ?tx= via Horizon GET /transactions/{hash}
    const txRes = await fetchHorizonJson<HorizonTxRecord>(
      fetchFn,
      `${horizonBase}/transactions/${encodeURIComponent(txHashParam)}`,
    );

    if (!txRes.ok) {
      return {
        txHash: null,
        txSource: 'unavailable',
        txConfirmedLedger: null,
        rpcRetentionNotice,
        contradictionFailure: true,
        check: {
          id: 'tx-hash-evidence',
          label: 'Transaction hash evidence (DEC-11 Tier 3)',
          status: 'fail',
          detail: `Supplied ?tx=${txHashParam} could not be verified on Horizon (${txRes.message}). Rejected per I-10.`,
        },
      };
    }

    const txRecord = txRes.data;
    const txLedger = typeof txRecord.ledger === 'number' ? txRecord.ledger : Number(txRecord.ledger);
    const txSuccessful = txRecord.successful === true;
    const envCheck = inspectEnvelopeForSettlement(
      txRecord.envelope_xdr,
      cfg.networkPassphrase,
      cfg.contractId,
      mandateId,
    );

    if (!txSuccessful) {
      return {
        txHash: null,
        txSource: 'unavailable',
        txConfirmedLedger: null,
        rpcRetentionNotice,
        contradictionFailure: true,
        check: {
          id: 'tx-hash-evidence',
          label: 'Transaction hash evidence (DEC-11 Tier 3)',
          status: 'fail',
          detail: `Supplied ?tx=${txHashParam} did not succeed on-chain (successful=false). Rejected per I-10.`,
        },
      };
    }

    if (txLedger !== settledLedger) {
      return {
        txHash: null,
        txSource: 'unavailable',
        txConfirmedLedger: null,
        rpcRetentionNotice,
        contradictionFailure: true,
        check: {
          id: 'tx-hash-evidence',
          label: 'Transaction hash evidence (DEC-11 Tier 3)',
          status: 'fail',
          detail: `Supplied ?tx=${txHashParam} settled at ledger ${txLedger}, which mismatches SettlementReceipt ledger ${settledLedger}. Rejected per I-10.`,
        },
      };
    }

    if (envCheck && (!envCheck.matchesContract || envCheck.matchesSettlementMandate === false)) {
      return {
        txHash: null,
        txSource: 'unavailable',
        txConfirmedLedger: null,
        rpcRetentionNotice,
        contradictionFailure: true,
        check: {
          id: 'tx-hash-evidence',
          label: 'Transaction hash evidence (DEC-11 Tier 3)',
          status: 'fail',
          detail: `Supplied ?tx=${txHashParam} invokes contract ${envCheck.contractId ?? 'none'} (${envCheck.functionName ?? 'non-contract'}), not RouteSeal settle_mandate for this mandate. Rejected per I-10.`,
        },
      };
    }

    return {
      txHash: txHashParam,
      txSource: 'url-param-cross-verified',
      txConfirmedLedger: settledLedger,
      rpcRetentionNotice,
      contradictionFailure: false,
      check: {
        id: 'tx-hash-evidence',
        label: 'Transaction hash evidence (DEC-11 Tier 3)',
        status: 'pass',
        detail: `Supplied ?tx=${txHashParam} cross-verified against Horizon (successful=true, ledger=${settledLedger}).`,
      },
    };
  }

  // ---------------------------------------------------------------------------
  // Tier 2: Horizon Ledger Fallback GET /ledgers/{seq}/transactions?limit=200
  // ---------------------------------------------------------------------------
  const ledgerRes = await fetchHorizonJson<HorizonLedgerTxsResponse>(
    fetchFn,
    `${horizonBase}/ledgers/${settledLedger}/transactions?limit=${HORIZON_LEDGER_TX_LIMIT}`,
  );

  if (ledgerRes.ok) {
    const records = ledgerRes.data._embedded?.records ?? [];
    const validCandidates = records.filter((rec) => {
      if (rec.successful !== true) return false;
      if (Number(rec.ledger) !== settledLedger) return false;
      if (typeof rec.hash !== 'string' || !HEX_64_RE.test(rec.hash)) return false;
      const envCheck = inspectEnvelopeForSettlement(
        rec.envelope_xdr,
        cfg.networkPassphrase,
        cfg.contractId,
        mandateId,
      );
      if (envCheck && (!envCheck.matchesContract || envCheck.matchesSettlementMandate === false)) {
        return false;
      }
      return true;
    });

    // Prefer exact envelope match -> buyer source account match -> sole valid candidate
    const exactEnvelopeMatch = validCandidates.find((rec) => {
      const envCheck = inspectEnvelopeForSettlement(
        rec.envelope_xdr,
        cfg.networkPassphrase,
        cfg.contractId,
        mandateId,
      );
      return envCheck?.matchesSettlementMandate === true;
    });

    const buyerSourceMatch =
      exactEnvelopeMatch ??
      validCandidates.find((rec) => rec.source_account === receipt.buyer) ??
      (validCandidates.length === 1 ? validCandidates[0] : undefined);

    if (buyerSourceMatch && typeof buyerSourceMatch.hash === 'string') {
      const matchedHash = buyerSourceMatch.hash.toLowerCase();
      return {
        txHash: matchedHash,
        txSource: 'horizon-ledger',
        txConfirmedLedger: settledLedger,
        rpcRetentionNotice:
          rpcRetentionNotice ??
          `Resolved settlement transaction via Horizon ledger ${settledLedger} fallback (DEC-11 Tier 2).`,
        contradictionFailure: false,
        check: {
          id: 'tx-hash-evidence',
          label: 'Transaction hash evidence (DEC-11 Tier 2 Horizon fallback)',
          status: 'pass',
          detail: `Located and verified tx ${matchedHash} at ledger ${settledLedger} via Horizon /ledgers/${settledLedger}/transactions fallback.`,
        },
      };
    }
  }

  // Authoritative contract state verified, but explorer tx hash could not be resolved
  const unavailableNotice =
    rpcRetentionNotice ??
    `Settlement receipt is verified on-chain at ledger ${settledLedger}, but the transaction hash could not be resolved from RPC events or Horizon.`;

  return {
    txHash: null,
    txSource: 'unavailable',
    txConfirmedLedger: null,
    rpcRetentionNotice: unavailableNotice,
    contradictionFailure: false,
    check: {
      id: 'tx-hash-evidence',
      label: 'Transaction hash evidence (DEC-11)',
      status: 'warn',
      detail:
        'Authoritative on-chain receipt is verified, but the transaction hash is outside RPC retention and could not be uniquely resolved via Horizon. Supply ?tx=<hash> to cross-verify a specific transaction link.',
    },
  };
}

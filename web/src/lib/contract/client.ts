import {
  Account,
  Address,
  Asset,
  BASE_FEE,
  Contract,
  Horizon,
  Operation,
  SorobanDataBuilder,
  StrKey,
  Transaction,
  TransactionBuilder,
  rpc,
  scValToNative,
  type xdr,
} from '@stellar/stellar-sdk';
import {
  DEFAULT_TESTNET_CONFIG,
  assertTestnetConfig,
  type RouteSealAppConfig,
} from '../config.ts';
import {
  RouteSealMappedError,
  createRouteSealError,
  mapRouteSealError,
} from '../errors/index.ts';
import type {
  ArchivalRestoreDetail,
  ContractConfig,
  InvoiceIndex,
  Mandate,
  Merchant,
  PendingMerchantRegistration,
  PreSignAuthSummary,
  PreSignFundsDisclosure,
  PreSignTokenTransferSummary,
  RouteProposal,
  SettlementReceipt,
  TxSubmissionResult,
} from '../types.ts';
import { assertWalletNetworkMatches, type WalletAdapter } from '../wallet/index.ts';
import {
  addressToScVal,
  bytes32HexToScVal,
  decodeBytes32Hex,
  decodeContractConfig,
  decodeI128String,
  decodeMandate,
  decodeMerchant,
  decodeOptionalInvoiceIndex,
  decodeOptionalPendingMerchantRegistration,
  decodeOptionalRouteProposal,
  decodeRouteProposal,
  decodeSettlementReceipt,
  decodeU32,
  i128ToScVal,
  optionAddressToScVal,
  u64ToScVal,
} from './scval.ts';

export type {
  ArchivalRestoreDetail,
  PreSignAuthSummary,
  PreSignFundsDisclosure,
  PreSignTokenTransferSummary,
};

/** Standard all-zero Ed25519 StrKey used strictly for read-only Soroban simulations (no signature). */
export const SIMULATION_SOURCE_ACCOUNT =
  'GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHF';

const DEFAULT_TX_TIMEOUT_SECS = 60;
const DEFAULT_POLL_ATTEMPTS = 30;
const DEFAULT_POLL_INTERVAL_MS = 1500;

export interface RpcClientLike {
  getAccount(address: string): Promise<Account>;
  getHealth(): Promise<rpc.Api.GetHealthResponse>;
  simulateTransaction(
    tx: Transaction,
  ): Promise<rpc.Api.SimulateTransactionResponse>;
  sendTransaction(tx: Transaction): Promise<rpc.Api.SendTransactionResponse>;
  getTransaction(hash: string): Promise<rpc.Api.GetTransactionResponse>;
}

export interface HorizonAccountBalanceLike {
  asset_type: string;
  asset_code?: string;
  asset_issuer?: string;
  balance: string;
  limit?: string;
  is_authorized?: boolean;
}

export interface HorizonAccountLike {
  balances: HorizonAccountBalanceLike[];
}

export interface HorizonClientLike {
  loadAccount(accountId: string): Promise<HorizonAccountLike>;
}

export interface SacBalanceResult {
  balanceAtomic: string;
  hasTrustline: boolean;
}

export interface TrustlineStatus {
  accountExists: boolean;
  hasTrustline: boolean;
  isAuthorized: boolean;
  balance: string | null;
  limit: string | null;
}

export interface NetworkHealthStatus {
  status: string;
  latestLedger: number;
  oldestLedger: number;
  ledgerRetentionWindow: number;
}

export interface MutatingCallOptions {
  /** Optional pre-sign hook invoked with the verified Soroban auth-tree summary before `wallet.signTransaction`. */
  onBeforeSign?: (summary: PreSignAuthSummary) => void | Promise<void>;
}

export interface SettleMandateOptions extends MutatingCallOptions {
  /** Optional expected exact atomic amount to cross-check against the simulated SAC transfer auth tree. */
  expectedAmountAtomic?: string;
  /** Optional expected buyer address (defaults to signerAddress). */
  expectedBuyer?: string;
  /** Optional expected asset contract ID (defaults to config.allowedAssetContractId). */
  expectedAssetContractId?: string;
}

export interface ExpectedAuthInspection {
  /** Expected RouteSeal contract ID (C...). */
  contractId: string;
  /** Expected top-level RouteSeal method being invoked. */
  method: string;
  /** Expected connected wallet signer address (G...). */
  signerAddress: string;
  /** Allowlisted SAC asset contract ID (C...) for validating nested token transfers. */
  allowedAssetContractId: string;
  /** Optional expected settlement parameters for `settle_mandate` defense-in-depth checks. */
  expectedSettlement?: {
    buyer?: string;
    recipient?: string;
    amountAtomic?: string;
    assetContractId?: string;
  };
}

export interface RestoreFootprintPreamble {
  minResourceFee: string;
  transactionData: SorobanDataBuilder | xdr.SorobanTransactionData | string;
}

export type RestoreFootprintSource =
  | rpc.Api.SimulateTransactionRestoreResponse
  | { restorePreamble: RestoreFootprintPreamble }
  | ArchivalRestoreDetail;

export interface BuildRestoreFootprintOptions extends MutatingCallOptions {
  /** Classic inclusion fee in stroops (default `BASE_FEE`; resource fee is added from `sorobanData`). */
  fee?: string;
  timeoutSeconds?: number;
}

export interface ProposeMerchantParams extends MutatingCallOptions {
  signerAddress: string;
  merchantId: string;
  admin: string;
  initialRecipient: string;
  identityDigest: string;
}

export interface AcceptMerchantParams extends MutatingCallOptions {
  signerAddress: string;
  merchantId: string;
}

export interface ProposeRouteParams extends MutatingCallOptions {
  signerAddress: string;
  merchantId: string;
  proposedRecipient: string;
  proposalNonce: string | bigint | number;
}

export interface ApproveRouteParams extends MutatingCallOptions {
  signerAddress: string;
  merchantId: string;
  proposalNonce: string | bigint | number;
}

export interface RevokeMerchantParams extends MutatingCallOptions {
  signerAddress: string;
  merchantId: string;
}

export interface CreateMandateParams extends MutatingCallOptions {
  signerAddress: string;
  buyer?: string;
  merchantId: string;
  invoiceKey: string;
  invoiceDigest: string;
  asset?: string;
  amountAtomic: string | bigint;
  expiresAt: number;
}

export interface CancelMandateParams extends MutatingCallOptions {
  signerAddress: string;
  mandateId: string;
}

export interface ExpireMandateParams extends MutatingCallOptions {
  signerAddress: string;
  mandateId: string;
}

export interface BuildChangeTrustOptions {
  limit?: string;
  fee?: string;
  timeoutSeconds?: number;
}

export interface RouteSealClientOptions {
  config?: RouteSealAppConfig;
  rpcServer?: RpcClientLike;
  horizonServer?: HorizonClientLike;
  wallet?: WalletAdapter | null;
  txTimeoutSeconds?: number;
  pollAttempts?: number;
  pollIntervalMs?: number;
  sleep?: (ms: number) => Promise<void>;
  onBeforeSign?: (summary: PreSignAuthSummary) => void | Promise<void>;
}

function defaultSleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function assertValidSignerAccount(address: string, label = 'signerAddress'): string {
  if (typeof address !== 'string' || !StrKey.isValidEd25519PublicKey(address)) {
    throw createRouteSealError({
      layer: 'validation',
      prdCode: 'ERR_NOT_AUTHORIZED',
      title: 'Invalid Signer Account',
      message: `${label} must be a valid Stellar Testnet account public key (G...).`,
      recommendedAction: 'Connect a valid Stellar Testnet wallet account and retry.',
      technicalDetails: `Invalid ${label}: "${String(address)}"`,
    });
  }
  return address;
}

function isHorizonNotFoundError(err: unknown): boolean {
  if (typeof err !== 'object' || err === null) {
    return false;
  }
  const rec = err as Record<string, unknown>;
  if (rec.name === 'NotFoundError') return true;
  const response = rec.response as Record<string, unknown> | undefined;
  if (response?.status === 404) return true;
  if (rec.status === 404) return true;
  return false;
}

function isSimulationErrorResponse(
  sim: rpc.Api.SimulateTransactionResponse,
): sim is rpc.Api.SimulateTransactionErrorResponse {
  return (
    rpc.Api.isSimulationError(sim) ||
    ('error' in sim && typeof (sim as { error?: unknown }).error === 'string' && (sim as { error: string }).error.length > 0)
  );
}

function isSimulationRestoreResponse(
  sim: rpc.Api.SimulateTransactionResponse,
): sim is rpc.Api.SimulateTransactionRestoreResponse {
  return (
    rpc.Api.isSimulationRestore(sim) ||
    ('restorePreamble' in sim && Boolean((sim as { restorePreamble?: unknown }).restorePreamble))
  );
}

function authGuardError(
  title: string,
  message: string,
  recommendedAction: string,
  technicalDetails?: string,
): RouteSealMappedError {
  return createRouteSealError({
    layer: 'wallet',
    prdCode: 'ERR_NOT_AUTHORIZED',
    title,
    message,
    recommendedAction,
    technicalDetails,
  });
}

function decodeScAddressString(scAddr: xdr.ScAddress | undefined, label: string): string {
  if (!scAddr) {
    throw authGuardError(
      'Malformed Authorization Entry',
      `Simulated authorization is missing ${label}. Signing blocked.`,
      'Do not sign this transaction. Refresh the page and retry against Stellar Testnet RPC.',
      `Missing ScAddress for ${label}`,
    );
  }
  try {
    return Address.fromScAddress(scAddr).toString();
  } catch (err) {
    throw authGuardError(
      'Malformed Authorization Entry',
      `Simulated authorization contains an unreadable ${label}. Signing blocked.`,
      'Do not sign this transaction. Refresh the page and retry against Stellar Testnet RPC.',
      err instanceof Error ? err.message : String(err),
    );
  }
}

function decodeAuthorizedContractFn(
  inv: xdr.SorobanAuthorizedInvocation | undefined,
  contextLabel: string,
): { contractId: string; functionName: string; args: xdr.ScVal[]; subInvocations: xdr.SorobanAuthorizedInvocation[] } {
  const fn = inv?.function as
    | {
        type?: string;
        contractFn?: {
          contractAddress?: xdr.ScAddress;
          functionName?: string | Uint8Array;
          args?: xdr.ScVal[];
        };
      }
    | undefined;

  if (!inv || !fn || fn.type !== 'sorobanAuthorizedFunctionTypeContractFn' || !fn.contractFn) {
    throw authGuardError(
      'Unexpected Soroban Authorization',
      `Simulated ${contextLabel} requests a non-contract host function authorization. Signing blocked.`,
      'Do not sign this transaction. Only expected RouteSeal contract calls are permitted.',
      `Unexpected authorized function type=${String(fn?.type)} in ${contextLabel}`,
    );
  }

  const contractId = decodeScAddressString(fn.contractFn.contractAddress, `${contextLabel}.contractAddress`);
  const rawFnName = fn.contractFn.functionName;
  const functionName =
    typeof rawFnName === 'string'
      ? rawFnName
      : rawFnName instanceof Uint8Array
        ? new TextDecoder().decode(rawFnName)
        : String(rawFnName ?? '');
  const args = Array.isArray(fn.contractFn.args) ? fn.contractFn.args : [];
  const subInvocations = Array.isArray(inv.subInvocations) ? inv.subInvocations : [];

  return { contractId, functionName, args, subInvocations };
}

function decodeScValAddressArg(arg: xdr.ScVal | undefined, fieldName: string): string {
  if (!arg) {
    throw authGuardError(
      'Malformed Token Transfer Authorization',
      `Simulated token transfer authorization is missing ${fieldName}. Signing blocked.`,
      'Do not sign this transaction. Refresh and inspect the mandate before retrying.',
      `Missing ${fieldName} ScVal argument`,
    );
  }
  let nativeVal: unknown;
  try {
    nativeVal = scValToNative(arg);
  } catch (err) {
    throw authGuardError(
      'Malformed Token Transfer Authorization',
      `Unable to decode ${fieldName} in simulated token transfer authorization. Signing blocked.`,
      'Do not sign this transaction. Refresh and inspect the mandate before retrying.',
      err instanceof Error ? err.message : String(err),
    );
  }
  if (
    typeof nativeVal !== 'string' ||
    (!StrKey.isValidEd25519PublicKey(nativeVal) && !StrKey.isValidContract(nativeVal))
  ) {
    throw authGuardError(
      'Malformed Token Transfer Authorization',
      `Simulated token transfer authorization has an invalid ${fieldName} address. Signing blocked.`,
      'Do not sign this transaction. Refresh and inspect the mandate before retrying.',
      `Invalid ${fieldName} address: ${String(nativeVal)}`,
    );
  }
  return nativeVal;
}

function decodeScValPositiveBigIntArg(arg: xdr.ScVal | undefined, fieldName: string): bigint {
  if (!arg) {
    throw authGuardError(
      'Malformed Token Transfer Authorization',
      `Simulated token transfer authorization is missing ${fieldName}. Signing blocked.`,
      'Do not sign this transaction. Refresh and inspect the mandate before retrying.',
      `Missing ${fieldName} ScVal argument`,
    );
  }
  let nativeVal: unknown;
  try {
    nativeVal = scValToNative(arg);
  } catch (err) {
    throw authGuardError(
      'Malformed Token Transfer Authorization',
      `Unable to decode ${fieldName} in simulated token transfer authorization. Signing blocked.`,
      'Do not sign this transaction. Refresh and inspect the mandate before retrying.',
      err instanceof Error ? err.message : String(err),
    );
  }

  let amount: bigint;
  if (typeof nativeVal === 'bigint') {
    amount = nativeVal;
  } else if (typeof nativeVal === 'number' && Number.isSafeInteger(nativeVal)) {
    amount = BigInt(nativeVal);
  } else if (typeof nativeVal === 'string' && /^-?\d+$/.test(nativeVal.trim())) {
    amount = BigInt(nativeVal.trim());
  } else {
    throw authGuardError(
      'Malformed Token Transfer Authorization',
      `Simulated token transfer authorization has a non-integer ${fieldName}. Signing blocked.`,
      'Do not sign this transaction. Refresh and inspect the mandate before retrying.',
      `Invalid ${fieldName} value: ${String(nativeVal)}`,
    );
  }

  if (amount <= 0n) {
    throw authGuardError(
      'Invalid Token Transfer Amount',
      'Simulated token transfer authorization specifies a non-positive amount. Signing blocked.',
      'Do not sign this transaction. Refresh and inspect the mandate before retrying.',
      `Non-positive transfer amount=${amount.toString(10)}`,
    );
  }

  return amount;
}

function tryDecodeSimulatedReceipt(retval: xdr.ScVal | undefined): SettlementReceipt | null {
  if (!retval || retval.type === 'scvVoid') {
    return null;
  }
  try {
    return decodeSettlementReceipt(retval);
  } catch {
    return null;
  }
}

/**
 * Pure client-side pre-sign Soroban authorization-tree inspector (`PROD-07` Phase 1).
 *
 * Inspects EVERY `SorobanAuthorizationEntry` in `sim.result.auth` — including
 * credentials, `rootInvocation`, and nested `rootInvocation.subInvocations` — BEFORE
 * `wallet.signTransaction` is ever called:
 * - Rejects any non-source-account credential (wrong-role signer mismatch).
 * - Rejects any root invocation targeting an unexpected contract or function.
 * - For non-settlement writes (`create_mandate`, `cancel_mandate`, merchant/route ops),
 *   rejects ANY nested `subInvocations` and returns `movesFunds: false` + `'No funds reserved'`.
 * - For `settle_mandate`, verifies that if any `subInvocations` exist, ONLY a single leaf
 *   `allowedAsset.transfer(buyer, mandate.recipient, mandate.amountAtomic)` is authorized —
 *   rejecting any unexpected contract, unexpected function, nested call, wrong buyer/recipient,
 *   or higher/mismatched amount with `RouteSealMappedError` (`prdCode: 'ERR_NOT_AUTHORIZED'`).
 */
export function inspectSimulatedAuthTree(
  sim: rpc.Api.SimulateTransactionSuccessResponse,
  expected: ExpectedAuthInspection,
): PreSignAuthSummary {
  const isSettle = expected.method === 'settle_mandate';
  const expectedAsset = expected.expectedSettlement?.assetContractId ?? expected.allowedAssetContractId;
  const simReceipt = isSettle ? tryDecodeSimulatedReceipt(sim.result?.retval) : null;

  const expectedBuyer =
    expected.expectedSettlement?.buyer ?? simReceipt?.buyer ?? expected.signerAddress;
  const expectedRecipient = expected.expectedSettlement?.recipient ?? simReceipt?.recipient;
  const expectedAmountAtomic =
    expected.expectedSettlement?.amountAtomic ?? simReceipt?.amountAtomic;

  // Defense-in-depth cross-check if both explicit expectedSettlement and simulated SettlementReceipt exist
  if (isSettle && simReceipt) {
    if (simReceipt.asset !== expectedAsset) {
      throw authGuardError(
        'Unexpected Settlement Asset',
        'Simulated settlement receipt asset does not match the allowlisted Testnet asset. Signing blocked.',
        'Do not sign this transaction. Verify the configured Testnet asset contract.',
        `Simulated receipt asset=${simReceipt.asset}, expected=${expectedAsset}`,
      );
    }
    if (expected.expectedSettlement?.buyer && simReceipt.buyer !== expected.expectedSettlement.buyer) {
      throw authGuardError(
        'Settlement Buyer Mismatch',
        'Simulated settlement buyer does not match the expected buyer account. Signing blocked.',
        `Switch to the expected buyer wallet (${expected.expectedSettlement.buyer}) and retry.`,
        `Simulated receipt buyer=${simReceipt.buyer}, expected=${expected.expectedSettlement.buyer}`,
      );
    }
    if (
      expected.expectedSettlement?.recipient &&
      simReceipt.recipient !== expected.expectedSettlement.recipient
    ) {
      throw authGuardError(
        'Settlement Recipient Mismatch',
        'Simulated settlement recipient does not match the expected supplier payout address. Signing blocked.',
        'Stop and verify the supplier’s active on-chain payout address before signing.',
        `Simulated receipt recipient=${simReceipt.recipient}, expected=${expected.expectedSettlement.recipient}`,
      );
    }
    if (expected.expectedSettlement?.amountAtomic) {
      const receiptAmt = BigInt(simReceipt.amountAtomic);
      const expAmt = BigInt(expected.expectedSettlement.amountAtomic);
      if (receiptAmt !== expAmt) {
        throw authGuardError(
          'Settlement Amount Mismatch',
          receiptAmt > expAmt
            ? 'Simulated settlement amount exceeds the expected mandate amount. Signing blocked.'
            : 'Simulated settlement amount does not match the expected mandate amount. Signing blocked.',
          'Stop and verify the mandate amount on-chain before signing.',
          `Simulated receipt amountAtomic=${simReceipt.amountAtomic}, expected=${expected.expectedSettlement.amountAtomic}`,
        );
      }
    }
  }

  const authEntries = sim.result?.auth ?? [];
  let subInvocationCount = 0;
  let tokenTransfer: PreSignTokenTransferSummary | undefined;

  for (const entry of authEntries) {
    const creds = entry?.credentials as
      | {
          type?: string;
          address?: { address?: xdr.ScAddress };
          addressV2?: { address?: xdr.ScAddress };
        }
      | undefined;

    if (!creds || creds.type !== 'sorobanCredentialsSourceAccount') {
      const requiredScAddr = creds?.addressV2?.address ?? creds?.address?.address;
      let requiredAddress = 'unknown';
      if (requiredScAddr) {
        try {
          requiredAddress = Address.fromScAddress(requiredScAddr).toString();
        } catch {
          requiredAddress = 'unreadable-address';
        }
      }

      throw authGuardError(
        'Role Signer Mismatch',
        'Your wallet is not authorized for this action.',
        requiredAddress !== 'unknown' && requiredAddress !== 'unreadable-address'
          ? `Switch your Freighter / Varial wallet to the required Testnet role account (${requiredAddress}) and retry.`
          : 'Switch to the required Testnet role wallet (issuer, merchant admin, or buyer) and try again.',
        `Simulated ${expected.method} requires authorization from ${requiredAddress} (${creds?.type ?? 'non-source-account'}), but connected signer is ${expected.signerAddress}`,
      );
    }

    const root = decodeAuthorizedContractFn(entry.rootInvocation, 'rootInvocation');
    if (root.contractId !== expected.contractId || root.functionName !== expected.method) {
      throw authGuardError(
        'Unexpected Root Contract Authorization',
        `Simulated transaction requests authorization for ${root.contractId}.${root.functionName} instead of RouteSeal ${expected.method}. Signing blocked.`,
        'Do not sign this transaction. Refresh the page and verify the contract address.',
        `Expected ${expected.contractId}.${expected.method}, got ${root.contractId}.${root.functionName}`,
      );
    }

    subInvocationCount += root.subInvocations.length;

    if (!isSettle) {
      if (root.subInvocations.length > 0) {
        throw authGuardError(
          'Unexpected Nested Contract Authorization',
          `${expected.method} must not authorize nested contract or token transfers. Signing blocked.`,
          'Do not sign this transaction. Report this anomaly and inspect the Testnet contract.',
          `Non-settlement method ${expected.method} included ${root.subInvocations.length} subInvocation(s)`,
        );
      }
      continue;
    }

    // For settle_mandate: at most ONE leaf sub-invocation (allowedAsset.transfer) across the entire auth tree.
    if (subInvocationCount > 1) {
      throw authGuardError(
        'Unexpected Multiple Sub-Invocations',
        'Settlement may only authorize a single token transfer sub-invocation. Signing blocked.',
        'Do not sign this transaction. Verify the RouteSeal contract ID and retry.',
        `settle_mandate included ${subInvocationCount} total subInvocations`,
      );
    }

    for (const sub of root.subInvocations) {
      const parsedSub = decodeAuthorizedContractFn(sub, 'subInvocation');

      if (parsedSub.subInvocations.length > 0) {
        throw authGuardError(
          'Unexpected Nested Sub-Invocation',
          'Token transfer authorization contains unexpected deeper sub-invocations. Signing blocked.',
          'Do not sign this transaction. Verify the configured Testnet asset contract.',
          `SAC transfer subInvocation contained ${parsedSub.subInvocations.length} nested subInvocation(s)`,
        );
      }

      if (parsedSub.contractId !== expectedAsset) {
        throw authGuardError(
          'Unexpected Token Contract Authorization',
          'Settlement attempted to authorize a transfer on an unexpected contract. Signing blocked.',
          'Do not sign this transaction. Only the allowlisted Testnet RSDEMO asset contract is permitted.',
          `Expected subInvocation contract=${expectedAsset}, got ${parsedSub.contractId}`,
        );
      }

      if (parsedSub.functionName !== 'transfer') {
        throw authGuardError(
          'Unexpected Token Function Authorization',
          `Settlement attempted to authorize "${parsedSub.functionName}" instead of "transfer". Signing blocked.`,
          'Do not sign this transaction. Only direct SAC transfer(from, to, amount) is permitted.',
          `Expected subInvocation function="transfer", got "${parsedSub.functionName}"`,
        );
      }

      if (parsedSub.args.length !== 3) {
        throw authGuardError(
          'Malformed Token Transfer Authorization',
          'Simulated token transfer authorization has an unexpected argument count. Signing blocked.',
          'Do not sign this transaction. Verify the mandate and retry.',
          `Expected 3 arguments for transfer(from, to, amount), got ${parsedSub.args.length}`,
        );
      }

      const from = decodeScValAddressArg(parsedSub.args[0], 'from');
      const to = decodeScValAddressArg(parsedSub.args[1], 'to');
      const amount = decodeScValPositiveBigIntArg(parsedSub.args[2], 'amount');

      if (from !== expectedBuyer || from !== expected.signerAddress) {
        throw authGuardError(
          'Token Transfer Sender Mismatch',
          'Simulated token transfer sender does not match the connected buyer wallet. Signing blocked.',
          `Switch your wallet to the mandate buyer (${expectedBuyer}) and retry.`,
          `transfer.from=${from}, expectedBuyer=${expectedBuyer}, signer=${expected.signerAddress}`,
        );
      }

      if (expectedRecipient !== undefined && to !== expectedRecipient) {
        throw authGuardError(
          'Token Transfer Recipient Mismatch',
          'Simulated token transfer destination does not match the verified mandate recipient. Signing blocked.',
          'Do not sign this transaction. Compare the payout address against the supplier’s on-chain active recipient.',
          `transfer.to=${to}, expectedRecipient=${expectedRecipient}`,
        );
      }

      if (expectedAmountAtomic !== undefined) {
        const expectedAmount = BigInt(expectedAmountAtomic);
        if (amount > expectedAmount) {
          throw authGuardError(
            'Token Transfer Amount Exceeds Mandate',
            'Simulated token transfer authorizes a higher amount than the mandate. Signing blocked.',
            'Do not sign this transaction. Verify the on-chain mandate amount.',
            `transfer.amount=${amount.toString(10)} > expectedAmount=${expectedAmount.toString(10)}`,
          );
        }
        if (amount !== expectedAmount) {
          throw authGuardError(
            'Token Transfer Amount Mismatch',
            'Simulated token transfer amount does not match the mandate amount. Signing blocked.',
            'Do not sign this transaction. Verify the on-chain mandate amount.',
            `transfer.amount=${amount.toString(10)} !== expectedAmount=${expectedAmount.toString(10)}`,
          );
        }
      }

      tokenTransfer = {
        assetContractId: parsedSub.contractId,
        from,
        to,
        amountAtomic: amount.toString(10),
      };
    }
  }

  return {
    method: expected.method,
    contractId: expected.contractId,
    signer: expected.signerAddress,
    movesFunds: isSettle,
    disclosure: isSettle ? 'Transfers tokens now' : 'No funds reserved',
    ...(tokenTransfer ? { tokenTransfer } : {}),
    subInvocationCount,
  };
}

function extractTransactionDataXdr(
  txData: SorobanDataBuilder | xdr.SorobanTransactionData | string | undefined,
): string | undefined {
  if (!txData) return undefined;
  if (typeof txData === 'string') return txData;
  if (typeof (txData as SorobanDataBuilder).build === 'function') {
    try {
      return (txData as SorobanDataBuilder).build().toXDR('base64');
    } catch {
      return undefined;
    }
  }
  if (typeof (txData as xdr.SorobanTransactionData).toXDR === 'function') {
    try {
      return (txData as xdr.SorobanTransactionData).toXDR('base64');
    } catch {
      return undefined;
    }
  }
  return undefined;
}

function createArchivalRestoreError(
  sim: rpc.Api.SimulateTransactionRestoreResponse,
  method: string,
): RouteSealMappedError {
  const minResourceFee = String(sim.restorePreamble?.minResourceFee ?? '0');
  const transactionDataXdr = extractTransactionDataXdr(sim.restorePreamble?.transactionData);
  const message = `Archived Stellar Testnet persistent ledger entries require restoration via RestoreFootprintOp before ${method} can run.`;
  const detail: ArchivalRestoreDetail = {
    method,
    minResourceFee,
    ...(transactionDataXdr ? { transactionDataXdr } : {}),
    simulationRestore: sim,
    message,
  };

  return createRouteSealError({
    layer: 'rpc-storage',
    prdCode: 'ERR_STORAGE_UNAVAILABLE',
    title: 'Archived Ledger Entry Requires Restoration',
    message,
    recommendedAction:
      'Use "Restore Archived Entry" (RestoreFootprintOp) with any Stellar Testnet account, then retry.',
    technicalDetails: `simulateTransaction(${method}) returned restorePreamble (minResourceFee=${minResourceFee})`,
    archivalRestoreRequired: detail,
  });
}

function extractRestorePreamble(simRestore: RestoreFootprintSource): {
  minResourceFee: string;
  transactionData: SorobanDataBuilder | xdr.SorobanTransactionData | string;
} {
  if (
    typeof simRestore === 'object' &&
    simRestore !== null &&
    'restorePreamble' in simRestore &&
    simRestore.restorePreamble
  ) {
    return {
      minResourceFee: simRestore.restorePreamble.minResourceFee,
      transactionData: simRestore.restorePreamble.transactionData,
    };
  }

  if (typeof simRestore === 'object' && simRestore !== null && 'minResourceFee' in simRestore) {
    const detail = simRestore as ArchivalRestoreDetail;
    if (
      detail.simulationRestore &&
      typeof detail.simulationRestore === 'object' &&
      'restorePreamble' in detail.simulationRestore &&
      (detail.simulationRestore as { restorePreamble?: RestoreFootprintPreamble }).restorePreamble
    ) {
      const preamble = (detail.simulationRestore as { restorePreamble: RestoreFootprintPreamble })
        .restorePreamble;
      return {
        minResourceFee: preamble.minResourceFee,
        transactionData: preamble.transactionData,
      };
    }
    if (detail.transactionDataXdr) {
      return {
        minResourceFee: detail.minResourceFee,
        transactionData: detail.transactionDataXdr,
      };
    }
  }

  throw createRouteSealError({
    layer: 'rpc-storage',
    prdCode: 'ERR_STORAGE_UNAVAILABLE',
    title: 'Missing Restoration Preamble',
    message: 'Simulation response does not include a valid restorePreamble footprint.',
    recommendedAction: 'Re-simulate the operation against Stellar Testnet RPC and try again.',
    technicalDetails: 'restorePreamble.transactionData missing in RestoreFootprintSource',
  });
}

/**
 * Pure synchronous builder for a Soroban `RestoreFootprintOp` transaction from a
 * simulation `restorePreamble` (`PROD-05`).
 *
 * Ensures `sorobanData.resourceFee` is at least `restorePreamble.minResourceFee` without
 * double-counting when `TransactionBuilder.build()` adds `sorobanData.resourceFee` to `fee`.
 */
export function assembleRestoreFootprintTx(
  sourceAccount: Account,
  simRestore: RestoreFootprintSource,
  networkPassphrase: string = DEFAULT_TESTNET_CONFIG.networkPassphrase,
  opts?: BuildRestoreFootprintOptions,
): Transaction {
  const { minResourceFee, transactionData } = extractRestorePreamble(simRestore);
  if (typeof minResourceFee !== 'string' || !/^\d+$/.test(minResourceFee.trim())) {
    throw createRouteSealError({
      layer: 'validation',
      prdCode: 'ERR_STORAGE_UNAVAILABLE',
      title: 'Invalid Restoration Resource Fee',
      message: 'Simulation restorePreamble contained an invalid minResourceFee.',
      recommendedAction: 'Re-simulate against Stellar Testnet RPC and try again.',
      technicalDetails: `Invalid restorePreamble.minResourceFee="${String(minResourceFee)}"`,
    });
  }

  let builtData: xdr.SorobanTransactionData;
  try {
    if (typeof transactionData === 'string') {
      builtData = SorobanDataBuilder.fromXdr(transactionData);
    } else if (typeof (transactionData as SorobanDataBuilder).build === 'function') {
      builtData = (transactionData as SorobanDataBuilder).build();
    } else {
      builtData = transactionData as xdr.SorobanTransactionData;
    }
  } catch (err) {
    throw createRouteSealError({
      layer: 'rpc-storage',
      prdCode: 'ERR_STORAGE_UNAVAILABLE',
      title: 'Invalid Restoration Footprint',
      message: 'Could not decode SorobanTransactionData from restorePreamble.',
      recommendedAction: 'Re-simulate against Stellar Testnet RPC and try again.',
      technicalDetails: err instanceof Error ? err.message : String(err),
    });
  }

  const preambleFee = BigInt(minResourceFee.trim());
  const existingFee =
    typeof builtData.resourceFee === 'bigint'
      ? builtData.resourceFee
      : BigInt(builtData.resourceFee ?? 0);
  const effectiveResourceFee = preambleFee > existingFee ? preambleFee : existingFee;

  const sorobanData = new SorobanDataBuilder(builtData)
    .setResourceFee(effectiveResourceFee)
    .build();

  return new TransactionBuilder(sourceAccount, {
    fee: opts?.fee ?? BASE_FEE,
    networkPassphrase,
  })
    .setSorobanData(sorobanData)
    .addOperation(Operation.restoreFootprint({}))
    .setTimeout(opts?.timeoutSeconds ?? DEFAULT_TX_TIMEOUT_SECS)
    .build();
}

/**
 * Typed Stellar/Soroban Testnet client for RouteSeal.
 *
 * - Read-only queries run walletless via Soroban RPC simulation and Horizon.
 * - Mutating operations enforce Testnet passphrase + wallet signer verification,
 *   simulate and inspect the full Soroban auth tree (`PROD-07` Phase 1), assemble
 *   footprints/auth trees, request a single wallet signature, submit ONCE without
 *   auto-retrying financial transactions, and poll to final status.
 */
export class RouteSealClient {
  readonly config: RouteSealAppConfig;
  private readonly rpcServer: RpcClientLike;
  private readonly horizonServer: HorizonClientLike;
  private wallet: WalletAdapter | null;
  private readonly txTimeoutSeconds: number;
  private readonly pollAttempts: number;
  private readonly pollIntervalMs: number;
  private readonly sleepFn: (ms: number) => Promise<void>;
  private readonly onBeforeSign?: (summary: PreSignAuthSummary) => void | Promise<void>;

  constructor(options: RouteSealClientOptions = {}) {
    const config = options.config ?? DEFAULT_TESTNET_CONFIG;
    assertTestnetConfig(config);
    this.config = config;
    this.rpcServer =
      options.rpcServer ?? new rpc.Server(config.rpcUrl, { allowHttp: false });
    this.horizonServer =
      options.horizonServer ?? new Horizon.Server(config.horizonUrl, { allowHttp: false });
    this.wallet = options.wallet ?? null;
    this.txTimeoutSeconds = options.txTimeoutSeconds ?? DEFAULT_TX_TIMEOUT_SECS;
    this.pollAttempts = options.pollAttempts ?? DEFAULT_POLL_ATTEMPTS;
    this.pollIntervalMs = options.pollIntervalMs ?? DEFAULT_POLL_INTERVAL_MS;
    this.sleepFn = options.sleep ?? defaultSleep;
    this.onBeforeSign = options.onBeforeSign;
  }

  setWallet(wallet: WalletAdapter | null): void {
    this.wallet = wallet;
  }

  // --- Read-Only Queries (No Wallet Required) ---

  async getConfig(): Promise<ContractConfig> {
    const retval = await this.simulateReadOnly(this.config.contractId, 'get_config', []);
    return decodeContractConfig(retval);
  }

  async schemaVersion(): Promise<number> {
    const retval = await this.simulateReadOnly(this.config.contractId, 'schema_version', []);
    return decodeU32(retval, 'schema_version');
  }

  async getPendingMerchant(merchantId: string): Promise<PendingMerchantRegistration | null> {
    const retval = await this.simulateReadOnly(this.config.contractId, 'get_pending_merchant', [
      bytes32HexToScVal(merchantId, 'merchantId'),
    ]);
    return decodeOptionalPendingMerchantRegistration(retval);
  }

  async getMerchant(merchantId: string): Promise<Merchant | null> {
    try {
      const retval = await this.simulateReadOnly(this.config.contractId, 'get_merchant', [
        bytes32HexToScVal(merchantId, 'merchantId'),
      ]);
      return decodeMerchant(retval);
    } catch (err) {
      const mapped = mapRouteSealError(err, { method: 'get_merchant' });
      if (mapped.layer === 'contract-error' && mapped.contractErrorCode === 2) {
        return null;
      }
      throw createRouteSealError(mapped);
    }
  }

  async getRouteProposal(merchantId: string): Promise<RouteProposal | null> {
    const retval = await this.simulateReadOnly(this.config.contractId, 'get_route_proposal', [
      bytes32HexToScVal(merchantId, 'merchantId'),
    ]);
    return decodeOptionalRouteProposal(retval);
  }

  async getMandate(mandateId: string): Promise<Mandate | null> {
    try {
      const retval = await this.simulateReadOnly(this.config.contractId, 'get_mandate', [
        bytes32HexToScVal(mandateId, 'mandateId'),
      ]);
      return decodeMandate(retval);
    } catch (err) {
      const mapped = mapRouteSealError(err, { method: 'get_mandate' });
      if (mapped.layer === 'contract-error' && mapped.contractErrorCode === 7) {
        return null;
      }
      throw createRouteSealError(mapped);
    }
  }

  async getInvoiceIndex(
    buyer: string,
    merchantId: string,
    invoiceKey: string,
  ): Promise<InvoiceIndex | null> {
    const retval = await this.simulateReadOnly(this.config.contractId, 'get_invoice_index', [
      addressToScVal(buyer, 'buyer'),
      bytes32HexToScVal(merchantId, 'merchantId'),
      bytes32HexToScVal(invoiceKey, 'invoiceKey'),
    ]);
    return decodeOptionalInvoiceIndex(retval);
  }

  async getReceipt(mandateId: string): Promise<SettlementReceipt | null> {
    try {
      const retval = await this.simulateReadOnly(this.config.contractId, 'get_receipt', [
        bytes32HexToScVal(mandateId, 'mandateId'),
      ]);
      return decodeSettlementReceipt(retval);
    } catch (err) {
      const mapped = mapRouteSealError(err, { method: 'get_receipt' });
      if (mapped.layer === 'contract-error' && mapped.contractErrorCode === 7) {
        return null;
      }
      throw createRouteSealError(mapped);
    }
  }

  /**
   * Queries `decimals()` from the configured Testnet asset contract (SAC).
   * When `verifyAgainstConfig` is true (default), throws a structured blocking error
   * if on-chain decimals differ from `config.allowedAssetDecimals` (T-30).
   */
  async getAssetDecimals(opts?: { verifyAgainstConfig?: boolean }): Promise<number> {
    const retval = await this.simulateReadOnly(
      this.config.allowedAssetContractId,
      'decimals',
      [],
      true,
    );
    const onChainDecimals = decodeU32(retval, 'decimals');
    if (onChainDecimals > 18) {
      throw createRouteSealError({
        layer: 'validation',
        prdCode: 'ERR_ASSET_DECIMALS_MISMATCH',
        title: 'Unsupported Token Precision',
        message: `On-chain asset reported unsupported precision (${onChainDecimals} decimals).`,
        recommendedAction: 'Verify the configured Testnet asset contract before proceeding.',
        technicalDetails: `onChainDecimals=${onChainDecimals}`,
      });
    }

    const shouldVerify = opts?.verifyAgainstConfig ?? true;
    if (shouldVerify && onChainDecimals !== this.config.allowedAssetDecimals) {
      throw createRouteSealError({
        layer: 'validation',
        prdCode: 'ERR_ASSET_DECIMALS_MISMATCH',
        title: 'Asset Precision Mismatch Blocked',
        message: `On-chain asset precision (${onChainDecimals}) does not match configured precision (${this.config.allowedAssetDecimals}). Signing is blocked to prevent amount scaling errors.`,
        recommendedAction:
          'Stop and verify the Testnet asset contract configuration before creating or settling mandates.',
        technicalDetails: `Expected decimals=${this.config.allowedAssetDecimals}, on-chain decimals=${onChainDecimals} for ${this.config.allowedAssetContractId}`,
      });
    }

    return onChainDecimals;
  }

  /**
   * Queries the SEP-41 / Classic SAC `balance(holderAddress)`.
   * Handles Classic SAC `Error(Contract, #13)` (missing trustline) as `{ balanceAtomic: '0', hasTrustline: false }`.
   */
  async getSacBalance(holderAddress: string): Promise<SacBalanceResult> {
    try {
      const retval = await this.simulateReadOnly(
        this.config.allowedAssetContractId,
        'balance',
        [addressToScVal(holderAddress, 'holderAddress')],
        true,
      );
      const balanceAtomic = decodeI128String(retval, 'balance');
      return {
        balanceAtomic,
        hasTrustline: true,
      };
    } catch (err) {
      const mapped = mapRouteSealError(err, {
        method: 'balance',
        isSacCall: true,
        sacContractId: this.config.allowedAssetContractId,
      });
      if (
        mapped.layer === 'sac-transfer' &&
        (mapped.contractErrorCode === 13 ||
          /missing\s+trustline|no\s+trustline|trustline|Error\(\s*Contract\s*,\s*#?13\s*\)/i.test(
            mapped.technicalDetails ?? '',
          ))
      ) {
        return {
          balanceAtomic: '0',
          hasTrustline: false,
        };
      }
      throw createRouteSealError(mapped);
    }
  }

  /**
   * Checks whether a classic Testnet account (`G...`) exists and holds an authorized
   * trustline to the configured `RSDEMO` classic asset via Horizon (DEC-08).
   */
  async checkTrustline(accountId: string): Promise<TrustlineStatus> {
    assertValidSignerAccount(accountId, 'accountId');
    try {
      const account = await this.horizonServer.loadAccount(accountId);
      const entry = account.balances.find(
        (b) =>
          b.asset_type !== 'native' &&
          b.asset_code === this.config.allowedAssetCode &&
          b.asset_issuer === this.config.allowedAssetIssuer,
      );
      if (!entry) {
        return {
          accountExists: true,
          hasTrustline: false,
          isAuthorized: false,
          balance: null,
          limit: null,
        };
      }
      return {
        accountExists: true,
        hasTrustline: true,
        isAuthorized: entry.is_authorized ?? true,
        balance: entry.balance,
        limit: entry.limit ?? null,
      };
    } catch (err) {
      if (isHorizonNotFoundError(err)) {
        return {
          accountExists: false,
          hasTrustline: false,
          isAuthorized: false,
          balance: null,
          limit: null,
        };
      }
      throw createRouteSealError(mapRouteSealError(err));
    }
  }

  async getNetworkHealth(): Promise<NetworkHealthStatus> {
    try {
      const health = await this.rpcServer.getHealth();
      return {
        status: health.status,
        latestLedger: health.latestLedger,
        oldestLedger: health.oldestLedger,
        ledgerRetentionWindow: health.ledgerRetentionWindow,
      };
    } catch (err) {
      throw createRouteSealError(mapRouteSealError(err));
    }
  }

  // --- Wallet-Signed Mutating Contract Methods ---

  async proposeMerchant(params: ProposeMerchantParams): Promise<TxSubmissionResult<void>> {
    return this.invokeAndSubmit(
      params.signerAddress,
      'propose_merchant',
      [
        bytes32HexToScVal(params.merchantId, 'merchantId'),
        addressToScVal(params.admin, 'admin'),
        addressToScVal(params.initialRecipient, 'initialRecipient'),
        bytes32HexToScVal(params.identityDigest, 'identityDigest'),
      ],
      () => undefined,
      { onBeforeSign: params.onBeforeSign },
    );
  }

  async acceptMerchant(params: AcceptMerchantParams): Promise<TxSubmissionResult<Merchant>> {
    return this.invokeAndSubmit(
      params.signerAddress,
      'accept_merchant',
      [bytes32HexToScVal(params.merchantId, 'merchantId')],
      (retval) => decodeMerchant(this.requireReturnVal(retval, 'accept_merchant')),
      { onBeforeSign: params.onBeforeSign },
    );
  }

  async proposeRoute(params: ProposeRouteParams): Promise<TxSubmissionResult<RouteProposal>> {
    return this.invokeAndSubmit(
      params.signerAddress,
      'propose_route',
      [
        bytes32HexToScVal(params.merchantId, 'merchantId'),
        addressToScVal(params.proposedRecipient, 'proposedRecipient'),
        u64ToScVal(params.proposalNonce, 'proposalNonce'),
      ],
      (retval) => decodeRouteProposal(this.requireReturnVal(retval, 'propose_route')),
      { onBeforeSign: params.onBeforeSign },
    );
  }

  async approveRoute(params: ApproveRouteParams): Promise<TxSubmissionResult<Merchant>> {
    return this.invokeAndSubmit(
      params.signerAddress,
      'approve_route',
      [
        bytes32HexToScVal(params.merchantId, 'merchantId'),
        u64ToScVal(params.proposalNonce, 'proposalNonce'),
      ],
      (retval) => decodeMerchant(this.requireReturnVal(retval, 'approve_route')),
      { onBeforeSign: params.onBeforeSign },
    );
  }

  async revokeMerchant(params: RevokeMerchantParams): Promise<TxSubmissionResult<void>> {
    return this.invokeAndSubmit(
      params.signerAddress,
      'revoke_merchant',
      [bytes32HexToScVal(params.merchantId, 'merchantId')],
      () => undefined,
      { onBeforeSign: params.onBeforeSign },
    );
  }

  async createMandate(params: CreateMandateParams): Promise<TxSubmissionResult<string>> {
    const buyer = params.buyer ?? params.signerAddress;
    if (buyer !== params.signerAddress) {
      throw createRouteSealError({
        layer: 'wallet',
        prdCode: 'ERR_NOT_AUTHORIZED',
        title: 'Buyer Signer Mismatch',
        message: 'Connected wallet does not match the required buyer account for this mandate.',
        recommendedAction: `Switch your Freighter / Varial wallet to ${buyer} on Stellar Testnet and retry.`,
        technicalDetails: `create_mandate signerAddress=${params.signerAddress} does not match buyer=${buyer}`,
      });
    }

    // T-30: block mandate creation if on-chain token decimals mismatch configured decimals
    await this.getAssetDecimals({ verifyAgainstConfig: true });

    const asset = params.asset ?? this.config.allowedAssetContractId;

    return this.invokeAndSubmit(
      params.signerAddress,
      'create_mandate',
      [
        addressToScVal(buyer, 'buyer'),
        bytes32HexToScVal(params.merchantId, 'merchantId'),
        bytes32HexToScVal(params.invoiceKey, 'invoiceKey'),
        bytes32HexToScVal(params.invoiceDigest, 'invoiceDigest'),
        addressToScVal(asset, 'asset'),
        i128ToScVal(params.amountAtomic, 'amountAtomic'),
        u64ToScVal(params.expiresAt, 'expiresAt'),
      ],
      (retval) => decodeBytes32Hex(this.requireReturnVal(retval, 'create_mandate'), 'mandateId'),
      { onBeforeSign: params.onBeforeSign },
    );
  }

  async cancelMandate(params: CancelMandateParams): Promise<TxSubmissionResult<Mandate>> {
    return this.invokeAndSubmit(
      params.signerAddress,
      'cancel_mandate',
      [bytes32HexToScVal(params.mandateId, 'mandateId')],
      (retval) => decodeMandate(this.requireReturnVal(retval, 'cancel_mandate')),
      { onBeforeSign: params.onBeforeSign },
    );
  }

  async expireMandate(params: ExpireMandateParams): Promise<TxSubmissionResult<Mandate>> {
    return this.invokeAndSubmit(
      params.signerAddress,
      'expire_mandate',
      [bytes32HexToScVal(params.mandateId, 'mandateId')],
      (retval) => decodeMandate(this.requireReturnVal(retval, 'expire_mandate')),
      { onBeforeSign: params.onBeforeSign },
    );
  }

  /**
   * Simulates `settle_mandate` without requesting a wallet signature and returns
   * the verified `PreSignAuthSummary` (`PROD-07` Phase 1) so UI review cards can
   * display exact `buyer`, `recipient`, `amountAtomic`, and `'Transfers tokens now'`
   * before opening Freighter / Varial.
   */
  async previewSettlementAuth(
    signerAddress: string,
    mandateId: string,
    expectedRecipient: string | null,
    opts?: Omit<SettleMandateOptions, 'onBeforeSign'>,
  ): Promise<PreSignAuthSummary> {
    assertTestnetConfig(this.config);
    assertValidSignerAccount(signerAddress);

    const contract = new Contract(this.config.contractId);
    const dummySource = new Account(signerAddress, '0');
    const rawTx = new TransactionBuilder(dummySource, {
      fee: BASE_FEE,
      networkPassphrase: this.config.networkPassphrase,
    })
      .addOperation(
        contract.call(
          'settle_mandate',
          bytes32HexToScVal(mandateId, 'mandateId'),
          optionAddressToScVal(expectedRecipient, 'expectedRecipient'),
        ),
      )
      .setTimeout(30)
      .build();

    let sim: rpc.Api.SimulateTransactionResponse;
    try {
      sim = await this.rpcServer.simulateTransaction(rawTx);
    } catch (err) {
      throw createRouteSealError(
        mapRouteSealError(err, {
          method: 'settle_mandate',
          sacContractId: this.config.allowedAssetContractId,
        }),
      );
    }

    if (isSimulationErrorResponse(sim)) {
      throw createRouteSealError(
        mapRouteSealError(sim, {
          method: 'settle_mandate',
          sacContractId: this.config.allowedAssetContractId,
        }),
      );
    }

    if (isSimulationRestoreResponse(sim)) {
      throw createArchivalRestoreError(sim, 'settle_mandate');
    }

    return inspectSimulatedAuthTree(sim, {
      contractId: this.config.contractId,
      method: 'settle_mandate',
      signerAddress,
      allowedAssetContractId: this.config.allowedAssetContractId,
      expectedSettlement: {
        buyer: opts?.expectedBuyer ?? signerAddress,
        ...(expectedRecipient !== null ? { recipient: expectedRecipient } : {}),
        ...(opts?.expectedAmountAtomic !== undefined
          ? { amountAtomic: opts.expectedAmountAtomic }
          : {}),
        assetContractId: opts?.expectedAssetContractId ?? this.config.allowedAssetContractId,
      },
    });
  }

  /**
   * Executes atomic buyer-authorized mandate settlement (`settle_mandate`).
   * Passes `expected_recipient: Option<Address>` for defense-in-depth / SG-01 on-chain assertion;
   * actual transfer destination is always immutable on-chain `mandate.recipient` (DEC-02).
   * Inspects the full simulated Soroban auth tree + nested SAC `transfer` BEFORE signing (`PROD-07`).
   * Never auto-retries submission after requesting a signature.
   */
  async settleMandate(
    signerAddress: string,
    mandateId: string,
    expectedRecipient: string | null,
    opts?: SettleMandateOptions,
  ): Promise<TxSubmissionResult<SettlementReceipt>> {
    // T-30: block settlement if on-chain token decimals mismatch configured decimals
    await this.getAssetDecimals({ verifyAgainstConfig: true });

    return this.invokeAndSubmit(
      signerAddress,
      'settle_mandate',
      [
        bytes32HexToScVal(mandateId, 'mandateId'),
        optionAddressToScVal(expectedRecipient, 'expectedRecipient'),
      ],
      (retval) => decodeSettlementReceipt(this.requireReturnVal(retval, 'settle_mandate')),
      {
        onBeforeSign: opts?.onBeforeSign,
        expectedSettlement: {
          buyer: opts?.expectedBuyer ?? signerAddress,
          ...(expectedRecipient !== null ? { recipient: expectedRecipient } : {}),
          ...(opts?.expectedAmountAtomic !== undefined
            ? { amountAtomic: opts.expectedAmountAtomic }
            : {}),
          assetContractId: opts?.expectedAssetContractId ?? this.config.allowedAssetContractId,
        },
      },
    );
  }

  /**
   * Builds an unsigned Soroban `RestoreFootprintOp` transaction from a simulation
   * `restorePreamble` (`PROD-05`), ready for 1-click wallet signing on Stellar Testnet.
   */
  async buildRestoreFootprintTx(
    simRestore: RestoreFootprintSource,
    signerAddress: string,
    opts?: BuildRestoreFootprintOptions,
  ): Promise<Transaction> {
    assertTestnetConfig(this.config);
    assertValidSignerAccount(signerAddress);
    let sourceAccount: Account;
    try {
      sourceAccount = await this.rpcServer.getAccount(signerAddress);
    } catch (err) {
      throw createRouteSealError(
        mapRouteSealError(err, {
          method: 'restore_footprint',
          sacContractId: this.config.allowedAssetContractId,
        }),
      );
    }

    return assembleRestoreFootprintTx(
      sourceAccount,
      simRestore,
      this.config.networkPassphrase,
      {
        timeoutSeconds: this.txTimeoutSeconds,
        ...opts,
      },
    );
  }

  /**
   * Signs and submits a single `RestoreFootprintOp` transaction to restore archived
   * Stellar Testnet persistent ledger entries (`PROD-05`). Moves zero funds.
   */
  async restoreArchivedFootprint(
    simRestore: RestoreFootprintSource,
    signerAddress: string,
    opts?: BuildRestoreFootprintOptions,
  ): Promise<TxSubmissionResult<void>> {
    assertValidSignerAccount(signerAddress);
    const wallet = await this.assertWalletReadyForSigner(signerAddress);
    const tx = await this.buildRestoreFootprintTx(simRestore, signerAddress, opts);
    const beforeSign = opts?.onBeforeSign ?? this.onBeforeSign;
    if (beforeSign) {
      await beforeSign({
        method: 'restore_footprint',
        contractId: this.config.contractId,
        signer: signerAddress,
        movesFunds: false,
        disclosure: 'No funds reserved',
        subInvocationCount: 0,
      });
    }
    return this.signSubmitAndPollOnce(
      wallet,
      signerAddress,
      tx,
      'restore_footprint',
      () => undefined,
    );
  }

  /**
   * Builds an unsigned Stellar Testnet `changeTrust` transaction for 1-click
   * supplier/buyer `RSDEMO` trustline setup (DEC-08).
   */
  async buildChangeTrustTx(
    accountId: string,
    opts?: BuildChangeTrustOptions,
  ): Promise<Transaction> {
    assertTestnetConfig(this.config);
    assertValidSignerAccount(accountId, 'accountId');
    try {
      const sourceAccount = await this.rpcServer.getAccount(accountId);
      const asset = new Asset(this.config.allowedAssetCode, this.config.allowedAssetIssuer);
      return new TransactionBuilder(sourceAccount, {
        fee: opts?.fee ?? BASE_FEE,
        networkPassphrase: this.config.networkPassphrase,
      })
        .addOperation(
          Operation.changeTrust({
            asset,
            ...(opts?.limit !== undefined ? { limit: opts.limit } : {}),
          }),
        )
        .setTimeout(opts?.timeoutSeconds ?? this.txTimeoutSeconds)
        .build();
    } catch (err) {
      throw createRouteSealError(mapRouteSealError(err));
    }
  }

  /**
   * Signs and submits a Testnet `changeTrust` transaction for `RSDEMO` (submitted once).
   */
  async submitChangeTrust(
    signerAddress: string,
    opts?: BuildChangeTrustOptions,
  ): Promise<TxSubmissionResult<void>> {
    assertValidSignerAccount(signerAddress);
    const wallet = await this.assertWalletReadyForSigner(signerAddress);
    const tx = await this.buildChangeTrustTx(signerAddress, opts);
    return this.signSubmitAndPollOnce(wallet, signerAddress, tx, 'change_trust', () => undefined);
  }

  // --- Internal Helpers ---

  private requireReturnVal(retval: xdr.ScVal | undefined, method: string): xdr.ScVal {
    if (!retval) {
      throw createRouteSealError({
        layer: 'rpc-storage',
        prdCode: 'ERR_STORAGE_UNAVAILABLE',
        title: 'Missing Contract Return Value',
        message: `Stellar Testnet RPC did not include a return value for ${method}.`,
        recommendedAction: 'Inspect the transaction on Stellar Expert and refresh state.',
        technicalDetails: `Missing ScVal returnValue for ${method}`,
      });
    }
    return retval;
  }

  private async simulateReadOnly(
    contractId: string,
    method: string,
    args: xdr.ScVal[],
    isSacCall = false,
  ): Promise<xdr.ScVal> {
    assertTestnetConfig(this.config);
    const contract = new Contract(contractId);
    const dummyAccount = new Account(SIMULATION_SOURCE_ACCOUNT, '0');
    const tx = new TransactionBuilder(dummyAccount, {
      fee: BASE_FEE,
      networkPassphrase: this.config.networkPassphrase,
    })
      .addOperation(contract.call(method, ...args))
      .setTimeout(30)
      .build();

    let sim: rpc.Api.SimulateTransactionResponse;
    try {
      sim = await this.rpcServer.simulateTransaction(tx);
    } catch (err) {
      throw createRouteSealError(
        mapRouteSealError(err, {
          method,
          isSacCall,
          sacContractId: this.config.allowedAssetContractId,
        }),
      );
    }

    if (isSimulationErrorResponse(sim)) {
      throw createRouteSealError(
        mapRouteSealError(sim, {
          method,
          isSacCall,
          sacContractId: this.config.allowedAssetContractId,
        }),
      );
    }

    if (isSimulationRestoreResponse(sim)) {
      throw createArchivalRestoreError(sim, method);
    }

    if (!sim.result?.retval) {
      throw createRouteSealError({
        layer: 'rpc-storage',
        prdCode: 'ERR_STORAGE_UNAVAILABLE',
        title: 'Empty Simulation Response',
        message: `Testnet RPC returned no data for read-only call ${method}.`,
        recommendedAction: 'Retry against Stellar Testnet RPC.',
        technicalDetails: `simulateTransaction(${method}) returned empty result.retval`,
      });
    }

    return sim.result.retval;
  }

  private async assertWalletReadyForSigner(signerAddress: string): Promise<WalletAdapter> {
    assertTestnetConfig(this.config);

    if (!this.wallet) {
      throw createRouteSealError({
        layer: 'wallet',
        prdCode: 'ERR_WALLET_UNAVAILABLE',
        title: 'Wallet Not Connected',
        message: 'Connect a Stellar Testnet wallet before signing transactions.',
        recommendedAction:
          'Connect Freighter / Varial on Stellar Testnet and retry this action.',
        technicalDetails: 'RouteSealClient has no WalletAdapter configured',
      });
    }

    // T-30: Enforce Testnet network passphrase on wallet adapter
    assertWalletNetworkMatches(this.wallet.networkPassphrase, this.config.networkPassphrase);
    if (this.wallet.checkNetwork) {
      await this.wallet.checkNetwork();
    } else if (this.wallet.getNetworkPassphrase) {
      const reported = await this.wallet.getNetworkPassphrase();
      if (reported !== null) {
        assertWalletNetworkMatches(reported, this.config.networkPassphrase);
      }
    }

    const activeAddress = await this.wallet.getAddress();
    if (activeAddress !== null && activeAddress !== signerAddress) {
      throw createRouteSealError({
        layer: 'wallet',
        prdCode: 'ERR_NOT_AUTHORIZED',
        title: 'Wallet Account Mismatch',
        message: 'Connected wallet address does not match the required signer account.',
        recommendedAction: `Switch your wallet to ${signerAddress} on Stellar Testnet and try again.`,
        technicalDetails: `activeWallet=${activeAddress}, requiredSigner=${signerAddress}`,
      });
    }

    return this.wallet;
  }

  private async invokeAndSubmit<T>(
    signerAddress: string,
    method: string,
    args: xdr.ScVal[],
    decodeReturn: (retval: xdr.ScVal | undefined) => T,
    opts?: {
      onBeforeSign?: (summary: PreSignAuthSummary) => void | Promise<void>;
      expectedSettlement?: ExpectedAuthInspection['expectedSettlement'];
    },
  ): Promise<TxSubmissionResult<T>> {
    assertValidSignerAccount(signerAddress);
    const wallet = await this.assertWalletReadyForSigner(signerAddress);

    let sourceAccount: Account;
    try {
      sourceAccount = await this.rpcServer.getAccount(signerAddress);
    } catch (err) {
      throw createRouteSealError(
        mapRouteSealError(err, {
          method,
          sacContractId: this.config.allowedAssetContractId,
        }),
      );
    }

    const contract = new Contract(this.config.contractId);
    const rawTx = new TransactionBuilder(sourceAccount, {
      fee: BASE_FEE,
      networkPassphrase: this.config.networkPassphrase,
    })
      .addOperation(contract.call(method, ...args))
      .setTimeout(this.txTimeoutSeconds)
      .build();

    let sim: rpc.Api.SimulateTransactionResponse;
    try {
      sim = await this.rpcServer.simulateTransaction(rawTx);
    } catch (err) {
      throw createRouteSealError(
        mapRouteSealError(err, {
          method,
          sacContractId: this.config.allowedAssetContractId,
        }),
      );
    }

    if (isSimulationErrorResponse(sim)) {
      throw createRouteSealError(
        mapRouteSealError(sim, {
          method,
          sacContractId: this.config.allowedAssetContractId,
        }),
      );
    }

    if (isSimulationRestoreResponse(sim)) {
      throw createArchivalRestoreError(sim, method);
    }

    const authSummary = inspectSimulatedAuthTree(sim, {
      contractId: this.config.contractId,
      method,
      signerAddress,
      allowedAssetContractId: this.config.allowedAssetContractId,
      ...(opts?.expectedSettlement ? { expectedSettlement: opts.expectedSettlement } : {}),
    });

    const beforeSign = opts?.onBeforeSign ?? this.onBeforeSign;
    if (beforeSign) {
      await beforeSign(authSummary);
    }

    const assembledTx = rpc.assembleTransaction(rawTx, sim).build();
    return this.signSubmitAndPollOnce(
      wallet,
      signerAddress,
      assembledTx,
      method,
      (finalRetval) => decodeReturn(finalRetval ?? sim.result?.retval),
    );
  }

  private async signSubmitAndPollOnce<T>(
    wallet: WalletAdapter,
    signerAddress: string,
    preparedTx: Transaction,
    method: string,
    decodeReturn: (retval: xdr.ScVal | undefined) => T,
  ): Promise<TxSubmissionResult<T>> {
    assertWalletNetworkMatches(preparedTx.networkPassphrase, this.config.networkPassphrase);
    if (preparedTx.source !== signerAddress) {
      throw createRouteSealError({
        layer: 'wallet',
        prdCode: 'ERR_NOT_AUTHORIZED',
        title: 'Transaction Source Mismatch',
        message: 'Prepared transaction source account does not match the connected signer.',
        recommendedAction: 'Reload the page and retry with the required Testnet wallet.',
        technicalDetails: `tx.source=${preparedTx.source}, signerAddress=${signerAddress}`,
      });
    }

    let signedTxXdr: string;
    try {
      const signed = await wallet.signTransaction(preparedTx.toXDR(), {
        address: signerAddress,
      });
      signedTxXdr = signed.signedTxXdr;
    } catch (err) {
      throw createRouteSealError(mapRouteSealError(err, { method }));
    }

    let signedTx: Transaction;
    try {
      const parsed = TransactionBuilder.fromXDR(signedTxXdr, this.config.networkPassphrase);
      if (!(parsed instanceof Transaction)) {
        throw new Error('Expected signed Transaction envelope, received FeeBumpTransaction');
      }
      signedTx = parsed;
    } catch (err) {
      throw createRouteSealError({
        layer: 'wallet',
        prdCode: 'ERR_WALLET_UNAVAILABLE',
        title: 'Invalid Signed Transaction',
        message: 'Wallet returned a malformed or wrong-network signed transaction.',
        recommendedAction: 'Verify your wallet is on Stellar Testnet and retry.',
        technicalDetails: err instanceof Error ? err.message : String(err),
      });
    }

    // Submit ONCE — NEVER auto-retry financial transactions on error or ambiguity.
    let sendRes: rpc.Api.SendTransactionResponse;
    try {
      sendRes = await this.rpcServer.sendTransaction(signedTx);
    } catch (err) {
      throw createRouteSealError(
        mapRouteSealError(err, {
          method,
          sacContractId: this.config.allowedAssetContractId,
        }),
      );
    }

    if (sendRes.status === 'ERROR') {
      const resultCode = sendRes.errorResult?.result?.type;
      const errorDetail = resultCode
        ? `Transaction rejected by RPC (${resultCode})`
        : `Transaction rejected by RPC (hash=${sendRes.hash})`;
      throw createRouteSealError(
        mapRouteSealError(
          {
            error: errorDetail,
            events: sendRes.diagnosticEvents,
          },
          {
            method,
            sacContractId: this.config.allowedAssetContractId,
          },
        ),
      );
    }

    if (sendRes.status === 'TRY_AGAIN_LATER') {
      throw createRouteSealError({
        layer: 'rpc-storage',
        prdCode: 'ERR_STORAGE_UNAVAILABLE',
        title: 'Testnet RPC Busy',
        message:
          'Stellar Testnet RPC temporarily deferred submission. RouteSeal did not auto-retry to prevent duplicate submissions.',
        recommendedAction:
          'Refresh on-chain status first to confirm whether the transaction landed before retrying manually.',
        technicalDetails: `sendTransaction returned TRY_AGAIN_LATER (hash=${sendRes.hash})`,
      });
    }

    // PENDING or DUPLICATE -> poll getTransaction until terminal SUCCESS or FAILED
    const finalTx = await this.pollToFinalStatus(sendRes.hash, method);
    return {
      txHash: sendRes.hash,
      ledger: finalTx.ledger,
      status: 'SUCCESS',
      returnValue: decodeReturn(finalTx.returnValue),
    };
  }

  private async pollToFinalStatus(
    txHash: string,
    method: string,
  ): Promise<rpc.Api.GetSuccessfulTransactionResponse> {
    for (let attempt = 0; attempt < this.pollAttempts; attempt++) {
      let txResp: rpc.Api.GetTransactionResponse;
      try {
        txResp = await this.rpcServer.getTransaction(txHash);
      } catch (err) {
        throw createRouteSealError(
          mapRouteSealError(err, {
            method,
            sacContractId: this.config.allowedAssetContractId,
          }),
        );
      }

      if (txResp.status === rpc.Api.GetTransactionStatus.SUCCESS) {
        return txResp;
      }

      if (txResp.status === rpc.Api.GetTransactionStatus.FAILED) {
        const resultSwitch = txResp.resultXdr?.result?.type ?? 'FAILED';
        throw createRouteSealError(
          mapRouteSealError(
            {
              error: `Transaction failed on-chain (${resultSwitch}, hash=${txHash})`,
              events: txResp.diagnosticEventsXdr,
            },
            {
              method,
              sacContractId: this.config.allowedAssetContractId,
            },
          ),
        );
      }

      if (attempt + 1 < this.pollAttempts && this.pollIntervalMs > 0) {
        await this.sleepFn(this.pollIntervalMs);
      }
    }

    throw createRouteSealError({
      layer: 'rpc-storage',
      prdCode: 'ERR_STORAGE_UNAVAILABLE',
      title: 'Transaction Confirmation Timeout',
      message:
        'Timed out waiting for Stellar Testnet confirmation. Do not blindly resubmit before checking on-chain status.',
      recommendedAction: `Inspect transaction ${txHash} on Stellar Expert Testnet and refresh mandate status.`,
      technicalDetails: `pollToFinalStatus timed out after ${this.pollAttempts} attempts for hash=${txHash}`,
    });
  }
}

export function createRouteSealClient(options?: RouteSealClientOptions): RouteSealClient {
  return new RouteSealClient(options);
}

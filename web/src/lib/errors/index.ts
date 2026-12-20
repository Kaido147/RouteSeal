import { ApiClientError } from '../api/client.ts';
import { InvoiceValidationError } from '../invoice/index.ts';
import type { ErrorLayer, RouteSealUiError } from '../types.ts';

export interface MapRouteSealErrorContext {
  /** Contract method being simulated or invoked (e.g. 'settle_mandate', 'create_mandate'). */
  method?: string;
  /** True when the failing call targeted the Stellar Asset Contract (SAC) directly. */
  isSacCall?: boolean;
  /** Optional SAC contract ID to recognize SAC frames in Soroban diagnostic logs. */
  sacContractId?: string;
}

export interface ContractErrorMetadata {
  readonly contractErrorCode: number;
  readonly prdCode: string;
  readonly title: string;
  readonly message: string;
  readonly recommendedAction: string;
}

/**
 * Complete mapping of RouteSeal contract `#[contracterror]` codes (1..=16)
 * to PRD §10.2 product codes and buyer-facing messaging (DEC-14).
 */
export const CONTRACT_ERROR_CATALOG: Readonly<Record<number, ContractErrorMetadata>> = {
  1: {
    contractErrorCode: 1,
    prdCode: 'ERR_NOT_AUTHORIZED',
    title: 'Authorization Required',
    message: 'Your wallet is not authorized for this action.',
    recommendedAction:
      'Switch to the required Testnet role wallet (issuer, merchant admin, or buyer) and try again.',
  },
  2: {
    contractErrorCode: 2,
    prdCode: 'ERR_MERCHANT_UNKNOWN',
    title: 'Unknown Supplier',
    message: 'Supplier not registered with this demo issuer.',
    recommendedAction:
      'Verify the merchant ID or complete demo issuer onboarding and admin acceptance first.',
  },
  3: {
    contractErrorCode: 3,
    prdCode: 'ERR_MERCHANT_EXISTS',
    title: 'Supplier Already Exists',
    message: 'A supplier registration with this merchant ID already exists.',
    recommendedAction:
      'Use a new unique merchant ID or inspect the existing supplier record on Testnet.',
  },
  4: {
    contractErrorCode: 4,
    prdCode: 'ERR_MERCHANT_REVOKED',
    title: 'Supplier Revoked',
    message: 'Supplier receiving authority has been revoked. No funds moved.',
    recommendedAction:
      'Do not settle this payment. Cancel any open mandate and verify the supplier out of band.',
  },
  5: {
    contractErrorCode: 5,
    prdCode: 'ERR_ROUTE_STALE',
    title: 'Payment Route Changed',
    message: 'Supplier receiving instructions changed. Reapprove this payment.',
    recommendedAction:
      'Cancel the stale mandate, verify the supplier’s updated route version, and create a fresh mandate.',
  },
  6: {
    contractErrorCode: 6,
    prdCode: 'ERR_ROUTE_UNAUTHORIZED',
    title: 'Unauthorized Receiving Route',
    message: 'Receiving address is not authorized for this supplier.',
    recommendedAction:
      'Stop and compare the requested destination against the supplier’s on-chain active recipient.',
  },
  7: {
    contractErrorCode: 7,
    prdCode: 'ERR_MANDATE_UNKNOWN',
    title: 'Approval Not Found',
    message: 'Payment approval or settlement receipt was not found on Testnet.',
    recommendedAction:
      'Check the mandate ID and confirm you are inspecting the active Stellar Testnet contract.',
  },
  8: {
    contractErrorCode: 8,
    prdCode: 'ERR_MANDATE_EXISTS',
    title: 'Duplicate Active Approval',
    message: 'There is already an active approval for this invoice.',
    recommendedAction:
      'Settle the existing mandate, or explicitly cancel/expire it before creating a replacement.',
  },
  9: {
    contractErrorCode: 9,
    prdCode: 'ERR_INVOICE_SETTLED',
    title: 'Invoice Already Paid',
    message: 'This invoice has already been settled in RouteSeal.',
    recommendedAction:
      'Open the settlement receipt in the verifier instead of creating another payment.',
  },
  10: {
    contractErrorCode: 10,
    prdCode: 'ERR_MANDATE_TERMINAL',
    title: 'Approval Already Closed',
    message: 'This approval cannot be used again.',
    recommendedAction:
      'Inspect the mandate status (Settled, Cancelled, or Expired) before taking further action.',
  },
  11: {
    contractErrorCode: 11,
    prdCode: 'ERR_MANDATE_EXPIRED',
    title: 'Approval Expired',
    message: 'Payment approval expired. No funds moved.',
    recommendedAction:
      'Expire or cancel the expired mandate and create a new payment approval with a future deadline.',
  },
  12: {
    contractErrorCode: 12,
    prdCode: 'ERR_ASSET_NOT_ALLOWED',
    title: 'Unsupported Asset',
    message: 'Only the configured demo asset is supported.',
    recommendedAction:
      'Ensure the payment request uses the contract’s allowlisted Testnet RSDEMO asset contract.',
  },
  13: {
    contractErrorCode: 13,
    prdCode: 'ERR_INVALID_AMOUNT',
    title: 'Invalid Payment Amount',
    message: 'Enter a valid positive amount.',
    recommendedAction:
      'Specify a positive amount within the asset precision and 64-bit trustline ceiling.',
  },
  14: {
    contractErrorCode: 14,
    prdCode: 'ERR_INVALID_EXPIRY',
    title: 'Invalid Expiration Time',
    message: 'Choose a supported future expiration.',
    recommendedAction:
      'Pick an expiration timestamp strictly in the future and within the 90-day maximum window.',
  },
  15: {
    contractErrorCode: 15,
    prdCode: 'ERR_ROUTE_PROPOSAL',
    title: 'Invalid Route Proposal',
    message: 'Route update requires a current approved proposal.',
    recommendedAction:
      'Refresh the supplier’s pending route proposal and confirm the proposal nonce matches.',
  },
  16: {
    contractErrorCode: 16,
    prdCode: 'ERR_TOKEN_TRANSFER',
    title: 'Token Transfer Failed',
    message: 'Transfer did not complete; check token balance/trustline and retry safely.',
    recommendedAction:
      'Verify buyer RSDEMO balance and confirm both buyer and recipient have authorized RSDEMO trustlines. No state was settled.',
  },
};

const VALID_ERROR_LAYERS: ReadonlySet<ErrorLayer> = new Set([
  'api',
  'contract-error',
  'host-auth',
  'sac-transfer',
  'rpc-storage',
  'wallet',
  'validation',
  'unknown',
]);

export function isRouteSealUiError(value: unknown): value is RouteSealUiError {
  if (typeof value !== 'object' || value === null) {
    return false;
  }
  const candidate = value as Record<string, unknown>;
  return (
    typeof candidate.layer === 'string' &&
    VALID_ERROR_LAYERS.has(candidate.layer as ErrorLayer) &&
    typeof candidate.prdCode === 'string' &&
    typeof candidate.title === 'string' &&
    typeof candidate.message === 'string' &&
    typeof candidate.recommendedAction === 'string'
  );
}

/**
 * Structured Error subclass carrying a `RouteSealUiError` payload so client,
 * codec, amount, and wallet utilities can throw typed UI-ready errors.
 */
export class RouteSealMappedError extends Error {
  readonly uiError: RouteSealUiError;
  readonly layer: ErrorLayer;
  readonly prdCode: string;
  readonly contractErrorCode?: number;
  readonly title: string;
  readonly recommendedAction: string;
  readonly technicalDetails?: string;

  constructor(uiError: RouteSealUiError) {
    super(uiError.message);
    this.name = 'RouteSealMappedError';
    this.uiError = { ...uiError };
    this.layer = uiError.layer;
    this.prdCode = uiError.prdCode;
    this.contractErrorCode = uiError.contractErrorCode;
    this.title = uiError.title;
    this.recommendedAction = uiError.recommendedAction;
    this.technicalDetails = uiError.technicalDetails;
  }
}

export function createRouteSealError(uiError: RouteSealUiError): RouteSealMappedError {
  return new RouteSealMappedError(uiError);
}

function extractTechnicalDetails(err: unknown): string {
  if (typeof err === 'string') {
    return err;
  }
  if (err instanceof Error) {
    const extras: string[] = [];
    const rec = err as unknown as Record<string, unknown>;
    if (typeof rec.code === 'string' || typeof rec.code === 'number') {
      extras.push(`code=${String(rec.code)}`);
    }
    if (typeof rec.error === 'string' && rec.error !== err.message) {
      extras.push(rec.error);
    }
    if (Array.isArray(rec.events) && rec.events.length > 0) {
      extras.push(`events=${safeStringify(rec.events)}`);
    }
    if (rec.cause !== undefined) {
      extras.push(`cause=${extractTechnicalDetails(rec.cause)}`);
    }
    return extras.length > 0 ? `${err.message} | ${extras.join(' | ')}` : err.message;
  }
  if (typeof err === 'object' && err !== null) {
    const rec = err as Record<string, unknown>;
    const parts: string[] = [];
    if (typeof rec.error === 'string') parts.push(rec.error);
    if (typeof rec.message === 'string' && rec.message !== rec.error) parts.push(rec.message);
    if (typeof rec.detail === 'string') parts.push(rec.detail);
    if (typeof rec.status === 'string' || typeof rec.status === 'number') {
      parts.push(`status=${String(rec.status)}`);
    }
    if (typeof rec.code === 'string' || typeof rec.code === 'number') {
      parts.push(`code=${String(rec.code)}`);
    }
    if (Array.isArray(rec.events) && rec.events.length > 0) {
      parts.push(`events=${safeStringify(rec.events)}`);
    }
    if (parts.length > 0) {
      return parts.join(' | ');
    }
    return safeStringify(err);
  }
  return String(err);
}

function safeStringify(value: unknown): string {
  try {
    return JSON.stringify(value, (_key, val: unknown) =>
      typeof val === 'bigint' ? val.toString() : val,
    );
  } catch {
    return String(value);
  }
}

function extractContractErrorCode(err: unknown, rawText: string): number | undefined {
  if (typeof err === 'object' && err !== null) {
    const rec = err as Record<string, unknown>;
    if (typeof rec.contractErrorCode === 'number' && Number.isInteger(rec.contractErrorCode)) {
      return rec.contractErrorCode;
    }
  }
  const match = rawText.match(/Error\(\s*Contract\s*,\s*#?(\d+)\s*\)/i);
  if (match) {
    const parsed = Number.parseInt(match[1], 10);
    if (Number.isInteger(parsed)) {
      return parsed;
    }
  }
  return undefined;
}

function isSacFailureSignal(
  rawText: string,
  contractCode: number | undefined,
  context?: MapRouteSealErrorContext,
): boolean {
  const sacKeywordMatch =
    /missing\s+trustline|no\s+trustline|trustline|op_no_trust|insufficient\s+balance|resulting\s+balance\s+is\s+not\s+within|balance\s+is\s+not\s+sufficient|stellar\s+asset\s+contract|sac\s+(?:transfer|error|balance)|clawback|deauthorized|token\s+transfer\s+failed|BalanceError|TrustlineMissing/i.test(
      rawText,
    );

  if (sacKeywordMatch) {
    return true;
  }

  if (context?.isSacCall && contractCode !== undefined) {
    return true;
  }

  if (contractCode === 13) {
    // Classic SAC Error(Contract, #13) = missing trustline.
    // Disambiguate from RouteSealError::InvalidAmount (#13):
    // - In `settle_mandate`, valid stored mandates always have amount > 0, so #13 from host is SAC trustline missing.
    // - Diagnostic event traces referencing `transfer`, `balance`, or the configured SAC contract ID also indicate SAC.
    if (context?.method === 'settle_mandate') {
      return true;
    }
    if (context?.sacContractId && rawText.includes(context.sacContractId)) {
      return true;
    }
    if (/\b(?:transfer|balance|sac|token)\b/i.test(rawText)) {
      return true;
    }
  }

  return false;
}

interface ApiErrorLike {
  readonly status: number;
  readonly code: string;
  readonly message: string;
  readonly requestId?: string;
}

function extractApiErrorLike(err: unknown): ApiErrorLike | null {
  if (err instanceof ApiClientError) {
    return {
      status: err.status,
      code: err.code,
      message: err.message,
      requestId: err.requestId,
    };
  }
  if (typeof err === 'object' && err !== null) {
    const rec = err as Record<string, unknown>;
    if (
      typeof rec.status === 'number' &&
      Number.isInteger(rec.status) &&
      rec.status >= 400 &&
      rec.status < 600 &&
      typeof rec.code === 'string' &&
      rec.code.length > 0 &&
      typeof rec.message === 'string' &&
      rec.message.length > 0
    ) {
      return {
        status: rec.status,
        code: rec.code,
        message: rec.message,
        requestId: typeof rec.requestId === 'string' ? rec.requestId : undefined,
      };
    }
  }
  return null;
}

/**
 * Maps any Soroban contract error, host Auth trap, Classic SAC transfer error,
 * RPC/storage archival error, workspace API error, wallet error, or client validation
 * error into a structured `RouteSealUiError` implementing DEC-14 and PRD §10.2.
 */
export function mapRouteSealError(
  err: unknown,
  context?: MapRouteSealErrorContext,
): RouteSealUiError {
  if (err instanceof RouteSealMappedError) {
    return { ...err.uiError };
  }
  if (isRouteSealUiError(err)) {
    return { ...err };
  }

  const apiErr = extractApiErrorLike(err);
  if (apiErr) {
    const detailParts = [`HTTP ${apiErr.status}`, `code=${apiErr.code}`];
    if (apiErr.requestId) {
      detailParts.push(`requestId=${apiErr.requestId}`);
    }
    detailParts.push(apiErr.message);
    const apiDetails = detailParts.join(' | ');

    if (apiErr.status === 401 || apiErr.code === 'UNAUTHORIZED') {
      return {
        layer: 'api',
        prdCode: 'ERR_API_UNAUTHORIZED',
        title: 'Workspace Session Expired',
        message: apiErr.message || 'Your website session has expired. Please sign in again.',
        recommendedAction:
          'Sign in again to continue managing off-chain workspace records. Public /verify/:id proofs remain accessible without login.',
        technicalDetails: apiDetails,
      };
    }

    if (apiErr.status >= 500) {
      return {
        layer: 'api',
        prdCode: 'ERR_API_UNAVAILABLE',
        title: 'Workspace API Error',
        message: apiErr.message || `The workspace API returned an unexpected server error (HTTP ${apiErr.status}).`,
        recommendedAction:
          'Retry in a moment or inspect the Worker logs using the request ID in Technical details. On-chain proof verification at /verify/:id is unaffected.',
        technicalDetails: apiDetails,
      };
    }

    return {
      layer: 'api',
      prdCode: 'ERR_API_REQUEST',
      title: 'Workspace API Error',
      message: apiErr.message || `The workspace API rejected the request (HTTP ${apiErr.status}).`,
      recommendedAction:
        'Check your input fields or refresh the page and try again.',
      technicalDetails: apiDetails,
    };
  }

  if (err instanceof InvoiceValidationError) {
    let prdCode = 'ERR_VALIDATION';
    let title = 'Invalid Invoice Input';
    if (err.code === 'INVALID_AMOUNT_ATOMIC') {
      prdCode = 'ERR_INVALID_AMOUNT';
      title = 'Invalid Payment Amount';
    } else if (err.code === 'INVALID_EXPIRES_AT') {
      prdCode = 'ERR_INVALID_EXPIRY';
      title = 'Invalid Expiration Time';
    } else if (err.code === 'INVALID_ASSET_CONTRACT_ID') {
      prdCode = 'ERR_ASSET_NOT_ALLOWED';
      title = 'Unsupported Asset';
    }
    return {
      layer: 'validation',
      prdCode,
      title,
      message: err.message,
      recommendedAction: 'Correct the highlighted payment request fields and try again.',
      technicalDetails: `InvoiceValidationError(${err.code}${err.field ? `:${err.field}` : ''}): ${err.message}`,
    };
  }

  const technicalDetails = extractTechnicalDetails(err);

  // 1. Wallet errors (wrong network, user rejection, unavailable/unsupported wallet)
  if (
    /ERR_WALLET_NETWORK|wrong\s+network|network\s+passphrase|mainnet|pubnet|public\s+global\s+stellar\s+network|not\s+on\s+testnet|testnet\s+only|switch.*testnet/i.test(
      technicalDetails,
    )
  ) {
    return {
      layer: 'wallet',
      prdCode: 'ERR_WALLET_NETWORK',
      title: 'Wrong Stellar Network',
      message: 'Your wallet is not connected to Stellar Testnet. Signing is blocked.',
      recommendedAction:
        'Switch your Freighter / Varial wallet to Stellar Testnet ("Test SDF Network ; September 2015") and retry.',
      technicalDetails,
    };
  }

  if (
    /ERR_WALLET_REJECTED|user\s+declined|user\s+rejected|rejected\s+by\s+user|user\s+cancel|cancelled\s+by\s+user|canceled\s+by\s+user|declined\s+access|signing\s+rejected|action_rejected|user\s+closed\s+the\s+modal|modal\s+closed|request\s+access\s+first|not\s+allowed.*request\s+access/i.test(
      technicalDetails,
    )
  ) {
    return {
      layer: 'wallet',
      prdCode: 'ERR_WALLET_REJECTED',
      title: 'Signature Cancelled',
      message: 'The wallet signature request was rejected or cancelled. No transaction was sent.',
      recommendedAction:
        'Review the transaction terms in your wallet and approve the signature if you wish to proceed.',
      technicalDetails,
    };
  }

  if (
    /ERR_WALLET_UNAVAILABLE|wallet\s+not\s+installed|wallet\s+unavailable|wallet\s+not\s+connected|no\s+wallet|unsupported\s+wallet|extension\s+not\s+found|wallet\s+extension.*not\s+detected|varial\s+is\s+not\s+connected|freighter\s+is\s+not\s+connected|please\s+set\s+the\s+wallet\s+first|does\s+not\s+support\s+the\s+"?sign|wallet\s+id.*is\s+not.*existing\s+module/i.test(
      technicalDetails,
    )
  ) {
    return {
      layer: 'wallet',
      prdCode: 'ERR_WALLET_UNAVAILABLE',
      title: 'Wallet Unavailable',
      message: 'No compatible Stellar Testnet wallet is connected or available in this browser.',
      recommendedAction:
        'Install or unlock Freighter / Varial, connect your Testnet wallet, and retry.',
      technicalDetails,
    };
  }

  // 2. Soroban Host Auth traps (DEC-14 -> ERR_NOT_AUTHORIZED)
  if (
    /Error\(\s*Auth\s*,[^)]*\)|HostError:\s*Error\(\s*Auth|missing\s+authoriz|invalid\s+authoriz|tx_bad_auth|bad_auth/i.test(
      technicalDetails,
    )
  ) {
    return {
      layer: 'host-auth',
      prdCode: 'ERR_NOT_AUTHORIZED',
      title: 'Authorization Rejected by Soroban Host',
      message: 'Your wallet is not authorized for this action.',
      recommendedAction:
        'Connect the exact required signer account (issuer, merchant admin, or buyer) on Testnet and re-sign.',
      technicalDetails,
    };
  }

  // 3. Classic SAC transfer/trustline failures (DEC-14 -> ERR_TOKEN_TRANSFER)
  const contractCode = extractContractErrorCode(err, technicalDetails);
  if (isSacFailureSignal(technicalDetails, contractCode, context)) {
    return {
      layer: 'sac-transfer',
      prdCode: 'ERR_TOKEN_TRANSFER',
      ...(contractCode !== undefined ? { contractErrorCode: contractCode } : {}),
      title: 'Token Transfer Failed (Asset / Trustline)',
      message: 'Transfer did not complete; check token balance/trustline and retry safely.',
      recommendedAction:
        'Confirm both buyer and recipient accounts hold an authorized RSDEMO trustline and sufficient Testnet RSDEMO balance. All contract state changes were rolled back atomically.',
      technicalDetails,
    };
  }

  // 4. Typed RouteSeal contract errors (Error(Contract, #1..#16))
  if (contractCode !== undefined && contractCode in CONTRACT_ERROR_CATALOG) {
    const entry = CONTRACT_ERROR_CATALOG[contractCode];
    return {
      layer: 'contract-error',
      prdCode: entry.prdCode,
      contractErrorCode: entry.contractErrorCode,
      title: entry.title,
      message: entry.message,
      recommendedAction: entry.recommendedAction,
      technicalDetails,
    };
  }

  // 5. RPC connectivity, timeout, and archived-storage footprint errors (DEC-14 -> ERR_STORAGE_UNAVAILABLE)
  if (
    /Error\(\s*Storage\s*,[^)]*\)|archived|restore\s*footprint|footprint|failed\s+to\s+fetch|networkerror|network\s+request\s+failed|econnrefused|enotfound|etimedout|econnreset|aborterror|timed\s*out|timeout|rpc.*unavailable|startledger.*oldestledger|-32600|-32000|\b(?:502|503|504)\b|bad\s+gateway|service\s+unavailable|ERR_STORAGE_UNAVAILABLE/i.test(
      technicalDetails,
    )
  ) {
    return {
      layer: 'rpc-storage',
      prdCode: 'ERR_STORAGE_UNAVAILABLE',
      title: 'Testnet State or RPC Unavailable',
      message: 'Cannot verify state currently. Retry after restoration or reconnect.',
      recommendedAction:
        'Check your connection to Stellar Testnet RPC (or wait if ledger entries require restoration) and try again.',
      technicalDetails,
    };
  }

  // 6. Unknown fallback
  return {
    layer: 'unknown',
    prdCode: 'ERR_UNKNOWN',
    title: 'Unexpected Error',
    message: 'An unexpected error occurred while communicating with Stellar Testnet.',
    recommendedAction: 'Inspect the technical details panel, verify your Testnet connection, and try again.',
    technicalDetails,
  };
}

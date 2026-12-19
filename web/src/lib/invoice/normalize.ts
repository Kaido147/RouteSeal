import {
  INVOICE_DIGEST_SCHEMA,
  InvoiceValidationError,
  MAX_SUPPLIER_INVOICE_ID_BYTES,
} from './types.ts';

const CONTRACT_STRKEY_RE = /^C[A-Z2-7]{55}$/;
const ACCOUNT_STRKEY_RE = /^G[A-Z2-7]{55}$/;
const MERCHANT_ID_HEX_RE = /^[0-9a-f]{64}$/;
const AMOUNT_ATOMIC_RE = /^[1-9][0-9]{0,37}$/;
const MAX_U32 = 0xffffffff;

const textEncoder = new TextEncoder();

function isForbiddenAsciiControl(code: number): boolean {
  return (
    code <= 0x08 ||
    code === 0x0b ||
    code === 0x0c ||
    (code >= 0x0e && code <= 0x1f) ||
    code === 0x7f
  );
}

function isAsciiWhitespace(code: number): boolean {
  return code === 0x20 || code === 0x09 || code === 0x0a || code === 0x0d;
}

/**
 * Normalizes `supplierInvoiceId` per DEC-03 & TDN §5.2:
 * 1. Unicode NFC
 * 2. Reject forbidden ASCII control characters (0x00..=0x08, 0x0B..=0x0C, 0x0E..=0x1F, 0x7F)
 * 3. Trim leading and trailing ASCII whitespace (' ', '\t', '\n', '\r')
 * 4. Collapse internal runs of ASCII whitespace to a single ' ' (0x20)
 * 5. ASCII-uppercase only a..=z -> A..=Z (non-ASCII characters untouched)
 * 6. Validate UTF-8 byte length is in 1..=128
 */
export function normalizeSupplierInvoiceId(input: string): string {
  if (typeof input !== 'string') {
    throw new InvoiceValidationError(
      'EMPTY_INVOICE_ID',
      'supplierInvoiceId must be a string',
      'supplierInvoiceId',
    );
  }

  // (a) Unicode NFC
  const nfc = input.normalize('NFC');

  // (b) Reject forbidden ASCII control characters
  for (let i = 0; i < nfc.length; i++) {
    const code = nfc.charCodeAt(i);
    if (isForbiddenAsciiControl(code)) {
      throw new InvoiceValidationError(
        'CONTROL_CHAR_NOT_ALLOWED',
        `supplierInvoiceId contains forbidden ASCII control character 0x${code.toString(16).padStart(2, '0')}`,
        'supplierInvoiceId',
      );
    }
  }

  // (c) Trim leading and trailing ASCII whitespace only (preserve non-ASCII characters)
  let start = 0;
  let end = nfc.length;
  while (start < end && isAsciiWhitespace(nfc.charCodeAt(start))) {
    start++;
  }
  while (end > start && isAsciiWhitespace(nfc.charCodeAt(end - 1))) {
    end--;
  }
  const trimmed = nfc.slice(start, end);

  // (d) Collapse contiguous internal runs of ASCII whitespace to a single ' '
  const collapsed = trimmed.replace(/[ \t\r\n]+/g, ' ');

  // (e) ASCII-uppercase ONLY a..=z -> A..=Z
  const asciiUpper = collapsed.replace(/[a-z]/g, (ch) =>
    String.fromCharCode(ch.charCodeAt(0) - 32),
  );

  // (f) Measure UTF-8 byte length
  const utf8Bytes = textEncoder.encode(asciiUpper);
  if (utf8Bytes.length === 0) {
    throw new InvoiceValidationError(
      'EMPTY_INVOICE_ID',
      'supplierInvoiceId must not be empty after normalization',
      'supplierInvoiceId',
    );
  }
  if (utf8Bytes.length > MAX_SUPPLIER_INVOICE_ID_BYTES) {
    throw new InvoiceValidationError(
      'OVERSIZED_INVOICE_ID',
      `supplierInvoiceId exceeds ${MAX_SUPPLIER_INVOICE_ID_BYTES} UTF-8 bytes (got ${utf8Bytes.length})`,
      'supplierInvoiceId',
    );
  }

  return asciiUpper;
}

export function assertValidNetwork(network: string): string {
  if (typeof network !== 'string' || network.length < 1) {
    throw new InvoiceValidationError(
      'INVALID_NETWORK',
      'network must be a non-empty string',
      'network',
    );
  }
  return network;
}

export function assertValidContractId(contractId: string, field = 'contractId'): string {
  if (typeof contractId !== 'string' || !CONTRACT_STRKEY_RE.test(contractId)) {
    const code =
      field === 'assetContractId' ? 'INVALID_ASSET_CONTRACT_ID' : 'INVALID_CONTRACT_ID';
    throw new InvoiceValidationError(
      code,
      `${field} must be a valid uppercase Stellar contract StrKey (/^C[A-Z2-7]{55}$/)`,
      field,
    );
  }
  return contractId;
}

export function assertValidAccountId(accountId: string, field: 'buyer' | 'recipient'): string {
  if (typeof accountId !== 'string' || !ACCOUNT_STRKEY_RE.test(accountId)) {
    const code = field === 'buyer' ? 'INVALID_BUYER' : 'INVALID_RECIPIENT';
    throw new InvoiceValidationError(
      code,
      `${field} must be a valid uppercase Stellar account StrKey (/^G[A-Z2-7]{55}$/)`,
      field,
    );
  }
  return accountId;
}

export function assertValidMerchantId(merchantId: string): string {
  if (typeof merchantId !== 'string' || !MERCHANT_ID_HEX_RE.test(merchantId)) {
    throw new InvoiceValidationError(
      'INVALID_MERCHANT_ID',
      'merchantId must be a 64-character lowercase hex string',
      'merchantId',
    );
  }
  return merchantId;
}

export function assertValidAmountAtomic(amountAtomic: string): string {
  if (typeof amountAtomic !== 'string' || !AMOUNT_ATOMIC_RE.test(amountAtomic)) {
    throw new InvoiceValidationError(
      'INVALID_AMOUNT_ATOMIC',
      'amountAtomic must be a base-10 positive integer string matching /^[1-9][0-9]{0,37}$/',
      'amountAtomic',
    );
  }
  return amountAtomic;
}

export function assertValidRouteVersion(routeVersion: number): number {
  if (
    typeof routeVersion !== 'number' ||
    !Number.isSafeInteger(routeVersion) ||
    routeVersion < 1 ||
    routeVersion > MAX_U32
  ) {
    throw new InvoiceValidationError(
      'INVALID_ROUTE_VERSION',
      'routeVersion must be a safe integer in 1..=0xFFFFFFFF',
      'routeVersion',
    );
  }
  return routeVersion;
}

export function assertValidExpiresAt(expiresAt: number): number {
  if (typeof expiresAt !== 'number' || !Number.isSafeInteger(expiresAt) || expiresAt < 0) {
    throw new InvoiceValidationError(
      'INVALID_EXPIRES_AT',
      'expiresAt must be a safe non-negative integer',
      'expiresAt',
    );
  }
  return expiresAt;
}

export function assertValidSchema(schema?: unknown): typeof INVOICE_DIGEST_SCHEMA {
  if (schema === undefined) {
    return INVOICE_DIGEST_SCHEMA;
  }
  if (typeof schema !== 'string' || schema !== INVOICE_DIGEST_SCHEMA) {
    throw new InvoiceValidationError(
      'INVALID_SCHEMA',
      `schema must be "${INVOICE_DIGEST_SCHEMA}"`,
      'schema',
    );
  }
  return INVOICE_DIGEST_SCHEMA;
}

export function hexToBytes32(hex: string): Uint8Array<ArrayBuffer> {
  assertValidMerchantId(hex);
  const out = new Uint8Array(new ArrayBuffer(32));
  for (let i = 0; i < 32; i++) {
    out[i] = Number.parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  }
  return out;
}

export function bytesToHex(bytes: Uint8Array): string {
  let out = '';
  for (let i = 0; i < bytes.length; i++) {
    out += bytes[i].toString(16).padStart(2, '0');
  }
  return out;
}

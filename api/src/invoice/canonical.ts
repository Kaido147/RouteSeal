export const INVOICE_KEY_DOMAIN = 'routeseal.invoice-key.v1' as const;
export const INVOICE_DIGEST_SCHEMA = 'routeseal.invoice-digest.v1' as const;
export const MAX_SUPPLIER_INVOICE_ID_BYTES = 128 as const;

const CONTRACT_STRKEY_RE = /^C[A-Z2-7]{55}$/;
const ACCOUNT_STRKEY_RE = /^G[A-Z2-7]{55}$/;
const HEX_32_RE = /^[0-9a-f]{64}$/;
const AMOUNT_ATOMIC_RE = /^[1-9][0-9]{0,37}$/;
const MAX_U32 = 0xffffffff;

const textEncoder = new TextEncoder();

export type InvoiceCanonicalErrorCode =
  | 'EMPTY_INVOICE_ID'
  | 'OVERSIZED_INVOICE_ID'
  | 'CONTROL_CHAR_NOT_ALLOWED'
  | 'INVALID_NETWORK'
  | 'INVALID_CONTRACT_ID'
  | 'INVALID_ASSET_CONTRACT_ID'
  | 'INVALID_BUYER'
  | 'INVALID_RECIPIENT'
  | 'INVALID_MERCHANT_ID'
  | 'INVALID_AMOUNT_ATOMIC'
  | 'INVALID_ROUTE_VERSION'
  | 'INVALID_EXPIRES_AT'
  | 'INVALID_SCHEMA'
  | 'INVALID_JCS_VALUE';

export class InvoiceCanonicalError extends Error {
  readonly code: InvoiceCanonicalErrorCode;
  readonly field?: string;

  constructor(code: InvoiceCanonicalErrorCode, message: string, field?: string) {
    super(message);
    this.name = 'InvoiceCanonicalError';
    this.code = code;
    this.field = field;
  }
}

export interface InvoiceKeyInput {
  network: string;
  contractId: string;
  buyer: string;
  merchantId: string;
  supplierInvoiceId: string;
}

export interface InvoiceDigestPayloadInput extends InvoiceKeyInput {
  assetContractId: string;
  recipient: string;
  amountAtomic: string;
  routeVersion: number;
  expiresAt: number;
  schema?: unknown;
}

export interface CanonicalInvoiceDigestPayload {
  amountAtomic: string;
  assetContractId: string;
  buyer: string;
  contractId: string;
  expiresAt: number;
  merchantId: string;
  network: string;
  recipient: string;
  routeVersion: number;
  schema: typeof INVOICE_DIGEST_SCHEMA;
  supplierInvoiceId: string;
}

export interface InvoiceCommitments {
  normalizedSupplierInvoiceId: string;
  canonicalJcsUtf8: string;
  invoiceKeyPreimageHex: string;
  invoiceKeyHex: string;
  invoiceDigestHex: string;
  payload: CanonicalInvoiceDigestPayload;
}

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
 * NFC -> reject control chars -> trim ASCII whitespace -> collapse internal ASCII whitespace ->
 * ASCII-only uppercase -> verify 1..=128 UTF-8 bytes.
 */
export function normalizeSupplierInvoiceId(input: string): string {
  if (typeof input !== 'string') {
    throw new InvoiceCanonicalError(
      'EMPTY_INVOICE_ID',
      'supplierInvoiceId must be a string',
      'supplierInvoiceId',
    );
  }

  const nfc = input.normalize('NFC');

  for (let i = 0; i < nfc.length; i++) {
    const code = nfc.charCodeAt(i);
    if (isForbiddenAsciiControl(code)) {
      throw new InvoiceCanonicalError(
        'CONTROL_CHAR_NOT_ALLOWED',
        `supplierInvoiceId contains forbidden ASCII control character 0x${code.toString(16).padStart(2, '0')}`,
        'supplierInvoiceId',
      );
    }
  }

  let start = 0;
  let end = nfc.length;
  while (start < end && isAsciiWhitespace(nfc.charCodeAt(start))) {
    start++;
  }
  while (end > start && isAsciiWhitespace(nfc.charCodeAt(end - 1))) {
    end--;
  }
  const trimmed = nfc.slice(start, end);
  const collapsed = trimmed.replace(/[ \t\r\n]+/g, ' ');
  const asciiUpper = collapsed.replace(/[a-z]/g, (ch) =>
    String.fromCharCode(ch.charCodeAt(0) - 32),
  );

  const utf8Bytes = textEncoder.encode(asciiUpper);
  if (utf8Bytes.length === 0) {
    throw new InvoiceCanonicalError(
      'EMPTY_INVOICE_ID',
      'supplierInvoiceId must not be empty after normalization',
      'supplierInvoiceId',
    );
  }
  if (utf8Bytes.length > MAX_SUPPLIER_INVOICE_ID_BYTES) {
    throw new InvoiceCanonicalError(
      'OVERSIZED_INVOICE_ID',
      `supplierInvoiceId exceeds ${MAX_SUPPLIER_INVOICE_ID_BYTES} UTF-8 bytes (got ${utf8Bytes.length})`,
      'supplierInvoiceId',
    );
  }

  return asciiUpper;
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return false;
  }
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

function serializeJcsString(value: string): string {
  let out = '"';
  for (let i = 0; i < value.length; i++) {
    const code = value.charCodeAt(i);

    if (code >= 0xd800 && code <= 0xdbff) {
      if (i + 1 >= value.length) {
        throw new InvoiceCanonicalError('INVALID_JCS_VALUE', 'Lone high UTF-16 surrogate');
      }
      const next = value.charCodeAt(i + 1);
      if (next < 0xdc00 || next > 0xdfff) {
        throw new InvoiceCanonicalError('INVALID_JCS_VALUE', 'Lone high UTF-16 surrogate');
      }
      out += value[i] + value[i + 1];
      i++;
      continue;
    }

    if (code >= 0xdc00 && code <= 0xdfff) {
      throw new InvoiceCanonicalError('INVALID_JCS_VALUE', 'Lone low UTF-16 surrogate');
    }

    switch (code) {
      case 0x08:
        out += '\\b';
        break;
      case 0x09:
        out += '\\t';
        break;
      case 0x0a:
        out += '\\n';
        break;
      case 0x0c:
        out += '\\f';
        break;
      case 0x0d:
        out += '\\r';
        break;
      case 0x22:
        out += '\\"';
        break;
      case 0x5c:
        out += '\\\\';
        break;
      default:
        if (code < 0x20) {
          out += `\\u00${code.toString(16).padStart(2, '0')}`;
        } else {
          out += value[i];
        }
        break;
    }
  }
  out += '"';
  return out;
}

export function canonicalizeJcs(value: unknown): string {
  if (value === null) return 'null';
  switch (typeof value) {
    case 'boolean':
      return value ? 'true' : 'false';
    case 'number':
      if (!Number.isFinite(value)) {
        throw new InvoiceCanonicalError('INVALID_JCS_VALUE', 'Non-finite number in JCS');
      }
      return Object.is(value, -0) ? '0' : String(value);
    case 'string':
      return serializeJcsString(value);
    case 'object': {
      if (Array.isArray(value)) {
        return `[${value.map((item) => canonicalizeJcs(item)).join(',')}]`;
      }
      if (!isPlainObject(value)) {
        throw new InvoiceCanonicalError('INVALID_JCS_VALUE', 'Non-plain object in JCS');
      }
      const keys = Object.keys(value).sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
      return `{${keys.map((k) => `${serializeJcsString(k)}:${canonicalizeJcs(value[k])}`).join(',')}}`;
    }
    default:
      throw new InvoiceCanonicalError(
        'INVALID_JCS_VALUE',
        `Unsupported JCS value type: ${typeof value}`,
      );
  }
}

export function bytesToHex(bytes: Uint8Array): string {
  let out = '';
  for (let i = 0; i < bytes.length; i++) {
    out += bytes[i].toString(16).padStart(2, '0');
  }
  return out;
}

export function hexToBytes32(hex: string): Uint8Array<ArrayBuffer> {
  if (typeof hex !== 'string' || !HEX_32_RE.test(hex)) {
    throw new InvoiceCanonicalError(
      'INVALID_MERCHANT_ID',
      'Expected 64-character lowercase hex string',
      'merchantId',
    );
  }
  const out = new Uint8Array(new ArrayBuffer(32));
  for (let i = 0; i < 32; i++) {
    out[i] = Number.parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  }
  return out;
}

async function sha256(bytes: Uint8Array<ArrayBuffer>): Promise<Uint8Array<ArrayBuffer>> {
  const digest = await globalThis.crypto.subtle.digest('SHA-256', bytes);
  return new Uint8Array(digest);
}

function encodeLengthPrefixedParts(parts: Uint8Array[]): Uint8Array<ArrayBuffer> {
  let totalLength = 0;
  for (const part of parts) {
    totalLength += 4 + part.length;
  }
  const buffer = new ArrayBuffer(totalLength);
  const view = new DataView(buffer);
  const out = new Uint8Array(buffer);
  let offset = 0;
  for (const part of parts) {
    view.setUint32(offset, part.length, false);
    offset += 4;
    out.set(part, offset);
    offset += part.length;
  }
  return out;
}

function assertValidSchema(schema?: unknown): typeof INVOICE_DIGEST_SCHEMA {
  if (schema === undefined) return INVOICE_DIGEST_SCHEMA;
  if (typeof schema !== 'string' || schema !== INVOICE_DIGEST_SCHEMA) {
    throw new InvoiceCanonicalError(
      'INVALID_SCHEMA',
      `schema must be "${INVOICE_DIGEST_SCHEMA}"`,
      'schema',
    );
  }
  return INVOICE_DIGEST_SCHEMA;
}

function assertValidFields(input: InvoiceDigestPayloadInput): CanonicalInvoiceDigestPayload {
  const schema = assertValidSchema(input.schema);
  if (typeof input.network !== 'string' || input.network.length < 1) {
    throw new InvoiceCanonicalError('INVALID_NETWORK', 'network must be non-empty', 'network');
  }
  if (typeof input.contractId !== 'string' || !CONTRACT_STRKEY_RE.test(input.contractId)) {
    throw new InvoiceCanonicalError(
      'INVALID_CONTRACT_ID',
      'contractId must be a valid uppercase C... StrKey',
      'contractId',
    );
  }
  if (
    typeof input.assetContractId !== 'string' ||
    !CONTRACT_STRKEY_RE.test(input.assetContractId)
  ) {
    throw new InvoiceCanonicalError(
      'INVALID_ASSET_CONTRACT_ID',
      'assetContractId must be a valid uppercase C... StrKey',
      'assetContractId',
    );
  }
  if (typeof input.buyer !== 'string' || !ACCOUNT_STRKEY_RE.test(input.buyer)) {
    throw new InvoiceCanonicalError(
      'INVALID_BUYER',
      'buyer must be a valid uppercase G... StrKey',
      'buyer',
    );
  }
  if (typeof input.recipient !== 'string' || !ACCOUNT_STRKEY_RE.test(input.recipient)) {
    throw new InvoiceCanonicalError(
      'INVALID_RECIPIENT',
      'recipient must be a valid uppercase G... StrKey',
      'recipient',
    );
  }
  if (typeof input.merchantId !== 'string' || !HEX_32_RE.test(input.merchantId)) {
    throw new InvoiceCanonicalError(
      'INVALID_MERCHANT_ID',
      'merchantId must be a 64-character lowercase hex string',
      'merchantId',
    );
  }
  if (typeof input.amountAtomic !== 'string' || !AMOUNT_ATOMIC_RE.test(input.amountAtomic)) {
    throw new InvoiceCanonicalError(
      'INVALID_AMOUNT_ATOMIC',
      'amountAtomic must be a base-10 positive integer string',
      'amountAtomic',
    );
  }
  if (
    typeof input.routeVersion !== 'number' ||
    !Number.isSafeInteger(input.routeVersion) ||
    input.routeVersion < 1 ||
    input.routeVersion > MAX_U32
  ) {
    throw new InvoiceCanonicalError(
      'INVALID_ROUTE_VERSION',
      'routeVersion must be an integer in 1..=0xFFFFFFFF',
      'routeVersion',
    );
  }
  if (
    typeof input.expiresAt !== 'number' ||
    !Number.isSafeInteger(input.expiresAt) ||
    input.expiresAt < 0
  ) {
    throw new InvoiceCanonicalError(
      'INVALID_EXPIRES_AT',
      'expiresAt must be a safe non-negative integer',
      'expiresAt',
    );
  }

  const supplierInvoiceId = normalizeSupplierInvoiceId(input.supplierInvoiceId);

  return {
    amountAtomic: input.amountAtomic,
    assetContractId: input.assetContractId,
    buyer: input.buyer,
    contractId: input.contractId,
    expiresAt: input.expiresAt,
    merchantId: input.merchantId,
    network: input.network,
    recipient: input.recipient,
    routeVersion: input.routeVersion,
    schema,
    supplierInvoiceId,
  };
}

/**
 * Computes canonical RFC 8785 JCS `invoice_digest` and `u32_be` length-prefixed
 * `invoice_key` matching `test-vectors/invoice-digest-v1.json`.
 */
export async function computeInvoiceCommitments(
  input: InvoiceDigestPayloadInput,
): Promise<InvoiceCommitments> {
  const payload = assertValidFields(input);
  const merchantBytes = hexToBytes32(payload.merchantId);

  const preimage = encodeLengthPrefixedParts([
    textEncoder.encode(INVOICE_KEY_DOMAIN),
    textEncoder.encode(payload.network),
    textEncoder.encode(payload.contractId),
    textEncoder.encode(payload.buyer),
    merchantBytes,
    textEncoder.encode(payload.supplierInvoiceId),
  ]);

  const canonicalJcsUtf8 = canonicalizeJcs(payload);
  const jcsEncoded = textEncoder.encode(canonicalJcsUtf8);
  const jcsBytes = new Uint8Array(new ArrayBuffer(jcsEncoded.length));
  jcsBytes.set(jcsEncoded);

  const [invoiceKeyBytes, invoiceDigestBytes] = await Promise.all([
    sha256(preimage),
    sha256(jcsBytes),
  ]);

  return {
    normalizedSupplierInvoiceId: payload.supplierInvoiceId,
    canonicalJcsUtf8,
    invoiceKeyPreimageHex: bytesToHex(preimage),
    invoiceKeyHex: bytesToHex(invoiceKeyBytes),
    invoiceDigestHex: bytesToHex(invoiceDigestBytes),
    payload,
  };
}

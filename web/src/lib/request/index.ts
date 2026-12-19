import { StrKey } from '@stellar/stellar-sdk';
import { MAX_AMOUNT_ATOMIC } from '../amount/index.ts';
import { RouteSealMappedError, createRouteSealError } from '../errors/index.ts';
import { normalizeSupplierInvoiceId } from '../invoice/index.ts';
import type { PaymentRequestPayload } from '../types.ts';

export const PAYMENT_REQUEST_SCHEMA = 'routeseal.payment-request.v1' as const;
export const MAX_PAYMENT_REQUEST_BYTES = 4096;
export const MAX_PAYMENT_REQUEST_MEMO_CHARS = 256;

const MERCHANT_ID_HEX_RE = /^[0-9a-f]{64}$/;
const AMOUNT_ATOMIC_RE = /^[1-9][0-9]{0,37}$/;
const BASE64URL_RE = /^[A-Za-z0-9_-]+$/;
const MAX_U32 = 0xffffffff;
// Base64url expands 3 bytes to 4 chars; 4096 bytes -> 5462 chars.
const MAX_BASE64URL_CHARS = Math.ceil((MAX_PAYMENT_REQUEST_BYTES * 4) / 3) + 4;

const textEncoder = new TextEncoder();
const textDecoder = new TextDecoder('utf-8', { fatal: true });

function requestError(message: string, technicalDetails?: string): RouteSealMappedError {
  return createRouteSealError({
    layer: 'validation',
    prdCode: 'ERR_INVALID_PAYMENT_REQUEST',
    title: 'Invalid Payment Request',
    message,
    recommendedAction:
      'Ask the supplier for a fresh RouteSeal payment request link or paste valid request JSON.',
    technicalDetails,
  });
}

function bytesToBase64Url(bytes: Uint8Array): string {
  let binary = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const chunk = bytes.subarray(i, i + chunkSize);
    binary += String.fromCharCode(...chunk);
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

function base64UrlToBytes(encoded: string): Uint8Array {
  if (encoded.length === 0) {
    throw requestError('Payment request fragment is empty.', 'Empty base64url payload');
  }
  if (encoded.length > MAX_BASE64URL_CHARS) {
    throw requestError(
      `Payment request exceeds the maximum allowed size of ${MAX_PAYMENT_REQUEST_BYTES} bytes.`,
      `Base64url length ${encoded.length} > ${MAX_BASE64URL_CHARS}`,
    );
  }
  if (!BASE64URL_RE.test(encoded) || encoded.length % 4 === 1) {
    throw requestError(
      'Payment request link contains malformed base64url encoding.',
      `Invalid base64url format (len=${encoded.length})`,
    );
  }

  const padded = encoded.replace(/-/g, '+').replace(/_/g, '/').padEnd(Math.ceil(encoded.length / 4) * 4, '=');
  let binary: string;
  try {
    binary = atob(padded);
  } catch (err) {
    throw requestError(
      'Payment request link could not be decoded from base64url.',
      err instanceof Error ? err.message : String(err),
    );
  }

  if (binary.length > MAX_PAYMENT_REQUEST_BYTES) {
    throw requestError(
      `Payment request exceeds the maximum allowed size of ${MAX_PAYMENT_REQUEST_BYTES} bytes.`,
      `Decoded byte length ${binary.length} > ${MAX_PAYMENT_REQUEST_BYTES}`,
    );
  }

  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    out[i] = binary.charCodeAt(i);
  }
  return out;
}

/**
 * Strictly validates an untrusted payment request object against
 * `routeseal.payment-request.v1` (DEC-10) and returns a sanitized copy.
 */
export function validatePaymentRequestPayload(input: unknown): PaymentRequestPayload {
  if (typeof input !== 'object' || input === null || Array.isArray(input)) {
    throw requestError('Payment request must be a JSON object.', 'Payload is not a plain object');
  }

  const rec = input as Record<string, unknown>;

  if (rec.schema !== PAYMENT_REQUEST_SCHEMA) {
    throw requestError(
      `Unsupported payment request schema. Expected "${PAYMENT_REQUEST_SCHEMA}".`,
      `schema=${String(rec.schema)}`,
    );
  }

  if (typeof rec.merchantId !== 'string' || !MERCHANT_ID_HEX_RE.test(rec.merchantId)) {
    throw requestError(
      'Payment request merchantId must be a 64-character lowercase hexadecimal string.',
      `merchantId=${String(rec.merchantId)}`,
    );
  }

  if (typeof rec.supplierInvoiceId !== 'string') {
    throw requestError('Payment request supplierInvoiceId must be a string.', 'Missing supplierInvoiceId');
  }
  try {
    normalizeSupplierInvoiceId(rec.supplierInvoiceId);
  } catch (err) {
    throw requestError(
      'Payment request supplierInvoiceId is empty, oversized, or contains forbidden characters.',
      err instanceof Error ? err.message : String(err),
    );
  }

  if (typeof rec.buyer !== 'string' || !StrKey.isValidEd25519PublicKey(rec.buyer)) {
    throw requestError(
      'Payment request buyer must be a valid Stellar account public key (G...).',
      `buyer=${String(rec.buyer)}`,
    );
  }

  if (
    typeof rec.claimedRecipient !== 'string' ||
    (!StrKey.isValidEd25519PublicKey(rec.claimedRecipient) &&
      !StrKey.isValidContract(rec.claimedRecipient))
  ) {
    throw requestError(
      'Payment request claimedRecipient must be a valid Stellar address (G... or C...).',
      `claimedRecipient=${String(rec.claimedRecipient)}`,
    );
  }

  if (typeof rec.assetContractId !== 'string' || !StrKey.isValidContract(rec.assetContractId)) {
    throw requestError(
      'Payment request assetContractId must be a valid Stellar contract address (C...).',
      `assetContractId=${String(rec.assetContractId)}`,
    );
  }

  if (
    typeof rec.claimedRouteVersion !== 'number' ||
    !Number.isSafeInteger(rec.claimedRouteVersion) ||
    rec.claimedRouteVersion < 1 ||
    rec.claimedRouteVersion > MAX_U32
  ) {
    throw requestError(
      'Payment request claimedRouteVersion must be a positive integer.',
      `claimedRouteVersion=${String(rec.claimedRouteVersion)}`,
    );
  }

  if (typeof rec.amountAtomic !== 'string' || !AMOUNT_ATOMIC_RE.test(rec.amountAtomic)) {
    throw requestError(
      'Payment request amountAtomic must be a positive base-10 integer string.',
      `amountAtomic=${String(rec.amountAtomic)}`,
    );
  }
  const atomicBigInt = BigInt(rec.amountAtomic);
  if (atomicBigInt <= 0n || atomicBigInt > MAX_AMOUNT_ATOMIC) {
    throw requestError(
      'Payment request amountAtomic is out of bounds for Classic SAC settlement.',
      `amountAtomic=${rec.amountAtomic}`,
    );
  }

  if (
    typeof rec.expiresAt !== 'number' ||
    !Number.isSafeInteger(rec.expiresAt) ||
    rec.expiresAt <= 0
  ) {
    throw requestError(
      'Payment request expiresAt must be a positive Unix timestamp in seconds.',
      `expiresAt=${String(rec.expiresAt)}`,
    );
  }

  let memo: string | undefined;
  if (rec.memo !== undefined) {
    if (typeof rec.memo !== 'string') {
      throw requestError('Payment request memo must be a string when provided.', `typeof memo=${typeof rec.memo}`);
    }
    if (rec.memo.length > MAX_PAYMENT_REQUEST_MEMO_CHARS) {
      throw requestError(
        `Payment request memo exceeds ${MAX_PAYMENT_REQUEST_MEMO_CHARS} characters.`,
        `memo.length=${rec.memo.length}`,
      );
    }
    if (rec.memo.includes('\0')) {
      throw requestError('Payment request memo contains an invalid null byte.', 'NUL byte in memo');
    }
    memo = rec.memo;
  }

  const sanitized: PaymentRequestPayload = {
    schema: PAYMENT_REQUEST_SCHEMA,
    merchantId: rec.merchantId,
    supplierInvoiceId: rec.supplierInvoiceId,
    buyer: rec.buyer,
    claimedRecipient: rec.claimedRecipient,
    claimedRouteVersion: rec.claimedRouteVersion,
    assetContractId: rec.assetContractId,
    amountAtomic: rec.amountAtomic,
    expiresAt: rec.expiresAt,
  };
  if (memo !== undefined) {
    sanitized.memo = memo;
  }

  return sanitized;
}

/**
 * Encodes a validated `PaymentRequestPayload` into a URL-safe base64url string
 * (without `#p=` prefix), enforcing a 4 KB serialized UTF-8 byte ceiling (DEC-10).
 */
export function encodePaymentRequestFragment(payload: PaymentRequestPayload): string {
  const validated = validatePaymentRequestPayload(payload);
  const json = JSON.stringify(validated);
  const bytes = textEncoder.encode(json);
  if (bytes.length > MAX_PAYMENT_REQUEST_BYTES) {
    throw requestError(
      `Payment request exceeds the maximum allowed size of ${MAX_PAYMENT_REQUEST_BYTES} bytes.`,
      `Serialized UTF-8 size ${bytes.length} > ${MAX_PAYMENT_REQUEST_BYTES}`,
    );
  }
  return bytesToBase64Url(bytes);
}

function extractEncodedPayload(hashOrEncoded: string): string {
  const trimmed = hashOrEncoded.trim();
  if (trimmed.length === 0) {
    throw requestError('Payment request fragment is empty.', 'Empty input');
  }

  // Handle full URL containing `#...`
  const hashIndex = trimmed.indexOf('#');
  const fragment = hashIndex !== -1 ? trimmed.slice(hashIndex + 1) : trimmed;

  if (fragment.startsWith('p=')) {
    const ampIndex = fragment.indexOf('&');
    return ampIndex === -1 ? fragment.slice(2) : fragment.slice(2, ampIndex);
  }

  if (fragment.includes('&') || fragment.includes('=')) {
    const params = new URLSearchParams(fragment);
    const p = params.get('p');
    if (p !== null) {
      return p;
    }
    throw requestError(
      'Payment request URL fragment is missing the `p` payload parameter.',
      `Fragment missing p= parameter`,
    );
  }

  return fragment;
}

/**
 * Decodes a stateless payment request from `#p=<base64url>`, `p=<base64url>`,
 * a full URL containing `#p=...`, or a raw base64url string (DEC-10).
 * Always throws a structured `RouteSealMappedError` (with `RouteSealUiError`) on invalid input.
 */
export function decodePaymentRequestFragment(hashOrEncoded: string): PaymentRequestPayload {
  if (typeof hashOrEncoded !== 'string') {
    throw requestError('Payment request fragment must be a string.', `typeof=${typeof hashOrEncoded}`);
  }

  const encoded = extractEncodedPayload(hashOrEncoded);
  const bytes = base64UrlToBytes(encoded);

  let jsonText: string;
  try {
    jsonText = textDecoder.decode(bytes);
  } catch (err) {
    throw requestError(
      'Payment request payload contains invalid UTF-8 bytes.',
      err instanceof Error ? err.message : String(err),
    );
  }

  return parsePaymentRequestJson(jsonText);
}

/**
 * Parses and strictly validates a raw JSON string payment request (paste-JSON fallback, DEC-10).
 */
export function parsePaymentRequestJson(rawJson: string): PaymentRequestPayload {
  if (typeof rawJson !== 'string' || rawJson.trim().length === 0) {
    throw requestError('Payment request JSON is empty.', 'Empty JSON input');
  }

  const bytes = textEncoder.encode(rawJson);
  if (bytes.length > MAX_PAYMENT_REQUEST_BYTES) {
    throw requestError(
      `Payment request JSON exceeds the maximum allowed size of ${MAX_PAYMENT_REQUEST_BYTES} bytes.`,
      `JSON byte length ${bytes.length} > ${MAX_PAYMENT_REQUEST_BYTES}`,
    );
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(rawJson);
  } catch (err) {
    throw requestError(
      'Payment request is not valid JSON.',
      err instanceof Error ? err.message : String(err),
    );
  }

  return validatePaymentRequestPayload(parsed);
}

/**
 * Builds a stateless `/pay/:requestId#p=<base64url>` link carrying the payment request
 * in the URL fragment so off-chain metadata never hits HTTP server logs (DEC-10).
 */
export function buildPaymentRequestUrl(
  origin: string,
  requestId: string,
  payload: PaymentRequestPayload,
): string {
  const cleanOrigin = origin.trim().replace(/\/+$/, '');
  if (cleanOrigin.length === 0) {
    throw requestError('Origin URL is required to build a payment request link.', 'Empty origin');
  }
  const cleanRequestId = requestId.trim();
  if (cleanRequestId.length === 0) {
    throw requestError('Request ID is required to build a payment request link.', 'Empty requestId');
  }
  const encoded = encodePaymentRequestFragment(payload);
  return `${cleanOrigin}/pay/${encodeURIComponent(cleanRequestId)}#p=${encoded}`;
}

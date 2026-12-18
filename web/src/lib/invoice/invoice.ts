import { canonicalizeJcs } from './jcs.ts';
import {
  assertValidAccountId,
  assertValidAmountAtomic,
  assertValidContractId,
  assertValidExpiresAt,
  assertValidMerchantId,
  assertValidNetwork,
  assertValidRouteVersion,
  assertValidSchema,
  bytesToHex,
  hexToBytes32,
  normalizeSupplierInvoiceId,
} from './normalize.ts';
import {
  CanonicalInvoiceDigestPayload,
  INVOICE_DIGEST_SCHEMA,
  INVOICE_KEY_DOMAIN,
  InvoiceCommitmentsResult,
  InvoiceDigestPayloadInput,
  InvoiceDigestResult,
  InvoiceKeyInput,
  InvoiceKeyResult,
} from './types.ts';

const textEncoder = new TextEncoder();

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

export function buildInvoiceKeyPreimage(input: InvoiceKeyInput): {
  normalizedSupplierInvoiceId: string;
  preimage: Uint8Array<ArrayBuffer>;
} {
  const network = assertValidNetwork(input.network);
  const contractId = assertValidContractId(input.contractId, 'contractId');
  const buyer = assertValidAccountId(input.buyer, 'buyer');
  const merchantBytes = hexToBytes32(input.merchantId);
  const normalizedSupplierInvoiceId = normalizeSupplierInvoiceId(input.supplierInvoiceId);

  const preimage = encodeLengthPrefixedParts([
    textEncoder.encode(INVOICE_KEY_DOMAIN),
    textEncoder.encode(network),
    textEncoder.encode(contractId),
    textEncoder.encode(buyer),
    merchantBytes,
    textEncoder.encode(normalizedSupplierInvoiceId),
  ]);

  return { normalizedSupplierInvoiceId, preimage };
}

export async function computeInvoiceKey(input: InvoiceKeyInput): Promise<InvoiceKeyResult> {
  const { normalizedSupplierInvoiceId, preimage } = buildInvoiceKeyPreimage(input);
  const invoiceKey = await sha256(preimage);

  return {
    normalizedSupplierInvoiceId,
    preimage,
    preimageHex: bytesToHex(preimage),
    invoiceKey,
    invoiceKeyHex: bytesToHex(invoiceKey),
  };
}

export function buildCanonicalInvoiceDigestPayload(
  input: InvoiceDigestPayloadInput,
): CanonicalInvoiceDigestPayload {
  const network = assertValidNetwork(input.network);
  const contractId = assertValidContractId(input.contractId, 'contractId');
  const assetContractId = assertValidContractId(input.assetContractId, 'assetContractId');
  const buyer = assertValidAccountId(input.buyer, 'buyer');
  const recipient = assertValidAccountId(input.recipient, 'recipient');
  const merchantId = assertValidMerchantId(input.merchantId);
  const amountAtomic = assertValidAmountAtomic(input.amountAtomic);
  const routeVersion = assertValidRouteVersion(input.routeVersion);
  const expiresAt = assertValidExpiresAt(input.expiresAt);
  const schema = assertValidSchema(input.schema);
  const supplierInvoiceId = normalizeSupplierInvoiceId(input.supplierInvoiceId);

  return {
    amountAtomic,
    assetContractId,
    buyer,
    contractId,
    expiresAt,
    merchantId,
    network,
    recipient,
    routeVersion,
    schema: schema ?? INVOICE_DIGEST_SCHEMA,
    supplierInvoiceId,
  };
}

export async function computeInvoiceDigest(
  input: InvoiceDigestPayloadInput,
): Promise<InvoiceDigestResult> {
  const payload = buildCanonicalInvoiceDigestPayload(input);
  const canonicalJcsUtf8 = canonicalizeJcs(payload);
  const encoded = textEncoder.encode(canonicalJcsUtf8);
  const bytes = new Uint8Array(new ArrayBuffer(encoded.length));
  bytes.set(encoded);

  const invoiceDigest = await sha256(bytes);

  return {
    payload,
    canonicalJcsUtf8,
    invoiceDigest,
    invoiceDigestHex: bytesToHex(invoiceDigest),
  };
}

export async function computeInvoiceCommitments(
  input: InvoiceDigestPayloadInput,
): Promise<InvoiceCommitmentsResult> {
  const [keyResult, digestResult] = await Promise.all([
    computeInvoiceKey(input),
    computeInvoiceDigest(input),
  ]);

  return {
    ...keyResult,
    ...digestResult,
  };
}

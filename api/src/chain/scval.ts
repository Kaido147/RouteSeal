import { Address, StrKey, scValToNative, xdr } from '@stellar/stellar-sdk';
import { bytesToHex, hexToBytes32 } from '../invoice/canonical.ts';
import type { OnChainMandateStatus } from '../db/types.ts';

const HEX_32_RE = /^[0-9a-f]{64}$/;
const MAX_U32 = 0xffffffff;

export interface OnChainMandate {
  mandateId: string;
  buyer: string;
  merchantId: string;
  invoiceKey: string;
  invoiceDigest: string;
  asset: string;
  amountAtomic: string;
  recipient: string;
  routeVersion: number;
  expiresAt: number;
  createdLedger: number;
  createdAt: number;
  status: OnChainMandateStatus;
  settledLedger: number | null;
  settledAt: number | null;
}

export interface OnChainSettlementReceipt {
  mandateId: string;
  merchantId: string;
  invoiceDigest: string;
  buyer: string;
  recipient: string;
  routeVersion: number;
  asset: string;
  amountAtomic: string;
  settledLedger: number;
  settledAt: number;
  issuer: string;
  identityDigestSnapshot: string;
}

export type RouteSealEventKind =
  | 'mandate_settled'
  | 'mandate_created'
  | 'mandate_cancelled'
  | 'mandate_expired';

export interface ParsedRouteSealEvent {
  kind: RouteSealEventKind;
  mandateIdHex: string;
  merchantIdHex: string | null;
  buyerAddress: string | null;
  recipientAddress: string | null;
  invoiceKeyHex: string | null;
  settledLedger: number | null;
  ledger: number;
  txHash: string;
  eventId: string;
}

function isScVal(value: unknown): value is xdr.ScVal {
  if (typeof value !== 'object' || value === null) return false;
  const rec = value as Record<string, unknown>;
  return typeof rec.type === 'string' && rec.type.startsWith('scv');
}

function assertValidStellarAddress(raw: unknown, field: string): string {
  if (
    typeof raw !== 'string' ||
    (!StrKey.isValidEd25519PublicKey(raw) && !StrKey.isValidContract(raw))
  ) {
    throw new Error(`Invalid Stellar address for ${field}: ${String(raw)}`);
  }
  return raw;
}

function decodeBytes32Hex(raw: unknown, field: string): string {
  const val = isScVal(raw) ? scValToNative(raw) : raw;
  if (val instanceof Uint8Array && val.length === 32) {
    return bytesToHex(val);
  }
  if (typeof val === 'string' && HEX_32_RE.test(val.toLowerCase())) {
    return val.toLowerCase();
  }
  throw new Error(`Invalid BytesN<32> for ${field}`);
}

function decodeU32(raw: unknown, field: string): number {
  const num = typeof raw === 'bigint' ? Number(raw) : raw;
  if (typeof num !== 'number' || !Number.isSafeInteger(num) || num < 0 || num > MAX_U32) {
    throw new Error(`Invalid u32 for ${field}: ${String(raw)}`);
  }
  return num;
}

function decodeOptionalU32(raw: unknown, field: string): number | null {
  if (raw === null || raw === undefined) return null;
  return decodeU32(raw, field);
}

function decodeU64(raw: unknown, field: string): number {
  const num = typeof raw === 'bigint' ? Number(raw) : raw;
  if (typeof num !== 'number' || !Number.isSafeInteger(num) || num < 0) {
    throw new Error(`Invalid u64 for ${field}: ${String(raw)}`);
  }
  return num;
}

function decodeOptionalU64(raw: unknown, field: string): number | null {
  if (raw === null || raw === undefined) return null;
  return decodeU64(raw, field);
}

function decodeBigIntString(raw: unknown, field: string): string {
  if (typeof raw === 'bigint') return raw.toString(10);
  if (typeof raw === 'number' && Number.isSafeInteger(raw)) return String(raw);
  if (typeof raw === 'string' && /^-?\d+$/.test(raw)) return raw;
  throw new Error(`Invalid integer for ${field}: ${String(raw)}`);
}

function decodeMandateStatus(raw: unknown): OnChainMandateStatus {
  const val = isScVal(raw) ? scValToNative(raw) : raw;
  if (val === 1 || val === 1n || val === 'Active') return 'Active';
  if (val === 2 || val === 2n || val === 'Settled') return 'Settled';
  if (val === 3 || val === 3n || val === 'Cancelled') return 'Cancelled';
  if (val === 4 || val === 4n || val === 'Expired') return 'Expired';
  if (Array.isArray(val) && val.length === 1) {
    return decodeMandateStatus(val[0]);
  }
  throw new Error(`Invalid MandateStatus: ${String(val)}`);
}

function asStructRecord(val: xdr.ScVal, label: string): Record<string, unknown> {
  const native: unknown = scValToNative(val);
  if (typeof native !== 'object' || native === null || Array.isArray(native)) {
    throw new Error(`Expected Soroban struct map for ${label}`);
  }
  return native as Record<string, unknown>;
}

export function bytes32HexToScVal(hex: string): xdr.ScVal {
  return xdr.ScVal.scvBytes(hexToBytes32(hex.toLowerCase()));
}

export function addressToScVal(addr: string): xdr.ScVal {
  return Address.fromString(addr).toScVal();
}

export function decodeMandateScVal(val: xdr.ScVal): OnChainMandate {
  const m = asStructRecord(val, 'Mandate');
  return {
    mandateId: decodeBytes32Hex(m.mandate_id, 'Mandate.mandate_id'),
    buyer: assertValidStellarAddress(m.buyer, 'Mandate.buyer'),
    merchantId: decodeBytes32Hex(m.merchant_id, 'Mandate.merchant_id'),
    invoiceKey: decodeBytes32Hex(m.invoice_key, 'Mandate.invoice_key'),
    invoiceDigest: decodeBytes32Hex(m.invoice_digest, 'Mandate.invoice_digest'),
    asset: assertValidStellarAddress(m.asset, 'Mandate.asset'),
    amountAtomic: decodeBigIntString(m.amount_atomic, 'Mandate.amount_atomic'),
    recipient: assertValidStellarAddress(m.recipient, 'Mandate.recipient'),
    routeVersion: decodeU32(m.route_version, 'Mandate.route_version'),
    expiresAt: decodeU64(m.expires_at, 'Mandate.expires_at'),
    createdLedger: decodeU32(m.created_ledger, 'Mandate.created_ledger'),
    createdAt: decodeU64(m.created_at, 'Mandate.created_at'),
    status: decodeMandateStatus(m.status),
    settledLedger: decodeOptionalU32(m.settled_ledger, 'Mandate.settled_ledger'),
    settledAt: decodeOptionalU64(m.settled_at, 'Mandate.settled_at'),
  };
}

export function decodeReceiptScVal(val: xdr.ScVal): OnChainSettlementReceipt {
  const m = asStructRecord(val, 'SettlementReceipt');
  return {
    mandateId: decodeBytes32Hex(m.mandate_id, 'SettlementReceipt.mandate_id'),
    merchantId: decodeBytes32Hex(m.merchant_id, 'SettlementReceipt.merchant_id'),
    invoiceDigest: decodeBytes32Hex(m.invoice_digest, 'SettlementReceipt.invoice_digest'),
    buyer: assertValidStellarAddress(m.buyer, 'SettlementReceipt.buyer'),
    recipient: assertValidStellarAddress(m.recipient, 'SettlementReceipt.recipient'),
    routeVersion: decodeU32(m.route_version, 'SettlementReceipt.route_version'),
    asset: assertValidStellarAddress(m.asset, 'SettlementReceipt.asset'),
    amountAtomic: decodeBigIntString(m.amount_atomic, 'SettlementReceipt.amount_atomic'),
    settledLedger: decodeU32(m.settled_ledger, 'SettlementReceipt.settled_ledger'),
    settledAt: decodeU64(m.settled_at, 'SettlementReceipt.settled_at'),
    issuer: assertValidStellarAddress(m.issuer, 'SettlementReceipt.issuer'),
    identityDigestSnapshot: decodeBytes32Hex(
      m.identity_digest_snapshot,
      'SettlementReceipt.identity_digest_snapshot',
    ),
  };
}

function tryDecodeBytes32(raw: unknown): string | null {
  try {
    return decodeBytes32Hex(raw, 'bytes32');
  } catch {
    return null;
  }
}

function tryDecodeAddress(raw: unknown): string | null {
  try {
    const val = isScVal(raw) ? scValToNative(raw) : raw;
    return assertValidStellarAddress(val, 'address');
  } catch {
    return null;
  }
}

function tryDecodeU32(raw: unknown): number | null {
  try {
    return decodeU32(raw, 'u32');
  } catch {
    return null;
  }
}

/**
 * Parses a RouteSeal `#[contractevent]` emitted by `RouteSealContract v1`
 * (`contracts/routeseal/src/events.rs`). Returns `null` for non-mandate or
 * unrecognized events.
 */
export function parseRouteSealEvent(rawEvent: {
  id?: string;
  ledger: number;
  txHash: string;
  topic?: xdr.ScVal[];
  value?: xdr.ScVal;
}): ParsedRouteSealEvent | null {
  const topics = rawEvent.topic;
  if (!Array.isArray(topics) || topics.length < 2) {
    return null;
  }

  let topic0: unknown;
  try {
    topic0 = scValToNative(topics[0]);
  } catch {
    return null;
  }

  if (
    topic0 !== 'mandate_settled' &&
    topic0 !== 'mandate_created' &&
    topic0 !== 'mandate_cancelled' &&
    topic0 !== 'mandate_expired'
  ) {
    return null;
  }

  const mandateIdHex = tryDecodeBytes32(topics[1]);
  if (!mandateIdHex) return null;

  let dataMap: Record<string, unknown> = {};
  if (rawEvent.value) {
    try {
      const native = scValToNative(rawEvent.value);
      if (typeof native === 'object' && native !== null && !Array.isArray(native)) {
        dataMap = native as Record<string, unknown>;
      }
    } catch {
      dataMap = {};
    }
  }

  let merchantIdHex: string | null = null;
  let buyerAddress: string | null = null;
  let recipientAddress: string | null = null;
  let invoiceKeyHex: string | null = null;
  let settledLedger: number | null = null;

  if (topic0 === 'mandate_settled') {
    // Topics: [mandate_settled, mandate_id, merchant_id, buyer]
    merchantIdHex = topics[2] ? tryDecodeBytes32(topics[2]) : null;
    buyerAddress = topics[3] ? tryDecodeAddress(topics[3]) : null;
    recipientAddress = tryDecodeAddress(dataMap.recipient);
    settledLedger = tryDecodeU32(dataMap.settled_ledger);
  } else if (topic0 === 'mandate_created') {
    // Topics: [mandate_created, mandate_id, buyer, merchant_id]
    buyerAddress = topics[2] ? tryDecodeAddress(topics[2]) : null;
    merchantIdHex = topics[3] ? tryDecodeBytes32(topics[3]) : null;
    recipientAddress = tryDecodeAddress(dataMap.recipient);
    invoiceKeyHex = tryDecodeBytes32(dataMap.invoice_key);
  } else if (topic0 === 'mandate_cancelled') {
    // Topics: [mandate_cancelled, mandate_id, buyer]
    buyerAddress = topics[2] ? tryDecodeAddress(topics[2]) : null;
    merchantIdHex = tryDecodeBytes32(dataMap.merchant_id);
    invoiceKeyHex = tryDecodeBytes32(dataMap.invoice_key);
  } else if (topic0 === 'mandate_expired') {
    // Topics: [mandate_expired, mandate_id]
    merchantIdHex = tryDecodeBytes32(dataMap.merchant_id);
    invoiceKeyHex = tryDecodeBytes32(dataMap.invoice_key);
  }

  return {
    kind: topic0,
    mandateIdHex,
    merchantIdHex,
    buyerAddress,
    recipientAddress,
    invoiceKeyHex,
    settledLedger,
    ledger: rawEvent.ledger,
    txHash: rawEvent.txHash.toLowerCase(),
    eventId: rawEvent.id ?? `${rawEvent.ledger}-${rawEvent.txHash}`,
  };
}

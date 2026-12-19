import { Address, StrKey, nativeToScVal, scValToNative, xdr } from '@stellar/stellar-sdk';
import { createRouteSealError } from '../errors/index.ts';
import { bytesToHex } from '../invoice/index.ts';
import type {
  ContractConfig,
  InvoiceIndex,
  Mandate,
  MandateStatus,
  Merchant,
  MerchantStatus,
  PendingMerchantRegistration,
  RouteProposal,
  SettlementReceipt,
} from '../types.ts';

const HEX_32_RE = /^[0-9a-f]{64}$/;
const MAX_U32 = 0xffffffff;
const MAX_U64 = 0xffffffffffffffffn;
const MIN_I128 = -(1n << 127n);
const MAX_I128 = (1n << 127n) - 1n;

function codecError(message: string, technicalDetails?: string): Error {
  return createRouteSealError({
    layer: 'validation',
    prdCode: 'ERR_SCVAL_CODEC',
    title: 'Contract Data Encoding Error',
    message,
    recommendedAction: 'Check the supplied contract parameters or verify the deployed Testnet contract schema.',
    technicalDetails,
  });
}

function isScVal(value: unknown): value is xdr.ScVal {
  if (typeof value !== 'object' || value === null) {
    return false;
  }
  const rec = value as Record<string, unknown>;
  return typeof rec.type === 'string' && rec.type.startsWith('scv');
}

function isVoidScVal(value: unknown): boolean {
  if (value === null || value === undefined) {
    return true;
  }
  if (isScVal(value)) {
    return value.type === 'scvVoid';
  }
  return false;
}

function sortedStructMap(entries: Array<[string, xdr.ScVal]>): xdr.ScVal {
  const sorted = [...entries].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  return xdr.ScVal.scvMap(
    sorted.map(
      ([key, val]) =>
        new xdr.ScMapEntry({
          key: xdr.ScVal.scvSymbol(key),
          val,
        }),
    ),
  );
}

function hexToUint8Array32(hex: string, fieldName: string): Uint8Array {
  if (typeof hex !== 'string') {
    throw codecError(`${fieldName} must be a 64-character lowercase hex string.`);
  }
  const normalized = hex.trim();
  if (!HEX_32_RE.test(normalized)) {
    throw codecError(
      `${fieldName} must be a 64-character lowercase hex string.`,
      `Invalid BytesN<32> hex for ${fieldName}: "${hex}"`,
    );
  }
  const bytes = new Uint8Array(32);
  for (let i = 0; i < 32; i++) {
    bytes[i] = Number.parseInt(normalized.slice(i * 2, i * 2 + 2), 16);
  }
  return bytes;
}

function assertValidStellarAddress(addr: string, fieldName: string): string {
  if (
    typeof addr !== 'string' ||
    (!StrKey.isValidEd25519PublicKey(addr) && !StrKey.isValidContract(addr))
  ) {
    throw codecError(
      `${fieldName} must be a valid Stellar address (G... or C...).`,
      `Invalid Stellar address for ${fieldName}: "${String(addr)}"`,
    );
  }
  return addr;
}

export function bytes32HexToScVal(hex: string, fieldName = 'bytes32'): xdr.ScVal {
  return xdr.ScVal.scvBytes(hexToUint8Array32(hex, fieldName));
}

export function addressToScVal(addr: string, fieldName = 'address'): xdr.ScVal {
  assertValidStellarAddress(addr, fieldName);
  return Address.fromString(addr).toScVal();
}

export function optionAddressToScVal(
  addr: string | null | undefined,
  fieldName = 'address',
): xdr.ScVal {
  if (addr === null || addr === undefined) {
    return xdr.ScVal.scvVoid();
  }
  return addressToScVal(addr, fieldName);
}

export function u32ToScVal(value: number, fieldName = 'u32'): xdr.ScVal {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0 || value > MAX_U32) {
    throw codecError(
      `${fieldName} must be an unsigned 32-bit integer.`,
      `Invalid u32 for ${fieldName}: ${String(value)}`,
    );
  }
  return xdr.ScVal.scvU32(value);
}

export function u64ToScVal(value: string | number | bigint, fieldName = 'u64'): xdr.ScVal {
  let bi: bigint;
  if (typeof value === 'bigint') {
    bi = value;
  } else if (typeof value === 'number') {
    if (!Number.isSafeInteger(value) || value < 0) {
      throw codecError(`${fieldName} must be a non-negative integer.`, `${fieldName}=${value}`);
    }
    bi = BigInt(value);
  } else if (typeof value === 'string' && /^\d+$/.test(value.trim())) {
    bi = BigInt(value.trim());
  } else {
    throw codecError(`${fieldName} must be a valid unsigned 64-bit integer.`, `${fieldName}=${String(value)}`);
  }

  if (bi < 0n || bi > MAX_U64) {
    throw codecError(`${fieldName} is out of unsigned 64-bit integer range.`, `${fieldName}=${bi.toString(10)}`);
  }
  return nativeToScVal(bi, { type: 'u64' });
}

export function i128ToScVal(value: string | bigint, fieldName = 'i128'): xdr.ScVal {
  let bi: bigint;
  if (typeof value === 'bigint') {
    bi = value;
  } else if (typeof value === 'string' && /^-?\d+$/.test(value.trim())) {
    bi = BigInt(value.trim());
  } else {
    throw codecError(`${fieldName} must be a valid base-10 integer.`, `${fieldName}=${String(value)}`);
  }
  if (bi < MIN_I128 || bi > MAX_I128) {
    throw codecError(`${fieldName} is out of signed 128-bit integer range.`, `${fieldName}=${bi.toString(10)}`);
  }
  return nativeToScVal(bi, { type: 'i128' });
}

function asRecord(val: xdr.ScVal, typeName: string): Record<string, unknown> {
  const native: unknown = scValToNative(val);
  if (typeof native !== 'object' || native === null || Array.isArray(native)) {
    throw codecError(`Expected Soroban struct map for ${typeName}.`, `Decoded type=${typeof native}`);
  }
  return native as Record<string, unknown>;
}

function decodeAddressField(raw: unknown, fieldName: string): string {
  if (typeof raw !== 'string') {
    throw codecError(`Expected Stellar address string for ${fieldName}.`, `got=${typeof raw}`);
  }
  return assertValidStellarAddress(raw, fieldName);
}

export function scValToBytes32Hex(raw: unknown, fieldName = 'bytes32'): string {
  const value = isScVal(raw) ? scValToNative(raw) : raw;
  if (value instanceof Uint8Array) {
    if (value.length !== 32) {
      throw codecError(
        `Expected 32-byte value for ${fieldName}.`,
        `Decoded Uint8Array length=${value.length}`,
      );
    }
    return bytesToHex(value);
  }
  if (typeof value === 'string' && HEX_32_RE.test(value)) {
    return value;
  }
  throw codecError(`Expected 32-byte value for ${fieldName}.`, `got=${typeof value}`);
}

function decodeOptionalBytes32Hex(raw: unknown, fieldName: string): string | null {
  if (raw === null || raw === undefined) {
    return null;
  }
  return scValToBytes32Hex(raw, fieldName);
}

function decodeU32Field(raw: unknown, fieldName: string): number {
  const num = typeof raw === 'bigint' ? Number(raw) : raw;
  if (typeof num !== 'number' || !Number.isSafeInteger(num) || num < 0 || num > MAX_U32) {
    throw codecError(`Expected u32 for ${fieldName}.`, `got=${String(raw)}`);
  }
  return num;
}

function decodeOptionalU32Field(raw: unknown, fieldName: string): number | null {
  if (raw === null || raw === undefined) {
    return null;
  }
  return decodeU32Field(raw, fieldName);
}

function decodeU64NumberField(raw: unknown, fieldName: string): number {
  const num = typeof raw === 'bigint' ? Number(raw) : raw;
  if (typeof num !== 'number' || !Number.isSafeInteger(num) || num < 0) {
    throw codecError(`Expected safe u64 timestamp/number for ${fieldName}.`, `got=${String(raw)}`);
  }
  return num;
}

function decodeOptionalU64NumberField(raw: unknown, fieldName: string): number | null {
  if (raw === null || raw === undefined) {
    return null;
  }
  return decodeU64NumberField(raw, fieldName);
}

function decodeBigIntStringField(raw: unknown, fieldName: string): string {
  if (typeof raw === 'bigint') {
    return raw.toString(10);
  }
  if (typeof raw === 'number' && Number.isSafeInteger(raw)) {
    return String(raw);
  }
  if (typeof raw === 'string' && /^-?\d+$/.test(raw)) {
    return raw;
  }
  throw codecError(`Expected integer value for ${fieldName}.`, `got=${String(raw)}`);
}

export function encodeMerchantStatus(status: MerchantStatus): xdr.ScVal {
  switch (status) {
    case 'Active':
      return xdr.ScVal.scvU32(1);
    case 'Revoked':
      return xdr.ScVal.scvU32(2);
    default:
      throw codecError(`Unknown MerchantStatus: ${String(status)}`);
  }
}

export function decodeMerchantStatus(raw: unknown): MerchantStatus {
  const val = isScVal(raw) ? scValToNative(raw) : raw;
  if (val === 1 || val === 1n || val === 'Active') return 'Active';
  if (val === 2 || val === 2n || val === 'Revoked') return 'Revoked';
  if (Array.isArray(val) && val.length === 1) {
    if (val[0] === 'Active') return 'Active';
    if (val[0] === 'Revoked') return 'Revoked';
  }
  throw codecError(`Invalid MerchantStatus value from contract.`, `got=${String(val)}`);
}

export function encodeMandateStatus(status: MandateStatus): xdr.ScVal {
  switch (status) {
    case 'Active':
      return xdr.ScVal.scvU32(1);
    case 'Settled':
      return xdr.ScVal.scvU32(2);
    case 'Cancelled':
      return xdr.ScVal.scvU32(3);
    case 'Expired':
      return xdr.ScVal.scvU32(4);
    default:
      throw codecError(`Unknown MandateStatus: ${String(status)}`);
  }
}

export function decodeMandateStatus(raw: unknown): MandateStatus {
  const val = isScVal(raw) ? scValToNative(raw) : raw;
  if (val === 1 || val === 1n || val === 'Active') return 'Active';
  if (val === 2 || val === 2n || val === 'Settled') return 'Settled';
  if (val === 3 || val === 3n || val === 'Cancelled') return 'Cancelled';
  if (val === 4 || val === 4n || val === 'Expired') return 'Expired';
  if (Array.isArray(val) && val.length === 1) {
    if (val[0] === 'Active') return 'Active';
    if (val[0] === 'Settled') return 'Settled';
    if (val[0] === 'Cancelled') return 'Cancelled';
    if (val[0] === 'Expired') return 'Expired';
  }
  throw codecError(`Invalid MandateStatus value from contract.`, `got=${String(val)}`);
}

// --- Domain Struct Encoders ---

export function encodeContractConfig(config: ContractConfig): xdr.ScVal {
  return sortedStructMap([
    ['issuer', addressToScVal(config.issuer, 'issuer')],
    ['allowed_asset', addressToScVal(config.allowedAsset, 'allowedAsset')],
    ['schema_version', u32ToScVal(config.schemaVersion, 'schemaVersion')],
  ]);
}

export function encodePendingMerchantRegistration(
  pending: PendingMerchantRegistration,
): xdr.ScVal {
  return sortedStructMap([
    ['merchant_id', bytes32HexToScVal(pending.merchantId, 'merchantId')],
    ['admin', addressToScVal(pending.admin, 'admin')],
    ['initial_recipient', addressToScVal(pending.initialRecipient, 'initialRecipient')],
    ['identity_digest', bytes32HexToScVal(pending.identityDigest, 'identityDigest')],
    ['proposed_by', addressToScVal(pending.proposedBy, 'proposedBy')],
    ['created_ledger', u32ToScVal(pending.createdLedger, 'createdLedger')],
  ]);
}

export function encodeMerchant(merchant: Merchant): xdr.ScVal {
  return sortedStructMap([
    ['merchant_id', bytes32HexToScVal(merchant.merchantId, 'merchantId')],
    ['issuer', addressToScVal(merchant.issuer, 'issuer')],
    ['admin', addressToScVal(merchant.admin, 'admin')],
    ['identity_digest', bytes32HexToScVal(merchant.identityDigest, 'identityDigest')],
    ['active_recipient', addressToScVal(merchant.activeRecipient, 'activeRecipient')],
    ['route_version', u32ToScVal(merchant.routeVersion, 'routeVersion')],
    ['status', encodeMerchantStatus(merchant.status)],
    ['created_ledger', u32ToScVal(merchant.createdLedger, 'createdLedger')],
    ['updated_ledger', u32ToScVal(merchant.updatedLedger, 'updatedLedger')],
  ]);
}

export function encodeRouteProposal(proposal: RouteProposal): xdr.ScVal {
  return sortedStructMap([
    ['merchant_id', bytes32HexToScVal(proposal.merchantId, 'merchantId')],
    ['proposed_recipient', addressToScVal(proposal.proposedRecipient, 'proposedRecipient')],
    ['proposal_nonce', u64ToScVal(proposal.proposalNonce, 'proposalNonce')],
    ['proposed_by', addressToScVal(proposal.proposedBy, 'proposedBy')],
    ['created_ledger', u32ToScVal(proposal.createdLedger, 'createdLedger')],
  ]);
}

export function encodeMandate(mandate: Mandate): xdr.ScVal {
  return sortedStructMap([
    ['mandate_id', bytes32HexToScVal(mandate.mandateId, 'mandateId')],
    ['buyer', addressToScVal(mandate.buyer, 'buyer')],
    ['merchant_id', bytes32HexToScVal(mandate.merchantId, 'merchantId')],
    ['invoice_key', bytes32HexToScVal(mandate.invoiceKey, 'invoiceKey')],
    ['invoice_digest', bytes32HexToScVal(mandate.invoiceDigest, 'invoiceDigest')],
    ['asset', addressToScVal(mandate.asset, 'asset')],
    ['amount_atomic', i128ToScVal(mandate.amountAtomic, 'amountAtomic')],
    ['recipient', addressToScVal(mandate.recipient, 'recipient')],
    ['route_version', u32ToScVal(mandate.routeVersion, 'routeVersion')],
    ['expires_at', u64ToScVal(mandate.expiresAt, 'expiresAt')],
    ['created_ledger', u32ToScVal(mandate.createdLedger, 'createdLedger')],
    ['created_at', u64ToScVal(mandate.createdAt, 'createdAt')],
    ['status', encodeMandateStatus(mandate.status)],
    [
      'settled_ledger',
      mandate.settledLedger === null
        ? xdr.ScVal.scvVoid()
        : u32ToScVal(mandate.settledLedger, 'settledLedger'),
    ],
    [
      'settled_at',
      mandate.settledAt === null
        ? xdr.ScVal.scvVoid()
        : u64ToScVal(mandate.settledAt, 'settledAt'),
    ],
  ]);
}

export function encodeInvoiceIndex(index: InvoiceIndex): xdr.ScVal {
  return sortedStructMap([
    ['buyer', addressToScVal(index.buyer, 'buyer')],
    ['merchant_id', bytes32HexToScVal(index.merchantId, 'merchantId')],
    ['invoice_key', bytes32HexToScVal(index.invoiceKey, 'invoiceKey')],
    [
      'active_mandate',
      index.activeMandate === null
        ? xdr.ScVal.scvVoid()
        : bytes32HexToScVal(index.activeMandate, 'activeMandate'),
    ],
    [
      'settled_mandate',
      index.settledMandate === null
        ? xdr.ScVal.scvVoid()
        : bytes32HexToScVal(index.settledMandate, 'settledMandate'),
    ],
    ['revision', u32ToScVal(index.revision, 'revision')],
  ]);
}

export function encodeSettlementReceipt(receipt: SettlementReceipt): xdr.ScVal {
  return sortedStructMap([
    ['mandate_id', bytes32HexToScVal(receipt.mandateId, 'mandateId')],
    ['merchant_id', bytes32HexToScVal(receipt.merchantId, 'merchantId')],
    ['invoice_digest', bytes32HexToScVal(receipt.invoiceDigest, 'invoiceDigest')],
    ['buyer', addressToScVal(receipt.buyer, 'buyer')],
    ['recipient', addressToScVal(receipt.recipient, 'recipient')],
    ['route_version', u32ToScVal(receipt.routeVersion, 'routeVersion')],
    ['asset', addressToScVal(receipt.asset, 'asset')],
    ['amount_atomic', i128ToScVal(receipt.amountAtomic, 'amountAtomic')],
    ['settled_ledger', u32ToScVal(receipt.settledLedger, 'settledLedger')],
    ['settled_at', u64ToScVal(receipt.settledAt, 'settledAt')],
    ['issuer', addressToScVal(receipt.issuer, 'issuer')],
    [
      'identity_digest_snapshot',
      bytes32HexToScVal(receipt.identityDigestSnapshot, 'identityDigestSnapshot'),
    ],
  ]);
}

// --- Domain Struct Decoders ---

export function decodeU32(val: xdr.ScVal, fieldName = 'u32'): number {
  return decodeU32Field(scValToNative(val), fieldName);
}

export function decodeI128String(val: xdr.ScVal, fieldName = 'i128'): string {
  return decodeBigIntStringField(scValToNative(val), fieldName);
}

export function decodeBytes32Hex(val: xdr.ScVal, fieldName = 'bytes32'): string {
  return scValToBytes32Hex(val, fieldName);
}

export function decodeContractConfig(val: xdr.ScVal): ContractConfig {
  const m = asRecord(val, 'Config');
  return {
    issuer: decodeAddressField(m.issuer, 'Config.issuer'),
    allowedAsset: decodeAddressField(m.allowed_asset, 'Config.allowed_asset'),
    schemaVersion: decodeU32Field(m.schema_version, 'Config.schema_version'),
  };
}

export function decodePendingMerchantRegistration(val: xdr.ScVal): PendingMerchantRegistration {
  const m = asRecord(val, 'PendingMerchantRegistration');
  return {
    merchantId: scValToBytes32Hex(m.merchant_id, 'PendingMerchantRegistration.merchant_id'),
    admin: decodeAddressField(m.admin, 'PendingMerchantRegistration.admin'),
    initialRecipient: decodeAddressField(
      m.initial_recipient,
      'PendingMerchantRegistration.initial_recipient',
    ),
    identityDigest: scValToBytes32Hex(
      m.identity_digest,
      'PendingMerchantRegistration.identity_digest',
    ),
    proposedBy: decodeAddressField(m.proposed_by, 'PendingMerchantRegistration.proposed_by'),
    createdLedger: decodeU32Field(m.created_ledger, 'PendingMerchantRegistration.created_ledger'),
  };
}

export function decodeOptionalPendingMerchantRegistration(
  val: xdr.ScVal | undefined,
): PendingMerchantRegistration | null {
  if (!val || isVoidScVal(val)) return null;
  return decodePendingMerchantRegistration(val);
}

export function decodeMerchant(val: xdr.ScVal): Merchant {
  const m = asRecord(val, 'Merchant');
  return {
    merchantId: scValToBytes32Hex(m.merchant_id, 'Merchant.merchant_id'),
    issuer: decodeAddressField(m.issuer, 'Merchant.issuer'),
    admin: decodeAddressField(m.admin, 'Merchant.admin'),
    identityDigest: scValToBytes32Hex(m.identity_digest, 'Merchant.identity_digest'),
    activeRecipient: decodeAddressField(m.active_recipient, 'Merchant.active_recipient'),
    routeVersion: decodeU32Field(m.route_version, 'Merchant.route_version'),
    status: decodeMerchantStatus(m.status),
    createdLedger: decodeU32Field(m.created_ledger, 'Merchant.created_ledger'),
    updatedLedger: decodeU32Field(m.updated_ledger, 'Merchant.updated_ledger'),
  };
}

export function decodeRouteProposal(val: xdr.ScVal): RouteProposal {
  const m = asRecord(val, 'RouteProposal');
  return {
    merchantId: scValToBytes32Hex(m.merchant_id, 'RouteProposal.merchant_id'),
    proposedRecipient: decodeAddressField(
      m.proposed_recipient,
      'RouteProposal.proposed_recipient',
    ),
    proposalNonce: decodeBigIntStringField(m.proposal_nonce, 'RouteProposal.proposal_nonce'),
    proposedBy: decodeAddressField(m.proposed_by, 'RouteProposal.proposed_by'),
    createdLedger: decodeU32Field(m.created_ledger, 'RouteProposal.created_ledger'),
  };
}

export function decodeOptionalRouteProposal(val: xdr.ScVal | undefined): RouteProposal | null {
  if (!val || isVoidScVal(val)) return null;
  return decodeRouteProposal(val);
}

export function decodeMandate(val: xdr.ScVal): Mandate {
  const m = asRecord(val, 'Mandate');
  return {
    mandateId: scValToBytes32Hex(m.mandate_id, 'Mandate.mandate_id'),
    buyer: decodeAddressField(m.buyer, 'Mandate.buyer'),
    merchantId: scValToBytes32Hex(m.merchant_id, 'Mandate.merchant_id'),
    invoiceKey: scValToBytes32Hex(m.invoice_key, 'Mandate.invoice_key'),
    invoiceDigest: scValToBytes32Hex(m.invoice_digest, 'Mandate.invoice_digest'),
    asset: decodeAddressField(m.asset, 'Mandate.asset'),
    amountAtomic: decodeBigIntStringField(m.amount_atomic, 'Mandate.amount_atomic'),
    recipient: decodeAddressField(m.recipient, 'Mandate.recipient'),
    routeVersion: decodeU32Field(m.route_version, 'Mandate.route_version'),
    expiresAt: decodeU64NumberField(m.expires_at, 'Mandate.expires_at'),
    createdLedger: decodeU32Field(m.created_ledger, 'Mandate.created_ledger'),
    createdAt: decodeU64NumberField(m.created_at, 'Mandate.created_at'),
    status: decodeMandateStatus(m.status),
    settledLedger: decodeOptionalU32Field(m.settled_ledger, 'Mandate.settled_ledger'),
    settledAt: decodeOptionalU64NumberField(m.settled_at, 'Mandate.settled_at'),
  };
}

export function decodeInvoiceIndex(val: xdr.ScVal): InvoiceIndex {
  const m = asRecord(val, 'InvoiceIndex');
  return {
    buyer: decodeAddressField(m.buyer, 'InvoiceIndex.buyer'),
    merchantId: scValToBytes32Hex(m.merchant_id, 'InvoiceIndex.merchant_id'),
    invoiceKey: scValToBytes32Hex(m.invoice_key, 'InvoiceIndex.invoice_key'),
    activeMandate: decodeOptionalBytes32Hex(m.active_mandate, 'InvoiceIndex.active_mandate'),
    settledMandate: decodeOptionalBytes32Hex(m.settled_mandate, 'InvoiceIndex.settled_mandate'),
    revision: decodeU32Field(m.revision, 'InvoiceIndex.revision'),
  };
}

export function decodeOptionalInvoiceIndex(val: xdr.ScVal | undefined): InvoiceIndex | null {
  if (!val || isVoidScVal(val)) return null;
  return decodeInvoiceIndex(val);
}

export function decodeSettlementReceipt(val: xdr.ScVal): SettlementReceipt {
  const m = asRecord(val, 'SettlementReceipt');
  return {
    mandateId: scValToBytes32Hex(m.mandate_id, 'SettlementReceipt.mandate_id'),
    merchantId: scValToBytes32Hex(m.merchant_id, 'SettlementReceipt.merchant_id'),
    invoiceDigest: scValToBytes32Hex(m.invoice_digest, 'SettlementReceipt.invoice_digest'),
    buyer: decodeAddressField(m.buyer, 'SettlementReceipt.buyer'),
    recipient: decodeAddressField(m.recipient, 'SettlementReceipt.recipient'),
    routeVersion: decodeU32Field(m.route_version, 'SettlementReceipt.route_version'),
    asset: decodeAddressField(m.asset, 'SettlementReceipt.asset'),
    amountAtomic: decodeBigIntStringField(m.amount_atomic, 'SettlementReceipt.amount_atomic'),
    settledLedger: decodeU32Field(m.settled_ledger, 'SettlementReceipt.settled_ledger'),
    settledAt: decodeU64NumberField(m.settled_at, 'SettlementReceipt.settled_at'),
    issuer: decodeAddressField(m.issuer, 'SettlementReceipt.issuer'),
    identityDigestSnapshot: scValToBytes32Hex(
      m.identity_digest_snapshot,
      'SettlementReceipt.identity_digest_snapshot',
    ),
  };
}

export const INVOICE_KEY_DOMAIN = 'routeseal.invoice-key.v1' as const;
export const INVOICE_DIGEST_SCHEMA = 'routeseal.invoice-digest.v1' as const;
export const MAX_SUPPLIER_INVOICE_ID_BYTES = 128 as const;

export type InvoiceValidationErrorCode =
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

export class InvoiceValidationError extends Error {
  readonly code: InvoiceValidationErrorCode;
  readonly field?: string;

  constructor(code: InvoiceValidationErrorCode, message: string, field?: string) {
    super(message);
    this.name = 'InvoiceValidationError';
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
  schema?: typeof INVOICE_DIGEST_SCHEMA;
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

export interface InvoiceKeyResult {
  normalizedSupplierInvoiceId: string;
  preimage: Uint8Array<ArrayBuffer>;
  preimageHex: string;
  invoiceKey: Uint8Array<ArrayBuffer>;
  invoiceKeyHex: string;
}

export interface InvoiceDigestResult {
  payload: CanonicalInvoiceDigestPayload;
  canonicalJcsUtf8: string;
  invoiceDigest: Uint8Array<ArrayBuffer>;
  invoiceDigestHex: string;
}

export interface InvoiceCommitmentsResult extends InvoiceKeyResult, InvoiceDigestResult {}

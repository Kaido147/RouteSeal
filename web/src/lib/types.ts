export type MerchantStatus = 'Active' | 'Revoked';

export type MandateStatus = 'Active' | 'Settled' | 'Cancelled' | 'Expired';

/** Derived UI status including O(1) on-chain Stale & Blocked conditions (PRD §6.3, §11.2). */
export type DerivedMandateStatus =
  | 'Active'
  | 'Stale'
  | 'Blocked'
  | 'Expired'
  | 'Settled'
  | 'Cancelled';

export interface ContractConfig {
  issuer: string;
  allowedAsset: string;
  schemaVersion: number;
}

export interface PendingMerchantRegistration {
  merchantId: string;
  admin: string;
  initialRecipient: string;
  identityDigest: string;
  proposedBy: string;
  createdLedger: number;
}

export interface Merchant {
  merchantId: string;
  issuer: string;
  admin: string;
  identityDigest: string;
  activeRecipient: string;
  routeVersion: number;
  status: MerchantStatus;
  createdLedger: number;
  updatedLedger: number;
}

export interface RouteProposal {
  merchantId: string;
  proposedRecipient: string;
  proposalNonce: string; // u64 decimal string
  proposedBy: string;
  createdLedger: number;
}

export interface Mandate {
  mandateId: string;
  buyer: string;
  merchantId: string;
  invoiceKey: string;
  invoiceDigest: string;
  asset: string;
  amountAtomic: string; // i128 base-10 string
  recipient: string;
  routeVersion: number;
  expiresAt: number; // Unix seconds
  createdLedger: number;
  createdAt: number;
  status: MandateStatus;
  settledLedger: number | null;
  settledAt: number | null;
}

export interface InvoiceIndex {
  buyer: string;
  merchantId: string;
  invoiceKey: string;
  activeMandate: string | null;
  settledMandate: string | null;
  revision: number;
}

export interface SettlementReceipt {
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

/** Off-chain payment request payload carried via URL fragment /pay/:requestId#p=<base64url> (DEC-10). */
export interface PaymentRequestPayload {
  schema: 'routeseal.payment-request.v1';
  merchantId: string;
  supplierInvoiceId: string;
  buyer: string;
  claimedRecipient: string;
  claimedRouteVersion: number;
  assetContractId: string;
  amountAtomic: string;
  expiresAt: number;
  memo?: string;
}

export type ErrorLayer =
  | 'api'
  | 'contract-error'
  | 'host-auth'
  | 'sac-transfer'
  | 'rpc-storage'
  | 'wallet'
  | 'validation'
  | 'unknown';

export interface PreSignTokenTransferSummary {
  assetContractId: string;
  from: string;
  to: string;
  amountAtomic: string;
}

export type PreSignFundsDisclosure = 'No funds reserved' | 'Transfers tokens now';

export interface PreSignAuthSummary {
  method: string;
  contractId: string;
  signer: string;
  movesFunds: boolean;
  disclosure: PreSignFundsDisclosure;
  tokenTransfer?: PreSignTokenTransferSummary;
  subInvocationCount: number;
}

export interface ArchivalRestoreDetail {
  method: string;
  minResourceFee: string;
  transactionDataXdr?: string;
  simulationRestore?: unknown;
  message: string;
}

export interface ArchivalNotice {
  archived: true;
  method: string;
  minResourceFee: string | null;
  message: string;
  recoveryHint: string;
}

export interface RouteSealUiError {
  layer: ErrorLayer;
  prdCode: string;
  contractErrorCode?: number;
  title: string;
  message: string;
  recommendedAction: string;
  technicalDetails?: string;
  archivalRestoreRequired?: ArchivalRestoreDetail;
}

export interface TxSubmissionResult<T = unknown> {
  txHash: string;
  ledger: number;
  status: 'SUCCESS';
  returnValue: T;
}

export type VerificationVerdict = 'VERIFIED' | 'FAILED' | 'PENDING' | 'UNVERIFIABLE';

export type TxEvidenceSource =
  | 'rpc-events'
  | 'horizon-ledger'
  | 'url-param-cross-verified'
  | 'unavailable';

export interface VerificationCheckItem {
  id: string;
  label: string;
  status: 'pass' | 'fail' | 'warn' | 'na';
  detail: string;
}

export interface VerificationResult {
  verdict: VerificationVerdict;
  summary: string;
  mandateId: string;
  contractId: string;
  networkPassphrase: string;
  derivedStatus: DerivedMandateStatus | null;
  config: ContractConfig | null;
  mandate: Mandate | null;
  merchant: Merchant | null;
  receipt: SettlementReceipt | null;
  invoiceIndex: InvoiceIndex | null;
  txHash: string | null;
  txSource: TxEvidenceSource;
  txConfirmedLedger: number | null;
  explorerTxUrl: string | null;
  explorerContractUrl: string;
  rpcRetentionNotice: string | null;
  archivalNotice?: ArchivalNotice | null;
  recomputedInvoiceKey: string | null;
  recomputedInvoiceDigest: string | null;
  commitmentMatched: boolean | null;
  checks: VerificationCheckItem[];
  error: RouteSealUiError | null;
}

export function deriveMandateStatus(
  mandate: Mandate,
  merchant: Merchant | null,
  nowUnixSecs: number = Math.floor(Date.now() / 1000),
): DerivedMandateStatus {
  if (mandate.status === 'Settled') return 'Settled';
  if (mandate.status === 'Cancelled') return 'Cancelled';
  if (mandate.status === 'Expired') return 'Expired';
  if (merchant && merchant.status === 'Revoked') return 'Blocked';
  if (merchant && merchant.routeVersion !== mandate.routeVersion) return 'Stale';
  if (nowUnixSecs >= mandate.expiresAt) return 'Expired';
  return 'Active';
}

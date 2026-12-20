import { PaymentSteps } from '../components/PaymentSteps';
import { Button } from '../components/Button';
import { AddressChip } from '../components/AddressChip';
import { Card, Fact } from '../components/Card';
import { SectionHeader } from '../components/SectionHeader';
import { WalletPanel } from '../components/WalletPanel';
import { routeMatches } from '../components/guards';
import { useNow } from '../components/useNow';
import { useEffect, useId, useMemo, useState, type FormEvent } from 'react';
import { ErrorAlert } from '../components/ErrorAlert.tsx';
import { StatusBadge } from '../components/StatusBadge.tsx';
import { DEFAULT_ASSET_DECIMALS, formatAtomicToDecimal } from '../lib/amount/index.ts';
import { ApiClientError } from '../lib/api/client.ts';
import type {
  PublicPaymentRequest,
  RouteSealApiClient,
  SyncTxRequest,
  SyncTxResult,
} from '../lib/api/types.ts';
import { getAppConfig } from '../lib/config.ts';
import { createRouteSealClient } from '../lib/contract/index.ts';
import { mapRouteSealError } from '../lib/errors/index.ts';
import { computeInvoiceCommitments } from '../lib/invoice/index.ts';
import { decodePaymentRequestFragment, parsePaymentRequestJson } from '../lib/request/index.ts';
import type {
  ContractConfig,
  Merchant,
  PaymentRequestPayload,
  PreSignAuthSummary,
  RouteSealUiError,
} from '../lib/types.ts';
import type { WalletAdapter, WalletSession } from '../lib/wallet/index.ts';

export interface PayRequestPageProps {
  requestId: string;
  initialFragment?: string;
  walletSession: WalletSession | null;
  walletAdapter: WalletAdapter | null;
  onConnectWallet: () => void;
  onNavigate: (path: string) => void;
  apiClient?: RouteSealApiClient;
}

export interface NormalizedPayReview {
  source: 'fragment' | 'hosted';
  merchantId: string;
  supplierInvoiceId: string;
  buyer: string;
  claimedRecipient: string;
  claimedRouteVersion: number | null;
  assetContractId: string;
  amountAtomic: string;
  expiresAt: number;
  memo?: string;
  supplierBusinessName?: string;
  hostedStatus?: PublicPaymentRequest['status'];
  hostedMandateIdHex?: string | null;
  hostedInvoiceKeyHex?: string;
  hostedInvoiceDigestHex?: string;
  fragmentPayload?: PaymentRequestPayload;
}

const MANDATE_REQUEST_STORAGE_PREFIX = 'routeseal.mandateRequestId.';

function readStringField(obj: Record<string, unknown>, camelKey: string, snakeKey: string): string {
  const value = obj[camelKey] ?? obj[snakeKey];
  return typeof value === 'string' ? value : '';
}

function readNullableStringField(
  obj: Record<string, unknown>,
  camelKey: string,
  snakeKey: string,
): string | null {
  const value = obj[camelKey] ?? obj[snakeKey];
  return typeof value === 'string' && value.length > 0 ? value : null;
}

/**
 * Normalizes public payment request payloads from either camelCase (`RouteSealApiClient` / dev fixtures)
 * or snake_case (raw Worker JSON) into a single `PublicPaymentRequest` shape (`HACK-04`).
 */
export function normalizePublicPayRequest(
  raw: PublicPaymentRequest | Record<string, unknown>,
): PublicPaymentRequest {
  const rec = raw as unknown as Record<string, unknown>;
  const rawExpires = rec.expiresAt ?? rec.expires_at;
  const expiresAt = typeof rawExpires === 'number' ? rawExpires : Number(rawExpires ?? 0);
  const rawStatus = readStringField(rec, 'status', 'status') || 'sent';

  return {
    requestId: readStringField(rec, 'requestId', 'request_id'),
    merchantIdHex: readStringField(rec, 'merchantIdHex', 'merchant_id_hex').toLowerCase(),
    supplierBusinessName: readStringField(rec, 'supplierBusinessName', 'supplier_business_name'),
    supplierInvoiceId: readStringField(rec, 'supplierInvoiceId', 'supplier_invoice_id'),
    invoiceKeyHex: readStringField(rec, 'invoiceKeyHex', 'invoice_key_hex').toLowerCase(),
    invoiceDigestHex: readStringField(rec, 'invoiceDigestHex', 'invoice_digest_hex').toLowerCase(),
    buyerAddress: readStringField(rec, 'buyerAddress', 'buyer_address'),
    expectedRecipient: readStringField(rec, 'expectedRecipient', 'expected_recipient'),
    assetContract: readStringField(rec, 'assetContract', 'asset_contract'),
    amountAtomic: String(rec.amountAtomic ?? rec.amount_atomic ?? ''),
    memo: readNullableStringField(rec, 'memo', 'memo'),
    expiresAt,
    status: rawStatus as PublicPaymentRequest['status'],
    mandateIdHex: readNullableStringField(rec, 'mandateIdHex', 'mandate_id_hex'),
  };
}

export function payloadToReviewModel(payload: PaymentRequestPayload): NormalizedPayReview {
  return {
    source: 'fragment',
    merchantId: payload.merchantId,
    supplierInvoiceId: payload.supplierInvoiceId,
    buyer: payload.buyer,
    claimedRecipient: payload.claimedRecipient,
    claimedRouteVersion: payload.claimedRouteVersion,
    assetContractId: payload.assetContractId,
    amountAtomic: payload.amountAtomic,
    expiresAt: payload.expiresAt,
    memo: payload.memo,
    fragmentPayload: payload,
  };
}

export function hostedRequestToReviewModel(hosted: PublicPaymentRequest): NormalizedPayReview {
  return {
    source: 'hosted',
    merchantId: hosted.merchantIdHex,
    supplierInvoiceId: hosted.supplierInvoiceId,
    buyer: hosted.buyerAddress,
    claimedRecipient: hosted.expectedRecipient,
    claimedRouteVersion: null,
    assetContractId: hosted.assetContract,
    amountAtomic: hosted.amountAtomic,
    expiresAt: hosted.expiresAt,
    memo: hosted.memo ?? undefined,
    supplierBusinessName: hosted.supplierBusinessName || undefined,
    hostedStatus: hosted.status,
    hostedMandateIdHex: hosted.mandateIdHex,
    hostedInvoiceKeyHex: hosted.invoiceKeyHex || undefined,
    hostedInvoiceDigestHex: hosted.invoiceDigestHex || undefined,
  };
}

/**
 * Evaluates live on-chain verification guards for both stateless `#p=` and hosted `/pay/:requestId` requests.
 */
export function evaluatePayRequestSecurity(params: {
  review: NormalizedPayReview | null;
  merchant: Merchant | null;
  contractConfig: ContractConfig | null;
  commitments: { invoiceKeyHex: string; invoiceDigestHex: string } | null;
  allowedAssetContractId: string;
  isLocalPreview: boolean;
}): {
  recipientTampered: boolean;
  routeVersionMismatch: boolean;
  hostedCommitmentMismatch: boolean;
  isMerchantRevoked: boolean;
  isAssetMismatch: boolean;
  isHostedClosed: boolean;
  routeVerified: boolean;
} {
  const { review, merchant, contractConfig, commitments, allowedAssetContractId, isLocalPreview } =
    params;

  const recipientTampered =
    Boolean(review && merchant) && review?.claimedRecipient !== merchant?.activeRecipient;

  const routeVersionMismatch =
    Boolean(review && merchant && review.claimedRouteVersion !== null) &&
    review?.claimedRouteVersion !== merchant?.routeVersion;

  const hostedCommitmentMismatch = Boolean(
    review?.source === 'hosted' &&
    !isLocalPreview &&
    commitments &&
    ((review.hostedInvoiceKeyHex &&
      review.hostedInvoiceKeyHex.toLowerCase() !== commitments.invoiceKeyHex.toLowerCase()) ||
      (review.hostedInvoiceDigestHex &&
        review.hostedInvoiceDigestHex.toLowerCase() !==
          commitments.invoiceDigestHex.toLowerCase())),
  );

  const isMerchantRevoked = merchant?.status === 'Revoked';

  const isAssetMismatch =
    Boolean(review && contractConfig) && review?.assetContractId !== contractConfig?.allowedAsset;

  const isHostedClosed = Boolean(
    review?.source === 'hosted' &&
    (review.hostedStatus === 'cancelled' ||
      review.hostedStatus === 'expired' ||
      review.hostedStatus === 'settled'),
  );

  const expectedAsset = review?.assetContractId === allowedAssetContractId;

  const fragmentRouteOk =
    review?.source === 'fragment' && review.fragmentPayload
      ? routeMatches(review.fragmentPayload, merchant)
      : true;

  const hostedRouteOk =
    review?.source === 'hosted'
      ? Boolean(
          merchant &&
          merchant.status === 'Active' &&
          merchant.merchantId === review.merchantId &&
          merchant.activeRecipient === review.claimedRecipient &&
          !hostedCommitmentMismatch &&
          !isHostedClosed,
        )
      : true;

  const routeVerified = Boolean(
    review &&
    merchant &&
    expectedAsset &&
    !isMerchantRevoked &&
    !recipientTampered &&
    !routeVersionMismatch &&
    !isAssetMismatch &&
    fragmentRouteOk &&
    hostedRouteOk,
  );

  return {
    recipientTampered,
    routeVersionMismatch,
    hostedCommitmentMismatch,
    isMerchantRevoked,
    isAssetMismatch,
    isHostedClosed,
    routeVerified,
  };
}

/**
 * Non-blocking post-tx RPC sync helper so sync errors never hide a confirmed on-chain transaction.
 */
export async function syncTransactionNonBlocking(
  apiClient: RouteSealApiClient | undefined,
  input: SyncTxRequest,
): Promise<SyncTxResult | null> {
  if (!apiClient) return null;
  try {
    return await apiClient.syncTx(input);
  } catch {
    return null;
  }
}

function rememberMandateRequestId(mandateId: string, requestId: string): void {
  if (!mandateId || !requestId || typeof window === 'undefined') return;
  try {
    window.sessionStorage.setItem(`${MANDATE_REQUEST_STORAGE_PREFIX}${mandateId}`, requestId);
  } catch {
    // Ignore storage unavailability in private/SSR contexts
  }
}

function mapHostedFetchError(err: unknown, requestId: string): RouteSealUiError {
  if (err instanceof ApiClientError && err.status === 404) {
    return {
      layer: 'validation',
      prdCode: 'ERR_REQUEST_NOT_FOUND',
      title: 'Payment Request Unavailable',
      message: `No published payment request was found for "${requestId}". Draft invoices are private until sent.`,
      recommendedAction:
        'Ask the supplier to send the invoice or paste a stateless #p= payment request link below.',
      technicalDetails: `${err.code} (HTTP ${err.status}): ${err.message}`,
    };
  }
  return {
    layer: 'rpc-storage',
    prdCode: 'ERR_HOSTED_REQUEST_UNAVAILABLE',
    title: 'Could Not Load Hosted Payment Request',
    message:
      err instanceof Error
        ? err.message
        : 'Unable to load the hosted payment request from the workspace API.',
    recommendedAction:
      'Refresh the page to retry, or paste the supplier’s #p= payment request link or JSON below.',
    technicalDetails: err instanceof Error ? err.message : String(err),
  };
}

function resolveRawHash(initialFragment: string): string {
  return initialFragment || (typeof window !== 'undefined' ? window.location.hash : '');
}

function hasFragmentPayload(rawHash: string): boolean {
  const trimmed = rawHash.trim();
  return trimmed.length > 0 && trimmed !== '#';
}

function decodeInitialState(initialFragment: string): {
  review: NormalizedPayReview | null;
  decodeError: RouteSealUiError | null;
  hasFragment: boolean;
} {
  const rawHash = resolveRawHash(initialFragment);
  if (!hasFragmentPayload(rawHash)) {
    return { review: null, decodeError: null, hasFragment: false };
  }
  try {
    return {
      review: payloadToReviewModel(decodePaymentRequestFragment(rawHash)),
      decodeError: null,
      hasFragment: true,
    };
  } catch (err) {
    return { review: null, decodeError: mapRouteSealError(err), hasFragment: true };
  }
}

export function PayRequestPage({
  requestId,
  initialFragment = '',
  walletSession,
  walletAdapter,
  onConnectWallet,
  onNavigate,
  apiClient,
}: PayRequestPageProps) {
  const appConfig = useMemo(() => getAppConfig(), []);
  const client = useMemo(
    () => createRouteSealClient({ config: appConfig, wallet: walletAdapter }),
    [appConfig, walletAdapter],
  );

  const initialDecoded = useMemo(() => decodeInitialState(initialFragment), [initialFragment]);

  const [review, setReview] = useState<NormalizedPayReview | null>(initialDecoded.review);
  const [fallbackInput, setFallbackInput] = useState<string>('');
  const [decodeError, setDecodeError] = useState<RouteSealUiError | null>(
    initialDecoded.decodeError,
  );
  const [loadingHosted, setLoadingHosted] = useState<boolean>(false);
  const [hostedError, setHostedError] = useState<RouteSealUiError | null>(null);

  const [loadingChain, setLoadingChain] = useState<boolean>(false);
  const [chainError, setChainError] = useState<RouteSealUiError | null>(null);
  const [merchant, setMerchant] = useState<Merchant | null>(null);
  const [contractConfig, setContractConfig] = useState<ContractConfig | null>(null);
  const [assetDecimals, setAssetDecimals] = useState<number>(DEFAULT_ASSET_DECIMALS);
  const [commitments, setCommitments] = useState<{
    invoiceKeyHex: string;
    invoiceDigestHex: string;
  } | null>(null);

  const [creating, setCreating] = useState<boolean>(false);
  const [createError, setCreateError] = useState<RouteSealUiError | null>(null);
  const [verifiedAuthSummary, setVerifiedAuthSummary] = useState<PreSignAuthSummary | null>(null);
  const [refreshNonce, setRefreshNonce] = useState<number>(0);
  const fallbackInputId = useId();

  // Fetch hosted read-only payment request when NO `#p=` fragment is present (HACK-04).
  useEffect(() => {
    const cleanId = requestId.trim();
    if (initialDecoded.hasFragment || !cleanId || !apiClient) {
      return;
    }

    let active = true;
    setLoadingHosted(true);
    setHostedError(null);
    setDecodeError(null);

    void (async () => {
      try {
        const rawHosted = await apiClient.getPublicPayRequest(cleanId);
        if (!active) return;
        const normalized = normalizePublicPayRequest(rawHosted);
        setReview(hostedRequestToReviewModel(normalized));
      } catch (err) {
        if (!active) return;
        setReview(null);
        setHostedError(mapHostedFetchError(err, cleanId));
      } finally {
        if (active) setLoadingHosted(false);
      }
    })();

    return () => {
      active = false;
    };
  }, [requestId, initialDecoded.hasFragment, apiClient, refreshNonce]);

  // CRITICAL SECURITY INVARIANT: Always run live browser RPC verification against
  // RouteSealContract `get_merchant(merchant_id)` for BOTH `#p=` and hosted requests.
  useEffect(() => {
    let current = true;
    const verifyReviewOnChain = async (target: NormalizedPayReview) => {
      setLoadingChain(true);
      setChainError(null);
      setCreateError(null);
      setVerifiedAuthSummary(null);
      setMerchant(null);
      setContractConfig(null);
      setCommitments(null);
      try {
        const [m, cfg, decimals] = await Promise.all([
          client.getMerchant(target.merchantId),
          client.getConfig(),
          client.getAssetDecimals({ verifyAgainstConfig: true }),
        ]);
        if (!current) return;
        setMerchant(m);
        setContractConfig(cfg);
        setAssetDecimals(decimals);

        const targetRecipient = m ? m.activeRecipient : target.claimedRecipient;
        const targetRouteVersion = m ? m.routeVersion : (target.claimedRouteVersion ?? 1);
        const computed = await computeInvoiceCommitments({
          network: appConfig.networkPassphrase,
          contractId: appConfig.contractId,
          assetContractId: target.assetContractId,
          buyer: target.buyer,
          recipient: targetRecipient,
          merchantId: target.merchantId,
          supplierInvoiceId: target.supplierInvoiceId,
          amountAtomic: target.amountAtomic,
          routeVersion: targetRouteVersion,
          expiresAt: target.expiresAt,
        });
        if (!current) return;
        setCommitments({
          invoiceKeyHex: computed.invoiceKeyHex,
          invoiceDigestHex: computed.invoiceDigestHex,
        });
      } catch (err) {
        if (current) setChainError(mapRouteSealError(err));
      } finally {
        if (current) setLoadingChain(false);
      }
    };
    if (review) void verifyReviewOnChain(review);
    return () => {
      current = false;
    };
  }, [review, appConfig, client, refreshNonce]);

  const handleFallbackDecode = (e: FormEvent) => {
    e.preventDefault();
    const raw = fallbackInput.trim();
    if (!raw) return;
    try {
      const decoded = raw.startsWith('{')
        ? parsePaymentRequestJson(raw)
        : decodePaymentRequestFragment(raw);
      setReview(payloadToReviewModel(decoded));
      setDecodeError(null);
      setHostedError(null);
      setMerchant(null);
      setCommitments(null);
      setContractConfig(null);
      setVerifiedAuthSummary(null);
    } catch (err) {
      setReview(null);
      setDecodeError(mapRouteSealError(err));
    }
  };

  const security = useMemo(
    () =>
      evaluatePayRequestSecurity({
        review,
        merchant,
        contractConfig,
        commitments,
        allowedAssetContractId: appConfig.allowedAssetContractId,
        isLocalPreview: Boolean(apiClient?.isLocalPreview),
      }),
    [
      review,
      merchant,
      contractConfig,
      commitments,
      appConfig.allowedAssetContractId,
      apiClient?.isLocalPreview,
    ],
  );

  const isBuyerMismatch =
    Boolean(walletSession && review) && walletSession?.address !== review?.buyer;

  const now = useNow();
  const isExpired = Boolean(review) && (review?.expiresAt ?? 0) <= now;

  const canCreateMandate =
    Boolean(
      walletSession &&
      review &&
      merchant &&
      commitments &&
      contractConfig &&
      !loadingHosted &&
      !loadingChain &&
      !chainError &&
      createError?.layer !== 'rpc-storage' &&
      security.routeVerified &&
      !isBuyerMismatch &&
      !isExpired,
    ) && !creating;

  const handleCreateMandate = async () => {
    if (!walletSession) {
      onConnectWallet();
      return;
    }
    if (!review || !commitments || !canCreateMandate || review.expiresAt <= Date.now() / 1000)
      return;

    setCreateError(null);
    setCreating(true);
    try {
      const res = await client.createMandate({
        signerAddress: walletSession.address,
        buyer: review.buyer,
        merchantId: review.merchantId,
        invoiceKey: commitments.invoiceKeyHex,
        invoiceDigest: commitments.invoiceDigestHex,
        asset: review.assetContractId,
        amountAtomic: review.amountAtomic,
        expiresAt: review.expiresAt,
        onBeforeSign: (summary) => {
          setVerifiedAuthSummary(summary);
        },
      });
      const cleanRequestId = requestId.trim();
      if (cleanRequestId) {
        rememberMandateRequestId(res.returnValue, cleanRequestId);
      }
      await syncTransactionNonBlocking(apiClient, {
        txHash: res.txHash,
        ...(cleanRequestId ? { requestId: cleanRequestId } : {}),
        action: 'create_mandate',
      });
      onNavigate(`/mandates/${encodeURIComponent(res.returnValue)}`);
    } catch (err) {
      setCreateError(mapRouteSealError(err, { method: 'create_mandate' }));
    } finally {
      setCreating(false);
    }
  };

  const requestForm = (
    <form onSubmit={handleFallbackDecode} className="space-y-4">
      <label htmlFor={fallbackInputId}>Payment request link, fragment or JSON</label>
      <textarea
        rows={4}
        id={fallbackInputId}
        required
        disabled={creating}
        value={fallbackInput}
        aria-invalid={!!decodeError}
        aria-describedby={decodeError ? 'request-error' : undefined}
        onChange={(e) => setFallbackInput(e.target.value)}
      />
      <div id="request-error">
        <ErrorAlert error={decodeError} />
      </div>
      <Button type="submit" disabled={creating || !fallbackInput.trim()}>
        Review request
      </Button>
    </form>
  );

  const mismatch =
    security.recipientTampered ||
    security.routeVersionMismatch ||
    security.hostedCommitmentMismatch;
  const expectedAsset = review?.assetContractId === appConfig.allowedAssetContractId;
  const formattedAmount = review
    ? expectedAsset
      ? formatAtomicToDecimal(review.amountAtomic, assetDecimals) + ' RSDEMO'
      : review.amountAtomic + ' atomic units'
    : '';

  return (
    <div className="mx-auto max-w-[800px] space-y-5">
      <SectionHeader
        title="Review payment request"
        kicker="Buyer · Step 1 of 2"
        description="Compare the supplier’s instructions with the registered on-chain payout account. Approval records terms only — zero funds moved or reserved."
      />
      <PaymentSteps step={1} />
      {loadingHosted && (
        <Card>
          <p role="status">Loading hosted payment request…</p>
        </Card>
      )}
      <ErrorAlert error={hostedError} />
      {!review && !loadingHosted ? (
        <Card>{requestForm}</Card>
      ) : review ? (
        <>
          <Card className="checkout space-y-5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-2">
                <strong>
                  {security.isHostedClosed || isExpired ? 'Request closed' : 'Awaiting your approval'}
                </strong>
                <span className="rounded-full bg-slate-100 px-2.5 py-0.5 text-xs font-semibold text-secondary">
                  {review.source === 'hosted' ? 'Hosted payment request' : 'Stateless #p= link'}
                </span>
              </div>
              <code className="muted">{requestId}</code>
            </div>

            {review.supplierBusinessName && (
              <div className="notice space-y-1">
                <div className="flex flex-wrap items-center gap-2">
                  <strong className="text-ink">{review.supplierBusinessName}</strong>
                  <span className="rounded-full bg-warning-soft px-2.5 py-0.5 text-xs font-semibold text-warning">
                    Off-chain display name — verify on-chain route below
                  </span>
                </div>
                <p className="muted">
                  Business names from off-chain invoices are never authoritative. Always confirm the
                  live on-chain Verified Payout Account below.
                </p>
              </div>
            )}

            {review.hostedMandateIdHex && (
              <div className="notice space-y-2" role="status">
                <p>
                  This hosted request already has an on-chain mandate (
                  <code>{review.hostedStatus}</code>).
                </p>
                <div className="actions">
                  <Button
                    className="small outline-btn"
                    onClick={() =>
                      onNavigate(`/mandates/${encodeURIComponent(review.hostedMandateIdHex!)}`)
                    }
                  >
                    Open existing mandate
                  </Button>
                  {review.hostedStatus === 'settled' && (
                    <Button
                      className="small outline-btn"
                      onClick={() =>
                        onNavigate(`/verify/${encodeURIComponent(review.hostedMandateIdHex!)}`)
                      }
                    >
                      Verify settlement proof
                    </Button>
                  )}
                </div>
              </div>
            )}

            <div className="space-y-1 border-b border-line pb-5">
              <p className="amount">{formattedAmount}</p>
              <p className="muted">
                {expectedAsset ? 'Demo Token — Not USDC' : 'Unrecognized token'} · Stellar Testnet
              </p>
            </div>

            {isExpired && (
              <p role="alert" className="failure">
                Payment Request Expired. Ask for new instructions.
              </p>
            )}
            {security.isHostedClosed && (
              <p role="alert" className="failure">
                This hosted invoice is marked <strong>{review.hostedStatus}</strong> and cannot be
                approved again.
              </p>
            )}
            {loadingChain && <p role="status">Checking supplier, token and invoice commitments…</p>}
            <ErrorAlert error={chainError} />
            {!loadingChain && !merchant && !chainError && (
              <p className="warning">No verified merchant loaded. Approval is blocked.</p>
            )}

            {merchant && (
              <>
                <div className="flex flex-wrap items-center gap-3">
                  <h2>Demo supplier · {merchant.merchantId.slice(0, 8)}</h2>
                  <StatusBadge status={merchant.status} />
                  {merchant.status === 'Active' && (
                    <span className="rounded-full bg-success-soft px-2.5 py-0.5 text-xs font-semibold text-success">
                      Verified Payout Account v{merchant.routeVersion}
                    </span>
                  )}
                </div>
                <p className="muted">
                  Label derived from on-chain merchant ID. Demo issuer attestation does not verify
                  invoice legitimacy or delivery.
                </p>
                <dl className="facts">
                  <Fact label="Merchant ID">
                    <AddressChip value={review.merchantId} label="merchant ID" />
                  </Fact>
                  <Fact label="Demo issuer">
                    <AddressChip value={merchant.issuer} label="issuer" />
                  </Fact>
                </dl>
                {security.isMerchantRevoked && (
                  <p role="alert" className="failure">
                    Merchant authority revoked. Approval blocked.
                  </p>
                )}
                <div className="grid gap-3 sm:grid-cols-2">
                  <div className={mismatch ? 'failure' : 'notice'}>
                    <strong>
                      {review.claimedRouteVersion !== null
                        ? `Claimed · v${review.claimedRouteVersion}`
                        : 'Requested Payout Account'}
                    </strong>
                    <p>
                      <AddressChip value={review.claimedRecipient} label="claimed recipient" />
                    </p>
                  </div>
                  <div className="notice">
                    <strong>
                      {merchant.status === 'Active'
                        ? 'Verified Payout Account'
                        : 'Inactive payout account'}{' '}
                      v{merchant.routeVersion}
                    </strong>
                    <p>
                      <AddressChip value={merchant.activeRecipient} label="registered recipient" />
                    </p>
                  </div>
                </div>
                {mismatch ? (
                  <p role="alert" className="failure">
                    <strong>
                      Approval blocked. {security.recipientTampered ? 'Recipient differs. ' : ''}
                      {security.routeVersionMismatch ? 'Route version differs. ' : ''}
                      {security.hostedCommitmentMismatch
                        ? 'Invoice commitment or route version differs from on-chain state.'
                        : ''}
                    </strong>{' '}
                    No funds moved. Ask the supplier for updated instructions.
                  </p>
                ) : (
                  !security.isMerchantRevoked && (
                    <p className="success">
                      Recipient matches Verified Payout Account v{merchant.routeVersion} on Stellar
                      Testnet.
                    </p>
                  )
                )}
              </>
            )}

            {(security.isAssetMismatch || !expectedAsset) && (
              <p role="alert" className="failure">
                Token mismatch. Request a new link for the approved asset.
              </p>
            )}

            <dl className="facts">
              <Fact label="Invoice reference">{review.supplierInvoiceId}</Fact>
              {review.memo && <Fact label="Off-chain memo">{review.memo}</Fact>}
              <Fact label="Expires">{new Date(review.expiresAt * 1000).toUTCString()}</Fact>
              <Fact label="Buyer">
                <AddressChip value={review.buyer} label="buyer" />
              </Fact>
              {expectedAsset && (
                <Fact label="RSDEMO issuer">
                  <AddressChip value={appConfig.allowedAssetIssuer} label="asset issuer" />
                </Fact>
              )}
              <Fact label="Token contract">
                <AddressChip value={review.assetContractId} label="token contract" />
              </Fact>
              {commitments && (
                <>
                  <Fact label="Invoice digest · resolved route">
                    <AddressChip value={commitments.invoiceDigestHex} label="invoice digest" />
                  </Fact>
                  <Fact label="Invoice key">
                    <AddressChip compact value={commitments.invoiceKeyHex} label="invoice key" />
                  </Fact>
                </>
              )}
            </dl>

            <WalletPanel
              account={walletSession?.address}
              role="buyer"
              required={review.buyer}
              connect={onConnectWallet}
              busy={creating}
            />

            <div className="notice space-y-2" aria-label="Pre-sign authorization summary">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <strong className="text-ink">
                  Approve Payment Terms · Pre-Sign Authorization Summary
                </strong>
                <span className="rounded-full bg-peach px-2.5 py-0.5 text-xs font-semibold text-brand">
                  {verifiedAuthSummary?.disclosure ?? 'No funds reserved'}
                </span>
              </div>
              <p>
                Zero funds moved or reserved. Signing records an immutable approval only (
                <code>{verifiedAuthSummary?.method ?? 'create_mandate'}</code>,{' '}
                {verifiedAuthSummary ? verifiedAuthSummary.subInvocationCount : 0} token transfers).
              </p>
              <dl className="facts">
                <Fact label="Signer (Buyer)">
                  <AddressChip compact value={verifiedAuthSummary?.signer ?? review.buyer} />
                </Fact>
                <Fact
                  label={
                    merchant?.status === 'Active'
                      ? 'Verified Payout Account'
                      : 'Payout account · unverified'
                  }
                >
                  <AddressChip
                    compact
                    value={merchant ? merchant.activeRecipient : review.claimedRecipient}
                  />
                </Fact>
                <Fact label="Exact Terms Amount">
                  <code>
                    {formattedAmount} ({review.amountAtomic} atomic)
                  </code>
                </Fact>
                <Fact label="Asset Contract">
                  <AddressChip compact value={review.assetContractId} />
                </Fact>
              </dl>
            </div>

            <ErrorAlert error={createError} />
            {createError?.layer === 'rpc-storage' && (
              <p role="alert" className="warning">
                Approval status is uncertain. Check the transaction on Stellar Expert before
                refreshing the route and trying again.
              </p>
            )}
            <p className="font-semibold">
              Approve Payment Terms · Zero funds moved or reserved. No tokens will move.
            </p>
            <div className="actions">
              <Button busy={creating} disabled={!canCreateMandate} onClick={handleCreateMandate}>
                {creating ? 'Awaiting wallet and network confirmation…' : 'Approve terms'}
              </Button>
              <Button
                className="outline-btn"
                disabled={loadingChain || loadingHosted || creating}
                onClick={() => setRefreshNonce((n) => n + 1)}
              >
                Refresh route
              </Button>
            </div>
          </Card>
          <details className="card">
            <summary>Review another request</summary>
            {requestForm}
          </details>
        </>
      ) : null}
    </div>
  );
}

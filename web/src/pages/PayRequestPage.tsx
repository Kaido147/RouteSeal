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
import { getAppConfig } from '../lib/config.ts';
import { createRouteSealClient } from '../lib/contract/index.ts';
import { mapRouteSealError } from '../lib/errors/index.ts';
import { computeInvoiceCommitments } from '../lib/invoice/index.ts';
import { decodePaymentRequestFragment, parsePaymentRequestJson } from '../lib/request/index.ts';
import type {
  ContractConfig,
  Merchant,
  PaymentRequestPayload,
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
}

function decodeInitialState(initialFragment: string): {
  payload: PaymentRequestPayload | null;
  decodeError: RouteSealUiError | null;
} {
  const rawHash = initialFragment || (typeof window !== 'undefined' ? window.location.hash : '');
  if (!rawHash || rawHash.trim().length === 0) {
    return { payload: null, decodeError: null };
  }
  try {
    return { payload: decodePaymentRequestFragment(rawHash), decodeError: null };
  } catch (err) {
    return { payload: null, decodeError: mapRouteSealError(err) };
  }
}

export function PayRequestPage({
  requestId,
  initialFragment = '',
  walletSession,
  walletAdapter,
  onConnectWallet,
  onNavigate,
}: PayRequestPageProps) {
  const appConfig = useMemo(() => getAppConfig(), []);
  const client = useMemo(
    () => createRouteSealClient({ config: appConfig, wallet: walletAdapter }),
    [appConfig, walletAdapter],
  );

  const initialDecoded = useMemo(() => decodeInitialState(initialFragment), [initialFragment]);

  const [payload, setPayload] = useState<PaymentRequestPayload | null>(initialDecoded.payload);
  const [fallbackInput, setFallbackInput] = useState<string>('');
  const [decodeError, setDecodeError] = useState<RouteSealUiError | null>(
    initialDecoded.decodeError,
  );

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
  const fallbackInputId = useId();

  useEffect(() => {
    let current = true;
    const verifyPayloadOnChain = async (decoded: PaymentRequestPayload) => {
      setLoadingChain(true);
      setChainError(null);
      setCreateError(null);
      setMerchant(null);
      setContractConfig(null);
      setCommitments(null);
      try {
        const [m, cfg, decimals] = await Promise.all([
          client.getMerchant(decoded.merchantId),
          client.getConfig(),
          client.getAssetDecimals({ verifyAgainstConfig: true }),
        ]);
        if (!current) return;
        setMerchant(m);
        setContractConfig(cfg);
        setAssetDecimals(decimals);

        const targetRecipient = m ? m.activeRecipient : decoded.claimedRecipient;
        const targetRouteVersion = m ? m.routeVersion : decoded.claimedRouteVersion;
        const computed = await computeInvoiceCommitments({
          network: appConfig.networkPassphrase,
          contractId: appConfig.contractId,
          assetContractId: decoded.assetContractId,
          buyer: decoded.buyer,
          recipient: targetRecipient,
          merchantId: decoded.merchantId,
          supplierInvoiceId: decoded.supplierInvoiceId,
          amountAtomic: decoded.amountAtomic,
          routeVersion: targetRouteVersion,
          expiresAt: decoded.expiresAt,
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
    if (payload) void verifyPayloadOnChain(payload);
    return () => {
      current = false;
    };
  }, [payload, appConfig, client]);
  const handleFallbackDecode = (e: FormEvent) => {
    e.preventDefault();
    const raw = fallbackInput.trim();
    if (!raw) return;
    try {
      const decoded = raw.startsWith('{')
        ? parsePaymentRequestJson(raw)
        : decodePaymentRequestFragment(raw);
      setPayload(decoded);
      setDecodeError(null);
      setMerchant(null);
      setCommitments(null);
      setContractConfig(null);
    } catch (err) {
      setPayload(null);
      setDecodeError(mapRouteSealError(err));
    }
  };

  const recipientTampered =
    Boolean(payload && merchant) && payload?.claimedRecipient !== merchant?.activeRecipient;

  const routeVersionMismatch =
    Boolean(payload && merchant) && payload?.claimedRouteVersion !== merchant?.routeVersion;

  const isMerchantRevoked = merchant?.status === 'Revoked';

  const isAssetMismatch =
    Boolean(payload && contractConfig) && payload?.assetContractId !== contractConfig?.allowedAsset;

  const isBuyerMismatch =
    Boolean(walletSession && payload) && walletSession?.address !== payload?.buyer;

  const now = useNow();
  const isExpired = Boolean(payload) && (payload?.expiresAt ?? 0) <= now;

  const canCreateMandate =
    Boolean(
      walletSession &&
      payload &&
      merchant &&
      commitments &&
      contractConfig &&
      payload.assetContractId === appConfig.allowedAssetContractId &&
      !loadingChain &&
      !chainError &&
      createError?.layer !== 'rpc-storage' &&
      routeMatches(payload, merchant) &&
      !isMerchantRevoked &&
      !recipientTampered &&
      !isAssetMismatch &&
      !isBuyerMismatch &&
      !isExpired,
    ) && !creating;

  const handleCreateMandate = async () => {
    if (!walletSession) {
      onConnectWallet();
      return;
    }
    if (!payload || !commitments || !canCreateMandate || payload.expiresAt <= Date.now() / 1000)
      return;

    setCreateError(null);
    setCreating(true);
    try {
      const res = await client.createMandate({
        signerAddress: walletSession.address,
        buyer: payload.buyer,
        merchantId: payload.merchantId,
        invoiceKey: commitments.invoiceKeyHex,
        invoiceDigest: commitments.invoiceDigestHex,
        asset: payload.assetContractId,
        amountAtomic: payload.amountAtomic,
        expiresAt: payload.expiresAt,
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
  const mismatch = recipientTampered || routeVersionMismatch;
  const expectedAsset = payload?.assetContractId === appConfig.allowedAssetContractId;
  return (
    <div className="mx-auto max-w-[800px] space-y-5">
      <SectionHeader
        title="Review payment request"
        kicker="Buyer · Step 1 of 2"
        description="Compare the supplier’s instructions with the registered route. Approval records terms only. Payment requires a separate signature."
      />
      {!payload ? (
        <Card>{requestForm}</Card>
      ) : (
        <>
          <Card className="space-y-5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <strong>Awaiting your approval</strong>
              <code className="muted">{requestId}</code>
            </div>
            <div className="space-y-1 border-b border-line pb-5">
              <p className="amount">
                {expectedAsset
                  ? formatAtomicToDecimal(payload.amountAtomic, assetDecimals) + ' RSDEMO'
                  : payload.amountAtomic + ' atomic units'}
              </p>
              <p className="muted">
                {expectedAsset ? 'Demo Token — Not USDC' : 'Unrecognized token'} · Stellar Testnet
              </p>
            </div>
            {isExpired && (
              <p role="alert" className="failure">
                Payment Request Expired. Ask for new instructions.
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
                </div>
                <p className="muted">
                  Label derived from merchant ID. Demo issuer attestation does not verify invoice
                  legitimacy or delivery.
                </p>
                <dl className="facts">
                  <Fact label="Merchant ID">
                    <AddressChip value={payload.merchantId} label="merchant ID" />
                  </Fact>
                  <Fact label="Demo issuer">
                    <AddressChip value={merchant.issuer} label="issuer" />
                  </Fact>
                </dl>
                {isMerchantRevoked && (
                  <p role="alert" className="failure">
                    Merchant authority revoked. Approval blocked.
                  </p>
                )}
                <div className="grid gap-3 sm:grid-cols-2">
                  <div className={mismatch ? 'failure' : 'notice'}>
                    <strong>Claimed · v{payload.claimedRouteVersion}</strong>
                    <p>
                      <AddressChip value={payload.claimedRecipient} label="claimed recipient" />
                    </p>
                  </div>
                  <div className="notice">
                    <strong>On-Chain Approved · v{merchant.routeVersion}</strong>
                    <p>
                      <AddressChip value={merchant.activeRecipient} label="registered recipient" />
                    </p>
                  </div>
                </div>
                {mismatch ? (
                  <p role="alert" className="failure">
                    <strong>
                      Approval blocked. {recipientTampered ? 'Recipient differs. ' : ''}
                      {routeVersionMismatch ? 'Route version differs.' : ''}
                    </strong>{' '}
                    No funds moved. Ask the supplier for updated instructions.
                  </p>
                ) : (
                  !isMerchantRevoked && (
                    <p className="success">
                      Recipient and route version match the active supplier route.
                    </p>
                  )
                )}
              </>
            )}
            {(isAssetMismatch || !expectedAsset) && (
              <p role="alert" className="failure">
                Token mismatch. Request a new link for the approved asset.
              </p>
            )}
            <dl className="facts">
              <Fact label="Invoice reference">{payload.supplierInvoiceId}</Fact>
              {payload.memo && <Fact label="Off-chain memo">{payload.memo}</Fact>}
              <Fact label="Expires">{new Date(payload.expiresAt * 1000).toUTCString()}</Fact>
              <Fact label="Buyer">
                <AddressChip value={payload.buyer} label="buyer" />
              </Fact>
              {expectedAsset && (
                <Fact label="RSDEMO issuer">
                  <AddressChip value={appConfig.allowedAssetIssuer} label="asset issuer" />
                </Fact>
              )}
              <Fact label="Token contract">
                <AddressChip value={payload.assetContractId} label="token contract" />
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
              required={payload.buyer}
              connect={onConnectWallet}
              busy={creating}
            />
            <ErrorAlert error={createError} />
            {createError?.layer === 'rpc-storage' && (
              <p role="alert" className="warning">
                Approval status is uncertain. Check the transaction on Stellar Expert before
                refreshing the route and trying again.
              </p>
            )}
            <p className="font-semibold">Approve only · No tokens will move. No funds reserved.</p>
            <div className="actions">
              <Button busy={creating} disabled={!canCreateMandate} onClick={handleCreateMandate}>
                {creating ? 'Awaiting wallet and network confirmation…' : 'Approve terms'}
              </Button>
              <Button
                className="outline-btn"
                disabled={loadingChain || creating}
                onClick={() => setPayload({ ...payload })}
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
      )}
    </div>
  );
}

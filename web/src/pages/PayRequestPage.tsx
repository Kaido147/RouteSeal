import { useCallback, useEffect, useId, useMemo, useState, type FormEvent } from 'react';
import { ErrorAlert } from '../components/ErrorAlert.tsx';
import { StatusBadge } from '../components/StatusBadge.tsx';
import { DEFAULT_ASSET_DECIMALS, formatAtomicToDecimal } from '../lib/amount/index.ts';
import { explorerAccountUrl, getAppConfig } from '../lib/config.ts';
import { createRouteSealClient } from '../lib/contract/index.ts';
import { mapRouteSealError } from '../lib/errors/index.ts';
import { computeInvoiceCommitments } from '../lib/invoice/index.ts';
import {
  decodePaymentRequestFragment,
  parsePaymentRequestJson,
} from '../lib/request/index.ts';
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
  const rawHash =
    initialFragment ||
    (typeof window !== 'undefined' ? window.location.hash : '');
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

  const initialDecoded = useMemo(
    () => decodeInitialState(initialFragment),
    [initialFragment],
  );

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

  const verifyPayloadOnChain = useCallback(
    async (decoded: PaymentRequestPayload) => {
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
        setCommitments({
          invoiceKeyHex: computed.invoiceKeyHex,
          invoiceDigestHex: computed.invoiceDigestHex,
        });
      } catch (err) {
        setChainError(mapRouteSealError(err));
      } finally {
        setLoadingChain(false);
      }
    },
    [appConfig, client],
  );

  // Decode #p=... fragment when route/fragment changes
  useEffect(() => {
    const rawHash =
      initialFragment ||
      (typeof window !== 'undefined' ? window.location.hash : '');

    if (!rawHash || rawHash.trim().length === 0) {
      setPayload(null);
      setDecodeError(null);
      setMerchant(null);
      setContractConfig(null);
      setCommitments(null);
      setChainError(null);
      setCreateError(null);
      return;
    }

    try {
      const decoded = decodePaymentRequestFragment(rawHash);
      setPayload(decoded);
      setDecodeError(null);
      void verifyPayloadOnChain(decoded);
    } catch (err) {
      setPayload(null);
      setDecodeError(mapRouteSealError(err));
    }
  }, [initialFragment, verifyPayloadOnChain]);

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
      void verifyPayloadOnChain(decoded);
    } catch (err) {
      setDecodeError(mapRouteSealError(err));
    }
  };

  const recipientTampered =
    Boolean(payload && merchant) &&
    payload?.claimedRecipient !== merchant?.activeRecipient;

  const routeVersionMismatch =
    Boolean(payload && merchant) &&
    payload?.claimedRouteVersion !== merchant?.routeVersion;

  const isMerchantRevoked = merchant?.status === 'Revoked';

  const isAssetMismatch =
    Boolean(payload && contractConfig) &&
    payload?.assetContractId !== contractConfig?.allowedAsset;

  const isBuyerMismatch =
    Boolean(walletSession && payload) && walletSession?.address !== payload?.buyer;

  const isExpired =
    Boolean(payload) && (payload?.expiresAt ?? 0) <= Math.floor(Date.now() / 1000);

  const canCreateMandate =
    Boolean(
      walletSession &&
        payload &&
        merchant &&
        commitments &&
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
    if (!payload || !commitments) return;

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

  return (
    <div className="space-y-6">
      <header className="border-b border-slate-800 pb-5">
        <div className="flex flex-wrap items-center gap-2">
          <h1 className="text-2xl font-semibold text-white">Review Payment Request</h1>
          {requestId && (
            <span className="rounded-full border border-slate-700 bg-slate-900 px-2.5 py-0.5 font-mono text-xs text-slate-300">
              {requestId}
            </span>
          )}
          <span className="rounded-full border border-emerald-500/40 bg-emerald-500/15 px-2.5 py-0.5 text-xs font-medium text-emerald-200">
            Approved — No funds reserved
          </span>
        </div>
        <p className="mt-1 text-sm text-slate-300">
          Verifies off-chain payment request claims directly against live Stellar Testnet on-chain
          merchant routing before creating a non-custodial mandate.
        </p>
      </header>

      <ErrorAlert error={decodeError} onDismiss={() => setDecodeError(null)} />
      <ErrorAlert error={chainError} onDismiss={() => setChainError(null)} />
      <ErrorAlert error={createError} onDismiss={() => setCreateError(null)} />

      {/* Paste JSON / Link Fallback */}
      <section className="rounded-xl border border-slate-800 bg-slate-900/50 p-5">
        <h2 className="text-sm font-semibold text-white">
          {payload ? 'Load Another Payment Request (Paste Link or JSON)' : 'Paste Payment Request Link or JSON'}
        </h2>
        <p className="mt-1 text-xs text-slate-400">
          Open a <code className="text-sky-300">/pay/:id#p=&lt;base64url&gt;</code> link from a
          supplier, or paste the fragment URL / JSON payload below.
        </p>
        <form onSubmit={handleFallbackDecode} className="mt-3 space-y-2">
          <label htmlFor={fallbackInputId} className="sr-only">
            Payment request link or JSON payload
          </label>
          <textarea
            id={fallbackInputId}
            rows={3}
            value={fallbackInput}
            onChange={(e) => setFallbackInput(e.target.value)}
            placeholder="Paste /pay/...#p=... link or PaymentRequestPayload JSON"
            className="w-full rounded-lg border border-slate-700 bg-slate-950 p-3 font-mono text-xs text-slate-100 placeholder:text-slate-600 focus:border-sky-400 focus:outline-none"
          />
          <button
            type="submit"
            disabled={!fallbackInput.trim()}
            className="rounded-lg border border-slate-700 bg-slate-800 px-3.5 py-1.5 text-xs font-semibold text-slate-100 hover:border-slate-500 focus:outline-none focus:ring-2 focus:ring-sky-400 disabled:opacity-50"
          >
            Decode &amp; Verify On-Chain
          </button>
        </form>
      </section>

      {/* Decoded Request + Live On-Chain Verification */}
      {payload && (
        <div className="space-y-5">
          {loadingChain && (
            <div
              role="status"
              aria-live="polite"
              className="rounded-xl border border-sky-500/30 bg-sky-950/25 p-4 text-xs text-sky-200"
            >
              Querying Stellar Testnet contract storage for live merchant route &amp; config…
            </div>
          )}

          {/* Tampered Route Warning (UJ-05) */}
          {(recipientTampered || routeVersionMismatch) && merchant && (
            <div
              role="alert"
              className="rounded-xl border border-rose-500/60 bg-rose-950/50 p-5 text-sm text-rose-100"
            >
              <div className="flex items-center gap-2 font-bold text-rose-200">
                <span aria-hidden="true">⚠</span>
                TAMPERED / OUTDATED ROUTE DETECTED — DO NOT PAY CLAIMED ADDRESS
              </div>
              <p className="mt-1 text-xs text-rose-100">
                The payment request’s claimed destination or route version does not match the live
                on-chain merchant record on Stellar Testnet. Mandate creation is blocked for safety.
              </p>
              <div className="mt-3 grid grid-cols-1 gap-2 rounded-lg border border-rose-500/30 bg-slate-950/70 p-3 font-mono text-xs md:grid-cols-2">
                <div>
                  <span className="text-rose-300">Claimed Recipient (Untrusted):</span>
                  <div className="break-all text-rose-200">{payload.claimedRecipient}</div>
                  <div className="text-rose-300">Claimed Route v{payload.claimedRouteVersion}</div>
                </div>
                <div>
                  <span className="text-emerald-300">On-Chain Active Recipient (Authoritative):</span>
                  <div className="break-all text-emerald-200">{merchant.activeRecipient}</div>
                  <div className="text-emerald-300">On-Chain Route v{merchant.routeVersion}</div>
                </div>
              </div>
            </div>
          )}

          {!loadingChain && merchant === null && !chainError && (
            <div
              role="alert"
              className="rounded-xl border border-rose-500/50 bg-rose-950/40 p-4 text-xs text-rose-100"
            >
              <strong>Merchant Not Found On-Chain:</strong> No active merchant exists for{' '}
              <code className="break-all font-mono">{payload.merchantId}</code>.
            </div>
          )}

          {isExpired && (
            <div
              role="alert"
              className="rounded-xl border border-rose-500/50 bg-rose-950/40 p-4 text-xs text-rose-100"
            >
              <strong>Payment Request Expired:</strong> The request’s expiry timestamp has already
              passed. Ask the supplier for a fresh payment request.
            </div>
          )}

          {isMerchantRevoked && (
            <div
              role="alert"
              className="rounded-xl border border-rose-500/50 bg-rose-950/40 p-4 text-xs text-rose-100"
            >
              <strong>Merchant Revoked:</strong> This supplier’s receiving authority has been
              permanently revoked by the demo issuer.
            </div>
          )}

          {isAssetMismatch && (
            <div
              role="alert"
              className="rounded-xl border border-rose-500/50 bg-rose-950/40 p-4 text-xs text-rose-100"
            >
              <strong>Unsupported Asset:</strong> Request asset{' '}
              <code className="break-all font-mono">{payload.assetContractId}</code> does not match
              on-chain <code className="break-all font-mono">{contractConfig?.allowedAsset}</code>.
            </div>
          )}

          {/* Authoritative On-Chain Summary */}
          <section className="rounded-xl border border-slate-800 bg-slate-900/50 p-5">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800 pb-3">
              <h2 className="text-base font-semibold text-white">
                Authoritative On-Chain Payment Terms
              </h2>
              {merchant && <StatusBadge status={merchant.status} />}
            </div>

            <dl className="mt-4 divide-y divide-slate-800/80 text-xs">
              <div className="flex flex-col gap-1 py-2 sm:flex-row sm:justify-between">
                <dt className="text-slate-400">Amount ({appConfig.allowedAssetLabel})</dt>
                <dd className="font-mono text-sm font-semibold text-white">
                  {formatAtomicToDecimal(payload.amountAtomic, assetDecimals)}{' '}
                  {appConfig.allowedAssetCode}{' '}
                  <span className="text-[11px] font-normal text-amber-300">
                    (Demo Token — Not USDC)
                  </span>
                </dd>
              </div>

              <div className="flex flex-col gap-1 py-2 sm:flex-row sm:justify-between">
                <dt className="text-slate-400">Authoritative On-Chain Recipient</dt>
                <dd className="break-all font-mono text-emerald-200">
                  {merchant ? (
                    <a
                      href={explorerAccountUrl(merchant.activeRecipient, appConfig.explorerBaseUrl)}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="underline hover:text-emerald-100"
                    >
                      {merchant.activeRecipient}
                    </a>
                  ) : (
                    '—'
                  )}
                </dd>
              </div>

              <div className="flex flex-col gap-1 py-2 sm:flex-row sm:justify-between">
                <dt className="text-slate-400">On-Chain Route Version</dt>
                <dd className="font-mono text-slate-100">
                  {merchant ? `v${merchant.routeVersion}` : '—'}
                </dd>
              </div>

              <div className="flex flex-col gap-1 py-2 sm:flex-row sm:justify-between">
                <dt className="text-slate-400">Demo Issuer (Attester)</dt>
                <dd className="break-all font-mono text-slate-200">
                  {contractConfig?.issuer ?? merchant?.issuer ?? '—'}
                </dd>
              </div>

              <div className="flex flex-col gap-1 py-2 sm:flex-row sm:justify-between">
                <dt className="text-slate-400">Required Buyer Signer</dt>
                <dd className="break-all font-mono text-slate-200">{payload.buyer}</dd>
              </div>

              <div className="flex flex-col gap-1 py-2 sm:flex-row sm:justify-between">
                <dt className="text-slate-400">Supplier Invoice ID</dt>
                <dd className="font-mono text-slate-100">{payload.supplierInvoiceId}</dd>
              </div>

              <div className="flex flex-col gap-1 py-2 sm:flex-row sm:justify-between">
                <dt className="text-slate-400">invoice_key (SHA-256)</dt>
                <dd className="break-all font-mono text-slate-300">
                  {commitments?.invoiceKeyHex ?? '—'}
                </dd>
              </div>

              <div className="flex flex-col gap-1 py-2 sm:flex-row sm:justify-between">
                <dt className="text-slate-400">invoice_digest (JCS SHA-256)</dt>
                <dd className="break-all font-mono text-slate-300">
                  {commitments?.invoiceDigestHex ?? '—'}
                </dd>
              </div>

              <div className="flex flex-col gap-1 py-2 sm:flex-row sm:justify-between">
                <dt className="text-slate-400">Mandate Expiry</dt>
                <dd className="font-mono text-slate-200">
                  {new Date(payload.expiresAt * 1000).toISOString()} ({payload.expiresAt})
                </dd>
              </div>

              {payload.memo && (
                <div className="flex flex-col gap-1 py-2 sm:flex-row sm:justify-between">
                  <dt className="text-slate-400">Memo</dt>
                  <dd className="text-slate-200">{payload.memo}</dd>
                </div>
              )}
            </dl>

            {/* Disclosure & Buyer Action */}
            <div className="mt-5 space-y-3 border-t border-slate-800 pt-4">
              <div className="rounded-lg border border-sky-500/30 bg-sky-950/25 px-3.5 py-2.5 text-xs text-sky-100">
                <strong>Approved — No funds reserved:</strong> Signing{' '}
                <code className="font-mono">create_mandate</code> records your payment terms on
                Stellar Testnet without moving or escrowing any tokens.
              </div>

              {isBuyerMismatch && walletSession && (
                <div
                  role="alert"
                  className="rounded-lg border border-amber-500/45 bg-amber-950/35 px-3.5 py-2.5 text-xs text-amber-100"
                >
                  <strong>Buyer Wallet Mismatch:</strong> Connected wallet (
                  <code className="break-all font-mono">{walletSession.address}</code>) does not
                  match request buyer (<code className="break-all font-mono">{payload.buyer}</code>
                  ).
                </div>
              )}

              <div className="flex flex-wrap items-center gap-3">
                {!walletSession ? (
                  <button
                    type="button"
                    onClick={onConnectWallet}
                    className="rounded-lg bg-sky-500 px-4 py-2.5 text-xs font-semibold text-slate-950 hover:bg-sky-400 focus:outline-none focus:ring-2 focus:ring-sky-400"
                  >
                    Connect Buyer Wallet to Approve Terms
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={() => void handleCreateMandate()}
                    disabled={!canCreateMandate}
                    className="rounded-lg bg-emerald-500 px-4 py-2.5 text-xs font-semibold text-slate-950 hover:bg-emerald-400 focus:outline-none focus:ring-2 focus:ring-emerald-400 disabled:cursor-not-allowed disabled:opacity-50"
                  >
                    {creating ? 'Creating Mandate…' : 'Approve Terms (Create Mandate)'}
                  </button>
                )}
              </div>
            </div>
          </section>
        </div>
      )}
    </div>
  );
}

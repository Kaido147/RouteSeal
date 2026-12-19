import { useId, useMemo, useState, type FormEvent } from 'react';
import { ErrorAlert } from '../components/ErrorAlert.tsx';
import { StatusBadge } from '../components/StatusBadge.tsx';
import { DEFAULT_ASSET_DECIMALS, parseDecimalToAtomic } from '../lib/amount/index.ts';
import { explorerTxUrl, getAppConfig } from '../lib/config.ts';
import { createRouteSealClient, type TrustlineStatus } from '../lib/contract/index.ts';
import { mapRouteSealError } from '../lib/errors/index.ts';
import { computeInvoiceCommitments } from '../lib/invoice/index.ts';
import { buildPaymentRequestUrl, PAYMENT_REQUEST_SCHEMA } from '../lib/request/index.ts';
import type {
  Merchant,
  PaymentRequestPayload,
  PendingMerchantRegistration,
  RouteProposal,
  RouteSealUiError,
} from '../lib/types.ts';
import type { WalletAdapter, WalletSession } from '../lib/wallet/index.ts';

export interface SupplierPageProps {
  walletSession: WalletSession | null;
  walletAdapter: WalletAdapter | null;
  onConnectWallet: () => void;
  onNavigate: (path: string) => void;
}

export function SupplierPage({
  walletSession,
  walletAdapter,
  onConnectWallet,
  onNavigate,
}: SupplierPageProps) {
  const appConfig = useMemo(() => getAppConfig(), []);
  const client = useMemo(
    () => createRouteSealClient({ config: appConfig, wallet: walletAdapter }),
    [appConfig, walletAdapter],
  );

  // Merchant lookup state
  const [lookupId, setLookupId] = useState<string>('');
  const [lookedUpId, setLookedUpId] = useState<string>('');
  const [isLookingUp, setIsLookingUp] = useState<boolean>(false);
  const [merchant, setMerchant] = useState<Merchant | null>(null);
  const [pendingMerchant, setPendingMerchant] = useState<PendingMerchantRegistration | null>(null);
  const [routeProposal, setRouteProposal] = useState<RouteProposal | null>(null);
  const [recipientTrustline, setRecipientTrustline] = useState<TrustlineStatus | null>(null);

  const [error, setError] = useState<RouteSealUiError | null>(null);
  const [successNotice, setSuccessNotice] = useState<{ message: string; txHash: string } | null>(
    null,
  );

  // Accept merchant
  const [accepting, setAccepting] = useState<boolean>(false);

  // Propose route
  const [newRecipient, setNewRecipient] = useState<string>('');
  const [proposalNonce, setProposalNonce] = useState<string>('1');
  const [proposedTrustline, setProposedTrustline] = useState<TrustlineStatus | null>(null);
  const [checkingProposedTrustline, setCheckingProposedTrustline] = useState<boolean>(false);
  const [proposingRoute, setProposingRoute] = useState<boolean>(false);

  // Payment Request Generator (UJ-02, DEC-10)
  const [reqMerchantId, setReqMerchantId] = useState<string>('');
  const [reqInvoiceId, setReqInvoiceId] = useState<string>('INV-2026-001');
  const [reqBuyer, setReqBuyer] = useState<string>('');
  const [reqRecipient, setReqRecipient] = useState<string>('');
  const [reqRouteVersion, setReqRouteVersion] = useState<string>('1');
  const [reqAmountDisplay, setReqAmountDisplay] = useState<string>('25.00');
  const [reqExpiryHours, setReqExpiryHours] = useState<string>('24');
  const [reqMemo, setReqMemo] = useState<string>('');
  const [generatingReq, setGeneratingReq] = useState<boolean>(false);
  const [generatedReq, setGeneratedReq] = useState<{
    url: string;
    relativePath: string;
    payloadJson: string;
    invoiceKeyHex: string;
    invoiceDigestHex: string;
  } | null>(null);
  const [copiedField, setCopiedField] = useState<'url' | 'json' | null>(null);

  const lookupInputId = useId();
  const newRecipientInputId = useId();
  const proposalNonceInputId = useId();
  const reqMerchantIdInputId = useId();
  const reqInvoiceIdInputId = useId();
  const reqBuyerInputId = useId();
  const reqRecipientInputId = useId();
  const reqAmountDisplayInputId = useId();
  const reqRouteVersionInputId = useId();
  const reqExpiryHoursInputId = useId();
  const reqMemoInputId = useId();

  const loadMerchantState = async (merchantId: string) => {
    const cleanId = merchantId.trim();
    if (!cleanId) return;
    setError(null);
    setIsLookingUp(true);
    try {
      const [m, pending, proposal] = await Promise.all([
        client.getMerchant(cleanId),
        client.getPendingMerchant(cleanId),
        client.getRouteProposal(cleanId),
      ]);
      setMerchant(m);
      setPendingMerchant(pending);
      setRouteProposal(proposal);
      setLookedUpId(cleanId);

      if (m) {
        setReqMerchantId(m.merchantId);
        setReqRecipient(m.activeRecipient);
        setReqRouteVersion(String(m.routeVersion));
        setProposalNonce(String(m.routeVersion + 1));
        try {
          const tl = await client.checkTrustline(m.activeRecipient);
          setRecipientTrustline(tl);
        } catch {
          setRecipientTrustline(null);
        }
      } else {
        setRecipientTrustline(null);
        if (pending) {
          setReqMerchantId(pending.merchantId);
          setReqRecipient(pending.initialRecipient);
        }
      }
    } catch (err) {
      setError(mapRouteSealError(err, { method: 'get_merchant' }));
    } finally {
      setIsLookingUp(false);
    }
  };

  const handleLookupSubmit = (e: FormEvent) => {
    e.preventDefault();
    void loadMerchantState(lookupId);
  };

  const isPendingAdminMatch =
    Boolean(walletSession && pendingMerchant) &&
    walletSession?.address === pendingMerchant?.admin;

  const isMerchantAdminMatch =
    Boolean(walletSession && merchant) && walletSession?.address === merchant?.admin;

  const handleAcceptMerchant = async () => {
    if (!walletSession) {
      onConnectWallet();
      return;
    }
    const targetId = pendingMerchant?.merchantId ?? lookupId.trim();
    if (!targetId) return;
    setError(null);
    setSuccessNotice(null);
    setAccepting(true);
    try {
      const res = await client.acceptMerchant({
        signerAddress: walletSession.address,
        merchantId: targetId,
      });
      setMerchant(res.returnValue);
      setPendingMerchant(null);
      setSuccessNotice({
        message: `Accepted merchant registration ${res.returnValue.merchantId} (route v${res.returnValue.routeVersion}).`,
        txHash: res.txHash,
      });
      await loadMerchantState(targetId);
    } catch (err) {
      setError(mapRouteSealError(err, { method: 'accept_merchant' }));
    } finally {
      setAccepting(false);
    }
  };

  const handleCheckProposedTrustline = async () => {
    const addr = newRecipient.trim();
    if (!addr) return;
    setError(null);
    setCheckingProposedTrustline(true);
    try {
      const tl = await client.checkTrustline(addr);
      setProposedTrustline(tl);
    } catch (err) {
      setError(mapRouteSealError(err));
    } finally {
      setCheckingProposedTrustline(false);
    }
  };

  const handleProposeRoute = async (e: FormEvent) => {
    e.preventDefault();
    if (!walletSession) {
      onConnectWallet();
      return;
    }
    const targetId = merchant?.merchantId ?? lookupId.trim();
    if (!targetId) return;
    setError(null);
    setSuccessNotice(null);
    setProposingRoute(true);
    try {
      const res = await client.proposeRoute({
        signerAddress: walletSession.address,
        merchantId: targetId,
        proposedRecipient: newRecipient.trim(),
        proposalNonce: proposalNonce.trim(),
      });
      setRouteProposal(res.returnValue);
      setSuccessNotice({
        message: `Proposed new route to ${res.returnValue.proposedRecipient} (nonce ${res.returnValue.proposalNonce}). Awaiting Issuer approval on /issuer.`,
        txHash: res.txHash,
      });
    } catch (err) {
      setError(mapRouteSealError(err, { method: 'propose_route' }));
    } finally {
      setProposingRoute(false);
    }
  };

  const handleGenerateRequest = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    setGeneratingReq(true);
    try {
      const cleanMerchantId = reqMerchantId.trim();
      const cleanBuyer = reqBuyer.trim();
      const cleanRecipient = reqRecipient.trim();
      const routeVersion = Number.parseInt(reqRouteVersion.trim(), 10);
      const hours = Number.parseFloat(reqExpiryHours.trim());

      if (!Number.isFinite(hours) || hours <= 0) {
        throw new Error('Expiry window in hours must be a positive number.');
      }
      const expiresAt = Math.floor(Date.now() / 1000) + Math.round(hours * 3600);
      const amountAtomic = parseDecimalToAtomic(reqAmountDisplay.trim(), DEFAULT_ASSET_DECIMALS);

      const commitments = await computeInvoiceCommitments({
        network: appConfig.networkPassphrase,
        contractId: appConfig.contractId,
        assetContractId: appConfig.allowedAssetContractId,
        buyer: cleanBuyer,
        recipient: cleanRecipient,
        merchantId: cleanMerchantId,
        supplierInvoiceId: reqInvoiceId.trim(),
        amountAtomic,
        routeVersion,
        expiresAt,
      });

      const payload: PaymentRequestPayload = {
        schema: PAYMENT_REQUEST_SCHEMA,
        merchantId: cleanMerchantId,
        supplierInvoiceId: commitments.normalizedSupplierInvoiceId,
        buyer: cleanBuyer,
        claimedRecipient: cleanRecipient,
        claimedRouteVersion: routeVersion,
        assetContractId: appConfig.allowedAssetContractId,
        amountAtomic,
        expiresAt,
        ...(reqMemo.trim().length > 0 ? { memo: reqMemo.trim() } : {}),
      };

      const origin =
        typeof window !== 'undefined' && window.location?.origin
          ? window.location.origin
          : 'https://routeseal.testnet';
      const shortId = `req-${commitments.invoiceKeyHex.slice(0, 12)}`;
      const url = buildPaymentRequestUrl(origin, shortId, payload);
      const relativePath = url.slice(origin.length);

      setGeneratedReq({
        url,
        relativePath,
        payloadJson: JSON.stringify(payload, null, 2),
        invoiceKeyHex: commitments.invoiceKeyHex,
        invoiceDigestHex: commitments.invoiceDigestHex,
      });
    } catch (err) {
      setError(mapRouteSealError(err));
    } finally {
      setGeneratingReq(false);
    }
  };

  const copyText = async (text: string, field: 'url' | 'json') => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedField(field);
      window.setTimeout(() => setCopiedField(null), 1800);
    } catch {
      // Clipboard API unavailable
    }
  };

  return (
    <div className="space-y-6">
      <header className="border-b border-slate-800 pb-5">
        <div className="flex flex-wrap items-center gap-2">
          <h1 className="text-2xl font-semibold text-white">Supplier Console</h1>
          <span className="rounded-full border border-amber-400/40 bg-amber-500/15 px-2.5 py-0.5 text-xs font-medium text-amber-200">
            Demo issuer attested
          </span>
        </div>
        <p className="mt-1 text-sm text-slate-300">
          Inspect supplier onboarding, accept merchant registration, propose route updates, and
          generate stateless payment requests (<code className="text-sky-300">/pay/:id#p=…</code>).
        </p>
      </header>

      <ErrorAlert error={error} onDismiss={() => setError(null)} />

      {successNotice && (
        <div
          role="status"
          aria-live="polite"
          className="rounded-xl border border-emerald-500/40 bg-emerald-950/30 p-4 text-xs text-emerald-100"
        >
          <p className="font-semibold text-emerald-200">{successNotice.message}</p>
          <p className="mt-1 break-all font-mono">
            Tx:{' '}
            <a
              href={explorerTxUrl(successNotice.txHash, appConfig.explorerBaseUrl)}
              target="_blank"
              rel="noopener noreferrer"
              className="text-sky-300 underline hover:text-sky-200"
            >
              {successNotice.txHash}
            </a>
          </p>
        </div>
      )}

      {/* 1. Merchant Lookup */}
      <section className="rounded-xl border border-slate-800 bg-slate-900/50 p-5">
        <h2 className="text-base font-semibold text-white">1. Look Up Merchant On-Chain</h2>
        <form onSubmit={handleLookupSubmit} className="mt-3 flex flex-col gap-2 sm:flex-row">
          <label htmlFor={lookupInputId} className="sr-only">
            Merchant ID (64-char hex)
          </label>
          <input
            id={lookupInputId}
            type="text"
            required
            value={lookupId}
            onChange={(e) => setLookupId(e.target.value)}
            placeholder="Merchant ID (64-char hex)"
            className="min-w-0 flex-1 rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 font-mono text-xs text-slate-100 focus:border-sky-400 focus:outline-none"
          />
          <button
            type="submit"
            disabled={isLookingUp || !lookupId.trim()}
            className="shrink-0 rounded-lg bg-sky-500 px-4 py-2 text-xs font-semibold text-slate-950 hover:bg-sky-400 focus:outline-none focus:ring-2 focus:ring-sky-400 disabled:opacity-50"
          >
            {isLookingUp ? 'Fetching…' : 'Load Merchant'}
          </button>
        </form>

        {!isLookingUp && lookedUpId && !merchant && !pendingMerchant && !error && (
          <p className="mt-3 text-xs text-slate-400">
            No active or pending merchant found on Stellar Testnet for{' '}
            <code className="break-all font-mono text-slate-300">{lookedUpId}</code>.
          </p>
        )}

        {/* Active Merchant Details */}
        {merchant && (
          <div className="mt-4 rounded-xl border border-slate-800 bg-slate-950/70 p-4 text-xs space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <span className="font-semibold text-white">Active Merchant</span>
                <StatusBadge status={merchant.status} />
                <span className="rounded border border-slate-700 bg-slate-900 px-2 py-0.5 font-mono text-slate-200">
                  route_version={merchant.routeVersion}
                </span>
              </div>
              {recipientTrustline && (
                <span
                  className={`rounded-full border px-2.5 py-0.5 text-[11px] font-medium ${
                    recipientTrustline.hasTrustline && recipientTrustline.isAuthorized
                      ? 'border-emerald-500/40 bg-emerald-500/15 text-emerald-200'
                      : 'border-amber-500/40 bg-amber-500/15 text-amber-200'
                  }`}
                >
                  {recipientTrustline.hasTrustline && recipientTrustline.isAuthorized
                    ? `Recipient RSDEMO Trustline Ready (bal: ${recipientTrustline.balance ?? '0'})`
                    : 'Recipient Missing Authorized RSDEMO Trustline'}
                </span>
              )}
            </div>
            <div className="break-all font-mono text-slate-300">
              <span className="text-slate-400">Active Recipient:</span> {merchant.activeRecipient}
            </div>
            <div className="break-all font-mono text-slate-300">
              <span className="text-slate-400">Merchant Admin:</span> {merchant.admin}
            </div>
            <div className="break-all font-mono text-slate-400">
              <span>Issuer:</span> {merchant.issuer}
            </div>
          </div>
        )}

        {/* Pending Registration + accept_merchant */}
        {pendingMerchant && (
          <div className="mt-4 rounded-xl border border-sky-500/35 bg-sky-950/25 p-4 text-xs space-y-2">
            <div className="font-semibold text-sky-200">
              Pending Merchant Registration (Awaiting Admin Acceptance)
            </div>
            <div className="break-all font-mono text-slate-200">
              Designated Admin: {pendingMerchant.admin}
            </div>
            <div className="break-all font-mono text-slate-300">
              Initial Recipient: {pendingMerchant.initialRecipient}
            </div>

            {walletSession && !isPendingAdminMatch && (
              <div className="rounded border border-amber-500/40 bg-amber-950/40 px-3 py-2 text-amber-200">
                Role Guard: Connected wallet (
                <code className="break-all font-mono">{walletSession.address}</code>) is not{' '}
                <code className="break-all font-mono">{pendingMerchant.admin}</code>.
              </div>
            )}

            <button
              type="button"
              onClick={() => void handleAcceptMerchant()}
              disabled={accepting || (Boolean(walletSession) && !isPendingAdminMatch)}
              className="rounded-lg bg-emerald-500 px-3.5 py-2 text-xs font-semibold text-slate-950 hover:bg-emerald-400 focus:outline-none focus:ring-2 focus:ring-emerald-400 disabled:cursor-not-allowed disabled:opacity-50"
            >
              {!walletSession
                ? 'Connect Admin Wallet to Accept'
                : accepting
                  ? 'Accepting…'
                  : 'Accept Merchant Registration'}
            </button>
          </div>
        )}

        {/* Pending Route Proposal */}
        {routeProposal && (
          <div className="mt-4 rounded-xl border border-amber-500/35 bg-amber-950/20 p-4 text-xs space-y-1">
            <div className="font-semibold text-amber-200">
              Pending Route Update (Awaiting Demo Issuer Approval)
            </div>
            <div className="break-all font-mono text-slate-200">
              Proposed Recipient: {routeProposal.proposedRecipient}
            </div>
            <div className="break-all font-mono text-slate-300">
              Nonce: {routeProposal.proposalNonce} · Proposed by: {routeProposal.proposedBy}
            </div>
          </div>
        )}
      </section>

      {/* 2. Propose Route Update */}
      <section className="rounded-xl border border-slate-800 bg-slate-900/50 p-5">
        <h2 className="text-base font-semibold text-white">2. Propose Route Update (propose_route)</h2>
        <p className="mt-1 text-xs text-slate-400">
          Only the merchant admin can propose a new receiving address. Existing mandates on prior
          route versions will become <strong>Stale</strong> once the issuer approves the new route.
        </p>

        {merchant && walletSession && !isMerchantAdminMatch && (
          <div className="mt-3 rounded-lg border border-amber-500/40 bg-amber-950/35 px-3 py-2 text-xs text-amber-200">
            Role Guard: Connected wallet (
            <code className="break-all font-mono">{walletSession.address}</code>) is not{' '}
            <code className="break-all font-mono">{merchant.admin}</code>.
          </div>
        )}

        <form onSubmit={(e) => void handleProposeRoute(e)} className="mt-4 space-y-3">
          <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
            <div className="md:col-span-2">
              <label
                htmlFor={newRecipientInputId}
                className="mb-1 block text-xs font-medium text-slate-200"
              >
                Proposed New Recipient (G…)
              </label>
              <div className="flex flex-col gap-2 sm:flex-row">
                <input
                  id={newRecipientInputId}
                  type="text"
                  required
                  value={newRecipient}
                  onChange={(e) => {
                    setNewRecipient(e.target.value);
                    setProposedTrustline(null);
                  }}
                  placeholder="G..."
                  className="min-w-0 flex-1 rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 font-mono text-xs text-slate-100 focus:border-sky-400 focus:outline-none"
                />
                <button
                  type="button"
                  onClick={() => void handleCheckProposedTrustline()}
                  disabled={checkingProposedTrustline || !newRecipient.trim()}
                  className="shrink-0 rounded-lg border border-slate-700 bg-slate-800 px-3 py-2 text-xs text-slate-200 hover:border-slate-500 focus:outline-none focus:ring-2 focus:ring-sky-400 disabled:opacity-50"
                >
                  {checkingProposedTrustline ? 'Checking…' : 'Check RSDEMO Trustline'}
                </button>
              </div>
            </div>

            <div>
              <label
                htmlFor={proposalNonceInputId}
                className="mb-1 block text-xs font-medium text-slate-200"
              >
                Proposal Nonce (u64)
              </label>
              <input
                id={proposalNonceInputId}
                type="text"
                required
                value={proposalNonce}
                onChange={(e) => setProposalNonce(e.target.value)}
                className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 font-mono text-xs text-slate-100 focus:border-sky-400 focus:outline-none"
              />
            </div>
          </div>

          {proposedTrustline && (
            <div
              className={`rounded-lg border px-3 py-2 text-xs ${
                proposedTrustline.hasTrustline && proposedTrustline.isAuthorized
                  ? 'border-emerald-500/40 bg-emerald-950/25 text-emerald-200'
                  : 'border-amber-500/45 bg-amber-950/35 text-amber-200'
              }`}
            >
              {proposedTrustline.hasTrustline && proposedTrustline.isAuthorized
                ? `✓ Proposed recipient holds an authorized RSDEMO trustline (balance: ${proposedTrustline.balance ?? '0'}).`
                : !proposedTrustline.accountExists
                  ? '⚠ Preflight Warning: Proposed recipient account does not exist on Stellar Testnet yet.'
                  : '⚠ Preflight Warning: Proposed recipient lacks an authorized RSDEMO trustline. Settlement will fail until trustline is established.'}
            </div>
          )}

          <button
            type="submit"
            disabled={
              proposingRoute ||
              !(merchant?.merchantId || lookupId.trim()) ||
              Boolean(merchant && walletSession && !isMerchantAdminMatch)
            }
            className="rounded-lg bg-sky-500 px-4 py-2 text-xs font-semibold text-slate-950 hover:bg-sky-400 focus:outline-none focus:ring-2 focus:ring-sky-400 disabled:cursor-not-allowed disabled:opacity-50"
          >
            {!walletSession
              ? 'Connect Admin Wallet to Propose Route'
              : proposingRoute
                ? 'Proposing…'
                : 'Propose Route'}
          </button>
        </form>
      </section>

      {/* 3. Payment Request Generator (UJ-02, DEC-10) */}
      <section className="rounded-xl border border-slate-800 bg-slate-900/50 p-5">
        <h2 className="text-base font-semibold text-white">
          3. Payment Request Generator (Stateless Link)
        </h2>
        <p className="mt-1 text-xs text-slate-400">
          Computes canonical <code className="text-slate-200">invoice_key</code> and{' '}
          <code className="text-slate-200">invoice_digest</code> and encodes a stateless{' '}
          <code className="text-sky-300">/pay/:requestId#p=…</code> link (metadata stays in the URL
          fragment).
        </p>

        <form onSubmit={(e) => void handleGenerateRequest(e)} className="mt-4 space-y-3">
          <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
            <div>
              <label
                htmlFor={reqMerchantIdInputId}
                className="mb-1 block text-xs font-medium text-slate-200"
              >
                Merchant ID (64-char hex)
              </label>
              <input
                id={reqMerchantIdInputId}
                type="text"
                required
                value={reqMerchantId}
                onChange={(e) => setReqMerchantId(e.target.value)}
                placeholder="64 lowercase hex chars"
                className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 font-mono text-xs text-slate-100 focus:border-sky-400 focus:outline-none"
              />
            </div>

            <div>
              <label
                htmlFor={reqInvoiceIdInputId}
                className="mb-1 block text-xs font-medium text-slate-200"
              >
                Supplier Invoice ID
              </label>
              <input
                id={reqInvoiceIdInputId}
                type="text"
                required
                value={reqInvoiceId}
                onChange={(e) => setReqInvoiceId(e.target.value)}
                placeholder="INV-2026-001"
                className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 font-mono text-xs text-slate-100 focus:border-sky-400 focus:outline-none"
              />
            </div>

            <div>
              <label
                htmlFor={reqBuyerInputId}
                className="mb-1 block text-xs font-medium text-slate-200"
              >
                Buyer Account (G…)
              </label>
              <input
                id={reqBuyerInputId}
                type="text"
                required
                value={reqBuyer}
                onChange={(e) => setReqBuyer(e.target.value)}
                placeholder="G..."
                className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 font-mono text-xs text-slate-100 focus:border-sky-400 focus:outline-none"
              />
            </div>

            <div>
              <label
                htmlFor={reqRecipientInputId}
                className="mb-1 block text-xs font-medium text-slate-200"
              >
                Claimed Receiving Address (G…)
              </label>
              <input
                id={reqRecipientInputId}
                type="text"
                required
                value={reqRecipient}
                onChange={(e) => setReqRecipient(e.target.value)}
                placeholder="G..."
                className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 font-mono text-xs text-slate-100 focus:border-sky-400 focus:outline-none"
              />
            </div>

            <div>
              <label
                htmlFor={reqAmountDisplayInputId}
                className="mb-1 block text-xs font-medium text-slate-200"
              >
                Amount ({appConfig.allowedAssetLabel})
              </label>
              <input
                id={reqAmountDisplayInputId}
                type="text"
                required
                value={reqAmountDisplay}
                onChange={(e) => setReqAmountDisplay(e.target.value)}
                placeholder="25.00"
                className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 font-mono text-xs text-slate-100 focus:border-sky-400 focus:outline-none"
              />
            </div>

            <div className="grid grid-cols-2 gap-2">
              <div>
                <label
                  htmlFor={reqRouteVersionInputId}
                  className="mb-1 block text-xs font-medium text-slate-200"
                >
                  Route Version
                </label>
                <input
                  id={reqRouteVersionInputId}
                  type="number"
                  min={1}
                  required
                  value={reqRouteVersion}
                  onChange={(e) => setReqRouteVersion(e.target.value)}
                  className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 font-mono text-xs text-slate-100 focus:border-sky-400 focus:outline-none"
                />
              </div>
              <div>
                <label
                  htmlFor={reqExpiryHoursInputId}
                  className="mb-1 block text-xs font-medium text-slate-200"
                >
                  Expires In (hours)
                </label>
                <input
                  id={reqExpiryHoursInputId}
                  type="number"
                  min={1}
                  max={2160}
                  required
                  value={reqExpiryHours}
                  onChange={(e) => setReqExpiryHours(e.target.value)}
                  className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 font-mono text-xs text-slate-100 focus:border-sky-400 focus:outline-none"
                />
              </div>
            </div>
          </div>

          <div>
            <label
              htmlFor={reqMemoInputId}
              className="mb-1 block text-xs font-medium text-slate-200"
            >
              Memo (optional)
            </label>
            <input
              id={reqMemoInputId}
              type="text"
              value={reqMemo}
              onChange={(e) => setReqMemo(e.target.value)}
              placeholder="Optional invoice description"
              className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-slate-100 focus:border-sky-400 focus:outline-none"
            />
          </div>

          <button
            type="submit"
            disabled={generatingReq}
            className="rounded-lg bg-emerald-500 px-4 py-2 text-xs font-semibold text-slate-950 hover:bg-emerald-400 focus:outline-none focus:ring-2 focus:ring-emerald-400 disabled:opacity-50"
          >
            {generatingReq ? 'Computing Commitments…' : 'Generate Payment Request Link'}
          </button>
        </form>

        {generatedReq && (
          <div className="mt-5 space-y-3 rounded-xl border border-emerald-500/35 bg-slate-950/80 p-4 text-xs">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="font-semibold text-emerald-300">
                ✓ Stateless Payment Request Ready
              </span>
              <button
                type="button"
                onClick={() => onNavigate(generatedReq.relativePath)}
                className="rounded-lg border border-sky-400/50 bg-sky-500/20 px-3 py-1.5 font-semibold text-sky-100 hover:bg-sky-500/30"
              >
                Open Buyer Review Page →
              </button>
            </div>

            <div>
              <div className="mb-1 flex items-center justify-between text-slate-400">
                <span>Shareable Payment Request Link</span>
                <button
                  type="button"
                  onClick={() => void copyText(generatedReq.url, 'url')}
                  className="rounded border border-slate-700 bg-slate-800 px-2 py-0.5 text-[11px] text-slate-200 hover:border-slate-500"
                >
                  {copiedField === 'url' ? 'Copied' : 'Copy Link'}
                </button>
              </div>
              <code className="block break-all rounded-lg border border-slate-800 bg-slate-900 p-2.5 font-mono text-[11px] text-sky-200">
                {generatedReq.url}
              </code>
            </div>

            <div className="grid grid-cols-1 gap-2 md:grid-cols-2">
              <div>
                <span className="text-slate-400">invoice_key (SHA-256)</span>
                <code className="mt-0.5 block break-all font-mono text-[11px] text-slate-200">
                  {generatedReq.invoiceKeyHex}
                </code>
              </div>
              <div>
                <span className="text-slate-400">invoice_digest (JCS SHA-256)</span>
                <code className="mt-0.5 block break-all font-mono text-[11px] text-slate-200">
                  {generatedReq.invoiceDigestHex}
                </code>
              </div>
            </div>

            <details>
              <summary className="cursor-pointer font-medium text-slate-300 hover:text-white">
                Copyable PaymentRequestPayload JSON
              </summary>
              <div className="mt-2 space-y-2">
                <button
                  type="button"
                  onClick={() => void copyText(generatedReq.payloadJson, 'json')}
                  className="rounded border border-slate-700 bg-slate-800 px-2.5 py-1 text-[11px] text-slate-200 hover:border-slate-500"
                >
                  {copiedField === 'json' ? 'Copied JSON' : 'Copy JSON'}
                </button>
                <pre className="max-h-56 overflow-auto rounded-lg border border-slate-800 bg-slate-900 p-3 font-mono text-[11px] text-slate-200">
                  {generatedReq.payloadJson}
                </pre>
              </div>
            </details>
          </div>
        )}
      </section>
    </div>
  );
}

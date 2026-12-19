import { useCallback, useEffect, useId, useMemo, useState, type FormEvent } from 'react';
import { ErrorAlert } from '../components/ErrorAlert.tsx';
import { StatusBadge } from '../components/StatusBadge.tsx';
import { explorerAccountUrl, explorerContractUrl, explorerTxUrl, getAppConfig } from '../lib/config.ts';
import { createRouteSealClient } from '../lib/contract/index.ts';
import { mapRouteSealError } from '../lib/errors/index.ts';
import type {
  ContractConfig,
  Merchant,
  RouteProposal,
  RouteSealUiError,
} from '../lib/types.ts';
import type { WalletAdapter, WalletSession } from '../lib/wallet/index.ts';

export interface IssuerPageProps {
  walletSession: WalletSession | null;
  walletAdapter: WalletAdapter | null;
  onConnectWallet: () => void;
}

function randomHex32(): string {
  const bytes = new Uint8Array(32);
  if (typeof globalThis.crypto?.getRandomValues === 'function') {
    globalThis.crypto.getRandomValues(bytes);
  } else {
    for (let i = 0; i < bytes.length; i++) {
      bytes[i] = Math.floor(Math.random() * 256);
    }
  }
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

export function IssuerPage({
  walletSession,
  walletAdapter,
  onConnectWallet,
}: IssuerPageProps) {
  const appConfig = useMemo(() => getAppConfig(), []);
  const client = useMemo(
    () => createRouteSealClient({ config: appConfig, wallet: walletAdapter }),
    [appConfig, walletAdapter],
  );

  const [contractConfig, setContractConfig] = useState<ContractConfig | null>(null);
  const [configLoading, setConfigLoading] = useState<boolean>(false);
  const [error, setError] = useState<RouteSealUiError | null>(null);
  const [successNotice, setSuccessNotice] = useState<{ message: string; txHash: string } | null>(
    null,
  );

  const pmMerchantIdInputId = useId();
  const pmIdentityDigestInputId = useId();
  const pmAdminInputId = useId();
  const pmRecipientInputId = useId();
  const arMerchantIdInputId = useId();
  const arProposalNonceInputId = useId();
  const rmMerchantIdInputId = useId();
  const rmConfirmedInputId = useId();

  // Propose merchant state
  const [pmMerchantId, setPmMerchantId] = useState<string>('');
  const [pmAdmin, setPmAdmin] = useState<string>('');
  const [pmRecipient, setPmRecipient] = useState<string>('');
  const [pmIdentityDigest, setPmIdentityDigest] = useState<string>('');
  const [pmSubmitting, setPmSubmitting] = useState<boolean>(false);

  // Approve route state
  const [arMerchantId, setArMerchantId] = useState<string>('');
  const [arProposalNonce, setArProposalNonce] = useState<string>('');
  const [arMerchant, setArMerchant] = useState<Merchant | null>(null);
  const [arProposal, setArProposal] = useState<RouteProposal | null>(null);
  const [arLookedUpId, setArLookedUpId] = useState<string>('');
  const [arLoading, setArLoading] = useState<boolean>(false);
  const [arSubmitting, setArSubmitting] = useState<boolean>(false);

  // Revoke merchant state
  const [rmMerchantId, setRmMerchantId] = useState<string>('');
  const [rmConfirmed, setRmConfirmed] = useState<boolean>(false);
  const [rmSubmitting, setRmSubmitting] = useState<boolean>(false);

  const loadConfig = useCallback(async () => {
    setConfigLoading(true);
    setError(null);
    try {
      const cfg = await client.getConfig();
      setContractConfig(cfg);
    } catch (err) {
      setError(mapRouteSealError(err, { method: 'get_config' }));
    } finally {
      setConfigLoading(false);
    }
  }, [client]);

  useEffect(() => {
    if (typeof window !== 'undefined') {
      void loadConfig();
    }
  }, [loadConfig]);

  const isIssuerMatch =
    Boolean(walletSession && contractConfig) &&
    walletSession?.address === contractConfig?.issuer;

  const canSignAsIssuer = Boolean(walletSession && (!contractConfig || isIssuerMatch));

  const handleProposeMerchant = async (e: FormEvent) => {
    e.preventDefault();
    if (!walletSession) {
      onConnectWallet();
      return;
    }
    setError(null);
    setSuccessNotice(null);
    setPmSubmitting(true);
    try {
      const res = await client.proposeMerchant({
        signerAddress: walletSession.address,
        merchantId: pmMerchantId.trim(),
        admin: pmAdmin.trim(),
        initialRecipient: pmRecipient.trim(),
        identityDigest: pmIdentityDigest.trim(),
      });
      setSuccessNotice({
        message: `Proposed merchant ${pmMerchantId.trim()} (awaiting admin acceptance).`,
        txHash: res.txHash,
      });
    } catch (err) {
      setError(mapRouteSealError(err, { method: 'propose_merchant' }));
    } finally {
      setPmSubmitting(false);
    }
  };

  const handleLookupProposal = async () => {
    const id = arMerchantId.trim();
    if (!id) return;
    setError(null);
    setArLoading(true);
    try {
      const [merchant, proposal] = await Promise.all([
        client.getMerchant(id),
        client.getRouteProposal(id),
      ]);
      setArMerchant(merchant);
      setArProposal(proposal);
      setArLookedUpId(id);
      if (proposal) {
        setArProposalNonce(proposal.proposalNonce);
      }
    } catch (err) {
      setError(mapRouteSealError(err, { method: 'get_route_proposal' }));
    } finally {
      setArLoading(false);
    }
  };

  const handleApproveRoute = async (e: FormEvent) => {
    e.preventDefault();
    if (!walletSession) {
      onConnectWallet();
      return;
    }
    setError(null);
    setSuccessNotice(null);
    setArSubmitting(true);
    try {
      const res = await client.approveRoute({
        signerAddress: walletSession.address,
        merchantId: arMerchantId.trim(),
        proposalNonce: arProposalNonce.trim(),
      });
      setArMerchant(res.returnValue);
      setArProposal(null);
      setSuccessNotice({
        message: `Approved route v${res.returnValue.routeVersion} for merchant ${res.returnValue.merchantId}.`,
        txHash: res.txHash,
      });
    } catch (err) {
      setError(mapRouteSealError(err, { method: 'approve_route' }));
    } finally {
      setArSubmitting(false);
    }
  };

  const handleRevokeMerchant = async (e: FormEvent) => {
    e.preventDefault();
    if (!walletSession) {
      onConnectWallet();
      return;
    }
    setError(null);
    setSuccessNotice(null);
    setRmSubmitting(true);
    try {
      const res = await client.revokeMerchant({
        signerAddress: walletSession.address,
        merchantId: rmMerchantId.trim(),
      });
      setRmConfirmed(false);
      setSuccessNotice({
        message: `Merchant ${rmMerchantId.trim()} permanently revoked on Stellar Testnet.`,
        txHash: res.txHash,
      });
    } catch (err) {
      setError(mapRouteSealError(err, { method: 'revoke_merchant' }));
    } finally {
      setRmSubmitting(false);
    }
  };

  return (
    <div className="space-y-6">
      <header className="flex flex-col gap-3 border-b border-slate-800 pb-5 sm:flex-row sm:items-start sm:justify-between">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <h1 className="text-2xl font-semibold text-white">Demo Issuer Console</h1>
            <span className="rounded-full border border-amber-400/40 bg-amber-500/15 px-2.5 py-0.5 text-xs font-medium text-amber-200">
              Demo issuer attested (not legal KYB)
            </span>
          </div>
          <p className="mt-1 text-sm text-slate-300">
            Onboard suppliers, approve pending route updates, or revoke compromised merchants on
            Stellar Testnet.
          </p>
        </div>

        <button
          type="button"
          onClick={() => void loadConfig()}
          disabled={configLoading}
          className="shrink-0 self-start rounded-lg border border-slate-700 bg-slate-900 px-3 py-1.5 text-xs font-medium text-slate-200 hover:border-slate-500 hover:text-white focus:outline-none focus:ring-2 focus:ring-sky-400"
        >
          {configLoading ? 'Refreshing…' : 'Refresh On-Chain Config'}
        </button>
      </header>

      {/* Live On-Chain Config & Issuer Signer Guard */}
      <section className="rounded-xl border border-slate-800 bg-slate-900/50 p-5">
        <h2 className="text-sm font-semibold text-white">On-Chain Contract Config (DEC-12)</h2>
        {contractConfig ? (
          <dl className="mt-3 grid grid-cols-1 gap-3 text-xs md:grid-cols-2">
            <div className="rounded-lg border border-slate-800 bg-slate-950/60 p-3">
              <dt className="text-slate-400">Authorized Demo Issuer (Config.issuer)</dt>
              <dd className="mt-1 break-all font-mono text-slate-100">
                <a
                  href={explorerAccountUrl(contractConfig.issuer, appConfig.explorerBaseUrl)}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="text-sky-300 underline hover:text-sky-200"
                >
                  {contractConfig.issuer}
                </a>
              </dd>
            </div>
            <div className="rounded-lg border border-slate-800 bg-slate-950/60 p-3">
              <dt className="text-slate-400">Allowed Settlement Asset (Config.allowed_asset)</dt>
              <dd className="mt-1 break-all font-mono text-slate-100">
                <a
                  href={explorerContractUrl(contractConfig.allowedAsset, appConfig.explorerBaseUrl)}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="text-sky-300 underline hover:text-sky-200"
                >
                  {contractConfig.allowedAsset}
                </a>
              </dd>
            </div>
          </dl>
        ) : (
          <p className="mt-2 text-xs text-slate-400">
            {configLoading ? 'Loading Config from Stellar Testnet…' : 'Config not loaded yet.'}
          </p>
        )}

        {/* Role Guard Banner */}
        {!walletSession ? (
          <div className="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-lg border border-sky-500/35 bg-sky-950/30 px-4 py-3 text-xs text-sky-100">
            <span>Connect the Demo Issuer Testnet wallet to sign issuer transactions.</span>
            <button
              type="button"
              onClick={onConnectWallet}
              className="rounded-lg border border-sky-400/50 bg-sky-500/20 px-3 py-1.5 font-semibold text-sky-100 hover:bg-sky-500/30 focus:outline-none focus:ring-2 focus:ring-sky-400"
            >
              Connect Issuer Wallet
            </button>
          </div>
        ) : contractConfig && !isIssuerMatch ? (
          <div
            role="alert"
            className="mt-4 rounded-lg border border-amber-500/45 bg-amber-950/35 px-4 py-3 text-xs text-amber-100"
          >
            <p className="font-semibold text-amber-200">
              Issuer Signer Mismatch — Issuer actions disabled
            </p>
            <p className="mt-1 break-all font-mono text-[11px]">
              Connected: {walletSession.address}
            </p>
            <p className="break-all font-mono text-[11px] text-amber-200">
              Required Config.issuer: {contractConfig.issuer}
            </p>
          </div>
        ) : walletSession && contractConfig ? (
          <div className="mt-4 rounded-lg border border-emerald-500/35 bg-emerald-950/25 px-4 py-2.5 text-xs text-emerald-200">
            ✓ Connected wallet matches <code className="font-mono">Config.issuer</code>.
          </div>
        ) : null}
      </section>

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

      {/* 1. Propose Merchant */}
      <section className="rounded-xl border border-slate-800 bg-slate-900/50 p-5">
        <h2 className="text-base font-semibold text-white">1. Propose Merchant (propose_merchant)</h2>
        <p className="mt-1 text-xs text-slate-400">
          Creates a pending merchant registration. The designated supplier admin must accept it on{' '}
          <code className="text-slate-200">/supplier</code> before mandates can be created.
        </p>

        <form onSubmit={(e) => void handleProposeMerchant(e)} className="mt-4 space-y-3">
          <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
            <div>
              <label
                htmlFor={pmMerchantIdInputId}
                className="mb-1 block text-xs font-medium text-slate-200"
              >
                Merchant ID (64-char hex)
              </label>
              <div className="flex gap-2">
                <input
                  id={pmMerchantIdInputId}
                  type="text"
                  required
                  value={pmMerchantId}
                  onChange={(e) => setPmMerchantId(e.target.value)}
                  placeholder="64 lowercase hex chars"
                  className="min-w-0 flex-1 rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 font-mono text-xs text-slate-100 focus:border-sky-400 focus:outline-none"
                />
                <button
                  type="button"
                  onClick={() => setPmMerchantId(randomHex32())}
                  className="shrink-0 rounded-lg border border-slate-700 bg-slate-800 px-2.5 py-2 text-xs text-slate-200 hover:border-slate-500 focus:outline-none focus:ring-2 focus:ring-sky-400"
                >
                  Random
                </button>
              </div>
            </div>

            <div>
              <label
                htmlFor={pmIdentityDigestInputId}
                className="mb-1 block text-xs font-medium text-slate-200"
              >
                Identity Digest (64-char hex)
              </label>
              <div className="flex gap-2">
                <input
                  id={pmIdentityDigestInputId}
                  type="text"
                  required
                  value={pmIdentityDigest}
                  onChange={(e) => setPmIdentityDigest(e.target.value)}
                  placeholder="64 lowercase hex chars"
                  className="min-w-0 flex-1 rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 font-mono text-xs text-slate-100 focus:border-sky-400 focus:outline-none"
                />
                <button
                  type="button"
                  onClick={() => setPmIdentityDigest(randomHex32())}
                  className="shrink-0 rounded-lg border border-slate-700 bg-slate-800 px-2.5 py-2 text-xs text-slate-200 hover:border-slate-500 focus:outline-none focus:ring-2 focus:ring-sky-400"
                >
                  Random
                </button>
              </div>
            </div>

            <div>
              <label
                htmlFor={pmAdminInputId}
                className="mb-1 block text-xs font-medium text-slate-200"
              >
                Supplier Admin Address (G…)
              </label>
              <input
                id={pmAdminInputId}
                type="text"
                required
                value={pmAdmin}
                onChange={(e) => setPmAdmin(e.target.value)}
                placeholder="G..."
                className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 font-mono text-xs text-slate-100 focus:border-sky-400 focus:outline-none"
              />
            </div>

            <div>
              <label
                htmlFor={pmRecipientInputId}
                className="mb-1 block text-xs font-medium text-slate-200"
              >
                Initial Receiving Address (G…)
              </label>
              <input
                id={pmRecipientInputId}
                type="text"
                required
                value={pmRecipient}
                onChange={(e) => setPmRecipient(e.target.value)}
                placeholder="G..."
                className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 font-mono text-xs text-slate-100 focus:border-sky-400 focus:outline-none"
              />
            </div>
          </div>

          <button
            type="submit"
            disabled={pmSubmitting || !canSignAsIssuer}
            className="rounded-lg bg-sky-500 px-4 py-2 text-xs font-semibold text-slate-950 hover:bg-sky-400 focus:outline-none focus:ring-2 focus:ring-sky-400 disabled:cursor-not-allowed disabled:opacity-50"
          >
            {pmSubmitting ? 'Submitting propose_merchant…' : 'Propose Merchant'}
          </button>
        </form>
      </section>

      {/* 2. Approve Route */}
      <section className="rounded-xl border border-slate-800 bg-slate-900/50 p-5">
        <h2 className="text-base font-semibold text-white">2. Approve Route Update (approve_route)</h2>
        <p className="mt-1 text-xs text-slate-400">
          Look up a merchant’s pending <code className="text-slate-200">RouteProposal</code> and
          activate it, strictly incrementing <code className="text-slate-200">route_version</code>.
        </p>

        <form onSubmit={(e) => void handleApproveRoute(e)} className="mt-4 space-y-3">
          <div className="flex flex-col gap-2 sm:flex-row">
            <label htmlFor={arMerchantIdInputId} className="sr-only">
              Merchant ID (64-char hex)
            </label>
            <input
              id={arMerchantIdInputId}
              type="text"
              required
              value={arMerchantId}
              onChange={(e) => setArMerchantId(e.target.value)}
              placeholder="Merchant ID (64-char hex)"
              className="min-w-0 flex-1 rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 font-mono text-xs text-slate-100 focus:border-sky-400 focus:outline-none"
            />
            <button
              type="button"
              onClick={() => void handleLookupProposal()}
              disabled={arLoading || !arMerchantId.trim()}
              className="shrink-0 rounded-lg border border-slate-700 bg-slate-800 px-3.5 py-2 text-xs font-medium text-slate-200 hover:border-slate-500 focus:outline-none focus:ring-2 focus:ring-sky-400 disabled:opacity-50"
            >
              {arLoading ? 'Loading…' : 'Inspect Pending Route'}
            </button>
          </div>

          {arMerchant && (
            <div className="rounded-lg border border-slate-800 bg-slate-950/70 p-3 text-xs space-y-1">
              <div className="flex items-center gap-2">
                <span className="font-semibold text-white">Current Merchant:</span>
                <StatusBadge status={arMerchant.status} />
                <span className="font-mono text-slate-300">route_version={arMerchant.routeVersion}</span>
              </div>
              <div className="break-all font-mono text-slate-300">
                Active Recipient: {arMerchant.activeRecipient}
              </div>
            </div>
          )}

          {arProposal ? (
            <div className="rounded-lg border border-amber-500/35 bg-amber-950/20 p-3 text-xs space-y-1">
              <div className="font-semibold text-amber-200">Pending RouteProposal Found</div>
              <div className="break-all font-mono text-slate-200">
                Proposed Recipient: {arProposal.proposedRecipient}
              </div>
              <div className="font-mono text-slate-300">
                Proposal Nonce: {arProposal.proposalNonce} · Created Ledger: {arProposal.createdLedger}
              </div>
            </div>
          ) : arMerchant ? (
            <p className="text-xs text-slate-400">No pending RouteProposal on-chain for this merchant.</p>
          ) : arLookedUpId && !arLoading ? (
            <p className="text-xs text-slate-400">
              No merchant found on Stellar Testnet for{' '}
              <code className="break-all font-mono text-slate-300">{arLookedUpId}</code>.
            </p>
          ) : null}

          <div className="flex flex-col gap-3 sm:flex-row sm:items-end">
            <div className="flex-1">
              <label
                htmlFor={arProposalNonceInputId}
                className="mb-1 block text-xs font-medium text-slate-200"
              >
                Proposal Nonce (u64)
              </label>
              <input
                id={arProposalNonceInputId}
                type="text"
                required
                value={arProposalNonce}
                onChange={(e) => setArProposalNonce(e.target.value)}
                placeholder="e.g. 1"
                className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 font-mono text-xs text-slate-100 focus:border-sky-400 focus:outline-none"
              />
            </div>

            <button
              type="submit"
              disabled={arSubmitting || !canSignAsIssuer}
              className="rounded-lg bg-sky-500 px-4 py-2 text-xs font-semibold text-slate-950 hover:bg-sky-400 focus:outline-none focus:ring-2 focus:ring-sky-400 disabled:cursor-not-allowed disabled:opacity-50"
            >
              {arSubmitting ? 'Approving…' : 'Approve Route'}
            </button>
          </div>
        </form>
      </section>

      {/* 3. Revoke Merchant */}
      <section className="rounded-xl border border-rose-500/35 bg-rose-950/15 p-5">
        <h2 className="text-base font-semibold text-white">3. Revoke Merchant (revoke_merchant)</h2>
        <div className="mt-2 rounded-lg border border-rose-500/35 bg-rose-950/40 p-3 text-xs text-rose-100">
          <strong className="text-rose-200">Terminal Revocation Warning:</strong> Revoking a merchant
          is permanent on Stellar Testnet. All open mandates for this merchant immediately become{' '}
          <strong>Blocked</strong> and cannot be settled, and no new mandates can be created.
        </div>

        <form onSubmit={(e) => void handleRevokeMerchant(e)} className="mt-4 space-y-3">
          <div>
            <label
              htmlFor={rmMerchantIdInputId}
              className="mb-1 block text-xs font-medium text-slate-200"
            >
              Merchant ID (64-char hex)
            </label>
            <input
              id={rmMerchantIdInputId}
              type="text"
              required
              value={rmMerchantId}
              onChange={(e) => setRmMerchantId(e.target.value)}
              placeholder="64 lowercase hex chars"
              className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 font-mono text-xs text-slate-100 focus:border-rose-400 focus:outline-none"
            />
          </div>

          <label htmlFor={rmConfirmedInputId} className="flex items-center gap-2 text-xs text-slate-200">
            <input
              id={rmConfirmedInputId}
              type="checkbox"
              checked={rmConfirmed}
              onChange={(e) => setRmConfirmed(e.target.checked)}
              className="h-4 w-4 rounded border-slate-600 bg-slate-950 text-rose-500 focus:ring-2 focus:ring-rose-400"
            />
            I understand that revoking this merchant is permanent on Stellar Testnet.
          </label>

          <button
            type="submit"
            disabled={rmSubmitting || !rmConfirmed || !canSignAsIssuer}
            className="rounded-lg border border-rose-400/50 bg-rose-600 px-4 py-2 text-xs font-semibold text-white hover:bg-rose-500 focus:outline-none focus:ring-2 focus:ring-rose-400 disabled:cursor-not-allowed disabled:opacity-50"
          >
            {rmSubmitting ? 'Revoking…' : 'Revoke Merchant'}
          </button>
        </form>
      </section>
    </div>
  );
}

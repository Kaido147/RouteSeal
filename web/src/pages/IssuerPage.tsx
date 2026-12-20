import { Button } from '../components/Button';
import { AddressChip } from '../components/AddressChip';
import { Card } from '../components/Card';
import { SectionHeader } from '../components/SectionHeader';
import { WalletPanel } from '../components/WalletPanel';
import { Field, account, hex, TransactionNotice } from '../components/Field';
import { signerMatches, reviewedProposal } from '../components/guards';
import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { ErrorAlert } from '../components/ErrorAlert.tsx';
import { StatusBadge } from '../components/StatusBadge.tsx';
import { getAppConfig } from '../lib/config.ts';
import { createRouteSealClient } from '../lib/contract/index.ts';
import { mapRouteSealError } from '../lib/errors/index.ts';
import type { ContractConfig, Merchant, RouteProposal, RouteSealUiError } from '../lib/types.ts';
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

export function IssuerPage({ walletSession, walletAdapter, onConnectWallet }: IssuerPageProps) {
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

  const configRequest = useRef(0);
  const loadConfig = useCallback(async () => {
    const request = ++configRequest.current;
    setConfigLoading(true);
    setContractConfig(null);
    setError(null);
    try {
      const cfg = await client.getConfig();
      if (request === configRequest.current) setContractConfig(cfg);
    } catch (err) {
      if (request === configRequest.current)
        setError(mapRouteSealError(err, { method: 'get_config' }));
    } finally {
      if (request === configRequest.current) setConfigLoading(false);
    }
  }, [client]);

  useEffect(() => {
    if (typeof window !== 'undefined') {
      void loadConfig();
    }
  }, [loadConfig]);

  const [task, setTask] = useState('Register supplier');
  const busy = pmSubmitting || arSubmitting || rmSubmitting || arLoading;
  const canSignAsIssuer =
    !busy && !configLoading && signerMatches(walletSession?.address, contractConfig?.issuer);
  const inspected = reviewedProposal(arMerchantId, arMerchant, arProposal, arProposalNonce);
  function resetReview() {
    setArMerchant(null);
    setArProposal(null);
    setArProposalNonce('');
    setArLookedUpId('');
  }
  const handleProposeMerchant = async (e: FormEvent) => {
    e.preventDefault();
    if (!walletSession) {
      onConnectWallet();
      return;
    }
    setError(null);
    setSuccessNotice(null);
    if (!canSignAsIssuer) return;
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
    resetReview();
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
    if (!canSignAsIssuer || !inspected) return;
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
    if (!canSignAsIssuer || !rmConfirmed) return;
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
      <SectionHeader
        title="Demo issuer workspace"
        kicker="Issuer operations"
        description="Register a supplier, inspect a receiving route or revoke access. Demo attestations do not establish legal KYB."
      />
      <WalletPanel
        role="issuer"
        required={contractConfig?.issuer}
        account={walletSession?.address}
        connect={onConnectWallet}
        busy={busy}
      />
      <div className="grid items-start gap-6 lg:grid-cols-[1fr_2fr]">
        <Card className="operator-menu space-y-5">
          <h2>Issuer tasks</h2>
          <div className="grid gap-2">
            {['Register supplier', 'Approve route', 'Revoke supplier'].map((name) => (
              <Button
                key={name}
                disabled={busy}
                aria-pressed={task === name}
                className={task === name ? '' : 'quiet'}
                onClick={() => {
                  setTask(name);
                  setError(null);
                  setSuccessNotice(null);
                  setRmConfirmed(false);
                  resetReview();
                }}
              >
                {name}
              </Button>
            ))}
          </div>
          <div className="space-y-2 border-t border-line pt-4">
            <h3>Contract configuration</h3>
            {contractConfig && (
              <>
                <p className="muted">Required issuer</p>
                <AddressChip value={contractConfig.issuer} />
                <p className="muted">Allowed token · Schema {contractConfig.schemaVersion}</p>
                <AddressChip value={contractConfig.allowedAsset} label="asset" />
              </>
            )}
            <Button
              className="outline-btn small"
              busy={configLoading}
              disabled={busy}
              onClick={loadConfig}
            >
              {configLoading ? 'Checking permissions…' : 'Refresh configuration'}
            </Button>
          </div>
        </Card>
        <Card className="space-y-5">
          <h2>{task}</h2>
          <p className="muted">
            {task === 'Revoke supplier'
              ? 'Review the merchant ID carefully. Revocation blocks future settlement.'
              : 'Review the account details before signing with the configured demo issuer.'}
          </p>
          <ErrorAlert error={error} />
          <TransactionNotice notice={successNotice} />
          <fieldset disabled={busy}>
            {task === 'Register supplier' ? (
              <form className="space-y-4" onSubmit={handleProposeMerchant}>
                <Field
                  label="Merchant ID"
                  value={pmMerchantId}
                  change={setPmMerchantId}
                  pattern={hex}
                />
                <Button
                  className="outline-btn small"
                  onClick={() => setPmMerchantId(randomHex32())}
                >
                  Generate merchant ID
                </Button>
                <Field
                  label="Supplier admin"
                  pattern={account}
                  value={pmAdmin}
                  change={setPmAdmin}
                />
                <Field
                  label="Initial receiving account"
                  pattern={account}
                  value={pmRecipient}
                  change={setPmRecipient}
                />
                <Field
                  label="Identity digest"
                  pattern={hex}
                  value={pmIdentityDigest}
                  change={setPmIdentityDigest}
                />
                <Button
                  className="outline-btn small"
                  onClick={() => setPmIdentityDigest(randomHex32())}
                >
                  Generate demo digest
                </Button>
                <p className="notice">
                  Review the admin and receiving account above. This proposal requires separate
                  supplier acceptance and authorizes no payment.
                </p>
                <Button type="submit" disabled={!canSignAsIssuer}>
                  Propose merchant
                </Button>
              </form>
            ) : task === 'Approve route' ? (
              <form className="space-y-4" onSubmit={handleApproveRoute}>
                <Field
                  label="Merchant ID"
                  pattern={hex}
                  value={arMerchantId}
                  change={(v) => {
                    setArMerchantId(v);
                    resetReview();
                  }}
                />
                <Button
                  className="outline-btn"
                  onClick={handleLookupProposal}
                  disabled={!arMerchantId.trim()}
                >
                  Inspect proposal
                </Button>
                {arLookedUpId && (
                  <>
                    {arMerchant && (
                      <>
                        <StatusBadge status={arMerchant.status} />
                        <p>Current route v{arMerchant.routeVersion}</p>
                        <AddressChip value={arMerchant.activeRecipient} />
                      </>
                    )}
                    {arProposal ? (
                      <div className="notice">
                        <strong>Proposed recipient · Nonce {arProposalNonce}</strong>
                        <p>
                          <AddressChip value={arProposal.proposedRecipient} />
                        </p>
                        Proposed by <AddressChip value={arProposal.proposedBy} /> at ledger{' '}
                        <code>{arProposal.createdLedger}</code>
                      </div>
                    ) : (
                      <p role="status">No pending proposal.</p>
                    )}
                  </>
                )}
                <p className="warning">
                  Inspect the active supplier and pending proposal before signing. Activation makes
                  earlier unpaid mandates stale.
                </p>
                <Button type="submit" disabled={!inspected || !canSignAsIssuer}>
                  Approve route update
                </Button>
              </form>
            ) : (
              <form className="space-y-5" onSubmit={handleRevokeMerchant}>
                <Field
                  label="Merchant ID"
                  pattern={hex}
                  value={rmMerchantId}
                  change={(v) => {
                    setRmMerchantId(v);
                    setRmConfirmed(false);
                  }}
                />
                <p className="failure">
                  Revocation permanently blocks new mandates and unsettled payments. Historical
                  settlements remain recorded.
                </p>
                <label className="flex items-center gap-3">
                  <input
                    type="checkbox"
                    required
                    checked={rmConfirmed}
                    onChange={(e) => setRmConfirmed(e.target.checked)}
                  />
                  I confirm permanent revocation for this merchant.
                </label>
                <Button
                  className="danger"
                  type="submit"
                  disabled={!rmConfirmed || !canSignAsIssuer}
                >
                  Revoke merchant
                </Button>
              </form>
            )}
          </fieldset>
          {busy && (
            <p role="status">
              {arLoading ? 'Loading proposal…' : 'Awaiting wallet and network confirmation…'}
            </p>
          )}
        </Card>
      </div>
    </div>
  );
}

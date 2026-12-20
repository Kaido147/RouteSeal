import { Button } from '../components/Button';
import { AddressChip } from '../components/AddressChip';
import { Card, Fact } from '../components/Card';
import { SectionHeader } from '../components/SectionHeader';
import { WalletPanel } from '../components/WalletPanel';
import { Field, account, hex, TransactionNotice } from '../components/Field';
import { CopyButton } from '../components/AddressChip';
import { useMemo, useState, type FormEvent } from 'react';
import { ErrorAlert } from '../components/ErrorAlert.tsx';
import { StatusBadge } from '../components/StatusBadge.tsx';
import { DEFAULT_ASSET_DECIMALS, parseDecimalToAtomic } from '../lib/amount/index.ts';
import { getAppConfig } from '../lib/config.ts';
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
  const [addingTrustline, setAddingTrustline] = useState<boolean>(false);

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
  const busy =
    accepting ||
    proposingRoute ||
    generatingReq ||
    checkingProposedTrustline ||
    isLookingUp ||
    addingTrustline;
  function resetLookup() {
    setMerchant(null);
    setPendingMerchant(null);
    setRouteProposal(null);
    setLookedUpId('');
    setGeneratedReq(null);
    setProposedTrustline(null);
    setNewRecipient('');
    setRecipientTrustline(null);
  }
  const loadMerchantState = async (merchantId: string) => {
    const cleanId = merchantId.trim();
    if (!cleanId) return;
    setError(null);
    resetLookup();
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
        setProposalNonce(
          proposal ? String(BigInt(proposal.proposalNonce) + 1n) : String(m.routeVersion + 1),
        );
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
    Boolean(walletSession && pendingMerchant) && walletSession?.address === pendingMerchant?.admin;

  const isMerchantAdminMatch =
    Boolean(walletSession && merchant) && walletSession?.address === merchant?.admin;

  const isRecipientMatch =
    Boolean(walletSession && merchant) && walletSession?.address === merchant?.activeRecipient;

  const handleAddTrustline = async () => {
    if (!walletSession) {
      onConnectWallet();
      return;
    }
    if (!merchant || !isRecipientMatch || busy) return;
    setError(null);
    setSuccessNotice(null);
    setAddingTrustline(true);
    try {
      const res = await client.submitChangeTrust(walletSession.address);
      setSuccessNotice({
        message: `Added RSDEMO trustline for ${merchant.activeRecipient}.`,
        txHash: res.txHash,
      });
      const tl = await client.checkTrustline(merchant.activeRecipient);
      setRecipientTrustline(tl);
    } catch (err) {
      setError(mapRouteSealError(err, { method: 'change_trust' }));
    } finally {
      setAddingTrustline(false);
    }
  };

  const handleAcceptMerchant = async () => {
    if (!walletSession) {
      onConnectWallet();
      return;
    }
    if (!isPendingAdminMatch || busy) return;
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
    setProposedTrustline(null);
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
    if (!isMerchantAdminMatch || merchant?.status !== 'Active' || busy) return;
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
      setProposalNonce(String(BigInt(res.returnValue.proposalNonce) + 1n));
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
    if (merchant?.status !== 'Active' || busy) return;
    setGeneratedReq(null);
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

  return (
    <div className="space-y-6">
      <SectionHeader
        kicker="Supplier operations"
        title="Supplier workspace"
        description="Load your merchant record to create a payment request or manage your receiving route."
      />
      <Card className="lookup">
        <form
          className="grid gap-4 sm:grid-cols-[1fr_auto] sm:items-start"
          onSubmit={handleLookupSubmit}
        >
          <Field
            label="Merchant ID"
            pattern={hex}
            disabled={busy}
            value={lookupId}
            change={(v) => {
              resetLookup();
              setLookupId(v);
              setSuccessNotice(null);
            }}
          />
          <Button type="submit" className="sm:mt-7" disabled={busy}>
            {isLookingUp ? 'Loading…' : 'Load merchant'}
          </Button>
        </form>
      </Card>
      <ErrorAlert error={error} onDismiss={() => setError(null)} />
      <TransactionNotice notice={successNotice} />
      {(accepting || proposingRoute || addingTrustline) && (
        <p role="status">Awaiting wallet and network confirmation…</p>
      )}
      {lookedUpId && !merchant && !pendingMerchant && (
        <p role="status" className="warning">
          No registration found. Check your merchant ID with the demo issuer.
        </p>
      )}
      {pendingMerchant && (
        <Card className="space-y-4">
          <h2>Accept registration</h2>
          <WalletPanel
            role="supplier admin"
            account={walletSession?.address}
            required={pendingMerchant.admin}
            connect={onConnectWallet}
            busy={busy}
          />
          <dl className="facts">
            <Fact label="Initial recipient">
              <AddressChip value={pendingMerchant.initialRecipient} />
            </Fact>
            <Fact label="Identity digest">
              <AddressChip value={pendingMerchant.identityDigest} />
            </Fact>
            <Fact label="Proposed by">
              <AddressChip value={pendingMerchant.proposedBy} />
            </Fact>
          </dl>
          <p>Accepting activates the initial route without moving tokens.</p>
          <Button disabled={busy || !isPendingAdminMatch} onClick={handleAcceptMerchant}>
            Accept registration
          </Button>
        </Card>
      )}
      {merchant && (
        <Card className="space-y-3">
          <div className="flex flex-wrap items-center gap-3">
            <h2>
              {merchant.status} merchant · Route v{merchant.routeVersion}
            </h2>
            <StatusBadge status={merchant.status} />
          </div>
          <p>
            Receiving account <AddressChip value={merchant.activeRecipient} />
          </p>
          {isLookingUp ? (
            <p role="status">Checking trustline…</p>
          ) : (
            <>
              <Trustline status={recipientTrustline} />
              {recipientTrustline && !recipientTrustline.hasTrustline && (
                <div className="space-y-3 pt-1">
                  <WalletPanel
                    role="receiving"
                    account={walletSession?.address}
                    required={merchant.activeRecipient}
                    connect={onConnectWallet}
                    busy={busy}
                  />
                  {!recipientTrustline.accountExists && (
                    <p className="warning">
                      This Testnet account is not funded yet. Fund it on Stellar Testnet before
                      adding the RSDEMO trustline.
                    </p>
                  )}
                  <Button
                    type="button"
                    disabled={busy || !isRecipientMatch || !recipientTrustline.accountExists}
                    busy={addingTrustline}
                    onClick={handleAddTrustline}
                  >
                    {addingTrustline ? 'Adding RSDEMO Trustline…' : 'Add RSDEMO Trustline'}
                  </Button>
                </div>
              )}
            </>
          )}
          {routeProposal && (
            <p className="warning">
              Pending proposal #{routeProposal.proposalNonce} for{' '}
              <AddressChip value={routeProposal.proposedRecipient} /> does not replace the current
              route until approved.
            </p>
          )}
          {merchant.status === 'Revoked' && (
            <p className="failure">This merchant cannot receive new protected payments.</p>
          )}
          <details>
            <summary>Registration details</summary>
            <dl className="facts">
              <Fact label="Demo issuer">
                <AddressChip value={merchant.issuer} />
              </Fact>
              <Fact label="Admin">
                <AddressChip value={merchant.admin} />
              </Fact>
              <Fact label="Identity digest">
                <AddressChip value={merchant.identityDigest} />
              </Fact>
            </dl>
          </details>
        </Card>
      )}
      {merchant?.status === 'Active' && (
        <>
          <div className="grid items-start gap-6 lg:grid-cols-[1.65fr_1fr]">
            <Card className="space-y-4">
              <p className="eyebrow">Share by link</p>
              <h2>Create payment request</h2>
              <p className="muted">
                This off-chain request authorizes no payment. The buyer checks the active route
                before approval.
              </p>
              <form onSubmit={handleGenerateRequest} onChange={() => setGeneratedReq(null)}>
                <fieldset disabled={busy} className="space-y-4">
                  <Field
                    label="Supplier invoice reference"
                    value={reqInvoiceId}
                    change={setReqInvoiceId}
                  />
                  <Field
                    label="Buyer account"
                    pattern={account}
                    value={reqBuyer}
                    change={setReqBuyer}
                  />
                  <div className="grid gap-4 sm:grid-cols-2">
                    <Field
                      label="Amount in RSDEMO"
                      inputMode="decimal"
                      value={reqAmountDisplay}
                      change={setReqAmountDisplay}
                      hint="Up to seven decimal places."
                    />
                    <Field
                      label="Expires in hours"
                      type="number"
                      min={1}
                      max={2160}
                      value={reqExpiryHours}
                      change={setReqExpiryHours}
                    />
                  </div>
                  <Field
                    label="Off-chain memo"
                    required={false}
                    value={reqMemo}
                    change={setReqMemo}
                  />
                  <Button type="submit" busy={generatingReq}>
                    {generatingReq ? 'Generating…' : 'Generate payment request'}
                  </Button>
                </fieldset>
              </form>
            </Card>
            <Card className="space-y-4">
              <p className="eyebrow">Request preview</p>
              <h2 className="font-mono">{reqAmountDisplay} RSDEMO</h2>
              <p>
                {reqInvoiceId} · Route v{reqRouteVersion}
              </p>
              <AddressChip value={reqRecipient} label="recipient" />
              <p className="muted">
                Expires {reqExpiryHours} hours after generation. No funds reserved.
              </p>
              {generatedReq && (
                <div className="space-y-3">
                  <p role="status" className="warning">
                    Share carefully. The link fragment contains the invoice and buyer details.
                  </p>
                  <CopyButton label="request link" value={generatedReq.url} />
                  <CopyButton label="JSON" value={generatedReq.payloadJson} />
                  <Button
                    className="outline-btn"
                    onClick={() => onNavigate(generatedReq.relativePath)}
                  >
                    Open buyer review
                  </Button>
                  <details>
                    <summary>Link, JSON and commitments</summary>
                    <code>{generatedReq.url}</code>
                    <pre>{generatedReq.payloadJson}</pre>Invoice key{' '}
                    <AddressChip value={generatedReq.invoiceKeyHex} /> Digest{' '}
                    <AddressChip value={generatedReq.invoiceDigestHex} />
                  </details>
                </div>
              )}
            </Card>
          </div>
          <details className="card">
            <summary>Manage receiving route</summary>
            <form onSubmit={handleProposeRoute} className="space-y-4">
              <WalletPanel
                account={walletSession?.address}
                role="supplier admin"
                required={merchant.admin}
                connect={onConnectWallet}
                busy={busy}
              />
              <Field
                label="New receiving account"
                pattern={account}
                disabled={busy}
                value={newRecipient}
                change={(v) => {
                  setProposedTrustline(null);
                  setNewRecipient(v);
                }}
              />
              <Button
                className="outline-btn"
                disabled={busy || !newRecipient}
                onClick={handleCheckProposedTrustline}
              >
                Check RSDEMO trustline
              </Button>
              {proposedTrustline && <Trustline status={proposedTrustline} />}
              <Field
                label="Proposal nonce"
                pattern="[0-9]+"
                value={proposalNonce}
                change={setProposalNonce}
                disabled={busy}
              />
              <p className="notice">
                This replaces any pending proposal. Only issuer approval changes the active route.
              </p>
              <Button type="submit" disabled={busy || !isMerchantAdminMatch}>
                Propose route
              </Button>
            </form>
          </details>
        </>
      )}
    </div>
  );
}
function Trustline({ status }: { status: TrustlineStatus | null }) {
  return status?.hasTrustline && status.isAuthorized ? (
    <p className="success">
      Authorized RSDEMO trustline · Balance <code>{status.balance}</code>
    </p>
  ) : (
    <p className="warning">
      {status
        ? 'An authorized RSDEMO trustline is required before settlement.'
        : 'Trustline unavailable. Reload the merchant to retry.'}
    </p>
  );
}

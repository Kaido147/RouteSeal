import { Button } from '../components/Button';
import { AddressChip } from '../components/AddressChip';
import { Card, Fact } from '../components/Card';
import { SectionHeader } from '../components/SectionHeader';
import { WalletPanel } from '../components/WalletPanel';
import { distinctRecipient } from '../components/guards';
import { TransactionNotice, hex, Field, account } from '../components/Field';
import { useNow } from '../components/useNow';
import { useCallback, useEffect, useRef, useMemo, useState, type FormEvent } from 'react';
import { ErrorAlert } from '../components/ErrorAlert.tsx';
import { StatusBadge } from '../components/StatusBadge.tsx';
import { DEFAULT_ASSET_DECIMALS, formatAtomicToDecimal } from '../lib/amount/index.ts';
import { getAppConfig } from '../lib/config.ts';
import { createRouteSealClient, type SacBalanceResult } from '../lib/contract/index.ts';
import { mapRouteSealError } from '../lib/errors/index.ts';
import {
  deriveMandateStatus,
  type DerivedMandateStatus,
  type InvoiceIndex,
  type Mandate,
  type Merchant,
  type RouteSealUiError,
  type SettlementReceipt,
} from '../lib/types.ts';
import type { WalletAdapter, WalletSession } from '../lib/wallet/index.ts';

export interface MandatePageProps {
  mandateId: string;
  walletSession: WalletSession | null;
  walletAdapter: WalletAdapter | null;
  onConnectWallet: () => void;
  onNavigate: (path: string) => void;
}

const STATUS_DISCLOSURE: Record<DerivedMandateStatus, { headline: string; className: string }> = {
  Active: {
    headline: 'Approved — Not Paid (No funds reserved)',
    className: 'notice',
  },
  Stale: {
    headline: 'Route Updated — Stale Mandate (Cannot Settle)',
    className: 'warning',
  },
  Blocked: {
    headline: 'Merchant Revoked — Blocked',
    className: 'failure',
  },
  Expired: {
    headline: 'Approval Expired — Cannot Settle',
    className: 'warning',
  },
  Settled: {
    headline: 'Settled — Direct Atomic Transfer Complete on Stellar Testnet',
    className: 'success',
  },
  Cancelled: {
    headline: 'Cancelled — Closed Without Payment',
    className: 'notice',
  },
};

export function MandatePage({
  mandateId,
  walletSession,
  walletAdapter,
  onConnectWallet,
  onNavigate,
}: MandatePageProps) {
  const appConfig = useMemo(() => getAppConfig(), []);
  const client = useMemo(
    () => createRouteSealClient({ config: appConfig, wallet: walletAdapter }),
    [appConfig, walletAdapter],
  );

  const [lookupInput, setLookupInput] = useState<string>(mandateId);
  const [loading, setLoading] = useState<boolean>(false);
  const [error, setError] = useState<RouteSealUiError | null>(null);
  const [mandate, setMandate] = useState<Mandate | null>(null);
  const [merchant, setMerchant] = useState<Merchant | null>(null);
  const [invoiceIndex, setInvoiceIndex] = useState<InvoiceIndex | null>(null);
  const [receipt, setReceipt] = useState<SettlementReceipt | null>(null);
  const [buyerBalance, setBuyerBalance] = useState<SacBalanceResult | null>(null);
  const [recipientBalance, setRecipientBalance] = useState<SacBalanceResult | null>(null);

  const [txNotice, setTxNotice] = useState<{ message: string; txHash: string } | null>(null);
  const [settling, setSettling] = useState<boolean>(false);
  const [cancelling, setCancelling] = useState<boolean>(false);
  const [expiring, setExpiring] = useState<boolean>(false);

  // Adversarial Demo Control (PRD §14.3 / T-14)
  const [tamperedAddress, setTamperedAddress] = useState<string>('');
  const [testingTampered, setTestingTampered] = useState<boolean>(false);
  const [tamperedError, setTamperedError] = useState<RouteSealUiError | null>(null);

  const [review, setReview] = useState(false);
  const sequence = useRef(0);
  const busy = settling || expiring || cancelling || testingTampered;
  useEffect(() => {
    setReview(false);
  }, [walletSession]);
  useEffect(() => {
    if (review) document.getElementById('final-review')?.focus();
  }, [review]);

  const loadMandateState = useCallback(
    async (targetId: string) => {
      const cleanId = targetId.trim();
      if (!cleanId) return;
      const request = ++sequence.current;
      setReview(false);
      setMandate(null);
      setLoading(true);
      setError(null);
      try {
        const m = await client.getMandate(cleanId);
        if (request !== sequence.current) return;
        if (!m) {
          setMerchant(null);
          setInvoiceIndex(null);
          setReceipt(null);
          setBuyerBalance(null);
          setRecipientBalance(null);
          return;
        }
        const [merch, idx, rec, bBal, rBal] = await Promise.all([
          client.getMerchant(m.merchantId),
          client.getInvoiceIndex(m.buyer, m.merchantId, m.invoiceKey),
          client.getReceipt(m.mandateId),
          client.getSacBalance(m.buyer).catch(() => null),
          client.getSacBalance(m.recipient).catch(() => null),
        ]);
        if (request !== sequence.current) return;
        setMandate(m);
        setMerchant(merch);
        setInvoiceIndex(idx);
        setReceipt(rec);
        setBuyerBalance(bBal);
        setRecipientBalance(rBal);
      } catch (err) {
        if (request === sequence.current)
          setError(mapRouteSealError(err, { method: 'get_mandate' }));
      } finally {
        if (request === sequence.current) setLoading(false);
      }
    },
    [client],
  );

  useEffect(() => {
    setLookupInput(mandateId);
    if (typeof window !== 'undefined' && mandateId.trim().length > 0) {
      void loadMandateState(mandateId);
    }
  }, [mandateId, loadMandateState]);

  const handleLookupSubmit = (e: FormEvent) => {
    e.preventDefault();
    const id = lookupInput.trim();
    if (!id) return;
    if (id === mandateId) {
      void loadMandateState(id);
      return;
    }
    onNavigate(`/mandates/${encodeURIComponent(id)}`);
  };

  const nowUnix = useNow();
  const derivedStatus = mandate ? deriveMandateStatus(mandate, merchant, nowUnix) : null;
  const isBuyerMatch =
    Boolean(walletSession && mandate) && walletSession?.address === mandate?.buyer;
  const canExpireOnChain = Boolean(
    mandate && mandate.status === 'Active' && nowUnix >= mandate.expiresAt,
  );

  const eligible =
    derivedStatus === 'Active' &&
    merchant?.status === 'Active' &&
    mandate?.recipient === merchant.activeRecipient &&
    mandate?.asset === appConfig.allowedAssetContractId &&
    isBuyerMatch &&
    !canExpireOnChain;
  const unknown = error?.layer === 'rpc-storage';
  const locked = loading || busy || unknown;
  const demoAllowed =
    !!mandate && eligible && distinctRecipient(tamperedAddress, mandate.recipient);
  const handleSettle = async () => {
    if (!walletSession) {
      onConnectWallet();
      return;
    }
    if (!mandate || locked || !eligible || !review || mandate.expiresAt <= Date.now() / 1000)
      return;
    setReview(false);
    setError(null);
    setTxNotice(null);
    setSettling(true);
    try {
      const res = await client.settleMandate(
        walletSession.address,
        mandate.mandateId,
        mandate.recipient,
      );
      setTxNotice({
        message: 'Mandate settled atomically on Stellar Testnet.',
        txHash: res.txHash,
      });
      await loadMandateState(mandate.mandateId);
    } catch (err) {
      setError(mapRouteSealError(err, { method: 'settle_mandate' }));
    } finally {
      setSettling(false);
    }
  };

  const handleCancel = async () => {
    if (!walletSession) {
      onConnectWallet();
      return;
    }
    if (!mandate || locked || !isBuyerMatch || mandate.status !== 'Active') return;
    setError(null);
    setTxNotice(null);
    setCancelling(true);
    try {
      const res = await client.cancelMandate({
        signerAddress: walletSession.address,
        mandateId: mandate.mandateId,
      });
      setTxNotice({
        message: 'Mandate cancelled without payment.',
        txHash: res.txHash,
      });
      await loadMandateState(mandate.mandateId);
    } catch (err) {
      setError(mapRouteSealError(err, { method: 'cancel_mandate' }));
    } finally {
      setCancelling(false);
    }
  };

  const handleExpire = async () => {
    if (!walletSession) {
      onConnectWallet();
      return;
    }
    if (!mandate || locked || !canExpireOnChain) return;
    setError(null);
    setTxNotice(null);
    setExpiring(true);
    try {
      const res = await client.expireMandate({
        signerAddress: walletSession.address,
        mandateId: mandate.mandateId,
      });
      setTxNotice({
        message: 'Mandate marked expired on-chain.',
        txHash: res.txHash,
      });
      await loadMandateState(mandate.mandateId);
    } catch (err) {
      setError(mapRouteSealError(err, { method: 'expire_mandate' }));
    } finally {
      setExpiring(false);
    }
  };

  const handleTamperedTest = async (e: FormEvent) => {
    e.preventDefault();
    if (!walletSession) {
      onConnectWallet();
      return;
    }
    if (!mandate || !demoAllowed || locked || review || mandate.expiresAt <= Date.now() / 1000)
      return;
    setTamperedError(null);
    setTestingTampered(true);
    try {
      const result = await client.settleMandate(
        walletSession.address,
        mandate.mandateId,
        tamperedAddress.trim(),
      );
      setTxNotice({
        message: 'Unexpected settlement response. Inspect the transaction.',
        txHash: result.txHash,
      });
    } catch (err) {
      setTamperedError(mapRouteSealError(err, { method: 'settle_mandate' }));
    } finally {
      // Refresh balances & mandate state to prove zero funds moved
      await loadMandateState(mandate.mandateId);
      setTestingTampered(false);
    }
  };

  const amount = mandate
    ? formatAtomicToDecimal(mandate.amountAtomic, DEFAULT_ASSET_DECIMALS) + ' RSDEMO'
    : '';
  return (
    <div className="mx-auto max-w-[800px] space-y-5">
      <SectionHeader
        kicker="Buyer · Step 2 of 2"
        title="Mandate details"
        description="Inspect the recorded approval and its current status. Only settlement transfers tokens."
      />
      {!review && (
        <Card>
          <form
            onSubmit={handleLookupSubmit}
            className="grid gap-3 sm:grid-cols-[1fr_auto] sm:items-start"
          >
            <Field
              label="Mandate ID"
              pattern={hex}
              value={lookupInput}
              change={setLookupInput}
              disabled={busy || loading}
            />
            <Button className="outline-btn sm:mt-7" type="submit" disabled={busy || loading}>
              {lookupInput === mandateId && mandateId ? 'Refresh' : 'Open mandate'}
            </Button>
          </form>
        </Card>
      )}
      {loading && <p role="status">Reading mandate and balances…</p>}
      <ErrorAlert error={error} />
      <TransactionNotice notice={txNotice} />
      {busy && <p role="status">Awaiting wallet and network confirmation or refreshing records…</p>}
      {!mandate && !loading && mandateId && !error && (
        <p className="warning">No mandate loaded for this ID.</p>
      )}
      {mandate && derivedStatus && (
        <>
          <Card className="space-y-5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 tabIndex={-1} id="final-review">
                {review ? 'Confirm direct payment' : 'Payment authorization'}
              </h2>
              <StatusBadge status={derivedStatus} />
            </div>
            {unknown ? (
              <div className="warning" role="alert">
                Transaction outcome unknown. Check the transaction and refresh this mandate before
                retrying.
              </div>
            ) : (
              <p className={STATUS_DISCLOSURE[derivedStatus].className}>
                {STATUS_DISCLOSURE[derivedStatus].headline}
              </p>
            )}
            {derivedStatus === 'Stale' && (
              <p>Cancel this mandate and request fresh instructions before approving again.</p>
            )}
            {!merchant && (
              <p className="warning">Current supplier unavailable. Settlement is blocked.</p>
            )}
            <p className="amount">{amount}</p>
            <dl className="facts">
              <Fact label="Approved recipient">
                <AddressChip label="recipient" value={mandate.recipient} />
              </Fact>
              <Fact label="Buyer">
                <AddressChip label="buyer" value={mandate.buyer} />
              </Fact>
              <Fact label="Merchant ID">
                <AddressChip label="merchant ID" value={mandate.merchantId} />
              </Fact>
              <Fact label="Approved route">v{mandate.routeVersion}</Fact>
              {merchant && (
                <Fact label="Current route">
                  v{merchant.routeVersion} · {merchant.status}
                  <br />
                  <AddressChip value={merchant.activeRecipient} />
                </Fact>
              )}
              <Fact label="Expiration">{new Date(mandate.expiresAt * 1000).toUTCString()}</Fact>
              <Fact label="Asset">{appConfig.allowedAssetLabel} · Stellar Testnet</Fact>
              <Fact label="Asset issuer">
                <AddressChip value={appConfig.allowedAssetIssuer} />
              </Fact>
              <Fact label="Token contract">
                <AddressChip value={mandate.asset} />
              </Fact>
            </dl>
            {mandate.status === 'Active' && (
              <>
                <WalletPanel
                  role="buyer"
                  account={walletSession?.address}
                  required={mandate.buyer}
                  connect={onConnectWallet}
                  busy={busy}
                />
                {canExpireOnChain && (
                  <p className="warning">
                    Deadline elapsed. This approval still needs to be closed on-chain. Any connected
                    signer can record expiry.
                  </p>
                )}
                {review ? (
                  <div className="space-y-4">
                    <p className="warning">
                      Signing transfers {amount} directly from the buyer to the stored recipient on
                      Stellar Testnet. RouteSeal cannot redirect or reverse the transfer.
                    </p>
                    <div className="actions">
                      <Button disabled={!eligible || locked} onClick={handleSettle}>
                        Pay approved recipient
                      </Button>
                      <Button
                        className="outline-btn"
                        onClick={() => {
                          setReview(false);
                          requestAnimationFrame(() => document.getElementById('review')?.focus());
                        }}
                      >
                        Return to mandate
                      </Button>
                    </div>
                  </div>
                ) : (
                  <div className="actions">
                    {derivedStatus === 'Active' && (
                      <Button
                        id="review"
                        disabled={!eligible || locked}
                        onClick={() => setReview(true)}
                      >
                        Review payment
                      </Button>
                    )}
                    <Button
                      className="outline-btn"
                      disabled={!isBuyerMatch || locked}
                      onClick={handleCancel}
                    >
                      Cancel mandate
                    </Button>
                    {canExpireOnChain && (
                      <Button
                        className="outline-btn"
                        disabled={!walletSession || locked}
                        onClick={handleExpire}
                      >
                        Record expiry
                      </Button>
                    )}
                  </div>
                )}
              </>
            )}
            {mandate.status === 'Settled' && (
              <Button onClick={() => onNavigate('/verify/' + mandate.mandateId)}>
                Verify proof
              </Button>
            )}
          </Card>
          {!review && (
            <>
              <details className="card">
                <summary>Balances, invoice and settlement evidence</summary>
                <dl className="facts">
                  {(
                    [
                      ['Buyer', buyerBalance],
                      ['Recipient', recipientBalance],
                    ] as const
                  ).map(([label, b]) => (
                    <Fact key={label} label={label + ' balance'}>
                      <code>
                        {!b
                          ? 'Unavailable'
                          : b.hasTrustline
                            ? formatAtomicToDecimal(b.balanceAtomic) + ' RSDEMO'
                            : 'No RSDEMO trustline'}
                      </code>
                    </Fact>
                  ))}
                  <Fact label="Mandate ID">
                    <AddressChip value={mandate.mandateId} />
                  </Fact>
                  <Fact label="Invoice key">
                    <AddressChip value={mandate.invoiceKey} />
                  </Fact>
                  <Fact label="Invoice digest">
                    <AddressChip value={mandate.invoiceDigest} />
                  </Fact>
                  <Fact label="Invoice revision">{invoiceIndex?.revision ?? 'Unavailable'}</Fact>
                  <Fact label="Created ledger">
                    <code>{mandate.createdLedger}</code>
                  </Fact>
                  {receipt && (
                    <>
                      <Fact label="Settlement ledger">
                        <code>{receipt.settledLedger}</code>
                      </Fact>
                      <Fact label="Paid to">
                        <AddressChip value={receipt.recipient} />
                      </Fact>
                      <Fact label="Recorded at">
                        {new Date(receipt.settledAt * 1000).toUTCString()}
                      </Fact>
                    </>
                  )}
                </dl>
              </details>
              {derivedStatus === 'Active' && (
                <details className="card">
                  <summary>Demonstrate recipient protection · T-14</summary>
                  <form onSubmit={handleTamperedTest} className="space-y-4">
                    <p className="warning">
                      This calls the real Testnet settlement client with a different expected
                      account. Rejection can occur during simulation before submission. Check the
                      refreshed mandate and balances for the outcome.
                    </p>
                    <Field
                      label="Different test recipient"
                      pattern={account}
                      value={tamperedAddress}
                      change={(v) => {
                        setTamperedAddress(v);
                        setTamperedError(null);
                      }}
                      disabled={locked}
                    />
                    {tamperedAddress && !demoAllowed && (
                      <p className="warning">
                        Use a different valid account with an eligible buyer and active mandate.
                      </p>
                    )}
                    <Button type="submit" className="outline-btn" disabled={!demoAllowed || locked}>
                      Test recipient mismatch
                    </Button>
                  </form>
                </details>
              )}
              <ErrorAlert error={tamperedError} />
            </>
          )}
        </>
      )}
    </div>
  );
}

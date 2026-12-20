import { AddressChip, CopyButton } from '../components/AddressChip';
import { Button } from '../components/Button';
import { Field, hex } from '../components/Field';
import { Card, Fact } from '../components/Card';
import { ErrorAlert } from '../components/ErrorAlert';
import { Icon } from '../components/Icons';
import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import {
  DEFAULT_TESTNET_CONFIG,
  explorerAccountUrl,
  explorerContractUrl,
  getAppConfig,
} from '../lib/config.ts';
import type {
  TxEvidenceSource,
  VerificationCheckItem,
  VerificationResult,
  VerificationVerdict,
} from '../lib/types.ts';
import {
  DEMO_VERIFIED_INVOICE_ID,
  DEMO_VERIFIED_MANDATE_ID,
  DEMO_VERIFIED_TX_HASH,
  formatAtomicAmount,
  verifyMandateProof,
} from '../lib/verifier/index.ts';

export interface VerifyPageProps {
  initialMandateId?: string;
  initialTxHash?: string | null;
  onNavigate?: (path: string) => void;
}

const verdicts: Record<VerificationVerdict, [string, string]> = {
  VERIFIED: ['Payment verified on Stellar Testnet', 'success'],
  PENDING: ['No settlement recorded', 'warning'],
  FAILED: ['Verification failed', 'failure'],
  UNVERIFIABLE: ['Verification unavailable', 'bg-unknown-soft text-unknown rounded-xl p-4'],
};
const states: Record<VerificationCheckItem['status'], [string, string]> = {
  pass: ['Pass', 'text-success'],
  fail: ['Fail', 'text-danger'],
  warn: ['Warning', 'text-warning'],
  na: ['N/A', 'text-secondary'],
};
const TX_SOURCE_LABEL: Record<TxEvidenceSource, string> = {
  'rpc-events': 'DEC-11 Tier 1 — Soroban RPC MandateSettled Event + getTransaction',
  'horizon-ledger': 'DEC-11 Tier 2 — Horizon Ledger Fallback (post-RPC retention)',
  'url-param-cross-verified': 'DEC-11 Tier 3 — Cross-Verified ?tx= Parameter',
  unavailable: 'Unavailable',
};
function formatUtcTimestamp(unixSecs: number | null): string {
  if (unixSecs === null || !Number.isFinite(unixSecs)) return '—';
  return `${new Date(unixSecs * 1000).toISOString().replace('T', ' ').replace('.000Z', ' UTC')} (${unixSecs})`;
}

function readInitialInvoiceIdFromUrl(): string {
  if (typeof window === 'undefined') return '';
  try {
    const params = new URLSearchParams(window.location.search);
    return params.get('invoiceId') ?? '';
  } catch {
    return '';
  }
}

export function VerifyPage({
  initialMandateId = '',
  initialTxHash = null,
  onNavigate,
}: VerifyPageProps) {
  const appConfig = useMemo(() => getAppConfig(), []);

  const [mandateIdInput, setMandateIdInput] = useState<string>(initialMandateId);
  const [txHashInput, setTxHashInput] = useState<string>(initialTxHash ?? '');
  const [supplierInvoiceIdInput, setSupplierInvoiceIdInput] = useState<string>(
    readInitialInvoiceIdFromUrl,
  );
  const [isVerifying, setIsVerifying] = useState<boolean>(false);
  const [result, setResult] = useState<VerificationResult | null>(null);

  const [checked, setChecked] = useState({ invoice: '', tx: '' });
  const requestSeqRef = useRef<number>(0);

  const runVerification = useCallback(
    async (mandateId: string, txHashParam: string, supplierInvoiceId: string) => {
      const seq = ++requestSeqRef.current;
      setIsVerifying(true);

      setChecked({ invoice: supplierInvoiceId.trim(), tx: txHashParam.trim() });
      setResult(null);

      try {
        const res = await verifyMandateProof({
          mandateId,
          txHashParam: txHashParam.trim() || null,
          supplierInvoiceId: supplierInvoiceId.trim() || null,
          config: appConfig,
        });
        if (seq === requestSeqRef.current) {
          setResult(res);
        }
      } catch (err) {
        if (seq === requestSeqRef.current) {
          const detail = err instanceof Error ? err.message : String(err);
          const explorerBase = appConfig.explorerBaseUrl || DEFAULT_TESTNET_CONFIG.explorerBaseUrl;
          setResult({
            verdict: 'UNVERIFIABLE',
            summary:
              'Cannot verify on-chain state because an unexpected RPC or runtime error occurred.',
            mandateId: mandateId.trim().toLowerCase(),
            contractId: appConfig.contractId,
            networkPassphrase: appConfig.networkPassphrase,
            derivedStatus: null,
            config: null,
            mandate: null,
            merchant: null,
            receipt: null,
            invoiceIndex: null,
            txHash: null,
            txSource: 'unavailable',
            txConfirmedLedger: null,
            explorerTxUrl: null,
            explorerContractUrl: explorerContractUrl(appConfig.contractId, explorerBase),
            rpcRetentionNotice:
              'Verification halted as UNVERIFIABLE. RouteSeal never displays VERIFIED when live Testnet verification fails.',
            recomputedInvoiceKey: null,
            recomputedInvoiceDigest: null,
            commitmentMatched: null,
            checks: [
              {
                id: 'verifier-runtime',
                label: 'On-chain proof verification',
                status: 'fail',
                detail,
              },
            ],
            error: {
              layer: 'rpc-storage',
              prdCode: 'ERR_STORAGE_UNAVAILABLE',
              title: 'Cannot Verify On-Chain State',
              message: 'Verification did not complete against Stellar Testnet RPC.',
              recommendedAction:
                'Check Stellar Testnet RPC connectivity and retry. Do not assume payment succeeded.',
              technicalDetails: detail,
            },
          });
        }
      } finally {
        if (seq === requestSeqRef.current) {
          setIsVerifying(false);
        }
      }
    },
    [appConfig],
  );

  useEffect(() => {
    if (initialMandateId && initialMandateId.trim().length > 0) {
      const initialInvoiceId = readInitialInvoiceIdFromUrl();
      setMandateIdInput(initialMandateId);
      setTxHashInput(initialTxHash ?? '');
      setSupplierInvoiceIdInput(initialInvoiceId);
      void runVerification(initialMandateId, initialTxHash ?? '', initialInvoiceId);
    }
  }, [initialMandateId, initialTxHash, runVerification]);

  const handleSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    document.getElementById('proof-title')?.focus();
    void runVerification(mandateIdInput, txHashInput, supplierInvoiceIdInput);
  };

  const handleLoadLiveDemo = () => {
    document.getElementById('proof-title')?.focus();
    setMandateIdInput(DEMO_VERIFIED_MANDATE_ID);
    setTxHashInput(DEMO_VERIFIED_TX_HASH);
    setSupplierInvoiceIdInput(DEMO_VERIFIED_INVOICE_ID);
    void runVerification(DEMO_VERIFIED_MANDATE_ID, DEMO_VERIFIED_TX_HASH, DEMO_VERIFIED_INVOICE_ID);
  };

  const handleClear = () => {
    document.getElementById('proof-title')?.focus();
    requestSeqRef.current += 1;
    setIsVerifying(false);
    setMandateIdInput('');
    setTxHashInput('');
    setSupplierInvoiceIdInput('');
    setResult(null);
  };
  return (
    <div className="mx-auto max-w-[720px] space-y-5">
      <p className="eyebrow">Public proof · No wallet or login required</p>
      <h1 id="proof-title" tabIndex={-1} className={result ? 'text-base text-secondary' : ''}>
        RouteSeal Proof Verifier
      </h1>
      {isVerifying && (
        <p className="notice" role="status">
          Checking Stellar Testnet records…
        </p>
      )}
      {result && <ProofReceipt result={result} invoice={checked.invoice} tx={checked.tx} />}
      {!isVerifying && (
        <Card className="space-y-4">
          {result ? (
            <h2>Recheck or verify another mandate</h2>
          ) : (
            <p>
              Read the mandate and receipt directly from Stellar Testnet. No wallet or signature
              required.
            </p>
          )}
          <form className="space-y-4" onSubmit={handleSubmit}>
            <Field
              label="Mandate ID"
              pattern={hex}
              value={mandateIdInput}
              change={(v) => {
                setMandateIdInput(v);
                setTxHashInput('');
                setSupplierInvoiceIdInput('');
              }}
            />
            <details open={!!txHashInput || !!supplierInvoiceIdInput}>
              <summary>Optional transaction and invoice checks</summary>
              <div className="space-y-4">
                <Field
                  label="Transaction hash"
                  pattern={hex}
                  required={false}
                  value={txHashInput}
                  change={setTxHashInput}
                />
                <Field
                  label="Supplier invoice ID"
                  required={false}
                  value={supplierInvoiceIdInput}
                  change={setSupplierInvoiceIdInput}
                  hint="Recompute the invoice key and digest against the original supplier reference."
                />
              </div>
            </details>
            <div className="actions">
              <Button type="submit">Verify proof</Button>
              <Button className="outline-btn" onClick={handleLoadLiveDemo}>
                Check live example
              </Button>
              <Button className="quiet" onClick={handleClear}>
                Clear
              </Button>
            </div>
          </form>
        </Card>
      )}
      <p className="muted">
        Walletless, read-only verification uses Testnet RPC and Horizon. History can be pruned or
        reset. A missing transaction hash alone does not establish payment or nonpayment. Demo
        attestation does not establish legal KYB or prove delivery.
      </p>
      {onNavigate && (
        <Button className="quiet" onClick={() => onNavigate('/')}>
          Return to overview
        </Button>
      )}
    </div>
  );
}
function External({ href, label }: { href: string; label: string }) {
  return (
    <a
      href={href}
      target="_blank"
      rel="noopener noreferrer"
      className="inline-flex min-h-11 items-center gap-2 font-semibold underline"
    >
      {label}
      <Icon name="external" size={16} />
      <span className="sr-only"> on Stellar Expert (opens new tab)</span>
    </a>
  );
}
export function ProofReceipt({
  result,
  invoice = '',
  tx = '',
}: {
  result: VerificationResult;
  invoice?: string;
  tx?: string;
}) {
  const { verdict, merchant, mandate, receipt, checks } = result;
  const config = getAppConfig();
  const base = config.explorerBaseUrl;
  const record = receipt ?? mandate;
  const [headline, tone] = verdicts[verdict];
  const verified = verdict === 'VERIFIED';
  const params = new URLSearchParams();
  if (tx || result.txHash) params.set('tx', tx || result.txHash!);
  const link =
    (typeof window === 'undefined' ? '' : window.location.origin) +
    '/verify/' +
    encodeURIComponent(result.mandateId) +
    (params.size ? '?' + params.toString() : '');
  const amount = (value: string) =>
    formatAtomicAmount(value, config.allowedAssetDecimals) + ' ' + config.allowedAssetCode;
  return (
    <>
      <Card className="proof-sheet space-y-5">
        <div className={tone + ' text-center'} role="status">
          <strong className="inline-flex items-center justify-center gap-2 text-sm tracking-widest">
            <Icon name={verified ? 'check' : verdict === 'PENDING' ? 'proof' : 'alert'} />
            {verdict}
          </strong>
          <h2 className="mt-1">{headline}</h2>
        </div>
        {record && (
          <div className="space-y-1 text-center">
            <p className="muted">
              {verified
                ? 'Settlement amount'
                : receipt
                  ? 'Recorded amount · proof not verified'
                  : 'Mandate amount'}
            </p>
            <p className="amount">
              {record.asset === config.allowedAssetContractId
                ? amount(record.amountAtomic)
                : record.amountAtomic + ' atomic units'}
            </p>
            <p className="muted">
              {record.asset === config.allowedAssetContractId
                ? 'Demo Token — Not USDC'
                : 'Check token contract'}{' '}
              · Stellar Testnet
            </p>
          </div>
        )}
        <p className="muted">{result.summary}</p>
        {verdict === 'FAILED' && receipt && (
          <p className="failure">
            A receipt exists. Contradictory evidence can fail verification even when a transfer was
            recorded. Inspect the failed checks before acting.
          </p>
        )}
        {verdict === 'UNVERIFIABLE' && (
          <p>Payment status is unknown. Retry the check before acting.</p>
        )}
        {invoice && (
          <p className="notice">
            Invoice checked · <code>{invoice}</code> ·{' '}
            {result.commitmentMatched === null
              ? 'N/A'
              : result.commitmentMatched
                ? 'Match'
                : 'Mismatch'}
          </p>
        )}
        <dl className="facts border-y border-dashed border-slate-300">
          {record && (
            <>
              <Fact label={receipt ? 'Receipt recipient' : 'Mandate recipient'}>
                <AddressChip value={record.recipient} label="recipient" />
              </Fact>
              <Fact label="Merchant ID">
                <AddressChip label="merchant ID" value={record.merchantId} />
              </Fact>
            </>
          )}
          {mandate && (
            <Fact label="Authorized route">
              v{mandate.routeVersion} · {result.derivedStatus ?? mandate.status}
            </Fact>
          )}
          {receipt && (
            <>
              <Fact label="Receipt route">v{receipt.routeVersion}</Fact>
              <Fact label="Settlement ledger">
                <External
                  href={base + '/ledger/' + receipt.settledLedger}
                  label={'Ledger ' + receipt.settledLedger}
                />
                <p className="font-mono">{formatUtcTimestamp(receipt.settledAt)}</p>
              </Fact>
            </>
          )}
          {merchant && (
            <Fact label="Current supplier route">
              v{merchant.routeVersion} · {merchant.status}
            </Fact>
          )}
          {receipt && (
            <Fact label="Transaction">
              {result.txHash ? (
                <AddressChip value={result.txHash} label="transaction hash" />
              ) : (
                'Hash unavailable'
              )}
            </Fact>
          )}
          <Fact label="Mandate ID">
            <AddressChip value={result.mandateId} label="mandate ID" />
          </Fact>
        </dl>
        {merchant && receipt && merchant.routeVersion !== receipt.routeVersion && (
          <p className="notice">
            The receipt records historical route v{receipt.routeVersion}. The supplier now uses v
            {merchant.routeVersion}. A later route change does not alter a historical receipt.
          </p>
        )}
        <div className="actions">
          {result.explorerTxUrl && (
            <External
              href={result.explorerTxUrl}
              label={verified ? 'View verified transaction' : 'Inspect transaction'}
            />
          )}
          <Button className="outline-btn" onClick={() => window.print()}>
            Print proof
          </Button>
          <CopyButton key={link} label="proof link" value={link} />
        </div>
        {invoice && (
          <p className="muted">
            The proof link excludes the invoice reference for privacy. To reproduce this check,
            enter the same reference separately.
          </p>
        )}
        <p className="hidden print:block">{link}</p>
        <p className="muted">Demo issuer attested · No funds reserved / Zero Escrow</p>
      </Card>
      <ErrorAlert error={result.error} />
      {result.rpcRetentionNotice && <p className="warning">{result.rpcRetentionNotice}</p>}
      <details className="card" open={verdict === 'FAILED'}>
        <summary>
          Verification checks · {checks.filter((c) => c.status === 'pass').length} of{' '}
          {checks.length} passed
        </summary>
        <ol className="divide-y divide-line">
          {checks.map((c) => (
            <li key={c.id} className="space-y-1 py-4">
              <div className="flex flex-wrap justify-between gap-2">
                <strong>{c.label}</strong>
                <strong className={states[c.status][1]}>{states[c.status][0]}</strong>
              </div>
              <p className="muted">{c.detail}</p>
            </li>
          ))}
        </ol>
      </details>
      <details className="card">
        <summary>Authorization, receipt and current supplier</summary>
        {mandate && (
          <>
            <h3>Authorized terms</h3>
            <dl className="facts">
              <Fact label="Amount">
                <code>{amount(mandate.amountAtomic)}</code>
              </Fact>
              <Fact label="Created">
                <code>{mandate.createdLedger}</code> · {formatUtcTimestamp(mandate.createdAt)}
              </Fact>
              <Fact label="Expires">{formatUtcTimestamp(mandate.expiresAt)}</Fact>
            </dl>
          </>
        )}
        {[mandate, receipt].map(
          (item, i) =>
            item && (
              <div key={i} className="py-3">
                <h3>
                  {i ? 'Receipt record' : 'Mandate record'} · v{item.routeVersion}
                </h3>
                <dl className="facts">
                  <Fact label="Atomic amount">
                    <code>{item.amountAtomic}</code>
                  </Fact>
                  <Fact label="Recipient">
                    <AddressChip value={item.recipient} />
                    <External
                      href={explorerAccountUrl(item.recipient, base)}
                      label="Inspect recipient"
                    />
                  </Fact>
                  <Fact label="Buyer">
                    <AddressChip value={item.buyer} />
                  </Fact>
                  <Fact label="Merchant ID">
                    <AddressChip value={item.merchantId} />
                  </Fact>
                  <Fact label="Token">
                    <AddressChip value={item.asset} />
                    <External href={explorerContractUrl(item.asset, base)} label="Inspect token" />
                  </Fact>
                  <Fact label="Invoice digest">
                    <AddressChip value={item.invoiceDigest} />
                  </Fact>
                </dl>
              </div>
            ),
        )}
        {receipt && (
          <dl className="facts">
            <Fact label="Demo issuer">
              <AddressChip value={receipt.issuer} />
            </Fact>
            <Fact label="Identity snapshot">
              <AddressChip value={receipt.identityDigestSnapshot} />
            </Fact>
          </dl>
        )}
        {merchant && (
          <>
            <h3>Current supplier</h3>
            <dl className="facts">
              <Fact label="Current recipient">
                <AddressChip value={merchant.activeRecipient} />
              </Fact>
              <Fact label="Admin">
                <AddressChip value={merchant.admin} />
              </Fact>
              <Fact label="Issuer">
                <AddressChip value={merchant.issuer} />
              </Fact>
            </dl>
          </>
        )}
      </details>
      <details className="card">
        <summary>Commitments and evidence sources</summary>
        <dl className="facts">
          <Fact label="Invoice comparison">
            {result.commitmentMatched === null
              ? 'N/A'
              : result.commitmentMatched
                ? 'Match'
                : 'Mismatch'}
          </Fact>
          {mandate && (
            <Fact label="Invoice key">
              <AddressChip value={mandate.invoiceKey} />
            </Fact>
          )}
          {result.recomputedInvoiceKey && (
            <Fact label="Recomputed key">
              <AddressChip value={result.recomputedInvoiceKey} />
            </Fact>
          )}
          {result.recomputedInvoiceDigest && (
            <Fact label="Recomputed digest">
              <AddressChip value={result.recomputedInvoiceDigest} />
            </Fact>
          )}
          {result.invoiceIndex && (
            <Fact label="Invoice index">
              <code>
                Revision {result.invoiceIndex.revision} · Active{' '}
                {result.invoiceIndex.activeMandate ?? '—'} · Settled{' '}
                {result.invoiceIndex.settledMandate ?? '—'}
              </code>
            </Fact>
          )}
          <Fact label="Transaction source">{TX_SOURCE_LABEL[result.txSource]}</Fact>
          <Fact label="Confirmed ledger">
            <code>{result.txConfirmedLedger ?? 'Unavailable'}</code>
          </Fact>
          <Fact label="RouteSeal contract">
            <AddressChip value={result.contractId} />
            <External href={result.explorerContractUrl} label="Inspect contract" />
          </Fact>
        </dl>
      </details>
    </>
  );
}

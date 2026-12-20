import { StrKey } from '@stellar/stellar-sdk';
import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { AddressChip } from '../components/AddressChip.tsx';
import { Button } from '../components/Button.tsx';
import { Card, Fact } from '../components/Card.tsx';
import { ErrorAlert } from '../components/ErrorAlert.tsx';
import { Field, TransactionNotice, account, hex } from '../components/Field.tsx';
import { SectionHeader } from '../components/SectionHeader.tsx';
import { StatusBadge } from '../components/StatusBadge.tsx';
import type { RouteSealApiClient } from '../lib/api/types.ts';
import type { RouteSealClient, TrustlineStatus } from '../lib/contract/index.ts';
import { mapRouteSealError } from '../lib/errors/index.ts';
import type { ContractConfig, Merchant, RouteSealUiError } from '../lib/types.ts';
import type { WalletSession } from '../lib/wallet/index.ts';

export interface WorkspacePageProps {
  apiClient: RouteSealApiClient;
  contractClient: RouteSealClient;
  walletSession: WalletSession | null;
  onConnectWallet: () => Promise<void>;
  onNavigate: (path: string) => void;
  userEmail: string;
}

export interface OnboardingSettingsPageProps extends WorkspacePageProps {
  mode: 'onboarding' | 'settings';
}

const HEX_64_RE = /^[0-9a-fA-F]{64}$/;

export function OnboardingSettingsPage({
  apiClient,
  contractClient,
  walletSession,
  onConnectWallet,
  onNavigate,
  userEmail,
  mode,
}: OnboardingSettingsPageProps) {
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<RouteSealUiError | null>(null);
  const [saveNotice, setSaveNotice] = useState<string | null>(null);
  const [txNotice, setTxNotice] = useState<{ message: string; txHash: string } | null>(null);

  const [businessName, setBusinessName] = useState('');
  const [linkedWalletAddress, setLinkedWalletAddress] = useState('');
  const [merchantIdHex, setMerchantIdHex] = useState('');
  const [savedProfileExists, setSavedProfileExists] = useState(false);

  const [contractConfig, setContractConfig] = useState<ContractConfig | null>(null);
  const [merchant, setMerchant] = useState<Merchant | null>(null);
  const [merchantLoading, setMerchantLoading] = useState(false);
  const [trustline, setTrustline] = useState<TrustlineStatus | null>(null);
  const [trustlineLoading, setTrustlineLoading] = useState(false);
  const [addingTrustline, setAddingTrustline] = useState(false);

  const loadChainIdentity = useCallback(
    async (walletAddr: string, mIdHex: string) => {
      const normalizedMerchant = mIdHex.trim().toLowerCase();
      const normalizedWallet = walletAddr.trim();

      if (HEX_64_RE.test(normalizedMerchant)) {
        setMerchantLoading(true);
        try {
          const m = await contractClient.getMerchant(normalizedMerchant);
          setMerchant(m);
        } catch {
          setMerchant(null);
        } finally {
          setMerchantLoading(false);
        }
      } else {
        setMerchant(null);
      }

      if (StrKey.isValidEd25519PublicKey(normalizedWallet)) {
        setTrustlineLoading(true);
        try {
          const tl = await contractClient.checkTrustline(normalizedWallet);
          setTrustline(tl);
        } catch {
          setTrustline(null);
        } finally {
          setTrustlineLoading(false);
        }
      } else {
        setTrustline(null);
      }
    },
    [contractClient],
  );

  useEffect(() => {
    let active = true;
    async function init() {
      setLoading(true);
      setError(null);
      try {
        const [profile, cfg] = await Promise.all([
          apiClient.getProfile(),
          contractClient.getConfig().catch(() => null),
        ]);
        if (!active) return;
        setContractConfig(cfg);
        if (profile) {
          setSavedProfileExists(true);
          setBusinessName(profile.businessName);
          setLinkedWalletAddress(profile.linkedWalletAddress ?? '');
          setMerchantIdHex(profile.merchantIdHex ?? '');
          await loadChainIdentity(profile.linkedWalletAddress ?? '', profile.merchantIdHex ?? '');
        }
      } catch (err) {
        if (active) {
          setError(mapRouteSealError(err));
        }
      } finally {
        if (active) setLoading(false);
      }
    }
    void init();
    return () => {
      active = false;
    };
  }, [apiClient, contractClient, loadChainIdentity]);

  async function handleSave(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setSaveNotice(null);

    const trimmedName = businessName.trim();
    const trimmedWallet = linkedWalletAddress.trim();
    const trimmedMerchant = merchantIdHex.trim().toLowerCase();

    if (!trimmedName) {
      setError(mapRouteSealError(new Error('Business name is required.')));
      return;
    }

    if (trimmedWallet && !StrKey.isValidEd25519PublicKey(trimmedWallet)) {
      setError(
        mapRouteSealError(
          new Error('Linked wallet address must be a valid Stellar public key starting with G.'),
        ),
      );
      return;
    }

    if (trimmedMerchant && !HEX_64_RE.test(trimmedMerchant)) {
      setError(mapRouteSealError(new Error('Merchant ID must be 64 hexadecimal characters.')));
      return;
    }

    setSaving(true);
    try {
      const updated = await apiClient.upsertProfile({
        businessName: trimmedName,
        linkedWalletAddress: trimmedWallet || null,
        merchantIdHex: trimmedMerchant || null,
      });
      setSavedProfileExists(true);
      setBusinessName(updated.businessName);
      setLinkedWalletAddress(updated.linkedWalletAddress ?? '');
      setMerchantIdHex(updated.merchantIdHex ?? '');
      setSaveNotice(
        mode === 'onboarding'
          ? 'Business profile saved. You can now manage contacts, invoices, and Testnet settlements.'
          : 'Workspace settings updated.',
      );
      await loadChainIdentity(updated.linkedWalletAddress ?? '', updated.merchantIdHex ?? '');
    } catch (err) {
      setError(mapRouteSealError(err));
    } finally {
      setSaving(false);
    }
  }

  async function handleAddTrustline() {
    const targetWallet = linkedWalletAddress.trim();
    if (!StrKey.isValidEd25519PublicKey(targetWallet)) return;

    setError(null);
    setTxNotice(null);
    setAddingTrustline(true);
    try {
      if (!walletSession || walletSession.address !== targetWallet) {
        await onConnectWallet();
      }
      const res = await contractClient.submitChangeTrust(targetWallet);
      setTxNotice({
        message: 'RSDEMO (Demo Token — Not USDC) trustline added on Stellar Testnet.',
        txHash: res.txHash,
      });
      const refreshed = await contractClient.checkTrustline(targetWallet);
      setTrustline(refreshed);
    } catch (err) {
      setError(mapRouteSealError(err));
    } finally {
      setAddingTrustline(false);
    }
  }

  const trimmedWallet = linkedWalletAddress.trim();
  const hasValidWallet = StrKey.isValidEd25519PublicKey(trimmedWallet);
  const trimmedMerchant = merchantIdHex.trim().toLowerCase();
  const hasValidMerchant = HEX_64_RE.test(trimmedMerchant);

  return (
    <div className="space-y-6">
      <SectionHeader
        kicker={mode === 'onboarding' ? 'Workspace Onboarding' : 'Workspace Settings'}
        title={
          mode === 'onboarding' ? 'Set up your business workspace' : 'Business profile & identity'
        }
        description="Save your business name first. You can link a wallet or merchant ID at any time."
      />

      {apiClient.isLocalPreview && (
        <div className="warning" role="status">
          Local Dev Preview Mode — No Cloud Credentials Connected. Changes are stored in browser
          memory only.
        </div>
      )}

      <ErrorAlert error={error} onDismiss={() => setError(null)} />
      <TransactionNotice notice={txNotice} />
      {saveNotice && (
        <div className="success" role="status">
          <p className="font-semibold">{saveNotice}</p>
          {mode === 'onboarding' && (
            <div className="actions mt-3">
              <Button className="brand small" onClick={() => onNavigate('/app/dashboard')}>
                Go to Dashboard
              </Button>
              <Button className="outline-btn small" onClick={() => onNavigate('/app/invoices/new')}>
                Create First Invoice
              </Button>
            </div>
          )}
        </div>
      )}

      {loading ? (
        <Card>
          <p className="muted">Loading workspace profile and Testnet identity status…</p>
        </Card>
      ) : (
        <div className="grid items-start gap-6 lg:grid-cols-[.86fr_1.14fr]">
          <Card>
            <h2 className="mb-1">Business Profile</h2>
            <p className="muted mb-4">
              Off-chain workspace defaults for invoicing and contacts. Never grants on-chain signing
              authority.
            </p>
            <form onSubmit={handleSave} className="space-y-4">
              <Field
                label="Business name"
                value={businessName}
                change={setBusinessName}
                placeholder="Northwind Freight Supply"
                hint="Displayed on payment requests and workspace headers."
              />

              <div className="space-y-2">
                <Field
                  label="Linked Testnet wallet"
                  value={linkedWalletAddress}
                  change={setLinkedWalletAddress}
                  pattern={account}
                  required={false}
                  placeholder="G..."
                  hint="Optional convenience address for prefilling forms and checking RSDEMO trustlines."
                />
                {walletSession?.address && walletSession.address !== trimmedWallet && (
                  <Button
                    className="outline-btn small"
                    onClick={() => setLinkedWalletAddress(walletSession.address)}
                  >
                    Use Connected Wallet
                  </Button>
                )}
              </div>

              <Field
                label="Merchant ID (64-hex)"
                value={merchantIdHex}
                change={setMerchantIdHex}
                pattern={hex}
                required={false}
                placeholder="64 hexadecimal characters"
                hint="Optional attested on-chain merchant ID from the Demo Issuer."
              />

              <div className="actions pt-2">
                <Button type="submit" className="brand" busy={saving}>
                  {saving
                    ? 'Saving…'
                    : savedProfileExists
                      ? 'Save Profile'
                      : 'Create Business Profile'}
                </Button>
                <Button className="outline-btn" onClick={() => onNavigate('/app/dashboard')}>
                  Back to Dashboard
                </Button>
              </div>
            </form>
          </Card>

          <div className="space-y-6">
            <Card>
              <h2 className="mb-1">Four-Layer Identity Status</h2>
              <p className="muted mb-4">
                RouteSeal keeps website accounts, wallets, on-chain merchants, and the demo issuer
                strictly separate.
              </p>

              <dl className="facts identity-steps">
                <Fact label="1. Website Business Profile (Off-Chain)">
                  <div className="space-y-1">
                    <p className="font-semibold">
                      {savedProfileExists ? businessName || 'Saved' : 'Not saved yet'}
                    </p>
                    <p className="muted">Signed in as {userEmail || 'Local preview user'}</p>
                  </div>
                </Fact>

                <Fact label="2. Linked Testnet Wallet (Convenience)">
                  {hasValidWallet ? (
                    <div className="space-y-1">
                      <AddressChip value={trimmedWallet} compact label="linked wallet" />
                      <p className="muted">
                        Convenience default only. Contract calls still require Freighter / Varial
                        signature.
                      </p>
                    </div>
                  ) : (
                    <span className="muted">No linked wallet configured</span>
                  )}
                </Fact>

                <Fact label="3. Attested On-Chain Merchant">
                  {merchantLoading ? (
                    <span className="muted">Checking Soroban Testnet registry…</span>
                  ) : merchant ? (
                    <div className="space-y-2">
                      <div className="flex flex-wrap items-center gap-2">
                        <StatusBadge status={merchant.status} />
                        <span className="font-mono text-xs text-secondary">
                          Route v{merchant.routeVersion}
                        </span>
                      </div>
                      <div className="text-xs">
                        Active recipient:{' '}
                        <AddressChip
                          value={merchant.activeRecipient}
                          compact
                          label="active recipient"
                        />
                      </div>
                      <Button className="quiet small" onClick={() => onNavigate('/supplier')}>
                        Open Supplier Console
                      </Button>
                    </div>
                  ) : (
                    <div className="space-y-2">
                      <p className="font-semibold text-warning">
                        {hasValidMerchant ? 'Not attested on-chain' : 'No merchant ID linked'}
                      </p>
                      <p className="muted">
                        Creating a website account does NOT attest an on-chain merchant.
                      </p>
                      <Button className="outline-btn small" onClick={() => onNavigate('/issuer')}>
                        Open Demo Issuer Helper
                      </Button>
                    </div>
                  )}
                </Fact>

                <Fact label="4. Demo Issuer (Config.issuer)">
                  {contractConfig ? (
                    <div className="space-y-1">
                      <AddressChip value={contractConfig.issuer} compact label="demo issuer" />
                      <p className="muted">Asset: RSDEMO (Demo Token — Not USDC)</p>
                    </div>
                  ) : (
                    <span className="muted">Testnet contract config unavailable</span>
                  )}
                </Fact>
              </dl>
            </Card>

            <Card>
              <p className="eyebrow mb-2">Wallet setup</p>
              <h2 className="mb-1">RSDEMO Trustline Status</h2>
              <p className="muted mb-3">
                Stellar Testnet accounts need an <code className="font-mono">RSDEMO</code> trustline
                to hold or receive demo tokens.
              </p>

              {!hasValidWallet ? (
                <p className="notice">
                  Save or enter a valid <code className="font-mono">G...</code> linked wallet
                  address to check its RSDEMO trustline.
                </p>
              ) : trustlineLoading ? (
                <p className="muted">Checking Horizon Testnet account & trustline…</p>
              ) : !trustline ? (
                <p className="muted">Unable to query Horizon Testnet trustline status right now.</p>
              ) : !trustline.accountExists ? (
                <p className="warning">
                  This Testnet account is not funded on Stellar Testnet yet. Fund it with Friendbot
                  before adding a trustline.
                </p>
              ) : trustline.hasTrustline ? (
                <div className="success flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <p className="font-semibold">RSDEMO Trustline Active</p>
                    <p className="text-xs">
                      Balance: <span className="font-mono">{trustline.balance ?? '0'}</span> RSDEMO
                    </p>
                  </div>
                  <StatusBadge status="Active" />
                </div>
              ) : (
                <div className="warning space-y-3">
                  <p>
                    Linked wallet{' '}
                    <span className="font-mono">
                      {trimmedWallet.slice(0, 6)}…{trimmedWallet.slice(-6)}
                    </span>{' '}
                    is missing the <code className="font-mono">RSDEMO</code> trustline.
                  </p>
                  <div className="actions">
                    <Button
                      className="brand small"
                      busy={addingTrustline}
                      onClick={handleAddTrustline}
                    >
                      {addingTrustline ? 'Submitting Trustline…' : 'Add RSDEMO Trustline'}
                    </Button>
                    {(!walletSession || walletSession.address !== trimmedWallet) && (
                      <Button className="outline-btn small" onClick={onConnectWallet}>
                        Connect Matching Wallet
                      </Button>
                    )}
                  </div>
                </div>
              )}
            </Card>
          </div>
        </div>
      )}
    </div>
  );
}

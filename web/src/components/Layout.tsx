import type { ReactNode } from 'react';
import { explorerContractUrl, getAppConfig } from '../lib/config.ts';
import { isNavSectionActive, type AppRoute, type NavSection } from '../lib/router.ts';
import type { RouteSealUiError } from '../lib/types.ts';
import { WALLET_CONNECT_LABEL, type WalletSession } from '../lib/wallet/index.ts';
import { ErrorAlert } from './ErrorAlert.tsx';

export interface RoleMismatchWarning {
  expectedRole: string;
  expectedAddress: string;
  connectedAddress: string;
}

export interface LayoutProps {
  currentRoute: AppRoute;
  onNavigate: (path: string) => void;
  walletSession: WalletSession | null;
  isConnectingWallet?: boolean;
  walletError?: RouteSealUiError | null;
  onConnectWallet: () => void;
  onDisconnectWallet: () => void;
  onDismissWalletError?: () => void;
  roleWarning?: RoleMismatchWarning | null;
  children: ReactNode;
}

const NAV_ITEMS: ReadonlyArray<{ section: NavSection; label: string; href: string }> = [
  { section: 'home', label: 'Home', href: '/' },
  { section: 'issuer', label: 'Issuer', href: '/issuer' },
  { section: 'supplier', label: 'Supplier', href: '/supplier' },
  { section: 'pay', label: 'Pay', href: '/pay/demo' },
  { section: 'mandates', label: 'Mandates', href: '/mandates' },
  { section: 'verify', label: 'Verify', href: '/verify' },
];

function shortenAddress(address: string): string {
  if (address.length <= 14) return address;
  return `${address.slice(0, 6)}…${address.slice(-6)}`;
}

export function Layout({
  currentRoute,
  onNavigate,
  walletSession,
  isConnectingWallet = false,
  walletError = null,
  onConnectWallet,
  onDisconnectWallet,
  onDismissWalletError,
  roleWarning = null,
  children,
}: LayoutProps) {
  const appConfig = getAppConfig();

  return (
    <div className="flex min-h-screen flex-col bg-slate-950 text-slate-100">
      {/* Mandatory Persistent Top Disclosure Banner (PRD §6.4 & SG-06) */}
      <div
        aria-label="Network and non-custodial disclosures"
        className="border-b border-amber-500/35 bg-amber-500/10 px-4 py-2 text-center text-xs font-medium text-amber-200"
      >
        <span className="font-semibold">Stellar Testnet</span> · Demo issuer attested (not legal
        KYB) · No funds reserved / Non-custodial ·{' '}
        <span className="font-semibold">{appConfig.allowedAssetLabel}</span>
      </div>

      {/* Main Header & Navigation */}
      <header className="border-b border-slate-800 bg-slate-900/75 backdrop-blur">
        <div className="mx-auto flex max-w-6xl flex-col gap-3 px-4 py-3 sm:px-6 lg:flex-row lg:items-center lg:justify-between">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <a
              href="/"
              onClick={(e) => {
                e.preventDefault();
                onNavigate('/');
              }}
              className="group flex items-center gap-2.5 focus:outline-none focus:ring-2 focus:ring-sky-400"
            >
              <span className="flex h-8 w-8 items-center justify-center rounded-lg border border-sky-400/40 bg-sky-500/15 font-mono text-sm font-bold text-sky-300">
                RS
              </span>
              <div>
                <span className="block text-base font-semibold tracking-tight text-white group-hover:text-sky-200">
                  RouteSeal
                </span>
                <span className="block text-[11px] text-slate-400">
                  Verified Settlement Routing
                </span>
              </div>
            </a>

            <span className="inline-flex items-center gap-1.5 rounded-full border border-emerald-500/40 bg-emerald-500/15 px-2.5 py-0.5 text-[11px] font-semibold text-emerald-200">
              <span aria-hidden="true">●</span>
              Testnet
            </span>
          </div>

          <nav aria-label="Primary navigation" className="flex flex-wrap items-center gap-1.5">
            {NAV_ITEMS.map((item) => {
              const active = isNavSectionActive(currentRoute, item.section);
              return (
                <a
                  key={item.section}
                  href={item.href}
                  onClick={(e) => {
                    e.preventDefault();
                    onNavigate(item.href);
                  }}
                  aria-current={active ? 'page' : undefined}
                  className={`rounded-lg px-3 py-1.5 text-xs font-semibold transition focus:outline-none focus:ring-2 focus:ring-sky-400 ${
                    active
                      ? 'border border-sky-400/50 bg-sky-500/20 text-sky-100'
                      : 'border border-transparent text-slate-300 hover:border-slate-700 hover:bg-slate-800 hover:text-white'
                  }`}
                >
                  {item.label}
                </a>
              );
            })}
          </nav>

          {/* Wallet Connection Control */}
          <div className="flex flex-wrap items-center gap-2">
            {walletSession ? (
              <div className="flex flex-wrap items-center gap-2">
                <span
                  title={walletSession.address}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 font-mono text-xs text-slate-200"
                >
                  <span className="h-2 w-2 rounded-full bg-emerald-400" aria-hidden="true" />
                  <span className="sr-only">Connected Testnet account:</span>
                  {shortenAddress(walletSession.address)}
                </span>
                <button
                  type="button"
                  onClick={onDisconnectWallet}
                  className="rounded-lg border border-slate-700 bg-slate-800 px-3 py-1.5 text-xs font-medium text-slate-200 hover:border-slate-500 hover:text-white focus:outline-none focus:ring-2 focus:ring-sky-400"
                >
                  Disconnect
                </button>
              </div>
            ) : (
              <button
                type="button"
                onClick={onConnectWallet}
                disabled={isConnectingWallet}
                className="rounded-lg border border-sky-400/50 bg-sky-500/20 px-3.5 py-1.5 text-xs font-semibold text-sky-100 transition hover:bg-sky-500/30 focus:outline-none focus:ring-2 focus:ring-sky-400 disabled:cursor-not-allowed disabled:opacity-60"
              >
                {isConnectingWallet ? 'Connecting…' : WALLET_CONNECT_LABEL}
              </button>
            )}
          </div>
        </div>
      </header>

      {/* Optional Wallet Error or Role Mismatch Guard Banner */}
      {(walletError || roleWarning) && (
        <div className="mx-auto w-full max-w-6xl space-y-3 px-4 pt-4 sm:px-6">
          {walletError && (
            <ErrorAlert error={walletError} onDismiss={onDismissWalletError} />
          )}
          {roleWarning && (
            <div
              role="alert"
              className="rounded-xl border border-amber-500/40 bg-amber-950/35 px-4 py-3 text-xs text-amber-100"
            >
              <p className="font-semibold text-amber-200">
                Role Signer Mismatch — Connected wallet is not the {roleWarning.expectedRole}
              </p>
              <p className="mt-1 break-all font-mono text-[11px] text-slate-200">
                Connected: {roleWarning.connectedAddress}
              </p>
              <p className="break-all font-mono text-[11px] text-amber-200">
                Expected {roleWarning.expectedRole}: {roleWarning.expectedAddress}
              </p>
            </div>
          )}
        </div>
      )}

      {/* Main Content */}
      <main className="mx-auto w-full max-w-6xl flex-1 px-4 py-6 sm:px-6">{children}</main>

      {/* Persistent Footer */}
      <footer className="border-t border-slate-800/80 bg-slate-900/40 px-4 py-4 text-xs text-slate-400 sm:px-6">
        <div className="mx-auto flex max-w-6xl flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
          <div>
            Stellar Testnet ({appConfig.networkPassphrase}) · Demo issuer attested · No funds
            reserved
          </div>
          <div className="flex flex-wrap items-center gap-3">
            <span>Asset: {appConfig.allowedAssetLabel}</span>
            <a
              href={explorerContractUrl(appConfig.contractId, appConfig.explorerBaseUrl)}
              target="_blank"
              rel="noopener noreferrer"
              className="font-mono text-sky-300 underline hover:text-sky-200"
            >
              Contract: {shortenAddress(appConfig.contractId)}
            </a>
          </div>
        </div>
      </footer>
    </div>
  );
}

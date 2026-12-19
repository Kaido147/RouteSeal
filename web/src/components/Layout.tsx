import { useRef, useState } from 'react';
import { BrandMark } from './BrandMark';
import { Icon } from './Icons';
import { Button } from './Button';
import { AddressChip } from './AddressChip';
import type { ReactNode } from 'react';
import { explorerContractUrl, getAppConfig } from '../lib/config.ts';
import { isNavSectionActive, type AppRoute, type NavSection } from '../lib/router.ts';
import type { RouteSealUiError } from '../lib/types.ts';
import type { WalletSession } from '../lib/wallet/index.ts';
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
  { section: 'home', label: 'Overview', href: '/' },
  { section: 'supplier', label: 'Supplier', href: '/supplier' },
  { section: 'pay', label: 'Review request', href: '/pay' },
  { section: 'mandates', label: 'Open mandate', href: '/mandates' },
  { section: 'verify', label: 'Verify proof', href: '/verify' },
  { section: 'issuer', label: 'Issuer', href: '/issuer' },
];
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

  const [open, setOpen] = useState(false);
  const menu = useRef<HTMLButtonElement>(null);
  const readOnly = currentRoute.name === 'verify';
  return (
    <div className="flex min-h-screen flex-col">
      <a
        href="#main"
        onClick={(e) => {
          e.preventDefault();
          const main = document.getElementById('main');
          main?.focus();
          main?.scrollIntoView();
        }}
        className="sr-only focus:not-sr-only focus:p-3"
      >
        Skip to content
      </a>
      <div
        aria-label="Network and non-custodial disclosures"
        className="flex flex-wrap items-center justify-center gap-x-5 gap-y-1 bg-peach px-4 py-2 text-center text-[.8125rem] font-medium text-orange-950"
      >
        <strong className="inline-flex items-center gap-2">
          <span className="size-2 rounded-full bg-brand" />
          Stellar Testnet
        </strong>
        <span>Demo issuer attested</span>
        <span>No funds reserved / Zero Escrow</span>
        <span>{appConfig.allowedAssetLabel}</span>
      </div>
      <header
        className="border-b border-line bg-white"
        onKeyDown={(e) => {
          if (open && e.key === 'Escape') {
            setOpen(false);
            menu.current?.focus();
          }
        }}
      >
        <div className="wrap flex flex-wrap items-center justify-between gap-3 py-4">
          <a
            href="/"
            className="flex items-center gap-2 text-[1.375rem] font-bold tracking-tight text-ink hover:no-underline"
            onClick={(e) => {
              e.preventDefault();
              setOpen(false);
              onNavigate('/');
            }}
          >
            <BrandMark />
            RouteSeal
          </a>
          <Button
            ref={menu}
            className="small outline-btn xl:hidden"
            aria-controls="tasks"
            aria-expanded={open}
            onClick={() => setOpen(!open)}
          >
            <Icon name={open ? 'close' : 'menu'} />
            Menu
          </Button>
          <nav
            id="tasks"
            aria-label="Main navigation"
            className={
              (open ? 'flex' : 'hidden') + ' w-full flex-col gap-1 xl:flex xl:w-auto xl:flex-row'
            }
          >
            {NAV_ITEMS.map(({ section, label, href }) => (
              <a
                key={href}
                href={href}
                aria-current={isNavSectionActive(currentRoute, section) ? 'page' : undefined}
                className="rounded-lg px-3 py-3 text-sm font-semibold text-secondary hover:bg-slate-100 aria-[current]:bg-peach aria-[current]:text-brand"
                onClick={(e) => {
                  if (e.ctrlKey || e.metaKey || e.shiftKey) return;
                  e.preventDefault();
                  setOpen(false);
                  onNavigate(href);
                }}
              >
                {label}
              </a>
            ))}
          </nav>
          <div className={(open ? 'flex' : 'hidden') + ' flex-wrap items-center gap-1 xl:flex'}>
            {readOnly ? (
              <strong className="muted">Walletless verification</strong>
            ) : walletSession ? (
              <>
                <AddressChip compact value={walletSession.address} />
                <Button className="small outline-btn" onClick={onDisconnectWallet}>
                  Disconnect
                </Button>
              </>
            ) : (
              <Button
                className="small outline-btn"
                onClick={onConnectWallet}
                busy={isConnectingWallet}
                aria-label="Connect Stellar Wallet (Freighter / Varial)"
              >
                <Icon name="wallet" />
                {isConnectingWallet ? 'Connecting…' : 'Connect wallet'}
              </Button>
            )}
          </div>
        </div>
      </header>
      <main tabIndex={-1} id="main" className="wrap flex-1 space-y-6 py-8 md:py-10">
        {!readOnly && walletError && (
          <ErrorAlert
            error={walletError}
            onDismiss={onDismissWalletError}
            retry={onConnectWallet}
          />
        )}
        {roleWarning && (
          <div role="alert" className="warning">
            Role Signer Mismatch · Switch to {roleWarning.expectedRole}
            <p>
              Connected <AddressChip value={roleWarning.connectedAddress} />
            </p>
            Required <AddressChip value={roleWarning.expectedAddress} />
          </div>
        )}
        {children}
      </main>
      <footer className="border-t border-line bg-white">
        <div className="wrap muted flex flex-wrap justify-between gap-3 py-6">
          <span>Stellar Testnet · Demo issuer attested (not legal KYB) · Non-custodial</span>
          <a
            className="inline-flex items-center gap-2 font-semibold"
            href={explorerContractUrl(appConfig.contractId, appConfig.explorerBaseUrl)}
            target="_blank"
            rel="noopener noreferrer"
          >
            Contract on Stellar Expert <Icon name="external" size={16} />
          </a>
        </div>
      </footer>
    </div>
  );
}

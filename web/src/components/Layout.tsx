import { useEffect, useRef, useState } from 'react';
import { BrandMark } from './BrandMark';
import { Icon } from './Icons';
import { Button } from './Button';
import { AddressChip } from './AddressChip';
import type { ReactNode } from 'react';
import { explorerContractUrl, getAppConfig } from '../lib/config.ts';
import {
  isNavSectionActive,
  WORKSPACE_ROUTE_PATHS,
  type ExtendedAppRoute,
  type NavSection,
} from '../lib/router.ts';
import type { RouteSealUiError } from '../lib/types.ts';
import type { WalletSession } from '../lib/wallet/index.ts';
import { ErrorAlert } from './ErrorAlert.tsx';

export interface RoleMismatchWarning {
  expectedRole: string;
  expectedAddress: string;
  connectedAddress: string;
}

export interface LayoutAuthUser {
  email: string;
  name?: string;
}

export interface LayoutProps {
  currentRoute: ExtendedAppRoute;
  onNavigate: (path: string) => void;
  walletSession: WalletSession | null;
  isConnectingWallet?: boolean;
  walletError?: RouteSealUiError | null;
  onConnectWallet: () => void;
  onDisconnectWallet: () => void;
  onDismissWalletError?: () => void;
  roleWarning?: RoleMismatchWarning | null;
  authUser?: LayoutAuthUser | null;
  onSignOut?: () => void;
  isLocalPreview?: boolean;
  children: ReactNode;
}

const PUBLIC_NAV_ITEMS: ReadonlyArray<{ section: NavSection; label: string; href: string }> = [
  { section: 'home', label: 'Overview', href: '/' },
  { section: 'pay', label: 'Review request', href: '/pay' },
  { section: 'verify', label: 'Verify proof', href: '/verify' },
  { section: 'supplier', label: 'Supplier', href: '/supplier' },
  { section: 'issuer', label: 'Issuer', href: '/issuer' },
];

interface WorkspaceNavItem {
  label: string;
  href: string;
  isActive: (route: ExtendedAppRoute) => boolean;
}

const WORKSPACE_NAV_ITEMS: ReadonlyArray<WorkspaceNavItem> = [
  {
    label: 'Dashboard',
    href: WORKSPACE_ROUTE_PATHS.dashboard,
    isActive: (route) => route.name === 'app-dashboard',
  },
  {
    label: 'Invoices',
    href: WORKSPACE_ROUTE_PATHS.invoices,
    isActive: (route) => route.name === 'app-invoices' || route.name === 'app-invoices-new',
  },
  {
    label: 'Contacts',
    href: WORKSPACE_ROUTE_PATHS.contacts,
    isActive: (route) => route.name === 'app-contacts',
  },
  {
    label: 'Payments',
    href: WORKSPACE_ROUTE_PATHS.payments,
    isActive: (route) => route.name === 'app-payments',
  },
  {
    label: 'Settings',
    href: WORKSPACE_ROUTE_PATHS.settings,
    isActive: (route) => route.name === 'app-settings' || route.name === 'app-onboarding',
  },
  {
    label: 'Verify proof',
    href: '/verify',
    isActive: (route) => route.name === 'verify',
  },
  {
    label: 'Protocol Tools',
    href: '/supplier',
    isActive: (route) =>
      route.name === 'supplier' ||
      route.name === 'issuer' ||
      route.name === 'pay' ||
      route.name === 'mandates',
  },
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
  authUser = null,
  onSignOut,
  isLocalPreview = false,
  children,
}: LayoutProps) {
  const appConfig = getAppConfig();

  const [open, setOpen] = useState(false);
  const [raised, setRaised] = useState(false);
  const accountMenu = useRef<HTMLButtonElement>(null);
  const [showAccount, setShowAccount] = useState(false);
  useEffect(() => {
    const scroll = () => setRaised(window.scrollY > 36);
    scroll();
    window.addEventListener('scroll', scroll, { passive: true });
    return () => window.removeEventListener('scroll', scroll);
  }, []);
  useEffect(() => {
    setOpen(false);
    setShowAccount(false);
  }, [currentRoute.name]);
  const menu = useRef<HTMLButtonElement>(null);
  const readOnly = currentRoute.name === 'verify';
  const isSignedIn = Boolean(authUser);

  const handleLinkClick = (e: React.MouseEvent<HTMLAnchorElement>, href: string) => {
    if (e.ctrlKey || e.metaKey || e.shiftKey) return;
    e.preventDefault();
    setOpen(false);
    onNavigate(href);
  };

  return (
    <div data-route={currentRoute.name} className="shell flex min-h-screen flex-col">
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
      <div role="note" aria-label="Network and non-custodial disclosures" className="network">
        <strong className="inline-flex items-center gap-2">
          <span className="size-2 rounded-full bg-brand" />
          Stellar Testnet
        </strong>
        <span>Demo issuer attested</span>
        <span>No funds reserved / Zero Escrow</span>
        <span>{appConfig.allowedAssetLabel}</span>
      </div>
      <header
        className={'masthead' + (raised ? ' raised' : '') + (open ? ' expanded' : '')}
        onBlur={(e) => {
          if (!e.currentTarget.contains(e.relatedTarget)) {
            setOpen(false);
            setShowAccount(false);
          }
        }}
        onKeyDown={(e) => {
          if (e.key === 'Escape' && showAccount) {
            setShowAccount(false);
            accountMenu.current?.focus();
            return;
          }
          if (open && e.key === 'Escape') {
            setOpen(false);
            menu.current?.focus();
          }
        }}
      >
        <div className="wrap flex flex-wrap items-center justify-between gap-3 py-3 xl:flex-nowrap">
          <a
            href={isSignedIn ? WORKSPACE_ROUTE_PATHS.dashboard : '/'}
            className="flex items-center gap-2 text-[1.375rem] font-bold tracking-tight text-ink hover:no-underline"
            onClick={(e) => handleLinkClick(e, isSignedIn ? WORKSPACE_ROUTE_PATHS.dashboard : '/')}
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
              (open ? 'flex' : 'hidden') +
              ' w-full flex-col gap-1 xl:flex xl:w-auto xl:flex-row xl:items-center'
            }
          >
            {isSignedIn
              ? WORKSPACE_NAV_ITEMS.map(({ label, href, isActive }) => (
                  <a
                    key={href}
                    href={href}
                    aria-current={isActive(currentRoute) ? 'page' : undefined}
                    className="rounded-lg px-2.5 py-2.5 text-sm font-semibold text-secondary hover:bg-slate-100 aria-[current]:bg-peach aria-[current]:text-brand"
                    onClick={(e) => handleLinkClick(e, href)}
                  >
                    {label}
                  </a>
                ))
              : PUBLIC_NAV_ITEMS.map(({ section, label, href }) => (
                  <a
                    key={href}
                    href={href}
                    aria-current={isNavSectionActive(currentRoute, section) ? 'page' : undefined}
                    className="rounded-lg px-3 py-3 text-sm font-semibold text-secondary hover:bg-slate-100 aria-[current]:bg-peach aria-[current]:text-brand"
                    onClick={(e) => handleLinkClick(e, href)}
                  >
                    {label}
                  </a>
                ))}
          </nav>
          <div className={'sessions ' + (isSignedIn || walletSession ? 'grouped' : '')}>
            <Button
              className="account-toggle small"
              ref={accountMenu}
              aria-expanded={showAccount}
              onClick={() => setShowAccount(!showAccount)}
            >
              <Icon name="wallet" />
              {walletSession && !readOnly
                ? walletSession.address.slice(0, 5) + '…' + walletSession.address.slice(-4)
                : authUser
                  ? 'Account'
                  : 'Wallet'}{' '}
              <span aria-hidden="true">⌄</span>
            </Button>
            <div className="session-panel">
              <div
                className={
                  (open ? 'flex' : 'hidden') +
                  ' w-full flex-wrap items-center gap-2 xl:flex xl:w-auto'
                }
              >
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
                    onClick={() => {
                      setOpen(false);
                      setShowAccount(false);
                      onConnectWallet();
                    }}
                    busy={isConnectingWallet}
                    aria-label="Connect Stellar Wallet (Freighter / Varial)"
                  >
                    <Icon name="wallet" />
                    {isConnectingWallet ? 'Connecting…' : 'Connect wallet'}
                  </Button>
                )}
                {isSignedIn && authUser ? (
                  <div className="flex flex-wrap items-center gap-2">
                    {isLocalPreview && (
                      <span className="rounded-full bg-warning-soft px-2.5 py-1 text-xs font-semibold text-warning">
                        Local preview
                      </span>
                    )}
                    <span
                      className="max-w-[160px] truncate text-sm font-medium text-secondary"
                      title={authUser.email}
                    >
                      {authUser.name?.trim() ? authUser.name : authUser.email}
                    </span>
                    <Button
                      className="small quiet"
                      onClick={() => {
                        setOpen(false);
                        onSignOut?.();
                      }}
                    >
                      Sign out
                    </Button>
                  </div>
                ) : (
                  <Button
                    className="small"
                    onClick={() => {
                      setOpen(false);
                      onNavigate(WORKSPACE_ROUTE_PATHS.login);
                    }}
                  >
                    Sign in
                  </Button>
                )}
              </div>
            </div>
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

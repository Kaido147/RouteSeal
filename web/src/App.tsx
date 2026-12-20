import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  lazy,
  Suspense,
  useState,
  type ReactNode,
} from 'react';
import { Skeleton } from './components/Feedback';
import { Layout } from './components/Layout.tsx';
import { createApiClient } from './lib/api/client.ts';
import { createAuthClient, type AuthSession } from './lib/auth/index.ts';
import { RouteSealClient } from './lib/contract/client.ts';
import { mapRouteSealError } from './lib/errors/index.ts';
import {
  getCurrentLocationUrl,
  navigateToPath,
  parseExtendedRoute,
  WORKSPACE_ROUTE_PATHS,
  type ExtendedAppRoute,
} from './lib/router.ts';
import type { RouteSealUiError } from './lib/types.ts';
import type { WalletAdapter, WalletSession } from './lib/wallet/index.ts';
import { HomePage } from './pages/HomePage.tsx';

const AuthPage = lazy(() =>
  import('./pages/AuthPage.tsx').then((module) => ({ default: module.AuthPage })),
);
const OnboardingSettingsPage = lazy(() =>
  import('./pages/OnboardingSettingsPage.tsx').then((module) => ({
    default: module.OnboardingSettingsPage,
  })),
);
const DashboardPage = lazy(() =>
  import('./pages/DashboardPage.tsx').then((module) => ({ default: module.DashboardPage })),
);
const ContactsPage = lazy(() =>
  import('./pages/ContactsPage.tsx').then((module) => ({ default: module.ContactsPage })),
);
const InvoicesPage = lazy(() =>
  import('./pages/InvoicesPage.tsx').then((module) => ({ default: module.InvoicesPage })),
);
const PaymentsHistoryPage = lazy(() =>
  import('./pages/PaymentsHistoryPage.tsx').then((module) => ({
    default: module.PaymentsHistoryPage,
  })),
);
const IssuerPage = lazy(() =>
  import('./pages/IssuerPage.tsx').then((module) => ({ default: module.IssuerPage })),
);
const MandatePage = lazy(() =>
  import('./pages/MandatePage.tsx').then((module) => ({ default: module.MandatePage })),
);
const PayRequestPage = lazy(() =>
  import('./pages/PayRequestPage.tsx').then((module) => ({ default: module.PayRequestPage })),
);
const SupplierPage = lazy(() =>
  import('./pages/SupplierPage.tsx').then((module) => ({ default: module.SupplierPage })),
);
const VerifyPage = lazy(() =>
  import('./pages/VerifyPage.tsx').then((module) => ({ default: module.VerifyPage })),
);

export interface AppProps {
  /** Optional initial URL/path override used by SSR and route smoke tests. */
  initialPath?: string;
}

const ROUTE_TITLES: Record<ExtendedAppRoute['name'], string> = {
  home: 'Overview',
  login: 'Sign in',
  signup: 'Create account',
  'app-onboarding': 'Business setup',
  'app-dashboard': 'Dashboard',
  'app-contacts': 'Contacts',
  'app-invoices': 'Invoices',
  'app-invoices-new': 'New invoice',
  'app-payments': 'Payment history',
  'app-settings': 'Business settings',
  supplier: 'Supplier',
  issuer: 'Issuer',
  pay: 'Review request',
  mandates: 'Mandate',
  verify: 'Verify proof',
  'not-found': 'Page not found',
};

export function App({ initialPath }: AppProps) {
  const [route, setRoute] = useState<ExtendedAppRoute>(() =>
    parseExtendedRoute(initialPath ?? getCurrentLocationUrl()),
  );
  const previousRoute = useRef(route);
  const [walletSession, setWalletSession] = useState<WalletSession | null>(null);
  const [isConnectingWallet, setIsConnectingWallet] = useState<boolean>(false);
  const [walletError, setWalletError] = useState<RouteSealUiError | null>(null);
  const [walletAdapter, setWalletAdapter] = useState<WalletAdapter | null>(null);

  const [authSession, setAuthSession] = useState<AuthSession | null>(null);
  const [authLoaded, setAuthLoaded] = useState<boolean>(false);
  const [sessionExpiredNotice, setSessionExpiredNotice] = useState<boolean>(false);

  const handleNavigate = useCallback((path: string) => {
    navigateToPath(path);
    setRoute(parseExtendedRoute(path));
    if (typeof window !== 'undefined' && typeof window.scrollTo === 'function') {
      window.scrollTo({ top: 0, behavior: 'auto' });
    }
  }, []);

  const handleSessionExpired = useCallback(() => {
    setAuthSession(null);
    setSessionExpiredNotice(true);
  }, []);

  const authClient = useMemo(
    () => createAuthClient({ onSessionExpired: handleSessionExpired }),
    [handleSessionExpired],
  );

  useEffect(() => {
    let active = true;
    void authClient
      .getSession()
      .then((session) => {
        if (active) {
          setAuthSession(session);
        }
      })
      .catch(() => {
        if (active) {
          setAuthSession(null);
        }
      })
      .finally(() => {
        if (active) {
          setAuthLoaded(true);
        }
      });
    return () => {
      active = false;
    };
  }, [authClient]);

  const apiClient = useMemo(
    () =>
      createApiClient({
        mode: authSession?.mode ?? authClient.mode,
        getAccessToken: () => authClient.getAccessToken(),
        onUnauthorized: handleSessionExpired,
      }),
    [authClient, authSession?.mode, handleSessionExpired],
  );

  const contractClient = useMemo(
    () => new RouteSealClient({ wallet: walletAdapter ?? undefined }),
    [walletAdapter],
  );

  useEffect(() => {
    if (typeof window === 'undefined') {
      return;
    }
    const handlePopState = () => {
      setRoute(parseExtendedRoute(getCurrentLocationUrl()));
    };
    window.addEventListener('popstate', handlePopState);
    return () => {
      window.removeEventListener('popstate', handlePopState);
    };
  }, []);

  useEffect(() => {
    if (typeof document === 'undefined') {
      return;
    }
    document.title = `${ROUTE_TITLES[route.name]} · RouteSeal`;
    if (previousRoute.current !== route) {
      previousRoute.current = route;
      document.getElementById('main')?.focus({ preventScroll: true });
    }
  }, [route]);

  const handleConnectWallet = useCallback(async () => {
    if (isConnectingWallet) return;
    setWalletSession(null);
    setWalletError(null);
    setIsConnectingWallet(true);
    try {
      const adapter =
        walletAdapter ?? (await import('./lib/wallet/index.ts')).createWalletAdapter();
      const session = await adapter.connect();
      setWalletAdapter(adapter);
      setWalletSession(session);
    } catch (err) {
      setWalletError(mapRouteSealError(err));
    } finally {
      setIsConnectingWallet(false);
    }
  }, [walletAdapter, isConnectingWallet]);

  const handleDisconnectWallet = useCallback(async () => {
    if (!walletAdapter) return;
    setWalletError(null);
    try {
      await walletAdapter.disconnect();
    } catch {
      // Ignore disconnect cleanup errors
    } finally {
      setWalletSession(null);
    }
  }, [walletAdapter]);

  const handleAuthenticated = useCallback(
    (session: AuthSession) => {
      setAuthSession(session);
      setSessionExpiredNotice(false);
      if (route.name === 'login' || route.name === 'signup') {
        handleNavigate(WORKSPACE_ROUTE_PATHS.dashboard);
      }
    },
    [handleNavigate, route.name],
  );

  const handleSignOut = useCallback(() => {
    void authClient.signOut().finally(() => {
      setAuthSession(null);
      setSessionExpiredNotice(false);
      if (route.name.startsWith('app-')) {
        handleNavigate(WORKSPACE_ROUTE_PATHS.login);
      }
    });
  }, [authClient, handleNavigate, route.name]);

  const workspaceProps = authSession
    ? {
        apiClient,
        contractClient,
        walletSession,
        onConnectWallet: handleConnectWallet,
        onNavigate: handleNavigate,
        userEmail: authSession.user.email,
      }
    : null;

  const renderProtected = (renderAuthorized: () => ReactNode) => {
    if (!authLoaded) {
      return (
        <section className="card space-y-2 py-8 text-center">
          <p className="text-sm font-medium text-ink">Checking website session…</p>
          <p className="text-xs text-muted">
            Public proof verification (/verify/:id) and payment links (/pay/:requestId) remain
            accessible without signing in.
          </p>
        </section>
      );
    }
    if (!authSession || !workspaceProps) {
      return (
        <AuthPage
          initialMode="login"
          authClient={authClient}
          sessionExpiredNotice={sessionExpiredNotice}
          onAuthenticated={handleAuthenticated}
          onNavigate={handleNavigate}
        />
      );
    }
    return renderAuthorized();
  };

  const renderPage = () => {
    switch (route.name) {
      case 'home':
        return <HomePage onNavigate={handleNavigate} isAuthenticated={Boolean(authSession)} />;
      case 'login':
      case 'signup':
        return (
          <AuthPage
            initialMode={route.name === 'signup' ? 'signup' : 'login'}
            authClient={authClient}
            sessionExpiredNotice={sessionExpiredNotice}
            onAuthenticated={handleAuthenticated}
            onNavigate={handleNavigate}
          />
        );
      case 'app-onboarding':
        return renderProtected(() => (
          <OnboardingSettingsPage {...workspaceProps!} mode="onboarding" />
        ));
      case 'app-settings':
        return renderProtected(() => (
          <OnboardingSettingsPage {...workspaceProps!} mode="settings" />
        ));
      case 'app-dashboard':
        return renderProtected(() => <DashboardPage {...workspaceProps!} />);
      case 'app-contacts':
        return renderProtected(() => <ContactsPage {...workspaceProps!} />);
      case 'app-invoices':
        return renderProtected(() => <InvoicesPage {...workspaceProps!} initialMode="list" />);
      case 'app-invoices-new':
        return renderProtected(() => <InvoicesPage {...workspaceProps!} initialMode="create" />);
      case 'app-payments':
        return renderProtected(() => <PaymentsHistoryPage {...workspaceProps!} />);
      case 'issuer':
        return (
          <IssuerPage
            walletSession={walletSession}
            walletAdapter={walletAdapter}
            onConnectWallet={() => void handleConnectWallet()}
          />
        );
      case 'supplier':
        return (
          <SupplierPage
            walletSession={walletSession}
            walletAdapter={walletAdapter}
            onConnectWallet={() => void handleConnectWallet()}
            onNavigate={handleNavigate}
          />
        );
      case 'pay':
        return (
          <PayRequestPage
            requestId={route.requestId}
            initialFragment={route.fragment}
            walletSession={walletSession}
            walletAdapter={walletAdapter}
            apiClient={apiClient}
            onConnectWallet={() => void handleConnectWallet()}
            onNavigate={handleNavigate}
          />
        );
      case 'mandates':
        return (
          <MandatePage
            mandateId={route.mandateId}
            walletSession={walletSession}
            walletAdapter={walletAdapter}
            apiClient={apiClient}
            onConnectWallet={() => void handleConnectWallet()}
            onNavigate={handleNavigate}
          />
        );
      case 'verify':
        return (
          <VerifyPage
            initialMandateId={route.mandateId}
            initialTxHash={route.txHash}
            onNavigate={handleNavigate}
          />
        );
      case 'not-found':
        return (
          <section className="card space-y-3 text-center">
            <h1>Page Not Found</h1>
            <p className="text-sm text-muted">
              No RouteSeal route matches <code>{route.pathname}</code>.
            </p>
            <div className="pt-2">
              <button
                type="button"
                onClick={() => handleNavigate('/')}
                className="inline-flex h-10 items-center justify-center rounded-lg bg-brand px-4 text-sm font-medium text-white hover:bg-brand-dark"
              >
                Return to Overview
              </button>
            </div>
          </section>
        );
    }
  };

  return (
    <Layout
      currentRoute={route}
      walletSession={walletSession}
      isConnectingWallet={isConnectingWallet}
      walletError={walletError}
      onDismissWalletError={() => setWalletError(null)}
      authUser={
        authSession
          ? { email: authSession.user.email, name: authSession.user.name ?? undefined }
          : null
      }
      isLocalPreview={apiClient.isLocalPreview}
      onSignOut={handleSignOut}
      onConnectWallet={() => void handleConnectWallet()}
      onDisconnectWallet={() => void handleDisconnectWallet()}
      onNavigate={handleNavigate}
    >
      <Suspense fallback={<Skeleton label="Loading workspace…" />}>{renderPage()}</Suspense>
    </Layout>
  );
}

export default App;

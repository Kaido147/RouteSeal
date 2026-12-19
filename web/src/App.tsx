import { useCallback, useEffect, useRef, lazy, Suspense, useState } from 'react';
import { Layout } from './components/Layout.tsx';
import { mapRouteSealError } from './lib/errors/index.ts';
import { getCurrentLocationUrl, navigateToPath, parseRoute, type AppRoute } from './lib/router.ts';
import type { RouteSealUiError } from './lib/types.ts';
import type { WalletAdapter, WalletSession } from './lib/wallet/index.ts';
import { HomePage } from './pages/HomePage.tsx';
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

export function App({ initialPath }: AppProps) {
  const [route, setRoute] = useState<AppRoute>(() =>
    parseRoute(initialPath ?? getCurrentLocationUrl()),
  );
  const previousRoute = useRef(route);
  const [walletSession, setWalletSession] = useState<WalletSession | null>(null);
  const [isConnectingWallet, setIsConnectingWallet] = useState<boolean>(false);
  const [walletError, setWalletError] = useState<RouteSealUiError | null>(null);

  const [walletAdapter, setWalletAdapter] = useState<WalletAdapter | null>(null);

  useEffect(() => {
    if (typeof window === 'undefined') {
      return;
    }
    const handlePopState = () => {
      setRoute(parseRoute(getCurrentLocationUrl()));
    };
    window.addEventListener('popstate', handlePopState);
    return () => {
      window.removeEventListener('popstate', handlePopState);
    };
  }, []);

  useEffect(() => {
    document.title =
      {
        home: 'Overview',
        supplier: 'Supplier',
        issuer: 'Issuer',
        pay: 'Review request',
        mandates: 'Mandate',
        verify: 'Verify proof',
        'not-found': 'Page not found',
      }[route.name] + ' · RouteSeal';
    if (previousRoute.current !== route) {
      previousRoute.current = route;
      document.getElementById('main')?.focus({ preventScroll: true });
    }
  }, [route]);
  const handleNavigate = useCallback((path: string) => {
    const nextRoute = navigateToPath(path);
    setRoute(nextRoute);
    if (typeof window !== 'undefined' && typeof window.scrollTo === 'function') {
      window.scrollTo({ top: 0, behavior: 'auto' });
    }
  }, []);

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

  const renderPage = () => {
    switch (route.name) {
      case 'home':
        return <HomePage onNavigate={handleNavigate} />;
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
            <p className="text-sm text-secondary">
              No RouteSeal route matches{' '}
              <code className="break-all font-mono">{route.pathname}</code>.
            </p>
            <button type="button" onClick={() => handleNavigate('/')} className="btn">
              Return to Overview
            </button>
          </section>
        );
    }
  };

  return (
    <Layout
      currentRoute={route}
      onNavigate={handleNavigate}
      walletSession={walletSession}
      isConnectingWallet={isConnectingWallet}
      walletError={walletError}
      onConnectWallet={() => void handleConnectWallet()}
      onDisconnectWallet={() => void handleDisconnectWallet()}
      onDismissWalletError={() => setWalletError(null)}
    >
      <div key={JSON.stringify(route)}>
        <Suspense fallback={<p role="status">Loading workspace…</p>}>{renderPage()}</Suspense>
      </div>
    </Layout>
  );
}

export default App;

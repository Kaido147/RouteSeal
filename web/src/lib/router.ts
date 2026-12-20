export type AppRoute =
  | { name: 'home' }
  | { name: 'issuer' }
  | { name: 'supplier' }
  | { name: 'pay'; requestId: string; fragment: string }
  | { name: 'mandates'; mandateId: string }
  | { name: 'verify'; mandateId: string; txHash: string | null; invoiceId: string | null }
  | { name: 'not-found'; pathname: string };

export type WorkspaceRoute =
  | { name: 'login' }
  | { name: 'signup' }
  | { name: 'app-onboarding' }
  | { name: 'app-dashboard' }
  | { name: 'app-contacts' }
  | { name: 'app-invoices' }
  | { name: 'app-invoices-new' }
  | { name: 'app-payments' }
  | { name: 'app-settings' };

export type ExtendedAppRoute = AppRoute | WorkspaceRoute;

export type NavSection = 'home' | 'issuer' | 'supplier' | 'pay' | 'mandates' | 'verify';

export const WORKSPACE_ROUTE_PATHS = {
  login: '/login',
  signup: '/signup',
  onboarding: '/app/onboarding',
  dashboard: '/app/dashboard',
  contacts: '/app/contacts',
  invoices: '/app/invoices',
  invoicesNew: '/app/invoices/new',
  payments: '/app/payments',
  settings: '/app/settings',
} as const;

function safeDecodeComponent(segment: string): string {
  try {
    return decodeURIComponent(segment);
  } catch {
    return segment;
  }
}

function normalizePathSegments(urlOrPath: string): {
  parsed: URL;
  rawPath: string;
  segments: string[];
} {
  const input = urlOrPath && urlOrPath.trim().length > 0 ? urlOrPath.trim() : '/';
  const parsed = new URL(input, 'https://routeseal.local');
  const rawPath = parsed.pathname.replace(/\/+$/, '') || '/';
  const segments = rawPath === '/' ? [] : rawPath.slice(1).split('/');
  return { parsed, rawPath, segments };
}

/**
 * Parses a pathname, relative path (`?tx=...#p=...`), or full URL into a typed `AppRoute`
 * while preserving URL fragments (`#p=...`) and query parameters (`?tx=...`, `?invoiceId=...`).
 */
export function parseRoute(urlOrPath: string): AppRoute {
  const { parsed, rawPath, segments } = normalizePathSegments(urlOrPath);

  if (segments.length === 0) {
    return { name: 'home' };
  }

  const head = segments[0];

  if (head === 'issuer' && segments.length === 1) {
    return { name: 'issuer' };
  }

  if (head === 'supplier' && segments.length === 1) {
    return { name: 'supplier' };
  }

  if (head === 'pay' && segments.length <= 2) {
    return {
      name: 'pay',
      requestId: segments[1] ? safeDecodeComponent(segments[1]) : '',
      fragment: parsed.hash || '',
    };
  }

  if (head === 'mandates' && segments.length <= 2) {
    return {
      name: 'mandates',
      mandateId: segments[1] ? safeDecodeComponent(segments[1]) : '',
    };
  }

  if (head === 'verify' && segments.length <= 2) {
    const txHash = parsed.searchParams.get('tx');
    const invoiceId = parsed.searchParams.get('invoiceId');
    return {
      name: 'verify',
      mandateId: segments[1] ? safeDecodeComponent(segments[1]) : '',
      txHash: txHash && txHash.trim().length > 0 ? txHash.trim() : null,
      invoiceId: invoiceId && invoiceId.trim().length > 0 ? invoiceId.trim() : null,
    };
  }

  return { name: 'not-found', pathname: rawPath };
}

/**
 * Parses both Track A workspace routes (`/login`, `/signup`, `/app/*`) and
 * core RouteSeal routes (`/`, `/issuer`, `/supplier`, `/pay/:requestId`, `/mandates/:id`, `/verify/:id`).
 */
export function parseExtendedRoute(urlOrPath: string): ExtendedAppRoute {
  const { segments } = normalizePathSegments(urlOrPath);

  if (segments.length === 1 && segments[0] === 'login') {
    return { name: 'login' };
  }
  if (segments.length === 1 && segments[0] === 'signup') {
    return { name: 'signup' };
  }

  if (segments[0] === 'app') {
    if (segments.length === 2) {
      switch (segments[1]) {
        case 'onboarding':
          return { name: 'app-onboarding' };
        case 'dashboard':
          return { name: 'app-dashboard' };
        case 'contacts':
          return { name: 'app-contacts' };
        case 'invoices':
          return { name: 'app-invoices' };
        case 'payments':
          return { name: 'app-payments' };
        case 'settings':
          return { name: 'app-settings' };
      }
    }
    if (segments.length === 3 && segments[1] === 'invoices' && segments[2] === 'new') {
      return { name: 'app-invoices-new' };
    }
  }

  return parseRoute(urlOrPath);
}

export function isWorkspaceRoute(route: ExtendedAppRoute): route is WorkspaceRoute {
  return (
    route.name === 'login' ||
    route.name === 'signup' ||
    route.name.startsWith('app-')
  );
}

export function getCurrentLocationUrl(): string {
  if (typeof window === 'undefined') {
    return '/';
  }
  return `${window.location.pathname}${window.location.search}${window.location.hash}`;
}

export function navigateToPath(path: string): AppRoute {
  const nextRoute = parseRoute(path);
  if (typeof window !== 'undefined' && typeof window.history?.pushState === 'function') {
    const current = getCurrentLocationUrl();
    if (current !== path) {
      window.history.pushState(null, '', path);
    }
  }
  return nextRoute;
}

export function isNavSectionActive(route: ExtendedAppRoute, section: NavSection): boolean {
  return route.name === section;
}

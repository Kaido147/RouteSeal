export type AppRoute =
  | { name: 'home' }
  | { name: 'issuer' }
  | { name: 'supplier' }
  | { name: 'pay'; requestId: string; fragment: string }
  | { name: 'mandates'; mandateId: string }
  | { name: 'verify'; mandateId: string; txHash: string | null; invoiceId: string | null }
  | { name: 'not-found'; pathname: string };

export type NavSection = 'home' | 'issuer' | 'supplier' | 'pay' | 'mandates' | 'verify';

function safeDecodeComponent(segment: string): string {
  try {
    return decodeURIComponent(segment);
  } catch {
    return segment;
  }
}

/**
 * Parses a pathname, relative path (`?tx=...#p=...`), or full URL into a typed `AppRoute`
 * while preserving URL fragments (`#p=...`) and query parameters (`?tx=...`, `?invoiceId=...`).
 */
export function parseRoute(urlOrPath: string): AppRoute {
  const input = urlOrPath && urlOrPath.trim().length > 0 ? urlOrPath.trim() : '/';
  const parsed = new URL(input, 'https://routeseal.local');

  // Normalize trailing slashes except root '/'
  const rawPath = parsed.pathname.replace(/\/+$/, '') || '/';
  const segments = rawPath === '/' ? [] : rawPath.slice(1).split('/');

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

export function isNavSectionActive(route: AppRoute, section: NavSection): boolean {
  return route.name === section;
}

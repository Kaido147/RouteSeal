export type AuthMode = 'neon-auth' | 'local-dev-preview';

export interface AuthUser {
  readonly id: string;
  readonly email: string;
  readonly name: string | null;
}

export interface AuthSession {
  readonly user: AuthUser;
  readonly mode: AuthMode;
  readonly expiresAt: number | null;
}

export interface SignInEmailInput {
  readonly email: string;
  readonly password: string;
}

export interface SignUpEmailInput {
  readonly email: string;
  readonly password: string;
  readonly name: string;
}

export type AuthErrorCode =
  | 'AUTH_NOT_CONFIGURED'
  | 'LOCAL_DEV_PREVIEW_FORBIDDEN'
  | 'INVALID_CREDENTIALS'
  | 'SESSION_EXPIRED'
  | 'VALIDATION_ERROR'
  | 'AUTH_REQUEST_FAILED';

export class AuthError extends Error {
  readonly code: AuthErrorCode;
  readonly status?: number;

  constructor(code: AuthErrorCode, message: string, status?: number) {
    super(message);
    this.name = 'AuthError';
    this.code = code;
    this.status = status;
  }
}

export interface AuthClient {
  readonly isConfigured: boolean;
  readonly mode: AuthMode;
  readonly canUseLocalDevPreview: boolean;
  getSession(): Promise<AuthSession | null>;
  signInWithEmail(input: SignInEmailInput): Promise<AuthSession>;
  signUpWithEmail(input: SignUpEmailInput): Promise<AuthSession>;
  signOut(): Promise<void>;
  getAccessToken(): Promise<string | null>;
  enterLocalDevPreview(): Promise<AuthSession>;
}

export interface CreateAuthClientOptions {
  readonly neonAuthBaseUrl?: string;
  readonly isDev?: boolean;
  readonly fetchFn?: typeof fetch;
  readonly onSessionExpired?: () => void;
}

const LOCAL_DEV_PREVIEW_KEY = 'routeseal.local_dev_preview_session';
export const LOCAL_DEV_PREVIEW_TOKEN = 'routeseal-local-dev-preview-token';

const DEFAULT_LOCAL_DEV_USER: AuthUser = {
  id: 'dev-preview-owner-001',
  email: 'owner@routeseal.local',
  name: 'Local Preview Business Owner',
};

function readViteEnv(key: string): string | undefined {
  const metaEnv = (import.meta as unknown as { env?: Record<string, unknown> }).env;
  const val = metaEnv?.[key];
  return typeof val === 'string' && val.trim().length > 0 ? val.trim() : undefined;
}

function readIsDev(): boolean {
  const metaEnv = (import.meta as unknown as { env?: Record<string, unknown> }).env;
  return metaEnv?.DEV === true;
}

function parseJwtExpSeconds(token: string): number | null {
  try {
    const parts = token.split('.');
    if (parts.length !== 3) return null;
    const base64 = parts[1].replace(/-/g, '+').replace(/_/g, '/');
    const padded = base64 + '='.repeat((4 - (base64.length % 4)) % 4);
    const json = atob(padded);
    const payload = JSON.parse(json) as { exp?: unknown };
    return typeof payload.exp === 'number' && Number.isFinite(payload.exp) ? payload.exp : null;
  } catch {
    return null;
  }
}

function isTokenExpired(token: string, nowSeconds = Math.floor(Date.now() / 1000)): boolean {
  const exp = parseJwtExpSeconds(token);
  if (exp === null) return false;
  return exp <= nowSeconds + 10;
}

function extractUser(data: unknown): AuthUser | null {
  if (!data || typeof data !== 'object') return null;
  const obj = data as Record<string, unknown>;
  const rawUser =
    obj.user && typeof obj.user === 'object'
      ? (obj.user as Record<string, unknown>)
      : obj.data && typeof obj.data === 'object' && (obj.data as Record<string, unknown>).user
        ? ((obj.data as Record<string, unknown>).user as Record<string, unknown>)
        : null;

  if (!rawUser) return null;
  const id = typeof rawUser.id === 'string' ? rawUser.id : '';
  const email = typeof rawUser.email === 'string' ? rawUser.email : '';
  const name = typeof rawUser.name === 'string' ? rawUser.name : null;
  if (!id || !email) return null;
  return { id, email, name };
}

function extractExpiresAt(data: unknown): number | null {
  if (!data || typeof data !== 'object') return null;
  const obj = data as Record<string, unknown>;
  const sessionObj =
    obj.session && typeof obj.session === 'object' ? (obj.session as Record<string, unknown>) : obj;
  const rawExp = sessionObj.expiresAt;
  if (typeof rawExp === 'number' && Number.isFinite(rawExp)) {
    return rawExp > 1e12 ? Math.floor(rawExp / 1000) : rawExp;
  }
  if (typeof rawExp === 'string') {
    const ms = Date.parse(rawExp);
    return Number.isFinite(ms) ? Math.floor(ms / 1000) : null;
  }
  return null;
}

function extractToken(data: unknown): string | null {
  if (!data || typeof data !== 'object') return null;
  const obj = data as Record<string, unknown>;
  if (typeof obj.token === 'string' && obj.token.length > 0) return obj.token;
  if (typeof obj.accessToken === 'string' && obj.accessToken.length > 0) return obj.accessToken;
  if (obj.data && typeof obj.data === 'object') {
    const inner = obj.data as Record<string, unknown>;
    if (typeof inner.token === 'string' && inner.token.length > 0) return inner.token;
  }
  return null;
}

async function readErrorMessage(response: Response, fallback: string): Promise<string> {
  try {
    const data = (await response.json()) as Record<string, unknown>;
    if (typeof data.message === 'string' && data.message.trim().length > 0) return data.message;
    if (typeof data.error === 'string' && data.error.trim().length > 0) return data.error;
  } catch {
    // Ignore non-JSON error body
  }
  return fallback;
}

/**
 * Creates the Track A AuthClient.
 *
 * Security invariants (HACK-02):
 * - Website login is strictly separate from Stellar wallet signing (`require_auth()`).
 * - Zero hardcoded secrets or signing keys.
 * - Local Dev Preview is STRICTLY forbidden when `!isDev` (production builds).
 */
export function createAuthClient(options: CreateAuthClientOptions = {}): AuthClient {
  const rawBaseUrl = options.neonAuthBaseUrl ?? readViteEnv('VITE_NEON_AUTH_BASE_URL');
  const baseUrl = rawBaseUrl ? rawBaseUrl.replace(/\/+$/, '') : '';
  const isDev = options.isDev ?? readIsDev();
  const isConfigured = baseUrl.length > 0;
  const canUseLocalDevPreview = isDev && !isConfigured;
  const mode: AuthMode = canUseLocalDevPreview ? 'local-dev-preview' : 'neon-auth';
  const fetchFn = options.fetchFn ?? globalThis.fetch.bind(globalThis);

  let cachedSession: AuthSession | null = null;
  let cachedToken: string | null = null;

  const clearCachedState = (notifyExpired: boolean) => {
    const hadSession = cachedSession !== null || cachedToken !== null;
    cachedSession = null;
    cachedToken = null;
    if (notifyExpired && hadSession) {
      options.onSessionExpired?.();
    }
  };

  if (canUseLocalDevPreview) {
    let memoryPreviewActive = false;

    const readStorageActive = (): boolean => {
      if (typeof sessionStorage !== 'undefined') {
        return sessionStorage.getItem(LOCAL_DEV_PREVIEW_KEY) === '1';
      }
      return memoryPreviewActive;
    };

    const writeStorageActive = (active: boolean): void => {
      memoryPreviewActive = active;
      if (typeof sessionStorage !== 'undefined') {
        if (active) {
          sessionStorage.setItem(LOCAL_DEV_PREVIEW_KEY, '1');
        } else {
          sessionStorage.removeItem(LOCAL_DEV_PREVIEW_KEY);
        }
      }
    };

    const buildPreviewSession = (): AuthSession => ({
      user: DEFAULT_LOCAL_DEV_USER,
      mode: 'local-dev-preview',
      expiresAt: null,
    });

    return {
      isConfigured: false,
      mode: 'local-dev-preview',
      canUseLocalDevPreview: true,
      async getSession() {
        if (!readStorageActive()) return null;
        cachedSession = buildPreviewSession();
        return cachedSession;
      },
      async signInWithEmail(input) {
        if (!input.email.trim()) {
          throw new AuthError('VALIDATION_ERROR', 'Email address is required.');
        }
        writeStorageActive(true);
        cachedSession = {
          user: {
            id: DEFAULT_LOCAL_DEV_USER.id,
            email: input.email.trim(),
            name: DEFAULT_LOCAL_DEV_USER.name,
          },
          mode: 'local-dev-preview',
          expiresAt: null,
        };
        return cachedSession;
      },
      async signUpWithEmail(input) {
        if (!input.email.trim() || !input.name.trim()) {
          throw new AuthError('VALIDATION_ERROR', 'Business name and email are required.');
        }
        writeStorageActive(true);
        cachedSession = {
          user: {
            id: DEFAULT_LOCAL_DEV_USER.id,
            email: input.email.trim(),
            name: input.name.trim(),
          },
          mode: 'local-dev-preview',
          expiresAt: null,
        };
        return cachedSession;
      },
      async signOut() {
        writeStorageActive(false);
        clearCachedState(false);
      },
      async getAccessToken() {
        return readStorageActive() ? LOCAL_DEV_PREVIEW_TOKEN : null;
      },
      async enterLocalDevPreview() {
        writeStorageActive(true);
        cachedSession = buildPreviewSession();
        return cachedSession;
      },
    };
  }

  if (!isConfigured) {
    // Production build (or non-dev) without VITE_NEON_AUTH_BASE_URL:
    // NEVER allow a local dev bypass.
    const notConfiguredError = () =>
      new AuthError(
        'AUTH_NOT_CONFIGURED',
        'Neon Auth is not configured (VITE_NEON_AUTH_BASE_URL is missing). Website sign-in is disabled.',
      );

    return {
      isConfigured: false,
      mode: 'neon-auth',
      canUseLocalDevPreview: false,
      async getSession() {
        return null;
      },
      async signInWithEmail() {
        throw notConfiguredError();
      },
      async signUpWithEmail() {
        throw notConfiguredError();
      },
      async signOut() {
        clearCachedState(false);
      },
      async getAccessToken() {
        return null;
      },
      async enterLocalDevPreview() {
        throw new AuthError(
          'LOCAL_DEV_PREVIEW_FORBIDDEN',
          'Local Dev Preview is strictly disabled in production builds.',
        );
      },
    };
  }

  const requestJson = async (
    path: string,
    init: RequestInit,
    { treat401AsExpired = false }: { treat401AsExpired?: boolean } = {},
  ): Promise<Response> => {
    const response = await fetchFn(`${baseUrl}${path}`, {
      ...init,
      credentials: 'include',
      headers: {
        'Content-Type': 'application/json',
        ...(init.headers ?? {}),
      },
    });

    if (response.status === 401) {
      if (treat401AsExpired) {
        clearCachedState(true);
      } else {
        clearCachedState(false);
      }
    }

    return response;
  };

  return {
    isConfigured: true,
    mode,
    canUseLocalDevPreview: false,

    async getSession() {
      const response = await requestJson(
        '/get-session',
        { method: 'GET' },
        { treat401AsExpired: true },
      );

      if (response.status === 401 || response.status === 404) {
        return null;
      }

      if (!response.ok) {
        throw new AuthError(
          'AUTH_REQUEST_FAILED',
          await readErrorMessage(response, 'Unable to verify website session.'),
          response.status,
        );
      }

      const data = (await response.json()) as unknown;
      const user = extractUser(data);
      if (!user) {
        clearCachedState(false);
        return null;
      }

      cachedSession = {
        user,
        mode: 'neon-auth',
        expiresAt: extractExpiresAt(data),
      };
      return cachedSession;
    },

    async signInWithEmail(input) {
      const email = input.email.trim();
      if (!email || !input.password) {
        throw new AuthError('VALIDATION_ERROR', 'Email and password are required.');
      }

      const response = await requestJson('/sign-in/email', {
        method: 'POST',
        body: JSON.stringify({ email, password: input.password }),
      });

      if (response.status === 401 || response.status === 403) {
        throw new AuthError(
          'INVALID_CREDENTIALS',
          await readErrorMessage(response, 'Invalid email or password.'),
          response.status,
        );
      }

      if (!response.ok) {
        throw new AuthError(
          'AUTH_REQUEST_FAILED',
          await readErrorMessage(response, 'Sign-in failed.'),
          response.status,
        );
      }

      const data = (await response.json()) as unknown;
      const token = extractToken(data);
      if (token) cachedToken = token;

      const user = extractUser(data);
      if (user) {
        cachedSession = {
          user,
          mode: 'neon-auth',
          expiresAt: extractExpiresAt(data),
        };
        return cachedSession;
      }

      const hydrated = await this.getSession();
      if (!hydrated) {
        throw new AuthError(
          'SESSION_EXPIRED',
          'Sign-in succeeded, but no active session was returned.',
        );
      }
      return hydrated;
    },

    async signUpWithEmail(input) {
      const email = input.email.trim();
      const name = input.name.trim();
      if (!email || !input.password || !name) {
        throw new AuthError('VALIDATION_ERROR', 'Name, email, and password are required.');
      }

      const response = await requestJson('/sign-up/email', {
        method: 'POST',
        body: JSON.stringify({ email, password: input.password, name }),
      });

      if (!response.ok) {
        throw new AuthError(
          'AUTH_REQUEST_FAILED',
          await readErrorMessage(response, 'Account registration failed.'),
          response.status,
        );
      }

      const data = (await response.json()) as unknown;
      const token = extractToken(data);
      if (token) cachedToken = token;

      const user = extractUser(data);
      if (user) {
        cachedSession = {
          user,
          mode: 'neon-auth',
          expiresAt: extractExpiresAt(data),
        };
        return cachedSession;
      }

      const hydrated = await this.getSession();
      if (!hydrated) {
        throw new AuthError(
          'SESSION_EXPIRED',
          'Account created, but no active session was returned. Please sign in.',
        );
      }
      return hydrated;
    },

    async signOut() {
      try {
        await requestJson('/sign-out', { method: 'POST', body: '{}' });
      } finally {
        clearCachedState(false);
      }
    },

    async getAccessToken() {
      if (cachedToken && !isTokenExpired(cachedToken)) {
        return cachedToken;
      }

      const response = await requestJson(
        '/token',
        { method: 'GET' },
        { treat401AsExpired: true },
      );

      if (response.status === 401 || response.status === 404) {
        return null;
      }

      if (!response.ok) {
        throw new AuthError(
          'AUTH_REQUEST_FAILED',
          await readErrorMessage(response, 'Unable to fetch access token.'),
          response.status,
        );
      }

      const data = (await response.json()) as unknown;
      const token = extractToken(data);
      cachedToken = token;
      return token;
    },

    async enterLocalDevPreview() {
      throw new AuthError(
        'LOCAL_DEV_PREVIEW_FORBIDDEN',
        'Local Dev Preview is unavailable when Neon Auth is configured or in production builds.',
      );
    },
  };
}

import type { MiddlewareHandler } from 'hono';
import { createRemoteJWKSet, jwtVerify, type JWTPayload } from 'jose';

export type JwtVerificationKey = Parameters<typeof jwtVerify>[1];

export interface AuthUser {
  readonly userId: string;
  readonly email: string | null;
  readonly name: string | null;
  readonly issuer: string;
  readonly expiresAt: number;
}

export interface NeonAuthVerifierOptions {
  readonly jwksUrl: string;
  readonly issuer: string;
  /**
   * Optional injected verification key or JWKS resolver (e.g., Ed25519 public key
   * from `generateKeyPair('EdDSA')` in unit tests). Signature, `algorithms: ['EdDSA']`,
   * `issuer`, `exp`, and `sub` checks are ALWAYS strictly enforced.
   */
  readonly verificationKey?: JwtVerificationKey;
  /** Optional clock tolerance in seconds (defaults to 0 for strict expiry validation). */
  readonly clockToleranceSeconds?: number;
}

export class AuthVerificationError extends Error {
  readonly code:
    | 'MISSING_AUTH_HEADER'
    | 'MALFORMED_AUTH_HEADER'
    | 'INVALID_TOKEN'
    | 'MISSING_SUB_CLAIM';

  constructor(
    code: AuthVerificationError['code'],
    message: string,
  ) {
    super(message);
    this.name = 'AuthVerificationError';
    this.code = code;
  }
}

const remoteJwksCache = new Map<string, ReturnType<typeof createRemoteJWKSet>>();

function getCachedRemoteJwks(jwksUrl: string): ReturnType<typeof createRemoteJWKSet> {
  const normalizedUrl = jwksUrl.trim();
  const existing = remoteJwksCache.get(normalizedUrl);
  if (existing) return existing;
  const created = createRemoteJWKSet(new URL(normalizedUrl));
  remoteJwksCache.set(normalizedUrl, created);
  return created;
}

export function extractBearerToken(authorizationHeader: string | undefined | null): string {
  if (!authorizationHeader || authorizationHeader.trim().length === 0) {
    throw new AuthVerificationError(
      'MISSING_AUTH_HEADER',
      'Missing Authorization header. Expected "Authorization: Bearer <jwt>".',
    );
  }

  const match = /^Bearer\s+([^\s]+)$/i.exec(authorizationHeader.trim());
  if (!match || !match[1]) {
    throw new AuthVerificationError(
      'MALFORMED_AUTH_HEADER',
      'Malformed Authorization header. Expected "Authorization: Bearer <jwt>".',
    );
  }

  return match[1];
}

function parseAuthUserFromPayload(payload: JWTPayload, expectedIssuer: string): AuthUser {
  if (typeof payload.sub !== 'string' || payload.sub.trim().length === 0) {
    throw new AuthVerificationError(
      'MISSING_SUB_CLAIM',
      'JWT is missing a non-empty subject (sub) claim.',
    );
  }

  if (typeof payload.exp !== 'number' || !Number.isFinite(payload.exp)) {
    throw new AuthVerificationError(
      'INVALID_TOKEN',
      'JWT is missing a valid numeric expiration (exp) claim.',
    );
  }

  return {
    userId: payload.sub.trim(),
    email: typeof payload.email === 'string' ? payload.email : null,
    name: typeof payload.name === 'string' ? payload.name : null,
    issuer: typeof payload.iss === 'string' ? payload.iss : expectedIssuer,
    expiresAt: payload.exp,
  };
}

/**
 * Verifies a Neon Auth (Managed Better Auth) EdDSA JWT strictly enforcing:
 * - EdDSA (Ed25519) algorithm only (`algorithms: ['EdDSA']`)
 * - Valid signature via remote JWKS (or injected test Ed25519 key)
 * - Exact issuer (`iss === options.issuer`)
 * - Non-expired `exp` claim (`requiredClaims: ['sub', 'exp']`)
 * - Non-empty `sub` claim
 *
 * SECURITY BOUNDARY (`HACK-02`): Website authentication grants access ONLY to
 * off-chain workspace convenience records. It NEVER substitutes for Soroban
 * `require_auth()` wallet signatures.
 */
export async function verifyNeonAuthJwt(
  token: string,
  options: NeonAuthVerifierOptions,
): Promise<AuthUser> {
  const normalizedIssuer = options.issuer ? options.issuer.trim().replace(/\/+$/, '') : '';
  if (normalizedIssuer.length === 0) {
    throw new AuthVerificationError('INVALID_TOKEN', 'Auth issuer is not configured.');
  }

  try {
    const keyOrJwks = options.verificationKey ?? getCachedRemoteJwks(options.jwksUrl);
    const { payload } = await jwtVerify(token, keyOrJwks, {
      algorithms: ['EdDSA'],
      issuer: normalizedIssuer,
      requiredClaims: ['sub', 'exp'],
      clockTolerance: options.clockToleranceSeconds ?? 0,
    });
    return parseAuthUserFromPayload(payload, normalizedIssuer);
  } catch (err) {
    if (err instanceof AuthVerificationError) {
      throw err;
    }
    const detail = err instanceof Error ? err.message : 'JWT verification failed';
    throw new AuthVerificationError('INVALID_TOKEN', `Unauthorized: ${detail}`);
  }
}

export async function verifyNeonAuthHeader(
  authorizationHeader: string | undefined | null,
  options: NeonAuthVerifierOptions,
): Promise<AuthUser> {
  const token = extractBearerToken(authorizationHeader);
  return verifyNeonAuthJwt(token, options);
}

export interface AuthVariables {
  authUser: AuthUser | null;
}

/**
 * Hono middleware requiring a valid Neon Auth EdDSA Bearer JWT.
 * Responds with `401 Unauthorized` on missing, malformed, expired, wrong-issuer,
 * wrong-algorithm, or tampered tokens.
 */
export function requireNeonAuth(
  options: NeonAuthVerifierOptions,
): MiddlewareHandler<{ Variables: AuthVariables }> {
  return async (c, next) => {
    try {
      const authUser = await verifyNeonAuthHeader(c.req.header('authorization'), options);
      c.set('authUser', authUser);
      await next();
    } catch (err) {
      const code = err instanceof AuthVerificationError ? err.code : 'INVALID_TOKEN';
      const message =
        err instanceof AuthVerificationError
          ? err.message
          : 'Authentication required.';
      return c.json(
        {
          error: {
            code: 'UNAUTHORIZED',
            reason: code,
            message,
          },
        },
        401,
      );
    }
  };
}

/**
 * Hono middleware allowing anonymous guest access when NO `Authorization` header
 * is provided (e.g., guest `/pay/:requestId` sync), while strictly validating and
 * rejecting with `401 Unauthorized` if an invalid `Authorization` header IS sent.
 */
export function optionalNeonAuth(
  options: NeonAuthVerifierOptions,
): MiddlewareHandler<{ Variables: AuthVariables }> {
  return async (c, next) => {
    const header = c.req.header('authorization');
    if (!header || header.trim().length === 0) {
      c.set('authUser', null);
      await next();
      return;
    }

    try {
      const authUser = await verifyNeonAuthHeader(header, options);
      c.set('authUser', authUser);
      await next();
    } catch (err) {
      const code = err instanceof AuthVerificationError ? err.code : 'INVALID_TOKEN';
      const message =
        err instanceof AuthVerificationError ? err.message : 'Invalid authentication token.';
      return c.json(
        {
          error: {
            code: 'UNAUTHORIZED',
            reason: code,
            message,
          },
        },
        401,
      );
    }
  };
}

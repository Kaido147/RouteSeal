import { describe, expect, it, vi } from 'vitest';
import { AuthError, createAuthClient, isCompactJws, LOCAL_DEV_PREVIEW_TOKEN } from './index.ts';

function jsonResponse(
  body: unknown,
  status = 200,
  extraHeaders: Record<string, string> = {},
): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json', ...extraHeaders },
  });
}

function makeFakeCompactJws(payload: Record<string, unknown>): string {
  const encode = (obj: Record<string, unknown>) =>
    btoa(JSON.stringify(obj)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  return `${encode({ alg: 'EdDSA', typ: 'JWT' })}.${encode(payload)}.fake_ed25519_sig_segment`;
}

describe('Neon Auth Client Abstraction', () => {
  it('NEVER allows dev auth bypass in production builds when VITE_NEON_AUTH_BASE_URL is unset', async () => {
    const auth = createAuthClient({ isDev: false, neonAuthBaseUrl: '' });

    expect(auth.isConfigured).toBe(false);
    expect(auth.canUseLocalDevPreview).toBe(false);
    expect(auth.mode).toBe('neon-auth');
    expect(await auth.getSession()).toBeNull();
    expect(await auth.getAccessToken()).toBeNull();

    await expect(
      auth.signInWithEmail({ email: 'owner@example.com', password: 'password123' }),
    ).rejects.toMatchObject({ code: 'AUTH_NOT_CONFIGURED' });

    await expect(
      auth.signUpWithEmail({
        name: 'Northwind',
        email: 'owner@example.com',
        password: 'password123',
      }),
    ).rejects.toMatchObject({ code: 'AUTH_NOT_CONFIGURED' });

    await expect(auth.enterLocalDevPreview()).rejects.toMatchObject({
      code: 'LOCAL_DEV_PREVIEW_FORBIDDEN',
    });
  });

  it('allows explicit opt-in Local Dev Preview only when isDev is true and base URL is unset', async () => {
    const auth = createAuthClient({ isDev: true, neonAuthBaseUrl: '' });

    expect(auth.isConfigured).toBe(false);
    expect(auth.canUseLocalDevPreview).toBe(true);
    expect(auth.mode).toBe('local-dev-preview');
    expect(await auth.getSession()).toBeNull();
    expect(await auth.getAccessToken()).toBeNull();

    const session = await auth.enterLocalDevPreview();
    expect(session.mode).toBe('local-dev-preview');
    expect(session.user.email).toBe('owner@routeseal.local');
    expect(await auth.getAccessToken()).toBe(LOCAL_DEV_PREVIEW_TOKEN);

    await auth.signOut();
    expect(await auth.getSession()).toBeNull();
    expect(await auth.getAccessToken()).toBeNull();
  });

  it('calls Neon Auth Better Auth endpoints with credentials: include and handles 401 expiry', async () => {
    const onSessionExpired = vi.fn();
    const fetchMock = vi.fn<typeof fetch>();

    // 1. signInWithEmail
    fetchMock.mockResolvedValueOnce(
      jsonResponse({
        user: { id: 'usr_123', email: 'owner@acme.test', name: 'Acme Owner' },
        token: 'jwt-header.eyJleHAiOjQ5OTk5OTk5OTl9.sig',
      }),
    );

    // 2. getAccessToken (cached, so no fetch)
    // 3. getSession -> 401 triggers onSessionExpired
    fetchMock.mockResolvedValueOnce(jsonResponse({ error: 'Expired' }, 401));

    // 4. signOut
    fetchMock.mockResolvedValueOnce(jsonResponse({ success: true }, 200));

    const auth = createAuthClient({
      neonAuthBaseUrl: 'https://ep-demo.neonauth.us-east-1.aws.neon.tech/neondb/auth/',
      isDev: false,
      fetchFn: fetchMock,
      onSessionExpired,
    });

    expect(auth.isConfigured).toBe(true);
    expect(auth.canUseLocalDevPreview).toBe(false);
    expect(auth.mode).toBe('neon-auth');

    const session = await auth.signInWithEmail({
      email: 'owner@acme.test',
      password: 'correct-horse-battery-staple',
    });

    expect(session.user).toEqual({
      id: 'usr_123',
      email: 'owner@acme.test',
      name: 'Acme Owner',
    });
    expect(fetchMock).toHaveBeenNthCalledWith(
      1,
      'https://ep-demo.neonauth.us-east-1.aws.neon.tech/neondb/auth/sign-in/email',
      expect.objectContaining({
        method: 'POST',
        credentials: 'include',
      }),
    );

    expect(await auth.getAccessToken()).toBe('jwt-header.eyJleHAiOjQ5OTk5OTk5OTl9.sig');

    // Simulate expired session on /get-session
    expect(await auth.getSession()).toBeNull();
    expect(onSessionExpired).toHaveBeenCalledTimes(1);

    await auth.signOut();
    expect(fetchMock).toHaveBeenNthCalledWith(
      3,
      'https://ep-demo.neonauth.us-east-1.aws.neon.tech/neondb/auth/sign-out',
      expect.objectContaining({
        method: 'POST',
        credentials: 'include',
      }),
    );
  });

  it('throws INVALID_CREDENTIALS on 401 during sign-in', async () => {
    const fetchMock = vi.fn<typeof fetch>().mockResolvedValueOnce(
      jsonResponse({ message: 'Invalid email or password' }, 401),
    );

    const auth = createAuthClient({
      neonAuthBaseUrl: 'https://auth.routeseal.test',
      isDev: false,
      fetchFn: fetchMock,
    });

    await expect(
      auth.signInWithEmail({ email: 'bad@example.com', password: 'wrong' }),
    ).rejects.toBeInstanceOf(AuthError);
  });

  it('validates 3-segment Compact JWS syntax strictly via isCompactJws()', () => {
    const validJwt = makeFakeCompactJws({ sub: 'usr_1', exp: Math.floor(Date.now() / 1000) + 900 });
    expect(isCompactJws(validJwt)).toBe(true);
    expect(isCompactJws('opaque_session_token_123')).toBe(false);
    expect(isCompactJws('signed_cookie.hmac_signature')).toBe(false);
    expect(isCompactJws('a.b.c.d')).toBe(false);
    expect(isCompactJws('a..c')).toBe(false);
    expect(isCompactJws(`${validJwt} `)).toBe(false);
    expect(isCompactJws('')).toBe(false);
    expect(isCompactJws(null)).toBe(false);
  });

  it('never returns Better Auth opaque session token from sign-in and exchanges it via GET /token', async () => {
    const onSessionExpired = vi.fn();
    const fetchMock = vi.fn<typeof fetch>();
    const futureExp = Math.floor(Date.now() / 1000) + 900;
    const expectedJwt = makeFakeCompactJws({ sub: 'usr_opaque_1', exp: futureExp });

    // 1. POST /sign-in/email returns Better Auth opaque session token (NOT a Compact JWS)
    fetchMock.mockResolvedValueOnce(
      jsonResponse({
        redirect: false,
        token: 'opaque_session_token_123',
        user: { id: 'usr_opaque_1', email: 'owner@northwind.test', name: 'Northwind' },
      }),
    );

    // 2. GET /token exchanges session for a real 3-part Compact JWS
    fetchMock.mockResolvedValueOnce(jsonResponse({ token: expectedJwt }));

    // 3. GET /get-session and 4. POST /sign-out also receive opaque Bearer fallback
    fetchMock.mockResolvedValueOnce(
      jsonResponse({
        user: { id: 'usr_opaque_1', email: 'owner@northwind.test', name: 'Northwind' },
        session: { token: 'opaque_session_token_123' },
      }),
    );
    fetchMock.mockResolvedValueOnce(jsonResponse({ success: true }));

    const auth = createAuthClient({
      neonAuthBaseUrl: 'https://ep-demo.neonauth.us-east-2.aws.neon.tech/neondb/auth',
      isDev: false,
      fetchFn: fetchMock,
      onSessionExpired,
    });

    await auth.signInWithEmail({
      email: 'owner@northwind.test',
      password: 'correct-horse-battery-staple',
    });

    const accessToken = await auth.getAccessToken();
    expect(accessToken).not.toBe('opaque_session_token_123');
    expect(accessToken).toBe(expectedJwt);
    expect(isCompactJws(accessToken)).toBe(true);

    // Verify GET /token sent credentials: 'include' AND Authorization: Bearer <opaqueSessionToken>
    expect(fetchMock).toHaveBeenNthCalledWith(
      2,
      'https://ep-demo.neonauth.us-east-2.aws.neon.tech/neondb/auth/token',
      expect.objectContaining({
        method: 'GET',
        credentials: 'include',
        headers: expect.objectContaining({
          Authorization: 'Bearer opaque_session_token_123',
        }),
      }),
    );

    // Second call uses cached Compact JWS without another /token fetch
    expect(await auth.getAccessToken()).toBe(expectedJwt);
    expect(fetchMock).toHaveBeenCalledTimes(2);

    // /get-session and /sign-out also send the opaque session token fallback
    await auth.getSession();
    expect(fetchMock).toHaveBeenNthCalledWith(
      3,
      'https://ep-demo.neonauth.us-east-2.aws.neon.tech/neondb/auth/get-session',
      expect.objectContaining({
        method: 'GET',
        credentials: 'include',
        headers: expect.objectContaining({
          Authorization: 'Bearer opaque_session_token_123',
        }),
      }),
    );

    await auth.signOut();
    expect(fetchMock).toHaveBeenNthCalledWith(
      4,
      'https://ep-demo.neonauth.us-east-2.aws.neon.tech/neondb/auth/sign-out',
      expect.objectContaining({
        method: 'POST',
        credentials: 'include',
        headers: expect.objectContaining({
          Authorization: 'Bearer opaque_session_token_123',
        }),
      }),
    );
    expect(onSessionExpired).not.toHaveBeenCalled();
  });

  it('captures set-auth-jwt and set-auth-token headers on sign-up and /token responses', async () => {
    const fetchMock = vi.fn<typeof fetch>();
    const futureExp = Math.floor(Date.now() / 1000) + 900;
    const headerJwt = makeFakeCompactJws({ sub: 'usr_signup_1', exp: futureExp });

    // 1. signUpWithEmail returns opaque body token + set-auth-jwt & set-auth-token headers
    fetchMock.mockResolvedValueOnce(
      jsonResponse(
        {
          token: 'opaque_body_token',
          user: { id: 'usr_signup_1', email: 'new@northwind.test', name: 'New Biz' },
        },
        200,
        {
          'set-auth-jwt': headerJwt,
          'set-auth-token': 'header_session_token_456',
        },
      ),
    );

    const auth = createAuthClient({
      neonAuthBaseUrl: 'https://ep-demo.neonauth.us-east-2.aws.neon.tech/neondb/auth',
      isDev: false,
      fetchFn: fetchMock,
    });

    await auth.signUpWithEmail({
      name: 'New Biz',
      email: 'new@northwind.test',
      password: 'correct-horse-battery-staple',
    });

    // Captured directly from set-auth-jwt without needing a /token roundtrip
    expect(await auth.getAccessToken()).toBe(headerJwt);
    expect(fetchMock).toHaveBeenCalledTimes(1);

    // Also verify /token returning JWT only in set-auth-jwt header
    const fetchMock2 = vi.fn<typeof fetch>();
    const tokenHeaderJwt = makeFakeCompactJws({ sub: 'usr_signup_2', exp: futureExp });
    fetchMock2.mockResolvedValueOnce(
      jsonResponse({
        token: 'opaque_signup_only',
        user: { id: 'usr_signup_2', email: 'two@northwind.test', name: 'Two Biz' },
      }),
    );
    fetchMock2.mockResolvedValueOnce(
      jsonResponse({}, 200, { 'set-auth-jwt': tokenHeaderJwt }),
    );

    const auth2 = createAuthClient({
      neonAuthBaseUrl: 'https://ep-demo.neonauth.us-east-2.aws.neon.tech/neondb/auth',
      isDev: false,
      fetchFn: fetchMock2,
    });

    await auth2.signUpWithEmail({
      name: 'Two Biz',
      email: 'two@northwind.test',
      password: 'correct-horse-battery-staple',
    });
    expect(await auth2.getAccessToken()).toBe(tokenHeaderJwt);
    expect(fetchMock2).toHaveBeenCalledTimes(2);
  });

  it('refreshes cached JWT automatically via GET /token when expired or within 30s skew', async () => {
    const fetchMock = vi.fn<typeof fetch>();
    const nowSeconds = Math.floor(Date.now() / 1000);
    const expiringSoonJwt = makeFakeCompactJws({ sub: 'usr_refresh', exp: nowSeconds + 15 });
    const freshJwt = makeFakeCompactJws({ sub: 'usr_refresh', exp: nowSeconds + 900 });

    // 1. Sign in with opaque session token + JWT that expires in 15s (< 30s safety skew)
    fetchMock.mockResolvedValueOnce(
      jsonResponse(
        {
          token: 'opaque_refresh_session',
          user: { id: 'usr_refresh', email: 'refresh@acme.test', name: 'Refresh' },
        },
        200,
        { 'set-auth-jwt': expiringSoonJwt },
      ),
    );

    // 2. GET /token returns fresh Compact JWS
    fetchMock.mockResolvedValueOnce(jsonResponse({ token: freshJwt }));

    const auth = createAuthClient({
      neonAuthBaseUrl: 'https://ep-demo.neonauth.us-east-2.aws.neon.tech/neondb/auth',
      isDev: false,
      fetchFn: fetchMock,
    });

    await auth.signInWithEmail({ email: 'refresh@acme.test', password: 'password123' });

    const token = await auth.getAccessToken();
    expect(token).toBe(freshJwt);
    expect(fetchMock).toHaveBeenNthCalledWith(
      2,
      'https://ep-demo.neonauth.us-east-2.aws.neon.tech/neondb/auth/token',
      expect.objectContaining({
        method: 'GET',
        credentials: 'include',
        headers: expect.objectContaining({
          Authorization: 'Bearer opaque_refresh_session',
        }),
      }),
    );
  });

  it('rejects non-JWS responses from GET /token and triggers onSessionExpired instead of returning an opaque token', async () => {
    const onSessionExpired = vi.fn();
    const fetchMock = vi.fn<typeof fetch>();

    // 1. Sign in returns opaque session token
    fetchMock.mockResolvedValueOnce(
      jsonResponse({
        token: 'opaque_session_token_123',
        user: { id: 'usr_bad_token', email: 'badtoken@acme.test', name: 'Bad Token' },
      }),
    );

    // 2. GET /token unexpectedly returns a non-JWS opaque string
    fetchMock.mockResolvedValueOnce(jsonResponse({ token: 'still_not_a_compact_jws' }));

    const auth = createAuthClient({
      neonAuthBaseUrl: 'https://ep-demo.neonauth.us-east-2.aws.neon.tech/neondb/auth',
      isDev: false,
      fetchFn: fetchMock,
      onSessionExpired,
    });

    await auth.signInWithEmail({ email: 'badtoken@acme.test', password: 'password123' });

    const token = await auth.getAccessToken();
    expect(token).toBeNull();
    expect(onSessionExpired).toHaveBeenCalledTimes(1);
  });

  it('deduplicates concurrent getAccessToken() calls into a single GET /token request', async () => {
    const fetchMock = vi.fn<typeof fetch>();
    const futureExp = Math.floor(Date.now() / 1000) + 900;
    const expectedJwt = makeFakeCompactJws({ sub: 'usr_dedup', exp: futureExp });

    fetchMock.mockResolvedValueOnce(
      jsonResponse({
        token: 'opaque_dedup_session',
        user: { id: 'usr_dedup', email: 'dedup@acme.test', name: 'Dedup' },
      }),
    );
    fetchMock.mockResolvedValueOnce(jsonResponse({ token: expectedJwt }));

    const auth = createAuthClient({
      neonAuthBaseUrl: 'https://ep-demo.neonauth.us-east-2.aws.neon.tech/neondb/auth',
      isDev: false,
      fetchFn: fetchMock,
    });

    await auth.signInWithEmail({ email: 'dedup@acme.test', password: 'password123' });

    const [t1, t2, t3] = await Promise.all([
      auth.getAccessToken(),
      auth.getAccessToken(),
      auth.getAccessToken(),
    ]);

    expect(t1).toBe(expectedJwt);
    expect(t2).toBe(expectedJwt);
    expect(t3).toBe(expectedJwt);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });
});

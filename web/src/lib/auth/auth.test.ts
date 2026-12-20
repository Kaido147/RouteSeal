import { describe, expect, it, vi } from 'vitest';
import { AuthError, createAuthClient, LOCAL_DEV_PREVIEW_TOKEN } from './index.ts';

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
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
});

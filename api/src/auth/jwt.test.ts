import { Hono } from 'hono';
import { generateKeyPair, SignJWT } from 'jose';
import { beforeAll, describe, expect, it } from 'vitest';
import {
  optionalNeonAuth,
  requireNeonAuth,
  verifyNeonAuthJwt,
  type AuthVariables,
  type JwtVerificationKey,
} from './jwt.ts';

const TEST_ISSUER = 'https://ep-test.neonauth.us-east-2.aws.neon.tech';
const TEST_JWKS_URL = `${TEST_ISSUER}/neondb/auth/.well-known/jwks.json`;

describe('api/src/auth/jwt — Neon Auth EdDSA JWKS verification', () => {
  let validPrivateKey: Parameters<SignJWT['sign']>[0];
  let validPublicKey: JwtVerificationKey;
  let attackerPrivateKey: Parameters<SignJWT['sign']>[0];

  beforeAll(async () => {
    const validPair = await generateKeyPair('EdDSA', { crv: 'Ed25519' });
    validPrivateKey = validPair.privateKey;
    validPublicKey = validPair.publicKey;

    const attackerPair = await generateKeyPair('EdDSA', { crv: 'Ed25519' });
    attackerPrivateKey = attackerPair.privateKey;
  });

  function buildTestApp() {
    const app = new Hono<{ Variables: AuthVariables }>();
    const opts = {
      jwksUrl: TEST_JWKS_URL,
      issuer: TEST_ISSUER,
      verificationKey: validPublicKey,
    };

    app.get('/protected', requireNeonAuth(opts), (c) => {
      return c.json({ user: c.get('authUser') });
    });

    app.get('/optional', optionalNeonAuth(opts), (c) => {
      return c.json({ user: c.get('authUser') });
    });

    return app;
  }

  it('accepts a valid EdDSA-signed Neon Auth JWT', async () => {
    const token = await new SignJWT({ email: 'owner@acme.test', name: 'Acme Owner' })
      .setProtectedHeader({ alg: 'EdDSA', typ: 'JWT' })
      .setIssuer(TEST_ISSUER)
      .setSubject('user_01_valid')
      .setIssuedAt()
      .setExpirationTime('15m')
      .sign(validPrivateKey);

    const app = buildTestApp();
    const res = await app.request('/protected', {
      headers: { Authorization: `Bearer ${token}` },
    });

    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      user: { userId: string; email: string | null; issuer: string; expiresAt: number };
    };
    expect(body.user.userId).toBe('user_01_valid');
    expect(body.user.email).toBe('owner@acme.test');
    expect(body.user.issuer).toBe(TEST_ISSUER);
    expect(body.user.expiresAt).toBeGreaterThan(Math.floor(Date.now() / 1000));
  });

  it('rejects an expired EdDSA JWT with 401', async () => {
    const now = Math.floor(Date.now() / 1000);
    const expiredToken = await new SignJWT({})
      .setProtectedHeader({ alg: 'EdDSA', typ: 'JWT' })
      .setIssuer(TEST_ISSUER)
      .setSubject('user_01_valid')
      .setIssuedAt(now - 3600)
      .setExpirationTime(now - 60)
      .sign(validPrivateKey);

    const app = buildTestApp();
    const res = await app.request('/protected', {
      headers: { Authorization: `Bearer ${expiredToken}` },
    });

    expect(res.status).toBe(401);
  });

  it('rejects a token with wrong issuer with 401', async () => {
    const wrongIssToken = await new SignJWT({})
      .setProtectedHeader({ alg: 'EdDSA', typ: 'JWT' })
      .setIssuer('https://evil.example.com')
      .setSubject('user_01_valid')
      .setIssuedAt()
      .setExpirationTime('15m')
      .sign(validPrivateKey);

    const app = buildTestApp();
    const res = await app.request('/protected', {
      headers: { Authorization: `Bearer ${wrongIssToken}` },
    });

    expect(res.status).toBe(401);
  });

  it('rejects a token signed with a different Ed25519 key (tampered/forged signature) with 401', async () => {
    const forgedToken = await new SignJWT({})
      .setProtectedHeader({ alg: 'EdDSA', typ: 'JWT' })
      .setIssuer(TEST_ISSUER)
      .setSubject('user_01_valid')
      .setIssuedAt()
      .setExpirationTime('15m')
      .sign(attackerPrivateKey);

    const app = buildTestApp();
    const res = await app.request('/protected', {
      headers: { Authorization: `Bearer ${forgedToken}` },
    });

    expect(res.status).toBe(401);
  });

  it('rejects a valid token whose payload was tampered with', async () => {
    const validToken = await new SignJWT({})
      .setProtectedHeader({ alg: 'EdDSA', typ: 'JWT' })
      .setIssuer(TEST_ISSUER)
      .setSubject('user_01_valid')
      .setIssuedAt()
      .setExpirationTime('15m')
      .sign(validPrivateKey);

    const parts = validToken.split('.');
    const tamperedPayload = Buffer.from(
      JSON.stringify({
        iss: TEST_ISSUER,
        sub: 'user_99_victim',
        exp: Math.floor(Date.now() / 1000) + 900,
      }),
    ).toString('base64url');
    const tamperedToken = `${parts[0]}.${tamperedPayload}.${parts[2]}`;

    const app = buildTestApp();
    const res = await app.request('/protected', {
      headers: { Authorization: `Bearer ${tamperedToken}` },
    });

    expect(res.status).toBe(401);
  });

  it('rejects tokens missing exp or sub claims', async () => {
    const noExpToken = await new SignJWT({})
      .setProtectedHeader({ alg: 'EdDSA', typ: 'JWT' })
      .setIssuer(TEST_ISSUER)
      .setSubject('user_no_exp')
      .setIssuedAt()
      .sign(validPrivateKey);

    await expect(
      verifyNeonAuthJwt(noExpToken, {
        jwksUrl: TEST_JWKS_URL,
        issuer: TEST_ISSUER,
        verificationKey: validPublicKey,
      }),
    ).rejects.toThrow();

    const emptySubToken = await new SignJWT({})
      .setProtectedHeader({ alg: 'EdDSA', typ: 'JWT' })
      .setIssuer(TEST_ISSUER)
      .setSubject('   ')
      .setIssuedAt()
      .setExpirationTime('15m')
      .sign(validPrivateKey);

    await expect(
      verifyNeonAuthJwt(emptySubToken, {
        jwksUrl: TEST_JWKS_URL,
        issuer: TEST_ISSUER,
        verificationKey: validPublicKey,
      }),
    ).rejects.toThrow();
  });

  it('rejects non-EdDSA (HS256) tokens with 401', async () => {
    const hsToken = await new SignJWT({})
      .setProtectedHeader({ alg: 'HS256', typ: 'JWT' })
      .setIssuer(TEST_ISSUER)
      .setSubject('user_01_valid')
      .setIssuedAt()
      .setExpirationTime('15m')
      .sign(new TextEncoder().encode('super-secret-hmac-key-32-bytes-long!'));

    const app = buildTestApp();
    const res = await app.request('/protected', {
      headers: { Authorization: `Bearer ${hsToken}` },
    });

    expect(res.status).toBe(401);
  });

  it('rejects missing or malformed Authorization headers with 401', async () => {
    const app = buildTestApp();

    const missing = await app.request('/protected');
    expect(missing.status).toBe(401);

    const basic = await app.request('/protected', {
      headers: { Authorization: 'Basic dXNlcjpwYXNz' },
    });
    expect(basic.status).toBe(401);
  });

  it('optionalNeonAuth allows anonymous guest when header absent, but rejects invalid header with 401', async () => {
    const app = buildTestApp();

    const guestRes = await app.request('/optional');
    expect(guestRes.status).toBe(200);
    expect(await guestRes.json()).toEqual({ user: null });

    const badTokenRes = await app.request('/optional', {
      headers: { Authorization: 'Bearer not-a-jwt' },
    });
    expect(badTokenRes.status).toBe(401);
  });

  it('normalizes trailing slash on configured issuer without weakening exact issuer validation', async () => {
    const validToken = await new SignJWT({ email: 'owner@acme.test' })
      .setProtectedHeader({ alg: 'EdDSA', typ: 'JWT' })
      .setIssuer(TEST_ISSUER)
      .setSubject('user_trailing_slash')
      .setIssuedAt()
      .setExpirationTime('15m')
      .sign(validPrivateKey);

    const verified = await verifyNeonAuthJwt(validToken, {
      jwksUrl: TEST_JWKS_URL,
      issuer: `${TEST_ISSUER}/`,
      verificationKey: validPublicKey,
    });
    expect(verified.userId).toBe('user_trailing_slash');
    expect(verified.issuer).toBe(TEST_ISSUER);

    const wrongIssToken = await new SignJWT({})
      .setProtectedHeader({ alg: 'EdDSA', typ: 'JWT' })
      .setIssuer('https://evil.example.com')
      .setSubject('user_trailing_slash')
      .setIssuedAt()
      .setExpirationTime('15m')
      .sign(validPrivateKey);

    await expect(
      verifyNeonAuthJwt(wrongIssToken, {
        jwksUrl: TEST_JWKS_URL,
        issuer: `${TEST_ISSUER}/`,
        verificationKey: validPublicKey,
      }),
    ).rejects.toThrow();
  });

  it('rejects Better Auth opaque session tokens with 401 INVALID_TOKEN', async () => {
    const app = buildTestApp();
    const res = await app.request('/protected', {
      headers: { Authorization: 'Bearer opaque_session_token_123' },
    });

    expect(res.status).toBe(401);
    const body = (await res.json()) as { error: { code: string; reason: string } };
    expect(body.error.code).toBe('UNAUTHORIZED');
    expect(body.error.reason).toBe('INVALID_TOKEN');
  });
});

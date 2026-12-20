import { describe, expect, it } from 'vitest';
import {
  assertTestnetOnly,
  ConfigValidationError,
  DEFAULT_ALLOWED_ASSET_CONTRACT_ID,
  DEFAULT_ROUTESEAL_CONTRACT_ID,
  DEFAULT_TESTNET_RPC_URL,
  EXPECTED_TESTNET_PASSPHRASE,
  parseApiConfig,
} from './config.ts';

const VALID_ENV = {
  DATABASE_URL: 'postgres://routeseal_app:pass@ep-demo.us-east-2.aws.neon.tech/neondb?sslmode=require',
  NEON_AUTH_BASE_URL: 'https://ep-demo.neonauth.us-east-2.aws.neon.tech/neondb/auth',
  NEON_AUTH_JWKS_URL: 'https://ep-demo.neonauth.us-east-2.aws.neon.tech/neondb/auth/.well-known/jwks.json',
  NEON_AUTH_ISSUER: 'https://ep-demo.neonauth.us-east-2.aws.neon.tech',
  STELLAR_NETWORK_PASSPHRASE: EXPECTED_TESTNET_PASSPHRASE,
  STELLAR_RPC_URL: DEFAULT_TESTNET_RPC_URL,
  ROUTESEAL_CONTRACT_ID: DEFAULT_ROUTESEAL_CONTRACT_ID,
  ALLOWED_ASSET_CONTRACT_ID: DEFAULT_ALLOWED_ASSET_CONTRACT_ID,
};

describe('api/src/config — Testnet-only guardrails & strict env validation', () => {
  it('accepts valid Testnet configuration', () => {
    const cfg = parseApiConfig(VALID_ENV, { requireDatabaseUrl: true });
    expect(cfg.stellarNetworkPassphrase).toBe(EXPECTED_TESTNET_PASSPHRASE);
    expect(cfg.routesealContractId).toBe(DEFAULT_ROUTESEAL_CONTRACT_ID);
    expect(cfg.allowedAssetContractId).toBe(DEFAULT_ALLOWED_ASSET_CONTRACT_ID);
  });

  it('rejects Stellar Mainnet network passphrase', () => {
    expect(() =>
      assertTestnetOnly({
        stellarNetworkPassphrase: 'Public Global Stellar Network ; September 2015',
        stellarRpcUrl: DEFAULT_TESTNET_RPC_URL,
      }),
    ).toThrow(ConfigValidationError);
  });

  it('rejects Mainnet RPC endpoints even with Testnet passphrase', () => {
    expect(() =>
      parseApiConfig({
        ...VALID_ENV,
        STELLAR_RPC_URL: 'https://mainnet.sorobanrpc.com',
      }),
    ).toThrow(ConfigValidationError);
  });

  it('rejects missing DATABASE_URL when requireDatabaseUrl is true', () => {
    expect(() =>
      parseApiConfig(
        { ...VALID_ENV, DATABASE_URL: '' },
        { requireDatabaseUrl: true },
      ),
    ).toThrow(ConfigValidationError);
  });

  it('rejects malformed contract IDs', () => {
    expect(() =>
      parseApiConfig({
        ...VALID_ENV,
        ROUTESEAL_CONTRACT_ID: 'NOT_A_CONTRACT_ID',
      }),
    ).toThrow(ConfigValidationError);
  });
});

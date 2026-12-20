import { z } from 'zod';

export const EXPECTED_TESTNET_PASSPHRASE = 'Test SDF Network ; September 2015' as const;

export const DEFAULT_TESTNET_RPC_URL = 'https://soroban-testnet.stellar.org';
export const DEFAULT_ROUTESEAL_CONTRACT_ID =
  'CDSFQT7BTU75GMJ7RUDGCY4V76ITV42SFBDCX22HCFJ76Z74DA4I644T';
export const DEFAULT_ALLOWED_ASSET_CONTRACT_ID =
  'CAJLHHEAJNT2E4KPN2BQIR5JOSUZECMAMZE6MIDMTH34AQU5MZOJTAWJ';

const FORBIDDEN_MAINNET_PATTERNS = [
  'public global stellar network',
  'horizon.stellar.org',
  'mainnet.sorobanrpc.com',
  'soroban-mainnet',
  'pubnet',
] as const;

const CONTRACT_ID_RE = /^C[A-Z2-7]{55}$/;

export interface ApiEnvInput {
  DATABASE_URL?: string;
  NEON_AUTH_BASE_URL?: string;
  NEON_AUTH_JWKS_URL?: string;
  NEON_AUTH_ISSUER?: string;
  STELLAR_NETWORK_PASSPHRASE?: string;
  STELLAR_RPC_URL?: string;
  ROUTESEAL_CONTRACT_ID?: string;
  ALLOWED_ASSET_CONTRACT_ID?: string;
}

export interface ApiConfig {
  readonly databaseUrl: string | null;
  readonly neonAuthBaseUrl: string;
  readonly neonAuthJwksUrl: string;
  readonly neonAuthIssuer: string;
  readonly stellarNetworkPassphrase: typeof EXPECTED_TESTNET_PASSPHRASE;
  readonly stellarRpcUrl: string;
  readonly routesealContractId: string;
  readonly allowedAssetContractId: string;
}

const rawEnvSchema = z.object({
  DATABASE_URL: z.string().trim().optional(),
  NEON_AUTH_BASE_URL: z.string().trim().url('NEON_AUTH_BASE_URL must be a valid URL'),
  NEON_AUTH_JWKS_URL: z.string().trim().url('NEON_AUTH_JWKS_URL must be a valid URL'),
  NEON_AUTH_ISSUER: z.string().trim().min(1, 'NEON_AUTH_ISSUER must be non-empty'),
  STELLAR_NETWORK_PASSPHRASE: z
    .string()
    .trim()
    .min(1, 'STELLAR_NETWORK_PASSPHRASE is required'),
  STELLAR_RPC_URL: z.string().trim().url('STELLAR_RPC_URL must be a valid URL'),
  ROUTESEAL_CONTRACT_ID: z
    .string()
    .trim()
    .regex(CONTRACT_ID_RE, 'ROUTESEAL_CONTRACT_ID must be a valid Stellar contract StrKey (C...)'),
  ALLOWED_ASSET_CONTRACT_ID: z
    .string()
    .trim()
    .regex(
      CONTRACT_ID_RE,
      'ALLOWED_ASSET_CONTRACT_ID must be a valid Stellar contract StrKey (C...)',
    ),
});

export class ConfigValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ConfigValidationError';
  }
}

/**
 * Hard-locks the API strictly to Stellar Testnet (`PROD-14` / `AGENTS.md §3`).
 * Rejects any non-Testnet passphrase or Mainnet RPC endpoint.
 */
export function assertTestnetOnly(params: {
  stellarNetworkPassphrase: string;
  stellarRpcUrl: string;
}): asserts params is {
  stellarNetworkPassphrase: typeof EXPECTED_TESTNET_PASSPHRASE;
  stellarRpcUrl: string;
} {
  if (params.stellarNetworkPassphrase !== EXPECTED_TESTNET_PASSPHRASE) {
    throw new ConfigValidationError(
      `Unsupported STELLAR_NETWORK_PASSPHRASE "${params.stellarNetworkPassphrase}". RouteSeal Track A is restricted strictly to Stellar Testnet ("${EXPECTED_TESTNET_PASSPHRASE}").`,
    );
  }

  const lowerCombined = `${params.stellarNetworkPassphrase} ${params.stellarRpcUrl}`.toLowerCase();
  for (const pattern of FORBIDDEN_MAINNET_PATTERNS) {
    if (lowerCombined.includes(pattern)) {
      throw new ConfigValidationError(
        `Mainnet endpoint or network pattern detected ("${pattern}"). RouteSeal Track A is restricted strictly to Stellar Testnet.`,
      );
    }
  }
}

export interface ParseApiConfigOptions {
  requireDatabaseUrl?: boolean;
}

/**
 * Validates runtime environment bindings and enforces Testnet-only guardrails.
 */
export function parseApiConfig(
  env: ApiEnvInput,
  options: ParseApiConfigOptions = {},
): ApiConfig {
  const normalizedInput = {
    DATABASE_URL: env.DATABASE_URL?.trim() || undefined,
    NEON_AUTH_BASE_URL: env.NEON_AUTH_BASE_URL?.trim() ?? '',
    NEON_AUTH_JWKS_URL: env.NEON_AUTH_JWKS_URL?.trim() ?? '',
    NEON_AUTH_ISSUER: env.NEON_AUTH_ISSUER?.trim() ?? '',
    STELLAR_NETWORK_PASSPHRASE:
      env.STELLAR_NETWORK_PASSPHRASE?.trim() || EXPECTED_TESTNET_PASSPHRASE,
    STELLAR_RPC_URL: env.STELLAR_RPC_URL?.trim() || DEFAULT_TESTNET_RPC_URL,
    ROUTESEAL_CONTRACT_ID: env.ROUTESEAL_CONTRACT_ID?.trim() || DEFAULT_ROUTESEAL_CONTRACT_ID,
    ALLOWED_ASSET_CONTRACT_ID:
      env.ALLOWED_ASSET_CONTRACT_ID?.trim() || DEFAULT_ALLOWED_ASSET_CONTRACT_ID,
  };

  const parsed = rawEnvSchema.safeParse(normalizedInput);
  if (!parsed.success) {
    const issues = parsed.error.issues
      .map((i) => `${i.path.join('.') || 'env'}: ${i.message}`)
      .join('; ');
    throw new ConfigValidationError(`Invalid API environment configuration: ${issues}`);
  }

  const data = parsed.data;
  assertTestnetOnly({
    stellarNetworkPassphrase: data.STELLAR_NETWORK_PASSPHRASE,
    stellarRpcUrl: data.STELLAR_RPC_URL,
  });

  if (options.requireDatabaseUrl && !data.DATABASE_URL) {
    throw new ConfigValidationError('DATABASE_URL is required in deployed/Postgres mode.');
  }

  if (data.DATABASE_URL && !/^postgres(ql)?:\/\//i.test(data.DATABASE_URL)) {
    throw new ConfigValidationError('DATABASE_URL must be a postgres:// or postgresql:// URI.');
  }

  return {
    databaseUrl: data.DATABASE_URL ?? null,
    neonAuthBaseUrl: data.NEON_AUTH_BASE_URL,
    neonAuthJwksUrl: data.NEON_AUTH_JWKS_URL,
    neonAuthIssuer: data.NEON_AUTH_ISSUER,
    stellarNetworkPassphrase: EXPECTED_TESTNET_PASSPHRASE,
    stellarRpcUrl: data.STELLAR_RPC_URL,
    routesealContractId: data.ROUTESEAL_CONTRACT_ID,
    allowedAssetContractId: data.ALLOWED_ASSET_CONTRACT_ID,
  };
}

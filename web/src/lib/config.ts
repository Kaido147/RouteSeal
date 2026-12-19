export interface RouteSealAppConfig {
  readonly networkPassphrase: string;
  readonly rpcUrl: string;
  readonly horizonUrl: string;
  readonly contractId: string;
  readonly allowedAssetContractId: string;
  readonly allowedAssetCode: string;
  readonly allowedAssetIssuer: string;
  readonly allowedAssetLabel: string;
  readonly allowedAssetDecimals: number;
  readonly explorerBaseUrl: string;
}

export const EXPECTED_TESTNET_PASSPHRASE = 'Test SDF Network ; September 2015';

// Public Stellar Testnet deployment defaults from deployments/testnet.json (zero secrets)
export const DEFAULT_TESTNET_CONFIG: RouteSealAppConfig = {
  networkPassphrase: EXPECTED_TESTNET_PASSPHRASE,
  rpcUrl: 'https://soroban-testnet.stellar.org',
  horizonUrl: 'https://horizon-testnet.stellar.org',
  contractId: 'CDSFQT7BTU75GMJ7RUDGCY4V76ITV42SFBDCX22HCFJ76Z74DA4I644T',
  allowedAssetContractId: 'CAJLHHEAJNT2E4KPN2BQIR5JOSUZECMAMZE6MIDMTH34AQU5MZOJTAWJ',
  allowedAssetCode: 'RSDEMO',
  allowedAssetIssuer: 'GAU6GZZCNA6L63DZCXZTA32MOVO3BVZU44KVMKUWVWX5GRF7DGE5CORA',
  allowedAssetLabel: 'RSDEMO (Demo Token — Not USDC)',
  allowedAssetDecimals: 7,
  explorerBaseUrl: 'https://stellar.expert/explorer/testnet',
};

const FORBIDDEN_MAINNET_PATTERNS = [
  'public global stellar network',
  'horizon.stellar.org',
  'mainnet.sorobanrpc.com',
  'soroban-mainnet',
  'pubnet',
];

function readEnv(key: string): string | undefined {
  const metaEnv = (import.meta as unknown as { env?: Record<string, string | undefined> }).env;
  const val = metaEnv?.[key];
  return typeof val === 'string' && val.trim().length > 0 ? val.trim() : undefined;
}

export function assertTestnetConfig(config: RouteSealAppConfig): void {
  if (config.networkPassphrase !== EXPECTED_TESTNET_PASSPHRASE) {
    throw new Error(
      `Unsupported network passphrase "${config.networkPassphrase}". RouteSeal MVP is restricted strictly to Stellar Testnet ("${EXPECTED_TESTNET_PASSPHRASE}").`,
    );
  }
  const combined = `${config.rpcUrl} ${config.horizonUrl} ${config.explorerBaseUrl}`.toLowerCase();
  for (const pattern of FORBIDDEN_MAINNET_PATTERNS) {
    if (combined.includes(pattern)) {
      throw new Error(
        `Mainnet endpoint detected ("${pattern}"). RouteSeal MVP is restricted strictly to Stellar Testnet.`,
      );
    }
  }
}

export function getAppConfig(overrides?: Partial<RouteSealAppConfig>): RouteSealAppConfig {
  const cfg: RouteSealAppConfig = {
    networkPassphrase:
      overrides?.networkPassphrase ??
      readEnv('VITE_STELLAR_NETWORK_PASSPHRASE') ??
      DEFAULT_TESTNET_CONFIG.networkPassphrase,
    rpcUrl: overrides?.rpcUrl ?? readEnv('VITE_STELLAR_RPC_URL') ?? DEFAULT_TESTNET_CONFIG.rpcUrl,
    horizonUrl:
      overrides?.horizonUrl ??
      readEnv('VITE_STELLAR_HORIZON_URL') ??
      DEFAULT_TESTNET_CONFIG.horizonUrl,
    contractId:
      overrides?.contractId ??
      readEnv('VITE_ROUTESEAL_CONTRACT_ID') ??
      DEFAULT_TESTNET_CONFIG.contractId,
    allowedAssetContractId:
      overrides?.allowedAssetContractId ??
      readEnv('VITE_ALLOWED_ASSET_CONTRACT_ID') ??
      DEFAULT_TESTNET_CONFIG.allowedAssetContractId,
    allowedAssetCode: overrides?.allowedAssetCode ?? DEFAULT_TESTNET_CONFIG.allowedAssetCode,
    allowedAssetIssuer:
      overrides?.allowedAssetIssuer ?? DEFAULT_TESTNET_CONFIG.allowedAssetIssuer,
    allowedAssetLabel:
      overrides?.allowedAssetLabel ??
      readEnv('VITE_ALLOWED_ASSET_LABEL') ??
      DEFAULT_TESTNET_CONFIG.allowedAssetLabel,
    allowedAssetDecimals:
      overrides?.allowedAssetDecimals ?? DEFAULT_TESTNET_CONFIG.allowedAssetDecimals,
    explorerBaseUrl:
      overrides?.explorerBaseUrl ??
      readEnv('VITE_EXPLORER_BASE_URL') ??
      DEFAULT_TESTNET_CONFIG.explorerBaseUrl,
  };
  assertTestnetConfig(cfg);
  return cfg;
}

export function explorerTxUrl(txHash: string, baseUrl = DEFAULT_TESTNET_CONFIG.explorerBaseUrl): string {
  return `${baseUrl.replace(/\/$/, '')}/tx/${encodeURIComponent(txHash)}`;
}

export function explorerContractUrl(
  contractId: string,
  baseUrl = DEFAULT_TESTNET_CONFIG.explorerBaseUrl,
): string {
  return `${baseUrl.replace(/\/$/, '')}/contract/${encodeURIComponent(contractId)}`;
}

export function explorerAccountUrl(
  accountId: string,
  baseUrl = DEFAULT_TESTNET_CONFIG.explorerBaseUrl,
): string {
  return `${baseUrl.replace(/\/$/, '')}/account/${encodeURIComponent(accountId)}`;
}

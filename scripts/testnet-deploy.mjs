#!/usr/bin/env node
/**
 * RouteSeal — Reproducible Testnet Deployment Script (WS-4B)
 *
 * SAFETY & NETWORK BOUNDARIES:
 * - HARD TESTNET-ONLY GUARD: Refuses execution if network passphrase !=
 *   "Test SDF Network ; September 2015" or any Mainnet URL/flag is supplied.
 * - PHASE 4 GATE: Never submits any live state-changing transaction unless
 *   --confirm-testnet is explicitly provided.
 * - ZERO SECRETS: Never prints, logs, or writes secret keys to stdout, stderr,
 *   or deployments/testnet.json. Reads disposable keys only from
 *   .stellar/testnet-identities.json during live execution.
 */

import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const REPO_ROOT = path.resolve(__dirname, '..');

export const TESTNET_PASSPHRASE = 'Test SDF Network ; September 2015';
export const DEFAULT_RPC_URL = 'https://soroban-testnet.stellar.org';
export const DEFAULT_HORIZON_URL = 'https://horizon-testnet.stellar.org';
export const DEFAULT_ASSET_CODE = 'RSDEMO';
export const EXPECTED_ASSET_DECIMALS = 7;
export const EXPECTED_SCHEMA_VERSION = 1;
export const MAX_WASM_BYTES = 128 * 1024; // 128 KB Soroban Wasm budget

const SECRET_STRKEY_RE = /^S[A-Z2-7]{55}$/;
const PUBLIC_ACCOUNT_RE = /^G[A-Z2-7]{55}$/;
const CONTRACT_ID_RE = /^C[A-Z2-7]{55}$/;
const MAINNET_TOKEN_RE = /(mainnet|pubnet|public\s+global\s+stellar|soroban-mainnet)/i;
const FORBIDDEN_MAINNET_HOSTS = new Set([
  'horizon.stellar.org',
  'soroban.stellar.org',
  'soroban-mainnet.stellar.org',
  'mainnet.sorobanrpc.com',
  'rpc.mainnet.stellar.org',
]);

function fail(message, exitCode = 1) {
  console.error(`[ERROR] ${message}`);
  process.exit(exitCode);
}

function assertTestnetOnly({ rpcUrl, horizonUrl, networkPassphrase, rawArgs }) {
  for (const arg of rawArgs) {
    const lower = String(arg).toLowerCase();
    if (
      lower === '--mainnet' ||
      lower === '-mainnet' ||
      lower === '--pubnet' ||
      lower === 'mainnet' ||
      lower === 'pubnet' ||
      lower === 'public'
    ) {
      fail(`HARD TESTNET-ONLY GUARD: Mainnet flag/argument "${arg}" is strictly forbidden.`);
    }
  }

  const envPassphrase =
    process.env.STELLAR_NETWORK_PASSPHRASE || process.env.VITE_STELLAR_NETWORK_PASSPHRASE;
  if (envPassphrase && envPassphrase !== TESTNET_PASSPHRASE) {
    fail(
      `HARD TESTNET-ONLY GUARD: Environment passphrase "${envPassphrase}" does not match Testnet ("${TESTNET_PASSPHRASE}").`,
    );
  }

  if (networkPassphrase !== TESTNET_PASSPHRASE) {
    fail(
      `HARD TESTNET-ONLY GUARD: Network passphrase must be "${TESTNET_PASSPHRASE}", got "${networkPassphrase}".`,
    );
  }

  for (const [label, urlStr] of [
    ['RPC URL', rpcUrl],
    ['Horizon URL', horizonUrl],
  ]) {
    if (!urlStr || typeof urlStr !== 'string') {
      fail(`HARD TESTNET-ONLY GUARD: Missing ${label}.`);
    }
    if (MAINNET_TOKEN_RE.test(urlStr)) {
      fail(`HARD TESTNET-ONLY GUARD: ${label} "${urlStr}" references Mainnet/Public network.`);
    }
    let parsed;
    try {
      parsed = new URL(urlStr);
    } catch {
      fail(`HARD TESTNET-ONLY GUARD: Invalid ${label} "${urlStr}".`);
    }
    if (parsed.protocol !== 'https:') {
      fail(`HARD TESTNET-ONLY GUARD: ${label} must use https://, got "${parsed.protocol}".`);
    }
    const host = parsed.hostname.toLowerCase();
    if (FORBIDDEN_MAINNET_HOSTS.has(host) || MAINNET_TOKEN_RE.test(host)) {
      fail(`HARD TESTNET-ONLY GUARD: Refusing Mainnet host "${host}" in ${label}.`);
    }
  }
}

function assertNoSecretsInObject(value, pathTrace = 'root') {
  if (value === null || value === undefined) return;
  if (typeof value === 'string') {
    if (SECRET_STRKEY_RE.test(value.trim())) {
      throw new Error(`SECURITY VIOLATION: Secret StrKey detected at ${pathTrace}. Aborting write.`);
    }
    return;
  }
  if (Array.isArray(value)) {
    value.forEach((item, idx) => assertNoSecretsInObject(item, `${pathTrace}[${idx}]`));
    return;
  }
  if (typeof value === 'object') {
    for (const [k, v] of Object.entries(value)) {
      if (/secret|private|seed|mnemonic/i.test(k)) {
        throw new Error(`SECURITY VIOLATION: Secret-like field "${k}" detected at ${pathTrace}.${k}. Aborting write.`);
      }
      assertNoSecretsInObject(v, `${pathTrace}.${k}`);
    }
  }
}

function resolveGitCommonRoot(repoRoot) {
  try {
    const commonDirRaw = execFileSync('git', ['rev-parse', '--git-common-dir'], {
      cwd: repoRoot,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    }).trim();
    if (!commonDirRaw) return null;
    const resolved = path.resolve(repoRoot, commonDirRaw);
    if (path.basename(resolved) === '.git') {
      return path.dirname(resolved);
    }
    return null;
  } catch {
    return null;
  }
}

function loadStellarSdk(repoRoot) {
  const candidates = [];
  if (process.env.ROUTESEAL_SDK_ROOT) {
    candidates.push(path.join(process.env.ROUTESEAL_SDK_ROOT, 'package.json'));
    candidates.push(path.join(process.env.ROUTESEAL_SDK_ROOT, 'web', 'package.json'));
  }
  candidates.push(path.join(repoRoot, 'web', 'package.json'));
  if (process.env.PASEO_SOURCE_CHECKOUT_PATH) {
    candidates.push(path.join(process.env.PASEO_SOURCE_CHECKOUT_PATH, 'web', 'package.json'));
  }
  const commonRoot = resolveGitCommonRoot(repoRoot);
  if (commonRoot && commonRoot !== repoRoot) {
    candidates.push(path.join(commonRoot, 'web', 'package.json'));
  }
  candidates.push(path.join(repoRoot, 'package.json'));

  const tried = [];
  for (const pkgPath of candidates) {
    if (!fs.existsSync(pkgPath)) continue;
    tried.push(pkgPath);
    try {
      const req = createRequire(pkgPath);
      const sdk = req('@stellar/stellar-sdk');
      const sdkPkgPath = path.join(
        path.dirname(pkgPath),
        'node_modules',
        '@stellar',
        'stellar-sdk',
        'package.json',
      );
      const sdkVersion = fs.existsSync(sdkPkgPath)
        ? JSON.parse(fs.readFileSync(sdkPkgPath, 'utf8')).version
        : 'unknown';
      return { sdk, version: sdkVersion, resolvedFrom: path.dirname(pkgPath) };
    } catch {
      // continue searching fallback locations
    }
  }

  fail(
    `Unable to resolve @stellar/stellar-sdk.\n` +
      `Searched: ${tried.length ? tried.join(', ') : '(none found)'}\n` +
      `Hint: Run "npm --prefix web ci" or set PASEO_SOURCE_CHECKOUT_PATH / ROUTESEAL_SDK_ROOT.`,
  );
}

function parseArgs(argv) {
  const opts = {
    dryRun: false,
    checkOnly: false,
    confirmTestnet: false,
    skipBuild: false,
    rpcUrl: DEFAULT_RPC_URL,
    horizonUrl: DEFAULT_HORIZON_URL,
    networkPassphrase: TESTNET_PASSPHRASE,
    identitiesFile: path.join(REPO_ROOT, '.stellar', 'testnet-identities.json'),
    deploymentFile: path.join(REPO_ROOT, 'deployments', 'testnet.json'),
    wasmPath: path.join(REPO_ROOT, 'target', 'wasm32v1-none', 'release', 'routeseal.wasm'),
    assetCode: DEFAULT_ASSET_CODE,
    saltHex: null,
  };

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    switch (arg) {
      case '--dry-run':
        opts.dryRun = true;
        break;
      case '--check-only':
        opts.checkOnly = true;
        break;
      case '--confirm-testnet':
        opts.confirmTestnet = true;
        break;
      case '--skip-build':
        opts.skipBuild = true;
        break;
      case '--rpc-url':
        opts.rpcUrl = argv[++i];
        break;
      case '--horizon-url':
        opts.horizonUrl = argv[++i];
        break;
      case '--network-passphrase':
        opts.networkPassphrase = argv[++i];
        break;
      case '--identities-file':
        opts.identitiesFile = path.resolve(REPO_ROOT, argv[++i]);
        break;
      case '--deployment-file':
        opts.deploymentFile = path.resolve(REPO_ROOT, argv[++i]);
        break;
      case '--wasm-path':
        opts.wasmPath = path.resolve(REPO_ROOT, argv[++i]);
        break;
      case '--asset-code':
        opts.assetCode = argv[++i];
        break;
      case '--salt':
        opts.saltHex = argv[++i];
        break;
      case '--help':
      case '-h':
        printUsage();
        process.exit(0);
      default:
        fail(`Unknown argument "${arg}". Run with --help for usage.`);
    }
  }

  return opts;
}

function printUsage() {
  console.log(`RouteSeal Testnet Deployment Script (WS-4B)

Usage:
  node scripts/testnet-deploy.mjs --dry-run [--skip-build] [--rpc-url <url>]
  node scripts/testnet-deploy.mjs --check-only [--deployment-file <path>]
  node scripts/testnet-deploy.mjs --confirm-testnet [--skip-build] [--salt <64-hex>]

Modes (mutually exclusive, exactly one required):
  --dry-run           Read-only RPC preflight, Wasm hash validation, SAC ID check, and exact deploy plan.
  --check-only        Read-only on-chain verification against deployments/testnet.json.
  --confirm-testnet   LIVE Testnet state-changing deployment (requires Phase 4 authorization & seeded keys).

Options:
  --skip-build                  Skip running "stellar contract build"
  --rpc-url <url>               Testnet Soroban RPC URL (default: ${DEFAULT_RPC_URL})
  --horizon-url <url>           Testnet Horizon URL (default: ${DEFAULT_HORIZON_URL})
  --network-passphrase <str>    Must equal "${TESTNET_PASSPHRASE}"
  --identities-file <path>      Path to .stellar/testnet-identities.json
  --deployment-file <path>      Path to deployments/testnet.json
  --wasm-path <path>            Path to compiled routeseal.wasm
  --asset-code <code>           Classic asset code (default: ${DEFAULT_ASSET_CODE})
  --salt <64-hex>               Optional 32-byte deployment salt hex
`);
}

function extractRoleMap(rawJson) {
  const source = rawJson?.roles || rawJson?.identities || rawJson?.accounts || rawJson;
  if (!source || typeof source !== 'object') {
    throw new Error('Identities file does not contain a valid role map.');
  }
  const normalized = {};
  for (const [role, entry] of Object.entries(source)) {
    if (!entry || typeof entry !== 'object') continue;
    const publicKey = entry.publicKey || entry.public_key || entry.address || entry.public;
    const secretKey = entry.secretKey || entry.secret_key || entry.secret;
    if (typeof publicKey === 'string' && PUBLIC_ACCOUNT_RE.test(publicKey)) {
      normalized[role] = {
        publicKey,
        secretKey: typeof secretKey === 'string' ? secretKey : undefined,
      };
    }
  }
  return normalized;
}

function findRole(roles, candidates) {
  for (const name of candidates) {
    if (roles[name]) return { roleName: name, ...roles[name] };
  }
  return null;
}

function loadIdentitiesIfPresent(identitiesPath) {
  if (!fs.existsSync(identitiesPath)) {
    return null;
  }
  const raw = JSON.parse(fs.readFileSync(identitiesPath, 'utf8'));
  const roles = extractRoleMap(raw);
  const publicOnly = {};
  for (const [k, v] of Object.entries(roles)) {
    publicOnly[k] = v.publicKey;
  }
  return { roles, publicOnly, path: identitiesPath };
}

function inspectWasmArtifact(wasmPath, { skipBuild, allowMissing }) {
  if (!skipBuild) {
    console.log('==> Building Soroban contract Wasm via "stellar contract build"...');
    execFileSync('stellar', ['contract', 'build'], {
      cwd: REPO_ROOT,
      stdio: 'inherit',
    });
  }

  if (!fs.existsSync(wasmPath)) {
    if (allowMissing) {
      return { exists: false, wasmPath, wasmBytes: 0, wasmHashHex: null, wasmBuffer: null };
    }
    fail(
      `Compiled Wasm not found at ${wasmPath}. Run without --skip-build (or run "stellar contract build") first.`,
    );
  }

  const wasmBuffer = fs.readFileSync(wasmPath);
  const wasmBytes = wasmBuffer.length;
  if (wasmBytes === 0) {
    fail(`Wasm artifact at ${wasmPath} is empty (0 bytes).`);
  }
  if (wasmBytes >= MAX_WASM_BYTES) {
    fail(`Wasm artifact (${wasmBytes} bytes) exceeds ${MAX_WASM_BYTES} byte limit (< 128 KB).`);
  }

  // Verify WebAssembly magic header (\0asm)
  if (
    wasmBuffer.length < 4 ||
    wasmBuffer[0] !== 0x00 ||
    wasmBuffer[1] !== 0x61 ||
    wasmBuffer[2] !== 0x73 ||
    wasmBuffer[3] !== 0x6d
  ) {
    fail(`File at ${wasmPath} is not a valid WebAssembly binary (missing \\0asm magic header).`);
  }

  const wasmHashBuf = crypto.createHash('sha256').update(wasmBuffer).digest();
  const wasmHashHex = wasmHashBuf.toString('hex');

  return {
    exists: true,
    wasmPath,
    wasmBytes,
    wasmHashBuf,
    wasmHashHex,
    wasmBuffer,
  };
}

function buildContractInstanceKey(sdk, contractId) {
  return sdk.xdr.LedgerKey.contractData(
    new sdk.xdr.LedgerKeyContractData({
      contract: sdk.Address.fromString(contractId).toScAddress(),
      key: sdk.xdr.ScVal.scvLedgerKeyContractInstance(),
      durability: sdk.xdr.ContractDataDurability.persistent,
    }),
  );
}

function buildContractCodeKey(sdk, wasmHashBuf) {
  return sdk.xdr.LedgerKey.contractCode(
    new sdk.xdr.LedgerKeyContractCode({
      hash: wasmHashBuf,
    }),
  );
}

function extractInstanceWasmHashHex(ledgerEntry) {
  const data = ledgerEntry?.val;
  if (!data || data.type !== 'contractData') return null;
  const scVal = data.contractData?.val;
  if (!scVal || scVal.type !== 'scvContractInstance') return null;
  const executable = scVal.instance?.executable;
  if (!executable || executable.type !== 'contractExecutableWasm') return null;
  const rawHash = executable.wasmHash?.value ?? executable.wasmHash;
  return Buffer.from(rawHash).toString('hex');
}

function deriveCustomContractId(sdk, deployerPubKey, saltBuf) {
  const preimage = sdk.xdr.HashIdPreimage.envelopeTypeContractId(
    new sdk.xdr.HashIdPreimageContractId({
      networkId: sdk.hash(Buffer.from(TESTNET_PASSPHRASE)),
      contractIdPreimage: sdk.xdr.ContractIdPreimage.contractIdPreimageFromAddress(
        new sdk.xdr.ContractIdPreimageFromAddress({
          address: sdk.Address.fromString(deployerPubKey).toScAddress(),
          salt: saltBuf,
        }),
      ),
    }),
  );
  return sdk.StrKey.encodeContract(sdk.hash(preimage.toXDR()));
}

async function simulateReadOnly(sdk, rpcServer, sourcePublicKey, contractId, method, args = []) {
  const sourceAccount = new sdk.Account(sourcePublicKey, '0');
  const contract = new sdk.Contract(contractId);
  const tx = new sdk.TransactionBuilder(sourceAccount, {
    fee: sdk.BASE_FEE,
    networkPassphrase: TESTNET_PASSPHRASE,
  })
    .addOperation(contract.call(method, ...args))
    .setTimeout(30)
    .build();

  const sim = await rpcServer.simulateTransaction(tx);
  if (sdk.rpc.Api.isSimulationError(sim)) {
    throw new Error(`Read-only simulation of ${contractId}.${method}() failed: ${sim.error}`);
  }
  if (!sim.result?.retval) {
    throw new Error(`Read-only simulation of ${contractId}.${method}() returned no retval.`);
  }
  return sdk.scValToNative(sim.result.retval);
}

async function sendAndPollSorobanOp(sdk, rpcServer, signerKeypair, operation, label) {
  const account = await rpcServer.getAccount(signerKeypair.publicKey());
  const tx = new sdk.TransactionBuilder(account, {
    fee: sdk.BASE_FEE,
    networkPassphrase: TESTNET_PASSPHRASE,
  })
    .addOperation(operation)
    .setTimeout(60)
    .build();

  const sim = await rpcServer.simulateTransaction(tx);
  if (sdk.rpc.Api.isSimulationError(sim)) {
    throw new Error(`${label} simulation failed: ${sim.error}`);
  }

  const prepared = sdk.rpc.assembleTransaction(tx, sim).build();
  prepared.sign(signerKeypair);

  let sendResp;
  const maxRetries = 4;
  for (let attempt = 1; attempt <= maxRetries; attempt++) {
    sendResp = await rpcServer.sendTransaction(prepared);
    if (sendResp.status === 'PENDING' || sendResp.status === 'DUPLICATE') {
      break;
    }
    if (sendResp.status === 'TRY_AGAIN_LATER' && attempt < maxRetries) {
      await new Promise((r) => setTimeout(r, 1500 * attempt));
      continue;
    }
    const resultType = sendResp.errorResult?.result?.type || 'unknown';
    throw new Error(
      `${label} sendTransaction rejected with status=${sendResp.status} errorResult=${resultType}`,
    );
  }

  const txResp = await rpcServer.pollTransaction(sendResp.hash, {
    attempts: 30,
  });
  if (txResp.status !== sdk.rpc.Api.GetTransactionStatus.SUCCESS) {
    const resultType = txResp.resultXdr?.result?.type || 'unknown';
    throw new Error(
      `${label} failed on-chain (hash=${sendResp.hash}, status=${txResp.status}, result=${resultType})`,
    );
  }

  return {
    txHash: sendResp.hash,
    ledger: txResp.ledger,
    returnValue: txResp.returnValue,
  };
}

async function queryTestnetPreflight(rpcServer) {
  const [network, versionInfo, health] = await Promise.all([
    rpcServer.getNetwork(),
    rpcServer.getVersionInfo(),
    rpcServer.getHealth(),
  ]);

  if (network.passphrase !== TESTNET_PASSPHRASE) {
    fail(
      `HARD TESTNET-ONLY GUARD: Live RPC returned unexpected passphrase "${network.passphrase}" (expected "${TESTNET_PASSPHRASE}").`,
    );
  }

  return { network, versionInfo, health };
}

async function runDryRun(sdk, sdkMeta, rpcServer, opts) {
  console.log('=== RouteSeal Testnet Deployment — DRY-RUN (Read-Only, Zero Network Mutations) ===');
  const preflight = await queryTestnetPreflight(rpcServer);
  const wasm = inspectWasmArtifact(opts.wasmPath, { skipBuild: opts.skipBuild, allowMissing: false });
  const identities = loadIdentitiesIfPresent(opts.identitiesFile);

  let sacSummary = {
    assetCode: opts.assetCode,
    assetIssuer: null,
    assetContractId: null,
    onChainStatus: 'pending-seed',
  };
  let wasmOnChainStatus = 'unknown';

  // Check if Wasm hash already exists on Testnet (read-only)
  const codeLookup = await rpcServer.getLedgerEntries(buildContractCodeKey(sdk, wasm.wasmHashBuf));
  wasmOnChainStatus =
    codeLookup.entries && codeLookup.entries.length > 0
      ? `already-uploaded (liveUntilLedgerSeq=${codeLookup.entries[0].liveUntilLedgerSeq})`
      : 'not-uploaded-yet';

  let roleSummary = {
    status: 'pending-seed',
    identitiesFile: path.relative(REPO_ROOT, opts.identitiesFile),
    note: 'Run WS-4A seed script (when Phase 4 live execution is authorized) to generate disposable Testnet keys.',
  };

  if (identities) {
    const deployer = findRole(identities.roles, ['routeseal-deployer', 'routeseal-issuer']);
    const assetIssuer = findRole(identities.roles, ['routeseal-asset-issuer', 'routeseal-issuer']);
    const contractIssuer = findRole(identities.roles, ['routeseal-issuer']);

    roleSummary = {
      status: 'loaded-public-keys-only',
      identitiesFile: path.relative(REPO_ROOT, opts.identitiesFile),
      deployer: deployer?.publicKey || null,
      assetIssuer: assetIssuer?.publicKey || null,
      contractIssuer: contractIssuer?.publicKey || null,
      roleCount: Object.keys(identities.publicOnly).length,
    };

    if (assetIssuer?.publicKey) {
      const asset = new sdk.Asset(opts.assetCode, assetIssuer.publicKey);
      const assetContractId = asset.contractId(TESTNET_PASSPHRASE);
      const sacLookup = await rpcServer.getLedgerEntries(
        buildContractInstanceKey(sdk, assetContractId),
      );
      sacSummary = {
        assetCode: opts.assetCode,
        assetIssuer: assetIssuer.publicKey,
        assetContractId,
        onChainStatus:
          sacLookup.entries && sacLookup.entries.length > 0
            ? `already-deployed (liveUntilLedgerSeq=${sacLookup.entries[0].liveUntilLedgerSeq})`
            : 'not-deployed-yet',
      };
    }
  } else {
    // Offline SDK sanity check for deterministic Asset.contractId calculation
    const sampleIssuer = sdk.Keypair.random().publicKey();
    const sampleSac = new sdk.Asset(opts.assetCode, sampleIssuer).contractId(TESTNET_PASSPHRASE);
    if (!CONTRACT_ID_RE.test(sampleSac)) {
      fail('Internal SDK self-check failed: Asset.contractId did not return a C... contract ID.');
    }
    sacSummary.sdkContractIdCheck = 'verified-deterministic-C-address';
  }

  const orderedOperations = [
    {
      step: 1,
      name: 'Deploy RSDEMO Classic Asset SAC (idempotent)',
      sdkOperation: 'Operation.createStellarAssetContract({ asset: new Asset("RSDEMO", assetIssuer) })',
      idempotencyCheck: 'rpc.getLedgerEntries(LedgerKey.contractData(sacId, scvLedgerKeyContractInstance, persistent))',
      statusInDryRun: sacSummary.onChainStatus,
    },
    {
      step: 2,
      name: 'Upload RouteSeal Contract Wasm (idempotent)',
      sdkOperation: 'Operation.uploadContractWasm({ wasm })',
      idempotencyCheck: 'rpc.getLedgerEntries(LedgerKey.contractCode({ hash: sha256(wasm) }))',
      wasmBytes: wasm.wasmBytes,
      wasmHash: wasm.wasmHashHex,
      statusInDryRun: wasmOnChainStatus,
    },
    {
      step: 3,
      name: 'Deploy RouteSealContract with atomic __constructor(issuer, allowed_asset)',
      sdkOperation:
        'Operation.createCustomContract({ address: Address.fromString(deployer), wasmHash, constructorArgs: [Address(issuer).toScVal(), Address(assetContractId).toScVal()], salt })',
      constructorArgs: ['issuer: Address (Config.issuer)', 'allowed_asset: Address (RSDEMO SAC C...)'],
    },
    {
      step: 4,
      name: 'Post-Deploy Read-Only Verification Calls',
      calls: ['RouteSealContract.get_config()', 'RouteSealContract.schema_version() == 1', 'RSDEMO_SAC.decimals() == 7'],
    },
    {
      step: 5,
      name: 'Write Non-Secret Deployment Manifest',
      targetFile: path.relative(REPO_ROOT, opts.deploymentFile),
      fields: [
        'contractId',
        'wasmHash',
        'wasmBytes',
        'assetCode',
        'assetIssuer',
        'assetContractId',
        'assetDecimals',
        'protocolVersion',
        'rpcUrl',
        'horizonUrl',
        'networkPassphrase',
        'deployedAt',
        'txHashes',
        'rolePublicKeys',
      ],
      secretsPolicy: 'ZERO secret keys (enforced by recursive assertNoSecretsInObject)',
    },
  ];

  const report = {
    mode: 'dry-run',
    transactionsSubmitted: 0,
    sdk: {
      package: '@stellar/stellar-sdk',
      version: sdkMeta.version,
      resolvedFrom: sdkMeta.resolvedFrom,
    },
    network: {
      passphrase: preflight.network.passphrase,
      rpcUrl: opts.rpcUrl,
      horizonUrl: opts.horizonUrl,
      protocolVersion: preflight.versionInfo.protocolVersion,
      rpcVersion: preflight.versionInfo.version,
      captiveCoreVersion: preflight.versionInfo.captiveCoreVersion,
      healthStatus: preflight.health.status,
      latestLedger: preflight.health.latestLedger,
      oldestLedger: preflight.health.oldestLedger,
      ledgerRetentionWindow: preflight.health.ledgerRetentionWindow,
    },
    wasm: {
      path: path.relative(REPO_ROOT, wasm.wasmPath),
      bytes: wasm.wasmBytes,
      maxBytes: MAX_WASM_BYTES,
      withinBudget: wasm.wasmBytes < MAX_WASM_BYTES,
      sha256: wasm.wasmHashHex,
      onChainStatus: wasmOnChainStatus,
    },
    identities: roleSummary,
    assetSac: sacSummary,
    plannedOperations: orderedOperations,
  };

  console.log(JSON.stringify(report, null, 2));
  console.log('[OK] Dry-run completed cleanly. Zero transactions submitted; zero files written.');
}

async function runCheckOnly(sdk, sdkMeta, rpcServer, opts) {
  console.log('=== RouteSeal Testnet Deployment — CHECK-ONLY (Read-Only On-Chain Audit) ===');
  const preflight = await queryTestnetPreflight(rpcServer);

  if (!fs.existsSync(opts.deploymentFile)) {
    fail(
      `Deployment manifest not found at ${path.relative(REPO_ROOT, opts.deploymentFile)}. ` +
        `Deploy with --confirm-testnet once Phase 4 live execution is authorized.`,
    );
  }

  const manifest = JSON.parse(fs.readFileSync(opts.deploymentFile, 'utf8'));
  assertNoSecretsInObject(manifest, 'deployments/testnet.json');

  if (manifest.networkPassphrase !== TESTNET_PASSPHRASE) {
    fail(`Manifest networkPassphrase mismatch: "${manifest.networkPassphrase}"`);
  }
  if (!CONTRACT_ID_RE.test(manifest.contractId || '')) {
    fail(`Invalid contractId in manifest: "${manifest.contractId}"`);
  }
  if (!CONTRACT_ID_RE.test(manifest.assetContractId || '')) {
    fail(`Invalid assetContractId in manifest: "${manifest.assetContractId}"`);
  }

  const localWasm = inspectWasmArtifact(opts.wasmPath, { skipBuild: true, allowMissing: true });
  const [contractEntries, sacEntries] = await Promise.all([
    rpcServer.getLedgerEntries(buildContractInstanceKey(sdk, manifest.contractId)),
    rpcServer.getLedgerEntries(buildContractInstanceKey(sdk, manifest.assetContractId)),
  ]);

  if (!contractEntries.entries || contractEntries.entries.length === 0) {
    fail(`RouteSeal contract instance ${manifest.contractId} not found on Testnet.`);
  }
  if (!sacEntries.entries || sacEntries.entries.length === 0) {
    fail(`RSDEMO SAC instance ${manifest.assetContractId} not found on Testnet.`);
  }

  const onChainWasmHash = extractInstanceWasmHashHex(contractEntries.entries[0]);
  const wasmHashMatchesManifest = onChainWasmHash === manifest.wasmHash;
  const wasmHashMatchesLocal = localWasm.exists ? onChainWasmHash === localWasm.wasmHashHex : null;

  const simSource =
    manifest.rolePublicKeys?.['routeseal-issuer'] ||
    manifest.assetIssuer ||
    sdk.Keypair.random().publicKey();

  const [config, schemaVersion, assetDecimals] = await Promise.all([
    simulateReadOnly(sdk, rpcServer, simSource, manifest.contractId, 'get_config'),
    simulateReadOnly(sdk, rpcServer, simSource, manifest.contractId, 'schema_version'),
    simulateReadOnly(sdk, rpcServer, simSource, manifest.assetContractId, 'decimals'),
  ]);

  const checks = {
    networkPassphraseMatches: preflight.network.passphrase === TESTNET_PASSPHRASE,
    contractInstancePresent: true,
    sacInstancePresent: true,
    wasmHashMatchesManifest,
    wasmHashMatchesLocal,
    schemaVersionMatches: Number(schemaVersion) === EXPECTED_SCHEMA_VERSION,
    configSchemaVersionMatches: Number(config.schema_version) === EXPECTED_SCHEMA_VERSION,
    configAllowedAssetMatches: config.allowed_asset === manifest.assetContractId,
    configIssuerMatches:
      !manifest.rolePublicKeys?.['routeseal-issuer'] ||
      config.issuer === manifest.rolePublicKeys['routeseal-issuer'],
    assetDecimalsMatches: Number(assetDecimals) === EXPECTED_ASSET_DECIMALS,
  };

  const allPassed = Object.entries(checks).every(([, v]) => v === true || v === null);

  console.log(
    JSON.stringify(
      {
        mode: 'check-only',
        sdkVersion: sdkMeta.version,
        protocolVersion: preflight.versionInfo.protocolVersion,
        latestLedger: preflight.health.latestLedger,
        contractId: manifest.contractId,
        assetContractId: manifest.assetContractId,
        onChainWasmHash,
        manifestWasmHash: manifest.wasmHash,
        localWasmHash: localWasm.wasmHashHex,
        onChainConfig: {
          issuer: config.issuer,
          allowed_asset: config.allowed_asset,
          schema_version: Number(config.schema_version),
        },
        schemaVersion: Number(schemaVersion),
        assetDecimals: Number(assetDecimals),
        checks,
        allPassed,
      },
      null,
      2,
    ),
  );

  if (!allPassed) {
    fail('One or more on-chain deployment verification checks failed.');
  }
  console.log('[OK] All live Testnet read-only deployment checks passed.');
}

async function runLiveDeploy(sdk, sdkMeta, rpcServer, opts) {
  console.log('=== RouteSeal Testnet Deployment — LIVE EXECUTION (--confirm-testnet) ===');
  const preflight = await queryTestnetPreflight(rpcServer);
  const wasm = inspectWasmArtifact(opts.wasmPath, { skipBuild: opts.skipBuild, allowMissing: false });

  const identities = loadIdentitiesIfPresent(opts.identitiesFile);
  if (!identities) {
    fail(
      `Identities file not found at ${path.relative(REPO_ROOT, opts.identitiesFile)}. Run WS-4A testnet-seed first.`,
    );
  }

  const deployer = findRole(identities.roles, ['routeseal-deployer', 'routeseal-issuer']);
  const assetIssuer = findRole(identities.roles, ['routeseal-asset-issuer', 'routeseal-issuer']);
  const contractIssuer = findRole(identities.roles, ['routeseal-issuer']);

  if (!deployer?.secretKey) fail('Missing routeseal-deployer (or routeseal-issuer) secretKey in identities file.');
  if (!assetIssuer?.publicKey) fail('Missing routeseal-asset-issuer (or routeseal-issuer) publicKey in identities file.');
  if (!contractIssuer?.publicKey) fail('Missing routeseal-issuer publicKey in identities file.');

  const deployerKeypair = sdk.Keypair.fromSecret(deployer.secretKey);
  if (deployerKeypair.publicKey() !== deployer.publicKey) {
    fail('Deployer secretKey does not match deployer publicKey.');
  }

  const asset = new sdk.Asset(opts.assetCode, assetIssuer.publicKey);
  const assetContractId = asset.contractId(TESTNET_PASSPHRASE);
  const txHashes = {
    deploySac: null,
    uploadWasm: null,
    deployContract: null,
  };

  // Step 1: Deploy RSDEMO classic asset SAC (idempotent)
  console.log(`==> [1/5] Checking/Deploying ${opts.assetCode} SAC (${assetContractId})...`);
  const existingSac = await rpcServer.getLedgerEntries(
    buildContractInstanceKey(sdk, assetContractId),
  );
  if (existingSac.entries && existingSac.entries.length > 0) {
    console.log(`    SAC already deployed on Testnet (liveUntilLedgerSeq=${existingSac.entries[0].liveUntilLedgerSeq}).`);
    txHashes.deploySac = 'already-deployed';
  } else {
    const sacOp = sdk.Operation.createStellarAssetContract({ asset });
    const sacRes = await sendAndPollSorobanOp(
      sdk,
      rpcServer,
      deployerKeypair,
      sacOp,
      `Deploy ${opts.assetCode} SAC`,
    );
    txHashes.deploySac = sacRes.txHash;
    console.log(`    SAC deployed in ledger ${sacRes.ledger} (tx=${sacRes.txHash}).`);
  }

  // Step 2: Upload routeseal.wasm (idempotent)
  console.log(`==> [2/5] Checking/Uploading routeseal.wasm (${wasm.wasmBytes} bytes, sha256=${wasm.wasmHashHex})...`);
  const existingCode = await rpcServer.getLedgerEntries(
    buildContractCodeKey(sdk, wasm.wasmHashBuf),
  );
  if (existingCode.entries && existingCode.entries.length > 0) {
    console.log(`    Wasm already uploaded on Testnet (liveUntilLedgerSeq=${existingCode.entries[0].liveUntilLedgerSeq}).`);
    txHashes.uploadWasm = 'already-uploaded';
  } else {
    const uploadOp = sdk.Operation.uploadContractWasm({ wasm: wasm.wasmBuffer });
    const uploadRes = await sendAndPollSorobanOp(
      sdk,
      rpcServer,
      deployerKeypair,
      uploadOp,
      'Upload routeseal.wasm',
    );
    txHashes.uploadWasm = uploadRes.txHash;
    console.log(`    Wasm uploaded in ledger ${uploadRes.ledger} (tx=${uploadRes.txHash}).`);
  }

  // Step 3: Deploy RouteSealContract with __constructor(issuer, allowed_asset)
  let saltBuf;
  if (opts.saltHex) {
    if (!/^[0-9a-fA-F]{64}$/.test(opts.saltHex)) {
      fail('--salt must be a 64-character hex string (32 bytes).');
    }
    saltBuf = Buffer.from(opts.saltHex, 'hex');
  } else {
    saltBuf = crypto.randomBytes(32);
  }

  const expectedContractId = deriveCustomContractId(sdk, deployer.publicKey, saltBuf);
  console.log(`==> [3/5] Deploying RouteSealContract (expected ${expectedContractId})...`);
  const createOp = sdk.Operation.createCustomContract({
    address: sdk.Address.fromString(deployer.publicKey),
    wasmHash: wasm.wasmHashBuf,
    constructorArgs: [
      sdk.Address.fromString(contractIssuer.publicKey).toScVal(),
      sdk.Address.fromString(assetContractId).toScVal(),
    ],
    salt: saltBuf,
  });
  const deployRes = await sendAndPollSorobanOp(
    sdk,
    rpcServer,
    deployerKeypair,
    createOp,
    'Deploy RouteSealContract',
  );
  txHashes.deployContract = deployRes.txHash;

  const returnedContractId = deployRes.returnValue
    ? sdk.scValToNative(deployRes.returnValue)
    : expectedContractId;
  if (returnedContractId !== expectedContractId) {
    fail(
      `Deployed contract ID mismatch: expected ${expectedContractId}, got ${returnedContractId}.`,
    );
  }
  console.log(`    RouteSealContract deployed at ${returnedContractId} in ledger ${deployRes.ledger} (tx=${deployRes.txHash}).`);

  // Step 4: Post-deploy read-only verification calls
  console.log('==> [4/5] Running post-deploy read-only checks (get_config, schema_version, SAC decimals)...');
  const [config, schemaVersion, assetDecimals] = await Promise.all([
    simulateReadOnly(sdk, rpcServer, deployer.publicKey, returnedContractId, 'get_config'),
    simulateReadOnly(sdk, rpcServer, deployer.publicKey, returnedContractId, 'schema_version'),
    simulateReadOnly(sdk, rpcServer, deployer.publicKey, assetContractId, 'decimals'),
  ]);

  if (config.issuer !== contractIssuer.publicKey) {
    fail(`get_config().issuer mismatch: expected ${contractIssuer.publicKey}, got ${config.issuer}`);
  }
  if (config.allowed_asset !== assetContractId) {
    fail(`get_config().allowed_asset mismatch: expected ${assetContractId}, got ${config.allowed_asset}`);
  }
  if (Number(schemaVersion) !== EXPECTED_SCHEMA_VERSION || Number(config.schema_version) !== EXPECTED_SCHEMA_VERSION) {
    fail(`schema_version mismatch: got ${schemaVersion} / ${config.schema_version}`);
  }
  if (Number(assetDecimals) !== EXPECTED_ASSET_DECIMALS) {
    fail(`RSDEMO SAC decimals() mismatch: expected ${EXPECTED_ASSET_DECIMALS}, got ${assetDecimals}`);
  }

  // Step 5: Write non-secret deployments/testnet.json
  console.log(`==> [5/5] Writing non-secret manifest to ${path.relative(REPO_ROOT, opts.deploymentFile)}...`);
  const deploymentArtifact = {
    schemaVersion: EXPECTED_SCHEMA_VERSION,
    contractId: returnedContractId,
    wasmHash: wasm.wasmHashHex,
    wasmBytes: wasm.wasmBytes,
    assetCode: opts.assetCode,
    assetIssuer: assetIssuer.publicKey,
    assetContractId,
    assetDecimals: Number(assetDecimals),
    protocolVersion: preflight.versionInfo.protocolVersion,
    rpcVersion: preflight.versionInfo.version,
    sdkVersion: sdkMeta.version,
    rpcUrl: opts.rpcUrl,
    horizonUrl: opts.horizonUrl,
    networkPassphrase: TESTNET_PASSPHRASE,
    deployedAt: new Date().toISOString(),
    deployedLedger: deployRes.ledger,
    deploymentSaltHex: saltBuf.toString('hex'),
    txHashes,
    rolePublicKeys: identities.publicOnly,
  };

  assertNoSecretsInObject(deploymentArtifact, 'deployments/testnet.json');
  fs.mkdirSync(path.dirname(opts.deploymentFile), { recursive: true });
  fs.writeFileSync(opts.deploymentFile, JSON.stringify(deploymentArtifact, null, 2) + '\n', 'utf8');

  console.log(JSON.stringify(deploymentArtifact, null, 2));
  console.log('[OK] RouteSeal Testnet deployment and verification complete (ZERO secrets written).');
}

async function main() {
  const rawArgs = process.argv.slice(2);
  const opts = parseArgs(rawArgs);

  // Enforce Hard Testnet-Only Guard immediately before any build or RPC call
  assertTestnetOnly({
    rpcUrl: opts.rpcUrl,
    horizonUrl: opts.horizonUrl,
    networkPassphrase: opts.networkPassphrase,
    rawArgs,
  });

  const activeModes = [opts.dryRun, opts.checkOnly, opts.confirmTestnet].filter(Boolean).length;
  if (activeModes === 0) {
    fail(
      'PHASE 4 SAFETY GATE: No execution mode specified. Pass --dry-run, --check-only, or explicit --confirm-testnet.',
      2,
    );
  }
  if (activeModes > 1) {
    fail('Modes --dry-run, --check-only, and --confirm-testnet are mutually exclusive.', 2);
  }

  const sdkMeta = loadStellarSdk(REPO_ROOT);
  const { sdk } = sdkMeta;
  const rpcServer = new sdk.rpc.Server(opts.rpcUrl);

  if (opts.dryRun) {
    await runDryRun(sdk, sdkMeta, rpcServer, opts);
  } else if (opts.checkOnly) {
    await runCheckOnly(sdk, sdkMeta, rpcServer, opts);
  } else if (opts.confirmTestnet) {
    await runLiveDeploy(sdk, sdkMeta, rpcServer, opts);
  }
}

main().catch((err) => {
  console.error(`[FAIL] ${err?.message || err}`);
  process.exit(1);
});

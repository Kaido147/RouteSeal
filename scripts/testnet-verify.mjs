#!/usr/bin/env node
/**
 * RouteSeal — Live Testnet Integration & Security Verification Harness (WS-4B)
 *
 * Covers WS-3 security findings & live Testnet proof points:
 *   - SEC-04: Protocol 30 compatibility (getVersionInfo, getHealth, config, full lifecycle)
 *   - SEC-01: Classic G... SAC success, tampered expected_recipient (T-14 / RouteUnauthorized #6),
 *             missing-trustline atomic rollback (DEC-14), and stale-mandate cancel + revision 2 reissue
 *   - SEC-02: Competing settlement transactions (T-21) — same-sequence contention & sequential-nonce
 *             back-to-back submission (tx-level vs contract-level MandateTerminal #10)
 *   - SEC-09: Persistent storage TTL & archival continuity (getLedgerEntries liveUntilLedgerSeq)
 *
 * SAFETY & NETWORK BOUNDARIES:
 * - HARD TESTNET-ONLY GUARD: Refuses execution if network passphrase !=
 *   "Test SDF Network ; September 2015" or any Mainnet URL/flag is supplied.
 * - PHASE 4 GATE: Never submits any live network transaction unless
 *   --confirm-testnet is explicitly provided.
 * - ZERO SECRETS: Never prints, logs, or writes secret keys to stdout, stderr,
 *   or deployments/testnet-evidence.json.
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
export const INVOICE_KEY_DOMAIN = 'routeseal.invoice-key.v1';
export const INVOICE_DIGEST_SCHEMA = 'routeseal.invoice-digest.v1';
export const DAY_IN_LEDGERS = 17_280;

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

const ROUTESEAL_ERRORS = {
  1: { variant: 'NotAuthorized', prdCode: 'ERR_NOT_AUTHORIZED' },
  2: { variant: 'MerchantUnknown', prdCode: 'ERR_MERCHANT_UNKNOWN' },
  3: { variant: 'MerchantExists', prdCode: 'ERR_MERCHANT_EXISTS' },
  4: { variant: 'MerchantRevoked', prdCode: 'ERR_MERCHANT_REVOKED' },
  5: { variant: 'RouteStale', prdCode: 'ERR_ROUTE_STALE' },
  6: { variant: 'RouteUnauthorized', prdCode: 'ERR_ROUTE_UNAUTHORIZED' },
  7: { variant: 'MandateUnknown', prdCode: 'ERR_MANDATE_UNKNOWN' },
  8: { variant: 'MandateExists', prdCode: 'ERR_MANDATE_EXISTS' },
  9: { variant: 'InvoiceSettled', prdCode: 'ERR_INVOICE_SETTLED' },
  10: { variant: 'MandateTerminal', prdCode: 'ERR_MANDATE_TERMINAL' },
  11: { variant: 'MandateExpired', prdCode: 'ERR_MANDATE_EXPIRED' },
  12: { variant: 'AssetNotAllowed', prdCode: 'ERR_ASSET_NOT_ALLOWED' },
  13: { variant: 'InvalidAmount', prdCode: 'ERR_INVALID_AMOUNT' },
  14: { variant: 'InvalidExpiry', prdCode: 'ERR_INVALID_EXPIRY' },
  15: { variant: 'RouteProposalInvalid', prdCode: 'ERR_ROUTE_PROPOSAL' },
  16: { variant: 'TokenTransferFailed', prdCode: 'ERR_TOKEN_TRANSFER' },
};

function fail(message, exitCode = 1) {
  console.error(`[ERROR] ${message}`);
  process.exit(exitCode);
}

function assertCondition(condition, message) {
  if (!condition) {
    throw new Error(`ASSERTION FAILED: ${message}`);
  }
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
        throw new Error(
          `SECURITY VIOLATION: Secret-like field "${k}" detected at ${pathTrace}.${k}. Aborting write.`,
        );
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
    rpcUrl: DEFAULT_RPC_URL,
    horizonUrl: DEFAULT_HORIZON_URL,
    networkPassphrase: TESTNET_PASSPHRASE,
    identitiesFile: path.join(REPO_ROOT, '.stellar', 'testnet-identities.json'),
    deploymentFile: path.join(REPO_ROOT, 'deployments', 'testnet.json'),
    evidenceFile: path.join(REPO_ROOT, 'deployments', 'testnet-evidence.json'),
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
      case '--evidence-file':
        opts.evidenceFile = path.resolve(REPO_ROOT, argv[++i]);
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
  console.log(`RouteSeal Live Testnet Security Verification Harness (WS-4B)

Usage:
  node scripts/testnet-verify.mjs --dry-run [--rpc-url <url>]
  node scripts/testnet-verify.mjs --check-only [--deployment-file <path>] [--evidence-file <path>]
  node scripts/testnet-verify.mjs --confirm-testnet [--deployment-file <path>] [--evidence-file <path>]

Modes (mutually exclusive, exactly one required):
  --dry-run           Read-only RPC preflight, offline DEC-03 vector parity self-check, and exact test plan.
  --check-only        Read-only audit of deployed contract & any existing evidence TTL entries on Testnet.
  --confirm-testnet   LIVE Testnet security suite (SEC-04, SEC-01, SEC-02, SEC-09) — writes deployments/testnet-evidence.json.
`);
}

// ============================================================================
// DEC-03 Invoice Normalization, RFC 8785 JCS, and u32_be Length-Prefixed Key
// ============================================================================

function normalizeSupplierInvoiceId(raw) {
  if (typeof raw !== 'string') {
    throw new Error('EMPTY_INVOICE_ID');
  }
  const nfc = raw.normalize('NFC');
  let out = '';
  let inSpace = false;
  for (const ch of nfc) {
    const cp = ch.codePointAt(0);
    // ASCII whitespace allowed to collapse: space(0x20), tab(0x09), LF(0x0A), CR(0x0D)
    if (cp === 0x20 || cp === 0x09 || cp === 0x0a || cp === 0x0d) {
      if (out.length > 0) inSpace = true;
      continue;
    }
    if ((cp >= 0x00 && cp <= 0x1f) || cp === 0x7f) {
      throw new Error('CONTROL_CHAR_NOT_ALLOWED');
    }
    if (inSpace) {
      out += ' ';
      inSpace = false;
    }
    // ASCII uppercase a-z -> A-Z only
    if (cp >= 0x61 && cp <= 0x7a) {
      out += String.fromCodePoint(cp - 0x20);
    } else {
      out += ch;
    }
  }
  const byteLen = Buffer.byteLength(out, 'utf8');
  if (byteLen === 0) throw new Error('EMPTY_INVOICE_ID');
  if (byteLen > 128) throw new Error('OVERSIZED_INVOICE_ID');
  return out;
}

function encodeLengthPrefixedParts(buffers) {
  const total = buffers.reduce((acc, b) => acc + 4 + b.length, 0);
  const out = Buffer.alloc(total);
  let offset = 0;
  for (const b of buffers) {
    out.writeUInt32BE(b.length, offset);
    offset += 4;
    b.copy(out, offset);
    offset += b.length;
  }
  return out;
}

function canonicalizeFlatJcs(obj) {
  const keys = Object.keys(obj).sort();
  const entries = keys.map((k) => `${JSON.stringify(k)}:${JSON.stringify(obj[k])}`);
  return `{${entries.join(',')}}`;
}

function computeInvoiceCommitments({
  network,
  contractId,
  assetContractId,
  buyer,
  recipient,
  merchantIdHex,
  supplierInvoiceId,
  amountAtomic,
  routeVersion,
  expiresAt,
}) {
  const normalizedSupplierInvoiceId = normalizeSupplierInvoiceId(supplierInvoiceId);
  const merchantBytes = Buffer.from(merchantIdHex, 'hex');
  assertCondition(merchantBytes.length === 32, 'merchantIdHex must be 32 bytes');

  const preimage = encodeLengthPrefixedParts([
    Buffer.from(INVOICE_KEY_DOMAIN, 'utf8'),
    Buffer.from(network, 'utf8'),
    Buffer.from(contractId, 'utf8'),
    Buffer.from(buyer, 'utf8'),
    merchantBytes,
    Buffer.from(normalizedSupplierInvoiceId, 'utf8'),
  ]);
  const invoiceKeyBuf = crypto.createHash('sha256').update(preimage).digest();

  const payload = {
    amountAtomic: String(amountAtomic),
    assetContractId,
    buyer,
    contractId,
    expiresAt: Number(expiresAt),
    merchantId: merchantIdHex.toLowerCase(),
    network,
    recipient,
    routeVersion: Number(routeVersion),
    schema: INVOICE_DIGEST_SCHEMA,
    supplierInvoiceId: normalizedSupplierInvoiceId,
  };
  const canonicalJcsUtf8 = canonicalizeFlatJcs(payload);
  const invoiceDigestBuf = crypto
    .createHash('sha256')
    .update(Buffer.from(canonicalJcsUtf8, 'utf8'))
    .digest();

  return {
    normalizedSupplierInvoiceId,
    invoiceKeyBuf,
    invoiceKeyHex: invoiceKeyBuf.toString('hex'),
    invoiceKeyPreimageHex: preimage.toString('hex'),
    invoiceDigestBuf,
    invoiceDigestHex: invoiceDigestBuf.toString('hex'),
    canonicalJcsUtf8,
  };
}

function verifyOfflineTestVectors() {
  const vectorPath = path.join(REPO_ROOT, 'test-vectors', 'invoice-digest-v1.json');
  if (!fs.existsSync(vectorPath)) {
    return { checked: false, reason: 'test-vectors/invoice-digest-v1.json not found' };
  }
  const data = JSON.parse(fs.readFileSync(vectorPath, 'utf8'));
  let passed = 0;
  for (const vec of data.validVectors || []) {
    const p = vec.rawInput.payload;
    const res = computeInvoiceCommitments({
      network: p.network,
      contractId: p.contractId,
      assetContractId: p.assetContractId,
      buyer: p.buyer,
      recipient: p.recipient,
      merchantIdHex: p.merchantId,
      supplierInvoiceId: vec.rawInput.supplierInvoiceIdRaw,
      amountAtomic: p.amountAtomic,
      routeVersion: p.routeVersion,
      expiresAt: p.expiresAt,
    });
    assertCondition(
      res.normalizedSupplierInvoiceId === vec.rawInput.normalizedSupplierInvoiceId,
      `Vector ${vec.id}: normalizedSupplierInvoiceId mismatch`,
    );
    assertCondition(
      res.canonicalJcsUtf8 === vec.expectedCanonicalJcsUtf8,
      `Vector ${vec.id}: canonicalJcsUtf8 mismatch`,
    );
    assertCondition(
      res.invoiceKeyPreimageHex === vec.expectedInvoiceKeyPreimageHex,
      `Vector ${vec.id}: invoiceKeyPreimageHex mismatch`,
    );
    assertCondition(
      res.invoiceKeyHex === vec.expectedInvoiceKeyHex,
      `Vector ${vec.id}: invoiceKeyHex mismatch`,
    );
    assertCondition(
      res.invoiceDigestHex === vec.expectedInvoiceDigestHex,
      `Vector ${vec.id}: invoiceDigestHex mismatch`,
    );
    passed += 1;
  }
  return { checked: true, validVectorsPassed: passed };
}

// ============================================================================
// Identities & Serialization Helpers (Zero Secrets)
// ============================================================================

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

function requireRoleKeypair(sdk, roles, candidates, label) {
  for (const name of candidates) {
    const entry = roles[name];
    if (entry?.secretKey) {
      const kp = sdk.Keypair.fromSecret(entry.secretKey);
      assertCondition(
        kp.publicKey() === entry.publicKey,
        `Role ${name} secretKey does not match publicKey`,
      );
      return { roleName: name, publicKey: entry.publicKey, keypair: kp };
    }
  }
  fail(`Missing required seeded role "${label}" (tried: ${candidates.join(', ')}).`);
}

function requireRolePublicKey(roles, candidates, label) {
  for (const name of candidates) {
    if (roles[name]?.publicKey) {
      return { roleName: name, publicKey: roles[name].publicKey };
    }
  }
  fail(`Missing required seeded role public key "${label}" (tried: ${candidates.join(', ')}).`);
}

function toJsonSafe(value) {
  if (value === null || value === undefined) return value;
  if (typeof value === 'bigint') return value.toString();
  if (Buffer.isBuffer(value) || value instanceof Uint8Array) {
    return Buffer.from(value).toString('hex');
  }
  if (Array.isArray(value)) return value.map(toJsonSafe);
  if (typeof value === 'object') {
    const out = {};
    for (const [k, v] of Object.entries(value)) {
      out[k] = toJsonSafe(v);
    }
    return out;
  }
  return value;
}

// ============================================================================
// DEC-14 Error Classification & Soroban RPC Helpers
// ============================================================================

function classifySorobanError(rawErrorString, context = {}) {
  const text = String(rawErrorString || '');
  const contractMatch = text.match(/Error\(Contract,\s*#(\d+)\)/i);
  const contractCode = contractMatch ? Number(contractMatch[1]) : null;

  // Distinguish RouteSeal typed contract errors vs SAC host traps during settle_mandate
  const looksLikeSacTrustlineOrTransferTrap =
    /trustline entry is missing|missing trustline|balance is not sufficient|clawback|not authorized to hold|HostError:\s*Error\(Storage,\s*MissingValue\)/i.test(
      text,
    ) ||
    (context.method === 'settle_mandate' &&
      /Error\(Contract,\s*#10\)|Error\(Contract,\s*#11\)|Error\(Contract,\s*#12\)|Error\(Contract,\s*#13\)/i.test(
        text,
      ) &&
      /transfer|trustline|asset/i.test(text));

  if (looksLikeSacTrustlineOrTransferTrap) {
    return {
      layer: 'host-sac-trap',
      prdCode: 'ERR_TOKEN_TRANSFER',
      contractErrorCode: contractCode,
      routeSealVariant: null,
      rawSummary: text.slice(0, 600),
    };
  }

  if (contractCode !== null && ROUTESEAL_ERRORS[contractCode]) {
    const mapped = ROUTESEAL_ERRORS[contractCode];
    return {
      layer: 'contract-error',
      prdCode: mapped.prdCode,
      contractErrorCode: contractCode,
      routeSealVariant: mapped.variant,
      rawSummary: text.slice(0, 600),
    };
  }

  if (/Error\(Auth,\s*InvalidAction\)|Error\(Auth,/i.test(text)) {
    return {
      layer: 'host-auth-trap',
      prdCode: 'ERR_NOT_AUTHORIZED',
      contractErrorCode: null,
      routeSealVariant: null,
      rawSummary: text.slice(0, 600),
    };
  }

  if (/archived|restore|footprint|ledger entry.*missing/i.test(text)) {
    return {
      layer: 'rpc-storage',
      prdCode: 'ERR_STORAGE_UNAVAILABLE',
      contractErrorCode: null,
      routeSealVariant: null,
      rawSummary: text.slice(0, 600),
    };
  }

  if (context.method === 'settle_mandate' && /HostError|trapped|abort/i.test(text)) {
    return {
      layer: 'host-sac-trap',
      prdCode: 'ERR_TOKEN_TRANSFER',
      contractErrorCode: contractCode,
      routeSealVariant: null,
      rawSummary: text.slice(0, 600),
    };
  }

  return {
    layer: 'unknown',
    prdCode: 'ERR_UNKNOWN',
    contractErrorCode: contractCode,
    routeSealVariant: null,
    rawSummary: text.slice(0, 600),
  };
}

function summarizeDiagnosticEvents(sdk, events) {
  if (!Array.isArray(events) || events.length === 0) return [];
  return events.slice(0, 12).map((ev) => {
    try {
      const eventObj = ev.event || ev;
      const bodyV0 = eventObj?.body?.v0;
      const topics = (bodyV0?.topics || []).map((t) => {
        try {
          return toJsonSafe(sdk.scValToNative(t));
        } catch {
          return t?.type || 'scval';
        }
      });
      let data = null;
      try {
        data = bodyV0?.data ? toJsonSafe(sdk.scValToNative(bodyV0.data)) : null;
      } catch {
        data = bodyV0?.data?.type || null;
      }
      return { topics, data };
    } catch {
      return { raw: 'diagnostic-event' };
    }
  });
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
    return {
      ok: false,
      error: sim.error,
      classification: classifySorobanError(sim.error, { method }),
      diagnosticEvents: summarizeDiagnosticEvents(sdk, sim.events),
    };
  }
  const nativeValue = sim.result?.retval ? sdk.scValToNative(sim.result.retval) : null;
  return {
    ok: true,
    value: nativeValue,
    jsonValue: toJsonSafe(nativeValue),
  };
}

async function getSacBalance(sdk, rpcServer, sourcePublicKey, assetContractId, holderAddress) {
  const res = await simulateReadOnly(sdk, rpcServer, sourcePublicKey, assetContractId, 'balance', [
    sdk.Address.fromString(holderAddress).toScVal(),
  ]);
  if (!res.ok) {
    // Classic SAC returns Contract Error #13 (TrustlineMissingError) when a G... account has no trustline.
    if (typeof res.error === 'string' && /Error\(Contract,\s*#13\)/i.test(res.error)) {
      return 0n;
    }
    throw new Error(`Failed reading SAC balance for ${holderAddress}: ${res.error}`);
  }
  return BigInt(res.value);
}

async function inspectHorizonTrustline(horizonServer, accountId, assetCode, assetIssuer) {
  const account = await horizonServer.loadAccount(accountId);
  const match = (account.balances || []).find(
    (b) => b.asset_code === assetCode && b.asset_issuer === assetIssuer,
  );
  return {
    accountExists: true,
    hasTrustline: Boolean(match),
    balance: match ? match.balance : null,
    isAuthorized: match ? Boolean(match.is_authorized) : false,
  };
}

async function invokeContractTx(
  sdk,
  rpcServer,
  signerKeypair,
  contractId,
  method,
  args = [],
  { expectError = false, label = method } = {},
) {
  const account = await rpcServer.getAccount(signerKeypair.publicKey());
  const contract = new sdk.Contract(contractId);
  const tx = new sdk.TransactionBuilder(account, {
    fee: sdk.BASE_FEE,
    networkPassphrase: TESTNET_PASSPHRASE,
  })
    .addOperation(contract.call(method, ...args))
    .setTimeout(60)
    .build();

  const sim = await rpcServer.simulateTransaction(tx);
  if (sdk.rpc.Api.isSimulationError(sim)) {
    const result = {
      ok: false,
      phase: 'simulation',
      label,
      error: sim.error,
      classification: classifySorobanError(sim.error, { method }),
      diagnosticEvents: summarizeDiagnosticEvents(sdk, sim.events),
    };
    if (expectError) return result;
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
    const result = {
      ok: false,
      phase: 'sendTransaction',
      label,
      txHash: sendResp.hash,
      sendStatus: sendResp.status,
      errorResultType: resultType,
      diagnosticEvents: summarizeDiagnosticEvents(sdk, sendResp.diagnosticEvents),
    };
    if (expectError) return result;
    throw new Error(`${label} sendTransaction rejected: status=${sendResp.status} (${resultType})`);
  }

  const polled = await rpcServer.pollTransaction(sendResp.hash, { attempts: 30 });
  if (polled.status !== sdk.rpc.Api.GetTransactionStatus.SUCCESS) {
    const resultType = polled.resultXdr?.result?.type || 'unknown';
    const result = {
      ok: false,
      phase: 'on-chain',
      label,
      txHash: sendResp.hash,
      status: polled.status,
      ledger: polled.ledger ?? null,
      errorResultType: resultType,
      diagnosticEvents: summarizeDiagnosticEvents(sdk, polled.diagnosticEventsXdr),
    };
    if (expectError) return result;
    throw new Error(`${label} failed on-chain (tx=${sendResp.hash}, status=${polled.status}, result=${resultType})`);
  }

  const nativeValue = polled.returnValue ? sdk.scValToNative(polled.returnValue) : null;
  return {
    ok: true,
    phase: 'committed',
    label,
    txHash: sendResp.hash,
    ledger: polled.ledger,
    value: nativeValue,
    jsonValue: toJsonSafe(nativeValue),
  };
}

function buildDataKeyLedgerKey(sdk, contractId, keyScVal) {
  return sdk.xdr.LedgerKey.contractData(
    new sdk.xdr.LedgerKeyContractData({
      contract: sdk.Address.fromString(contractId).toScAddress(),
      key: keyScVal,
      durability: sdk.xdr.ContractDataDurability.persistent,
    }),
  );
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

// ============================================================================
// Dry-Run & Check-Only Modes (Strictly Read-Only, Zero Transactions)
// ============================================================================

async function runDryRun(sdkMeta, rpcServer, opts) {
  console.log('=== RouteSeal Security Verification Harness — DRY-RUN (Read-Only, Zero Transactions) ===');
  const preflight = await queryTestnetPreflight(rpcServer);
  const vectorParity = verifyOfflineTestVectors();

  const hasDeployment = fs.existsSync(opts.deploymentFile);
  const hasIdentities = fs.existsSync(opts.identitiesFile);

  let deploymentSummary = { status: 'pending-deploy', file: path.relative(REPO_ROOT, opts.deploymentFile) };
  if (hasDeployment) {
    const manifest = JSON.parse(fs.readFileSync(opts.deploymentFile, 'utf8'));
    assertNoSecretsInObject(manifest, 'deployments/testnet.json');
    deploymentSummary = {
      status: 'loaded',
      file: path.relative(REPO_ROOT, opts.deploymentFile),
      contractId: manifest.contractId,
      assetContractId: manifest.assetContractId,
      wasmHash: manifest.wasmHash,
    };
  }

  let identitiesSummary = { status: 'pending-seed', file: path.relative(REPO_ROOT, opts.identitiesFile) };
  if (hasIdentities) {
    const raw = JSON.parse(fs.readFileSync(opts.identitiesFile, 'utf8'));
    const roles = extractRoleMap(raw);
    const rolePublicKeys = {};
    for (const [k, v] of Object.entries(roles)) {
      rolePublicKeys[k] = v.publicKey;
    }
    identitiesSummary = {
      status: 'loaded-public-keys-only',
      file: path.relative(REPO_ROOT, opts.identitiesFile),
      rolesFound: Object.keys(rolePublicKeys),
    };
  }

  const plannedSuite = [
    {
      id: 'SEC-04',
      title: 'Protocol 30 Compatibility & Lifecycle Baseline',
      checks: [
        'Record live rpc.getVersionInfo() (protocolVersion == 30) and rpc.getHealth()',
        'Verify deployed contract get_config(), schema_version() == 1, and RSDEMO SAC decimals() == 7',
        'Execute live propose_merchant -> accept_merchant -> create_mandate -> settle_mandate on Protocol 30',
      ],
    },
    {
      id: 'SEC-01',
      title: 'Classic G... SAC Success, Tampered Recipient (T-14), Missing-Trustline Rollback (DEC-14), & Route Rotation Reissue',
      checks: [
        '1a: Settle active v1 mandate to routeseal-recipient-v1 with nested buyer auth tree; verify exact balances, SettlementReceipt, InvoiceIndex.settled_mandate, and MandateSettled via rpc.getEvents',
        '1b (T-14): Attempt settle_mandate with expected_recipient=routeseal-attacker; assert RouteUnauthorized (#6) with zero balance delta',
        '1c (Missing Trustline / DEC-14): Rotate route to routeseal-recipient-notrust (Horizon-verified NO RSDEMO trustline), create mandate, attempt settle_mandate, record exact host/RPC error classification, prove Mandate stays Active, InvoiceIndex.settled_mandate == null, get_receipt fails, buyer balance unchanged',
        '1d (Route Rotation & Revision 2): Rotate route to routeseal-recipient-v2, prove old mandate fails with RouteStale (#5), cancel_mandate, reissue same invoice_key at revision == 2, settle cleanly',
      ],
    },
    {
      id: 'SEC-02',
      title: 'Competing Settlement Transactions (T-21)',
      checks: [
        'Part A (Same-Sequence Contention): Submit two distinct settle_mandate transactions concurrently at identical account sequence S; verify tx-level rejection of loser and exactly 1 commit',
        'Part B (Sequential-Nonce Contention): Submit back-to-back settle_mandate at sequence S+1; capture contract-level MandateTerminal (#10) rejection',
        'Assert exactly 1 token transfer delta and 1 SettlementReceipt committed',
      ],
    },
    {
      id: 'SEC-09',
      title: 'Persistent Storage TTL & Archival Continuity (DEC-05)',
      checks: [
        'Query rpc.getLedgerEntries for settled Mandate, settled InvoiceIndex, SettlementReceipt, active Merchant, and Contract Instance',
        'Record liveUntilLedgerSeq and remaining TTL delta against latestLedger proving critical archival-protection tier on live Protocol 30',
        'Explicitly document ~180-day live Testnet archival limitation (restoration verified in local Soroban tests)',
      ],
    },
  ];

  console.log(
    JSON.stringify(
      {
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
        offlineInvoiceVectorParity: vectorParity,
        deployment: deploymentSummary,
        identities: identitiesSummary,
        evidenceOutputPath: path.relative(REPO_ROOT, opts.evidenceFile),
        plannedSuite,
      },
      null,
      2,
    ),
  );
  console.log('[OK] Dry-run completed cleanly. Zero transactions submitted; zero files written.');
}

async function runCheckOnly(sdk, sdkMeta, rpcServer, opts) {
  console.log('=== RouteSeal Security Verification Harness — CHECK-ONLY (Read-Only) ===');
  const preflight = await queryTestnetPreflight(rpcServer);
  const vectorParity = verifyOfflineTestVectors();

  if (!fs.existsSync(opts.deploymentFile)) {
    fail(
      `Deployment manifest not found at ${path.relative(REPO_ROOT, opts.deploymentFile)}. Deploy first before --check-only.`,
    );
  }
  const manifest = JSON.parse(fs.readFileSync(opts.deploymentFile, 'utf8'));
  assertNoSecretsInObject(manifest, 'deployments/testnet.json');

  const simSource =
    manifest.rolePublicKeys?.['routeseal-issuer'] ||
    manifest.assetIssuer ||
    sdk.Keypair.random().publicKey();

  const [configRes, schemaRes, decimalsRes] = await Promise.all([
    simulateReadOnly(sdk, rpcServer, simSource, manifest.contractId, 'get_config'),
    simulateReadOnly(sdk, rpcServer, simSource, manifest.contractId, 'schema_version'),
    simulateReadOnly(sdk, rpcServer, simSource, manifest.assetContractId, 'decimals'),
  ]);

  let evidenceAudit = { present: false, file: path.relative(REPO_ROOT, opts.evidenceFile) };
  if (fs.existsSync(opts.evidenceFile)) {
    const evidence = JSON.parse(fs.readFileSync(opts.evidenceFile, 'utf8'));
    assertNoSecretsInObject(evidence, 'deployments/testnet-evidence.json');
    evidenceAudit = {
      present: true,
      file: path.relative(REPO_ROOT, opts.evidenceFile),
      runId: evidence.runId,
      verifiedAt: evidence.verifiedAt,
      allSuitesPassed: evidence.summary?.allPassed === true,
      protocolVersion: evidence.sec04?.protocolVersion,
    };
  }

  console.log(
    JSON.stringify(
      {
        mode: 'check-only',
        sdkVersion: sdkMeta.version,
        protocolVersion: preflight.versionInfo.protocolVersion,
        latestLedger: preflight.health.latestLedger,
        offlineInvoiceVectorParity: vectorParity,
        contractConfig: configRes.ok ? configRes.jsonValue : configRes.error,
        schemaVersion: schemaRes.ok ? schemaRes.jsonValue : schemaRes.error,
        assetDecimals: decimalsRes.ok ? decimalsRes.jsonValue : decimalsRes.error,
        evidenceAudit,
      },
      null,
      2,
    ),
  );

  if (!configRes.ok || !schemaRes.ok || !decimalsRes.ok) {
    fail('Live read-only contract check failed.');
  }
  console.log('[OK] Check-only read-only verification passed.');
}

// ============================================================================
// Live Security Suite (--confirm-testnet ONLY)
// ============================================================================

async function runLiveSuite(sdk, sdkMeta, rpcServer, horizonServer, opts) {
  console.log('=== RouteSeal Security Verification Harness — LIVE TESTNET (--confirm-testnet) ===');
  const preflight = await queryTestnetPreflight(rpcServer);
  const vectorParity = verifyOfflineTestVectors();

  if (!fs.existsSync(opts.deploymentFile)) {
    fail(
      `Deployment manifest not found at ${path.relative(REPO_ROOT, opts.deploymentFile)}. Run testnet-deploy first.`,
    );
  }
  if (!fs.existsSync(opts.identitiesFile)) {
    fail(
      `Identities file not found at ${path.relative(REPO_ROOT, opts.identitiesFile)}. Run WS-4A testnet-seed first.`,
    );
  }

  const manifest = JSON.parse(fs.readFileSync(opts.deploymentFile, 'utf8'));
  assertNoSecretsInObject(manifest, 'deployments/testnet.json');
  assertCondition(manifest.networkPassphrase === TESTNET_PASSPHRASE, 'Manifest must target Testnet');
  assertCondition(CONTRACT_ID_RE.test(manifest.contractId), 'Manifest missing valid contractId');
  assertCondition(CONTRACT_ID_RE.test(manifest.assetContractId), 'Manifest missing valid assetContractId');

  const rawIdentities = JSON.parse(fs.readFileSync(opts.identitiesFile, 'utf8'));
  const roles = extractRoleMap(rawIdentities);

  const issuer = requireRoleKeypair(sdk, roles, ['routeseal-issuer'], 'routeseal-issuer');
  const merchantAdmin = requireRoleKeypair(
    sdk,
    roles,
    ['routeseal-merchant-admin', 'routeseal-supplier-admin', 'routeseal-admin'],
    'routeseal-merchant-admin',
  );
  const buyer = requireRoleKeypair(sdk, roles, ['routeseal-buyer'], 'routeseal-buyer');
  const recipientV1 = requireRolePublicKey(roles, ['routeseal-recipient-v1'], 'routeseal-recipient-v1');
  const recipientV2 = requireRolePublicKey(roles, ['routeseal-recipient-v2'], 'routeseal-recipient-v2');
  const recipientNoTrust = requireRolePublicKey(
    roles,
    ['routeseal-recipient-notrust', 'routeseal-recipient-no-trust'],
    'routeseal-recipient-notrust',
  );
  const attacker = requireRolePublicKey(roles, ['routeseal-attacker'], 'routeseal-attacker');

  const contractId = manifest.contractId;
  const assetContractId = manifest.assetContractId;
  const assetCode = manifest.assetCode || 'RSDEMO';
  const assetIssuer = manifest.assetIssuer;
  const runId = `${Date.now()}-${crypto.randomBytes(4).toString('hex')}`;
  const settlementAmount = 10_000_000n; // 1.0000000 RSDEMO

  const ledgerTimeSec = Number(preflight.health.latestLedgerCloseTime || Math.floor(Date.now() / 1000));
  const expiresAt = ledgerTimeSec + 3600;

  // --------------------------------------------------------------------------
  // SEC-04: Protocol 30 Compatibility & Merchant Bootstrap
  // --------------------------------------------------------------------------
  console.log('==> [SEC-04] Verifying Protocol 30 RPC info, contract config, and merchant registration...');
  const [configRes, schemaRes, decimalsRes] = await Promise.all([
    simulateReadOnly(sdk, rpcServer, issuer.publicKey, contractId, 'get_config'),
    simulateReadOnly(sdk, rpcServer, issuer.publicKey, contractId, 'schema_version'),
    simulateReadOnly(sdk, rpcServer, issuer.publicKey, assetContractId, 'decimals'),
  ]);
  assertCondition(configRes.ok, `get_config failed: ${configRes.error}`);
  assertCondition(schemaRes.ok && Number(schemaRes.value) === 1, 'schema_version must be 1');
  assertCondition(decimalsRes.ok && Number(decimalsRes.value) === 7, 'RSDEMO decimals must be 7');
  assertCondition(configRes.value.issuer === issuer.publicKey, 'Config.issuer mismatch');
  assertCondition(configRes.value.allowed_asset === assetContractId, 'Config.allowed_asset mismatch');

  const merchantIdBuf = crypto.createHash('sha256').update(`routeseal.verify.merchant.${runId}`).digest();
  const merchantIdHex = merchantIdBuf.toString('hex');
  const identityDigestBuf = crypto
    .createHash('sha256')
    .update(`routeseal.verify.identity.${runId}`)
    .digest();

  const proposeMerchantRes = await invokeContractTx(
    sdk,
    rpcServer,
    issuer.keypair,
    contractId,
    'propose_merchant',
    [
      sdk.xdr.ScVal.scvBytes(merchantIdBuf),
      sdk.Address.fromString(merchantAdmin.publicKey).toScVal(),
      sdk.Address.fromString(recipientV1.publicKey).toScVal(),
      sdk.xdr.ScVal.scvBytes(identityDigestBuf),
    ],
    { label: 'SEC-04 propose_merchant' },
  );

  const acceptMerchantRes = await invokeContractTx(
    sdk,
    rpcServer,
    merchantAdmin.keypair,
    contractId,
    'accept_merchant',
    [sdk.xdr.ScVal.scvBytes(merchantIdBuf)],
    { label: 'SEC-04 accept_merchant' },
  );
  assertCondition(acceptMerchantRes.value.route_version === 1, 'Initial route_version must be 1');
  assertCondition(
    acceptMerchantRes.value.active_recipient === recipientV1.publicKey,
    'Initial active_recipient must be recipientV1',
  );

  // --------------------------------------------------------------------------
  // SEC-01a: Classic G... SAC Settlement Happy Path (v1) + MandateSettled Event
  // --------------------------------------------------------------------------
  console.log('==> [SEC-01a] Testing live Classic G... SAC settlement to recipient-v1...');
  const [buyerTrust, v1Trust, v2Trust, noTrustInfo] = await Promise.all([
    inspectHorizonTrustline(horizonServer, buyer.publicKey, assetCode, assetIssuer),
    inspectHorizonTrustline(horizonServer, recipientV1.publicKey, assetCode, assetIssuer),
    inspectHorizonTrustline(horizonServer, recipientV2.publicKey, assetCode, assetIssuer),
    inspectHorizonTrustline(horizonServer, recipientNoTrust.publicKey, assetCode, assetIssuer),
  ]);
  assertCondition(buyerTrust.hasTrustline, 'Buyer must have RSDEMO trustline');
  assertCondition(v1Trust.hasTrustline, 'recipient-v1 must have RSDEMO trustline');
  assertCondition(v2Trust.hasTrustline, 'recipient-v2 must have RSDEMO trustline');
  assertCondition(
    !noTrustInfo.hasTrustline,
    'recipient-notrust MUST NOT have an RSDEMO trustline for SEC-01 rollback proof!',
  );

  const v1Inv = computeInvoiceCommitments({
    network: TESTNET_PASSPHRASE,
    contractId,
    assetContractId,
    buyer: buyer.publicKey,
    recipient: recipientV1.publicKey,
    merchantIdHex,
    supplierInvoiceId: `INV-SEC01-V1-${runId}`,
    amountAtomic: settlementAmount.toString(),
    routeVersion: 1,
    expiresAt,
  });

  const buyerBalBeforeV1 = await getSacBalance(sdk, rpcServer, buyer.publicKey, assetContractId, buyer.publicKey);
  const v1BalBefore = await getSacBalance(sdk, rpcServer, buyer.publicKey, assetContractId, recipientV1.publicKey);
  assertCondition(buyerBalBeforeV1 >= settlementAmount * 4n, 'Buyer requires >= 4 RSDEMO to run full suite');

  const createV1Res = await invokeContractTx(
    sdk,
    rpcServer,
    buyer.keypair,
    contractId,
    'create_mandate',
    [
      sdk.Address.fromString(buyer.publicKey).toScVal(),
      sdk.xdr.ScVal.scvBytes(merchantIdBuf),
      sdk.xdr.ScVal.scvBytes(v1Inv.invoiceKeyBuf),
      sdk.xdr.ScVal.scvBytes(v1Inv.invoiceDigestBuf),
      sdk.Address.fromString(assetContractId).toScVal(),
      sdk.nativeToScVal(settlementAmount, { type: 'i128' }),
      sdk.nativeToScVal(BigInt(expiresAt), { type: 'u64' }),
    ],
    { label: 'SEC-01a create_mandate (v1)' },
  );
  const v1MandateIdBuf = Buffer.from(createV1Res.value);
  const v1MandateIdHex = v1MandateIdBuf.toString('hex');

  const buyerBalAfterCreateV1 = await getSacBalance(sdk, rpcServer, buyer.publicKey, assetContractId, buyer.publicKey);
  assertCondition(
    buyerBalAfterCreateV1 === buyerBalBeforeV1,
    'FR-10 violated: create_mandate must move/reserve zero tokens',
  );

  const settleV1Res = await invokeContractTx(
    sdk,
    rpcServer,
    buyer.keypair,
    contractId,
    'settle_mandate',
    [sdk.xdr.ScVal.scvBytes(v1MandateIdBuf), sdk.Address.fromString(recipientV1.publicKey).toScVal()],
    { label: 'SEC-01a settle_mandate (v1)' },
  );

  const buyerBalAfterV1 = await getSacBalance(sdk, rpcServer, buyer.publicKey, assetContractId, buyer.publicKey);
  const v1BalAfter = await getSacBalance(sdk, rpcServer, buyer.publicKey, assetContractId, recipientV1.publicKey);
  assertCondition(buyerBalAfterV1 === buyerBalBeforeV1 - settlementAmount, 'Buyer v1 balance delta mismatch');
  assertCondition(v1BalAfter === v1BalBefore + settlementAmount, 'recipient-v1 balance delta mismatch');

  const [v1ReceiptRes, v1IndexRes] = await Promise.all([
    simulateReadOnly(sdk, rpcServer, buyer.publicKey, contractId, 'get_receipt', [
      sdk.xdr.ScVal.scvBytes(v1MandateIdBuf),
    ]),
    simulateReadOnly(sdk, rpcServer, buyer.publicKey, contractId, 'get_invoice_index', [
      sdk.Address.fromString(buyer.publicKey).toScVal(),
      sdk.xdr.ScVal.scvBytes(merchantIdBuf),
      sdk.xdr.ScVal.scvBytes(v1Inv.invoiceKeyBuf),
    ]),
  ]);
  assertCondition(v1ReceiptRes.ok, 'v1 SettlementReceipt must exist');
  assertCondition(v1IndexRes.ok && v1IndexRes.jsonValue.settled_mandate === v1MandateIdHex, 'v1 InvoiceIndex.settled_mandate mismatch');
  assertCondition(v1IndexRes.jsonValue.active_mandate == null, 'v1 InvoiceIndex.active_mandate must be null');

  // Verify MandateSettled event via rpc.getEvents
  const eventsRes = await rpcServer.getEvents({
    startLedger: settleV1Res.ledger,
    endLedger: settleV1Res.ledger + 1,
    filters: [
      {
        type: 'contract',
        contractIds: [contractId],
        topics: [
          [
            sdk.xdr.ScVal.scvSymbol('mandate_settled').toXDR('base64'),
            sdk.xdr.ScVal.scvBytes(v1MandateIdBuf).toXDR('base64'),
            '**',
          ],
        ],
      },
    ],
    limit: 10,
  });
  const matchingSettledEvents = (eventsRes.events || []).filter((e) => e.txHash === settleV1Res.txHash);
  assertCondition(matchingSettledEvents.length === 1, 'Expected exactly 1 MandateSettled event matching txHash');

  // --------------------------------------------------------------------------
  // SEC-01b: Tampered expected_recipient (T-14 -> RouteUnauthorized #6)
  // --------------------------------------------------------------------------
  console.log('==> [SEC-01b] Testing tampered expected_recipient (T-14 -> RouteUnauthorized #6)...');
  const t14Inv = computeInvoiceCommitments({
    network: TESTNET_PASSPHRASE,
    contractId,
    assetContractId,
    buyer: buyer.publicKey,
    recipient: recipientV1.publicKey,
    merchantIdHex,
    supplierInvoiceId: `INV-SEC01-T14-${runId}`,
    amountAtomic: settlementAmount.toString(),
    routeVersion: 1,
    expiresAt,
  });
  const createT14Res = await invokeContractTx(
    sdk,
    rpcServer,
    buyer.keypair,
    contractId,
    'create_mandate',
    [
      sdk.Address.fromString(buyer.publicKey).toScVal(),
      sdk.xdr.ScVal.scvBytes(merchantIdBuf),
      sdk.xdr.ScVal.scvBytes(t14Inv.invoiceKeyBuf),
      sdk.xdr.ScVal.scvBytes(t14Inv.invoiceDigestBuf),
      sdk.Address.fromString(assetContractId).toScVal(),
      sdk.nativeToScVal(settlementAmount, { type: 'i128' }),
      sdk.nativeToScVal(BigInt(expiresAt), { type: 'u64' }),
    ],
    { label: 'SEC-01b create_mandate (T-14)' },
  );
  const t14MandateIdBuf = Buffer.from(createT14Res.value);
  const buyerBalBeforeT14 = await getSacBalance(sdk, rpcServer, buyer.publicKey, assetContractId, buyer.publicKey);
  const attackerBalBeforeT14 = await getSacBalance(sdk, rpcServer, buyer.publicKey, assetContractId, attacker.publicKey);

  const tamperedAttempt = await invokeContractTx(
    sdk,
    rpcServer,
    buyer.keypair,
    contractId,
    'settle_mandate',
    [sdk.xdr.ScVal.scvBytes(t14MandateIdBuf), sdk.Address.fromString(attacker.publicKey).toScVal()],
    { expectError: true, label: 'SEC-01b tampered settle_mandate (T-14)' },
  );
  assertCondition(!tamperedAttempt.ok, 'Tampered expected_recipient must fail');
  assertCondition(
    tamperedAttempt.classification?.contractErrorCode === 6 &&
      tamperedAttempt.classification?.routeSealVariant === 'RouteUnauthorized',
    `Expected RouteUnauthorized (#6), got ${JSON.stringify(tamperedAttempt.classification)}`,
  );

  const buyerBalAfterT14 = await getSacBalance(sdk, rpcServer, buyer.publicKey, assetContractId, buyer.publicKey);
  const attackerBalAfterT14 = await getSacBalance(sdk, rpcServer, buyer.publicKey, assetContractId, attacker.publicKey);
  assertCondition(buyerBalAfterT14 === buyerBalBeforeT14, 'T-14 buyer balance must not change');
  assertCondition(attackerBalAfterT14 === attackerBalBeforeT14, 'T-14 attacker balance must not change');

  // Cleanly cancel T-14 test mandate
  const cancelT14Res = await invokeContractTx(
    sdk,
    rpcServer,
    buyer.keypair,
    contractId,
    'cancel_mandate',
    [sdk.xdr.ScVal.scvBytes(t14MandateIdBuf)],
    { label: 'SEC-01b cancel_mandate (T-14 cleanup)' },
  );

  // --------------------------------------------------------------------------
  // SEC-01c: Missing Trustline Atomic Rollback (DEC-14)
  // --------------------------------------------------------------------------
  console.log('==> [SEC-01c] Rotating to recipient-notrust and verifying missing-trustline atomic rollback...');
  const proposeNoTrustRes = await invokeContractTx(
    sdk,
    rpcServer,
    merchantAdmin.keypair,
    contractId,
    'propose_route',
    [
      sdk.xdr.ScVal.scvBytes(merchantIdBuf),
      sdk.Address.fromString(recipientNoTrust.publicKey).toScVal(),
      sdk.nativeToScVal(1n, { type: 'u64' }),
    ],
    { label: 'SEC-01c propose_route (recipient-notrust, nonce=1)' },
  );
  const approveNoTrustRes = await invokeContractTx(
    sdk,
    rpcServer,
    issuer.keypair,
    contractId,
    'approve_route',
    [sdk.xdr.ScVal.scvBytes(merchantIdBuf), sdk.nativeToScVal(1n, { type: 'u64' })],
    { label: 'SEC-01c approve_route (v2 -> recipient-notrust)' },
  );
  assertCondition(approveNoTrustRes.value.route_version === 2, 'Expected route_version == 2');

  const noTrustInv = computeInvoiceCommitments({
    network: TESTNET_PASSPHRASE,
    contractId,
    assetContractId,
    buyer: buyer.publicKey,
    recipient: recipientNoTrust.publicKey,
    merchantIdHex,
    supplierInvoiceId: `INV-SEC01-NOTRUST-${runId}`,
    amountAtomic: settlementAmount.toString(),
    routeVersion: 2,
    expiresAt,
  });
  const createNoTrustRes = await invokeContractTx(
    sdk,
    rpcServer,
    buyer.keypair,
    contractId,
    'create_mandate',
    [
      sdk.Address.fromString(buyer.publicKey).toScVal(),
      sdk.xdr.ScVal.scvBytes(merchantIdBuf),
      sdk.xdr.ScVal.scvBytes(noTrustInv.invoiceKeyBuf),
      sdk.xdr.ScVal.scvBytes(noTrustInv.invoiceDigestBuf),
      sdk.Address.fromString(assetContractId).toScVal(),
      sdk.nativeToScVal(settlementAmount, { type: 'i128' }),
      sdk.nativeToScVal(BigInt(expiresAt), { type: 'u64' }),
    ],
    { label: 'SEC-01c create_mandate (recipient-notrust)' },
  );
  const noTrustMandateIdBuf = Buffer.from(createNoTrustRes.value);
  const noTrustMandateIdHex = noTrustMandateIdBuf.toString('hex');
  const buyerBalBeforeNoTrust = await getSacBalance(sdk, rpcServer, buyer.publicKey, assetContractId, buyer.publicKey);

  const settleNoTrustAttempt = await invokeContractTx(
    sdk,
    rpcServer,
    buyer.keypair,
    contractId,
    'settle_mandate',
    [sdk.xdr.ScVal.scvBytes(noTrustMandateIdBuf), sdk.Address.fromString(recipientNoTrust.publicKey).toScVal()],
    { expectError: true, label: 'SEC-01c settle_mandate (missing trustline)' },
  );
  assertCondition(!settleNoTrustAttempt.ok, 'Settlement to account without trustline MUST fail');

  const [noTrustMandateAfter, noTrustIndexAfter, noTrustReceiptAfter, buyerBalAfterNoTrust] =
    await Promise.all([
      simulateReadOnly(sdk, rpcServer, buyer.publicKey, contractId, 'get_mandate', [
        sdk.xdr.ScVal.scvBytes(noTrustMandateIdBuf),
      ]),
      simulateReadOnly(sdk, rpcServer, buyer.publicKey, contractId, 'get_invoice_index', [
        sdk.Address.fromString(buyer.publicKey).toScVal(),
        sdk.xdr.ScVal.scvBytes(merchantIdBuf),
        sdk.xdr.ScVal.scvBytes(noTrustInv.invoiceKeyBuf),
      ]),
      simulateReadOnly(sdk, rpcServer, buyer.publicKey, contractId, 'get_receipt', [
        sdk.xdr.ScVal.scvBytes(noTrustMandateIdBuf),
      ]),
      getSacBalance(sdk, rpcServer, buyer.publicKey, assetContractId, buyer.publicKey),
    ]);
  assertCondition(noTrustMandateAfter.ok && Number(noTrustMandateAfter.value.status) === 1, 'Mandate must stay Active (1)');
  assertCondition(noTrustIndexAfter.ok && noTrustIndexAfter.jsonValue.settled_mandate == null, 'InvoiceIndex.settled_mandate must stay null');
  assertCondition(noTrustIndexAfter.jsonValue.active_mandate === noTrustMandateIdHex, 'InvoiceIndex.active_mandate must remain locked');
  assertCondition(!noTrustReceiptAfter.ok, 'get_receipt must fail after rolled-back settlement');
  assertCondition(buyerBalAfterNoTrust === buyerBalBeforeNoTrust, 'Buyer balance must be unchanged after missing-trustline rollback');

  // --------------------------------------------------------------------------
  // SEC-01d: Rotate to recipient-v2, prove RouteStale (#5), cancel, reissue rev 2, settle
  // --------------------------------------------------------------------------
  console.log('==> [SEC-01d] Rotating to recipient-v2, proving RouteStale (#5), cancelling, reissuing rev 2, and settling...');
  const proposeV2Res = await invokeContractTx(
    sdk,
    rpcServer,
    merchantAdmin.keypair,
    contractId,
    'propose_route',
    [
      sdk.xdr.ScVal.scvBytes(merchantIdBuf),
      sdk.Address.fromString(recipientV2.publicKey).toScVal(),
      sdk.nativeToScVal(2n, { type: 'u64' }),
    ],
    { label: 'SEC-01d propose_route (recipient-v2, nonce=2)' },
  );
  const approveV2Res = await invokeContractTx(
    sdk,
    rpcServer,
    issuer.keypair,
    contractId,
    'approve_route',
    [sdk.xdr.ScVal.scvBytes(merchantIdBuf), sdk.nativeToScVal(2n, { type: 'u64' })],
    { label: 'SEC-01d approve_route (v3 -> recipient-v2)' },
  );
  assertCondition(approveV2Res.value.route_version === 3, 'Expected route_version == 3');

  const staleAttempt = await invokeContractTx(
    sdk,
    rpcServer,
    buyer.keypair,
    contractId,
    'settle_mandate',
    [sdk.xdr.ScVal.scvBytes(noTrustMandateIdBuf), sdk.xdr.ScVal.scvVoid()],
    { expectError: true, label: 'SEC-01d settle stale v2 mandate' },
  );
  assertCondition(!staleAttempt.ok, 'Stale mandate settlement must fail');
  assertCondition(
    staleAttempt.classification?.contractErrorCode === 5 &&
      staleAttempt.classification?.routeSealVariant === 'RouteStale',
    `Expected RouteStale (#5), got ${JSON.stringify(staleAttempt.classification)}`,
  );

  const cancelStaleRes = await invokeContractTx(
    sdk,
    rpcServer,
    buyer.keypair,
    contractId,
    'cancel_mandate',
    [sdk.xdr.ScVal.scvBytes(noTrustMandateIdBuf)],
    { label: 'SEC-01d cancel_mandate (stale v2)' },
  );
  assertCondition(Number(cancelStaleRes.value.status) === 3, 'Cancelled mandate status must be 3');

  const reissueInv = computeInvoiceCommitments({
    network: TESTNET_PASSPHRASE,
    contractId,
    assetContractId,
    buyer: buyer.publicKey,
    recipient: recipientV2.publicKey,
    merchantIdHex,
    supplierInvoiceId: `INV-SEC01-NOTRUST-${runId}`, // SAME invoice_key!
    amountAtomic: settlementAmount.toString(),
    routeVersion: 3,
    expiresAt,
  });
  assertCondition(reissueInv.invoiceKeyHex === noTrustInv.invoiceKeyHex, 'Reissued invoice_key must match original');
  assertCondition(reissueInv.invoiceDigestHex !== noTrustInv.invoiceDigestHex, 'Reissued invoice_digest must differ');

  const createRev2Res = await invokeContractTx(
    sdk,
    rpcServer,
    buyer.keypair,
    contractId,
    'create_mandate',
    [
      sdk.Address.fromString(buyer.publicKey).toScVal(),
      sdk.xdr.ScVal.scvBytes(merchantIdBuf),
      sdk.xdr.ScVal.scvBytes(reissueInv.invoiceKeyBuf),
      sdk.xdr.ScVal.scvBytes(reissueInv.invoiceDigestBuf),
      sdk.Address.fromString(assetContractId).toScVal(),
      sdk.nativeToScVal(settlementAmount, { type: 'i128' }),
      sdk.nativeToScVal(BigInt(expiresAt), { type: 'u64' }),
    ],
    { label: 'SEC-01d create_mandate (reissue revision=2)' },
  );
  const rev2MandateIdBuf = Buffer.from(createRev2Res.value);
  const rev2MandateIdHex = rev2MandateIdBuf.toString('hex');
  assertCondition(rev2MandateIdHex !== noTrustMandateIdHex, 'Reissued mandate_id must differ from cancelled rev 1');

  const rev2IndexBeforeSettle = await simulateReadOnly(sdk, rpcServer, buyer.publicKey, contractId, 'get_invoice_index', [
    sdk.Address.fromString(buyer.publicKey).toScVal(),
    sdk.xdr.ScVal.scvBytes(merchantIdBuf),
    sdk.xdr.ScVal.scvBytes(reissueInv.invoiceKeyBuf),
  ]);
  assertCondition(Number(rev2IndexBeforeSettle.value.revision) === 2, 'Expected InvoiceIndex.revision == 2');

  const buyerBalBeforeRev2 = await getSacBalance(sdk, rpcServer, buyer.publicKey, assetContractId, buyer.publicKey);
  const v2BalBeforeRev2 = await getSacBalance(sdk, rpcServer, buyer.publicKey, assetContractId, recipientV2.publicKey);

  const settleRev2Res = await invokeContractTx(
    sdk,
    rpcServer,
    buyer.keypair,
    contractId,
    'settle_mandate',
    [sdk.xdr.ScVal.scvBytes(rev2MandateIdBuf), sdk.Address.fromString(recipientV2.publicKey).toScVal()],
    { label: 'SEC-01d settle_mandate (reissued revision=2 -> recipient-v2)' },
  );

  const buyerBalAfterRev2 = await getSacBalance(sdk, rpcServer, buyer.publicKey, assetContractId, buyer.publicKey);
  const v2BalAfterRev2 = await getSacBalance(sdk, rpcServer, buyer.publicKey, assetContractId, recipientV2.publicKey);
  assertCondition(buyerBalAfterRev2 === buyerBalBeforeRev2 - settlementAmount, 'Buyer rev2 balance delta mismatch');
  assertCondition(v2BalAfterRev2 === v2BalBeforeRev2 + settlementAmount, 'recipient-v2 balance delta mismatch');

  // --------------------------------------------------------------------------
  // SEC-02: Competing Settlement Transactions (T-21)
  // --------------------------------------------------------------------------
  console.log('==> [SEC-02] Testing competing settlement transactions (same-sequence + sequential-nonce)...');
  const raceInv = computeInvoiceCommitments({
    network: TESTNET_PASSPHRASE,
    contractId,
    assetContractId,
    buyer: buyer.publicKey,
    recipient: recipientV2.publicKey,
    merchantIdHex,
    supplierInvoiceId: `INV-SEC02-RACE-${runId}`,
    amountAtomic: settlementAmount.toString(),
    routeVersion: 3,
    expiresAt,
  });
  const createRaceRes = await invokeContractTx(
    sdk,
    rpcServer,
    buyer.keypair,
    contractId,
    'create_mandate',
    [
      sdk.Address.fromString(buyer.publicKey).toScVal(),
      sdk.xdr.ScVal.scvBytes(merchantIdBuf),
      sdk.xdr.ScVal.scvBytes(raceInv.invoiceKeyBuf),
      sdk.xdr.ScVal.scvBytes(raceInv.invoiceDigestBuf),
      sdk.Address.fromString(assetContractId).toScVal(),
      sdk.nativeToScVal(settlementAmount, { type: 'i128' }),
      sdk.nativeToScVal(BigInt(expiresAt), { type: 'u64' }),
    ],
    { label: 'SEC-02 create_mandate (race target)' },
  );
  const raceMandateIdBuf = Buffer.from(createRaceRes.value);
  const raceMandateIdHex = raceMandateIdBuf.toString('hex');

  const buyerBalBeforeRace = await getSacBalance(sdk, rpcServer, buyer.publicKey, assetContractId, buyer.publicKey);
  const v2BalBeforeRace = await getSacBalance(sdk, rpcServer, buyer.publicKey, assetContractId, recipientV2.publicKey);

  // Part A: Same-sequence contention (two distinct tx hashes sharing identical sequence number)
  const buyerAcctSnap = await rpcServer.getAccount(buyer.publicKey);
  const baseSeq = buyerAcctSnap.sequenceNumber();
  const contract = new sdk.Contract(contractId);

  const txARaw = new sdk.TransactionBuilder(new sdk.Account(buyer.publicKey, baseSeq), {
    fee: String(Number(sdk.BASE_FEE) + 100),
    networkPassphrase: TESTNET_PASSPHRASE,
  })
    .addOperation(
      contract.call(
        'settle_mandate',
        sdk.xdr.ScVal.scvBytes(raceMandateIdBuf),
        sdk.Address.fromString(recipientV2.publicKey).toScVal(),
      ),
    )
    .setTimeout(60)
    .build();

  const txBRaw = new sdk.TransactionBuilder(new sdk.Account(buyer.publicKey, baseSeq), {
    fee: String(Number(sdk.BASE_FEE) + 1100),
    networkPassphrase: TESTNET_PASSPHRASE,
  })
    .addOperation(
      contract.call(
        'settle_mandate',
        sdk.xdr.ScVal.scvBytes(raceMandateIdBuf),
        sdk.Address.fromString(recipientV2.publicKey).toScVal(),
      ),
    )
    .setTimeout(60)
    .build();

  const [simA, simB] = await Promise.all([
    rpcServer.simulateTransaction(txARaw),
    rpcServer.simulateTransaction(txBRaw),
  ]);
  assertCondition(!sdk.rpc.Api.isSimulationError(simA), `SEC-02 txA sim failed: ${simA.error}`);
  assertCondition(!sdk.rpc.Api.isSimulationError(simB), `SEC-02 txB sim failed: ${simB.error}`);

  const preparedA = sdk.rpc.assembleTransaction(txARaw, simA).build();
  const preparedB = sdk.rpc.assembleTransaction(txBRaw, simB).build();
  preparedA.sign(buyer.keypair);
  preparedB.sign(buyer.keypair);

  assertCondition(
    Buffer.from(preparedA.hash()).toString('hex') !== Buffer.from(preparedB.hash()).toString('hex'),
    'SEC-02 competing transactions must have distinct hashes',
  );

  const [sendA, sendB] = await Promise.all([
    rpcServer.sendTransaction(preparedA),
    rpcServer.sendTransaction(preparedB),
  ]);

  async function resolveCompetingTx(tag, sendResp) {
    if (sendResp.status === 'PENDING' || sendResp.status === 'DUPLICATE') {
      const polled = await rpcServer.pollTransaction(sendResp.hash, { attempts: 30 });
      return {
        tag,
        txHash: sendResp.hash,
        sendStatus: sendResp.status,
        finalStatus: polled.status,
        ledger: polled.ledger ?? null,
        errorResultType: polled.status === sdk.rpc.Api.GetTransactionStatus.FAILED
          ? polled.resultXdr?.result?.type || 'FAILED'
          : null,
      };
    }
    return {
      tag,
      txHash: sendResp.hash,
      sendStatus: sendResp.status,
      finalStatus: 'REJECTED_AT_SUBMISSION',
      ledger: null,
      errorResultType: sendResp.errorResult?.result?.type || sendResp.status,
    };
  }

  const [outcomeA, outcomeB] = await Promise.all([
    resolveCompetingTx('txA', sendA),
    resolveCompetingTx('txB', sendB),
  ]);

  const winners = [outcomeA, outcomeB].filter(
    (o) => o.finalStatus === sdk.rpc.Api.GetTransactionStatus.SUCCESS,
  );
  const losers = [outcomeA, outcomeB].filter(
    (o) => o.finalStatus !== sdk.rpc.Api.GetTransactionStatus.SUCCESS,
  );
  assertCondition(
    winners.length === 1 && losers.length === 1,
    `SEC-02 same-sequence contention must yield exactly 1 winner and 1 loser; got A=${JSON.stringify(outcomeA)} B=${JSON.stringify(outcomeB)}`,
  );

  // Part B: Sequential-nonce back-to-back submission against already-settled mandate
  const sequentialRetry = await invokeContractTx(
    sdk,
    rpcServer,
    buyer.keypair,
    contractId,
    'settle_mandate',
    [sdk.xdr.ScVal.scvBytes(raceMandateIdBuf), sdk.Address.fromString(recipientV2.publicKey).toScVal()],
    { expectError: true, label: 'SEC-02 sequential-nonce second settle_mandate' },
  );
  assertCondition(!sequentialRetry.ok, 'SEC-02 sequential-nonce retry must be rejected');
  assertCondition(
    sequentialRetry.classification?.contractErrorCode === 10 &&
      sequentialRetry.classification?.routeSealVariant === 'MandateTerminal',
    `Expected MandateTerminal (#10), got ${JSON.stringify(sequentialRetry.classification)}`,
  );

  const [buyerBalAfterRace, v2BalAfterRace, raceReceiptRes] = await Promise.all([
    getSacBalance(sdk, rpcServer, buyer.publicKey, assetContractId, buyer.publicKey),
    getSacBalance(sdk, rpcServer, buyer.publicKey, assetContractId, recipientV2.publicKey),
    simulateReadOnly(sdk, rpcServer, buyer.publicKey, contractId, 'get_receipt', [
      sdk.xdr.ScVal.scvBytes(raceMandateIdBuf),
    ]),
  ]);
  assertCondition(buyerBalAfterRace === buyerBalBeforeRace - settlementAmount, 'SEC-02 buyer must be debited exactly once');
  assertCondition(v2BalAfterRace === v2BalBeforeRace + settlementAmount, 'SEC-02 recipient-v2 must be credited exactly once');
  assertCondition(raceReceiptRes.ok, 'SEC-02 SettlementReceipt must exist');
  assertCondition(
    Number(raceReceiptRes.value.settled_ledger) === winners[0].ledger,
    'SEC-02 receipt settled_ledger must match winning tx ledger',
  );

  // --------------------------------------------------------------------------
  // SEC-09: Persistent Storage TTL & Archival Continuity (DEC-05)
  // --------------------------------------------------------------------------
  console.log('==> [SEC-09] Inspecting live persistent storage TTLs via rpc.getLedgerEntries...');
  const ttlKeySpecs = [
    {
      name: 'settledMandate',
      tier: 'critical',
      key: buildDataKeyLedgerKey(
        sdk,
        contractId,
        sdk.xdr.ScVal.scvVec([
          sdk.xdr.ScVal.scvSymbol('Mandate'),
          sdk.xdr.ScVal.scvBytes(v1MandateIdBuf),
        ]),
      ),
    },
    {
      name: 'settledInvoiceIndex',
      tier: 'critical',
      key: buildDataKeyLedgerKey(
        sdk,
        contractId,
        sdk.xdr.ScVal.scvVec([
          sdk.xdr.ScVal.scvSymbol('InvoiceIndex'),
          sdk.Address.fromString(buyer.publicKey).toScVal(),
          sdk.xdr.ScVal.scvBytes(merchantIdBuf),
          sdk.xdr.ScVal.scvBytes(v1Inv.invoiceKeyBuf),
        ]),
      ),
    },
    {
      name: 'settlementReceipt',
      tier: 'critical',
      key: buildDataKeyLedgerKey(
        sdk,
        contractId,
        sdk.xdr.ScVal.scvVec([
          sdk.xdr.ScVal.scvSymbol('Receipt'),
          sdk.xdr.ScVal.scvBytes(v1MandateIdBuf),
        ]),
      ),
    },
    {
      name: 'merchant',
      tier: 'standard',
      key: buildDataKeyLedgerKey(
        sdk,
        contractId,
        sdk.xdr.ScVal.scvVec([
          sdk.xdr.ScVal.scvSymbol('Merchant'),
          sdk.xdr.ScVal.scvBytes(merchantIdBuf),
        ]),
      ),
    },
    {
      name: 'contractInstance',
      tier: 'standard',
      key: buildDataKeyLedgerKey(sdk, contractId, sdk.xdr.ScVal.scvLedgerKeyContractInstance()),
    },
  ];

  const ttlEntries = {};
  for (const spec of ttlKeySpecs) {
    const resp = await rpcServer.getLedgerEntries(spec.key);
    const entry = resp.entries && resp.entries[0];
    assertCondition(Boolean(entry), `SEC-09 missing persistent ledger entry: ${spec.name}`);
    const latestLedger = resp.latestLedger;
    const liveUntilLedgerSeq = entry.liveUntilLedgerSeq;
    const remainingLedgers = liveUntilLedgerSeq - latestLedger;
    ttlEntries[spec.name] = {
      tier: spec.tier,
      latestLedger,
      liveUntilLedgerSeq,
      remainingLedgers,
      approxRemainingDays: Number((remainingLedgers / DAY_IN_LEDGERS).toFixed(2)),
    };
  }

  // Verify DEC-05 critical tier exceeds standard tier (or meets >= 120d floor)
  for (const criticalName of ['settledMandate', 'settledInvoiceIndex', 'settlementReceipt']) {
    assertCondition(
      ttlEntries[criticalName].remainingLedgers >= ttlEntries.merchant.remainingLedgers,
      `SEC-09 critical entry ${criticalName} remainingLedgers (${ttlEntries[criticalName].remainingLedgers}) should be >= standard merchant (${ttlEntries.merchant.remainingLedgers})`,
    );
  }

  // --------------------------------------------------------------------------
  // Write Non-Secret Evidence Artifact
  // --------------------------------------------------------------------------
  const evidence = {
    schemaVersion: 1,
    runId,
    verifiedAt: new Date().toISOString(),
    network: {
      passphrase: preflight.network.passphrase,
      rpcUrl: opts.rpcUrl,
      horizonUrl: opts.horizonUrl,
      sdkVersion: sdkMeta.version,
    },
    deployment: {
      contractId,
      assetContractId,
      assetCode,
      assetIssuer,
      wasmHash: manifest.wasmHash,
    },
    offlineInvoiceVectorParity: vectorParity,
    sec04: {
      passed: true,
      protocolVersion: preflight.versionInfo.protocolVersion,
      rpcVersion: preflight.versionInfo.version,
      captiveCoreVersion: preflight.versionInfo.captiveCoreVersion,
      health: preflight.health,
      config: configRes.jsonValue,
      schemaVersion: Number(schemaRes.value),
      assetDecimals: Number(decimalsRes.value),
      merchantId: merchantIdHex,
      txHashes: {
        proposeMerchant: proposeMerchantRes.txHash,
        acceptMerchant: acceptMerchantRes.txHash,
        createMandateV1: createV1Res.txHash,
        settleMandateV1: settleV1Res.txHash,
      },
      ledgers: {
        proposeMerchant: proposeMerchantRes.ledger,
        acceptMerchant: acceptMerchantRes.ledger,
        createMandateV1: createV1Res.ledger,
        settleMandateV1: settleV1Res.ledger,
      },
    },
    sec01: {
      passed: true,
      trustlinePreflight: {
        buyer: buyerTrust,
        recipientV1: v1Trust,
        recipientV2: v2Trust,
        recipientNoTrust: noTrustInfo,
      },
      happyPathV1: {
        mandateId: v1MandateIdHex,
        invoiceKey: v1Inv.invoiceKeyHex,
        invoiceDigest: v1Inv.invoiceDigestHex,
        amountAtomic: settlementAmount.toString(),
        createTxHash: createV1Res.txHash,
        settleTxHash: settleV1Res.txHash,
        settledLedger: settleV1Res.ledger,
        balances: {
          buyerBefore: buyerBalBeforeV1.toString(),
          buyerAfterCreate: buyerBalAfterCreateV1.toString(),
          buyerAfterSettle: buyerBalAfterV1.toString(),
          recipientV1Before: v1BalBefore.toString(),
          recipientV1After: v1BalAfter.toString(),
        },
        receipt: v1ReceiptRes.jsonValue,
        invoiceIndex: v1IndexRes.jsonValue,
        mandateSettledEvent: {
          matchedCount: matchingSettledEvents.length,
          eventId: matchingSettledEvents[0].id,
          ledger: matchingSettledEvents[0].ledger,
          txHash: matchingSettledEvents[0].txHash,
        },
      },
      tamperedExpectedRecipientT14: {
        mandateId: t14MandateIdBuf.toString('hex'),
        createTxHash: createT14Res.txHash,
        cancelCleanupTxHash: cancelT14Res.txHash,
        expectedError: 'RouteUnauthorized (#6)',
        observed: {
          phase: tamperedAttempt.phase,
          classification: tamperedAttempt.classification,
        },
        balancesUnchanged: {
          buyerBefore: buyerBalBeforeT14.toString(),
          buyerAfter: buyerBalAfterT14.toString(),
          attackerBefore: attackerBalBeforeT14.toString(),
          attackerAfter: attackerBalAfterT14.toString(),
        },
      },
      missingTrustlineAtomicRollback: {
        proposeRouteTxHash: proposeNoTrustRes.txHash,
        approveRouteTxHash: approveNoTrustRes.txHash,
        createMandateTxHash: createNoTrustRes.txHash,
        mandateId: noTrustMandateIdHex,
        observedFailure: {
          phase: settleNoTrustAttempt.phase,
          error: settleNoTrustAttempt.error,
          classification: settleNoTrustAttempt.classification,
          diagnosticEvents: settleNoTrustAttempt.diagnosticEvents,
        },
        atomicRollbackProof: {
          mandateStatusRemainsActive: Number(noTrustMandateAfter.value.status) === 1,
          invoiceIndexSettledMandateIsNull: noTrustIndexAfter.jsonValue.settled_mandate == null,
          invoiceIndexActiveMandatePreserved: noTrustIndexAfter.jsonValue.active_mandate === noTrustMandateIdHex,
          getReceiptRejected: !noTrustReceiptAfter.ok,
          getReceiptError: noTrustReceiptAfter.classification,
          buyerBalanceBefore: buyerBalBeforeNoTrust.toString(),
          buyerBalanceAfter: buyerBalAfterNoTrust.toString(),
        },
      },
      routeRotationStaleCancelReissueV2: {
        proposeRouteV2TxHash: proposeV2Res.txHash,
        approveRouteV2TxHash: approveV2Res.txHash,
        newRouteVersion: 3,
        staleSettlementAttempt: {
          phase: staleAttempt.phase,
          classification: staleAttempt.classification,
        },
        cancelStaleTxHash: cancelStaleRes.txHash,
        reissueMandateId: rev2MandateIdHex,
        reissueRevision: 2,
        reissueCreateTxHash: createRev2Res.txHash,
        reissueSettleTxHash: settleRev2Res.txHash,
        reissueSettledLedger: settleRev2Res.ledger,
        balances: {
          buyerBefore: buyerBalBeforeRev2.toString(),
          buyerAfter: buyerBalAfterRev2.toString(),
          recipientV2Before: v2BalBeforeRev2.toString(),
          recipientV2After: v2BalAfterRev2.toString(),
        },
      },
    },
    sec02: {
      passed: true,
      mandateId: raceMandateIdHex,
      createTxHash: createRaceRes.txHash,
      sameSequenceContention: {
        sharedAccountSequence: baseSeq,
        txA: outcomeA,
        txB: outcomeB,
        winnerTxHash: winners[0].txHash,
        winnerLedger: winners[0].ledger,
        loserRejection: losers[0],
      },
      sequentialNonceContention: {
        phase: sequentialRetry.phase,
        classification: sequentialRetry.classification,
      },
      singleTransferAndReceiptProof: {
        buyerBefore: buyerBalBeforeRace.toString(),
        buyerAfter: buyerBalAfterRace.toString(),
        recipientV2Before: v2BalBeforeRace.toString(),
        recipientV2After: v2BalAfterRace.toString(),
        receiptSettledLedger: Number(raceReceiptRes.value.settled_ledger),
      },
    },
    sec09: {
      passed: true,
      inspectedMandateId: v1MandateIdHex,
      entries: ttlEntries,
      criticalExceedsOrMatchesStandard:
        ttlEntries.settledMandate.remainingLedgers >= ttlEntries.merchant.remainingLedgers &&
        ttlEntries.settledInvoiceIndex.remainingLedgers >= ttlEntries.merchant.remainingLedgers &&
        ttlEntries.settlementReceipt.remainingLedgers >= ttlEntries.merchant.remainingLedgers,
      archivalLimitation:
        'Public Stellar Testnet (~180-day persistent max_ttl) cannot accelerate ledger sequence to trigger live TTL expiration/archival; archived-entry restoration (T-29) is verified in local Soroban test environments and retained as a documented live-Testnet limitation.',
    },
    summary: {
      allPassed: true,
      suites: {
        SEC_04: 'PASS',
        SEC_01: 'PASS',
        SEC_02: 'PASS',
        SEC_09: 'PASS',
      },
    },
  };

  assertNoSecretsInObject(evidence, 'deployments/testnet-evidence.json');
  fs.mkdirSync(path.dirname(opts.evidenceFile), { recursive: true });
  fs.writeFileSync(opts.evidenceFile, JSON.stringify(evidence, null, 2) + '\n', 'utf8');

  console.log(JSON.stringify(evidence.summary, null, 2));
  console.log(
    `[OK] All live Testnet security verification suites passed. Non-secret evidence written to ${path.relative(REPO_ROOT, opts.evidenceFile)}.`,
  );
}

async function main() {
  const rawArgs = process.argv.slice(2);
  const opts = parseArgs(rawArgs);

  // Enforce Hard Testnet-Only Guard immediately before any RPC call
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
  const horizonServer = new sdk.Horizon.Server(opts.horizonUrl);

  if (opts.dryRun) {
    await runDryRun(sdkMeta, rpcServer, opts);
  } else if (opts.checkOnly) {
    await runCheckOnly(sdk, sdkMeta, rpcServer, opts);
  } else if (opts.confirmTestnet) {
    await runLiveSuite(sdk, sdkMeta, rpcServer, horizonServer, opts);
  }
}

main().catch((err) => {
  console.error(`[FAIL] ${err?.message || err}`);
  process.exit(1);
});

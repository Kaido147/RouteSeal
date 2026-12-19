import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

export const REPO_ROOT = path.resolve(__dirname, "..");
export const IDENTITIES_PATH = path.join(REPO_ROOT, ".stellar", "testnet-identities.json");

export const TESTNET_PASSPHRASE = "Test SDF Network ; September 2015";
export const DEFAULT_RPC_URL = "https://soroban-testnet.stellar.org";
export const DEFAULT_HORIZON_URL = "https://horizon-testnet.stellar.org";
export const DEFAULT_FRIENDBOT_URL = "https://friendbot.stellar.org/";

export const ASSET_CODE = "RSDEMO";
export const ASSET_DECIMALS = 7;
export const ASSET_LABEL = "RSDEMO (Demo Token — Not USDC)";

export const MAX_SEED_MINT_AMOUNT = "10000.0000000";
export const DEFAULT_BUYER_MINT_AMOUNT = "1000.0000000";
export const DEFAULT_TRUSTLINE_LIMIT = "100000.0000000";

export const DISPOSABLE_ROLES = [
  {
    name: "routeseal-issuer",
    description: "Mock trusted identity issuer for __constructor",
    trustline: false,
  },
  {
    name: "routeseal-asset-issuer",
    description: "Classic RSDEMO asset issuer",
    trustline: false,
  },
  {
    name: "routeseal-merchant-admin",
    description: "Supplier admin for accept_merchant & propose_route",
    trustline: false,
  },
  {
    name: "routeseal-recipient-v1",
    description: "Initial supplier payout G... account (gets RSDEMO trustline)",
    trustline: true,
  },
  {
    name: "routeseal-recipient-v2",
    description: "Rotated supplier payout G... account (gets RSDEMO trustline)",
    trustline: true,
  },
  {
    name: "routeseal-recipient-notrust",
    description: "Deliberately NO RSDEMO trustline (SEC-01 / T-22 rollback test)",
    trustline: false,
  },
  {
    name: "routeseal-buyer",
    description: "Buyer G... account (gets RSDEMO trustline + bounded RSDEMO balance)",
    trustline: true,
  },
  {
    name: "routeseal-attacker",
    description: "Attacker G... account for T-14 negative test",
    trustline: false,
  },
];

const FORBIDDEN_MAINNET_PATTERNS = [
  "mainnet",
  "pubnet",
  "horizon.stellar.org",
  "mainnet.sorobanrpc",
  "public global stellar network",
];

/**
 * Hard Testnet-only guard. Throws loudly if passphrase is not exact Stellar Testnet
 * or if any supplied URL references Mainnet/Pubnet endpoints.
 */
export function assertTestnetOnly({
  passphrase = TESTNET_PASSPHRASE,
  rpcUrl = DEFAULT_RPC_URL,
  horizonUrl = DEFAULT_HORIZON_URL,
  friendbotUrl = DEFAULT_FRIENDBOT_URL,
} = {}) {
  if (passphrase !== TESTNET_PASSPHRASE) {
    throw new Error(
      `TESTNET GUARD VIOLATION: Refusing non-Testnet passphrase "${String(passphrase)}". Expected "${TESTNET_PASSPHRASE}".`
    );
  }

  const urlsToCheck = [
    ["rpcUrl", rpcUrl],
    ["horizonUrl", horizonUrl],
    ["friendbotUrl", friendbotUrl],
  ];

  for (const [label, rawUrl] of urlsToCheck) {
    if (rawUrl === undefined || rawUrl === null) continue;
    const urlStr = String(rawUrl).trim();
    if (!urlStr) {
      throw new Error(`TESTNET GUARD VIOLATION: ${label} must not be empty.`);
    }
    const lower = urlStr.toLowerCase();
    for (const pattern of FORBIDDEN_MAINNET_PATTERNS) {
      if (lower.includes(pattern)) {
        throw new Error(
          `TESTNET GUARD VIOLATION: ${label} ("${urlStr}") matches forbidden Mainnet/Pubnet pattern "${pattern}".`
        );
      }
    }
  }
}

/**
 * Parses a positive Stellar decimal amount (up to 7 decimal places) into stroops (BigInt).
 */
export function parseAmountToStroops(amountStr) {
  if (typeof amountStr !== "string" && typeof amountStr !== "number") {
    throw new Error(`Invalid amount type: ${typeof amountStr}`);
  }
  const trimmed = String(amountStr).trim();
  const match = /^(\d+)(?:\.(\d{1,7}))?$/.exec(trimmed);
  if (!match) {
    throw new Error(
      `Invalid amount "${trimmed}": must be a positive decimal with at most 7 fractional digits.`
    );
  }
  const whole = BigInt(match[1]);
  const frac = (match[2] ?? "").padEnd(7, "0");
  return whole * 10_000_000n + BigInt(frac);
}

/**
 * Formats stroops (BigInt) back to a canonical 7-decimal Stellar amount string.
 */
export function formatStroops(stroops) {
  const whole = stroops / 10_000_000n;
  const frac = (stroops % 10_000_000n).toString().padStart(7, "0");
  return `${whole}.${frac}`;
}

/**
 * Validates that amountStr is > 0 and <= maxStr (using exact 7-decimal stroop math).
 * Returns the canonical 7-decimal string.
 */
export function assertBoundedAmount(amountStr, maxStr = MAX_SEED_MINT_AMOUNT) {
  const amountStroops = parseAmountToStroops(amountStr);
  const maxStroops = parseAmountToStroops(maxStr);

  if (amountStroops <= 0n) {
    throw new Error(`Amount "${amountStr}" must be greater than zero.`);
  }
  if (amountStroops > maxStroops) {
    throw new Error(
      `Amount "${amountStr}" exceeds maximum allowed Testnet seed cap of ${maxStr} ${ASSET_CODE}.`
    );
  }
  return formatStroops(amountStroops);
}

/**
 * Loads disposable Testnet identities from .stellar/testnet-identities.json if present.
 * Returns null if the file does not exist.
 */
export function loadIdentities(filePath = IDENTITIES_PATH) {
  if (!fs.existsSync(filePath)) {
    return null;
  }
  const raw = fs.readFileSync(filePath, "utf8");
  return JSON.parse(raw);
}

/**
 * Saves disposable Testnet identities to .stellar/testnet-identities.json (gitignored).
 */
export function saveIdentities(data, filePath = IDENTITIES_PATH) {
  const dir = path.dirname(filePath);
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(filePath, JSON.stringify(data, null, 2) + "\n", {
    encoding: "utf8",
    mode: 0o600,
  });
}

const STELLAR_SECRET_RE = /^S[A-Z2-7]{55}$/;
const SECRET_KEY_NAME_RE = /secret|seed|private/i;

/**
 * Recursively redacts secret keys and secret-named fields before logging or returning diagnostics.
 */
export function redactSecrets(value) {
  if (value === null || value === undefined) return value;
  if (typeof value === "string") {
    return STELLAR_SECRET_RE.test(value.trim()) ? "[REDACTED]" : value;
  }
  if (Array.isArray(value)) {
    return value.map((item) => redactSecrets(item));
  }
  if (typeof value === "object") {
    const out = {};
    for (const [k, v] of Object.entries(value)) {
      if (SECRET_KEY_NAME_RE.test(k)) {
        out[k] = "[REDACTED]";
      } else {
        out[k] = redactSecrets(v);
      }
    }
    return out;
  }
  return value;
}

import { createRequire } from "node:module";
import {
  ASSET_CODE,
  ASSET_DECIMALS,
  ASSET_LABEL,
  DEFAULT_BUYER_MINT_AMOUNT,
  DEFAULT_FRIENDBOT_URL,
  DEFAULT_HORIZON_URL,
  DEFAULT_RPC_URL,
  DEFAULT_TRUSTLINE_LIMIT,
  DISPOSABLE_ROLES,
  IDENTITIES_PATH,
  MAX_SEED_MINT_AMOUNT,
  TESTNET_PASSPHRASE,
  assertBoundedAmount,
  assertTestnetOnly,
  formatStroops,
  loadIdentities,
  parseAmountToStroops,
  redactSecrets,
  saveIdentities,
} from "./testnet-config.mjs";

function loadStellarSdk() {
  const require = createRequire(new URL("../web/package.json", import.meta.url));
  return require("@stellar/stellar-sdk");
}

function printUsage() {
  console.log(`RouteSeal Testnet Seed & RSDEMO Preparation Tool

Usage:
  node scripts/testnet-seed.mjs [options]

Options:
  --dry-run                Validate guards and print planned steps (no writes, no network)
  --check-only             Query Testnet RPC health/network and local identity status (read-only)
  --confirm-testnet        Required safety latch for live Testnet mutations
  --buyer-amount <amount>  Bounded RSDEMO amount for routeseal-buyer (default: ${DEFAULT_BUYER_MINT_AMOUNT}, max: ${MAX_SEED_MINT_AMOUNT})
  --rpc-url <url>          Testnet Soroban RPC URL (default: ${DEFAULT_RPC_URL})
  --horizon-url <url>      Testnet Horizon URL (default: ${DEFAULT_HORIZON_URL})
  --friendbot-url <url>    Testnet Friendbot URL (default: ${DEFAULT_FRIENDBOT_URL})
  --passphrase <str>       Network passphrase (must be "${TESTNET_PASSPHRASE}")
  -h, --help               Show this help message
`);
}

function parseArgs(argv) {
  const opts = {
    dryRun: false,
    checkOnly: false,
    confirmTestnet: false,
    buyerAmount: DEFAULT_BUYER_MINT_AMOUNT,
    rpcUrl: DEFAULT_RPC_URL,
    horizonUrl: DEFAULT_HORIZON_URL,
    friendbotUrl: DEFAULT_FRIENDBOT_URL,
    passphrase: TESTNET_PASSPHRASE,
    help: false,
  };

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    switch (arg) {
      case "--dry-run":
        opts.dryRun = true;
        break;
      case "--check-only":
        opts.checkOnly = true;
        break;
      case "--confirm-testnet":
        opts.confirmTestnet = true;
        break;
      case "--buyer-amount":
        opts.buyerAmount = argv[++i];
        break;
      case "--rpc-url":
        opts.rpcUrl = argv[++i];
        break;
      case "--horizon-url":
        opts.horizonUrl = argv[++i];
        break;
      case "--friendbot-url":
        opts.friendbotUrl = argv[++i];
        break;
      case "--passphrase":
        opts.passphrase = argv[++i];
        break;
      case "-h":
      case "--help":
        opts.help = true;
        break;
      default:
        throw new Error(`Unknown argument: ${arg}`);
    }
  }

  if (opts.dryRun && opts.checkOnly) {
    throw new Error("--dry-run and --check-only are mutually exclusive.");
  }

  return opts;
}

function runDryRun(opts, boundedBuyerAmount) {
  const trustlineTargets = DISPOSABLE_ROLES.filter((r) => r.trustline).map((r) => r.name);
  const excludedTargets = DISPOSABLE_ROLES.filter((r) => !r.trustline).map((r) => r.name);

  console.log("=== RouteSeal Testnet Seed (DRY RUN) ===");
  console.log(`Network Guard : PASS (${opts.passphrase})`);
  console.log(`RPC URL       : ${opts.rpcUrl}`);
  console.log(`Horizon URL   : ${opts.horizonUrl}`);
  console.log(`Friendbot URL : ${opts.friendbotUrl}`);
  console.log(`Asset         : ${ASSET_CODE} | "${ASSET_LABEL}" | decimals=${ASSET_DECIMALS}`);
  console.log(`Trustline Cap : ${DEFAULT_TRUSTLINE_LIMIT} ${ASSET_CODE}`);
  console.log(`Buyer Mint    : ${boundedBuyerAmount} ${ASSET_CODE} (max cap: ${MAX_SEED_MINT_AMOUNT})`);
  console.log(`Identity File : ${IDENTITIES_PATH} (NOT written in dry-run)`);
  console.log("");
  console.log("Planned Disposable Roles (8):");
  for (const role of DISPOSABLE_ROLES) {
    console.log(`  - ${role.name}: ${role.description}`);
  }
  console.log("");
  console.log("Planned Friendbot Funding Steps:");
  console.log(`  - Fund all ${DISPOSABLE_ROLES.length} disposable accounts if not yet funded on Testnet.`);
  console.log("");
  console.log("Planned RSDEMO Trustlines:");
  console.log(`  - Establish trustline on: ${trustlineTargets.join(", ")}`);
  console.log(
    `  - Explicitly EXCLUDED: routeseal-recipient-notrust (SEC-01 / T-22 rollback test), plus non-receiving roles (${excludedTargets.filter((n) => n !== "routeseal-recipient-notrust").join(", ")})`
  );
  console.log("");
  console.log("Planned Bounded RSDEMO Mint:");
  console.log(
    `  - Payment from routeseal-asset-issuer -> routeseal-buyer: up to ${boundedBuyerAmount} ${ASSET_CODE}`
  );
  console.log("");
  console.log("Dry run complete. No files written and no Testnet transactions submitted.");
}

function findAssetBalance(account, assetCode, assetIssuer) {
  const balances = account?.balances ?? [];
  return balances.find(
    (b) =>
      b.asset_type !== "native" &&
      b.asset_code === assetCode &&
      b.asset_issuer === assetIssuer
  );
}

function findNativeBalance(account) {
  const balances = account?.balances ?? [];
  return balances.find((b) => b.asset_type === "native");
}

async function runCheckOnly(opts, boundedBuyerAmount) {
  const StellarSdk = loadStellarSdk();
  const rpcServer = new StellarSdk.rpc.Server(opts.rpcUrl);
  const horizonServer = new StellarSdk.Horizon.Server(opts.horizonUrl);

  console.log("=== RouteSeal Testnet Seed (CHECK ONLY - READ ONLY) ===");
  console.log(`Network Guard : PASS (${opts.passphrase})`);
  console.log(`Target Buyer  : ${boundedBuyerAmount} ${ASSET_CODE} (max cap: ${MAX_SEED_MINT_AMOUNT})`);

  const [health, network] = await Promise.all([
    rpcServer.getHealth(),
    rpcServer.getNetwork(),
  ]);

  if (network.passphrase !== TESTNET_PASSPHRASE) {
    throw new Error(
      `RPC getNetwork returned unexpected passphrase: "${network.passphrase}"`
    );
  }

  console.log(`RPC Health    : ${health.status} (latestLedger=${health.latestLedger ?? "n/a"})`);
  console.log(
    `RPC Network   : passphrase="${network.passphrase}", protocolVersion=${network.protocolVersion}`
  );

  const identities = loadIdentities();
  if (!identities) {
    console.log(`Identity File : NOT FOUND (${IDENTITIES_PATH})`);
    console.log("Check-only complete. No local identities exist yet; no mutations performed.");
    return;
  }

  console.log(`Identity File : FOUND (${IDENTITIES_PATH})`);
  const assetIssuerPub = identities.roles?.["routeseal-asset-issuer"]?.publicKey ?? null;

  for (const role of DISPOSABLE_ROLES) {
    const entry = identities.roles?.[role.name];
    if (!entry?.publicKey) {
      console.log(`  - ${role.name}: MISSING in local identity file`);
      continue;
    }

    try {
      const account = await horizonServer.loadAccount(entry.publicKey);
      const xlm = findNativeBalance(account)?.balance ?? "0";
      const rsdemo = assetIssuerPub
        ? findAssetBalance(account, ASSET_CODE, assetIssuerPub)
        : null;
      const trustInfo = rsdemo
        ? `trustline=YES (balance=${rsdemo.balance}, limit=${rsdemo.limit})`
        : "trustline=NO";
      console.log(`  - ${role.name} (${entry.publicKey}): FUNDED (XLM=${xlm}, ${trustInfo})`);
    } catch (err) {
      const status = err?.response?.status;
      if (status === 404) {
        console.log(`  - ${role.name} (${entry.publicKey}): UNFUNDED (404 on Horizon)`);
      } else {
        throw err;
      }
    }
  }

  console.log("Check-only complete. No mutations performed.");
}

async function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function fundViaFriendbot(friendbotUrl, publicKey, horizonServer) {
  try {
    await horizonServer.loadAccount(publicKey);
    return { fundedNow: false };
  } catch (err) {
    if (err?.response?.status !== 404) throw err;
  }

  const base = friendbotUrl.endsWith("/") ? friendbotUrl : `${friendbotUrl}/`;
  const url = `${base}?addr=${encodeURIComponent(publicKey)}`;

  let lastErr;
  for (let attempt = 1; attempt <= 3; attempt++) {
    try {
      const res = await fetch(url);
      if (res.ok) {
        const body = await res.json().catch(() => ({}));
        return { fundedNow: true, txHash: body.hash ?? null };
      }
      const text = await res.text();
      lastErr = new Error(`Friendbot HTTP ${res.status}: ${text}`);
    } catch (err) {
      lastErr = err;
    }
    if (attempt < 3) {
      await sleep(1000 * attempt);
    }
  }
  throw lastErr;
}

async function submitHorizonTx(horizonServer, sourceKeypair, operations, passphrase, StellarSdk) {
  const sourceAccount = await horizonServer.loadAccount(sourceKeypair.publicKey());
  const baseFee = await horizonServer.fetchBaseFee();
  const builder = new StellarSdk.TransactionBuilder(sourceAccount, {
    fee: String(Math.max(Number(baseFee), 100)),
    networkPassphrase: passphrase,
  });
  for (const op of operations) {
    builder.addOperation(op);
  }
  const tx = builder.setTimeout(60).build();
  tx.sign(sourceKeypair);
  const result = await horizonServer.submitTransaction(tx);
  return result.hash;
}

async function runLiveSeed(opts, boundedBuyerAmount) {
  if (!opts.confirmTestnet) {
    throw new Error(
      "Safety latch: live Testnet mutations require --confirm-testnet (or use --dry-run / --check-only)."
    );
  }

  const StellarSdk = loadStellarSdk();
  const horizonServer = new StellarSdk.Horizon.Server(opts.horizonUrl);

  console.log("=== RouteSeal Testnet Seed (LIVE TESTNET) ===");
  console.log(`Network Guard : PASS (${opts.passphrase})`);

  let identities = loadIdentities();
  if (!identities) {
    identities = {
      network: "testnet",
      passphrase: TESTNET_PASSPHRASE,
      asset: {
        code: ASSET_CODE,
        label: ASSET_LABEL,
        decimals: ASSET_DECIMALS,
      },
      roles: {},
    };
  }
  identities.roles = identities.roles ?? {};

  let createdCount = 0;
  for (const role of DISPOSABLE_ROLES) {
    if (!identities.roles[role.name]?.publicKey || !identities.roles[role.name]?.secretKey) {
      const kp = StellarSdk.Keypair.random();
      identities.roles[role.name] = {
        publicKey: kp.publicKey(),
        secretKey: kp.secret(),
        description: role.description,
      };
      createdCount++;
    }
  }
  saveIdentities(identities);
  console.log(
    `Identities    : ${DISPOSABLE_ROLES.length} roles ready (${createdCount} newly generated) at ${IDENTITIES_PATH}`
  );

  for (const role of DISPOSABLE_ROLES) {
    const pub = identities.roles[role.name].publicKey;
    const res = await fundViaFriendbot(opts.friendbotUrl, pub, horizonServer);
    if (res.fundedNow) {
      console.log(`  [FUNDED]  ${role.name} (${pub}) tx=${res.txHash ?? "ok"}`);
    } else {
      console.log(`  [EXISTS]  ${role.name} (${pub})`);
    }
  }

  const assetIssuerPub = identities.roles["routeseal-asset-issuer"].publicKey;
  const assetIssuerKp = StellarSdk.Keypair.fromSecret(
    identities.roles["routeseal-asset-issuer"].secretKey
  );
  const rsdemoAsset = new StellarSdk.Asset(ASSET_CODE, assetIssuerPub);

  for (const role of DISPOSABLE_ROLES) {
    if (!role.trustline) {
      if (role.name === "routeseal-recipient-notrust") {
        console.log(
          `  [SKIP-TL] ${role.name} (${identities.roles[role.name].publicKey}) deliberately excluded`
        );
      }
      continue;
    }

    const entry = identities.roles[role.name];
    const account = await horizonServer.loadAccount(entry.publicKey);
    const existing = findAssetBalance(account, ASSET_CODE, assetIssuerPub);
    if (existing) {
      console.log(`  [TL-OK]   ${role.name} (${entry.publicKey}) limit=${existing.limit}`);
      continue;
    }

    const kp = StellarSdk.Keypair.fromSecret(entry.secretKey);
    const txHash = await submitHorizonTx(
      horizonServer,
      kp,
      [
        StellarSdk.Operation.changeTrust({
          asset: rsdemoAsset,
          limit: DEFAULT_TRUSTLINE_LIMIT,
        }),
      ],
      opts.passphrase,
      StellarSdk
    );
    console.log(`  [TL-SET]  ${role.name} (${entry.publicKey}) tx=${txHash}`);
  }

  const buyerPub = identities.roles["routeseal-buyer"].publicKey;
  const buyerAccountBefore = await horizonServer.loadAccount(buyerPub);
  const currentBalanceStr =
    findAssetBalance(buyerAccountBefore, ASSET_CODE, assetIssuerPub)?.balance ?? "0.0000000";
  const currentStroops = parseAmountToStroops(currentBalanceStr);
  const targetStroops = parseAmountToStroops(boundedBuyerAmount);

  if (currentStroops < targetStroops) {
    const deltaStr = formatStroops(targetStroops - currentStroops);
    const txHash = await submitHorizonTx(
      horizonServer,
      assetIssuerKp,
      [
        StellarSdk.Operation.payment({
          destination: buyerPub,
          asset: rsdemoAsset,
          amount: deltaStr,
        }),
      ],
      opts.passphrase,
      StellarSdk
    );
    console.log(`  [MINT]    +${deltaStr} ${ASSET_CODE} -> routeseal-buyer (${buyerPub}) tx=${txHash}`);
  } else {
    console.log(
      `  [MINT-OK] routeseal-buyer (${buyerPub}) already holds ${currentBalanceStr} ${ASSET_CODE} >= ${boundedBuyerAmount}`
    );
  }

  const buyerAccountAfter = await horizonServer.loadAccount(buyerPub);
  const finalBalance =
    findAssetBalance(buyerAccountAfter, ASSET_CODE, assetIssuerPub)?.balance ?? "0.0000000";
  if (!/^\d+\.\d{7}$/.test(finalBalance)) {
    throw new Error(`Unexpected classic asset precision for ${ASSET_CODE}: "${finalBalance}"`);
  }

  console.log("");
  console.log(`Verified ${ASSET_CODE} precision: 7 decimals (buyer balance=${finalBalance})`);
  console.log("Live Testnet seed complete.");
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  if (opts.help) {
    printUsage();
    return;
  }

  assertTestnetOnly({
    passphrase: opts.passphrase,
    rpcUrl: opts.rpcUrl,
    horizonUrl: opts.horizonUrl,
    friendbotUrl: opts.friendbotUrl,
  });

  const boundedBuyerAmount = assertBoundedAmount(opts.buyerAmount, MAX_SEED_MINT_AMOUNT);

  if (opts.dryRun) {
    runDryRun(opts, boundedBuyerAmount);
    return;
  }

  if (opts.checkOnly) {
    await runCheckOnly(opts, boundedBuyerAmount);
    return;
  }

  await runLiveSeed(opts, boundedBuyerAmount);
}

main().catch((err) => {
  const safeMsg = redactSecrets(err?.message ?? String(err));
  console.error(`[ERROR] ${safeMsg}`);
  process.exit(1);
});

import {
  Account,
  Address,
  Asset,
  BASE_FEE,
  Contract,
  Horizon,
  Operation,
  StrKey,
  Transaction,
  TransactionBuilder,
  rpc,
  type xdr,
} from '@stellar/stellar-sdk';
import {
  DEFAULT_TESTNET_CONFIG,
  assertTestnetConfig,
  type RouteSealAppConfig,
} from '../config.ts';
import { createRouteSealError, mapRouteSealError } from '../errors/index.ts';
import type {
  ContractConfig,
  InvoiceIndex,
  Mandate,
  Merchant,
  PendingMerchantRegistration,
  RouteProposal,
  SettlementReceipt,
  TxSubmissionResult,
} from '../types.ts';
import { assertWalletNetworkMatches, type WalletAdapter } from '../wallet/index.ts';
import {
  addressToScVal,
  bytes32HexToScVal,
  decodeBytes32Hex,
  decodeContractConfig,
  decodeI128String,
  decodeMandate,
  decodeMerchant,
  decodeOptionalInvoiceIndex,
  decodeOptionalPendingMerchantRegistration,
  decodeOptionalRouteProposal,
  decodeRouteProposal,
  decodeSettlementReceipt,
  decodeU32,
  i128ToScVal,
  optionAddressToScVal,
  u64ToScVal,
} from './scval.ts';

/** Standard all-zero Ed25519 StrKey used strictly for read-only Soroban simulations (no signature). */
export const SIMULATION_SOURCE_ACCOUNT =
  'GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHF';

const DEFAULT_TX_TIMEOUT_SECS = 60;
const DEFAULT_POLL_ATTEMPTS = 30;
const DEFAULT_POLL_INTERVAL_MS = 1500;

export interface RpcClientLike {
  getAccount(address: string): Promise<Account>;
  getHealth(): Promise<rpc.Api.GetHealthResponse>;
  simulateTransaction(
    tx: Transaction,
  ): Promise<rpc.Api.SimulateTransactionResponse>;
  sendTransaction(tx: Transaction): Promise<rpc.Api.SendTransactionResponse>;
  getTransaction(hash: string): Promise<rpc.Api.GetTransactionResponse>;
}

export interface HorizonAccountBalanceLike {
  asset_type: string;
  asset_code?: string;
  asset_issuer?: string;
  balance: string;
  limit?: string;
  is_authorized?: boolean;
}

export interface HorizonAccountLike {
  balances: HorizonAccountBalanceLike[];
}

export interface HorizonClientLike {
  loadAccount(accountId: string): Promise<HorizonAccountLike>;
}

export interface SacBalanceResult {
  balanceAtomic: string;
  hasTrustline: boolean;
}

export interface TrustlineStatus {
  accountExists: boolean;
  hasTrustline: boolean;
  isAuthorized: boolean;
  balance: string | null;
  limit: string | null;
}

export interface NetworkHealthStatus {
  status: string;
  latestLedger: number;
  oldestLedger: number;
  ledgerRetentionWindow: number;
}

export interface ProposeMerchantParams {
  signerAddress: string;
  merchantId: string;
  admin: string;
  initialRecipient: string;
  identityDigest: string;
}

export interface AcceptMerchantParams {
  signerAddress: string;
  merchantId: string;
}

export interface ProposeRouteParams {
  signerAddress: string;
  merchantId: string;
  proposedRecipient: string;
  proposalNonce: string | bigint | number;
}

export interface ApproveRouteParams {
  signerAddress: string;
  merchantId: string;
  proposalNonce: string | bigint | number;
}

export interface RevokeMerchantParams {
  signerAddress: string;
  merchantId: string;
}

export interface CreateMandateParams {
  signerAddress: string;
  buyer?: string;
  merchantId: string;
  invoiceKey: string;
  invoiceDigest: string;
  asset?: string;
  amountAtomic: string | bigint;
  expiresAt: number;
}

export interface CancelMandateParams {
  signerAddress: string;
  mandateId: string;
}

export interface ExpireMandateParams {
  signerAddress: string;
  mandateId: string;
}

export interface BuildChangeTrustOptions {
  limit?: string;
  fee?: string;
  timeoutSeconds?: number;
}

export interface RouteSealClientOptions {
  config?: RouteSealAppConfig;
  rpcServer?: RpcClientLike;
  horizonServer?: HorizonClientLike;
  wallet?: WalletAdapter | null;
  txTimeoutSeconds?: number;
  pollAttempts?: number;
  pollIntervalMs?: number;
  sleep?: (ms: number) => Promise<void>;
}

function defaultSleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function assertValidSignerAccount(address: string, label = 'signerAddress'): string {
  if (typeof address !== 'string' || !StrKey.isValidEd25519PublicKey(address)) {
    throw createRouteSealError({
      layer: 'validation',
      prdCode: 'ERR_NOT_AUTHORIZED',
      title: 'Invalid Signer Account',
      message: `${label} must be a valid Stellar Testnet account public key (G...).`,
      recommendedAction: 'Connect a valid Stellar Testnet wallet account and retry.',
      technicalDetails: `Invalid ${label}: "${String(address)}"`,
    });
  }
  return address;
}

function isHorizonNotFoundError(err: unknown): boolean {
  if (typeof err !== 'object' || err === null) {
    return false;
  }
  const rec = err as Record<string, unknown>;
  if (rec.name === 'NotFoundError') return true;
  const response = rec.response as Record<string, unknown> | undefined;
  if (response?.status === 404) return true;
  if (rec.status === 404) return true;
  return false;
}

function isSimulationErrorResponse(
  sim: rpc.Api.SimulateTransactionResponse,
): sim is rpc.Api.SimulateTransactionErrorResponse {
  return (
    rpc.Api.isSimulationError(sim) ||
    ('error' in sim && typeof (sim as { error?: unknown }).error === 'string' && (sim as { error: string }).error.length > 0)
  );
}

function isSimulationRestoreResponse(
  sim: rpc.Api.SimulateTransactionResponse,
): sim is rpc.Api.SimulateTransactionRestoreResponse {
  return (
    rpc.Api.isSimulationRestore(sim) ||
    ('restorePreamble' in sim && Boolean((sim as { restorePreamble?: unknown }).restorePreamble))
  );
}

/**
 * Typed Stellar/Soroban Testnet client for RouteSeal.
 *
 * - Read-only queries run walletless via Soroban RPC simulation and Horizon.
 * - Mutating operations enforce Testnet passphrase + wallet signer verification,
 *   simulate and assemble footprints/auth trees, request a single wallet signature,
 *   submit ONCE without auto-retrying financial transactions, and poll to final status.
 */
export class RouteSealClient {
  readonly config: RouteSealAppConfig;
  private readonly rpcServer: RpcClientLike;
  private readonly horizonServer: HorizonClientLike;
  private wallet: WalletAdapter | null;
  private readonly txTimeoutSeconds: number;
  private readonly pollAttempts: number;
  private readonly pollIntervalMs: number;
  private readonly sleepFn: (ms: number) => Promise<void>;

  constructor(options: RouteSealClientOptions = {}) {
    const config = options.config ?? DEFAULT_TESTNET_CONFIG;
    assertTestnetConfig(config);
    this.config = config;
    this.rpcServer =
      options.rpcServer ?? new rpc.Server(config.rpcUrl, { allowHttp: false });
    this.horizonServer =
      options.horizonServer ?? new Horizon.Server(config.horizonUrl, { allowHttp: false });
    this.wallet = options.wallet ?? null;
    this.txTimeoutSeconds = options.txTimeoutSeconds ?? DEFAULT_TX_TIMEOUT_SECS;
    this.pollAttempts = options.pollAttempts ?? DEFAULT_POLL_ATTEMPTS;
    this.pollIntervalMs = options.pollIntervalMs ?? DEFAULT_POLL_INTERVAL_MS;
    this.sleepFn = options.sleep ?? defaultSleep;
  }

  setWallet(wallet: WalletAdapter | null): void {
    this.wallet = wallet;
  }

  // --- Read-Only Queries (No Wallet Required) ---

  async getConfig(): Promise<ContractConfig> {
    const retval = await this.simulateReadOnly(this.config.contractId, 'get_config', []);
    return decodeContractConfig(retval);
  }

  async schemaVersion(): Promise<number> {
    const retval = await this.simulateReadOnly(this.config.contractId, 'schema_version', []);
    return decodeU32(retval, 'schema_version');
  }

  async getPendingMerchant(merchantId: string): Promise<PendingMerchantRegistration | null> {
    const retval = await this.simulateReadOnly(this.config.contractId, 'get_pending_merchant', [
      bytes32HexToScVal(merchantId, 'merchantId'),
    ]);
    return decodeOptionalPendingMerchantRegistration(retval);
  }

  async getMerchant(merchantId: string): Promise<Merchant | null> {
    try {
      const retval = await this.simulateReadOnly(this.config.contractId, 'get_merchant', [
        bytes32HexToScVal(merchantId, 'merchantId'),
      ]);
      return decodeMerchant(retval);
    } catch (err) {
      const mapped = mapRouteSealError(err, { method: 'get_merchant' });
      if (mapped.layer === 'contract-error' && mapped.contractErrorCode === 2) {
        return null;
      }
      throw createRouteSealError(mapped);
    }
  }

  async getRouteProposal(merchantId: string): Promise<RouteProposal | null> {
    const retval = await this.simulateReadOnly(this.config.contractId, 'get_route_proposal', [
      bytes32HexToScVal(merchantId, 'merchantId'),
    ]);
    return decodeOptionalRouteProposal(retval);
  }

  async getMandate(mandateId: string): Promise<Mandate | null> {
    try {
      const retval = await this.simulateReadOnly(this.config.contractId, 'get_mandate', [
        bytes32HexToScVal(mandateId, 'mandateId'),
      ]);
      return decodeMandate(retval);
    } catch (err) {
      const mapped = mapRouteSealError(err, { method: 'get_mandate' });
      if (mapped.layer === 'contract-error' && mapped.contractErrorCode === 7) {
        return null;
      }
      throw createRouteSealError(mapped);
    }
  }

  async getInvoiceIndex(
    buyer: string,
    merchantId: string,
    invoiceKey: string,
  ): Promise<InvoiceIndex | null> {
    const retval = await this.simulateReadOnly(this.config.contractId, 'get_invoice_index', [
      addressToScVal(buyer, 'buyer'),
      bytes32HexToScVal(merchantId, 'merchantId'),
      bytes32HexToScVal(invoiceKey, 'invoiceKey'),
    ]);
    return decodeOptionalInvoiceIndex(retval);
  }

  async getReceipt(mandateId: string): Promise<SettlementReceipt | null> {
    try {
      const retval = await this.simulateReadOnly(this.config.contractId, 'get_receipt', [
        bytes32HexToScVal(mandateId, 'mandateId'),
      ]);
      return decodeSettlementReceipt(retval);
    } catch (err) {
      const mapped = mapRouteSealError(err, { method: 'get_receipt' });
      if (mapped.layer === 'contract-error' && mapped.contractErrorCode === 7) {
        return null;
      }
      throw createRouteSealError(mapped);
    }
  }

  /**
   * Queries `decimals()` from the configured Testnet asset contract (SAC).
   * When `verifyAgainstConfig` is true (default), throws a structured blocking error
   * if on-chain decimals differ from `config.allowedAssetDecimals` (T-30).
   */
  async getAssetDecimals(opts?: { verifyAgainstConfig?: boolean }): Promise<number> {
    const retval = await this.simulateReadOnly(
      this.config.allowedAssetContractId,
      'decimals',
      [],
      true,
    );
    const onChainDecimals = decodeU32(retval, 'decimals');
    if (onChainDecimals > 18) {
      throw createRouteSealError({
        layer: 'validation',
        prdCode: 'ERR_ASSET_DECIMALS_MISMATCH',
        title: 'Unsupported Token Precision',
        message: `On-chain asset reported unsupported precision (${onChainDecimals} decimals).`,
        recommendedAction: 'Verify the configured Testnet asset contract before proceeding.',
        technicalDetails: `onChainDecimals=${onChainDecimals}`,
      });
    }

    const shouldVerify = opts?.verifyAgainstConfig ?? true;
    if (shouldVerify && onChainDecimals !== this.config.allowedAssetDecimals) {
      throw createRouteSealError({
        layer: 'validation',
        prdCode: 'ERR_ASSET_DECIMALS_MISMATCH',
        title: 'Asset Precision Mismatch Blocked',
        message: `On-chain asset precision (${onChainDecimals}) does not match configured precision (${this.config.allowedAssetDecimals}). Signing is blocked to prevent amount scaling errors.`,
        recommendedAction:
          'Stop and verify the Testnet asset contract configuration before creating or settling mandates.',
        technicalDetails: `Expected decimals=${this.config.allowedAssetDecimals}, on-chain decimals=${onChainDecimals} for ${this.config.allowedAssetContractId}`,
      });
    }

    return onChainDecimals;
  }

  /**
   * Queries the SEP-41 / Classic SAC `balance(holderAddress)`.
   * Handles Classic SAC `Error(Contract, #13)` (missing trustline) as `{ balanceAtomic: '0', hasTrustline: false }`.
   */
  async getSacBalance(holderAddress: string): Promise<SacBalanceResult> {
    try {
      const retval = await this.simulateReadOnly(
        this.config.allowedAssetContractId,
        'balance',
        [addressToScVal(holderAddress, 'holderAddress')],
        true,
      );
      const balanceAtomic = decodeI128String(retval, 'balance');
      return {
        balanceAtomic,
        hasTrustline: true,
      };
    } catch (err) {
      const mapped = mapRouteSealError(err, {
        method: 'balance',
        isSacCall: true,
        sacContractId: this.config.allowedAssetContractId,
      });
      if (
        mapped.layer === 'sac-transfer' &&
        (mapped.contractErrorCode === 13 ||
          /missing\s+trustline|no\s+trustline|trustline|Error\(\s*Contract\s*,\s*#?13\s*\)/i.test(
            mapped.technicalDetails ?? '',
          ))
      ) {
        return {
          balanceAtomic: '0',
          hasTrustline: false,
        };
      }
      throw createRouteSealError(mapped);
    }
  }

  /**
   * Checks whether a classic Testnet account (`G...`) exists and holds an authorized
   * trustline to the configured `RSDEMO` classic asset via Horizon (DEC-08).
   */
  async checkTrustline(accountId: string): Promise<TrustlineStatus> {
    assertValidSignerAccount(accountId, 'accountId');
    try {
      const account = await this.horizonServer.loadAccount(accountId);
      const entry = account.balances.find(
        (b) =>
          b.asset_type !== 'native' &&
          b.asset_code === this.config.allowedAssetCode &&
          b.asset_issuer === this.config.allowedAssetIssuer,
      );
      if (!entry) {
        return {
          accountExists: true,
          hasTrustline: false,
          isAuthorized: false,
          balance: null,
          limit: null,
        };
      }
      return {
        accountExists: true,
        hasTrustline: true,
        isAuthorized: entry.is_authorized ?? true,
        balance: entry.balance,
        limit: entry.limit ?? null,
      };
    } catch (err) {
      if (isHorizonNotFoundError(err)) {
        return {
          accountExists: false,
          hasTrustline: false,
          isAuthorized: false,
          balance: null,
          limit: null,
        };
      }
      throw createRouteSealError(mapRouteSealError(err));
    }
  }

  async getNetworkHealth(): Promise<NetworkHealthStatus> {
    try {
      const health = await this.rpcServer.getHealth();
      return {
        status: health.status,
        latestLedger: health.latestLedger,
        oldestLedger: health.oldestLedger,
        ledgerRetentionWindow: health.ledgerRetentionWindow,
      };
    } catch (err) {
      throw createRouteSealError(mapRouteSealError(err));
    }
  }

  // --- Wallet-Signed Mutating Contract Methods ---

  async proposeMerchant(params: ProposeMerchantParams): Promise<TxSubmissionResult<void>> {
    return this.invokeAndSubmit(
      params.signerAddress,
      'propose_merchant',
      [
        bytes32HexToScVal(params.merchantId, 'merchantId'),
        addressToScVal(params.admin, 'admin'),
        addressToScVal(params.initialRecipient, 'initialRecipient'),
        bytes32HexToScVal(params.identityDigest, 'identityDigest'),
      ],
      () => undefined,
    );
  }

  async acceptMerchant(params: AcceptMerchantParams): Promise<TxSubmissionResult<Merchant>> {
    return this.invokeAndSubmit(
      params.signerAddress,
      'accept_merchant',
      [bytes32HexToScVal(params.merchantId, 'merchantId')],
      (retval) => decodeMerchant(this.requireReturnVal(retval, 'accept_merchant')),
    );
  }

  async proposeRoute(params: ProposeRouteParams): Promise<TxSubmissionResult<RouteProposal>> {
    return this.invokeAndSubmit(
      params.signerAddress,
      'propose_route',
      [
        bytes32HexToScVal(params.merchantId, 'merchantId'),
        addressToScVal(params.proposedRecipient, 'proposedRecipient'),
        u64ToScVal(params.proposalNonce, 'proposalNonce'),
      ],
      (retval) => decodeRouteProposal(this.requireReturnVal(retval, 'propose_route')),
    );
  }

  async approveRoute(params: ApproveRouteParams): Promise<TxSubmissionResult<Merchant>> {
    return this.invokeAndSubmit(
      params.signerAddress,
      'approve_route',
      [
        bytes32HexToScVal(params.merchantId, 'merchantId'),
        u64ToScVal(params.proposalNonce, 'proposalNonce'),
      ],
      (retval) => decodeMerchant(this.requireReturnVal(retval, 'approve_route')),
    );
  }

  async revokeMerchant(params: RevokeMerchantParams): Promise<TxSubmissionResult<void>> {
    return this.invokeAndSubmit(
      params.signerAddress,
      'revoke_merchant',
      [bytes32HexToScVal(params.merchantId, 'merchantId')],
      () => undefined,
    );
  }

  async createMandate(params: CreateMandateParams): Promise<TxSubmissionResult<string>> {
    const buyer = params.buyer ?? params.signerAddress;
    if (buyer !== params.signerAddress) {
      throw createRouteSealError({
        layer: 'wallet',
        prdCode: 'ERR_NOT_AUTHORIZED',
        title: 'Buyer Signer Mismatch',
        message: 'Connected wallet does not match the required buyer account for this mandate.',
        recommendedAction: `Switch your Freighter / Varial wallet to ${buyer} on Stellar Testnet and retry.`,
        technicalDetails: `create_mandate signerAddress=${params.signerAddress} does not match buyer=${buyer}`,
      });
    }

    // T-30: block mandate creation if on-chain token decimals mismatch configured decimals
    await this.getAssetDecimals({ verifyAgainstConfig: true });

    const asset = params.asset ?? this.config.allowedAssetContractId;

    return this.invokeAndSubmit(
      params.signerAddress,
      'create_mandate',
      [
        addressToScVal(buyer, 'buyer'),
        bytes32HexToScVal(params.merchantId, 'merchantId'),
        bytes32HexToScVal(params.invoiceKey, 'invoiceKey'),
        bytes32HexToScVal(params.invoiceDigest, 'invoiceDigest'),
        addressToScVal(asset, 'asset'),
        i128ToScVal(params.amountAtomic, 'amountAtomic'),
        u64ToScVal(params.expiresAt, 'expiresAt'),
      ],
      (retval) => decodeBytes32Hex(this.requireReturnVal(retval, 'create_mandate'), 'mandateId'),
    );
  }

  async cancelMandate(params: CancelMandateParams): Promise<TxSubmissionResult<Mandate>> {
    return this.invokeAndSubmit(
      params.signerAddress,
      'cancel_mandate',
      [bytes32HexToScVal(params.mandateId, 'mandateId')],
      (retval) => decodeMandate(this.requireReturnVal(retval, 'cancel_mandate')),
    );
  }

  async expireMandate(params: ExpireMandateParams): Promise<TxSubmissionResult<Mandate>> {
    return this.invokeAndSubmit(
      params.signerAddress,
      'expire_mandate',
      [bytes32HexToScVal(params.mandateId, 'mandateId')],
      (retval) => decodeMandate(this.requireReturnVal(retval, 'expire_mandate')),
    );
  }

  /**
   * Executes atomic buyer-authorized mandate settlement (`settle_mandate`).
   * Passes `expected_recipient: Option<Address>` for defense-in-depth / SG-01 on-chain assertion;
   * actual transfer destination is always immutable on-chain `mandate.recipient` (DEC-02).
   * Never auto-retries submission after requesting a signature.
   */
  async settleMandate(
    signerAddress: string,
    mandateId: string,
    expectedRecipient: string | null,
  ): Promise<TxSubmissionResult<SettlementReceipt>> {
    // T-30: block settlement if on-chain token decimals mismatch configured decimals
    await this.getAssetDecimals({ verifyAgainstConfig: true });

    return this.invokeAndSubmit(
      signerAddress,
      'settle_mandate',
      [
        bytes32HexToScVal(mandateId, 'mandateId'),
        optionAddressToScVal(expectedRecipient, 'expectedRecipient'),
      ],
      (retval) => decodeSettlementReceipt(this.requireReturnVal(retval, 'settle_mandate')),
    );
  }

  /**
   * Builds an unsigned Stellar Testnet `changeTrust` transaction for 1-click
   * supplier/buyer `RSDEMO` trustline setup (DEC-08).
   */
  async buildChangeTrustTx(
    accountId: string,
    opts?: BuildChangeTrustOptions,
  ): Promise<Transaction> {
    assertTestnetConfig(this.config);
    assertValidSignerAccount(accountId, 'accountId');
    try {
      const sourceAccount = await this.rpcServer.getAccount(accountId);
      const asset = new Asset(this.config.allowedAssetCode, this.config.allowedAssetIssuer);
      return new TransactionBuilder(sourceAccount, {
        fee: opts?.fee ?? BASE_FEE,
        networkPassphrase: this.config.networkPassphrase,
      })
        .addOperation(
          Operation.changeTrust({
            asset,
            ...(opts?.limit !== undefined ? { limit: opts.limit } : {}),
          }),
        )
        .setTimeout(opts?.timeoutSeconds ?? this.txTimeoutSeconds)
        .build();
    } catch (err) {
      throw createRouteSealError(mapRouteSealError(err));
    }
  }

  /**
   * Signs and submits a Testnet `changeTrust` transaction for `RSDEMO` (submitted once).
   */
  async submitChangeTrust(
    signerAddress: string,
    opts?: BuildChangeTrustOptions,
  ): Promise<TxSubmissionResult<void>> {
    assertValidSignerAccount(signerAddress);
    const wallet = await this.assertWalletReadyForSigner(signerAddress);
    const tx = await this.buildChangeTrustTx(signerAddress, opts);
    return this.signSubmitAndPollOnce(wallet, signerAddress, tx, 'change_trust', () => undefined);
  }

  // --- Internal Helpers ---

  private requireReturnVal(retval: xdr.ScVal | undefined, method: string): xdr.ScVal {
    if (!retval) {
      throw createRouteSealError({
        layer: 'rpc-storage',
        prdCode: 'ERR_STORAGE_UNAVAILABLE',
        title: 'Missing Contract Return Value',
        message: `Stellar Testnet RPC did not include a return value for ${method}.`,
        recommendedAction: 'Inspect the transaction on Stellar Expert and refresh state.',
        technicalDetails: `Missing ScVal returnValue for ${method}`,
      });
    }
    return retval;
  }

  private async simulateReadOnly(
    contractId: string,
    method: string,
    args: xdr.ScVal[],
    isSacCall = false,
  ): Promise<xdr.ScVal> {
    assertTestnetConfig(this.config);
    const contract = new Contract(contractId);
    const dummyAccount = new Account(SIMULATION_SOURCE_ACCOUNT, '0');
    const tx = new TransactionBuilder(dummyAccount, {
      fee: BASE_FEE,
      networkPassphrase: this.config.networkPassphrase,
    })
      .addOperation(contract.call(method, ...args))
      .setTimeout(30)
      .build();

    let sim: rpc.Api.SimulateTransactionResponse;
    try {
      sim = await this.rpcServer.simulateTransaction(tx);
    } catch (err) {
      throw createRouteSealError(
        mapRouteSealError(err, {
          method,
          isSacCall,
          sacContractId: this.config.allowedAssetContractId,
        }),
      );
    }

    if (isSimulationErrorResponse(sim)) {
      throw createRouteSealError(
        mapRouteSealError(sim, {
          method,
          isSacCall,
          sacContractId: this.config.allowedAssetContractId,
        }),
      );
    }

    if (isSimulationRestoreResponse(sim)) {
      throw createRouteSealError(
        mapRouteSealError(
          `Archived ledger entry requires restoreFootprint before ${method} can run.`,
          { method, isSacCall, sacContractId: this.config.allowedAssetContractId },
        ),
      );
    }

    if (!sim.result?.retval) {
      throw createRouteSealError({
        layer: 'rpc-storage',
        prdCode: 'ERR_STORAGE_UNAVAILABLE',
        title: 'Empty Simulation Response',
        message: `Testnet RPC returned no data for read-only call ${method}.`,
        recommendedAction: 'Retry against Stellar Testnet RPC.',
        technicalDetails: `simulateTransaction(${method}) returned empty result.retval`,
      });
    }

    return sim.result.retval;
  }

  private async assertWalletReadyForSigner(signerAddress: string): Promise<WalletAdapter> {
    assertTestnetConfig(this.config);

    if (!this.wallet) {
      throw createRouteSealError({
        layer: 'wallet',
        prdCode: 'ERR_WALLET_UNAVAILABLE',
        title: 'Wallet Not Connected',
        message: 'Connect a Stellar Testnet wallet before signing transactions.',
        recommendedAction:
          'Connect Freighter / Varial on Stellar Testnet and retry this action.',
        technicalDetails: 'RouteSealClient has no WalletAdapter configured',
      });
    }

    // T-30: Enforce Testnet network passphrase on wallet adapter
    assertWalletNetworkMatches(this.wallet.networkPassphrase, this.config.networkPassphrase);
    if (this.wallet.checkNetwork) {
      await this.wallet.checkNetwork();
    } else if (this.wallet.getNetworkPassphrase) {
      const reported = await this.wallet.getNetworkPassphrase();
      if (reported !== null) {
        assertWalletNetworkMatches(reported, this.config.networkPassphrase);
      }
    }

    const activeAddress = await this.wallet.getAddress();
    if (activeAddress !== null && activeAddress !== signerAddress) {
      throw createRouteSealError({
        layer: 'wallet',
        prdCode: 'ERR_NOT_AUTHORIZED',
        title: 'Wallet Account Mismatch',
        message: 'Connected wallet address does not match the required signer account.',
        recommendedAction: `Switch your wallet to ${signerAddress} on Stellar Testnet and try again.`,
        technicalDetails: `activeWallet=${activeAddress}, requiredSigner=${signerAddress}`,
      });
    }

    return this.wallet;
  }

  private async invokeAndSubmit<T>(
    signerAddress: string,
    method: string,
    args: xdr.ScVal[],
    decodeReturn: (retval: xdr.ScVal | undefined) => T,
  ): Promise<TxSubmissionResult<T>> {
    assertValidSignerAccount(signerAddress);
    const wallet = await this.assertWalletReadyForSigner(signerAddress);

    let sourceAccount: Account;
    try {
      sourceAccount = await this.rpcServer.getAccount(signerAddress);
    } catch (err) {
      throw createRouteSealError(
        mapRouteSealError(err, {
          method,
          sacContractId: this.config.allowedAssetContractId,
        }),
      );
    }

    const contract = new Contract(this.config.contractId);
    const rawTx = new TransactionBuilder(sourceAccount, {
      fee: BASE_FEE,
      networkPassphrase: this.config.networkPassphrase,
    })
      .addOperation(contract.call(method, ...args))
      .setTimeout(this.txTimeoutSeconds)
      .build();

    let sim: rpc.Api.SimulateTransactionResponse;
    try {
      sim = await this.rpcServer.simulateTransaction(rawTx);
    } catch (err) {
      throw createRouteSealError(
        mapRouteSealError(err, {
          method,
          sacContractId: this.config.allowedAssetContractId,
        }),
      );
    }

    if (isSimulationErrorResponse(sim)) {
      throw createRouteSealError(
        mapRouteSealError(sim, {
          method,
          sacContractId: this.config.allowedAssetContractId,
        }),
      );
    }

    if (isSimulationRestoreResponse(sim)) {
      throw createRouteSealError(
        mapRouteSealError(
          `Archived ledger entries require restoration before submitting ${method}.`,
          { method, sacContractId: this.config.allowedAssetContractId },
        ),
      );
    }

    this.assertSimulatedAuthMatchesSigner(sim, signerAddress, method);

    const assembledTx = rpc.assembleTransaction(rawTx, sim).build();
    return this.signSubmitAndPollOnce(
      wallet,
      signerAddress,
      assembledTx,
      method,
      (finalRetval) => decodeReturn(finalRetval ?? sim.result?.retval),
    );
  }

  /**
   * Verifies that Soroban simulation did not require authorization from a different
   * role address (`Config.issuer`, `pending.admin`, `merchant.admin`, or `mandate.buyer`)
   * than the connected transaction `signerAddress`. Blocks wrong-role signing BEFORE
   * `wallet.signTransaction` is ever invoked.
   */
  private assertSimulatedAuthMatchesSigner(
    sim: rpc.Api.SimulateTransactionSuccessResponse,
    signerAddress: string,
    method: string,
  ): void {
    const authEntries = sim.result?.auth ?? [];
    for (const entry of authEntries) {
      const creds = entry?.credentials as
        | {
            type?: string;
            address?: { address?: xdr.ScAddress };
            addressV2?: { address?: xdr.ScAddress };
          }
        | undefined;
      if (!creds || creds.type === 'sorobanCredentialsSourceAccount') {
        continue;
      }

      const requiredScAddr = creds.addressV2?.address ?? creds.address?.address;
      let requiredAddress = 'unknown';
      if (requiredScAddr) {
        try {
          requiredAddress = Address.fromScAddress(requiredScAddr).toString();
        } catch {
          requiredAddress = 'unreadable-address';
        }
      }

      throw createRouteSealError({
        layer: 'wallet',
        prdCode: 'ERR_NOT_AUTHORIZED',
        title: 'Role Signer Mismatch',
        message: 'Your wallet is not authorized for this action.',
        recommendedAction:
          requiredAddress !== 'unknown' && requiredAddress !== 'unreadable-address'
            ? `Switch your Freighter / Varial wallet to the required Testnet role account (${requiredAddress}) and retry.`
            : 'Switch to the required Testnet role wallet (issuer, merchant admin, or buyer) and try again.',
        technicalDetails: `Simulated ${method} requires authorization from ${requiredAddress} (${creds.type ?? 'non-source-account'}), but connected signer is ${signerAddress}`,
      });
    }
  }

  private async signSubmitAndPollOnce<T>(
    wallet: WalletAdapter,
    signerAddress: string,
    preparedTx: Transaction,
    method: string,
    decodeReturn: (retval: xdr.ScVal | undefined) => T,
  ): Promise<TxSubmissionResult<T>> {
    assertWalletNetworkMatches(preparedTx.networkPassphrase, this.config.networkPassphrase);
    if (preparedTx.source !== signerAddress) {
      throw createRouteSealError({
        layer: 'wallet',
        prdCode: 'ERR_NOT_AUTHORIZED',
        title: 'Transaction Source Mismatch',
        message: 'Prepared transaction source account does not match the connected signer.',
        recommendedAction: 'Reload the page and retry with the required Testnet wallet.',
        technicalDetails: `tx.source=${preparedTx.source}, signerAddress=${signerAddress}`,
      });
    }

    let signedTxXdr: string;
    try {
      const signed = await wallet.signTransaction(preparedTx.toXDR(), {
        address: signerAddress,
      });
      signedTxXdr = signed.signedTxXdr;
    } catch (err) {
      throw createRouteSealError(mapRouteSealError(err, { method }));
    }

    let signedTx: Transaction;
    try {
      const parsed = TransactionBuilder.fromXDR(signedTxXdr, this.config.networkPassphrase);
      if (!(parsed instanceof Transaction)) {
        throw new Error('Expected signed Transaction envelope, received FeeBumpTransaction');
      }
      signedTx = parsed;
    } catch (err) {
      throw createRouteSealError({
        layer: 'wallet',
        prdCode: 'ERR_WALLET_UNAVAILABLE',
        title: 'Invalid Signed Transaction',
        message: 'Wallet returned a malformed or wrong-network signed transaction.',
        recommendedAction: 'Verify your wallet is on Stellar Testnet and retry.',
        technicalDetails: err instanceof Error ? err.message : String(err),
      });
    }

    // Submit ONCE — NEVER auto-retry financial transactions on error or ambiguity.
    let sendRes: rpc.Api.SendTransactionResponse;
    try {
      sendRes = await this.rpcServer.sendTransaction(signedTx);
    } catch (err) {
      throw createRouteSealError(
        mapRouteSealError(err, {
          method,
          sacContractId: this.config.allowedAssetContractId,
        }),
      );
    }

    if (sendRes.status === 'ERROR') {
      const resultCode = sendRes.errorResult?.result?.type;
      const errorDetail = resultCode
        ? `Transaction rejected by RPC (${resultCode})`
        : `Transaction rejected by RPC (hash=${sendRes.hash})`;
      throw createRouteSealError(
        mapRouteSealError(
          {
            error: errorDetail,
            events: sendRes.diagnosticEvents,
          },
          {
            method,
            sacContractId: this.config.allowedAssetContractId,
          },
        ),
      );
    }

    if (sendRes.status === 'TRY_AGAIN_LATER') {
      throw createRouteSealError({
        layer: 'rpc-storage',
        prdCode: 'ERR_STORAGE_UNAVAILABLE',
        title: 'Testnet RPC Busy',
        message:
          'Stellar Testnet RPC temporarily deferred submission. RouteSeal did not auto-retry to prevent duplicate submissions.',
        recommendedAction:
          'Refresh on-chain status first to confirm whether the transaction landed before retrying manually.',
        technicalDetails: `sendTransaction returned TRY_AGAIN_LATER (hash=${sendRes.hash})`,
      });
    }

    // PENDING or DUPLICATE -> poll getTransaction until terminal SUCCESS or FAILED
    const finalTx = await this.pollToFinalStatus(sendRes.hash, method);
    return {
      txHash: sendRes.hash,
      ledger: finalTx.ledger,
      status: 'SUCCESS',
      returnValue: decodeReturn(finalTx.returnValue),
    };
  }

  private async pollToFinalStatus(
    txHash: string,
    method: string,
  ): Promise<rpc.Api.GetSuccessfulTransactionResponse> {
    for (let attempt = 0; attempt < this.pollAttempts; attempt++) {
      let txResp: rpc.Api.GetTransactionResponse;
      try {
        txResp = await this.rpcServer.getTransaction(txHash);
      } catch (err) {
        throw createRouteSealError(
          mapRouteSealError(err, {
            method,
            sacContractId: this.config.allowedAssetContractId,
          }),
        );
      }

      if (txResp.status === rpc.Api.GetTransactionStatus.SUCCESS) {
        return txResp;
      }

      if (txResp.status === rpc.Api.GetTransactionStatus.FAILED) {
        const resultSwitch = txResp.resultXdr?.result?.type ?? 'FAILED';
        throw createRouteSealError(
          mapRouteSealError(
            {
              error: `Transaction failed on-chain (${resultSwitch}, hash=${txHash})`,
              events: txResp.diagnosticEventsXdr,
            },
            {
              method,
              sacContractId: this.config.allowedAssetContractId,
            },
          ),
        );
      }

      if (attempt + 1 < this.pollAttempts && this.pollIntervalMs > 0) {
        await this.sleepFn(this.pollIntervalMs);
      }
    }

    throw createRouteSealError({
      layer: 'rpc-storage',
      prdCode: 'ERR_STORAGE_UNAVAILABLE',
      title: 'Transaction Confirmation Timeout',
      message:
        'Timed out waiting for Stellar Testnet confirmation. Do not blindly resubmit before checking on-chain status.',
      recommendedAction: `Inspect transaction ${txHash} on Stellar Expert Testnet and refresh mandate status.`,
      technicalDetails: `pollToFinalStatus timed out after ${this.pollAttempts} attempts for hash=${txHash}`,
    });
  }
}

export function createRouteSealClient(options?: RouteSealClientOptions): RouteSealClient {
  return new RouteSealClient(options);
}

import {
  Account,
  Address,
  Networks,
  SorobanDataBuilder,
  Transaction,
  rpc,
  scValToNative,
  xdr,
} from '@stellar/stellar-sdk';
import { describe, expect, it, vi } from 'vitest';
import { DEFAULT_TESTNET_CONFIG } from '../config.ts';
import { RouteSealMappedError } from '../errors/index.ts';
import type {
  ContractConfig,
  InvoiceIndex,
  Mandate,
  Merchant,
  PendingMerchantRegistration,
  RouteProposal,
  SettlementReceipt,
} from '../types.ts';
import { STELLAR_TESTNET_PASSPHRASE, type WalletAdapter } from '../wallet/index.ts';
import {
  RouteSealClient,
  type HorizonClientLike,
  type RpcClientLike,
  bytes32HexToScVal,
  decodeContractConfig,
  decodeInvoiceIndex,
  decodeMandate,
  decodeMerchant,
  decodePendingMerchantRegistration,
  decodeRouteProposal,
  decodeSettlementReceipt,
  encodeContractConfig,
  encodeInvoiceIndex,
  encodeMandate,
  encodeMerchant,
  encodePendingMerchantRegistration,
  encodeRouteProposal,
  encodeSettlementReceipt,
  i128ToScVal,
  optionAddressToScVal,
  u32ToScVal,
} from './index.ts';

// Public Testnet keys from deployments/testnet.json (zero secrets)
const ISSUER = 'GCPGYCGRQRMPF6X3DPUZ2TT27ULHJ2DXFUQD6SYOK2PA2GLXG2PQTMTN';
const ADMIN = 'GCJV7RAA5SOWGE56AX4JLLZXRJ4QWVE42FVSTAUGIJEHMPKNBS4VDZU7';
const RECIPIENT_V1 = 'GBV6IYCANILCAW4OEP2YJH2NLEKPF6A6EZJTXAU557LJUFY4AS64Q35X';
const RECIPIENT_V2 = 'GDXZ5OUN3U6JGBO6JKFS55UBTPRKWFV4W3ZKJTKSW3OAC3PWDP4RBSIS';
const BUYER = 'GCJFFUZEAEGUMUVKSQGMUJPSYEM74F3UN5V5KVQQ4M62Q2PHQPNMA3XH';
const ASSET = DEFAULT_TESTNET_CONFIG.allowedAssetContractId;

const MERCHANT_ID = '11'.repeat(32);
const IDENTITY_DIGEST = '22'.repeat(32);
const INVOICE_KEY = '33'.repeat(32);
const INVOICE_DIGEST = '44'.repeat(32);
const MANDATE_ID = '55'.repeat(32);

function makeSimSuccess(retval: xdr.ScVal): rpc.Api.SimulateTransactionSuccessResponse {
  return {
    id: 'sim-1',
    latestLedger: 6_327_000,
    events: [],
    _parsed: true,
    transactionData: new SorobanDataBuilder(),
    minResourceFee: '100',
    result: {
      auth: [],
      retval,
    },
  };
}

function makeSimError(error: string): rpc.Api.SimulateTransactionErrorResponse {
  return {
    id: 'sim-err',
    latestLedger: 6_327_000,
    events: [],
    _parsed: true,
    error,
  };
}

function extractInvokeDetails(tx: Transaction): { fnName: string; args: xdr.ScVal[] } {
  const op = tx.operations[0];
  if (!op || op.type !== 'invokeHostFunction') {
    throw new Error(`Expected invokeHostFunction op, got ${op?.type}`);
  }
  if (op.func.type !== 'hostFunctionTypeInvokeContract') {
    throw new Error(`Expected hostFunctionTypeInvokeContract, got ${op.func.type}`);
  }
  return {
    fnName: op.func.invokeContract.functionName.toString(),
    args: op.func.invokeContract.args,
  };
}

function makeMockWallet(overrides?: Partial<WalletAdapter>): WalletAdapter {
  return {
    label: 'Mock Testnet Wallet',
    networkPassphrase: STELLAR_TESTNET_PASSPHRASE,
    init: vi.fn(),
    connect: vi.fn(async () => ({
      address: BUYER,
      networkPassphrase: STELLAR_TESTNET_PASSPHRASE,
    })),
    disconnect: vi.fn(async () => undefined),
    getAddress: vi.fn(async () => BUYER),
    getNetworkPassphrase: vi.fn(async () => STELLAR_TESTNET_PASSPHRASE),
    checkNetwork: vi.fn(async () => undefined),
    signTransaction: vi.fn(async (txXdr: string) => ({ signedTxXdr: txXdr })),
    ...overrides,
  };
}

function makeMockRpc(overrides?: Partial<RpcClientLike>): RpcClientLike {
  return {
    getAccount: vi.fn(async (addr: string) => new Account(addr, '100')),
    getHealth: vi.fn(async () => ({
      status: 'healthy' as const,
      latestLedger: 6_327_000,
      oldestLedger: 6_206_040,
      ledgerRetentionWindow: 120_960,
    })),
    simulateTransaction: vi.fn(async () => makeSimSuccess(u32ToScVal(1))),
    sendTransaction: vi.fn(async () => ({
      status: 'PENDING' as const,
      hash: 'aa'.repeat(32),
      latestLedger: 6_327_000,
      latestLedgerCloseTime: 1_797_700_000,
    })),
    getTransaction: vi.fn(async () => ({
      status: rpc.Api.GetTransactionStatus.SUCCESS,
      txHash: 'aa'.repeat(32),
      ledger: 6_327_001,
      createdAt: 1_797_700_005,
      applicationOrder: 1,
      feeBump: false,
      latestLedger: 6_327_001,
      latestLedgerCloseTime: 1_797_700_005,
      oldestLedger: 6_206_040,
      oldestLedgerCloseTime: 1_797_000_000,
      envelopeXdr: {} as xdr.TransactionEnvelope,
      resultXdr: {} as xdr.TransactionResult,
      resultMetaXdr: {} as xdr.TransactionMeta,
      events: { transactionEventsXdr: [], contractEventsXdr: [] },
    })),
    ...overrides,
  };
}

function makeMockHorizon(overrides?: Partial<HorizonClientLike>): HorizonClientLike {
  return {
    loadAccount: vi.fn(async () => ({
      balances: [
        { asset_type: 'native', balance: '10000.0000000' },
        {
          asset_type: 'credit_alphanum12',
          asset_code: DEFAULT_TESTNET_CONFIG.allowedAssetCode,
          asset_issuer: DEFAULT_TESTNET_CONFIG.allowedAssetIssuer,
          balance: '250.0000000',
          limit: '922337203685.4775807',
          is_authorized: true,
        },
      ],
    })),
    ...overrides,
  };
}

describe('ScVal domain codecs', () => {
  it('round-trips all 7 RouteSeal structs and Option<Address> faithfully', () => {
    const config: ContractConfig = { issuer: ISSUER, allowedAsset: ASSET, schemaVersion: 1 };
    expect(decodeContractConfig(encodeContractConfig(config))).toEqual(config);

    const pending: PendingMerchantRegistration = {
      merchantId: MERCHANT_ID,
      admin: ADMIN,
      initialRecipient: RECIPIENT_V1,
      identityDigest: IDENTITY_DIGEST,
      proposedBy: ISSUER,
      createdLedger: 6_326_900,
    };
    expect(decodePendingMerchantRegistration(encodePendingMerchantRegistration(pending))).toEqual(
      pending,
    );

    const merchant: Merchant = {
      merchantId: MERCHANT_ID,
      issuer: ISSUER,
      admin: ADMIN,
      identityDigest: IDENTITY_DIGEST,
      activeRecipient: RECIPIENT_V1,
      routeVersion: 1,
      status: 'Active',
      createdLedger: 6_326_901,
      updatedLedger: 6_326_901,
    };
    expect(decodeMerchant(encodeMerchant(merchant))).toEqual(merchant);

    const proposal: RouteProposal = {
      merchantId: MERCHANT_ID,
      proposedRecipient: RECIPIENT_V2,
      proposalNonce: '2',
      proposedBy: ADMIN,
      createdLedger: 6_326_910,
    };
    expect(decodeRouteProposal(encodeRouteProposal(proposal))).toEqual(proposal);

    const activeMandate: Mandate = {
      mandateId: MANDATE_ID,
      buyer: BUYER,
      merchantId: MERCHANT_ID,
      invoiceKey: INVOICE_KEY,
      invoiceDigest: INVOICE_DIGEST,
      asset: ASSET,
      amountAtomic: '1250000000',
      recipient: RECIPIENT_V1,
      routeVersion: 1,
      expiresAt: 1_800_000_000,
      createdLedger: 6_326_920,
      createdAt: 1_797_700_000,
      status: 'Active',
      settledLedger: null,
      settledAt: null,
    };
    expect(decodeMandate(encodeMandate(activeMandate))).toEqual(activeMandate);

    const settledMandate: Mandate = {
      ...activeMandate,
      status: 'Settled',
      settledLedger: 6_326_950,
      settledAt: 1_797_700_120,
    };
    expect(decodeMandate(encodeMandate(settledMandate))).toEqual(settledMandate);

    const idx: InvoiceIndex = {
      buyer: BUYER,
      merchantId: MERCHANT_ID,
      invoiceKey: INVOICE_KEY,
      activeMandate: null,
      settledMandate: MANDATE_ID,
      revision: 2,
    };
    expect(decodeInvoiceIndex(encodeInvoiceIndex(idx))).toEqual(idx);

    const receipt: SettlementReceipt = {
      mandateId: MANDATE_ID,
      merchantId: MERCHANT_ID,
      invoiceDigest: INVOICE_DIGEST,
      buyer: BUYER,
      recipient: RECIPIENT_V1,
      routeVersion: 1,
      asset: ASSET,
      amountAtomic: '1250000000',
      settledLedger: 6_326_950,
      settledAt: 1_797_700_120,
      issuer: ISSUER,
      identityDigestSnapshot: IDENTITY_DIGEST,
    };
    expect(decodeSettlementReceipt(encodeSettlementReceipt(receipt))).toEqual(receipt);

    expect(optionAddressToScVal(null).type).toBe('scvVoid');
    expect(scValToNative(optionAddressToScVal(RECIPIENT_V1))).toBe(RECIPIENT_V1);
  });
});

describe('RouteSealClient read-only queries', () => {
  it('reads config, schema, merchant, mandate, receipt, health, and handles not-found codes as null', async () => {
    const config: ContractConfig = { issuer: ISSUER, allowedAsset: ASSET, schemaVersion: 1 };
    const rpcServer = makeMockRpc({
      simulateTransaction: vi.fn(async (tx: Transaction) => {
        const { fnName } = extractInvokeDetails(tx);
        if (fnName === 'get_config') return makeSimSuccess(encodeContractConfig(config));
        if (fnName === 'schema_version') return makeSimSuccess(u32ToScVal(1));
        if (fnName === 'get_merchant') return makeSimError('HostError: Error(Contract, #2)');
        if (fnName === 'get_mandate') return makeSimError('HostError: Error(Contract, #7)');
        if (fnName === 'get_receipt') return makeSimError('HostError: Error(Contract, #7)');
        if (fnName === 'get_pending_merchant') return makeSimSuccess(xdr.ScVal.scvVoid());
        if (fnName === 'get_route_proposal') return makeSimSuccess(xdr.ScVal.scvVoid());
        if (fnName === 'get_invoice_index') return makeSimSuccess(xdr.ScVal.scvVoid());
        if (fnName === 'decimals') return makeSimSuccess(u32ToScVal(7));
        if (fnName === 'balance') return makeSimSuccess(i128ToScVal('2500000000'));
        throw new Error(`Unexpected method: ${fnName}`);
      }),
    });

    const client = new RouteSealClient({ rpcServer, horizonServer: makeMockHorizon() });

    expect(await client.getConfig()).toEqual(config);
    expect(await client.schemaVersion()).toBe(1);
    expect(await client.getMerchant(MERCHANT_ID)).toBeNull();
    expect(await client.getMandate(MANDATE_ID)).toBeNull();
    expect(await client.getReceipt(MANDATE_ID)).toBeNull();
    expect(await client.getPendingMerchant(MERCHANT_ID)).toBeNull();
    expect(await client.getRouteProposal(MERCHANT_ID)).toBeNull();
    expect(await client.getInvoiceIndex(BUYER, MERCHANT_ID, INVOICE_KEY)).toBeNull();
    expect(await client.getAssetDecimals()).toBe(7);
    expect(await client.getSacBalance(BUYER)).toEqual({
      balanceAtomic: '2500000000',
      hasTrustline: true,
    });
    expect(await client.getNetworkHealth()).toMatchObject({
      status: 'healthy',
      latestLedger: 6_327_000,
    });
  });

  it('handles Classic SAC Error(Contract, #13) (missing trustline) as balance 0 + hasTrustline false', async () => {
    const rpcServer = makeMockRpc({
      simulateTransaction: vi.fn(async () =>
        makeSimError('HostError: Error(Contract, #13)'),
      ),
    });
    const client = new RouteSealClient({ rpcServer, horizonServer: makeMockHorizon() });
    expect(await client.getSacBalance(RECIPIENT_V2)).toEqual({
      balanceAtomic: '0',
      hasTrustline: false,
    });
  });

  it('checks classic RSDEMO trustline via Horizon (present, missing, and 404 unfunded)', async () => {
    const clientPresent = new RouteSealClient({
      rpcServer: makeMockRpc(),
      horizonServer: makeMockHorizon(),
    });
    expect(await clientPresent.checkTrustline(BUYER)).toEqual({
      accountExists: true,
      hasTrustline: true,
      isAuthorized: true,
      balance: '250.0000000',
      limit: '922337203685.4775807',
    });

    const clientNoTrust = new RouteSealClient({
      rpcServer: makeMockRpc(),
      horizonServer: makeMockHorizon({
        loadAccount: vi.fn(async () => ({
          balances: [{ asset_type: 'native', balance: '100.0000000' }],
        })),
      }),
    });
    expect(await clientNoTrust.checkTrustline(RECIPIENT_V2)).toEqual({
      accountExists: true,
      hasTrustline: false,
      isAuthorized: false,
      balance: null,
      limit: null,
    });

    const notFoundErr = Object.assign(new Error('Not Found'), {
      name: 'NotFoundError',
      response: { status: 404 },
    });
    const clientUnfunded = new RouteSealClient({
      rpcServer: makeMockRpc(),
      horizonServer: makeMockHorizon({
        loadAccount: vi.fn(async () => {
          throw notFoundErr;
        }),
      }),
    });
    expect(await clientUnfunded.checkTrustline(RECIPIENT_V2)).toEqual({
      accountExists: false,
      hasTrustline: false,
      isAuthorized: false,
      balance: null,
      limit: null,
    });
  });
});

describe('RouteSealClient security guards & mutating transactions (T-30, DEC-02, DEC-08)', () => {
  it('blocks signing on wrong network passphrase (T-30) without touching wallet.signTransaction or RPC send', async () => {
    const rpcServer = makeMockRpc();
    const wrongNetWallet = makeMockWallet({
      networkPassphrase: Networks.PUBLIC,
      getNetworkPassphrase: vi.fn(async () => Networks.PUBLIC),
    });

    const client = new RouteSealClient({
      rpcServer,
      horizonServer: makeMockHorizon(),
      wallet: wrongNetWallet,
      pollIntervalMs: 0,
    });

    try {
      await client.cancelMandate({ signerAddress: BUYER, mandateId: MANDATE_ID });
      expect.fail('Expected wrong-network wallet to be blocked');
    } catch (err) {
      expect(err).toBeInstanceOf(RouteSealMappedError);
      expect((err as RouteSealMappedError).prdCode).toBe('ERR_WALLET_NETWORK');
      expect((err as RouteSealMappedError).layer).toBe('wallet');
    }

    expect(wrongNetWallet.signTransaction).not.toHaveBeenCalled();
    expect(rpcServer.sendTransaction).not.toHaveBeenCalled();
  });

  it('blocks createMandate and settleMandate on on-chain decimal mismatch (T-30)', async () => {
    const rpcServer = makeMockRpc({
      simulateTransaction: vi.fn(async (tx: Transaction) => {
        const { fnName } = extractInvokeDetails(tx);
        if (fnName === 'decimals') {
          return makeSimSuccess(u32ToScVal(6)); // mismatch against config's 7
        }
        throw new Error(`Should not have simulated ${fnName} after decimal mismatch`);
      }),
    });
    const wallet = makeMockWallet();
    const client = new RouteSealClient({
      rpcServer,
      horizonServer: makeMockHorizon(),
      wallet,
      pollIntervalMs: 0,
    });

    await expect(client.getAssetDecimals()).rejects.toMatchObject({
      prdCode: 'ERR_ASSET_DECIMALS_MISMATCH',
      layer: 'validation',
    });

    await expect(
      client.settleMandate(BUYER, MANDATE_ID, RECIPIENT_V1),
    ).rejects.toMatchObject({
      prdCode: 'ERR_ASSET_DECIMALS_MISMATCH',
      layer: 'validation',
    });

    await expect(
      client.createMandate({
        signerAddress: BUYER,
        merchantId: MERCHANT_ID,
        invoiceKey: INVOICE_KEY,
        invoiceDigest: INVOICE_DIGEST,
        amountAtomic: '1250000000',
        expiresAt: 1_800_000_000,
      }),
    ).rejects.toMatchObject({
      prdCode: 'ERR_ASSET_DECIMALS_MISMATCH',
      layer: 'validation',
    });

    expect(wallet.signTransaction).not.toHaveBeenCalled();
    expect(rpcServer.sendTransaction).not.toHaveBeenCalled();
  });

  it('submits settle_mandate with Option<Address> expectedRecipient, polls NOT_FOUND -> SUCCESS, and returns SettlementReceipt', async () => {
    const expectedReceipt: SettlementReceipt = {
      mandateId: MANDATE_ID,
      merchantId: MERCHANT_ID,
      invoiceDigest: INVOICE_DIGEST,
      buyer: BUYER,
      recipient: RECIPIENT_V1,
      routeVersion: 1,
      asset: ASSET,
      amountAtomic: '1250000000',
      settledLedger: 6_327_005,
      settledAt: 1_797_700_120,
      issuer: ISSUER,
      identityDigestSnapshot: IDENTITY_DIGEST,
    };

    const capturedInvokes: Array<{ fnName: string; args: xdr.ScVal[] }> = [];
    let pollCalls = 0;

    const rpcServer = makeMockRpc({
      simulateTransaction: vi.fn(async (tx: Transaction) => {
        const details = extractInvokeDetails(tx);
        capturedInvokes.push(details);
        if (details.fnName === 'decimals') return makeSimSuccess(u32ToScVal(7));
        if (details.fnName === 'settle_mandate') {
          return makeSimSuccess(encodeSettlementReceipt(expectedReceipt));
        }
        throw new Error(`Unexpected fn ${details.fnName}`);
      }),
      getTransaction: vi.fn(async (): Promise<rpc.Api.GetTransactionResponse> => {
        pollCalls++;
        if (pollCalls === 1) {
          return {
            status: rpc.Api.GetTransactionStatus.NOT_FOUND,
            txHash: 'aa'.repeat(32),
            latestLedger: 6_327_004,
            latestLedgerCloseTime: 1_797_700_115,
            oldestLedger: 6_206_040,
            oldestLedgerCloseTime: 1_797_000_000,
          };
        }
        return {
          status: rpc.Api.GetTransactionStatus.SUCCESS,
          txHash: 'aa'.repeat(32),
          ledger: 6_327_005,
          createdAt: 1_797_700_120,
          applicationOrder: 1,
          feeBump: false,
          latestLedger: 6_327_005,
          latestLedgerCloseTime: 1_797_700_120,
          oldestLedger: 6_206_040,
          oldestLedgerCloseTime: 1_797_000_000,
          envelopeXdr: {} as xdr.TransactionEnvelope,
          resultXdr: {} as xdr.TransactionResult,
          resultMetaXdr: {} as xdr.TransactionMeta,
          returnValue: encodeSettlementReceipt(expectedReceipt),
          events: { transactionEventsXdr: [], contractEventsXdr: [] },
        };
      }),
    });

    const wallet = makeMockWallet();
    const client = new RouteSealClient({
      rpcServer,
      horizonServer: makeMockHorizon(),
      wallet,
      pollIntervalMs: 0,
    });

    const result = await client.settleMandate(BUYER, MANDATE_ID, RECIPIENT_V1);
    expect(result).toEqual({
      txHash: 'aa'.repeat(32),
      ledger: 6_327_005,
      status: 'SUCCESS',
      returnValue: expectedReceipt,
    });

    const settleInvoke = capturedInvokes.find((i) => i.fnName === 'settle_mandate');
    expect(settleInvoke).toBeDefined();
    expect(settleInvoke!.args).toHaveLength(2);
    expect(scValToNative(settleInvoke!.args[1])).toBe(RECIPIENT_V1);
    expect(rpcServer.sendTransaction).toHaveBeenCalledTimes(1);
    expect(pollCalls).toBe(2);

    // Also test expectedRecipient = null encodes Option::None as scvVoid
    await client.settleMandate(BUYER, MANDATE_ID, null);
    const secondSettle = capturedInvokes.filter((i) => i.fnName === 'settle_mandate')[1];
    expect(secondSettle.args[1].type).toBe('scvVoid');
  });

  it('exercises merchant lifecycle, route rotation, and mandate cancel/expire ABI methods', async () => {
    const merchantV1: Merchant = {
      merchantId: MERCHANT_ID,
      issuer: ISSUER,
      admin: ADMIN,
      identityDigest: IDENTITY_DIGEST,
      activeRecipient: RECIPIENT_V1,
      routeVersion: 1,
      status: 'Active',
      createdLedger: 6_327_001,
      updatedLedger: 6_327_001,
    };
    const proposal: RouteProposal = {
      merchantId: MERCHANT_ID,
      proposedRecipient: RECIPIENT_V2,
      proposalNonce: '1',
      proposedBy: ADMIN,
      createdLedger: 6_327_002,
    };
    const merchantV2: Merchant = {
      ...merchantV1,
      activeRecipient: RECIPIENT_V2,
      routeVersion: 2,
      updatedLedger: 6_327_003,
    };
    const cancelledMandate: Mandate = {
      mandateId: MANDATE_ID,
      buyer: BUYER,
      merchantId: MERCHANT_ID,
      invoiceKey: INVOICE_KEY,
      invoiceDigest: INVOICE_DIGEST,
      asset: ASSET,
      amountAtomic: '1250000000',
      recipient: RECIPIENT_V1,
      routeVersion: 1,
      expiresAt: 1_800_000_000,
      createdLedger: 6_327_000,
      createdAt: 1_797_700_000,
      status: 'Cancelled',
      settledLedger: null,
      settledAt: null,
    };
    const expiredMandate: Mandate = {
      ...cancelledMandate,
      status: 'Expired',
    };

    const calledMethods: string[] = [];
    const rpcServer = makeMockRpc({
      simulateTransaction: vi.fn(async (tx: Transaction) => {
        const { fnName } = extractInvokeDetails(tx);
        calledMethods.push(fnName);
        switch (fnName) {
          case 'propose_merchant':
          case 'revoke_merchant':
            return makeSimSuccess(xdr.ScVal.scvVoid());
          case 'accept_merchant':
            return makeSimSuccess(encodeMerchant(merchantV1));
          case 'propose_route':
            return makeSimSuccess(encodeRouteProposal(proposal));
          case 'approve_route':
            return makeSimSuccess(encodeMerchant(merchantV2));
          case 'cancel_mandate':
            return makeSimSuccess(encodeMandate(cancelledMandate));
          case 'expire_mandate':
            return makeSimSuccess(encodeMandate(expiredMandate));
          default:
            throw new Error(`Unexpected fn ${fnName}`);
        }
      }),
    });

    const wallet = makeMockWallet({ getAddress: vi.fn(async () => null) });
    const client = new RouteSealClient({
      rpcServer,
      horizonServer: makeMockHorizon(),
      wallet,
      pollIntervalMs: 0,
    });

    await client.proposeMerchant({
      signerAddress: ISSUER,
      merchantId: MERCHANT_ID,
      admin: ADMIN,
      initialRecipient: RECIPIENT_V1,
      identityDigest: IDENTITY_DIGEST,
    });
    expect((await client.acceptMerchant({ signerAddress: ADMIN, merchantId: MERCHANT_ID })).returnValue).toEqual(merchantV1);
    expect(
      (
        await client.proposeRoute({
          signerAddress: ADMIN,
          merchantId: MERCHANT_ID,
          proposedRecipient: RECIPIENT_V2,
          proposalNonce: 1,
        })
      ).returnValue,
    ).toEqual(proposal);
    expect(
      (
        await client.approveRoute({
          signerAddress: ISSUER,
          merchantId: MERCHANT_ID,
          proposalNonce: '1',
        })
      ).returnValue,
    ).toEqual(merchantV2);
    await client.revokeMerchant({ signerAddress: ISSUER, merchantId: MERCHANT_ID });
    expect((await client.cancelMandate({ signerAddress: BUYER, mandateId: MANDATE_ID })).returnValue).toEqual(cancelledMandate);
    expect((await client.expireMandate({ signerAddress: BUYER, mandateId: MANDATE_ID })).returnValue).toEqual(expiredMandate);

    expect(calledMethods).toEqual([
      'propose_merchant',
      'accept_merchant',
      'propose_route',
      'approve_route',
      'revoke_merchant',
      'cancel_mandate',
      'expire_mandate',
    ]);
  });

  it('never auto-retries financial sendTransaction on TRY_AGAIN_LATER or simulation failure', async () => {
    const sendTransaction = vi.fn(async () => ({
      status: 'TRY_AGAIN_LATER' as const,
      hash: 'bb'.repeat(32),
      latestLedger: 6_327_000,
      latestLedgerCloseTime: 1_797_700_000,
    }));

    const rpcServer = makeMockRpc({
      simulateTransaction: vi.fn(async (tx: Transaction) => {
        const { fnName } = extractInvokeDetails(tx);
        if (fnName === 'decimals') return makeSimSuccess(u32ToScVal(7));
        if (fnName === 'create_mandate') return makeSimSuccess(bytes32HexToScVal(MANDATE_ID));
        throw new Error(`Unexpected fn ${fnName}`);
      }),
      sendTransaction,
    });

    const wallet = makeMockWallet();
    const client = new RouteSealClient({
      rpcServer,
      horizonServer: makeMockHorizon(),
      wallet,
      pollIntervalMs: 0,
    });

    await expect(
      client.createMandate({
        signerAddress: BUYER,
        merchantId: MERCHANT_ID,
        invoiceKey: INVOICE_KEY,
        invoiceDigest: INVOICE_DIGEST,
        amountAtomic: '1250000000',
        expiresAt: 1_800_000_000,
      }),
    ).rejects.toMatchObject({
      prdCode: 'ERR_STORAGE_UNAVAILABLE',
      layer: 'rpc-storage',
    });

    // Critical invariant: submitted ONCE, zero auto-retry!
    expect(sendTransaction).toHaveBeenCalledTimes(1);
  });

  it('maps RouteStale (#5) and SAC missing trustline (#13) simulation errors on settle_mandate without requesting a signature', async () => {
    const wallet = makeMockWallet();

    const staleRpc = makeMockRpc({
      simulateTransaction: vi.fn(async (tx: Transaction) => {
        const { fnName } = extractInvokeDetails(tx);
        if (fnName === 'decimals') return makeSimSuccess(u32ToScVal(7));
        return makeSimError('HostError: Error(Contract, #5)');
      }),
    });
    const staleClient = new RouteSealClient({
      rpcServer: staleRpc,
      horizonServer: makeMockHorizon(),
      wallet,
      pollIntervalMs: 0,
    });

    await expect(staleClient.settleMandate(BUYER, MANDATE_ID, RECIPIENT_V1)).rejects.toMatchObject({
      layer: 'contract-error',
      prdCode: 'ERR_ROUTE_STALE',
      contractErrorCode: 5,
    });
    expect(wallet.signTransaction).not.toHaveBeenCalled();

    const sacMissingTrustRpc = makeMockRpc({
      simulateTransaction: vi.fn(async (tx: Transaction) => {
        const { fnName } = extractInvokeDetails(tx);
        if (fnName === 'decimals') return makeSimSuccess(u32ToScVal(7));
        return makeSimError('HostError: Error(Contract, #13)');
      }),
    });
    const sacClient = new RouteSealClient({
      rpcServer: sacMissingTrustRpc,
      horizonServer: makeMockHorizon(),
      wallet,
      pollIntervalMs: 0,
    });

    await expect(sacClient.settleMandate(BUYER, MANDATE_ID, RECIPIENT_V2)).rejects.toMatchObject({
      layer: 'sac-transfer',
      prdCode: 'ERR_TOKEN_TRANSFER',
      contractErrorCode: 13,
    });
    expect(wallet.signTransaction).not.toHaveBeenCalled();
  });

  it('builds a valid Testnet changeTrust transaction for RSDEMO (DEC-08)', async () => {
    const rpcServer = makeMockRpc();
    const client = new RouteSealClient({
      rpcServer,
      horizonServer: makeMockHorizon(),
    });

    const tx = await client.buildChangeTrustTx(RECIPIENT_V2);
    expect(tx.networkPassphrase).toBe(STELLAR_TESTNET_PASSPHRASE);
    expect(tx.source).toBe(RECIPIENT_V2);
    expect(tx.operations).toHaveLength(1);
    const op = tx.operations[0];
    expect(op.type).toBe('changeTrust');
    if (op.type === 'changeTrust' && 'code' in op.line) {
      expect(op.line.code).toBe(DEFAULT_TESTNET_CONFIG.allowedAssetCode);
      expect(op.line.issuer).toBe(DEFAULT_TESTNET_CONFIG.allowedAssetIssuer);
    } else {
      expect.fail('Expected classic asset changeTrust operation');
    }
  });

  it('blocks signing BEFORE wallet.signTransaction on active-wallet / required-role mismatch across mutating flows', async () => {
    const makeAddressAuthEntry = (requiredAddr: string, useV2: boolean): xdr.SorobanAuthorizationEntry => {
      const addrCreds = new xdr.SorobanAddressCredentials({
        address: Address.fromString(requiredAddr).toScAddress(),
        nonce: 0n,
        signatureExpirationLedger: 6_400_000,
        signature: xdr.ScVal.scvVoid(),
      });
      const credentials = useV2
        ? ({
            type: 'sorobanCredentialsAddressV2',
            addressV2: addrCreds,
          } as unknown as xdr.SorobanCredentials)
        : xdr.SorobanCredentials.sorobanCredentialsAddress(addrCreds);
      return {
        credentials,
        rootInvocation: {} as xdr.SorobanAuthorizedInvocation,
      } as xdr.SorobanAuthorizationEntry;
    };

    const wallet = makeMockWallet({ getAddress: vi.fn(async () => BUYER) });

    // 1. createMandate rejects immediately if buyer !== signerAddress
    const createClient = new RouteSealClient({
      rpcServer: makeMockRpc(),
      horizonServer: makeMockHorizon(),
      wallet,
      pollIntervalMs: 0,
    });
    await expect(
      createClient.createMandate({
        signerAddress: BUYER,
        buyer: ADMIN,
        merchantId: MERCHANT_ID,
        invoiceKey: INVOICE_KEY,
        invoiceDigest: INVOICE_DIGEST,
        amountAtomic: '10000000',
        expiresAt: 1_800_000_000,
      }),
    ).rejects.toMatchObject({
      layer: 'wallet',
      prdCode: 'ERR_NOT_AUTHORIZED',
    });
    expect(wallet.signTransaction).not.toHaveBeenCalled();

    // 2. Active wallet address drift (extension switched accounts) blocks signing
    const driftedWallet = makeMockWallet({ getAddress: vi.fn(async () => ADMIN) });
    const driftedClient = new RouteSealClient({
      rpcServer: makeMockRpc(),
      horizonServer: makeMockHorizon(),
      wallet: driftedWallet,
      pollIntervalMs: 0,
    });
    await expect(
      driftedClient.cancelMandate({ signerAddress: BUYER, mandateId: MANDATE_ID }),
    ).rejects.toMatchObject({
      layer: 'wallet',
      prdCode: 'ERR_NOT_AUTHORIZED',
    });
    expect(driftedWallet.signTransaction).not.toHaveBeenCalled();

    // 3. Protocol 30 sorobanCredentialsAddressV2 & sorobanCredentialsAddress role mismatch across
    //    Config.issuer (propose_merchant), pending.admin (accept_merchant), merchant.admin (propose_route),
    //    and mandate.buyer (settle_mandate)
    const roleCases: Array<{
      name: string;
      requiredAddr: string;
      useV2: boolean;
      invoke: (c: RouteSealClient) => Promise<unknown>;
    }> = [
      {
        name: 'propose_merchant (Config.issuer)',
        requiredAddr: ISSUER,
        useV2: true,
        invoke: (c) =>
          c.proposeMerchant({
            signerAddress: BUYER,
            merchantId: MERCHANT_ID,
            admin: ADMIN,
            initialRecipient: RECIPIENT_V1,
            identityDigest: IDENTITY_DIGEST,
          }),
      },
      {
        name: 'accept_merchant (pending.admin)',
        requiredAddr: ADMIN,
        useV2: true,
        invoke: (c) => c.acceptMerchant({ signerAddress: BUYER, merchantId: MERCHANT_ID }),
      },
      {
        name: 'propose_route (merchant.admin)',
        requiredAddr: ADMIN,
        useV2: false,
        invoke: (c) =>
          c.proposeRoute({
            signerAddress: BUYER,
            merchantId: MERCHANT_ID,
            proposedRecipient: RECIPIENT_V2,
            proposalNonce: 1,
          }),
      },
      {
        name: 'settle_mandate (mandate.buyer)',
        requiredAddr: ADMIN,
        useV2: true,
        invoke: (c) => c.settleMandate(BUYER, MANDATE_ID, RECIPIENT_V1),
      },
    ];

    for (const tc of roleCases) {
      const simWallet = makeMockWallet({ getAddress: vi.fn(async () => BUYER) });
      const rpcServer = makeMockRpc({
        simulateTransaction: vi.fn(async (tx: Transaction) => {
          const { fnName } = extractInvokeDetails(tx);
          if (fnName === 'decimals') return makeSimSuccess(u32ToScVal(7));
          const base = makeSimSuccess(xdr.ScVal.scvVoid());
          return {
            ...base,
            result: {
              retval: base.result!.retval,
              auth: [makeAddressAuthEntry(tc.requiredAddr, tc.useV2)],
            },
          };
        }),
      });
      const client = new RouteSealClient({
        rpcServer,
        horizonServer: makeMockHorizon(),
        wallet: simWallet,
        pollIntervalMs: 0,
      });

      await expect(tc.invoke(client)).rejects.toMatchObject({
        layer: 'wallet',
        prdCode: 'ERR_NOT_AUTHORIZED',
        recommendedAction: expect.stringContaining(tc.requiredAddr),
      });
      expect(simWallet.signTransaction).not.toHaveBeenCalled();
      expect(rpcServer.sendTransaction).not.toHaveBeenCalled();
    }
  });

  it('submits settleMandate at most once on sendTransaction network throw and on NOT_FOUND polling timeout', async () => {
    const wallet = makeMockWallet();

    // Case 1: sendTransaction throws transient network error -> zero retry
    const failingSend = vi.fn(async () => {
      throw new Error('Failed to fetch');
    });
    const rpcThrow = makeMockRpc({
      simulateTransaction: vi.fn(async (tx: Transaction) => {
        const { fnName } = extractInvokeDetails(tx);
        if (fnName === 'decimals') return makeSimSuccess(u32ToScVal(7));
        return makeSimSuccess(xdr.ScVal.scvVoid());
      }),
      sendTransaction: failingSend,
    });
    const clientThrow = new RouteSealClient({
      rpcServer: rpcThrow,
      horizonServer: makeMockHorizon(),
      wallet,
      pollAttempts: 3,
      pollIntervalMs: 0,
    });
    await expect(clientThrow.settleMandate(BUYER, MANDATE_ID, RECIPIENT_V1)).rejects.toMatchObject({
      layer: 'rpc-storage',
      prdCode: 'ERR_STORAGE_UNAVAILABLE',
    });
    expect(failingSend).toHaveBeenCalledTimes(1);

    // Case 2: sendTransaction returns PENDING, getTransaction stays NOT_FOUND -> polls without resubmitting
    const onceSend = vi.fn(async () => ({
      status: 'PENDING' as const,
      hash: 'cc'.repeat(32),
      latestLedger: 6_327_000,
      latestLedgerCloseTime: 1_797_700_000,
    }));
    const notFoundPoll = vi.fn(
      async (): Promise<rpc.Api.GetTransactionResponse> => ({
        status: rpc.Api.GetTransactionStatus.NOT_FOUND,
        txHash: 'cc'.repeat(32),
        latestLedger: 6_327_001,
        latestLedgerCloseTime: 1_797_700_005,
        oldestLedger: 6_206_040,
        oldestLedgerCloseTime: 1_797_000_000,
      }),
    );
    const rpcTimeout = makeMockRpc({
      simulateTransaction: vi.fn(async (tx: Transaction) => {
        const { fnName } = extractInvokeDetails(tx);
        if (fnName === 'decimals') return makeSimSuccess(u32ToScVal(7));
        return makeSimSuccess(xdr.ScVal.scvVoid());
      }),
      sendTransaction: onceSend,
      getTransaction: notFoundPoll,
    });
    const clientTimeout = new RouteSealClient({
      rpcServer: rpcTimeout,
      horizonServer: makeMockHorizon(),
      wallet,
      pollAttempts: 3,
      pollIntervalMs: 0,
    });
    await expect(
      clientTimeout.settleMandate(BUYER, MANDATE_ID, RECIPIENT_V1),
    ).rejects.toMatchObject({
      layer: 'rpc-storage',
      prdCode: 'ERR_STORAGE_UNAVAILABLE',
    });
    expect(onceSend).toHaveBeenCalledTimes(1);
    expect(notFoundPoll).toHaveBeenCalledTimes(3);
  });
});

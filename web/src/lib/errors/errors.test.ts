import { describe, expect, it } from 'vitest';
import { ApiClientError } from '../api/client.ts';
import { InvoiceValidationError } from '../invoice/index.ts';
import {
  CONTRACT_ERROR_CATALOG,
  RouteSealMappedError,
  createRouteSealError,
  mapRouteSealError,
} from './index.ts';

describe('mapRouteSealError (DEC-14 & PRD §10.2)', () => {
  const expectedCodes: Array<[number, string]> = [
    [1, 'ERR_NOT_AUTHORIZED'],
    [2, 'ERR_MERCHANT_UNKNOWN'],
    [3, 'ERR_MERCHANT_EXISTS'],
    [4, 'ERR_MERCHANT_REVOKED'],
    [5, 'ERR_ROUTE_STALE'],
    [6, 'ERR_ROUTE_UNAUTHORIZED'],
    [7, 'ERR_MANDATE_UNKNOWN'],
    [8, 'ERR_MANDATE_EXISTS'],
    [9, 'ERR_INVOICE_SETTLED'],
    [10, 'ERR_MANDATE_TERMINAL'],
    [11, 'ERR_MANDATE_EXPIRED'],
    [12, 'ERR_ASSET_NOT_ALLOWED'],
    [13, 'ERR_INVALID_AMOUNT'],
    [14, 'ERR_INVALID_EXPIRY'],
    [15, 'ERR_ROUTE_PROPOSAL'],
    [16, 'ERR_TOKEN_TRANSFER'],
  ];

  it.each(expectedCodes)(
    'maps Error(Contract, #%i) to exact PRD code %s',
    (code, expectedPrdCode) => {
      const mapped = mapRouteSealError(new Error(`HostError: Error(Contract, #${code})`));
      expect(mapped.layer).toBe('contract-error');
      expect(mapped.prdCode).toBe(expectedPrdCode);
      expect(mapped.contractErrorCode).toBe(code);
      expect(mapped.title.length).toBeGreaterThan(0);
      expect(mapped.message).toBe(CONTRACT_ERROR_CATALOG[code].message);
      expect(mapped.recommendedAction.length).toBeGreaterThan(0);
      expect(mapped.technicalDetails).toContain(`Error(Contract, #${code})`);
    },
  );

  it('maps Soroban host Error(Auth, ...) traps to host-auth / ERR_NOT_AUTHORIZED', () => {
    const mapped = mapRouteSealError(
      new Error('HostError: Error(Auth, InvalidAction) missing signature for buyer'),
    );
    expect(mapped.layer).toBe('host-auth');
    expect(mapped.prdCode).toBe('ERR_NOT_AUTHORIZED');
    expect(mapped.message).toBe('Your wallet is not authorized for this action.');
  });

  it('maps Classic SAC Error(Contract, #13) (missing trustline) to sac-transfer / ERR_TOKEN_TRANSFER', () => {
    const fromTrace = mapRouteSealError(
      'HostError: Error(Contract, #13) during transfer: missing trustline for recipient',
    );
    expect(fromTrace.layer).toBe('sac-transfer');
    expect(fromTrace.prdCode).toBe('ERR_TOKEN_TRANSFER');
    expect(fromTrace.contractErrorCode).toBe(13);

    const fromSettleContext = mapRouteSealError('HostError: Error(Contract, #13)', {
      method: 'settle_mandate',
    });
    expect(fromSettleContext.layer).toBe('sac-transfer');
    expect(fromSettleContext.prdCode).toBe('ERR_TOKEN_TRANSFER');

    const fromSacCallContext = mapRouteSealError('HostError: Error(Contract, #13)', {
      isSacCall: true,
    });
    expect(fromSacCallContext.layer).toBe('sac-transfer');
    expect(fromSacCallContext.prdCode).toBe('ERR_TOKEN_TRANSFER');
  });

  it('preserves RouteSeal Error(Contract, #13) as ERR_INVALID_AMOUNT on create_mandate', () => {
    const mapped = mapRouteSealError('HostError: Error(Contract, #13)', {
      method: 'create_mandate',
    });
    expect(mapped.layer).toBe('contract-error');
    expect(mapped.prdCode).toBe('ERR_INVALID_AMOUNT');
    expect(mapped.contractErrorCode).toBe(13);
  });

  it('maps RPC connectivity, timeout, and archived-storage errors to rpc-storage / ERR_STORAGE_UNAVAILABLE', () => {
    for (const sample of [
      new Error('Failed to fetch'),
      new Error('Request timed out after 15000ms'),
      new Error('HostError: Error(Storage, MissingValue) entry archived'),
      { code: -32600, message: 'startLedger is below oldestLedger' },
      new Error('503 Service Unavailable'),
    ]) {
      const mapped = mapRouteSealError(sample);
      expect(mapped.layer).toBe('rpc-storage');
      expect(mapped.prdCode).toBe('ERR_STORAGE_UNAVAILABLE');
    }
  });

  it('maps wallet network, rejection, and availability errors to layer wallet', () => {
    const wrongNet = mapRouteSealError(
      new Error('Wallet connected to Public Global Stellar Network ; September 2015 (Mainnet)'),
    );
    expect(wrongNet.layer).toBe('wallet');
    expect(wrongNet.prdCode).toBe('ERR_WALLET_NETWORK');

    const rejected = mapRouteSealError(new Error('User declined access'));
    expect(rejected.layer).toBe('wallet');
    expect(rejected.prdCode).toBe('ERR_WALLET_REJECTED');

    const unavailable = mapRouteSealError(new Error('Wallet not installed in browser'));
    expect(unavailable.layer).toBe('wallet');
    expect(unavailable.prdCode).toBe('ERR_WALLET_UNAVAILABLE');
  });

  it('maps @creit.tech/stellar-wallets-kit@2.8.0 modal close, Varial disconnect, and unset wallet errors cleanly', () => {
    const modalClosed = mapRouteSealError({ code: -1, message: 'The user closed the modal.' });
    expect(modalClosed.layer).toBe('wallet');
    expect(modalClosed.prdCode).toBe('ERR_WALLET_REJECTED');

    const varialDenied = mapRouteSealError({
      code: -3,
      message: 'Getting the address from Varial is not allowed, please request access first.',
    });
    expect(varialDenied.layer).toBe('wallet');
    expect(varialDenied.prdCode).toBe('ERR_WALLET_REJECTED');

    for (const sample of [
      new Error('Varial is not connected'),
      new Error('Freighter is not connected'),
      { code: -3, message: 'Please set the wallet first' },
      {
        code: -3,
        message:
          'The selected module "Varial" does not support the "signAndSubmitTransaction" method.',
      },
    ]) {
      const mapped = mapRouteSealError(sample);
      expect(mapped.layer).toBe('wallet');
      expect(mapped.prdCode).toBe('ERR_WALLET_UNAVAILABLE');
    }
  });

  it('passes through RouteSealMappedError and InvoiceValidationError cleanly', () => {
    const wrapped = createRouteSealError({
      layer: 'validation',
      prdCode: 'ERR_INVALID_PAYMENT_REQUEST',
      title: 'Bad Request',
      message: 'Malformed payload',
      recommendedAction: 'Re-copy link',
    });
    expect(wrapped).toBeInstanceOf(RouteSealMappedError);
    expect(mapRouteSealError(wrapped)).toEqual(wrapped.uiError);

    const invErr = new InvoiceValidationError(
      'INVALID_AMOUNT_ATOMIC',
      'amountAtomic invalid',
      'amountAtomic',
    );
    const mappedInv = mapRouteSealError(invErr);
    expect(mappedInv.layer).toBe('validation');
    expect(mappedInv.prdCode).toBe('ERR_INVALID_AMOUNT');
  });

  it('maps ApiClientError 5xx and 4xx cleanly as Workspace API Error without blaming Stellar Testnet', () => {
    const serverErr = new ApiClientError(
      500,
      'INTERNAL_ERROR',
      'An unexpected server error occurred.',
      'cf-ray-999',
    );
    const mappedServer = mapRouteSealError(serverErr);
    expect(mappedServer.layer).toBe('api');
    expect(mappedServer.prdCode).toBe('ERR_API_UNAVAILABLE');
    expect(mappedServer.title).toBe('Workspace API Error');
    expect(mappedServer.message).toBe('An unexpected server error occurred.');
    expect(mappedServer.message).not.toMatch(/Stellar Testnet/i);
    expect(mappedServer.technicalDetails).toContain('HTTP 500');
    expect(mappedServer.technicalDetails).toContain('INTERNAL_ERROR');
    expect(mappedServer.technicalDetails).toContain('cf-ray-999');

    const badReqErr = new ApiClientError(
      400,
      'VALIDATION_ERROR',
      'businessName: String must contain at least 1 character(s)',
    );
    const mappedBadReq = mapRouteSealError(badReqErr);
    expect(mappedBadReq.layer).toBe('api');
    expect(mappedBadReq.prdCode).toBe('ERR_API_REQUEST');
    expect(mappedBadReq.title).toBe('Workspace API Error');
    expect(mappedBadReq.message).toContain('businessName');
    expect(mappedBadReq.message).not.toMatch(/Stellar Testnet/i);

    const unauthErr = new ApiClientError(401, 'UNAUTHORIZED', 'Token expired');
    const mappedUnauth = mapRouteSealError(unauthErr);
    expect(mappedUnauth.layer).toBe('api');
    expect(mappedUnauth.prdCode).toBe('ERR_API_UNAUTHORIZED');
    expect(mappedUnauth.title).toBe('Workspace Session Expired');

    const plainApiErr = {
      status: 503,
      code: 'CONFIGURATION_ERROR',
      message: 'DATABASE_URL is required in deployed/Postgres mode.',
    };
    const mappedPlain = mapRouteSealError(plainApiErr);
    expect(mappedPlain.layer).toBe('api');
    expect(mappedPlain.title).toBe('Workspace API Error');
    expect(mappedPlain.message).not.toMatch(/Stellar Testnet/i);
  });
});

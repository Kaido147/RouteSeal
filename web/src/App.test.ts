import { describe, expect, it } from 'vitest';
import {
  STELLAR_TESTNET_PASSPHRASE,
  WALLET_CONNECT_LABEL,
  createWalletAdapter,
} from './lib/wallet';

describe('RouteSeal web foundation', () => {
  it('exports the Stellar Testnet network passphrase', () => {
    expect(STELLAR_TESTNET_PASSPHRASE).toBe('Test SDF Network ; September 2015');
  });

  it('exports the DEC-09 wallet adapter and label', () => {
    expect(WALLET_CONNECT_LABEL).toBe('Connect Stellar Wallet (Freighter / Varial)');
    const adapter = createWalletAdapter();
    expect(adapter.label).toBe(WALLET_CONNECT_LABEL);
    expect(adapter.networkPassphrase).toBe('Test SDF Network ; September 2015');
    expect(typeof adapter.init).toBe('function');
    expect(typeof adapter.connect).toBe('function');
    expect(typeof adapter.disconnect).toBe('function');
    expect(typeof adapter.getAddress).toBe('function');
    expect(typeof adapter.signTransaction).toBe('function');
  });
});

import {
  distinctRecipient,
  reviewedProposal,
  routeMatches,
  signerMatches,
} from './components/guards';
import type { Merchant, PaymentRequestPayload, RouteProposal } from './lib/types';
import { DEFAULT_TESTNET_CONFIG } from './lib/config';
describe('Signing guards', () => {
  const merchant = {
    merchantId: 'a'.repeat(64),
    activeRecipient: DEFAULT_TESTNET_CONFIG.allowedAssetIssuer,
    routeVersion: 3,
    status: 'Active',
  } as Merchant;
  it('blocks a stale version even after rotating back to the same account', () => {
    const request = {
      merchantId: merchant.merchantId,
      claimedRecipient: merchant.activeRecipient,
      claimedRouteVersion: 3,
    } as PaymentRequestPayload;
    expect(routeMatches(request, merchant)).toBe(true);
    expect(routeMatches({ ...request, claimedRouteVersion: 1 }, merchant)).toBe(false);
    expect(routeMatches({ ...request, claimedRecipient: 'other' }, merchant)).toBe(false);
    expect(routeMatches(request, { ...merchant, status: 'Revoked' })).toBe(false);
  });
  it('requires resolved matching authority', () => {
    expect(signerMatches('account')).toBe(false);
    expect(signerMatches('account', 'account')).toBe(true);
    expect(signerMatches('changed', 'account')).toBe(false);
  });
  it('binds review to merchant and nonce', () => {
    const proposal = { merchantId: merchant.merchantId, proposalNonce: '15' } as RouteProposal;
    expect(reviewedProposal(merchant.merchantId, merchant, proposal, '15')).toBe(true);
    expect(reviewedProposal('b'.repeat(64), merchant, proposal, '15')).toBe(false);
    expect(reviewedProposal(merchant.merchantId, merchant, proposal, '16')).toBe(false);
  });
  it('only permits a valid distinct demo recipient', () => {
    expect(distinctRecipient(' ' + merchant.activeRecipient + ' ', merchant.activeRecipient)).toBe(
      false,
    );
    expect(distinctRecipient('invalid', merchant.activeRecipient)).toBe(false);
    expect(distinctRecipient(merchant.activeRecipient, 'other')).toBe(true);
  });
});

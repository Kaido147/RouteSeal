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

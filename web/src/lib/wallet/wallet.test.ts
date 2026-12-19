import { Networks } from '@stellar/stellar-sdk';
import { StellarWalletsKit } from '@creit.tech/stellar-wallets-kit';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { RouteSealMappedError } from '../errors/index.ts';
import {
  STELLAR_TESTNET_PASSPHRASE,
  WALLET_CONNECT_LABEL,
  assertTestnetWalletSession,
  assertWalletNetworkMatches,
  createWalletAdapter,
} from './index.ts';

vi.mock('@creit.tech/stellar-wallets-kit/modules/utils', () => ({
  defaultModules: () => [],
}));

const TESTNET_BUYER = 'GCJFFUZEAEGUMUVKSQGMUJPSYEM74F3UN5V5KVQQ4M62Q2PHQPNMA3XH';

afterEach(() => {
  vi.restoreAllMocks();
});

describe('wallet adapter & Testnet session guards (DEC-09, T-30)', () => {
  it('preserves DEC-09 exported constants and adapter methods', () => {
    expect(STELLAR_TESTNET_PASSPHRASE).toBe('Test SDF Network ; September 2015');
    expect(WALLET_CONNECT_LABEL).toBe('Connect Stellar Wallet (Freighter / Varial)');

    const adapter = createWalletAdapter();
    expect(adapter.label).toBe(WALLET_CONNECT_LABEL);
    expect(adapter.networkPassphrase).toBe(STELLAR_TESTNET_PASSPHRASE);
    expect(typeof adapter.checkNetwork).toBe('function');
    expect(typeof adapter.getNetworkPassphrase).toBe('function');
  });

  it('accepts valid Testnet wallet sessions and network passphrases', () => {
    expect(() => assertWalletNetworkMatches(STELLAR_TESTNET_PASSPHRASE)).not.toThrow();
    expect(() =>
      assertTestnetWalletSession({
        address: TESTNET_BUYER,
        networkPassphrase: STELLAR_TESTNET_PASSPHRASE,
      }),
    ).not.toThrow();
  });

  it('blocks signing on Mainnet or mismatched network passphrases (T-30)', () => {
    for (const wrongPassphrase of [Networks.PUBLIC, Networks.FUTURENET, '', 'Standalone Network ; February 2017']) {
      expect(() => assertWalletNetworkMatches(wrongPassphrase)).toThrow(RouteSealMappedError);
      try {
        assertWalletNetworkMatches(wrongPassphrase);
      } catch (err) {
        expect(err).toBeInstanceOf(RouteSealMappedError);
        expect((err as RouteSealMappedError).prdCode).toBe('ERR_WALLET_NETWORK');
        expect((err as RouteSealMappedError).layer).toBe('wallet');
      }
    }

    try {
      assertTestnetWalletSession({
        address: TESTNET_BUYER,
        networkPassphrase: Networks.PUBLIC,
      });
      expect.fail('Expected Mainnet wallet session to be rejected');
    } catch (err) {
      expect(err).toBeInstanceOf(RouteSealMappedError);
      expect((err as RouteSealMappedError).prdCode).toBe('ERR_WALLET_NETWORK');
    }
  });

  it('rejects missing or invalid wallet sessions with ERR_WALLET_UNAVAILABLE', () => {
    for (const bad of [
      null,
      undefined,
      { address: '', networkPassphrase: STELLAR_TESTNET_PASSPHRASE },
      { address: 'NOT_A_STRKEY', networkPassphrase: STELLAR_TESTNET_PASSPHRASE },
      {
        address: 'CDSFQT7BTU75GMJ7RUDGCY4V76ITV42SFBDCX22HCFJ76Z74DA4I644T', // C... contract key
        networkPassphrase: STELLAR_TESTNET_PASSPHRASE,
      },
    ]) {
      try {
        assertTestnetWalletSession(bad);
        expect.fail('Expected invalid session to be rejected');
      } catch (err) {
        expect(err).toBeInstanceOf(RouteSealMappedError);
        expect((err as RouteSealMappedError).prdCode).toBe('ERR_WALLET_UNAVAILABLE');
        expect((err as RouteSealMappedError).layer).toBe('wallet');
      }
    }
  });

  it('disconnects and rejects Mainnet or blank-passphrase PUBLIC wallets during connect() (T-30)', async () => {
    vi.spyOn(StellarWalletsKit, 'init').mockImplementation(() => undefined);
    vi.spyOn(StellarWalletsKit, 'authModal').mockResolvedValue({ address: TESTNET_BUYER });
    const disconnectSpy = vi.spyOn(StellarWalletsKit, 'disconnect').mockResolvedValue(undefined);
    vi.spyOn(StellarWalletsKit, 'getNetwork').mockResolvedValue({
      network: 'PUBLIC',
      networkPassphrase: '',
    });

    const adapter = createWalletAdapter();
    await expect(adapter.connect()).rejects.toMatchObject({
      layer: 'wallet',
      prdCode: 'ERR_WALLET_NETWORK',
    });
    expect(disconnectSpy).toHaveBeenCalledTimes(1);
  });

  it('blocks StellarWalletsKit.signTransaction BEFORE invocation when active wallet switches to Mainnet (T-30)', async () => {
    vi.spyOn(StellarWalletsKit, 'init').mockImplementation(() => undefined);
    vi.spyOn(StellarWalletsKit, 'getNetwork').mockResolvedValue({
      network: 'PUBLIC',
      networkPassphrase: Networks.PUBLIC,
    });
    const kitSignSpy = vi.spyOn(StellarWalletsKit, 'signTransaction');

    const adapter = createWalletAdapter();
    await expect(
      adapter.signTransaction('AAAA_DUMMY_XDR', { address: TESTNET_BUYER }),
    ).rejects.toMatchObject({
      layer: 'wallet',
      prdCode: 'ERR_WALLET_NETWORK',
    });
    expect(kitSignSpy).not.toHaveBeenCalled();
  });

  it('maps modal close during connect() to ERR_WALLET_REJECTED and rejects empty signedTxXdr', async () => {
    vi.spyOn(StellarWalletsKit, 'init').mockImplementation(() => undefined);
    vi.spyOn(StellarWalletsKit, 'authModal').mockRejectedValue({
      code: -1,
      message: 'The user closed the modal.',
    });

    const adapter = createWalletAdapter();
    await expect(adapter.connect()).rejects.toMatchObject({
      layer: 'wallet',
      prdCode: 'ERR_WALLET_REJECTED',
    });

    vi.spyOn(StellarWalletsKit, 'getNetwork').mockResolvedValue({
      network: 'TESTNET',
      networkPassphrase: STELLAR_TESTNET_PASSPHRASE,
    });
    vi.spyOn(StellarWalletsKit, 'signTransaction').mockResolvedValue({
      signedTxXdr: '',
      signerAddress: TESTNET_BUYER,
    });
    await expect(
      adapter.signTransaction('AAAA_DUMMY_XDR', { address: TESTNET_BUYER }),
    ).rejects.toMatchObject({
      layer: 'wallet',
      prdCode: 'ERR_WALLET_UNAVAILABLE',
    });
  });
});

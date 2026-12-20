import { Networks as SdkNetworks, StrKey } from '@stellar/stellar-sdk';
import { Networks as KitNetworks, StellarWalletsKit } from '@creit.tech/stellar-wallets-kit';
import { AlbedoModule } from '@creit.tech/stellar-wallets-kit/modules/albedo';
import { LobstrModule } from '@creit.tech/stellar-wallets-kit/modules/lobstr';
import { RabetModule } from '@creit.tech/stellar-wallets-kit/modules/rabet';
import { VarialModule } from '@creit.tech/stellar-wallets-kit/modules/varial';
import { xBullModule } from '@creit.tech/stellar-wallets-kit/modules/xbull';
import { createRouteSealError, mapRouteSealError } from '../errors/index.ts';

export const STELLAR_TESTNET_PASSPHRASE: string = SdkNetworks.TESTNET;

export const WALLET_CONNECT_LABEL = 'Connect Stellar Wallet (Freighter / Varial)';

export interface WalletSession {
  address: string;
  networkPassphrase: string;
}

export interface WalletAdapter {
  readonly label: string;
  readonly networkPassphrase: string;
  init(): void;
  connect(): Promise<WalletSession>;
  disconnect(): Promise<void>;
  getAddress(): Promise<string | null>;
  getNetworkPassphrase?(): Promise<string | null>;
  checkNetwork?(): Promise<void>;
  signTransaction(xdr: string, opts?: { address?: string }): Promise<{ signedTxXdr: string }>;
}

/**
 * Verifies a wallet's reported network passphrase matches Stellar Testnet (T-30, DEC-09).
 * Throws a structured `ERR_WALLET_NETWORK` error if connected to Mainnet or any other network.
 */
export function assertWalletNetworkMatches(
  networkPassphrase: string,
  expectedPassphrase: string = STELLAR_TESTNET_PASSPHRASE,
): void {
  if (typeof networkPassphrase !== 'string' || networkPassphrase.trim() !== expectedPassphrase) {
    throw createRouteSealError({
      layer: 'wallet',
      prdCode: 'ERR_WALLET_NETWORK',
      title: 'Wrong Stellar Network',
      message: 'Your wallet is not connected to Stellar Testnet. Signing is blocked.',
      recommendedAction: `Switch your Freighter / Varial wallet to Stellar Testnet ("${expectedPassphrase}") and try again.`,
      technicalDetails: `Expected networkPassphrase="${expectedPassphrase}", got "${String(networkPassphrase)}"`,
    });
  }
}

/**
 * Validates that a connected wallet session has a valid Testnet G-address
 * and matches the Stellar Testnet network passphrase (T-30, DEC-09).
 */
export function assertTestnetWalletSession(
  session: WalletSession | null | undefined,
): asserts session is WalletSession {
  if (!session || typeof session.address !== 'string' || session.address.trim().length === 0) {
    throw createRouteSealError({
      layer: 'wallet',
      prdCode: 'ERR_WALLET_UNAVAILABLE',
      title: 'Wallet Not Connected',
      message: 'Connect a Stellar Testnet wallet before signing transactions.',
      recommendedAction:
        'Click "Connect Stellar Wallet (Freighter / Varial)" and select a Stellar Testnet account.',
      technicalDetails: 'Missing or empty WalletSession address',
    });
  }

  if (!StrKey.isValidEd25519PublicKey(session.address)) {
    throw createRouteSealError({
      layer: 'wallet',
      prdCode: 'ERR_WALLET_UNAVAILABLE',
      title: 'Unsupported Wallet Account',
      message: 'Connected wallet returned an invalid Stellar public key.',
      recommendedAction: 'Reconnect a valid Freighter / Varial Stellar Testnet account (G...).',
      technicalDetails: `Invalid Ed25519 public key returned by wallet: "${session.address}"`,
    });
  }

  assertWalletNetworkMatches(session.networkPassphrase, STELLAR_TESTNET_PASSPHRASE);
}

let kitInitialized = false;

function ensureKitInitialized(): void {
  if (kitInitialized) {
    return;
  }
  StellarWalletsKit.init({
    network: KitNetworks.TESTNET,
    modules: [
      new VarialModule(),
      new xBullModule(),
      new AlbedoModule(),
      new LobstrModule(),
      new RabetModule(),
    ],
  });
  kitInitialized = true;
}

export function createWalletAdapter(): WalletAdapter {
  const getNetworkPassphrase = async (): Promise<string | null> => {
    if (!kitInitialized) {
      return null;
    }
    try {
      const result = await StellarWalletsKit.getNetwork();
      if (typeof result?.networkPassphrase === 'string' && result.networkPassphrase.trim().length > 0) {
        return result.networkPassphrase.trim();
      }
      if (typeof result?.network === 'string' && result.network.trim().length > 0) {
        const normalizedNetwork = result.network.trim().toUpperCase();
        return normalizedNetwork === 'TESTNET' ? STELLAR_TESTNET_PASSPHRASE : result.network.trim();
      }
      return null;
    } catch {
      // Some wallet modules do not expose getNetwork(); caller still pins Testnet passphrase on signTransaction.
      return null;
    }
  };

  const checkNetwork = async (): Promise<void> => {
    assertWalletNetworkMatches(STELLAR_TESTNET_PASSPHRASE, STELLAR_TESTNET_PASSPHRASE);
    const activePassphrase = await getNetworkPassphrase();
    if (activePassphrase !== null) {
      assertWalletNetworkMatches(activePassphrase, STELLAR_TESTNET_PASSPHRASE);
    }
  };

  return {
    label: WALLET_CONNECT_LABEL,
    networkPassphrase: STELLAR_TESTNET_PASSPHRASE,

    init(): void {
      ensureKitInitialized();
    },

    async connect(): Promise<WalletSession> {
      ensureKitInitialized();
      try {
        const { address } = await StellarWalletsKit.authModal();
        const detectedPassphrase = (await getNetworkPassphrase()) ?? STELLAR_TESTNET_PASSPHRASE;
        const session: WalletSession = {
          address,
          networkPassphrase: detectedPassphrase,
        };
        try {
          assertTestnetWalletSession(session);
        } catch (validationErr) {
          // Ensure a rejected Mainnet/Futurenet or invalid session is never left active in kit state.
          await StellarWalletsKit.disconnect().catch(() => undefined);
          throw validationErr;
        }
        return session;
      } catch (err) {
        throw createRouteSealError(mapRouteSealError(err));
      }
    },

    async disconnect(): Promise<void> {
      ensureKitInitialized();
      await StellarWalletsKit.disconnect();
    },

    async getAddress(): Promise<string | null> {
      if (!kitInitialized) {
        return null;
      }
      try {
        const { address } = await StellarWalletsKit.getAddress();
        return address || null;
      } catch {
        return null;
      }
    },

    getNetworkPassphrase,
    checkNetwork,

    async signTransaction(
      xdr: string,
      opts?: { address?: string },
    ): Promise<{ signedTxXdr: string }> {
      ensureKitInitialized();
      await checkNetwork();
      try {
        const result = await StellarWalletsKit.signTransaction(xdr, {
          networkPassphrase: STELLAR_TESTNET_PASSPHRASE,
          address: opts?.address,
        });
        if (typeof result?.signedTxXdr !== 'string' || result.signedTxXdr.trim().length === 0) {
          throw createRouteSealError({
            layer: 'wallet',
            prdCode: 'ERR_WALLET_UNAVAILABLE',
            title: 'Invalid Signed Transaction',
            message: 'Wallet did not return a signed transaction envelope.',
            recommendedAction: 'Unlock your Freighter / Varial Testnet wallet and retry.',
            technicalDetails: 'StellarWalletsKit.signTransaction returned empty signedTxXdr',
          });
        }
        return { signedTxXdr: result.signedTxXdr };
      } catch (err) {
        throw createRouteSealError(mapRouteSealError(err));
      }
    },
  };
}

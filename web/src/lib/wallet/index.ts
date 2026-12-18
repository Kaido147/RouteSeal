import { Networks as SdkNetworks } from '@stellar/stellar-sdk';
import { Networks as KitNetworks, StellarWalletsKit } from '@creit.tech/stellar-wallets-kit';
import { defaultModules } from '@creit.tech/stellar-wallets-kit/modules/utils';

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
  signTransaction(xdr: string, opts?: { address?: string }): Promise<{ signedTxXdr: string }>;
}

let kitInitialized = false;

function ensureKitInitialized(): void {
  if (kitInitialized) {
    return;
  }
  StellarWalletsKit.init({
    network: KitNetworks.TESTNET,
    modules: defaultModules(),
  });
  kitInitialized = true;
}

export function createWalletAdapter(): WalletAdapter {
  return {
    label: WALLET_CONNECT_LABEL,
    networkPassphrase: STELLAR_TESTNET_PASSPHRASE,

    init(): void {
      ensureKitInitialized();
    },

    async connect(): Promise<WalletSession> {
      ensureKitInitialized();
      const { address } = await StellarWalletsKit.authModal();
      return {
        address,
        networkPassphrase: STELLAR_TESTNET_PASSPHRASE,
      };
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

    async signTransaction(xdr: string, opts?: { address?: string }): Promise<{ signedTxXdr: string }> {
      ensureKitInitialized();
      const result = await StellarWalletsKit.signTransaction(xdr, {
        networkPassphrase: STELLAR_TESTNET_PASSPHRASE,
        address: opts?.address,
      });
      return { signedTxXdr: result.signedTxXdr };
    },
  };
}

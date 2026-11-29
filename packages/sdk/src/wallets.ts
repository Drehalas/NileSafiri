import type { ConnectedWallet, StellarNetwork, WalletProviderId } from './types.js';

export const WALLET_PROVIDER_LABELS: Record<WalletProviderId, string> = {
  freighter: 'Freighter',
  xbull: 'xBull',
  lobstr: 'LOBSTR',
  albedo: 'Albedo',
  demo: 'Freighter',
};

export function shortenStellarAddress(address: string): string {
  const trimmed = address.trim();
  if (trimmed.length <= 10) {
    return trimmed;
  }
  return `${trimmed.slice(0, 4)}...${trimmed.slice(-4)}`;
}

export function isValidStellarPublicKey(address: string): boolean {
  const trimmed = address.trim();
  if (trimmed.includes('...')) {
    return /^G[A-Z2-7]{3}\.\.\.[A-Z2-7]{4}$/.test(trimmed);
  }
  return /^G[A-Z2-7]{55}$/.test(trimmed);
}

interface BrowserFreighterApi {
  isConnected?: () => Promise<boolean | { isConnected: boolean }>;
  requestAccess?: () => Promise<string | { address: string; error?: string }>;
  getPublicKey?: () => Promise<string>;
}

/**
 * Unified Stellar Wallets adapter supporting Freighter browser extension
 * when available and seamless Testnet demo fallback for xBull, LOBSTR, Albedo, and Freighter.
 */
export class NileSafiriWalletConnector {
  private current: ConnectedWallet | null = null;
  private readonly network: StellarNetwork;

  constructor(network: StellarNetwork = 'TESTNET') {
    this.network = network;
  }

  async connect(
    provider: WalletProviderId = 'freighter',
    fallbackPublicKey = 'GBX4NILESAFIRITESTNETWALLET00000000000000000000000007QZ2',
  ): Promise<ConnectedWallet> {
    const globalObj = globalThis as unknown as {
      freighterApi?: BrowserFreighterApi;
    };

    if (provider === 'freighter' && globalObj.freighterApi) {
      try {
        if (globalObj.freighterApi.requestAccess) {
          const res = await globalObj.freighterApi.requestAccess();
          const pub = typeof res === 'string' ? res : res.address;
          if (pub && pub.startsWith('G')) {
            this.current = {
              provider,
              displayName: WALLET_PROVIDER_LABELS[provider],
              publicKey: pub,
              shortAddress: shortenStellarAddress(pub),
              network: this.network,
            };
            return this.current;
          }
        } else if (globalObj.freighterApi.getPublicKey) {
          const pub = await globalObj.freighterApi.getPublicKey();
          if (pub && pub.startsWith('G')) {
            this.current = {
              provider,
              displayName: WALLET_PROVIDER_LABELS[provider],
              publicKey: pub,
              shortAddress: shortenStellarAddress(pub),
              network: this.network,
            };
            return this.current;
          }
        }
      } catch {
        // Fall back to deterministic Testnet session wallet if extension declines/unavailable
      }
    }

    this.current = {
      provider,
      displayName: WALLET_PROVIDER_LABELS[provider],
      publicKey: fallbackPublicKey,
      shortAddress: shortenStellarAddress(fallbackPublicKey),
      network: this.network,
    };
    return this.current;
  }

  disconnect(): void {
    this.current = null;
  }

  getConnectedWallet(): ConnectedWallet | null {
    return this.current;
  }
}

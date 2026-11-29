/**
 * Celo & OpacusPay Protocol Configuration
 * Official Celo Mainnet (42220) and Celo Sepolia (11142220) addresses
 */

export interface TokenConfig {
  symbol: string;
  name: string;
  address: `0x${string}`;
  decimals: number;
  isFeeCurrency: boolean;
  adapterAddress?: `0x${string}`; // Required for 6-decimal tokens in feeCurrency field
}

export interface NetworkConfig {
  chainId: number;
  name: string;
  rpcUrl: string;
  blockExplorer: string;
  tokens: Record<string, TokenConfig>;
  contracts: {
    federatedAttestations: `0x${string}`;
    odisPayments: `0x${string}`;
    opacusEscrow?: `0x${string}`;
  };
  x402FacilitatorUrl: string;
}

export const CELO_MAINNET: NetworkConfig = {
  chainId: 42220,
  name: 'Celo Mainnet',
  rpcUrl: 'https://forno.celo.org',
  blockExplorer: 'https://celoscan.io',
  tokens: {
    USDm: {
      symbol: 'USDm',
      name: 'Mento cUSD',
      address: '0x765DE816845861e75A25fCA122bb6898B8B1282a',
      decimals: 18,
      isFeeCurrency: true, // 18 decimals, native fee currency
    },
    USDC: {
      symbol: 'USDC',
      name: 'USD Coin',
      address: '0xcebA9300f2b948710d2653dD7B07f33A8B32118C',
      decimals: 6,
      isFeeCurrency: true,
      adapterAddress: '0x2F25deB3848C207fc8E0c34035B3Ba7fC157602B', // Fee adapter for 6 decimals
    },
    USDT: {
      symbol: 'USDT',
      name: 'Tether USD',
      address: '0x48065fbBE25f71C9282ddf5e1cD6D6A887483D5e',
      decimals: 6,
      isFeeCurrency: true,
      adapterAddress: '0x48065fbBE25f71C9282ddf5e1cD6D6A887483D5e',
    },
    CELO: {
      symbol: 'CELO',
      name: 'Celo Native',
      address: '0x471EcE3750Da237f93B8E339c536989b8978a438',
      decimals: 18,
      isFeeCurrency: true,
    },
  },
  contracts: {
    federatedAttestations: '0x0aD5b1d0C25ecF6266Dd951403723B2687d6aff2',
    odisPayments: '0xAE6B29f31B96e61DdDc792f45fDa4e4F0356D0CB',
  },
  x402FacilitatorUrl: 'https://api.x402.celo.org',
};

export const CELO_SEPOLIA: NetworkConfig = {
  chainId: 11142220,
  name: 'Celo Sepolia Testnet',
  rpcUrl: 'https://forno.celo-sepolia.celo-testnet.org',
  blockExplorer: 'https://sepolia.celoscan.io',
  tokens: {
    USDC: {
      symbol: 'USDC',
      name: 'USD Coin (Testnet)',
      address: '0x01C5C0122039549AD1493B8220cABEdD739BC44E',
      decimals: 6,
      isFeeCurrency: true,
      adapterAddress: '0x01C5C0122039549AD1493B8220cABEdD739BC44E',
    },
    USDm: {
      symbol: 'USDm',
      name: 'cUSD (Testnet)',
      address: '0x874069Fa1Eb16D44d622F2e0Ca25eeA172369bC1',
      decimals: 18,
      isFeeCurrency: true,
    },
  },
  contracts: {
    federatedAttestations: '0x70c0747120aCdf03534C15A1A5c09774Fea77063',
    odisPayments: '0x64517E40a1C93836323378290Ec8F285698ec944',
  },
  x402FacilitatorUrl: 'https://api.x402.sepolia.celo.org',
};

export const MINIPAY_DEEPLINKS = {
  addCash: 'https://link.minipay.xyz/add_cash?tokens=USDM,USDT,USDC',
  browse: (url: string) => `https://link.minipay.xyz/browse?url=${encodeURIComponent(url)}`,
  discover: 'https://link.minipay.xyz/discover',
  receipt: (txHash: string) => `https://link.minipay.xyz/receipt?tx=${txHash}&celebrate`,
  qr: 'https://link.minipay.xyz/qr',
  inviteFriends: 'https://link.minipay.xyz/invite_friends',
  balance: 'https://link.minipay.xyz/balance',
};

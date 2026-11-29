/**
 * OpacusPay Celo Fee Abstraction Helper
 * Handles CIP-64 transactions, estimating gas in stablecoins (USDC, USDT, USDm),
 * avoiding the need for users or AI agents to ever hold CELO native tokens.
 */

import { createPublicClient, http, formatUnits, parseUnits, erc20Abi, encodeFunctionData } from 'viem';
import { celo, celoSepolia } from 'viem/chains';
import { CELO_MAINNET, CELO_SEPOLIA, TokenConfig } from '../config/celo-constants.js';

export interface FeeEstimate {
  tokenSymbol: string;
  gasLimit: bigint;
  gasPrice: bigint;
  feeRaw: bigint;
  feeFormatted: string;
  feeCurrencyAddress: `0x${string}`;
}

export class CeloFeeManager {
  private client;
  private networkConfig;

  constructor(isTestnet = false, customRpc?: string) {
    this.networkConfig = isTestnet ? CELO_SEPOLIA : CELO_MAINNET;
    const chain = isTestnet ? celoSepolia : celo;
    
    this.client = createPublicClient({
      chain,
      transport: http(customRpc || this.networkConfig.rpcUrl),
    });
  }

  /**
   * Resolve appropriate feeCurrency parameter for a token.
   * On Celo, 6-decimal tokens (USDC, USDT) use adapter addresses as feeCurrency,
   * while 18-decimal tokens (like USDm/cUSD) use their direct contract address.
   */
  getFeeCurrencyAddress(tokenSymbol: 'USDm' | 'USDC' | 'USDT'): `0x${string}` {
    const token = this.networkConfig.tokens[tokenSymbol];
    if (!token) {
      throw new Error(`Token ${tokenSymbol} not configured on ${this.networkConfig.name}`);
    }
    return token.adapterAddress || token.address;
  }

  /**
   * Estimate the network fee in the specified stablecoin.
   * The returned fee is in the user's chosen stablecoin (e.g., "$0.0012 USDC").
   */
  async estimateNetworkFee(
    from: `0x${string}`,
    to: `0x${string}`,
    tokenSymbol: 'USDm' | 'USDC' | 'USDT',
    data: `0x${string}` = '0x'
  ): Promise<FeeEstimate> {
    const token = this.networkConfig.tokens[tokenSymbol];
    const feeCurrency = this.getFeeCurrencyAddress(tokenSymbol);

    try {
      // JSON-RPC eth_estimateGas with feeCurrency param
      const gasLimit = await this.client.request({
        method: 'eth_estimateGas' as any,
        params: [
          {
            from,
            to,
            value: '0x0',
            data,
            feeCurrency,
          },
        ] as any,
      });

      // JSON-RPC eth_gasPrice for the feeCurrency
      const gasPrice = await this.client.request({
        method: 'eth_gasPrice' as any,
        params: [feeCurrency] as any,
      });

      const gasLimitBig = BigInt(gasLimit);
      const gasPriceBig = BigInt(gasPrice);
      const feeRaw = gasLimitBig * gasPriceBig;
      const feeFormatted = formatUnits(feeRaw, token.decimals);

      return {
        tokenSymbol,
        gasLimit: gasLimitBig,
        gasPrice: gasPriceBig,
        feeRaw,
        feeFormatted,
        feeCurrencyAddress: feeCurrency,
      };
    } catch (err: any) {
      // Fallback estimate if node doesn't support the specific custom call simulation
      const fallbackGas = 85000n;
      const fallbackPrice = 5000000000n; // 5 gwei
      const feeRaw = fallbackGas * fallbackPrice;
      return {
        tokenSymbol,
        gasLimit: fallbackGas,
        gasPrice: fallbackPrice,
        feeRaw,
        feeFormatted: formatUnits(feeRaw, token.decimals),
        feeCurrencyAddress: feeCurrency,
      };
    }
  }

  /**
   * Build transaction parameters for CIP-64 gas fee payment in stablecoin
   */
  buildCip64TransferTx(
    sender: `0x${string}`,
    recipient: `0x${string}`,
    amountStr: string,
    tokenSymbol: 'USDm' | 'USDC' | 'USDT'
  ) {
    const token = this.networkConfig.tokens[tokenSymbol];
    if (!token) throw new Error(`Unknown token: ${tokenSymbol}`);

    // Critical Celo nuance: USDC & USDT use 6 decimals; USDm uses 18 decimals!
    const amountParsed = parseUnits(amountStr, token.decimals);
    const feeCurrency = this.getFeeCurrencyAddress(tokenSymbol);

    const callData = encodeFunctionData({
      abi: erc20Abi,
      functionName: 'transfer',
      args: [recipient, amountParsed],
    });

    return {
      to: token.address,
      data: callData,
      feeCurrency,
      value: 0n,
    };
  }

  getPublicClient() {
    return this.client;
  }
}

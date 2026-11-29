/**
 * x402 HTTP-Native Agent Payment Middleware for OpacusPay on Celo
 * 
 * Implements the x402 protocol: AI agents and apps pay per HTTP request
 * with stablecoins (USDC/USDT) on Celo. Sub-second settlement, $0.001 gas.
 * 
 * Flow:
 * 1. Client → Server: GET /premium
 * 2. Server → Client: 402 Payment Required (with pricing headers)
 * 3. Client signs EIP-3009 transferWithAuthorization
 * 4. Client → Server: GET /premium + PAYMENT-SIGNATURE header
 * 5. Server → Celo Facilitator: verify + settle
 * 6. Server → Client: 200 OK + content
 */

import { Request, Response, NextFunction } from 'express';
import { CELO_MAINNET, CELO_SEPOLIA } from '../config/celo-constants.js';

export interface X402RouteConfig {
  path: string;
  method: 'GET' | 'POST' | 'PUT' | 'DELETE';
  priceUsd: string;           // e.g. "0.01"
  tokenSymbol: 'USDC' | 'USDT';
  payTo: `0x${string}`;       // seller's payout address
  description: string;
}

export interface X402PaymentHeaders {
  'X-Payment-Required': 'true';
  'X-Payment-Network': string;
  'X-Payment-Asset': string;
  'X-Payment-Amount': string;
  'X-Payment-PayTo': string;
  'X-Payment-Description': string;
  'X-Payment-Facilitator': string;
}

export class X402Middleware {
  private facilitatorUrl: string;
  private apiKey: string;
  private isTestnet: boolean;
  private networkConfig;

  constructor(
    apiKey: string,
    isTestnet = false
  ) {
    this.apiKey = apiKey;
    this.isTestnet = isTestnet;
    this.networkConfig = isTestnet ? CELO_SEPOLIA : CELO_MAINNET;
    this.facilitatorUrl = this.networkConfig.x402FacilitatorUrl;
  }

  /**
   * Create Express middleware that gates endpoints behind x402 stablecoin payments.
   */
  createPaywall(routes: X402RouteConfig[]) {
    const routeMap = new Map<string, X402RouteConfig>();
    for (const route of routes) {
      routeMap.set(`${route.method} ${route.path}`, route);
    }

    return async (req: Request, res: Response, next: NextFunction) => {
      const routeKey = `${req.method} ${req.path}`;
      const routeConfig = routeMap.get(routeKey);

      // Not a paid route — pass through
      if (!routeConfig) return next();

      const paymentSignature = req.headers['payment-signature'] as string;

      // No payment attached → return 402 with pricing info
      if (!paymentSignature) {
        return this.send402(res, routeConfig);
      }

      // Verify and settle the payment
      try {
        const verified = await this.verifyPayment(paymentSignature, routeConfig);
        if (!verified.valid) {
          return res.status(402).json({
            error: 'Payment verification failed',
            reason: verified.reason,
          });
        }

        const settled = await this.settlePayment(paymentSignature, routeConfig);
        if (!settled.success) {
          return res.status(402).json({
            error: 'Settlement failed',
            reason: settled.reason,
          });
        }

        // Attach settlement receipt to response
        res.setHeader('X-Payment-Receipt', settled.txHash || 'pending');
        res.setHeader('X-Payment-Settled', 'true');

        return next();
      } catch (err: any) {
        console.error('[x402] Payment processing error:', err.message);
        return res.status(500).json({
          error: 'Payment processing error',
          message: err.message,
        });
      }
    };
  }

  /**
   * Send 402 Payment Required response with pricing details.
   */
  private send402(res: Response, route: X402RouteConfig): void {
    const token = this.networkConfig.tokens[route.tokenSymbol];
    const chainId = this.networkConfig.chainId;

    // Convert human-readable price to token units
    const amountInUnits = Math.round(parseFloat(route.priceUsd) * Math.pow(10, token.decimals));

    const headers: X402PaymentHeaders = {
      'X-Payment-Required': 'true',
      'X-Payment-Network': `eip155:${chainId}`,
      'X-Payment-Asset': token.address,
      'X-Payment-Amount': amountInUnits.toString(),
      'X-Payment-PayTo': route.payTo,
      'X-Payment-Description': route.description,
      'X-Payment-Facilitator': this.facilitatorUrl,
    };

    Object.entries(headers).forEach(([key, value]) => {
      res.setHeader(key, value);
    });

    res.status(402).json({
      status: 402,
      message: 'Payment Required',
      protocol: 'x402',
      payment: {
        scheme: 'exact',
        network: `eip155:${chainId}`,
        asset: token.address,
        assetSymbol: route.tokenSymbol,
        assetDecimals: token.decimals,
        amount: amountInUnits.toString(),
        amountUsd: route.priceUsd,
        payTo: route.payTo,
        facilitator: this.facilitatorUrl,
        description: route.description,
      },
    });
  }

  /**
   * Verify payment signature with the Celo x402 facilitator.
   */
  private async verifyPayment(
    signature: string,
    route: X402RouteConfig
  ): Promise<{ valid: boolean; reason?: string }> {
    try {
      const response = await fetch(`${this.facilitatorUrl}/verify`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          payment: signature,
          route: {
            network: `eip155:${this.networkConfig.chainId}`,
            asset: this.networkConfig.tokens[route.tokenSymbol].address,
            amount: route.priceUsd,
            payTo: route.payTo,
          },
        }),
      });

      if (!response.ok) {
        return { valid: false, reason: `Facilitator returned ${response.status}` };
      }

      const data = await response.json();
      return { valid: data.valid === true };
    } catch (err: any) {
      return { valid: false, reason: err.message };
    }
  }

  /**
   * Settle the payment on-chain via Celo facilitator.
   * Requires X402_API_KEY for /settle endpoint.
   */
  private async settlePayment(
    signature: string,
    route: X402RouteConfig
  ): Promise<{ success: boolean; txHash?: string; reason?: string }> {
    try {
      const response = await fetch(`${this.facilitatorUrl}/settle`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-API-Key': this.apiKey,
        },
        body: JSON.stringify({
          payment: signature,
          route: {
            network: `eip155:${this.networkConfig.chainId}`,
            asset: this.networkConfig.tokens[route.tokenSymbol].address,
            amount: route.priceUsd,
            payTo: route.payTo,
          },
        }),
      });

      if (response.status === 401) {
        return { success: false, reason: 'Invalid or missing X402 API key' };
      }
      if (response.status === 402) {
        return { success: false, reason: 'x402 facilitator balance insufficient — top up at x402.celo.org' };
      }

      const data = await response.json();
      return {
        success: data.settled === true,
        txHash: data.txHash,
      };
    } catch (err: any) {
      return { success: false, reason: err.message };
    }
  }
}

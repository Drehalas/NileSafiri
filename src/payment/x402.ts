/**
 * Opacus Payment Protocol (OpacusPay)
 * HTTP request/response with USDC micropayments
 * 
 * Features:
 * - USDC stablecoin (no volatility)
 * - Micropayments from 0.00001 USDC
 * - 0G chain (low-cost)
 * - Encrypted requests (privacy)
 */

import { ethers } from 'ethers';
import { PaymentRequest, PaymentReceipt, ServiceEndpoint, AgentIdentity } from '../types';
import { OGChainClient } from '../chain/0g';
import { SecurityManager } from '../crypto/security';

// ERC20 USDC ABI (minimal)
const USDC_ABI = [
  'function transfer(address to, uint256 amount) external returns (bool)',
  'function approve(address spender, uint256 amount) external returns (bool)',
  'function balanceOf(address account) external view returns (uint256)',
  'function allowance(address owner, address spender) external view returns (uint256)',
  'function decimals() external view returns (uint8)'
];

export class OpacusPaymentManager {
  private usdcContract?: ethers.Contract;
  private receipts: Map<string, PaymentReceipt> = new Map();
  private endpoints: Map<string, ServiceEndpoint> = new Map();
  
  constructor(
    private chainClient: OGChainClient,
    private security: SecurityManager,
    private usdcAddress?: string
  ) {}
  
  /**
   * Initialize USDC contract
   */
  async init(usdcAddress: string) {
    this.usdcAddress = usdcAddress;
    const provider = (this.chainClient as any).provider;
    const signer = (this.chainClient as any).signer;
    
    if (!signer) throw new Error('No signer configured');
    this.usdcContract = new ethers.Contract(usdcAddress, USDC_ABI, signer);
  }
  
  /**
   * Create payment request for HTTP service
   * Similar to x402 but with USDC
   */
  createPaymentRequest(
    from: string,
    to: string,
    amountUSDC: string,
    memo?: string,
    expiresIn?: number
  ): PaymentRequest {
    return {
      id: this.security.generateNonce(),
      from,
      to,
      amount: amountUSDC,
      token: 'USDC',
      memo,
      expires: expiresIn ? Date.now() + expiresIn : undefined
    };
  }
  
  /**
   * Pay for HTTP request (x402-style)
   * Returns receipt that can be included in HTTP header
   */
  async payForRequest(request: PaymentRequest): Promise<PaymentReceipt> {
    if (!this.usdcContract) throw new Error('USDC not initialized');
    
    // Check expiration
    if (request.expires && Date.now() > request.expires) {
      throw new Error('Payment request expired');
    }
    
    // Parse amount (USDC has 6 decimals, not 18!)
    const amount = ethers.parseUnits(request.amount, 6);
    
    // Transfer USDC
    const tx = await this.usdcContract.transfer(request.to, amount);
    const receipt = await tx.wait();
    
    const paymentReceipt: PaymentReceipt = {
      requestId: request.id,
      txHash: receipt.hash,
      from: request.from,
      to: request.to,
      amount: request.amount,
      token: 'USDC',
      timestamp: Date.now(),
      gasUsed: receipt.gasUsed,
      confirmed: true
    };
    
    // Store receipt
    this.receipts.set(request.id, paymentReceipt);
    
    return paymentReceipt;
  }
  
  /**
   * Make paid HTTP request (x402-style)
   */
  async request(
    url: string,
    options: {
      method?: string;
      headers?: Record<string, string>;
      body?: any;
      payment: {
        to: string;
        amount: string;
      };
    }
  ): Promise<{
    response: Response;
    receipt: PaymentReceipt;
    cost: string;
  }> {
    // Create payment request
    const paymentReq = this.createPaymentRequest(
      '', // Will be filled by wallet
      options.payment.to,
      options.payment.amount,
      `Payment for ${url}`,
      60000 // 1 minute expiry
    );
    
    // Pay first
    const receipt = await this.payForRequest(paymentReq);
    
    // Make HTTP request with payment proof in header
    const headers = {
      ...options.headers,
      'X-Payment-Hash': receipt.txHash,
      'X-Payment-Amount': receipt.amount,
      'X-Payment-Token': 'USDC',
      'X-Payment-Request-Id': receipt.requestId
    };
    
    const response = await fetch(url, {
      method: options.method || 'GET',
      headers,
      body: options.body ? JSON.stringify(options.body) : undefined
    });
    
    return {
      response,
      receipt,
      cost: receipt.amount
    };
  }
  
  /**
   * Verify payment receipt (server-side)
   */
  async verifyPayment(receipt: PaymentReceipt): Promise<boolean> {
    if (!this.usdcContract) throw new Error('USDC not initialized');
    
    try {
      // Get transaction from chain
      const provider = (this.chainClient as any).provider;
      const tx = await provider.getTransaction(receipt.txHash);
      const txReceipt = await provider.getTransactionReceipt(receipt.txHash);
      
      if (!tx || !txReceipt) return false;
      
      // Verify transaction details
      if (txReceipt.to?.toLowerCase() !== this.usdcAddress?.toLowerCase()) {
        return false;
      }
      
      // Decode transfer data
      const iface = new ethers.Interface(USDC_ABI);
      const decoded = iface.parseTransaction({ data: tx.data, value: tx.value });
      
      if (!decoded || decoded.name !== 'transfer') return false;
      
      const transferTo = decoded.args[0].toLowerCase();
      const transferAmount = decoded.args[1];
      
      // Verify recipient and amount
      const expectedAmount = ethers.parseUnits(receipt.amount, 6);
      return transferTo === receipt.to.toLowerCase() && 
             transferAmount === expectedAmount;
    } catch (err) {
      return false;
    }
  }
  
  /**
   * Get USDC balance
   */
  async getBalance(address?: string): Promise<string> {
    if (!this.usdcContract) throw new Error('USDC not initialized');
    
    const balance = await this.usdcContract.balanceOf(address);
    return ethers.formatUnits(balance, 6); // USDC has 6 decimals
  }
  
  /**
   * Register service endpoint
   */
  registerEndpoint(endpoint: ServiceEndpoint) {
    this.endpoints.set(endpoint.id, endpoint);
  }
  
  /**
   * Get endpoint pricing
   */
  getEndpoint(id: string): ServiceEndpoint | undefined {
    return this.endpoints.get(id);
  }
  
  /**
   * Calculate cost for request
   */
  calculateRequestCost(
    endpoint: ServiceEndpoint,
    dataSize: number,
    duration?: number
  ): string {
    const perRequest = parseFloat(endpoint.pricing.perRequest);
    const perKB = parseFloat(endpoint.pricing.perKB);
    const perMinute = endpoint.pricing.perMinute ? parseFloat(endpoint.pricing.perMinute) : 0;
    
    let total = perRequest;
    total += (dataSize / 1024) * perKB;
    
    if (duration && perMinute > 0) {
      total += (duration / 60000) * perMinute;
    }
    
    return total.toFixed(6);
  }
  
  /**
   * Get payment receipt
   */
  getReceipt(requestId: string): PaymentReceipt | undefined {
    return this.receipts.get(requestId);
  }
  
  /**
   * Get all receipts
   */
  getAllReceipts(): PaymentReceipt[] {
    return Array.from(this.receipts.values());
  }
  
  /**
   * Express middleware for HTTP servers (x402-style)
   */
  createMiddleware() {
    return async (req: any, res: any, next: any) => {
      const paymentHash = req.headers['x-payment-hash'];
      const paymentAmount = req.headers['x-payment-amount'];
      const paymentRequestId = req.headers['x-payment-request-id'];
      
      if (!paymentHash || !paymentAmount || !paymentRequestId) {
        return res.status(402).json({
          error: 'Payment Required',
          message: 'Include X-Payment-Hash, X-Payment-Amount, X-Payment-Request-Id headers',
          acceptedTokens: ['USDC'],
          pricing: {
            perRequest: '0.01',
            perKB: '0.001'
          }
        });
      }
      
      // Verify payment
      const receipt: PaymentReceipt = {
        requestId: paymentRequestId,
        txHash: paymentHash,
        from: req.headers['x-payment-from'] || '',
        to: req.headers['x-payment-to'] || '',
        amount: paymentAmount,
        token: 'USDC',
        timestamp: Date.now(),
        gasUsed: 0n,
        confirmed: false
      };
      
      const valid = await this.verifyPayment(receipt);
      
      if (!valid) {
        return res.status(402).json({
          error: 'Invalid Payment',
          message: 'Payment verification failed'
        });
      }
      
      // Attach receipt to request
      (req as any).paymentReceipt = receipt;
      next();
    };
  }
}

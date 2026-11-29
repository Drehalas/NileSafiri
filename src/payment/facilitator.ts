/**
 * OpacusPay Facilitator - Gasless Payment Support (Ethers v6)
 */

import { ethers } from 'ethers';

const ESCROW_V3_ABI = [
  'function lockPayment(bytes32 escrowId, address payee, bytes32 datagramHash) external payable',
  'function getUserNonce(address user) external view returns (uint256)',
  'function RELAYER_FEE_BPS() external view returns (uint256)'
];

export interface GaslessPaymentRequest {
  payer: string;
  payee: string;
  amount: string;
  nonce: number;
  datagramHash: string;
  escrowId: string;
  signature?: {
    v: number;
    r: string;
    s: string;
  };
}

export interface FacilitatorConfig {
  escrowV3Address: string;
  relayerUrl: string;
  chainId: number;
  provider: ethers.Provider;
  signer?: ethers.Signer;
}

export interface PaymentResult {
  escrowId: string;
  txHash?: string;
  gasless: boolean;
  relayerFee?: string;
  timestamp: number;
}

export class OpacusPayFacilitator {
  private escrowContract?: ethers.Contract;
  private relayerFeeBps?: bigint;
  
  constructor(private config: FacilitatorConfig) {}
  
  async init(): Promise<void> {
    this.escrowContract = new ethers.Contract(
      this.config.escrowV3Address,
      ESCROW_V3_ABI,
      this.config.provider
    );
    
    this.relayerFeeBps = await this.escrowContract.RELAYER_FEE_BPS();
    
    console.log('✅ OpacusPayFacilitator initialized');
    console.log(`   Escrow: ${this.config.escrowV3Address}`);
    console.log(`   Relayer Fee: ${Number(this.relayerFeeBps!) / 100}%`);
  }
  
  async lockPayment(
    payee: string,
    amount: string,
    datagramHash: string
  ): Promise<PaymentResult> {
    if (!this.config.signer) {
      throw new Error('Signer required for standard payment');
    }
    
    const escrowId = ethers.id(`escrow-${Date.now()}-${Math.random()}`);
    const contract = this.escrowContract!.connect(this.config.signer) as ethers.Contract;
    
    const tx = await contract.lockPayment(
      escrowId,
      payee,
      datagramHash,
      { value: amount }
    );
    
    await tx.wait();
    
    return {
      escrowId,
      txHash: tx.hash,
      gasless: false,
      timestamp: Date.now()
    };
  }
  
  async getUserNonce(user: string): Promise<bigint> {
    return await this.escrowContract!.getUserNonce(user);
  }
  
  calculateGaslessCost(amount: string): {
    paymentAmount: bigint;
    relayerFee: bigint;
    totalCost: bigint;
  } {
    const paymentAmount = BigInt(amount);
    const relayerFee = (paymentAmount * this.relayerFeeBps!) / 10000n;
    const totalCost = paymentAmount + relayerFee;
    
    return {
      paymentAmount,
      relayerFee,
      totalCost
    };
  }
}

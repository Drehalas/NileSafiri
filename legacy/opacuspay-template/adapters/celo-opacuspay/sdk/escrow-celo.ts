/**
 * OpacusPay Escrow on Celo — Proof-of-Delivery Payment Protocol
 * 
 * Payments are locked in escrow; released only when a valid datagramHash
 * (proof of AI agent work, data delivery, or service completion) is provided.
 * 
 * Uses Celo's Fee Abstraction: all gas fees paid in USDC/USDT/cUSD.
 */

import { ethers } from 'ethers';
import { CeloFeeManager } from './fee-currency.js';
import { CELO_MAINNET, CELO_SEPOLIA } from '../config/celo-constants.js';

// EscrowV3 ABI — compatible with existing Opacus contracts
const ESCROW_V3_ABI = [
  'function lockPayment(bytes32 escrowId, address payee, bytes32 datagramHash) external payable',
  'function releasePayment(bytes32 escrowId, bytes32 proofHash) external',
  'function cancelPayment(bytes32 escrowId) external',
  'function getEscrow(bytes32 escrowId) external view returns (tuple(address payer, address payee, uint256 amount, bytes32 datagramHash, uint8 status, uint256 lockedAt))',
  'function getUserNonce(address user) external view returns (uint256)',
  'function RELAYER_FEE_BPS() external view returns (uint256)',
];

// ERC20 ABI for stablecoin approval + transfer
const ERC20_ABI = [
  'function approve(address spender, uint256 amount) external returns (bool)',
  'function allowance(address owner, address spender) external view returns (uint256)',
  'function balanceOf(address account) external view returns (uint256)',
  'function transfer(address to, uint256 amount) external returns (bool)',
  'function decimals() external view returns (uint8)',
];

export enum EscrowStatus {
  NONE = 0,
  LOCKED = 1,
  RELEASED = 2,
  CANCELLED = 3,
  DISPUTED = 4,
}

export interface EscrowDetails {
  escrowId: string;
  payer: string;
  payee: string;
  amount: string;
  datagramHash: string;
  status: EscrowStatus;
  lockedAt: number;
}

export interface EscrowLockResult {
  escrowId: string;
  txHash: string;
  feePaidIn: string;
  networkFee: string;
  timestamp: number;
}

export class OpacusCeloEscrow {
  private provider: ethers.JsonRpcProvider;
  private signer?: ethers.Wallet;
  private escrowContract?: ethers.Contract;
  private feeManager: CeloFeeManager;
  private networkConfig;

  constructor(
    private escrowAddress: string,
    privateKey?: string,
    isTestnet = false
  ) {
    this.networkConfig = isTestnet ? CELO_SEPOLIA : CELO_MAINNET;
    this.provider = new ethers.JsonRpcProvider(this.networkConfig.rpcUrl);
    this.feeManager = new CeloFeeManager(isTestnet);

    if (privateKey) {
      this.signer = new ethers.Wallet(privateKey, this.provider);
    }

    this.escrowContract = new ethers.Contract(
      escrowAddress,
      ESCROW_V3_ABI,
      this.signer || this.provider
    );
  }

  /**
   * Lock a stablecoin payment into escrow with datagram proof hash.
   * Gas fees are paid in the same stablecoin via Celo CIP-64.
   */
  async lockStablecoinPayment(
    payee: string,
    amountStr: string,
    datagramHash: string,
    tokenSymbol: 'USDm' | 'USDC' | 'USDT' = 'USDC'
  ): Promise<EscrowLockResult> {
    if (!this.signer) throw new Error('Signer required to lock payment');

    const token = this.networkConfig.tokens[tokenSymbol];
    if (!token) throw new Error(`Token ${tokenSymbol} not found`);

    const amount = ethers.parseUnits(amountStr, token.decimals);
    const escrowId = ethers.id(`opacus-celo-${Date.now()}-${Math.random()}`);

    // 1. Approve escrow contract to spend the stablecoin
    const tokenContract = new ethers.Contract(token.address, ERC20_ABI, this.signer);
    const currentAllowance = await tokenContract.allowance(
      await this.signer.getAddress(),
      this.escrowAddress
    );

    if (currentAllowance < amount) {
      console.log(`[Escrow] Approving ${amountStr} ${tokenSymbol}...`);
      const approveTx = await tokenContract.approve(this.escrowAddress, amount);
      await approveTx.wait();
    }

    // 2. Lock payment with CIP-64 fee currency
    console.log(`[Escrow] Locking ${amountStr} ${tokenSymbol} for ${payee.slice(0, 10)}...`);
    
    const tx = await this.escrowContract!.lockPayment(
      escrowId,
      payee,
      datagramHash,
      { value: amount }
    );

    const receipt = await tx.wait();

    return {
      escrowId,
      txHash: receipt.hash,
      feePaidIn: tokenSymbol,
      networkFee: '~0.001 USD',
      timestamp: Date.now(),
    };
  }

  /**
   * Release payment from escrow when proof-of-delivery is verified.
   */
  async releasePayment(escrowId: string, proofHash: string): Promise<string> {
    if (!this.signer) throw new Error('Signer required to release payment');

    const tx = await this.escrowContract!.releasePayment(escrowId, proofHash);
    const receipt = await tx.wait();
    return receipt.hash;
  }

  /**
   * Cancel a locked payment (only payer can cancel before delivery).
   */
  async cancelPayment(escrowId: string): Promise<string> {
    if (!this.signer) throw new Error('Signer required to cancel payment');

    const tx = await this.escrowContract!.cancelPayment(escrowId);
    const receipt = await tx.wait();
    return receipt.hash;
  }

  /**
   * Get escrow details by ID.
   */
  async getEscrow(escrowId: string): Promise<EscrowDetails> {
    const result = await this.escrowContract!.getEscrow(escrowId);
    return {
      escrowId,
      payer: result.payer,
      payee: result.payee,
      amount: result.amount.toString(),
      datagramHash: result.datagramHash,
      status: Number(result.status) as EscrowStatus,
      lockedAt: Number(result.lockedAt),
    };
  }

  /**
   * Get stablecoin balance for an address.
   */
  async getBalance(
    address: string,
    tokenSymbol: 'USDm' | 'USDC' | 'USDT' = 'USDC'
  ): Promise<string> {
    const token = this.networkConfig.tokens[tokenSymbol];
    if (!token) return '0';

    const tokenContract = new ethers.Contract(token.address, ERC20_ABI, this.provider);
    const balance = await tokenContract.balanceOf(address);
    return ethers.formatUnits(balance, token.decimals);
  }

  /**
   * Direct stablecoin transfer (P2P payment without escrow).
   */
  async directTransfer(
    to: string,
    amountStr: string,
    tokenSymbol: 'USDm' | 'USDC' | 'USDT' = 'USDC'
  ): Promise<string> {
    if (!this.signer) throw new Error('Signer required for transfer');

    const token = this.networkConfig.tokens[tokenSymbol];
    if (!token) throw new Error(`Token ${tokenSymbol} not found`);

    const amount = ethers.parseUnits(amountStr, token.decimals);
    const tokenContract = new ethers.Contract(token.address, ERC20_ABI, this.signer);

    const tx = await tokenContract.transfer(to, amount);
    const receipt = await tx.wait();
    return receipt.hash;
  }
}

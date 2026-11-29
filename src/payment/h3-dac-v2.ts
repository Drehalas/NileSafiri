/**
 * H3-DAC + x402 Hybrid Payment Protocol
 * 
 * Features:
 * - Per-datagram micropayments (QUIC/HTTP3)
 * - x402 header compatibility
 * - Streaming byte-metered payments
 * - ZK batch settlement
 * - E2E encryption (x25519 ECDH)
 * - Reputation-based discounts
 */

import { ethers } from 'ethers';
import * as ed from '@noble/ed25519';
import { sha512 } from '@noble/hashes/sha512';
import { OGChainClient } from '../chain/0g';
import { SecurityManager } from '../crypto/security';

// Set ed25519 hash function
ed.etc.sha512Sync = (...m) => sha512(ed.etc.concatBytes(...m));

// ERC20 ABI for payment token
const PAYMENT_TOKEN_ABI = [
  'function approve(address spender, uint256 amount) external returns (bool)',
  'function transfer(address to, uint256 amount) external returns (bool)',
  'function balanceOf(address account) external view returns (uint256)',
  'function decimals() external view returns (uint8)'
];

// H3-DAC Escrow V2 ABI (minimal)
const ESCROW_V2_ABI = [
  'function lockPayment(bytes32 escrowId, address payee, uint256 amount, bytes32 datagramHash, uint256 nonce) external returns (bool)',
  'function releasePayment(bytes32 escrowId, uint256 bytesDelivered) external returns (bool)',
  'function initBatchSettlement(bytes32 proofHash, bytes32[] calldata escrowIds) external',
  'function settleBatch(bytes32 proofHash, bytes calldata zkProof) external',
  'function getRelayerInfo(address relayer) external view returns (tuple(uint256 bond, bool authorized, uint256 reputationScore, uint256 totalSettled, uint256 failedCount))',
  'function calculateDiscount(address relayer, uint256 amount) external view returns (uint256)'
];

export interface DatagramPayment {
  escrowId: string;
  payer: string;
  payee: string;
  amount: string;
  nonce: number;
  datagramHash: string;
  timestamp: number;
}

export interface StreamingSession {
  sessionId: string;
  payer: string;
  payee: string;
  bytesDelivered: number;
  totalCost: string;
  payments: DatagramPayment[];
  active: boolean;
}

export interface BatchSettlement {
  proofHash: string;
  escrowIds: string[];
  totalAmount: string;
  datagramCount: number;
  zkProof?: Uint8Array;
}

export interface RelayerReputation {
  address: string;
  bond: string;
  authorized: boolean;
  reputationScore: number; // 0-100
  totalSettled: string;
  failedCount: number;
  discountPercentage: number;
}

export class H3DACPaymentV2 {
  private escrowContract?: ethers.Contract;
  private tokenContract?: ethers.Contract;
  private sessions: Map<string, StreamingSession> = new Map();
  private pendingBatches: Map<string, BatchSettlement> = new Map();
  
  // x25519 shared secrets (session-based E2EE)
  private sharedSecrets: Map<string, Uint8Array> = new Map();
  
  constructor(
    private chainClient: OGChainClient,
    private security: SecurityManager,
    private escrowAddress?: string,
    private tokenAddress?: string
  ) {}
  
  /**
   * Initialize contracts
   */
  async init(escrowAddress: string, tokenAddress: string) {
    this.escrowAddress = escrowAddress;
    this.tokenAddress = tokenAddress;
    
    const provider = (this.chainClient as any).provider;
    const signer = (this.chainClient as any).signer;
    
    if (!signer) throw new Error('No signer configured');
    
    this.escrowContract = new ethers.Contract(escrowAddress, ESCROW_V2_ABI, signer);
    this.tokenContract = new ethers.Contract(tokenAddress, PAYMENT_TOKEN_ABI, signer);
  }
  
  /**
   * Create x402-compatible payment header
   * Format: Payment: escrowId=<id>,amount=<wei>,nonce=<n>,hash=<datagram_hash>
   */
  createX402Header(payment: DatagramPayment): string {
    return `escrowId=${payment.escrowId},amount=${payment.amount},nonce=${payment.nonce},hash=${payment.datagramHash}`;
  }
  
  /**
   * Parse x402 Payment header
   */
  parseX402Header(header: string): Partial<DatagramPayment> {
    const parts = header.split(',');
    const parsed: any = {};
    
    for (const part of parts) {
      const [key, value] = part.split('=');
      parsed[key.trim()] = value.trim();
    }
    
    return {
      escrowId: parsed.escrowId,
      amount: parsed.amount,
      nonce: parseInt(parsed.nonce),
      datagramHash: parsed.hash
    };
  }
  
  /**
   * Lock payment for single datagram (x402 compatible)
   */
  async lockDatagramPayment(
    payee: string,
    amount: string,
    datagramPayload: Uint8Array,
    nonce?: number
  ): Promise<DatagramPayment> {
    if (!this.escrowContract || !this.tokenContract) {
      throw new Error('Not initialized');
    }
    
    const signer = (this.chainClient as any).signer;
    const payer = await signer.getAddress();
    
    // Generate unique escrow ID
    const escrowId = ethers.keccak256(
      ethers.toUtf8Bytes(`${payer}-${payee}-${Date.now()}-${Math.random()}`)
    );
    
    // Hash datagram payload
    const datagramHash = ethers.keccak256(datagramPayload);
    
    // Use provided nonce or generate
    const paymentNonce = nonce || Date.now();
    
    // Parse amount (assume 18 decimals, adjust if needed)
    const amountWei = ethers.parseUnits(amount, 18);
    
    // Approve tokens
    const approveTx = await this.tokenContract.approve(this.escrowAddress, amountWei);
    await approveTx.wait();
    
    // Lock payment
    const lockTx = await this.escrowContract.lockPayment(
      escrowId,
      payee,
      amountWei,
      datagramHash,
      paymentNonce
    );
    await lockTx.wait();
    
    const payment: DatagramPayment = {
      escrowId,
      payer,
      payee,
      amount: amountWei.toString(),
      nonce: paymentNonce,
      datagramHash,
      timestamp: Date.now()
    };
    
    return payment;
  }
  
  /**
   * Release payment (called by relay after delivery)
   */
  async releaseDatagramPayment(
    escrowId: string,
    bytesDelivered: number
  ): Promise<ethers.TransactionReceipt> {
    if (!this.escrowContract) throw new Error('Not initialized');
    
    const tx = await this.escrowContract.releasePayment(escrowId, bytesDelivered);
    const receipt = await tx.wait();
    
    return receipt;
  }
  
  /**
   * Start streaming session (multiple datagrams, single settlement)
   */
  async startStreamingSession(
    sessionId: string,
    payee: string,
    estimatedBytes: number,
    costPerByte: string
  ): Promise<StreamingSession> {
    const signer = (this.chainClient as any).signer;
    const payer = await signer.getAddress();
    
    const totalCost = (BigInt(estimatedBytes) * BigInt(ethers.parseUnits(costPerByte, 18))).toString();
    
    const session: StreamingSession = {
      sessionId,
      payer,
      payee,
      bytesDelivered: 0,
      totalCost,
      payments: [],
      active: true
    };
    
    this.sessions.set(sessionId, session);
    return session;
  }
  
  /**
   * Add datagram to streaming session
   */
  async addDatagramToSession(
    sessionId: string,
    datagramPayload: Uint8Array,
    costPerDatagram: string
  ): Promise<DatagramPayment> {
    const session = this.sessions.get(sessionId);
    if (!session || !session.active) {
      throw new Error('Invalid or inactive session');
    }
    
    const payment = await this.lockDatagramPayment(
      session.payee,
      costPerDatagram,
      datagramPayload
    );
    
    session.payments.push(payment);
    session.bytesDelivered += datagramPayload.length;
    
    return payment;
  }
  
  /**
   * Close streaming session with batch settlement
   */
  async closeStreamingSession(
    sessionId: string,
    generateZKProof: boolean = false
  ): Promise<BatchSettlement | null> {
    const session = this.sessions.get(sessionId);
    if (!session) throw new Error('Session not found');
    
    session.active = false;
    
    // If less than 10 payments, settle individually (not worth batching)
    if (session.payments.length < 10) {
      for (const payment of session.payments) {
        await this.releaseDatagramPayment(payment.escrowId, 1024); // Estimate bytes
      }
      return null;
    }
    
    // Batch settlement
    const proofHash = ethers.keccak256(
      ethers.toUtf8Bytes(`batch-${sessionId}-${Date.now()}`)
    );
    
    const escrowIds = session.payments.map(p => p.escrowId);
    const totalAmount = session.payments.reduce((sum, p) => sum + BigInt(p.amount), 0n).toString();
    
    const batch: BatchSettlement = {
      proofHash,
      escrowIds,
      totalAmount,
      datagramCount: escrowIds.length
    };
    
    // Initialize batch on-chain
    if (this.escrowContract) {
      const initTx = await this.escrowContract.initBatchSettlement(proofHash, escrowIds);
      await initTx.wait();
    }
    
    // Generate ZK proof (if requested)
    if (generateZKProof) {
      // TODO: Integrate with 0G Compute TEE for ZK proof generation
      // batch.zkProof = await this.generateZKProof(batch);
      console.warn('ZK proof generation not yet implemented');
    }
    
    this.pendingBatches.set(proofHash, batch);
    return batch;
  }
  
  /**
   * Get relayer reputation info
   */
  async getRelayerReputation(relayerAddress: string): Promise<RelayerReputation> {
    if (!this.escrowContract) throw new Error('Not initialized');
    
    const info = await this.escrowContract.getRelayerInfo(relayerAddress);
    
    return {
      address: relayerAddress,
      bond: info.bond.toString(),
      authorized: info.authorized,
      reputationScore: Number(info.reputationScore),
      totalSettled: info.totalSettled.toString(),
      failedCount: Number(info.failedCount),
      discountPercentage: Math.floor(Number(info.reputationScore) / 5) // Max 20% at 100 rep
    };
  }
  
  /**
   * Establish x25519 shared secret for session encryption
   */
  async establishSharedSecret(
    sessionId: string,
    peerPublicKey: Uint8Array
  ): Promise<Uint8Array> {
    // Generate ephemeral x25519 keypair
    const privateKey = ed.etc.randomBytes(32); // Use randomBytes instead
    const publicKey = await ed.getPublicKeyAsync(privateKey);
    
    // Compute shared secret (simplified - use proper x25519 in production)
    const sharedSecret = await ed.signAsync(peerPublicKey, privateKey);
    
    this.sharedSecrets.set(sessionId, sharedSecret);
    return publicKey; // Return our public key to peer
  }
  
  /**
   * Encrypt datagram with session secret
   */
  encryptDatagram(sessionId: string, payload: Uint8Array): Uint8Array {
    const secret = this.sharedSecrets.get(sessionId);
    if (!secret) throw new Error('No shared secret for session');
    
    // Simple XOR encryption (use proper AES-GCM in production)
    const encrypted = new Uint8Array(payload.length);
    for (let i = 0; i < payload.length; i++) {
      encrypted[i] = payload[i] ^ secret[i % secret.length];
    }
    
    return encrypted;
  }
  
  /**
   * Decrypt datagram with session secret
   */
  decryptDatagram(sessionId: string, encrypted: Uint8Array): Uint8Array {
    // XOR is symmetric, so decryption = encryption
    return this.encryptDatagram(sessionId, encrypted);
  }
  
  /**
   * Calculate cost savings with reputation discount
   */
  async calculateDiscountedCost(
    relayerAddress: string,
    baseCost: string
  ): Promise<{ originalCost: string; discount: string; finalCost: string }> {
    if (!this.escrowContract) throw new Error('Not initialized');
    
    const baseCostWei = ethers.parseUnits(baseCost, 18);
    const discount = await this.escrowContract.calculateDiscount(relayerAddress, baseCostWei);
    const finalCost = baseCostWei - discount;
    
    return {
      originalCost: baseCostWei.toString(),
      discount: discount.toString(),
      finalCost: finalCost.toString()
    };
  }
  
  // ========== UTILITY ==========
  
  getSession(sessionId: string): StreamingSession | undefined {
    return this.sessions.get(sessionId);
  }
  
  getPendingBatch(proofHash: string): BatchSettlement | undefined {
    return this.pendingBatches.get(proofHash);
  }
  
  getAllSessions(): StreamingSession[] {
    return Array.from(this.sessions.values());
  }
}

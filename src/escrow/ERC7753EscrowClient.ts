/**
 * ERC-7753 Escrow V2 — Two-Party Escrow with Dispute Resolution
 */

import { ethers } from 'ethers';

const ABI = [
  'function createEscrow(address payee, address token, uint256 grossAmount, address arbitrator) external payable returns (bytes32 escrowId)',
  'function releaseEscrow(bytes32 escrowId, bytes32 proofHash) external',
  'function refundEscrow(bytes32 escrowId) external',
  'function disputeEscrow(bytes32 escrowId) external',
  'function resolveDispute(bytes32 escrowId, bool releaseToCounterparty) external',
  'function setArbitrator(address _arbitrator) external',
  'function getEscrow(bytes32 escrowId) external view returns (tuple(address creator, address counterparty, address arbitrator, address token, uint256 grossAmount, uint256 netAmount, bytes32 proofHash, uint8 status, uint64 lockedAt))',
  'function ESCROW_FEE_BPS() external pure returns (uint256)',
  'event EscrowCreated(bytes32 indexed escrowId, address indexed creator, address indexed counterparty, address arbitrator, address token, uint256 grossAmount)',
  'event EscrowReleased(bytes32 indexed escrowId, bytes32 proofHash, address to)',
  'event EscrowRefunded(bytes32 indexed escrowId)',
  'event EscrowDisputed(bytes32 indexed escrowId)',
  'event EscrowResolved(bytes32 indexed escrowId, bool releasedToCounterparty)',
];

export interface EscrowRecord {
  creator: string;
  counterparty: string;
  arbitrator: string;
  token: string;
  grossAmount: bigint;
  netAmount: bigint;
  proofHash: string;
  status: number;   // 0=Locked 1=Released 2=Refunded 3=Disputed 4=Resolved
  lockedAt: number;
}

export interface EscrowCreateOptions {
  payee: string;
  token: string;
  grossAmount: bigint;
  arbitrator: string;
}

export class EscrowClient {
  private contract: ethers.Contract;

  constructor(address: string, signerOrProvider: ethers.Signer | ethers.Provider) {
    this.contract = new ethers.Contract(address, ABI, signerOrProvider);
  }

  /**
   * Create an escrow.  1% fee deducted immediately; 99% locked until release.
   */
  async create(opts: EscrowCreateOptions): Promise<string> {
    const isEth = opts.token === ethers.ZeroAddress;
    const tx = await this.contract.createEscrow(
      opts.payee, opts.token, opts.grossAmount, opts.arbitrator,
      isEth ? { value: opts.grossAmount } : {}
    );
    const receipt = await tx.wait();
    const event = receipt.logs
      .map((l: ethers.Log) => { try { return this.contract.interface.parseLog(l); } catch { return null; } })
      .find((e: ethers.LogDescription | null) => e?.name === 'EscrowCreated');
    return event?.args.escrowId ?? receipt.hash;
  }

  /** Release to payee with proof-of-delivery hash */
  async release(escrowId: string, proofHash: string): Promise<ethers.TransactionReceipt> {
    return (await this.contract.releaseEscrow(escrowId, proofHash)).wait();
  }

  /** Refund to creator (payer), only callable by creator before dispute */
  async refund(escrowId: string): Promise<ethers.TransactionReceipt> {
    return (await this.contract.refundEscrow(escrowId)).wait();
  }

  /** Open a dispute — arbitrator will resolve */
  async dispute(escrowId: string): Promise<ethers.TransactionReceipt> {
    return (await this.contract.disputeEscrow(escrowId)).wait();
  }

  /** Resolve dispute (arbitrator only): true → payee wins, false → creator wins */
  async resolve(escrowId: string, payeeWins: boolean): Promise<ethers.TransactionReceipt> {
    return (await this.contract.resolveDispute(escrowId, payeeWins)).wait();
  }

  async getEscrow(escrowId: string): Promise<EscrowRecord> {
    const e = await this.contract.getEscrow(escrowId);
    return {
      creator: e.creator, counterparty: e.counterparty, arbitrator: e.arbitrator,
      token: e.token, grossAmount: e.grossAmount, netAmount: e.netAmount,
      proofHash: e.proofHash, status: Number(e.status), lockedAt: Number(e.lockedAt),
    };
  }
}

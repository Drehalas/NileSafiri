export const OPACUS_ESCROW_CONTRACT = '0xA104758F06549c2691A94c9AF0B0473463F502C2';

import { getDIDManager } from '../did-manager.js';

type FetchLike = (path: string, options?: RequestInit) => Promise<any>;

export interface EscrowRecord {
  escrowId: string;
  amount: number;
  counterparty: string;
  payer?: string;
  status: 'locked' | 'released' | 'refunded' | 'disputed' | string;
  proof?: string;
  createdAt?: number;
  updatedAt?: number;
  [key: string]: unknown;
}

export interface EscrowLockOptions {
  amount: number;
  counterparty: string;
  payer?: string;
  proof?: string;
  minAmount?: number;
  deliveryCondition?: unknown;
  agentReputation?: number;
}

export interface EscrowLockResult {
  ok: boolean;
  escrow: EscrowRecord;
  zkProof?: unknown;
  v2?: unknown;
}

export interface EscrowReleaseResult {
  ok: boolean;
  escrow: EscrowRecord;
  v2?: unknown;
}

export class OpacusEscrowClient {
  constructor(private readonly fetcher: FetchLike) {}

  async lock(options: EscrowLockOptions): Promise<EscrowLockResult> {
    try {
      const result = await this.fetcher('/api/escrows/lock', {
        method: 'POST',
        body: JSON.stringify({
          amount: options.amount,
          amountUsdc: options.amount,
          counterparty: options.counterparty,
          payer: options.payer,
          proof: options.proof,
          minAmount: options.minAmount,
          deliveryCondition: options.deliveryCondition,
          agentReputation: options.agentReputation,
        }),
      });
      
      // Record successful escrow lock operation
      const didManager = getDIDManager();
      if (didManager && result.ok) {
        try {
          await didManager.recordOperation({
            type: 'escrow',
            action: 'lockEscrow',
            params: {
              amount: options.amount,
              counterparty: options.counterparty,
              minAmount: options.minAmount,
            },
            result: {
              escrowId: result.escrow?.escrowId,
              status: 'locked',
            },
            status: 'success',
            costUsdc: options.amount * 0.001, // 0.1% escrow fee
          });
        } catch (e) {
          console.warn('⚠️  Failed to record escrow lock operation:', (e as Error).message);
        }
      }
      
      return result;
    } catch (error) {
      // Record failed operation
      const didManager = getDIDManager();
      if (didManager) {
        try {
          await didManager.recordOperation({
            type: 'escrow',
            action: 'lockEscrow',
            params: {
              amount: options.amount,
              counterparty: options.counterparty,
            },
            status: 'failed',
            error: (error as Error).message,
          });
        } catch (e) {
          console.warn('⚠️  Failed to record failed escrow lock:', (e as Error).message);
        }
      }
      throw error;
    }
  }

  async release(
    escrowId: string,
    action: 'release' | 'refund' = 'release',
    options: { submittedOutputHash?: string; outputHash?: string; agentReputation?: number } = {}
  ): Promise<EscrowReleaseResult> {
    try {
      const route = action === 'refund'
        ? `/api/escrows/${encodeURIComponent(escrowId)}/refund`
        : `/api/escrows/${encodeURIComponent(escrowId)}/release`;
      
      const result = await this.fetcher(route, {
        method: 'POST',
        body: JSON.stringify(options),
      });
      
      // Record successful escrow release/refund operation
      const didManager = getDIDManager();
      if (didManager && result.ok) {
        try {
          await didManager.recordOperation({
            type: 'escrow',
            action: action === 'refund' ? 'refundEscrow' : 'releaseEscrow',
            params: {
              escrowId,
              action,
              outputHash: options.outputHash,
            },
            result: {
              escrowId: result.escrow?.escrowId,
              status: action === 'refund' ? 'refunded' : 'released',
            },
            status: 'success',
            costUsdc: 0, // No additional cost for release/refund
          });
        } catch (e) {
          console.warn('⚠️  Failed to record escrow release operation:', (e as Error).message);
        }
      }
      
      return result;
    } catch (error) {
      // Record failed operation
      const didManager = getDIDManager();
      if (didManager) {
        try {
          await didManager.recordOperation({
            type: 'escrow',
            action: action === 'refund' ? 'refundEscrow' : 'releaseEscrow',
            params: {
              escrowId,
              action,
            },
            status: 'failed',
            error: (error as Error).message,
          });
        } catch (e) {
          console.warn('⚠️  Failed to record failed escrow release:', (e as Error).message);
        }
      }
      throw error;
    }
  }

  async submitProof(
    escrowId: string,
    options: { submittedOutputHash?: string; outputHash?: string; trackingNumber?: string; delivered?: boolean }
  ): Promise<{ ok: boolean; escrow: EscrowRecord; v2?: unknown }> {
    return this.fetcher(`/api/escrows/${encodeURIComponent(escrowId)}/proof`, {
      method: 'POST',
      body: JSON.stringify(options),
    });
  }

  async dispute(escrowId: string, reason?: string): Promise<{ ok: boolean; escrow: EscrowRecord; reason?: string }> {
    return this.fetcher(`/api/escrows/${encodeURIComponent(escrowId)}/dispute`, {
      method: 'POST',
      body: JSON.stringify({ reason }),
    });
  }

  // ── V3 Escrow API Endpoints ──────────────────────────────────────────

  async create(options: CreateEscrowOptions): Promise<{ success: boolean; data: { escrow: any }; request_id?: string }> {
    return this.fetcher('/v1/escrows', {
      method: 'POST',
      headers: {
        'idempotency-key': options.idempotencyKey,
      },
      body: JSON.stringify({
        payee_id: options.payeeId,
        amount: options.amount,
        currency: options.currency || 'USD',
        ttl_seconds: options.ttlSeconds || 3600,
        metadata: options.metadata,
        parent_escrow_id: options.parentEscrowId,
        oracle_context: options.oracleContext,
      }),
    });
  }

  async lockV3(escrowId: string, idempotencyKey: string): Promise<{ success: boolean; data: { escrow: any }; request_id?: string }> {
    return this.fetcher(`/v1/escrows/${encodeURIComponent(escrowId)}/lock`, {
      method: 'POST',
      headers: {
        'idempotency-key': idempotencyKey,
      },
    });
  }

  async createSession(escrowId: string, agentId: string): Promise<{ success: boolean; data: { session: EscrowSession } }> {
    return this.fetcher(`/v1/escrows/${encodeURIComponent(escrowId)}/sessions`, {
      method: 'POST',
      body: JSON.stringify({ agent_id: agentId }),
    });
  }

  async submitProofV3(
    escrowId: string,
    sessionId: string,
    receipt: any
  ): Promise<{ success: boolean; data: { escrow: any } }> {
    return this.fetcher(`/v1/escrows/${encodeURIComponent(escrowId)}/sessions/${encodeURIComponent(sessionId)}/proofs`, {
      method: 'POST',
      body: JSON.stringify({ receipt }),
    });
  }

  async getDisputePackage(escrowId: string): Promise<{ success: boolean; data: any }> {
    return this.fetcher(`/v1/escrows/${encodeURIComponent(escrowId)}/dispute-package`, {
      method: 'GET',
    });
  }
}

export interface CreateEscrowOptions {
  payeeId: string;
  amount: number;
  currency?: string;
  ttlSeconds?: number;
  metadata?: any;
  parentEscrowId?: string;
  oracleContext?: any;
  idempotencyKey: string;
}

export interface EscrowSession {
  id: string;
  escrow_id: string;
  agent_id: string;
  status: string;
  reputation_snapshot: number;
  created_at: string;
  updated_at: string;
}

import { deterministicHexHash } from './payments.js';
import type { CreateEscrowParams, SorobanInvocationDescriptor } from './types.js';

export const TESTNET_SOROBAN_PASSPHRASE = 'Test SDF Network ; September 2015';
export const DEFAULT_TESTNET_ESCROW_CONTRACT_ID =
  'CC7NILESAFIRIESCROWCONTRACTID000000000000000000000000000';

const STROOPS_PER_UNIT = 10_000_000;

export function toStroops(amount: number): number {
  if (!Number.isFinite(amount) || amount < 0) {
    throw new Error('Invalid token amount');
  }
  return Math.round(amount * STROOPS_PER_UNIT);
}

/**
 * Typed client for building and invoking NileSafiri Soroban Escrow Contract methods:
 * `create_escrow`, `release`, `partial_release`, `refund_expired`, `open_dispute`, `resolve_dispute`.
 */
export class SorobanEscrowClient {
  readonly contractId: string;
  readonly rpcUrl: string;
  readonly networkPassphrase: string;

  constructor(config?: {
    contractId?: string;
    rpcUrl?: string;
    networkPassphrase?: string;
  }) {
    this.contractId = config?.contractId ?? DEFAULT_TESTNET_ESCROW_CONTRACT_ID;
    this.rpcUrl = config?.rpcUrl ?? 'https://soroban-testnet.stellar.org';
    this.networkPassphrase = config?.networkPassphrase ?? TESTNET_SOROBAN_PASSPHRASE;
  }

  buildCreateEscrowInvocation(params: CreateEscrowParams): SorobanInvocationDescriptor {
    const deadlineUnix = Math.floor(new Date(params.deadlineIso).getTime() / 1000);
    if (!Number.isFinite(deadlineUnix) || deadlineUnix <= 0) {
      throw new Error('Invalid escrow deadline date');
    }
    const termsHash = deterministicHexHash(params.deliveryConditions.trim(), 32);

    return {
      contractId: this.contractId,
      method: 'create_escrow',
      args: {
        buyer: params.buyer,
        seller: params.seller,
        token: params.asset,
        amount: toStroops(params.amount),
        deadline: deadlineUnix,
        terms_hash: termsHash,
      },
      networkPassphrase: this.networkPassphrase,
    };
  }

  buildReleaseInvocation(params: {
    escrowId: number;
    attestor: string;
    verdictHash: string;
  }): SorobanInvocationDescriptor {
    return {
      contractId: this.contractId,
      method: 'release',
      args: {
        escrow_id: params.escrowId,
        attestor: params.attestor,
        verdict_hash: params.verdictHash,
      },
      networkPassphrase: this.networkPassphrase,
    };
  }

  buildPartialReleaseInvocation(params: {
    escrowId: number;
    attestor: string;
    sellerAmount: number;
    verdictHash: string;
  }): SorobanInvocationDescriptor {
    return {
      contractId: this.contractId,
      method: 'partial_release',
      args: {
        escrow_id: params.escrowId,
        attestor: params.attestor,
        seller_amount: toStroops(params.sellerAmount),
        verdict_hash: params.verdictHash,
      },
      networkPassphrase: this.networkPassphrase,
    };
  }

  buildRefundExpiredInvocation(escrowId: number): SorobanInvocationDescriptor {
    return {
      contractId: this.contractId,
      method: 'refund_expired',
      args: {
        escrow_id: escrowId,
      },
      networkPassphrase: this.networkPassphrase,
    };
  }

  buildOpenDisputeInvocation(params: {
    escrowId: number;
    caller: string;
    reason: string;
  }): SorobanInvocationDescriptor {
    return {
      contractId: this.contractId,
      method: 'open_dispute',
      args: {
        escrow_id: params.escrowId,
        caller: params.caller,
        reason_hash: deterministicHexHash(params.reason, 32),
      },
      networkPassphrase: this.networkPassphrase,
    };
  }

  buildResolveDisputeInvocation(params: {
    escrowId: number;
    sellerAmount: number;
    resolutionNotes: string;
  }): SorobanInvocationDescriptor {
    return {
      contractId: this.contractId,
      method: 'resolve_dispute',
      args: {
        escrow_id: params.escrowId,
        seller_amount: toStroops(params.sellerAmount),
        resolution_hash: deterministicHexHash(params.resolutionNotes, 32),
      },
      networkPassphrase: this.networkPassphrase,
    };
  }
}

/**
 * Bridge Intent Types & Utilities
 *
 * Represents a user's intent to bridge USDC from Base to 0G
 * Signed with Ed25519, published to H3-DAC, executed by QUIC worker
 */

import { ethers } from 'ethers';

export interface BridgeIntent {
  type: 'bridge-payment';
  id: string; // unique identifier for idempotency
  amount: string; // in smallest units (wei for USDC = 6 decimals)
  fromChain: 'base' | 'sepolia';
  toChain: '0g';
  sender: string; // 0x address of payer on source chain
  recipient: string; // 0x address to receive on 0G
  nonce: number; // prevent replay
  timestamp: number; // when intent was created
  signature: string; // Ed25519 signature
}

export interface BridgeIntentResponse {
  status: 'accepted' | 'rejected' | 'processing' | 'completed';
  intentId: string;
  settledAmount?: string;
  txHashBase?: string;
  txHash0G?: string;
  error?: string;
  latencyMs?: number;
  proof?: any;
  txHash?: string;
}

/**
 * Encode bridge intent as CBOR-like object for H3-DAC
 */
export function encodeBridgeIntent(intent: Omit<BridgeIntent, 'signature'>): any {
  return {
    type: intent.type,
    id: intent.id,
    amount: intent.amount,
    fromChain: intent.fromChain,
    toChain: intent.toChain,
    sender: intent.sender,
    recipient: intent.recipient,
    nonce: intent.nonce,
    timestamp: intent.timestamp,
  };
}

/**
 * Compute intent hash for signing (simple keccak256 for now, could be Blake3)
 */
export function computeIntentHash(intent: Omit<BridgeIntent, 'signature'>): string {
  const encoded = JSON.stringify(encodeBridgeIntent(intent));
  return ethers.keccak256(ethers.toUtf8Bytes(encoded));
}

/**
 * Create a new bridge intent
 */
export function createBridgeIntent(
  amount: string,
  fromChain: 'base' | 'sepolia',
  sender: string,
  recipient: string,
  nonce: number
): Omit<BridgeIntent, 'signature'> {
  return {
    type: 'bridge-payment',
    id: ethers.id(`${sender}-${nonce}-${Date.now()}`),
    amount,
    fromChain,
    toChain: '0g',
    sender,
    recipient,
    nonce,
    timestamp: Math.floor(Date.now() / 1000),
  };
}

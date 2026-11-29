import { deterministicHexHash } from './payments.js';
import type { CorridorCurrencyCode, EscrowAssetCode } from './types.js';

export interface Sep10AuthSession {
  account: string;
  anchorDomain: string;
  jwtToken: string;
  expiresAtIso: string;
}

export interface Sep24InteractiveFlowResult {
  id: string;
  type: 'deposit' | 'withdraw';
  assetCode: EscrowAssetCode | CorridorCurrencyCode;
  interactiveUrl: string;
  status: 'incomplete' | 'pending_user_transfer_start';
}

/**
 * SEP-10 Stellar Web Authentication integration point stub for licensed corridor anchors.
 */
export async function authenticateSep10Stub(params: {
  account: string;
  anchorDomain?: string;
}): Promise<Sep10AuthSession> {
  const domain = params.anchorDomain ?? 'testanchor.stellar.org';
  const issuedAt = Date.now();
  const signatureStub = deterministicHexHash(`${params.account}:${domain}:${issuedAt}`, 16);

  return {
    account: params.account,
    anchorDomain: domain,
    jwtToken: `sep10.testnet.${signatureStub}`,
    expiresAtIso: new Date(issuedAt + 3600_000).toISOString(),
  };
}

/**
 * SEP-24 Hosted Deposit & Withdrawal interactive flow stub for Europe / Türkiye / East Africa anchors.
 */
export async function initiateSep24InteractiveFlowStub(params: {
  type: 'deposit' | 'withdraw';
  assetCode: EscrowAssetCode | CorridorCurrencyCode;
  amount: number;
  jwtToken: string;
  anchorDomain?: string;
}): Promise<Sep24InteractiveFlowResult> {
  const domain = params.anchorDomain ?? 'testanchor.stellar.org';
  const txId = deterministicHexHash(
    `${params.type}:${params.assetCode}:${params.amount}:${params.jwtToken}`,
    12,
  );

  return {
    id: txId,
    type: params.type,
    assetCode: params.assetCode,
    interactiveUrl: `https://${domain}/sep24/transactions/${params.type}/webapp?transaction_id=${txId}`,
    status: 'incomplete',
  };
}

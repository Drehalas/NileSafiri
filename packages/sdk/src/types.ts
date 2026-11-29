export type StellarNetwork = 'TESTNET' | 'PUBLIC';

export type WalletProviderId = 'freighter' | 'xbull' | 'lobstr' | 'albedo' | 'demo';

export type EscrowAssetCode = 'USDC' | 'EURC' | 'XLM';

export type CorridorCurrencyCode =
  | 'EURC'
  | 'USDC'
  | 'XLM'
  | 'TRY'
  | 'KES'
  | 'UGX'
  | 'TZS';

export interface ConnectedWallet {
  provider: WalletProviderId;
  displayName: string;
  publicKey: string;
  shortAddress: string;
  network: StellarNetwork;
}

export interface CorridorQuoteRequest {
  sourceAsset: EscrowAssetCode;
  destinationAsset: CorridorCurrencyCode;
  sendAmount: number;
  corridorLabel?: string;
}

export interface CorridorQuote {
  sourceAsset: EscrowAssetCode;
  destinationAsset: CorridorCurrencyCode;
  sendAmount: number;
  estimatedReceiveAmount: number;
  exchangeRate: number;
  route: string[];
  routeDisplay: string;
  networkFeeXlm: string;
  settlementSeconds: number;
  traditionalRemittanceFeeMinPct: number;
  traditionalRemittanceFeeMaxPct: number;
  traditionalFeeEstimateSource: number;
  nileSafiriFeeSource: number;
}

export interface DirectPaymentParams {
  sender: string;
  recipient: string;
  sourceAsset: EscrowAssetCode;
  destinationAsset: CorridorCurrencyCode;
  sendAmount: number;
  memo?: string;
}

export interface PaymentSubmissionResult {
  txHash: string;
  shortHash: string;
  explorerUrl: string;
  ledger: number;
  settledAtIso: string;
  mode: 'direct' | 'claimable_balance' | 'escrow';
  quote: CorridorQuote;
}

export type OnChainEscrowStatus =
  | 'Active'
  | 'Released'
  | 'PartiallyReleased'
  | 'Refunded'
  | 'Disputed'
  | 'Resolved';

export interface CreateEscrowParams {
  buyer: string;
  seller: string;
  asset: EscrowAssetCode;
  amount: number;
  deadlineIso: string;
  deliveryConditions: string;
}

export interface SorobanInvocationDescriptor {
  contractId: string;
  method:
    | 'create_escrow'
    | 'release'
    | 'partial_release'
    | 'refund_expired'
    | 'refund_by_verdict'
    | 'open_dispute'
    | 'resolve_dispute';
  args: Record<string, string | number>;
  networkPassphrase: string;
}

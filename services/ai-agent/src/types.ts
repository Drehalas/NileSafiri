export type VerdictDecision =
  | 'release'
  | 'partial_release'
  | 'refund'
  | 'escalate_to_human';

export type RiskLevel = 'Low' | 'Medium' | 'High';

export interface EvidenceDocumentInput {
  id: string;
  fileName: string;
  kind: 'invoice' | 'shipping_doc' | 'delivery_photo' | 'dispute_note' | 'other';
  parsedStatus: 'Parsed' | 'Pending' | 'Flagged';
  extractedFacts: {
    orderedUnits?: number;
    unitPrice?: number;
    deliveredUnits?: number;
    backorderedUnits?: number;
    destinationCity?: string;
    deliveryDateLabel?: string;
    deliveredBeforeDeadline?: boolean;
    signedReceipt?: boolean;
    conflictingClaim?: boolean;
    summaryNote?: string;
  };
}

export interface EscrowEvaluationInput {
  escrowId: string;
  corridor: string;
  asset: 'USDC' | 'EURC' | 'XLM';
  totalAmount: number;
  deadlineLabel: string;
  isExpired?: boolean;
  isDisputed?: boolean;
  deliveryConditions: string;
  attestorAddress?: string;
  evidence: EvidenceDocumentInput[];
}

export interface RiskAssessment {
  score: number;
  level: RiskLevel;
  requiresHumanArbiter: boolean;
  factors: string[];
}

export interface SignedAiVerdict {
  escrowId: string;
  decision: VerdictDecision;
  sellerAmount: number;
  buyerRefundAmount: number;
  reasoning: string;
  risk: RiskAssessment;
  attestorAddress: string;
  attestorShort: string;
  verdictHash: string;
  signatureHex: string;
  evaluatedAtIso: string;
}

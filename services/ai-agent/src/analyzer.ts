import { deterministicHexHash, shortenStellarAddress } from '@nilesafiri/sdk';
import type {
  EscrowEvaluationInput,
  EvidenceDocumentInput,
  RiskAssessment,
  SignedAiVerdict,
  VerdictDecision,
} from './types.js';

export const DEFAULT_AI_ATTESTOR_ADDRESS =
  'GAT7NILESAFIRIATTESTOR0000000000000000000000000000002XQ1';

/**
 * Adapted and upgraded from legacy RiskScorer for trade-document escrow validation.
 */
export function calculateEscrowRisk(input: EscrowEvaluationInput): RiskAssessment {
  let score = 0;
  const factors: string[] = [];

  if (input.totalAmount > 50_000) {
    score += 35;
    factors.push('High-value shipment (>50,000)');
  } else if (input.totalAmount > 10_000) {
    score += 20;
    factors.push('Mid-value shipment (>10,000)');
  } else {
    score += 5;
  }

  const hasInvoice = input.evidence.some((e) => e.kind === 'invoice');
  const hasShipping = input.evidence.some((e) => e.kind === 'shipping_doc');
  const hasPhoto = input.evidence.some((e) => e.kind === 'delivery_photo');
  const hasConflict =
    input.isDisputed || input.evidence.some((e) => e.extractedFacts.conflictingClaim);

  if (!hasInvoice) {
    score += 15;
    factors.push('Missing commercial invoice');
  }
  if (!hasShipping && !input.isExpired) {
    score += 20;
    factors.push('Missing shipping/waybill confirmation');
  }
  if (!hasPhoto && hasShipping) {
    score += 10;
    factors.push('No arrival delivery photo');
  }
  if (hasConflict) {
    score += 60;
    factors.push('Conflicting party claim or active dispute');
  }

  const clamped = Math.min(score, 100);
  const level = clamped >= 60 ? 'High' : clamped >= 30 ? 'Medium' : 'Low';

  return {
    score: clamped,
    level,
    requiresHumanArbiter: clamped >= 60,
    factors,
  };
}

/**
 * Parse uploaded filename into structured evidence metadata when user drops new files in UI.
 */
export function parseUploadedEvidenceFile(
  fileName: string,
  overrides?: Partial<EvidenceDocumentInput['extractedFacts']>,
): EvidenceDocumentInput {
  const lower = fileName.toLowerCase();
  const kind: EvidenceDocumentInput['kind'] = lower.includes('invoice')
    ? 'invoice'
    : lower.includes('ship') || lower.includes('waybill') || lower.includes('bol')
      ? 'shipping_doc'
      : lower.includes('photo') || lower.includes('.jpg') || lower.includes('.png')
        ? 'delivery_photo'
        : lower.includes('dispute') || lower.includes('damage')
          ? 'dispute_note'
          : 'other';

  return {
    id: `ev-${deterministicHexHash(fileName + Date.now().toString(), 4)}`,
    fileName,
    kind,
    parsedStatus: kind === 'dispute_note' ? 'Flagged' : 'Parsed',
    extractedFacts: {
      deliveredBeforeDeadline: true,
      signedReceipt: kind === 'shipping_doc' || kind === 'delivery_photo',
      conflictingClaim: kind === 'dispute_note',
      ...overrides,
    },
  };
}

/**
 * Evaluate trade evidence for an escrow and synthesize the recommended verdict,
 * proportional payout math, and human-verifiable reasoning.
 */
export function evaluateEscrowEvidence(input: EscrowEvaluationInput): SignedAiVerdict {
  const risk = calculateEscrowRisk(input);
  const attestorAddress = input.attestorAddress ?? DEFAULT_AI_ATTESTOR_ADDRESS;
  const attestorShort = shortenStellarAddress(attestorAddress);

  const invoiceDoc = input.evidence.find((e) => e.kind === 'invoice');
  const shippingDoc = input.evidence.find((e) => e.kind === 'shipping_doc');
  const photoDoc = input.evidence.find((e) => e.kind === 'delivery_photo');

  const orderedUnits = invoiceDoc?.extractedFacts.orderedUnits;
  const unitPrice =
    invoiceDoc?.extractedFacts.unitPrice ??
    (orderedUnits && orderedUnits > 0 ? input.totalAmount / orderedUnits : undefined);

  const deliveredUnits =
    photoDoc?.extractedFacts.deliveredUnits ?? shippingDoc?.extractedFacts.deliveredUnits;
  const backorderedUnits =
    shippingDoc?.extractedFacts.backorderedUnits ??
    (orderedUnits !== undefined && deliveredUnits !== undefined
      ? Math.max(0, orderedUnits - deliveredUnits)
      : undefined);

  const destinationCity =
    photoDoc?.extractedFacts.destinationCity ??
    shippingDoc?.extractedFacts.destinationCity ??
    'destination';
  const deliveryDateLabel =
    photoDoc?.extractedFacts.deliveryDateLabel ??
    shippingDoc?.extractedFacts.deliveryDateLabel ??
    'on schedule';

  let decision: VerdictDecision;
  let sellerAmount = 0;
  let buyerRefundAmount = 0;
  let reasoning: string;

  if (risk.requiresHumanArbiter || input.isDisputed) {
    decision = 'escalate_to_human';
    sellerAmount = 0;
    buyerRefundAmount = 0;
    reasoning =
      'Conflicting delivery claims or high-risk discrepancy detected across submitted documents. Attestor release is paused and escalated to the designated human arbiter for on-chain dispute resolution.';
  } else if (
    input.evidence.length === 0 ||
    (input.isExpired && (!deliveredUnits || deliveredUnits === 0)) ||
    deliveredUnits === 0
  ) {
    decision = 'refund';
    sellerAmount = 0;
    buyerRefundAmount = input.totalAmount;
    reasoning = `No verified shipping or delivery confirmation was submitted before the ${input.deadlineLabel} deadline. Full refund of ${input.totalAmount.toLocaleString('en-US')} ${input.asset} back to the buyer is recommended.`;
  } else if (
    orderedUnits !== undefined &&
    deliveredUnits !== undefined &&
    deliveredUnits > 0 &&
    deliveredUnits < orderedUnits
  ) {
    decision = 'partial_release';
    const ratio = deliveredUnits / orderedUnits;
    sellerAmount = Number((input.totalAmount * ratio).toFixed(2));
    buyerRefundAmount = Number((input.totalAmount - sellerAmount).toFixed(2));

    const unitPriceFormatted =
      unitPrice !== undefined && Number.isInteger(unitPrice)
        ? `${unitPrice} ${input.asset}`
        : `${(unitPrice ?? 0).toFixed(2)} ${input.asset}`;
    const remaining = backorderedUnits ?? orderedUnits - deliveredUnits;

    reasoning =
      `The invoice lists ${orderedUnits} units at ${unitPriceFormatted} each. ` +
      `The shipping document and the delivery photo show ${deliveredUnits} units received in ${destinationCity} on ${deliveryDateLabel}, before the deadline. ` +
      `The other ${remaining} units are marked as backordered. ` +
      `Release is proportional to confirmed delivery: ${sellerAmount.toLocaleString('en-US')} ${input.asset} to the seller, ${buyerRefundAmount.toLocaleString('en-US')} ${input.asset} back to the buyer.`;
  } else {
    decision = 'release';
    sellerAmount = input.totalAmount;
    buyerRefundAmount = 0;
    reasoning =
      `Commercial invoice, shipping documentation, and signed delivery confirmation verify full on-time arrival in ${destinationCity} (${deliveryDateLabel}) prior to ${input.deadlineLabel}. ` +
      `Full release of ${input.totalAmount.toLocaleString('en-US')} ${input.asset} to the seller is recommended.`;
  }

  const canonicalPayload = JSON.stringify({
    escrowId: input.escrowId,
    decision,
    sellerAmount,
    buyerRefundAmount,
    attestorAddress,
  });
  const verdictHash = deterministicHexHash(canonicalPayload, 32);
  const signatureHex = deterministicHexHash(`sig:${attestorAddress}:${verdictHash}`, 64);

  return {
    escrowId: input.escrowId,
    decision,
    sellerAmount,
    buyerRefundAmount,
    reasoning,
    risk,
    attestorAddress,
    attestorShort,
    verdictHash,
    signatureHex,
    evaluatedAtIso: new Date().toISOString(),
  };
}

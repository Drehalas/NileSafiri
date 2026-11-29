import type { EscrowEvaluationInput } from './types.js';

/**
 * Pre-configured Month 1 SOW Week 4 validation scenarios.
 */
export const SOW_ESCROW_SCENARIOS: Record<string, EscrowEvaluationInput> = {
  escrow_0142_partial: {
    escrowId: '0142',
    corridor: 'Türkiye → Uganda',
    asset: 'USDC',
    totalAmount: 1200,
    deadlineLabel: '30 Nov 2026',
    deliveryConditions: 'Goods delivered in Kampala with signed receipt',
    evidence: [
      {
        id: 'ev-inv-0142',
        fileName: 'Invoice.pdf',
        kind: 'invoice',
        parsedStatus: 'Parsed',
        extractedFacts: {
          orderedUnits: 400,
          unitPrice: 3,
        },
      },
      {
        id: 'ev-ship-0142',
        fileName: 'Shipping-doc.pdf',
        kind: 'shipping_doc',
        parsedStatus: 'Parsed',
        extractedFacts: {
          deliveredUnits: 300,
          backorderedUnits: 100,
          destinationCity: 'Kampala',
          deliveryDateLabel: '24 Nov',
          deliveredBeforeDeadline: true,
          signedReceipt: true,
        },
      },
      {
        id: 'ev-photo-0142',
        fileName: 'Delivery-photo.jpg',
        kind: 'delivery_photo',
        parsedStatus: 'Parsed',
        extractedFacts: {
          deliveredUnits: 300,
          destinationCity: 'Kampala',
          deliveryDateLabel: '24 Nov',
          deliveredBeforeDeadline: true,
          signedReceipt: true,
        },
      },
    ],
  },
  escrow_0139_full_release: {
    escrowId: '0139',
    corridor: 'Germany → Kenya',
    asset: 'EURC',
    totalAmount: 800,
    deadlineLabel: '18 Nov 2026',
    deliveryConditions: 'Solar inverters delivered in Nairobi with signed waybill',
    evidence: [
      {
        id: 'ev-inv-0139',
        fileName: 'Invoice-Nairobi.pdf',
        kind: 'invoice',
        parsedStatus: 'Parsed',
        extractedFacts: { orderedUnits: 20, unitPrice: 40 },
      },
      {
        id: 'ev-ship-0139',
        fileName: 'DHL-Waybill.pdf',
        kind: 'shipping_doc',
        parsedStatus: 'Parsed',
        extractedFacts: {
          deliveredUnits: 20,
          destinationCity: 'Nairobi',
          deliveryDateLabel: '15 Nov',
          deliveredBeforeDeadline: true,
          signedReceipt: true,
        },
      },
      {
        id: 'ev-photo-0139',
        fileName: 'Warehouse-Receipt.jpg',
        kind: 'delivery_photo',
        parsedStatus: 'Parsed',
        extractedFacts: {
          deliveredUnits: 20,
          destinationCity: 'Nairobi',
          deliveryDateLabel: '15 Nov',
          deliveredBeforeDeadline: true,
          signedReceipt: true,
        },
      },
    ],
  },
  escrow_0134_expired_refund: {
    escrowId: '0134',
    corridor: 'Germany → Tanzania',
    asset: 'USDC',
    totalAmount: 500,
    deadlineLabel: '10 Nov 2026',
    isExpired: true,
    deliveryConditions: 'Spare parts delivered in Dar es Salaam',
    evidence: [],
  },
  escrow_0145_contested_dispute: {
    escrowId: '0145',
    corridor: 'Türkiye → Kenya',
    asset: 'USDC',
    totalAmount: 1500,
    deadlineLabel: '05 Dec 2026',
    isDisputed: true,
    deliveryConditions: 'Textile rolls delivered undamaged in Mombasa',
    evidence: [
      {
        id: 'ev-inv-0145',
        fileName: 'Invoice-0145.pdf',
        kind: 'invoice',
        parsedStatus: 'Parsed',
        extractedFacts: { orderedUnits: 100, unitPrice: 15 },
      },
      {
        id: 'ev-disp-0145',
        fileName: 'Buyer-Damage-Dispute.pdf',
        kind: 'dispute_note',
        parsedStatus: 'Flagged',
        extractedFacts: { conflictingClaim: true },
      },
    ],
  },
};

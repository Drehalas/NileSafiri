import { SOW_ESCROW_SCENARIOS, type EscrowEvaluationInput } from '@nilesafiri/ai-agent';
import type { EscrowAssetCode } from '@nilesafiri/sdk';

export type UiEscrowBadge = 'Awaiting verdict' | 'Released' | 'Partial release' | 'Refunded' | 'Disputed';

export interface UiEscrowItem {
  id: string;
  corridor: string;
  sellerAddress: string;
  amount: number;
  asset: EscrowAssetCode;
  subtitleSummary: string;
  dueLabel: string;
  badge: UiEscrowBadge;
  evaluationInput: EscrowEvaluationInput;
}

export interface LiveTransactionItem {
  id: string;
  label: string;
  shortHash: string;
  explorerUrl: string;
  amountSummary: string;
  timestampLabel: string;
}

export const INITIAL_ESCROWS: UiEscrowItem[] = [
  {
    id: '0142',
    corridor: 'Türkiye → Uganda',
    sellerAddress: 'GCK...W9PA',
    amount: 1200,
    asset: 'USDC',
    subtitleSummary: '1,200 USDC · due 30 Nov',
    dueLabel: '30 Nov 2026',
    badge: 'Awaiting verdict',
    evaluationInput: SOW_ESCROW_SCENARIOS.escrow_0142_partial,
  },
  {
    id: '0139',
    corridor: 'Germany → Kenya',
    sellerAddress: 'GDQ...K3LM',
    amount: 800,
    asset: 'EURC',
    subtitleSummary: '800 EURC · delivered',
    dueLabel: '18 Nov 2026',
    badge: 'Released',
    evaluationInput: SOW_ESCROW_SCENARIOS.escrow_0139_full_release,
  },
  {
    id: '0134',
    corridor: 'Germany → Tanzania',
    sellerAddress: 'GBR...T9XZ',
    amount: 500,
    asset: 'USDC',
    subtitleSummary: '500 USDC · expired',
    dueLabel: '10 Nov 2026',
    badge: 'Refunded',
    evaluationInput: SOW_ESCROW_SCENARIOS.escrow_0134_expired_refund,
  },
];

export const INITIAL_LIVE_TRANSACTIONS: LiveTransactionItem[] = [
  {
    id: 'tx-1',
    label: 'Germany → Kenya · Released',
    shortHash: 'a41f...09c2',
    explorerUrl:
      'https://stellar.expert/explorer/testnet/tx/a41f8820e1948b77210c4d9f12e871a0b44300c9f11a4408d721f08ca41f09c2',
    amountSummary: '800.00 EURC',
    timestampLabel: '2 mins ago',
  },
  {
    id: 'tx-2',
    label: 'Türkiye → Uganda · Partial',
    shortHash: '7be3...d118',
    explorerUrl:
      'https://stellar.expert/explorer/testnet/tx/7be3c094d12ab88f0192cc41e09921ff74a1c8e221b098a77126401f7be3d118',
    amountSummary: '900.00 USDC / 300.00 USDC refund',
    timestampLabel: '14 mins ago',
  },
  {
    id: 'tx-3',
    label: 'Europe → Kenya · Direct',
    shortHash: 'c05a...77e4',
    explorerUrl:
      'https://stellar.expert/explorer/testnet/tx/c05a9182f44b7109e284771a099381bc772109fa88210cc11982044ac05a77e4',
    amountSummary: '500.00 EURC → 73,500 KES',
    timestampLabel: '31 mins ago',
  },
];

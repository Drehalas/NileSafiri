import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  SOW_ESCROW_SCENARIOS,
  createEd25519AttestorSigner,
  evaluateEscrowEvidence,
} from './index.js';

describe('@nilesafiri/ai-agent', () => {
  it('evaluates Escrow #0142 (Türkiye -> Uganda) as Partial release: 900 USDC seller, 300 USDC buyer', () => {
    const verdict = evaluateEscrowEvidence(SOW_ESCROW_SCENARIOS.escrow_0142_partial);
    assert.equal(verdict.decision, 'partial_release');
    assert.equal(verdict.sellerAmount, 900);
    assert.equal(verdict.buyerRefundAmount, 300);
    assert.equal(verdict.risk.level, 'Low');
    assert.equal(verdict.attestorShort, 'GAT7...2XQ1');
    assert.ok(verdict.reasoning.includes('900 USDC to the seller, 300 USDC back to the buyer'));
  });

  it('evaluates Germany -> Kenya on-time delivery as full Release', () => {
    const verdict = evaluateEscrowEvidence(SOW_ESCROW_SCENARIOS.escrow_0139_full_release);
    assert.equal(verdict.decision, 'release');
    assert.equal(verdict.sellerAmount, 800);
    assert.equal(verdict.buyerRefundAmount, 0);
  });

  it('evaluates Germany -> Tanzania expired shipment with no delivery as Refund', () => {
    const verdict = evaluateEscrowEvidence(SOW_ESCROW_SCENARIOS.escrow_0134_expired_refund);
    assert.equal(verdict.decision, 'refund');
    assert.equal(verdict.sellerAmount, 0);
    assert.equal(verdict.buyerRefundAmount, 500);
  });

  it('escalates contested shipments to human arbiter and signs verdicts with Ed25519', async () => {
    const verdict = evaluateEscrowEvidence(SOW_ESCROW_SCENARIOS.escrow_0145_contested_dispute);
    assert.equal(verdict.decision, 'escalate_to_human');
    assert.equal(verdict.risk.requiresHumanArbiter, true);

    const signer = await createEd25519AttestorSigner();
    const sig = await signer.signVerdict(verdict);
    const verified = await signer.verifyVerdict(verdict, sig);
    assert.equal(verified, true);
  });
});

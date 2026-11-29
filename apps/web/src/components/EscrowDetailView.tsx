import { useMemo, useRef } from 'react';
import {
  evaluateEscrowEvidence,
  parseUploadedEvidenceFile,
  type EvidenceDocumentInput,
  type VerdictDecision,
} from '@nilesafiri/ai-agent';
import type { UiEscrowItem } from '../data/mockData';

interface EscrowDetailViewProps {
  escrow: UiEscrowItem;
  onBackToList: () => void;
  onAddEvidence: (escrowId: string, doc: EvidenceDocumentInput) => void;
  onOpenDispute: (escrowId: string) => void;
  onSignSettlement: (escrowId: string, decision: VerdictDecision, summary: string) => void;
}

function formatAttestorShort(address: string): string {
  if (address.startsWith('GAT')) {
    return `GAT...${address.slice(-4)}`;
  }
  return `${address.slice(0, 3)}...${address.slice(-4)}`;
}

function ctaLabelForDecision(decision: VerdictDecision, settled: boolean): string {
  if (settled) {
    return 'Settlement recorded on Stellar Testnet ✓';
  }
  switch (decision) {
    case 'partial_release':
      return 'Review and sign partial release';
    case 'release':
      return 'Review and sign release';
    case 'refund':
      return 'Review and sign buyer refund';
    case 'escalate_to_human':
      return 'Submit dispute to human arbiter';
  }
}

export function EscrowDetailView({
  escrow,
  onBackToList,
  onAddEvidence,
  onOpenDispute,
  onSignSettlement,
}: EscrowDetailViewProps) {
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const verdict = useMemo(
    () => evaluateEscrowEvidence(escrow.evaluationInput),
    [escrow.evaluationInput],
  );

  const isAlreadySettled =
    escrow.badge === 'Released' ||
    escrow.badge === 'Partial release' ||
    escrow.badge === 'Refunded';

  function handleUploadExtraEvidence(files: FileList | null) {
    if (!files || files.length === 0) return;
    for (const file of Array.from(files)) {
      const parsed = parseUploadedEvidenceFile(file.name, {
        destinationCity: 'Kampala',
        deliveryDateLabel: '26 Nov',
      });
      onAddEvidence(escrow.id, parsed);
    }
  }

  return (
    <div>
      <div className="subnav-bar">
        <button type="button" className="back-btn" onClick={onBackToList}>
          ← Back to Create & My escrows
        </button>
        <span style={{ fontSize: 13.5, color: '#6b7280' }}>
          Soroban Escrow Contract · Non-custodial AI Attestor
        </span>
      </div>

      <div className="two-col-grid">
        {/* Left Card: Escrow #0142 & Evidence (PDF Page 1) */}
        <section className="card">
          <h1 className="card-title">Escrow #{escrow.id}</h1>
          <p className="card-subtitle">
            {escrow.corridor} · {escrow.amount.toLocaleString('en-US')}{' '}
            {escrow.asset} · due {escrow.dueLabel}
          </p>

          <h2 className="section-heading">Evidence</h2>

          <div className="evidence-list">
            {escrow.evaluationInput.evidence.length === 0 ? (
              <div className="evidence-row">
                <span style={{ color: '#6b7280' }}>
                  No delivery documents submitted before deadline
                </span>
                <span className="flagged-tag">Missing</span>
              </div>
            ) : (
              escrow.evaluationInput.evidence.map((ev) => (
                <div key={ev.id} className="evidence-row">
                  <span>{ev.fileName}</span>
                  <span
                    className={
                      ev.parsedStatus === 'Flagged' ? 'flagged-tag' : 'parsed-tag'
                    }
                  >
                    {ev.parsedStatus}
                  </span>
                </div>
              ))
            )}
          </div>

          <input
            ref={fileInputRef}
            type="file"
            multiple
            style={{ display: 'none' }}
            onChange={(e) => handleUploadExtraEvidence(e.target.files)}
          />

          <div className="secondary-row">
            <button
              type="button"
              className="outline-btn"
              disabled={isAlreadySettled || escrow.badge === 'Disputed'}
              onClick={() => onOpenDispute(escrow.id)}
            >
              {escrow.badge === 'Disputed' ? 'Dispute open' : 'Open dispute'}
            </button>
            <button
              type="button"
              className="outline-btn"
              disabled={isAlreadySettled}
              onClick={() => fileInputRef.current?.click()}
            >
              Add evidence
            </button>
          </div>
        </section>

        {/* Right Card: AI escrow agent verdict (PDF Page 1) */}
        <section className="card">
          <h2 className="card-title-md">AI escrow agent verdict</h2>

          <div className="verdict-grid">
            <div
              className={`verdict-option ${
                verdict.decision === 'release' ? 'selected-release' : ''
              }`}
            >
              Release
            </div>
            <div
              className={`verdict-option ${
                verdict.decision === 'partial_release' ? 'selected-partial' : ''
              }`}
            >
              Partial release
            </div>
            <div
              className={`verdict-option ${
                verdict.decision === 'refund' ? 'selected-refund' : ''
              }`}
            >
              Refund
            </div>
            <div
              className={`verdict-option ${
                verdict.decision === 'escalate_to_human'
                  ? 'selected-escalate'
                  : ''
              }`}
            >
              Escalate to human
            </div>
          </div>

          <div className="reasoning-box">
            <h3 className="reasoning-title">Reasoning</h3>
            <p className="reasoning-text">{verdict.reasoning}</p>
          </div>

          <div className="meta-row">
            <span>Risk score: {verdict.risk.level}</span>
            <span>
              Signed by attestor {formatAttestorShort(verdict.attestorAddress)}
            </span>
          </div>

          <button
            type="button"
            className="primary-cta"
            disabled={isAlreadySettled}
            onClick={() =>
              onSignSettlement(
                escrow.id,
                verdict.decision,
                `${verdict.sellerAmount.toLocaleString('en-US')} ${escrow.asset} seller / ${verdict.buyerRefundAmount.toLocaleString('en-US')} ${escrow.asset} buyer`,
              )
            }
          >
            {ctaLabelForDecision(verdict.decision, isAlreadySettled)}
          </button>

          <p className="helper-caption">
            The AI only recommends. The contract checks the attestor signature
            before any funds move, and a human arbiter can override.
          </p>
        </section>
      </div>
    </div>
  );
}

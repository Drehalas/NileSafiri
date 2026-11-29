import type { LiveTransactionItem, UiEscrowItem } from '../data/mockData';

interface ActivityViewProps {
  transactions: LiveTransactionItem[];
  escrows: UiEscrowItem[];
  onInspectEscrow: (escrowId: string) => void;
}

export function ActivityView({
  transactions,
  escrows,
  onInspectEscrow,
}: ActivityViewProps) {
  return (
    <div className="two-col-grid">
      <section className="card">
        <h1 className="card-title">Live Stellar Testnet feed</h1>
        <p className="card-subtitle">
          Direct corridor path payments and Soroban escrow settlements verifiable
          on Stellar.Expert.
        </p>

        <div className="tx-list">
          {transactions.map((tx) => (
            <div
              key={tx.id}
              className="evidence-row"
              style={{ flexDirection: 'column', alignItems: 'stretch', gap: 6 }}
            >
              <div
                style={{
                  display: 'flex',
                  justifyContent: 'space-between',
                  alignItems: 'center',
                }}
              >
                <strong>{tx.label}</strong>
                <a
                  className="tx-link"
                  href={tx.explorerUrl}
                  target="_blank"
                  rel="noreferrer"
                >
                  {tx.shortHash} ↗
                </a>
              </div>
              <div
                style={{
                  display: 'flex',
                  justifyContent: 'space-between',
                  fontSize: 13.5,
                  color: '#4b5563',
                }}
              >
                <span>{tx.amountSummary}</span>
                <span>{tx.timestampLabel}</span>
              </div>
            </div>
          ))}
        </div>
      </section>

      <section className="card">
        <h2 className="card-title-md">SOW verification scenarios</h2>
        <p className="card-subtitle">
          Click any escrow to inspect its parsed evidence and AI attestor verdict.
        </p>

        <div className="escrow-list">
          {escrows.map((esc) => (
            <button
              key={esc.id}
              type="button"
              className="escrow-item"
              onClick={() => onInspectEscrow(esc.id)}
            >
              <div>
                <div className="escrow-item-title">
                  Escrow #{esc.id} · {esc.corridor}
                </div>
                <div className="escrow-item-sub">{esc.subtitleSummary}</div>
              </div>
              <span className="parsed-tag">Inspect →</span>
            </button>
          ))}
        </div>
      </section>
    </div>
  );
}

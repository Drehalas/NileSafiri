import { useMemo, useState } from 'react';
import {
  buildSep7PaymentLink,
  generatePaymentQrMatrix,
  getCorridorQuote,
  submitDirectPayment,
  type CorridorCurrencyCode,
  type EscrowAssetCode,
} from '@nilesafiri/sdk';
import type { LiveTransactionItem } from '../data/mockData';

interface SendViewProps {
  walletAddress: string;
  transactions: LiveTransactionItem[];
  onSwitchToEscrow: () => void;
  onRecordTransaction: (tx: LiveTransactionItem) => void;
}

const DEST_CORRIDOR_NAMES: Record<CorridorCurrencyCode, string> = {
  KES: 'Kenya',
  UGX: 'Uganda',
  TZS: 'Tanzania',
  TRY: 'Türkiye',
  EURC: 'Europe',
  USDC: 'Global',
  XLM: 'Stellar',
};

export function SendView({
  walletAddress,
  transactions,
  onSwitchToEscrow,
  onRecordTransaction,
}: SendViewProps) {
  const [sendAmountInput, setSendAmountInput] = useState('500.00');
  const [sourceAsset, setSourceAsset] = useState<EscrowAssetCode>('EURC');
  const [destinationAsset, setDestinationAsset] =
    useState<CorridorCurrencyCode>('KES');
  const [recipient, setRecipient] = useState('GDQ...K3LM');
  const [paymentLink, setPaymentLink] = useState<string | null>(null);
  const [showQr, setShowQr] = useState(false);
  const [statusBanner, setStatusBanner] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const numericAmount = useMemo(() => {
    const parsed = Number.parseFloat(sendAmountInput.replace(/,/g, ''));
    return Number.isFinite(parsed) && parsed > 0 ? parsed : 500;
  }, [sendAmountInput]);

  const quote = useMemo(
    () =>
      getCorridorQuote({
        sourceAsset,
        destinationAsset,
        sendAmount: numericAmount,
      }),
    [sourceAsset, destinationAsset, numericAmount],
  );

  const sep7Uri = useMemo(
    () =>
      buildSep7PaymentLink({
        destination: recipient,
        amount: numericAmount,
        assetCode: sourceAsset,
        memo: 'NileSafiri-Direct',
      }),
    [recipient, numericAmount, sourceAsset],
  );

  const qrMatrix = useMemo(() => generatePaymentQrMatrix(sep7Uri, 21), [sep7Uri]);

  const sourceDisplayUnit = sourceAsset === 'EURC' ? 'EUR' : sourceAsset;
  const corridorTitle = `${numericAmount.toLocaleString('en-US')} ${sourceDisplayUnit}, Europe → ${DEST_CORRIDOR_NAMES[destinationAsset]}`;

  async function handleSendNow() {
    setSubmitting(true);
    try {
      const result = await submitDirectPayment({
        sender: walletAddress,
        recipient,
        sourceAsset,
        destinationAsset,
        sendAmount: numericAmount,
      });

      const txItem: LiveTransactionItem = {
        id: `tx-${Date.now()}`,
        label: `Europe → ${DEST_CORRIDOR_NAMES[destinationAsset]} · Direct`,
        shortHash: result.shortHash,
        explorerUrl: result.explorerUrl,
        amountSummary: `${numericAmount.toFixed(2)} ${sourceAsset} → ${quote.estimatedReceiveAmount.toLocaleString('en-US')} ${destinationAsset}`,
        timestampLabel: 'Just now',
      };
      onRecordTransaction(txItem);
      setStatusBanner(
        `Sent ${numericAmount.toFixed(2)} ${sourceAsset} (${quote.routeDisplay}) · Tx ${result.shortHash}`,
      );
    } finally {
      setSubmitting(false);
    }
  }

  function handleCreatePaymentLink() {
    setPaymentLink(sep7Uri);
    setShowQr(false);
    if (navigator.clipboard?.writeText) {
      navigator.clipboard.writeText(sep7Uri).catch(() => undefined);
    }
  }

  return (
    <div>
      {statusBanner && (
        <div className="banner-toast">
          <span>{statusBanner}</span>
          <button
            type="button"
            className="back-btn"
            onClick={() => setStatusBanner(null)}
          >
            Dismiss
          </button>
        </div>
      )}

      <div className="two-col-grid">
        {/* Left Card: Send money */}
        <section className="card">
          <h1 className="card-title">Send money</h1>

          <div className="mode-toggle">
            <button type="button" className="mode-btn active">
              Direct payment
            </button>
            <button
              type="button"
              className="mode-btn"
              onClick={onSwitchToEscrow}
            >
              Escrow
            </button>
          </div>

          <div className="field-group">
            <label className="field-label" htmlFor="you-send-input">
              You send
            </label>
            <div className="split-input-row">
              <input
                id="you-send-input"
                className="text-input"
                type="text"
                value={sendAmountInput}
                onChange={(e) => setSendAmountInput(e.target.value)}
              />
              <select
                aria-label="Source asset"
                className="select-input"
                value={sourceAsset}
                onChange={(e) =>
                  setSourceAsset(e.target.value as EscrowAssetCode)
                }
              >
                <option value="EURC">EURC</option>
                <option value="USDC">USDC</option>
                <option value="XLM">XLM</option>
              </select>
            </div>
          </div>

          <div className="field-group">
            <label className="field-label" htmlFor="recipient-gets-input">
              Recipient gets
            </label>
            <div className="split-input-row">
              <input
                id="recipient-gets-input"
                className="text-input readonly"
                type="text"
                readOnly
                value={`≈ ${quote.estimatedReceiveAmount.toLocaleString('en-US', {
                  minimumFractionDigits: 2,
                  maximumFractionDigits: 2,
                })}`}
              />
              <select
                aria-label="Destination currency"
                className="select-input"
                value={destinationAsset}
                onChange={(e) =>
                  setDestinationAsset(e.target.value as CorridorCurrencyCode)
                }
              >
                <option value="KES">KES</option>
                <option value="UGX">UGX</option>
                <option value="TZS">TZS</option>
                <option value="TRY">TRY</option>
              </select>
            </div>
          </div>

          <div className="field-group">
            <label className="field-label" htmlFor="recipient-address-input">
              Recipient Stellar address
            </label>
            <input
              id="recipient-address-input"
              className="text-input"
              type="text"
              value={recipient}
              onChange={(e) => setRecipient(e.target.value)}
            />
          </div>

          <div className="quote-box">
            <div className="quote-row">
              <span className="quote-label">Route</span>
              <span className="quote-value">{quote.routeDisplay}</span>
            </div>
            <div className="quote-row">
              <span className="quote-label">Network fee</span>
              <span className="quote-value">{quote.networkFeeXlm} XLM</span>
            </div>
            <div className="quote-row">
              <span className="quote-label">Rate</span>
              <span className="quote-value">
                1 {sourceDisplayUnit} ≈ {quote.exchangeRate.toLocaleString('en-US')}{' '}
                {destinationAsset} (estimated)
              </span>
            </div>
            <div className="quote-row">
              <span className="quote-label">Settlement</span>
              <span className="quote-value">~{quote.settlementSeconds} seconds</span>
            </div>
          </div>

          <button
            type="button"
            className="primary-cta"
            disabled={submitting}
            onClick={handleSendNow}
          >
            {submitting ? 'Submitting to Testnet...' : 'Send now'}
          </button>

          <div className="secondary-row">
            <button
              type="button"
              className="outline-btn"
              onClick={handleCreatePaymentLink}
            >
              Create payment link
            </button>
            <button
              type="button"
              className="outline-btn"
              onClick={() => {
                setShowQr((prev) => !prev);
                setPaymentLink(null);
              }}
            >
              Show QR code
            </button>
          </div>

          {paymentLink && (
            <p className="helper-caption" style={{ wordBreak: 'break-all' }}>
              <strong>SEP-0007 Payment URI (copied):</strong> {paymentLink}
            </p>
          )}

          {showQr && (
            <div className="qr-panel">
              <svg
                width="96"
                height="96"
                viewBox="0 0 21 21"
                role="img"
                aria-label="SEP-0007 Stellar payment QR code"
              >
                <rect width="21" height="21" fill="#ffffff" />
                {qrMatrix.map((row, r) =>
                  row.map((filled, c) =>
                    filled ? (
                      <rect
                        key={`${r}-${c}`}
                        x={c}
                        y={r}
                        width="1"
                        height="1"
                        fill="#0f172a"
                      />
                    ) : null,
                  ),
                )}
              </svg>
              <div>
                <div style={{ fontWeight: 700, fontSize: 14, marginBottom: 4 }}>
                  Scan with Freighter or LOBSTR
                </div>
                <div style={{ fontSize: 13, color: '#4b5563' }}>
                  {numericAmount.toFixed(2)} {sourceAsset} to {recipient}
                </div>
              </div>
            </div>
          )}
        </section>

        {/* Right Column: Corridor Cost Comparison + Live Transactions */}
        <div className="stack-col">
          <section className="card">
            <h2 className="card-title-md">Corridor cost comparison</h2>
            <p className="card-subtitle" style={{ marginBottom: 18 }}>
              {corridorTitle}
            </p>

            <div className="comparison-block">
              <div className="comparison-header">
                <span>Typical remittance provider</span>
                <strong>5–8% + FX spread</strong>
              </div>
              <div className="bar-track">
                <div className="bar-fill-traditional" />
              </div>
            </div>

            <div className="comparison-block">
              <div className="comparison-header">
                <span>NileSafiri Pay</span>
                <strong>Fraction of a cent</strong>
              </div>
              <div className="bar-track">
                <div className="bar-fill-nilesafiri" />
              </div>
            </div>
          </section>

          <section className="card">
            <h2 className="card-title-md">Live transactions</h2>
            <div className="tx-list">
              {transactions.slice(0, 5).map((tx) => (
                <div key={tx.id} className="tx-row">
                  <span>{tx.label}</span>
                  <a
                    className="tx-link"
                    href={tx.explorerUrl}
                    target="_blank"
                    rel="noreferrer"
                  >
                    {tx.shortHash} ↗
                  </a>
                </div>
              ))}
            </div>
          </section>
        </div>
      </div>
    </div>
  );
}

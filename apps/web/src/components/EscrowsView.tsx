import { useRef, useState } from 'react';
import { parseUploadedEvidenceFile, type EvidenceDocumentInput } from '@nilesafiri/ai-agent';
import type { EscrowAssetCode } from '@nilesafiri/sdk';
import type { UiEscrowBadge, UiEscrowItem } from '../data/mockData';

interface EscrowsViewProps {
  escrows: UiEscrowItem[];
  onSelectEscrow: (escrowId: string) => void;
  onCreateEscrow: (newEscrow: UiEscrowItem) => void;
}

function badgeClassName(badge: UiEscrowBadge): string {
  switch (badge) {
    case 'Awaiting verdict':
    case 'Disputed':
      return 'status-pill status-awaiting';
    case 'Released':
    case 'Partial release':
      return 'status-pill status-released';
    case 'Refunded':
      return 'status-pill status-refunded';
  }
}

export function EscrowsView({
  escrows,
  onSelectEscrow,
  onCreateEscrow,
}: EscrowsViewProps) {
  const [sellerAddress, setSellerAddress] = useState('GCK...W9PA');
  const [amountInput, setAmountInput] = useState('1,200.00');
  const [asset, setAsset] = useState<EscrowAssetCode>('USDC');
  const [deadline, setDeadline] = useState('30 Nov 2026');
  const [conditions, setConditions] = useState(
    'Goods delivered in Kampala with signed receipt',
  );
  const [uploadedFiles, setUploadedFiles] = useState<EvidenceDocumentInput[]>([]);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  function handleFilesSelected(fileList: FileList | null) {
    if (!fileList || fileList.length === 0) return;
    const parsed = Array.from(fileList).map((f) =>
      parseUploadedEvidenceFile(f.name, {
        destinationCity: 'Kampala',
        deliveryDateLabel: '28 Nov',
      }),
    );
    setUploadedFiles((prev) => [...prev, ...parsed]);
  }

  function handleLockFunds() {
    const cleanAmount = Number.parseFloat(amountInput.replace(/,/g, ''));
    const validAmount =
      Number.isFinite(cleanAmount) && cleanAmount > 0 ? cleanAmount : 1200;
    const nextNumber = 143 + escrows.length;
    const id = String(nextNumber).padStart(4, '0');

    const defaultEvidence: EvidenceDocumentInput[] =
      uploadedFiles.length > 0
        ? uploadedFiles
        : [
            parseUploadedEvidenceFile('Invoice.pdf', {
              orderedUnits: 100,
              unitPrice: Number((validAmount / 100).toFixed(2)),
            }),
            parseUploadedEvidenceFile('Shipping-doc.pdf', {
              deliveredUnits: 100,
              destinationCity: 'Kampala',
              deliveryDateLabel: '28 Nov',
            }),
          ];

    const item: UiEscrowItem = {
      id,
      corridor: 'Türkiye → Uganda',
      sellerAddress,
      amount: validAmount,
      asset,
      subtitleSummary: `${validAmount.toLocaleString('en-US')} ${asset} · due ${deadline.replace(/\s+\d{4}$/, '')}`,
      dueLabel: deadline,
      badge: 'Awaiting verdict',
      evaluationInput: {
        escrowId: id,
        corridor: 'Türkiye → Uganda',
        asset,
        totalAmount: validAmount,
        deadlineLabel: deadline,
        deliveryConditions: conditions,
        evidence: defaultEvidence,
      },
    };

    onCreateEscrow(item);
  }

  return (
    <div className="two-col-grid">
      {/* Left Card: Create escrow (PDF Page 2) */}
      <section className="card">
        <h1 className="card-title" style={{ marginBottom: 20 }}>
          Create escrow
        </h1>

        <div className="field-group">
          <label className="field-label" htmlFor="seller-address-input">
            Seller address
          </label>
          <input
            id="seller-address-input"
            className="text-input"
            type="text"
            value={sellerAddress}
            onChange={(e) => setSellerAddress(e.target.value)}
          />
        </div>

        <div className="field-group">
          <div className="split-input-row">
            <div>
              <label className="field-label" htmlFor="escrow-amount-input">
                Amount
              </label>
              <input
                id="escrow-amount-input"
                className="text-input"
                type="text"
                value={amountInput}
                onChange={(e) => setAmountInput(e.target.value)}
              />
            </div>
            <div>
              <label className="field-label" htmlFor="escrow-asset-select">
                Asset
              </label>
              <select
                id="escrow-asset-select"
                className="select-input"
                value={asset}
                onChange={(e) => setAsset(e.target.value as EscrowAssetCode)}
              >
                <option value="USDC">USDC</option>
                <option value="EURC">EURC</option>
                <option value="XLM">XLM</option>
              </select>
            </div>
          </div>
        </div>

        <div className="field-group">
          <label className="field-label" htmlFor="escrow-deadline-input">
            Deadline
          </label>
          <input
            id="escrow-deadline-input"
            className="text-input"
            type="text"
            value={deadline}
            onChange={(e) => setDeadline(e.target.value)}
          />
        </div>

        <div className="field-group">
          <label className="field-label" htmlFor="escrow-conditions-input">
            Delivery conditions
          </label>
          <input
            id="escrow-conditions-input"
            className="text-input"
            type="text"
            value={conditions}
            onChange={(e) => setConditions(e.target.value)}
          />
        </div>

        <input
          ref={fileInputRef}
          type="file"
          multiple
          style={{ display: 'none' }}
          onChange={(e) => handleFilesSelected(e.target.files)}
        />
        <div
          role="button"
          tabIndex={0}
          className="upload-dropzone"
          onClick={() => fileInputRef.current?.click()}
          onKeyDown={(e) => {
            if (e.key === 'Enter' || e.key === ' ') {
              fileInputRef.current?.click();
            }
          }}
        >
          {uploadedFiles.length === 0
            ? 'Upload evidence: invoice, shipping document, delivery photo'
            : `${uploadedFiles.length} file(s) attached: ${uploadedFiles.map((f) => f.fileName).join(', ')}`}
        </div>

        <button
          type="button"
          className="primary-cta"
          onClick={handleLockFunds}
        >
          Lock funds in escrow
        </button>

        <p className="helper-caption">
          Funds stay in the Soroban contract. If the deadline passes without a
          verdict, they return to you automatically.
        </p>
      </section>

      {/* Right Card: My escrows (PDF Page 2) */}
      <section className="card">
        <h2 className="card-title-md">My escrows</h2>

        <div className="escrow-list">
          {escrows.map((esc) => (
            <button
              key={esc.id}
              type="button"
              className="escrow-item"
              onClick={() => onSelectEscrow(esc.id)}
            >
              <div>
                <div className="escrow-item-title">{esc.corridor}</div>
                <div className="escrow-item-sub">{esc.subtitleSummary}</div>
              </div>
              <span className={badgeClassName(esc.badge)}>{esc.badge}</span>
            </button>
          ))}
        </div>
      </section>
    </div>
  );
}

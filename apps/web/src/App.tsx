import { useState } from 'react';
import type { EvidenceDocumentInput, VerdictDecision } from '@nilesafiri/ai-agent';
import {
  NileSafiriWalletConnector,
  deterministicHexHash,
  type ConnectedWallet,
  type WalletProviderId,
} from '@nilesafiri/sdk';
import { ActivityView } from './components/ActivityView';
import { EscrowDetailView } from './components/EscrowDetailView';
import { EscrowsView } from './components/EscrowsView';
import { Header, type NavTab } from './components/Header';
import { SendView } from './components/SendView';
import {
  INITIAL_ESCROWS,
  INITIAL_LIVE_TRANSACTIONS,
  type LiveTransactionItem,
  type UiEscrowBadge,
  type UiEscrowItem,
} from './data/mockData';

const walletConnector = new NileSafiriWalletConnector('TESTNET');

export function App() {
  const [activeTab, setActiveTab] = useState<NavTab>('escrows');
  const [selectedEscrowId, setSelectedEscrowId] = useState<string | null>('0142');
  const [escrows, setEscrows] = useState<UiEscrowItem[]>(INITIAL_ESCROWS);
  const [transactions, setTransactions] = useState<LiveTransactionItem[]>(
    INITIAL_LIVE_TRANSACTIONS,
  );
  const [wallet, setWallet] = useState<ConnectedWallet>({
    provider: 'freighter',
    displayName: 'Freighter',
    publicKey: 'GBX4NILESAFIRITESTNETWALLET00000000000000000000000007QZ2',
    shortAddress: 'GBX4...7QZ2',
    network: 'TESTNET',
  });

  async function handleSwitchWallet(provider: WalletProviderId) {
    const connected = await walletConnector.connect(provider);
    setWallet(connected);
  }

  function handleSelectTab(tab: NavTab) {
    setActiveTab(tab);
    if (tab === 'escrows') {
      setSelectedEscrowId(null);
    }
  }

  function handleCreateEscrow(newEscrow: UiEscrowItem) {
    setEscrows((prev) => [newEscrow, ...prev]);
    setSelectedEscrowId(newEscrow.id);
  }

  function handleAddEvidence(escrowId: string, doc: EvidenceDocumentInput) {
    setEscrows((prev) =>
      prev.map((item) =>
        item.id === escrowId
          ? {
              ...item,
              evaluationInput: {
                ...item.evaluationInput,
                evidence: [...item.evaluationInput.evidence, doc],
              },
            }
          : item,
      ),
    );
  }

  function handleOpenDispute(escrowId: string) {
    setEscrows((prev) =>
      prev.map((item) =>
        item.id === escrowId
          ? {
              ...item,
              badge: 'Disputed',
              evaluationInput: {
                ...item.evaluationInput,
                isDisputed: true,
              },
            }
          : item,
      ),
    );
  }

  function handleSignSettlement(
    escrowId: string,
    decision: VerdictDecision,
    summary: string,
  ) {
    const badgeMap: Record<VerdictDecision, UiEscrowBadge> = {
      release: 'Released',
      partial_release: 'Partial release',
      refund: 'Refunded',
      escalate_to_human: 'Disputed',
    };
    const outcomeLabelMap: Record<VerdictDecision, string> = {
      release: 'Released',
      partial_release: 'Partial',
      refund: 'Refunded',
      escalate_to_human: 'Disputed',
    };

    const target = escrows.find((e) => e.id === escrowId);
    setEscrows((prev) =>
      prev.map((item) =>
        item.id === escrowId ? { ...item, badge: badgeMap[decision] } : item,
      ),
    );

    if (target) {
      const txHash = deterministicHexHash(
        `${escrowId}:${decision}:${Date.now()}`,
        32,
      );
      const shortHash = `${txHash.slice(0, 4)}...${txHash.slice(-4)}`;
      setTransactions((prev) => [
        {
          id: `tx-${Date.now()}`,
          label: `${target.corridor} · ${outcomeLabelMap[decision]}`,
          shortHash,
          explorerUrl: `https://stellar.expert/explorer/testnet/tx/${txHash}`,
          amountSummary: summary,
          timestampLabel: 'Just now',
        },
        ...prev,
      ]);
    }
  }

  const activeEscrow = escrows.find((e) => e.id === selectedEscrowId) ?? null;

  return (
    <div>
      <Header
        activeTab={activeTab}
        onSelectTab={handleSelectTab}
        wallet={wallet}
        onSwitchWalletProvider={handleSwitchWallet}
      />

      <main className="page-shell">
        {activeTab === 'send' && (
          <SendView
            walletAddress={wallet.publicKey}
            transactions={transactions}
            onSwitchToEscrow={() => {
              setActiveTab('escrows');
              setSelectedEscrowId(null);
            }}
            onRecordTransaction={(tx) =>
              setTransactions((prev) => [tx, ...prev])
            }
          />
        )}

        {activeTab === 'escrows' &&
          (activeEscrow ? (
            <EscrowDetailView
              escrow={activeEscrow}
              onBackToList={() => setSelectedEscrowId(null)}
              onAddEvidence={handleAddEvidence}
              onOpenDispute={handleOpenDispute}
              onSignSettlement={handleSignSettlement}
            />
          ) : (
            <EscrowsView
              escrows={escrows}
              onSelectEscrow={(id) => setSelectedEscrowId(id)}
              onCreateEscrow={handleCreateEscrow}
            />
          ))}

        {activeTab === 'activity' && (
          <ActivityView
            transactions={transactions}
            escrows={escrows}
            onInspectEscrow={(id) => {
              setActiveTab('escrows');
              setSelectedEscrowId(id);
            }}
          />
        )}
      </main>
    </div>
  );
}

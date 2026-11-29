import { useState } from 'react';
import type { ConnectedWallet, WalletProviderId } from '@nilesafiri/sdk';

export type NavTab = 'send' | 'escrows' | 'activity';

interface HeaderProps {
  activeTab: NavTab;
  onSelectTab: (tab: NavTab) => void;
  wallet: ConnectedWallet;
  onSwitchWalletProvider: (provider: WalletProviderId) => void;
}

const PROVIDERS: { id: WalletProviderId; label: string }[] = [
  { id: 'freighter', label: 'Freighter' },
  { id: 'xbull', label: 'xBull' },
  { id: 'lobstr', label: 'LOBSTR' },
  { id: 'albedo', label: 'Albedo' },
];

export function Header({
  activeTab,
  onSelectTab,
  wallet,
  onSwitchWalletProvider,
}: HeaderProps) {
  const [menuOpen, setMenuOpen] = useState(false);

  return (
    <header className="topbar">
      <div className="topbar-inner">
        <div className="topbar-left">
          <button
            type="button"
            className="brand-logo"
            onClick={() => onSelectTab('send')}
          >
            NileSafiri Pay
          </button>

          <nav className="nav-links" aria-label="Primary navigation">
            <button
              type="button"
              className={`nav-link ${activeTab === 'send' ? 'active' : ''}`}
              onClick={() => onSelectTab('send')}
            >
              Send
            </button>
            <button
              type="button"
              className={`nav-link ${activeTab === 'escrows' ? 'active' : ''}`}
              onClick={() => onSelectTab('escrows')}
            >
              Escrows
            </button>
            <button
              type="button"
              className={`nav-link ${activeTab === 'activity' ? 'active' : ''}`}
              onClick={() => onSelectTab('activity')}
            >
              Activity
            </button>
          </nav>
        </div>

        <div className="topbar-right">
          <span className="testnet-pill">Testnet</span>
          <button
            type="button"
            className="wallet-btn"
            onClick={() => setMenuOpen((prev) => !prev)}
          >
            {wallet.shortAddress} · {wallet.displayName}
          </button>

          {menuOpen && (
            <div className="wallet-menu">
              {PROVIDERS.map((p) => (
                <button
                  key={p.id}
                  type="button"
                  className="wallet-menu-item"
                  onClick={() => {
                    onSwitchWalletProvider(p.id);
                    setMenuOpen(false);
                  }}
                >
                  <span>{p.label}</span>
                  {wallet.provider === p.id && <span>✓</span>}
                </button>
              ))}
            </div>
          )}
        </div>
      </div>
    </header>
  );
}

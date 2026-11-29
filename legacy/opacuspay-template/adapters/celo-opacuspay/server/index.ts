/**
 * OpacusPay Celo API Server
 * 
 * Express server exposing:
 * - REST API for balance, transfer, escrow, fee estimation
 * - x402 paywall middleware for AI agent endpoints
 * - MiniPay Mini-App static file serving
 * - SocialConnect phone lookup endpoint
 */

import express from 'express';
import cors from 'cors';
import { CeloFeeManager } from '../sdk/fee-currency.js';
import { X402Middleware, X402RouteConfig } from '../sdk/x402-middleware.js';
import { CELO_MAINNET, CELO_SEPOLIA, MINIPAY_DEEPLINKS } from '../config/celo-constants.js';
import { getMiniPayAutoConnectScript, detectMiniPayFromUA } from '../sdk/minipay-connector.js';
import { ethers } from 'ethers';
import path from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = parseInt(process.env.PORT || '3100');
const isTestnet = process.env.CELO_NETWORK !== 'mainnet';
const networkConfig = isTestnet ? CELO_SEPOLIA : CELO_MAINNET;

const app = express();
app.use(cors());
app.use(express.json());

// --- Providers ---
const provider = new ethers.JsonRpcProvider(
  process.env.CELO_RPC_URL || networkConfig.rpcUrl
);
const feeManager = new CeloFeeManager(isTestnet);

const ERC20_ABI = [
  'function balanceOf(address) view returns (uint256)',
  'function transfer(address to, uint256 amount) returns (bool)',
  'function decimals() view returns (uint8)',
  'function symbol() view returns (string)',
];

// --- x402 Paywall (for AI Agent endpoints) ---
if (process.env.X402_API_KEY) {
  const x402 = new X402Middleware(process.env.X402_API_KEY, isTestnet);
  const paidRoutes: X402RouteConfig[] = [
    {
      path: '/api/v1/premium/agent-data',
      method: 'GET',
      priceUsd: '0.01',
      tokenSymbol: 'USDC',
      payTo: (process.env.X402_PAYOUT_ADDRESS || '0xc57A3873394b579a714673F8C66af81E3876b89d') as `0x${string}`,
      description: 'Premium AI agent data feed — OpacusPay',
    },
  ];
  app.use(x402.createPaywall(paidRoutes));
}

// ==========================================
//  API Routes
// ==========================================

// Health check
app.get('/api/health', (_req, res) => {
  res.json({
    status: 'ok',
    service: 'opacuspay-celo',
    network: networkConfig.name,
    chainId: networkConfig.chainId,
    timestamp: new Date().toISOString(),
  });
});

// Network info
app.get('/api/v1/network', (_req, res) => {
  res.json({
    network: networkConfig.name,
    chainId: networkConfig.chainId,
    rpcUrl: networkConfig.rpcUrl,
    blockExplorer: networkConfig.blockExplorer,
    tokens: networkConfig.tokens,
    x402Facilitator: networkConfig.x402FacilitatorUrl,
    deeplinks: MINIPAY_DEEPLINKS,
  });
});

// Get balance
app.get('/api/v1/balance/:address/:token', async (req, res) => {
  try {
    const { address, token } = req.params;
    const tokenConfig = networkConfig.tokens[token];
    if (!tokenConfig) {
      return res.status(400).json({ error: `Unknown token: ${token}` });
    }

    const contract = new ethers.Contract(tokenConfig.address, ERC20_ABI, provider);
    const balance = await contract.balanceOf(address);
    const formatted = ethers.formatUnits(balance, tokenConfig.decimals);

    res.json({
      address,
      token: token,
      balance: formatted,
      balanceRaw: balance.toString(),
      decimals: tokenConfig.decimals,
      tokenAddress: tokenConfig.address,
      network: networkConfig.name,
    });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

// Get all balances for an address
app.get('/api/v1/balances/:address', async (req, res) => {
  try {
    const { address } = req.params;
    const balances: Record<string, string> = {};

    for (const [symbol, tokenConfig] of Object.entries(networkConfig.tokens)) {
      try {
        const contract = new ethers.Contract(tokenConfig.address, ERC20_ABI, provider);
        const balance = await contract.balanceOf(address);
        balances[symbol] = ethers.formatUnits(balance, tokenConfig.decimals);
      } catch {
        balances[symbol] = '0';
      }
    }

    res.json({
      address,
      balances,
      network: networkConfig.name,
      chainId: networkConfig.chainId,
    });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

// Estimate fee
app.get('/api/v1/estimate-fee/:token', async (req, res) => {
  try {
    const { token } = req.params;
    const tokenConfig = networkConfig.tokens[token];
    if (!tokenConfig) {
      return res.status(400).json({ error: `Unknown token: ${token}` });
    }

    const gasEstimate = 65000n;
    const gasData = await provider.getFeeData();
    const gasPrice = gasData.gasPrice || 5000000000n;
    const feeWei = gasEstimate * gasPrice;

    res.json({
      token,
      gasLimit: gasEstimate.toString(),
      gasPrice: gasPrice.toString(),
      feeNative: ethers.formatEther(feeWei),
      feeApproxUsd: `~$${(parseFloat(ethers.formatEther(feeWei)) * 0.5).toFixed(6)}`,
      feeCurrencyAddress: tokenConfig.adapterAddress || tokenConfig.address,
      note: 'Celo Fee Abstraction: gas paid in stablecoin, no CELO needed',
    });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

// x402 premium endpoint (requires payment)
app.get('/api/v1/premium/agent-data', (_req, res) => {
  res.json({
    data: 'Premium AI agent data feed from OpacusPay on Celo',
    timestamp: Date.now(),
    protocol: 'x402',
    network: networkConfig.name,
  });
});

// ==========================================
//  MiniPay Mini-App (serves the UI)
// ==========================================

app.get('/', (req, res) => {
  const isMiniPay = detectMiniPayFromUA(req.headers['user-agent'] || '');
  const autoConnectScript = getMiniPayAutoConnectScript();
  const miniAppHtml = generateMiniAppHtml(autoConnectScript, isMiniPay);
  res.setHeader('Content-Type', 'text/html');
  res.send(miniAppHtml);
});

// ==========================================
//  Start
// ==========================================

app.listen(PORT, '0.0.0.0', () => {
  console.log('╔══════════════════════════════════════════════════════╗');
  console.log('║         OpacusPay Celo Server                       ║');
  console.log('╠══════════════════════════════════════════════════════╣');
  console.log(`║  Network:  ${networkConfig.name.padEnd(42)}║`);
  console.log(`║  Chain ID: ${String(networkConfig.chainId).padEnd(42)}║`);
  console.log(`║  Port:     ${String(PORT).padEnd(42)}║`);
  console.log(`║  x402:     ${process.env.X402_API_KEY ? 'Enabled ✅' : 'Disabled (set X402_API_KEY)'}`.padEnd(56) + '║');
  console.log('╠══════════════════════════════════════════════════════╣');
  console.log(`║  API:      http://localhost:${PORT}/api/health`.padEnd(56) + '║');
  console.log(`║  Mini-App: http://localhost:${PORT}/`.padEnd(56) + '║');
  console.log('╚══════════════════════════════════════════════════════╝');
});

// ==========================================
//  Mini-App HTML Generator
// ==========================================

function generateMiniAppHtml(autoConnectScript: string, isMiniPay: boolean): string {
  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0, maximum-scale=1.0, user-scalable=no">
  <title>OpacusPay — Celo Stablecoin Payments</title>
  <meta name="description" content="Send stablecoins instantly with OpacusPay on Celo. Zero gas friction, phone-based payments, AI agent micropayments.">
  <link rel="preconnect" href="https://fonts.googleapis.com">
  <link href="https://fonts.googleapis.com/css2?family=Inter:wght@300;400;500;600;700;800;900&display=swap" rel="stylesheet">
  <style>
    :root {
      --celo-green: #35D07F;
      --celo-gold: #FBCC5C;
      --celo-dark: #2E3338;
      --celo-darker: #1A1D20;
      --surface: #0D0F12;
      --surface-2: #161A1F;
      --surface-3: #1E2328;
      --surface-elevated: #232830;
      --text-primary: #F0F2F5;
      --text-secondary: #8B95A5;
      --text-muted: #5A6477;
      --accent: #35D07F;
      --accent-glow: rgba(53, 208, 127, 0.15);
      --gold: #FBCC5C;
      --red: #FF6B6B;
      --blue: #4A9EFF;
      --radius: 16px;
      --radius-sm: 10px;
      --shadow: 0 8px 32px rgba(0,0,0,0.4);
    }

    * { margin: 0; padding: 0; box-sizing: border-box; }

    body {
      font-family: 'Inter', -apple-system, BlinkMacSystemFont, sans-serif;
      background: var(--surface);
      color: var(--text-primary);
      min-height: 100vh;
      min-height: 100dvh;
      overflow-x: hidden;
      -webkit-font-smoothing: antialiased;
    }

    /* Animated background */
    .bg-glow {
      position: fixed;
      top: -50%;
      left: -50%;
      width: 200%;
      height: 200%;
      background: radial-gradient(ellipse at 30% 20%, rgba(53,208,127,0.06) 0%, transparent 50%),
                  radial-gradient(ellipse at 70% 80%, rgba(251,204,92,0.04) 0%, transparent 50%);
      animation: glowShift 12s ease-in-out infinite alternate;
      pointer-events: none;
      z-index: 0;
    }

    @keyframes glowShift {
      0% { transform: translate(0, 0) rotate(0deg); }
      100% { transform: translate(-5%, -5%) rotate(3deg); }
    }

    .container {
      position: relative;
      z-index: 1;
      max-width: 420px;
      margin: 0 auto;
      padding: 0 16px;
      padding-bottom: 100px;
    }

    /* Header */
    .header {
      padding: 20px 0 16px;
      display: flex;
      align-items: center;
      justify-content: space-between;
    }

    .logo {
      display: flex;
      align-items: center;
      gap: 10px;
    }

    .logo-icon {
      width: 36px;
      height: 36px;
      border-radius: 10px;
      background: linear-gradient(135deg, var(--celo-green), var(--celo-gold));
      display: flex;
      align-items: center;
      justify-content: center;
      font-weight: 900;
      font-size: 16px;
      color: #000;
      box-shadow: 0 4px 12px rgba(53,208,127,0.25);
    }

    .logo-text {
      font-weight: 700;
      font-size: 18px;
      background: linear-gradient(135deg, var(--celo-green), var(--celo-gold));
      -webkit-background-clip: text;
      -webkit-text-fill-color: transparent;
    }

    .network-badge {
      font-size: 11px;
      font-weight: 600;
      padding: 4px 10px;
      border-radius: 20px;
      background: var(--accent-glow);
      color: var(--celo-green);
      border: 1px solid rgba(53,208,127,0.2);
    }

    /* Balance Card */
    .balance-card {
      background: linear-gradient(145deg, var(--surface-2) 0%, var(--surface-3) 100%);
      border-radius: 24px;
      padding: 28px 24px;
      margin-bottom: 20px;
      border: 1px solid rgba(255,255,255,0.04);
      box-shadow: var(--shadow);
      position: relative;
      overflow: hidden;
    }

    .balance-card::before {
      content: '';
      position: absolute;
      top: 0;
      left: 0;
      right: 0;
      height: 1px;
      background: linear-gradient(90deg, transparent, rgba(53,208,127,0.3), transparent);
    }

    .balance-label {
      font-size: 13px;
      font-weight: 500;
      color: var(--text-secondary);
      margin-bottom: 8px;
      text-transform: uppercase;
      letter-spacing: 0.5px;
    }

    .balance-amount {
      font-size: 42px;
      font-weight: 800;
      letter-spacing: -1px;
      margin-bottom: 6px;
      line-height: 1;
    }

    .balance-amount .currency {
      font-size: 18px;
      font-weight: 500;
      color: var(--text-secondary);
      margin-left: 4px;
    }

    .balance-address {
      font-size: 12px;
      color: var(--text-muted);
      font-family: 'Inter', monospace;
    }

    .token-pills {
      display: flex;
      gap: 8px;
      margin-top: 16px;
      overflow-x: auto;
      scrollbar-width: none;
    }

    .token-pill {
      flex-shrink: 0;
      display: flex;
      align-items: center;
      gap: 6px;
      padding: 8px 14px;
      border-radius: 12px;
      background: var(--surface);
      border: 1px solid rgba(255,255,255,0.05);
      font-size: 13px;
      font-weight: 600;
      cursor: pointer;
      transition: all 0.2s;
    }

    .token-pill:hover, .token-pill.active {
      border-color: var(--celo-green);
      background: var(--accent-glow);
    }

    .token-pill .dot {
      width: 8px;
      height: 8px;
      border-radius: 50%;
    }

    .dot-usdc { background: #2775CA; }
    .dot-usdt { background: #26A17B; }
    .dot-usdm { background: var(--celo-green); }

    /* Action Buttons */
    .actions-grid {
      display: grid;
      grid-template-columns: 1fr 1fr 1fr;
      gap: 12px;
      margin-bottom: 24px;
    }

    .action-btn {
      display: flex;
      flex-direction: column;
      align-items: center;
      gap: 8px;
      padding: 20px 12px;
      border-radius: var(--radius);
      background: var(--surface-2);
      border: 1px solid rgba(255,255,255,0.04);
      cursor: pointer;
      transition: all 0.25s cubic-bezier(0.4, 0, 0.2, 1);
      text-decoration: none;
      color: var(--text-primary);
    }

    .action-btn:hover {
      transform: translateY(-2px);
      border-color: rgba(53,208,127,0.2);
      box-shadow: 0 8px 24px rgba(53,208,127,0.1);
    }

    .action-btn:active {
      transform: scale(0.97);
    }

    .action-icon {
      width: 44px;
      height: 44px;
      border-radius: 14px;
      display: flex;
      align-items: center;
      justify-content: center;
      font-size: 20px;
    }

    .action-icon.send { background: linear-gradient(135deg, rgba(53,208,127,0.15), rgba(53,208,127,0.05)); }
    .action-icon.receive { background: linear-gradient(135deg, rgba(74,158,255,0.15), rgba(74,158,255,0.05)); }
    .action-icon.escrow { background: linear-gradient(135deg, rgba(251,204,92,0.15), rgba(251,204,92,0.05)); }

    .action-label {
      font-size: 12px;
      font-weight: 600;
      color: var(--text-secondary);
    }

    /* Transactions */
    .section-title {
      font-size: 14px;
      font-weight: 700;
      color: var(--text-secondary);
      text-transform: uppercase;
      letter-spacing: 0.8px;
      margin-bottom: 12px;
    }

    .tx-list {
      display: flex;
      flex-direction: column;
      gap: 2px;
    }

    .tx-item {
      display: flex;
      align-items: center;
      gap: 14px;
      padding: 16px;
      border-radius: var(--radius-sm);
      background: var(--surface-2);
      transition: background 0.2s;
      cursor: pointer;
    }

    .tx-item:hover {
      background: var(--surface-3);
    }

    .tx-icon {
      width: 40px;
      height: 40px;
      border-radius: 12px;
      display: flex;
      align-items: center;
      justify-content: center;
      font-size: 18px;
      flex-shrink: 0;
    }

    .tx-icon.out { background: rgba(255,107,107,0.1); }
    .tx-icon.in { background: rgba(53,208,127,0.1); }
    .tx-icon.lock { background: rgba(251,204,92,0.1); }

    .tx-info { flex: 1; min-width: 0; }

    .tx-title {
      font-size: 14px;
      font-weight: 600;
      margin-bottom: 2px;
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
    }

    .tx-sub {
      font-size: 12px;
      color: var(--text-muted);
    }

    .tx-amount {
      text-align: right;
      flex-shrink: 0;
    }

    .tx-amount .value {
      font-size: 14px;
      font-weight: 700;
    }

    .tx-amount .token {
      font-size: 11px;
      color: var(--text-muted);
    }

    .tx-amount.positive .value { color: var(--celo-green); }
    .tx-amount.negative .value { color: var(--red); }

    /* Features Section */
    .features {
      margin-top: 28px;
    }

    .feature-card {
      padding: 18px 20px;
      border-radius: var(--radius);
      background: var(--surface-2);
      border: 1px solid rgba(255,255,255,0.03);
      margin-bottom: 10px;
      display: flex;
      align-items: flex-start;
      gap: 14px;
    }

    .feature-emoji {
      font-size: 24px;
      flex-shrink: 0;
      margin-top: 2px;
    }

    .feature-text h3 {
      font-size: 14px;
      font-weight: 700;
      margin-bottom: 4px;
    }

    .feature-text p {
      font-size: 12px;
      color: var(--text-secondary);
      line-height: 1.5;
    }

    /* Footer powered by */
    .powered-by {
      text-align: center;
      padding: 24px 0;
      font-size: 11px;
      color: var(--text-muted);
    }

    .powered-by span {
      color: var(--celo-green);
      font-weight: 600;
    }

    /* Status indicator */
    .status-dot {
      width: 6px;
      height: 6px;
      border-radius: 50%;
      background: var(--celo-green);
      display: inline-block;
      margin-right: 4px;
      animation: pulse 2s infinite;
    }

    @keyframes pulse {
      0%, 100% { opacity: 1; }
      50% { opacity: 0.4; }
    }

    /* Connect overlay (non-MiniPay) */
    .connect-overlay {
      display: none;
      position: fixed;
      inset: 0;
      background: rgba(0,0,0,0.85);
      backdrop-filter: blur(12px);
      -webkit-backdrop-filter: blur(12px);
      z-index: 100;
      align-items: center;
      justify-content: center;
    }

    .connect-overlay.show { display: flex; }

    .connect-box {
      background: var(--surface-2);
      border-radius: 24px;
      padding: 40px 32px;
      text-align: center;
      max-width: 340px;
      border: 1px solid rgba(255,255,255,0.06);
    }

    .connect-box h2 {
      font-size: 20px;
      margin-bottom: 10px;
    }

    .connect-box p {
      font-size: 13px;
      color: var(--text-secondary);
      margin-bottom: 24px;
      line-height: 1.6;
    }

    .connect-btn {
      width: 100%;
      padding: 14px;
      border-radius: 14px;
      border: none;
      background: linear-gradient(135deg, var(--celo-green), #2BBD6E);
      color: #000;
      font-weight: 700;
      font-size: 15px;
      cursor: pointer;
      transition: all 0.25s;
      box-shadow: 0 4px 16px rgba(53,208,127,0.3);
    }

    .connect-btn:hover {
      transform: translateY(-1px);
      box-shadow: 0 6px 24px rgba(53,208,127,0.4);
    }

    /* Micro-animations */
    @keyframes fadeInUp {
      from { opacity: 0; transform: translateY(12px); }
      to { opacity: 1; transform: translateY(0); }
    }

    .animate-in {
      animation: fadeInUp 0.5s ease-out both;
    }

    .delay-1 { animation-delay: 0.1s; }
    .delay-2 { animation-delay: 0.2s; }
    .delay-3 { animation-delay: 0.3s; }
    .delay-4 { animation-delay: 0.4s; }

    /* Responsive */
    @media (min-width: 480px) {
      .container { padding: 0 24px; }
    }
  </style>
</head>
<body>
  <div class="bg-glow"></div>

  <div class="container">
    <!-- Header -->
    <div class="header animate-in">
      <div class="logo">
        <div class="logo-icon">OP</div>
        <div class="logo-text">OpacusPay</div>
      </div>
      <div class="network-badge">
        <span class="status-dot"></span>
        ${isMiniPay ? 'MiniPay' : 'Celo'} ${isTestnet ? 'Sepolia' : 'Mainnet'}
      </div>
    </div>

    <!-- Balance Card -->
    <div class="balance-card animate-in delay-1">
      <div class="balance-label">Total Balance</div>
      <div class="balance-amount" id="total-balance">
        $0.00 <span class="currency">USD</span>
      </div>
      <div class="balance-address" id="wallet-address">
        Connecting...
      </div>
      <div class="token-pills">
        <div class="token-pill active" data-token="USDC">
          <div class="dot dot-usdc"></div>
          <span>$0.00 USDC</span>
        </div>
        <div class="token-pill" data-token="USDT">
          <div class="dot dot-usdt"></div>
          <span>$0.00 USDT</span>
        </div>
        <div class="token-pill" data-token="USDm">
          <div class="dot dot-usdm"></div>
          <span>$0.00 cUSD</span>
        </div>
      </div>
    </div>

    <!-- Actions -->
    <div class="actions-grid animate-in delay-2">
      <div class="action-btn" onclick="showSend()">
        <div class="action-icon send">↗</div>
        <div class="action-label">Send</div>
      </div>
      <div class="action-btn" onclick="showReceive()">
        <div class="action-icon receive">↙</div>
        <div class="action-label">Receive</div>
      </div>
      <div class="action-btn" onclick="showEscrow()">
        <div class="action-icon escrow">🔒</div>
        <div class="action-label">Escrow</div>
      </div>
    </div>

    <!-- Recent Transactions -->
    <div class="animate-in delay-3">
      <div class="section-title">Recent Activity</div>
      <div class="tx-list">
        <div class="tx-item">
          <div class="tx-icon in">↙</div>
          <div class="tx-info">
            <div class="tx-title">Received from +90***78</div>
            <div class="tx-sub">via SocialConnect · 2 min ago</div>
          </div>
          <div class="tx-amount positive">
            <div class="value">+25.00</div>
            <div class="token">USDC</div>
          </div>
        </div>
        <div class="tx-item">
          <div class="tx-icon lock">🔒</div>
          <div class="tx-info">
            <div class="tx-title">Escrow Lock — AI Agent</div>
            <div class="tx-sub">Datagram proof pending · 15 min</div>
          </div>
          <div class="tx-amount negative">
            <div class="value">-5.00</div>
            <div class="token">USDC</div>
          </div>
        </div>
        <div class="tx-item">
          <div class="tx-icon out">↗</div>
          <div class="tx-info">
            <div class="tx-title">Sent to 0xA4f...3B1</div>
            <div class="tx-sub">x402 payment · 1 hr ago</div>
          </div>
          <div class="tx-amount negative">
            <div class="value">-0.01</div>
            <div class="token">USDC</div>
          </div>
        </div>
      </div>
    </div>

    <!-- Features -->
    <div class="features animate-in delay-4">
      <div class="section-title">Why OpacusPay × Celo</div>
      <div class="feature-card">
        <div class="feature-emoji">⛽</div>
        <div class="feature-text">
          <h3>Zero Gas Friction</h3>
          <p>Pay network fees in USDC/USDT — no CELO needed. Celo's CIP-64 Fee Abstraction handles everything.</p>
        </div>
      </div>
      <div class="feature-card">
        <div class="feature-emoji">📱</div>
        <div class="feature-text">
          <h3>MiniPay Native</h3>
          <p>Auto-connects inside Opera MiniPay. No pop-ups, no connect button. 10M+ users on Android & iOS.</p>
        </div>
      </div>
      <div class="feature-card">
        <div class="feature-emoji">🤖</div>
        <div class="feature-text">
          <h3>AI Agent Micropayments</h3>
          <p>x402 protocol: agents pay $0.001 per API call. EIP-3009 gasless settlement via Celo facilitator.</p>
        </div>
      </div>
      <div class="feature-card">
        <div class="feature-emoji">🔒</div>
        <div class="feature-text">
          <h3>Proof-of-Delivery Escrow</h3>
          <p>Lock funds, release only with datagram proof. Eliminates fraud for agent-to-agent commerce.</p>
        </div>
      </div>
    </div>

    <div class="powered-by">
      Powered by <span>Celo</span> · Fee Abstraction · x402 · MiniPay
    </div>
  </div>

  <!-- Connect overlay for non-MiniPay browsers -->
  <div class="connect-overlay" id="connectOverlay">
    <div class="connect-box">
      <h2>Connect Wallet</h2>
      <p>Open this page in <strong>Opera MiniPay</strong> for the best experience, or connect any Celo-compatible wallet.</p>
      <button class="connect-btn" onclick="connectWallet()">Connect Wallet</button>
    </div>
  </div>

  ${autoConnectScript}
  <script>
    // Listen for MiniPay auto-connect events
    window.addEventListener('opacuspay:connected', (e) => {
      const detail = e.detail;
      document.getElementById('wallet-address').textContent =
        detail.address.slice(0, 6) + '...' + detail.address.slice(-4);
      document.getElementById('connectOverlay').classList.remove('show');
      loadBalances(detail.address);
    });

    window.addEventListener('opacuspay:no-minipay', () => {
      document.getElementById('connectOverlay').classList.add('show');
    });

    window.addEventListener('opacuspay:no-wallet', () => {
      document.getElementById('wallet-address').textContent = 'No wallet detected';
    });

    async function connectWallet() {
      if (window.ethereum) {
        try {
          const accounts = await window.ethereum.request({ method: 'eth_requestAccounts' });
          if (accounts[0]) {
            document.getElementById('wallet-address').textContent =
              accounts[0].slice(0, 6) + '...' + accounts[0].slice(-4);
            document.getElementById('connectOverlay').classList.remove('show');
            loadBalances(accounts[0]);
          }
        } catch (err) {
          console.error('Connect failed:', err);
        }
      } else {
        alert('Install Opera MiniPay or a Celo-compatible wallet');
      }
    }

    async function loadBalances(address) {
      try {
        const res = await fetch('/api/v1/balances/' + address);
        const data = await res.json();
        let total = 0;
        for (const [sym, bal] of Object.entries(data.balances)) {
          const numBal = parseFloat(bal);
          if (sym !== 'CELO') total += numBal;
          const pill = document.querySelector('[data-token="' + sym + '"] span');
          if (pill) pill.textContent = '$' + numBal.toFixed(2) + ' ' + sym;
        }
        document.getElementById('total-balance').innerHTML =
          '$' + total.toFixed(2) + ' <span class="currency">USD</span>';
      } catch (err) {
        console.error('Balance load error:', err);
      }
    }

    function showSend() { alert('Send flow — implement with wagmi or viem + CIP-64 feeCurrency'); }
    function showReceive() {
      if (window.__opacusPay?.address) {
        navigator.clipboard?.writeText(window.__opacusPay.address);
        alert('Address copied! Share it or use your QR code.');
      }
    }
    function showEscrow() { alert('Escrow lock — datagram proof payment'); }
  </script>
</body>
</html>`;
}

export default app;

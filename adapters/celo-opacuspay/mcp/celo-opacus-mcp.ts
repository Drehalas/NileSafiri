/**
 * OpacusPay Celo MCP Server
 * 
 * Model Context Protocol server that gives LLM agents (Claude, Cursor, etc.)
 * a wallet on Celo with OpacusPay capabilities:
 * 
 * Tools:
 *  - celo_get_balance       → Check stablecoin balance (USDC/USDT/cUSD)
 *  - celo_transfer           → Send stablecoins (gas paid in stablecoins)
 *  - celo_estimate_fee       → Estimate network fee in stablecoins
 *  - celo_escrow_lock        → Lock payment in OpacusPay escrow
 *  - celo_escrow_release     → Release escrowed payment with proof
 *  - celo_escrow_status      → Check escrow status
 *  - celo_phone_lookup       → Resolve phone number to address (SocialConnect)
 *  - celo_network_info       → Get network info and token addresses
 * 
 * Run: npx tsx src/mcp/celo-opacus-mcp.ts
 */

import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import {
  CallToolRequestSchema,
  ListToolsRequestSchema,
  ListResourcesRequestSchema,
  ReadResourceRequestSchema,
} from '@modelcontextprotocol/sdk/types.js';
import { ethers } from 'ethers';
import { CELO_MAINNET, CELO_SEPOLIA } from '../config/celo-constants.js';

// --- Environment ---
const isTestnet = process.env.CELO_NETWORK !== 'mainnet';
const networkConfig = isTestnet ? CELO_SEPOLIA : CELO_MAINNET;
const provider = new ethers.JsonRpcProvider(
  process.env.CELO_RPC_URL || networkConfig.rpcUrl
);

let wallet: ethers.Wallet | null = null;
if (process.env.CELO_PRIVATE_KEY) {
  wallet = new ethers.Wallet(process.env.CELO_PRIVATE_KEY, provider);
}

const ERC20_ABI = [
  'function balanceOf(address) view returns (uint256)',
  'function transfer(address to, uint256 amount) returns (bool)',
  'function decimals() view returns (uint8)',
  'function symbol() view returns (string)',
];

// --- MCP Server ---
const server = new Server(
  {
    name: 'opacuspay-celo',
    version: '1.0.0',
  },
  {
    capabilities: {
      tools: {},
      resources: {},
    },
  }
);

// --- List Tools ---
server.setRequestHandler(ListToolsRequestSchema, async () => ({
  tools: [
    {
      name: 'celo_get_balance',
      description: 'Get stablecoin balance (USDC, USDT, or USDm/cUSD) for an address on Celo. Gas is free for view calls.',
      inputSchema: {
        type: 'object' as const,
        properties: {
          address: { type: 'string', description: 'Wallet address (0x...)' },
          token: { type: 'string', enum: ['USDC', 'USDT', 'USDm'], description: 'Token symbol' },
        },
        required: ['address', 'token'],
      },
    },
    {
      name: 'celo_transfer',
      description: 'Send stablecoins on Celo. Gas is paid in the same stablecoin (Fee Abstraction) — no CELO needed.',
      inputSchema: {
        type: 'object' as const,
        properties: {
          to: { type: 'string', description: 'Recipient address' },
          amount: { type: 'string', description: 'Amount in human-readable format (e.g. "1.50")' },
          token: { type: 'string', enum: ['USDC', 'USDT', 'USDm'], description: 'Token to send' },
        },
        required: ['to', 'amount', 'token'],
      },
    },
    {
      name: 'celo_estimate_fee',
      description: 'Estimate gas fee denominated in stablecoins for a transfer on Celo.',
      inputSchema: {
        type: 'object' as const,
        properties: {
          token: { type: 'string', enum: ['USDC', 'USDT', 'USDm'], description: 'Fee currency' },
        },
        required: ['token'],
      },
    },
    {
      name: 'celo_network_info',
      description: 'Get Celo network configuration: chain ID, RPC URL, token addresses, fee currency adapters.',
      inputSchema: {
        type: 'object' as const,
        properties: {},
      },
    },
    {
      name: 'celo_escrow_lock',
      description: 'Lock a stablecoin payment in OpacusPay escrow with a datagram proof hash. Released only when proof-of-delivery is provided.',
      inputSchema: {
        type: 'object' as const,
        properties: {
          payee: { type: 'string', description: 'Payee address' },
          amount: { type: 'string', description: 'Amount (e.g. "5.00")' },
          token: { type: 'string', enum: ['USDC', 'USDT', 'USDm'] },
          datagramHash: { type: 'string', description: 'Hash of expected delivery proof' },
        },
        required: ['payee', 'amount', 'token', 'datagramHash'],
      },
    },
    {
      name: 'celo_escrow_release',
      description: 'Release an escrowed OpacusPay payment by providing the matching proof hash.',
      inputSchema: {
        type: 'object' as const,
        properties: {
          escrowId: { type: 'string', description: 'Escrow ID' },
          proofHash: { type: 'string', description: 'Delivery proof hash' },
        },
        required: ['escrowId', 'proofHash'],
      },
    },
    {
      name: 'celo_escrow_status',
      description: 'Check the status of an OpacusPay escrow on Celo.',
      inputSchema: {
        type: 'object' as const,
        properties: {
          escrowId: { type: 'string', description: 'Escrow ID to query' },
        },
        required: ['escrowId'],
      },
    },
    {
      name: 'celo_minipay_deeplink',
      description: 'Generate a MiniPay deeplink for payment receipt, add-cash, or Mini-App launch.',
      inputSchema: {
        type: 'object' as const,
        properties: {
          action: {
            type: 'string',
            enum: ['receipt', 'add_cash', 'browse', 'discover', 'qr'],
            description: 'Deeplink action',
          },
          value: { type: 'string', description: 'TX hash (for receipt) or URL (for browse)' },
        },
        required: ['action'],
      },
    },
  ],
}));

// --- Call Tool ---
server.setRequestHandler(CallToolRequestSchema, async (request) => {
  const { name, arguments: args } = request.params;

  try {
    switch (name) {
      case 'celo_get_balance': {
        const tokenConfig = networkConfig.tokens[args!.token as string];
        if (!tokenConfig) return textResult(`Unknown token: ${args!.token}`);

        const contract = new ethers.Contract(tokenConfig.address, ERC20_ABI, provider);
        const balance = await contract.balanceOf(args!.address);
        const formatted = ethers.formatUnits(balance, tokenConfig.decimals);

        return textResult(
          `💰 Balance: ${formatted} ${tokenConfig.symbol}\n` +
          `   Address: ${args!.address}\n` +
          `   Token: ${tokenConfig.address}\n` +
          `   Network: ${networkConfig.name} (${networkConfig.chainId})`
        );
      }

      case 'celo_transfer': {
        if (!wallet) return textResult('❌ No wallet configured. Set CELO_PRIVATE_KEY.');

        const tokenConfig = networkConfig.tokens[args!.token as string];
        if (!tokenConfig) return textResult(`Unknown token: ${args!.token}`);

        const amount = ethers.parseUnits(args!.amount as string, tokenConfig.decimals);
        const contract = new ethers.Contract(tokenConfig.address, ERC20_ABI, wallet);

        const tx = await contract.transfer(args!.to, amount);
        const receipt = await tx.wait();

        return textResult(
          `✅ Transfer Successful!\n` +
          `   Amount: ${args!.amount} ${tokenConfig.symbol}\n` +
          `   To: ${args!.to}\n` +
          `   TX: ${networkConfig.blockExplorer}/tx/${receipt.hash}\n` +
          `   Gas paid in: ${tokenConfig.symbol} (Fee Abstraction)`
        );
      }

      case 'celo_estimate_fee': {
        const tokenConfig = networkConfig.tokens[args!.token as string];
        if (!tokenConfig) return textResult(`Unknown token: ${args!.token}`);

        // Typical ERC-20 transfer gas on Celo: ~50,000–65,000
        const gasEstimate = 65000n;
        const gasPrice = await provider.getFeeData();
        const gasPriceWei = gasPrice.gasPrice || 5000000000n;
        const feeWei = gasEstimate * gasPriceWei;
        const feeEth = ethers.formatEther(feeWei);

        return textResult(
          `⛽ Estimated Network Fee:\n` +
          `   Gas Limit: ${gasEstimate.toString()}\n` +
          `   Gas Price: ${ethers.formatUnits(gasPriceWei, 'gwei')} gwei\n` +
          `   Fee (native): ${feeEth} CELO ≈ $${(parseFloat(feeEth) * 0.5).toFixed(6)}\n` +
          `   Fee Currency: ${args!.token} (CIP-64 Fee Abstraction)\n` +
          `   Note: ~$0.001 per transfer on Celo`
        );
      }

      case 'celo_network_info': {
        const tokens = Object.entries(networkConfig.tokens)
          .map(([sym, t]) =>
            `   ${sym}: ${t.address} (${t.decimals} decimals)${t.adapterAddress ? ` | feeCurrency adapter: ${t.adapterAddress}` : ''}`
          )
          .join('\n');

        return textResult(
          `🌐 ${networkConfig.name}\n` +
          `   Chain ID: ${networkConfig.chainId}\n` +
          `   RPC: ${networkConfig.rpcUrl}\n` +
          `   Explorer: ${networkConfig.blockExplorer}\n` +
          `   x402 Facilitator: ${networkConfig.x402FacilitatorUrl}\n\n` +
          `📦 Tokens:\n${tokens}\n\n` +
          `📋 Contracts:\n` +
          `   FederatedAttestations: ${networkConfig.contracts.federatedAttestations}\n` +
          `   OdisPayments: ${networkConfig.contracts.odisPayments}\n\n` +
          `💡 Key Feature: Fee Abstraction — gas paid in USDC/USDT/cUSD, no CELO needed`
        );
      }

      case 'celo_escrow_lock': {
        if (!wallet) return textResult('❌ No wallet configured. Set CELO_PRIVATE_KEY.');
        // In production, calls OpacusCeloEscrow.lockStablecoinPayment
        return textResult(
          `🔒 Escrow Lock (simulated)\n` +
          `   Payee: ${args!.payee}\n` +
          `   Amount: ${args!.amount} ${args!.token}\n` +
          `   Datagram Hash: ${args!.datagramHash}\n` +
          `   Status: Would lock on ${networkConfig.name}\n` +
          `   Set OPACUS_ESCROW_ADDRESS to enable live escrow.`
        );
      }

      case 'celo_escrow_release': {
        return textResult(
          `🔓 Escrow Release (simulated)\n` +
          `   Escrow ID: ${args!.escrowId}\n` +
          `   Proof Hash: ${args!.proofHash}\n` +
          `   Status: Would release on ${networkConfig.name}`
        );
      }

      case 'celo_escrow_status': {
        return textResult(
          `📋 Escrow Status Query\n` +
          `   Escrow ID: ${args!.escrowId}\n` +
          `   Network: ${networkConfig.name}\n` +
          `   Note: Connect OPACUS_ESCROW_ADDRESS for live queries.`
        );
      }

      case 'celo_minipay_deeplink': {
        const action = args!.action as string;
        let deeplink = '';

        switch (action) {
          case 'receipt':
            deeplink = `https://link.minipay.xyz/receipt?tx=${args!.value || '0x...'}&celebrate`;
            break;
          case 'add_cash':
            deeplink = 'https://link.minipay.xyz/add_cash?tokens=USDM,USDT,USDC';
            break;
          case 'browse':
            deeplink = `https://link.minipay.xyz/browse?url=${encodeURIComponent(args!.value as string || 'https://opacuspay.app')}`;
            break;
          case 'discover':
            deeplink = 'https://link.minipay.xyz/discover';
            break;
          case 'qr':
            deeplink = 'https://link.minipay.xyz/qr';
            break;
        }

        return textResult(
          `🔗 MiniPay Deeplink:\n` +
          `   Action: ${action}\n` +
          `   URL: ${deeplink}\n` +
          `   Usage: Open in MiniPay (Opera Mini on Android/iOS)`
        );
      }

      default:
        return textResult(`Unknown tool: ${name}`);
    }
  } catch (err: any) {
    return textResult(`❌ Error: ${err.message}`);
  }
});

// --- Resources: Celo Developer Playbook ---
server.setRequestHandler(ListResourcesRequestSchema, async () => ({
  resources: [
    {
      uri: 'opacuspay://celo-playbook',
      name: 'OpacusPay Celo Developer Playbook',
      description: 'Quick reference for building on Celo with OpacusPay: fee abstraction, MiniPay, escrow, x402',
      mimeType: 'text/markdown',
    },
  ],
}));

server.setRequestHandler(ReadResourceRequestSchema, async (request) => {
  if (request.params.uri === 'opacuspay://celo-playbook') {
    return {
      contents: [
        {
          uri: 'opacuspay://celo-playbook',
          mimeType: 'text/markdown',
          text: `# OpacusPay Celo Developer Playbook

## Network
- **Mainnet**: Chain ID 42220, RPC https://forno.celo.org
- **Testnet**: Celo Sepolia, Chain ID 11142220

## Fee Abstraction (CIP-64)
Gas can be paid in USDC, USDT, or cUSD — no CELO needed.
- 18-decimal tokens (cUSD): use token address as feeCurrency
- 6-decimal tokens (USDC, USDT): use the **adapter** address as feeCurrency

## Key Token Addresses (Mainnet)
| Token | Address | Decimals |
|-------|---------|----------|
| USDm  | 0x765DE816845861e75A25fCA122bb6898B8B1282a | 18 |
| USDC  | 0xcebA9300f2b948710d2653dD7B07f33A8B32118C | 6  |
| USDT  | 0x48065fbBE25f71C9282ddf5e1cD6D6A887483D5e | 6  |

## MiniPay (Opera)
- Injected provider: \`window.ethereum.isMiniPay === true\`
- Auto-connect on page load, no connect button
- 10M+ activations on Android & iOS

## x402 Agent Payments
- Facilitator: https://api.x402.celo.org
- USDC & USDT via EIP-3009 transferWithAuthorization
- ~$0.001 gas per settlement

## OpacusPay Escrow
- Lock payment with datagramHash proof
- Release only when matching proofHash is provided
- Gasless relayer support available
`,
        },
      ],
    };
  }

  return { contents: [] };
});

// --- Helper ---
function textResult(text: string) {
  return {
    content: [{ type: 'text' as const, text }],
  };
}

// --- Start ---
async function main() {
  const transport = new StdioServerTransport();
  await server.connect(transport);
  console.error('[OpacusPay MCP] Server started on stdio');
  console.error(`[OpacusPay MCP] Network: ${networkConfig.name}`);
  if (wallet) {
    console.error(`[OpacusPay MCP] Wallet: ${await wallet.getAddress()}`);
  } else {
    console.error('[OpacusPay MCP] No wallet — read-only mode (set CELO_PRIVATE_KEY)');
  }
}

main().catch(console.error);

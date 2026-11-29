# NileSafiri Pay — Stellar Cross-Border Payments & AI-Attested Soroban Escrow

**NileSafiri Pay** is an open-source Stellar payment and programmable trade-escrow stack built for the **Europe ↔ Türkiye ↔ East Africa (`EUR → TRY → KES / UGX / TZS`)** corridors.

> *The **Nile** links East Africa, and **safiri** is Swahili for "to travel": money travelling across Europe, Türkiye, and East Africa in ~5 seconds for a fraction of a cent.*

It combines **instant Stellar DEX path payments**, a **non-custodial Rust Soroban Escrow Smart Contract (`USDC`, `EURC`, `XLM`)**, a **TypeScript Payments & Multi-Wallet SDK (`@nilesafiri/sdk`)**, an **AI Trade-Evidence & Risk Verdict Engine (`@nilesafiri/ai-agent`)**, and a **hosted React Web App (`@nilesafiri/web`)** into a single monorepo that any developer or corridor partner can run or integrate directly.

---

## Why NileSafiri Pay?

Cross-border B2B trade and freelancer payouts between Europe, Türkiye, and East Africa (Kenya, Uganda, Tanzania, Rwanda, Ethiopia) face two persistent bottlenecks:

1. **High Cost & Slow Settlement**: Traditional remittance and correspondent-bank rails charge **5–8% + hidden FX spreads** and take **1–3 business days** to settle.
2. **Counterparty Trust Gap**: A buyer in Berlin or Istanbul hesitates to wire funds before goods ship, while a supplier in Nairobi or Kampala hesitates to ship before payment is secured.

**NileSafiri Pay** solves both on **Stellar Testnet**:
- **Direct Corridor Sends**: One-step Stellar path payments (`EURC → TRY → KES/UGX/TZS`), SEP-0007 payment links, QR codes, and claimable balances settled in ~5 seconds (`0.00001 XLM` base network fee).
- **AI-Attested Programmable Escrow**: Buyers lock `USDC`, `EURC`, or `XLM` inside a Soroban smart contract. An AI escrow agent parses invoices, shipping waybills, and delivery photos to recommend **Release**, **Partial release** (proportional to delivered units), **Refund**, or **Escalate to human**.
- **Strict Non-Custodial Trust Boundary**: The AI agent **never** holds user funds. Funds move only when validated on-chain against a contract-registered **attestor public key** or a **human dispute arbiter**, with automatic buyer refund upon deadline expiry.

---

## 📦 Directory Structure

```text
NileSafiri/
├── package.json                            # Root npm workspaces config & unified build/test scripts
├── tsconfig.base.json                      # Shared strict ES2022 TypeScript configuration
├── .env.example                            # Stellar Testnet Horizon/Soroban RPC & governance key template
├── docs/
│   └── SOW-Month1-Summary.md               # Scoped 30-day deliverables, corridors & validation scenarios
├── contracts/                              # Rust / Soroban Smart Contract Workspace (Deliverable 1)
│   ├── Cargo.toml                          # Workspace manifest & WASM size-optimized release profile
│   └── soroban-escrow/
│       ├── Cargo.toml                      # nilesafiri-soroban-escrow crate (soroban-sdk 22)
│       └── src/
│           ├── lib.rs                      # Conditional escrow, attestor registry & human arbiter logic
│           └── test.rs                     # Unit tests: scenarios A–D, auth guards, partial math & expiry
├── packages/
│   └── sdk/                                # @nilesafiri/sdk — Stellar Payments & Wallet SDK (Deliverable 2)
│       ├── package.json
│       └── src/
│           ├── index.ts                    # Unified public SDK exports
│           ├── types.ts                    # Corridor currencies, wallet, quote & Soroban descriptor types
│           ├── wallets.ts                  # Multi-wallet connector (Freighter, xBull, LOBSTR, Albedo)
│           ├── payments.ts                 # Corridor DEX quotes, direct sends, SEP-0007 links & QR matrix
│           ├── escrow-client.ts            # Typed Soroban contract invocation builder (all 6 escrow methods)
│           ├── sep.ts                      # SEP-10 Web Auth & SEP-24 interactive anchor deposit/withdraw stubs
│           └── sdk.test.ts                 # Node test suite for SDK quotes, QR/links & Soroban calls
├── services/
│   └── ai-agent/                           # @nilesafiri/ai-agent — AI Escrow Verdict Service (Deliverable 3a)
│       ├── package.json
│       └── src/
│           ├── index.ts                    # Isomorphic engine exports (usable in Node.js & browser)
│           ├── types.ts                    # Evidence metadata, risk score & signed verdict schemas
│           ├── analyzer.ts                 # Document parser, RiskScorer & proportional payout calculator
│           ├── signer.ts                   # WebCrypto Ed25519 attestor verdict signing & verification
│           ├── scenarios.ts                # Pre-loaded Month 1 SOW trade scenarios (#0142, #0139, #0134, #0145)
│           ├── server.ts                   # Standalone HTTP JSON microservice (/health, POST /evaluate)
│           └── agent.test.ts               # Unit tests for all 4 verdict outcomes & Ed25519 signatures
├── apps/
│   └── web/                                # @nilesafiri/web — React + Vite Web Application (Deliverable 3b)
│       ├── package.json
│       └── src/
│           ├── App.tsx                     # Top-level state for wallets, escrows & live Testnet feed
│           ├── styles.css                  # Design system matching NileSafiri Pay UI specifications
│           ├── data/mockData.ts            # Initial Testnet escrows & Stellar.Expert transaction links
│           └── components/
│               ├── Header.tsx              # Top navigation, Testnet badge & multi-wallet switcher
│               ├── SendView.tsx            # Direct payment / Escrow toggle, FX route, fee comparison & QR
│               ├── EscrowsView.tsx         # Create escrow form, evidence dropzone & My escrows list
│               ├── EscrowDetailView.tsx    # Escrow #0142 evidence viewer & AI attestor verdict panel
│               └── ActivityView.tsx        # Live Stellar Testnet feed & scenario explorer
└── legacy/
    └── opacuspay-template/                 # Archived reference files (excluded from active builds)
```

---

## 🚀 Quick Start

### Prerequisites
- **Rust** (`>= 1.80`) with `clippy` (`rustup component add clippy`)
- **Node.js** (`>= 20.0.0`) & **npm**

### 1. Clone & Install Dependencies
```bash
git clone https://github.com/Drehalas/NileSafiri.git
cd NileSafiri
npm install
```

### 2. Build & Test All Workspaces
```bash
# Build SDK, AI Agent, and Web App production bundle
npm run build

# Run SDK and AI Agent unit tests
npm test

# Run Soroban Rust contract unit tests & strict Clippy lints
npm run contract:test
npm run contract:clippy
```

### 3. Launch the Web App & AI Verdict Service
```bash
# Start the Vite web app at http://localhost:5173
npm run dev

# (Optional) Run the standalone AI Escrow Agent HTTP server on port 4020
npm --workspace @nilesafiri/ai-agent start
```

### 4. Deploy to Vercel (`*.vercel.app`)
The repository includes a pre-configured `vercel.json` and serverless functions (`api/health.mjs`, `api/evaluate.mjs`):
1. Import `Drehalas/NileSafiri` at **https://vercel.com/new** (keep Root Directory as `./` — `vercel.json` handles workspace builds automatically), **or** deploy via CLI:
   ```bash
   npx vercel --prod
   ```
2. Live serverless endpoints on your Vercel domain:
   - `GET /api/health` — service status & loaded SOW scenario keys
   - `GET /api/evaluate?scenario=escrow_0142_partial` — live Ed25519-signed AI verdict
   - `POST /api/evaluate` — evaluate custom invoice/shipping/photo evidence payloads

---

## 🛠️ Developer Integration Guide

### 1. Soroban Escrow Smart Contract (`contracts/soroban-escrow`)

`NileSafiriEscrowContract` manages conditional trade locks for any Stellar Asset Contract (`USDC`, `EURC`, `XLM`) or SEP-41 token.

#### Contract Methods
| Method | Caller Authorization | Description |
| :--- | :--- | :--- |
| `initialize(admin, arbiter)` | `admin` | Sets contract administrator and designated human dispute arbiter. |
| `register_attestor(attestor)` | `admin` | Whitelists an AI attestor public key allowed to sign verdicts. |
| `revoke_attestor(attestor)` | `admin` | Removes an attestor key from the active registry. |
| `create_escrow(buyer, seller, token, amount, deadline, terms_hash)` | `buyer` | Transfers `amount` from `buyer` into the contract until `deadline`. |
| `release(escrow_id, attestor, verdict_hash)` | Registered `attestor` | Releases 100% of locked funds to `seller` and records `verdict_hash`. |
| `partial_release(escrow_id, attestor, seller_amount, verdict_hash)` | Registered `attestor` | Transfers `seller_amount` to `seller` and refunds `amount - seller_amount` to `buyer` atomically. |
| `refund_expired(escrow_id)` | Permissionless (after `deadline`) | Returns 100% of funds to `buyer` once `ledger.timestamp >= deadline` if still `Active`. |
| `refund_by_verdict(escrow_id, attestor, verdict_hash)` | Registered `attestor` | Refunds 100% to `buyer` prior to expiry upon verified non-delivery. |
| `open_dispute(escrow_id, caller, reason_hash)` | `buyer` or `seller` | Freezes an `Active` escrow (`Disputed`), blocking attestor release and auto-expiry. |
| `resolve_dispute(escrow_id, seller_amount, resolution_hash)` | Human `arbiter` | Splits disputed funds (`seller_amount` to `seller`, remainder to `buyer`) and marks `Resolved`. |

#### Example: Invoking via Stellar CLI on Testnet
```bash
stellar contract invoke \
  --id $SOROBAN_ESCROW_CONTRACT_ID \
  --source buyer-account \
  --network testnet \
  -- \
  create_escrow \
  --buyer GBX4...7QZ2 \
  --seller GCK...W9PA \
  --token $TESTNET_USDC_SAC_ID \
  --amount 12000000000 \
  --deadline 1796000000 \
  --terms_hash a1b2c3d4e5f6a1b2c3d4e5f6a1b2c3d4e5f6a1b2c3d4e5f6a1b2c3d4e5f6a1b2
```

---

### 2. Wallet Connection, Corridor Quotes & Direct Payments (`@nilesafiri/sdk`)

Add Europe ↔ Türkiye ↔ East Africa quoting, SEP-0007 payment links, QR codes, and wallet connection to any TypeScript or React app:

```typescript
import {
  NileSafiriWalletConnector,
  getCorridorQuote,
  submitDirectPayment,
  buildSep7PaymentLink,
  generatePaymentQrMatrix,
} from '@nilesafiri/sdk';

// 1. Connect Stellar Wallet (Freighter browser extension with Testnet fallback)
const wallets = new NileSafiriWalletConnector('TESTNET');
const connected = await wallets.connect('freighter');
console.log(connected.shortAddress); // "GBX4...7QZ2"

// 2. Get upfront FX rate, DEX path, and remittance fee comparison
const quote = getCorridorQuote({
  sourceAsset: 'EURC',
  destinationAsset: 'KES',
  sendAmount: 500,
});
console.log(quote.routeDisplay);           // "EUR → TRY → KES"
console.log(quote.estimatedReceiveAmount); // 73500 (1 EUR ≈ 147 KES)
console.log(quote.networkFeeXlm);          // "0.00001"

// 3. Submit a one-step direct payment (or set useClaimableBalance: true if recipient lacks a trustline)
const receipt = await submitDirectPayment({
  sender: connected.publicKey,
  recipient: 'GDQ7NILESAFIRIRECIPIENT00000000000000000000000000000K3LM',
  sourceAsset: 'EURC',
  destinationAsset: 'KES',
  sendAmount: 500,
});
console.log(receipt.explorerUrl); // https://stellar.expert/explorer/testnet/tx/...

// 4. Generate SEP-0007 URI & 21x21 QR matrix for mobile wallets (LOBSTR / Freighter)
const sep7Uri = buildSep7PaymentLink({
  destination: 'GDQ7NILESAFIRIRECIPIENT00000000000000000000000000000K3LM',
  amount: 500,
  assetCode: 'EURC',
  memo: 'Invoice-0142',
});
const qrGrid = generatePaymentQrMatrix(sep7Uri);
```

---

### 3. Building Soroban Escrow Transactions (`SorobanEscrowClient`)

Wrap all 6 Soroban contract operations with automatic 7-decimal stroop scaling and deterministic SHA/FNV terms hashing:

```typescript
import { SorobanEscrowClient } from '@nilesafiri/sdk';

const escrowClient = new SorobanEscrowClient({
  contractId: process.env.SOROBAN_ESCROW_CONTRACT_ID,
  rpcUrl: 'https://soroban-testnet.stellar.org',
});

// 1. Lock 1,200 USDC for Kampala delivery
const createIx = escrowClient.buildCreateEscrowInvocation({
  buyer: 'GBX4NILESAFIRITESTNETWALLET00000000000000000000000007QZ2',
  seller: 'GCKSELLER0000000000000000000000000000000000000000000W9PA',
  asset: 'USDC',
  amount: 1200, // Automatically scaled to 12_000_000_000 stroops
  deadlineIso: '2026-11-30T00:00:00Z',
  deliveryConditions: 'Goods delivered in Kampala with signed receipt',
});

// 2. Build proportional partial release (900 USDC seller / 300 USDC buyer)
const partialIx = escrowClient.buildPartialReleaseInvocation({
  escrowId: 142,
  attestor: 'GAT7NILESAFIRIATTESTOR0000000000000000000000000000002XQ1',
  sellerAmount: 900,
  verdictHash: '8f3c...e91a',
});
```

---

### 4. AI Escrow Agent & Ed25519 Verdict Signing (`@nilesafiri/ai-agent`)

Evaluate trade documents (`Invoice.pdf`, `Shipping-doc.pdf`, `Delivery-photo.jpg`), compute risk scores, calculate proportional partial-delivery splits, and sign canonical verdict hashes with WebCrypto `Ed25519`:

```typescript
import {
  SOW_ESCROW_SCENARIOS,
  evaluateEscrowEvidence,
  createEd25519AttestorSigner,
} from '@nilesafiri/ai-agent';

// 1. Evaluate trade evidence (e.g., Escrow #0142: 300 of 400 units delivered in Kampala)
const verdict = evaluateEscrowEvidence(SOW_ESCROW_SCENARIOS.escrow_0142_partial);

console.log(verdict.decision);          // "partial_release"
console.log(verdict.sellerAmount);      // 900 (USDC)
console.log(verdict.buyerRefundAmount); // 300 (USDC)
console.log(verdict.risk.level);        // "Low"
console.log(verdict.reasoning);
// "The invoice lists 400 units at 3 USDC each. The shipping document and the delivery photo
//  show 300 units received in Kampala on 24 Nov, before the deadline. The other 100 units
//  are marked as backordered. Release is proportional to confirmed delivery:
//  900 USDC to the seller, 300 USDC back to the buyer."

// 2. Cryptographically sign & verify the verdict hash with an Ed25519 attestor keypair
const attestorSigner = await createEd25519AttestorSigner();
const signatureHex = await attestorSigner.signVerdict(verdict);
const isValid = await attestorSigner.verifyVerdict(verdict, signatureHex); // true
```

#### HTTP Microservice Endpoint (`services/ai-agent/src/server.ts`)
```bash
curl -X POST http://localhost:4020/evaluate \
  -H "Content-Type: application/json" \
  -d '{
    "escrowId": "0142",
    "corridor": "Türkiye → Uganda",
    "asset": "USDC",
    "totalAmount": 1200,
    "deadlineLabel": "30 Nov 2026",
    "deliveryConditions": "Goods delivered in Kampala with signed receipt",
    "evidence": [
      { "id": "1", "fileName": "Invoice.pdf", "kind": "invoice", "parsedStatus": "Parsed", "extractedFacts": { "orderedUnits": 400, "unitPrice": 3 } },
      { "id": "2", "fileName": "Shipping-doc.pdf", "kind": "shipping_doc", "parsedStatus": "Parsed", "extractedFacts": { "deliveredUnits": 300, "backorderedUnits": 100, "destinationCity": "Kampala", "deliveryDateLabel": "24 Nov" } }
    ]
  }'
```

---

### 5. SEP-10 Authentication & SEP-24 Anchor Flows (`@nilesafiri/sdk`)

Integration stubs ready to connect licensed Stellar fiat/mobile-money anchors (e.g., EUR SEPA, TRY bank rails, East African mobile money):

```typescript
import {
  authenticateSep10Stub,
  initiateSep24InteractiveFlowStub,
} from '@nilesafiri/sdk';

const session = await authenticateSep10Stub({
  account: 'GBX4NILESAFIRITESTNETWALLET00000000000000000000000007QZ2',
  anchorDomain: 'testanchor.stellar.org',
});

const withdrawal = await initiateSep24InteractiveFlowStub({
  type: 'withdraw',
  assetCode: 'KES',
  amount: 73500,
  jwtToken: session.jwtToken,
});
console.log(withdrawal.interactiveUrl);
```

---

## 🛡️ AI Trust Boundary & Security Guarantees

1. **Zero AI Custody**: User tokens reside strictly inside `NileSafiriEscrowContract`. The AI service never possesses buyer, seller, or contract admin keys.
2. **On-Chain Signature Enforcement**: `release`, `partial_release`, and `refund_by_verdict` invoke `attestor.require_auth()` and verify `DataKey::Attestor(attestor) == true` inside Soroban persistent storage.
3. **Human Arbiter Override**: Either party can call `open_dispute` at any point while an escrow is `Active`, immediately freezing AI attestor execution and expiry auto-refunds until the human `arbiter` calls `resolve_dispute`.
4. **Single-Settlement State Machine**: Once an escrow transitions from `Active` to `Released`, `PartiallyReleased`, `Refunded`, or `Resolved`, all subsequent settlement calls revert deterministically with `EscrowError::EscrowNotActive`.

---

## 🧪 End-to-End Corridor Validation Scenarios

All five Month 1 SOW validation flows are covered by automated tests across `contracts/soroban-escrow/src/test.rs`, `packages/sdk/src/sdk.test.ts`, and `services/ai-agent/src/agent.test.ts`:

| Scenario | Corridor | Amount & Asset | Condition | Expected On-Chain Outcome |
| :--- | :--- | :--- | :--- | :--- |
| **A. Full Delivery** | Germany → Kenya | `800 EURC` | 20/20 units delivered in Nairobi on time | `release` → `800 EURC` to seller |
| **B. Partial Delivery (`#0142`)** | Türkiye → Uganda | `1,200 USDC` | 300/400 units delivered in Kampala; 100 backordered | `partial_release` → `900 USDC` seller, `300 USDC` buyer |
| **C. Expired Shipment** | Europe → Tanzania | `500 USDC` | No delivery confirmation past deadline | `refund_expired` → `500 USDC` returned to buyer |
| **D. Contested Shipment** | Türkiye → Kenya | `1,500 USDC` | Conflicting damage claim escalated via `open_dispute` | `resolve_dispute` by human arbiter (`900` / `600` split) |
| **E. Instant Direct Send** | Europe → Kenya | `500 EURC` | One-step DEX path `EUR → TRY → KES` (no escrow) | Direct settlement (`≈ 73,500 KES`) in ~5 seconds |

---

## License

MIT © NileSafiri Core Team

# NileSafiri Pay

**Instant cross-border Stellar payments & AI-attested Soroban escrow for the Europe ↔ Türkiye ↔ East Africa corridors.**

> *The Nile links East Africa, and **safiri** is Swahili for "to travel": money travelling the Europe, Türkiye, and East Africa corridor in seconds for a fraction of a cent.*

---

## Month 1 Scope (30-Day Instawards Engagement)

NileSafiri Pay addresses two core friction points in cross-border trade between **Europe, Türkiye, and East Africa (Kenya, Uganda, Tanzania, Rwanda, Ethiopia)**:
1. **High remittance fees & slow settlement** (traditional providers charge 5–8% + FX spread and take 1–3 days).
2. **Counterparty trust** (buyers hesitate to pay before delivery; suppliers hesitate to ship before payment).

### Repository Architecture

```text
NileSafiri/
├── contracts/
│   └── soroban-escrow/     # Deliverable 1: Rust Soroban Escrow Smart Contract
├── packages/
│   └── sdk/                # Deliverable 2: @nilesafiri/sdk (Wallets, Path Payments, Escrow, SEP-10/24)
├── services/
│   └── ai-agent/           # Deliverable 3a: @nilesafiri/ai-agent (Evidence Parser, Risk Scorer, Verdict Signer)
├── apps/
│   └── web/                # Deliverable 3b: @nilesafiri/web (Send, Create Escrow, AI Verdict & Activity UI)
├── docs/
│   └── SOW-Month1-Summary.md
└── legacy/
    └── opacuspay-template/ # Archived initial reference files (excluded from builds)
```

---

## AI Trust Boundary

- **Non-custodial by design**: User funds (USDC, EURC, XLM) are locked strictly inside the Soroban smart contract. The AI agent **never** holds user funds.
- **Verifiable attestor signatures**: Funds release or partially release only when signed by a contract-registered **attestor key** (`release` / `partial_release`), or by a **human arbiter** (`resolve_dispute`) if either party opens a dispute.
- **Automatic expiry protection**: If the deadline passes without a verdict or active dispute, `refund_expired` returns 100% of locked funds to the buyer.

---

## Quickstart

### Prerequisites
- **Rust** (`>= 1.80`) with `clippy`
- **Node.js** (`>= 20`) & `npm`

### 1. Run Soroban Smart Contract Tests & Lint
```bash
npm run contract:test
npm run contract:clippy
```

### 2. Install & Build TypeScript Workspaces
```bash
npm install
npm run build
npm test
```

### 3. Start the NileSafiri Pay Web App
```bash
npm run dev
```

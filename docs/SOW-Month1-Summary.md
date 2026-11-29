# NileSafiri Pay — Month 1 Statement of Work Summary

## Project Overview
- **Project**: NileSafiri Pay
- **Team**: NileSafiri Core Team (Stellar Türkiye Chapter)
- **Target Network**: Stellar Testnet (Soroban + Horizon DEX)
- **Target Corridors**: Europe ↔ Türkiye ↔ East Africa (`EUR → TRY → KES / UGX / TZS`)

## Month 1 Deliverables

### Deliverable 1: Soroban Escrow Contract (`contracts/soroban-escrow`)
- **Supported Assets**: USDC, EURC, XLM (via Stellar Asset Contract / SEP-41 `token::Client`)
- **Required Methods**:
  - `create_escrow`: Lock buyer funds with seller address, token, amount, deadline, and terms hash.
  - `release`: Full release to seller when authorized by a registered AI attestor key.
  - `partial_release`: Proportional split (`seller_amount` to seller, remainder back to buyer) authorized by a registered attestor key.
  - `refund_expired`: Automatic full refund to buyer once ledger timestamp reaches `deadline`.
  - `open_dispute`: Buyer or seller freezes an active escrow for human review.
  - `resolve_dispute`: Human arbiter resolves a disputed escrow with custom split (`0..=amount`).
- **Governance & Safety**:
  - Registered **attestor registry** (`register_attestor`, `revoke_attestor`) + designated **human arbiter**.
  - Strict single-settlement state machine preventing double release or post-settlement refund.

### Deliverable 2: Payments & Wallet SDK (`packages/sdk`)
- Multi-wallet connector interface (`Freighter`, `xBull`, `LOBSTR`, `Albedo`, plus Testnet demo wallet).
- Direct payments, SEP-0007 payment links, QR payloads, claimable balance builders, and corridor path-payment quotes (`EUR → TRY → KES/UGX/TZS`).
- Typed Soroban escrow client wrapping all 6 contract methods.
- SEP-10 Web Authentication and SEP-24 Interactive Anchor deposit/withdrawal flow stubs.

### Deliverable 3: Web App & AI Escrow Agent (`services/ai-agent` & `apps/web`)
- **AI Escrow Agent**: Parses invoice, shipping document, and delivery photo metadata; performs rule checks & proportional unit math; computes risk score; outputs written reasoning + Ed25519 attestor-signed verdict (`Release`, `Partial release`, `Refund`, `Escalate to human`).
- **Web App Screens**:
  1. **Send Money**: Direct payment / Escrow toggle, corridor rate & route breakdown (`EUR → TRY → KES`), corridor cost comparison (NileSafiri Pay vs. 5–8% traditional remittance), payment link & QR generator, and live transaction feed with `Stellar.Expert` links.
  2. **Create Escrow & My Escrows**: Lock USDC/EURC/XLM with delivery terms, deadline, and evidence upload; view status pills (`Awaiting verdict`, `Released`, `Partial release`, `Refunded`, `Disputed`).
  3. **Escrow Detail & AI Verdict**: Inspect parsed evidence (`Escrow #0142`), review AI reasoning, risk score, and attestor signature (`GAT...2XQ1`), open disputes, add evidence, and review & sign partial/full settlements.

## Week 4 End-to-End Validation Scenarios
1. **Scenario A — Germany → Kenya**: On-time full delivery (`800 EURC` → full `release`).
2. **Scenario B — Türkiye → Uganda (`Escrow #0142`)**: 300 of 400 units delivered (`1,200 USDC` → `partial_release`: `900 USDC` seller / `300 USDC` buyer).
3. **Scenario C — Europe → Tanzania**: No delivery past deadline (`500 USDC` → `refund_expired`).
4. **Scenario D — Contested Shipment**: Disputed delivery escalated via `open_dispute` and settled by human arbiter via `resolve_dispute`.
5. **Scenario E — Europe → Kenya Direct Send**: Instant `500 EURC → ≈ 73,500 KES` path payment with zero escrow lock.

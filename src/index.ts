/**
 * OpacusPay & Bounded Escrow — Standalone Integration SDK
 * Drop-in package for integrating OpacusPay (HTTP 402 / x402), On-Chain Escrow (ERC-7753 / V12),
 * Gasless Facilitator, Streaming Micropayments, and Verifiable Task Escrow Orchestration
 * into any TypeScript / Node.js / Web3 project.
 */

// 1. On-Chain ERC-7753 Two-Party Escrow (Lock, Release with Proof, Refund, Dispute, Arbitrate)
export {
  EscrowClient,
  type EscrowRecord as OnChainEscrowRecord,
  type EscrowCreateOptions
} from './escrow/ERC7753EscrowClient';

// 2. REST & V3 Session Escrow Client
export {
  OpacusEscrowClient,
  OPACUS_ESCROW_CONTRACT,
  type EscrowRecord,
  type EscrowLockOptions,
  type EscrowLockResult,
  type EscrowReleaseResult,
  type CreateEscrowOptions,
  type EscrowSession
} from './escrow/api-client';

// 3. Task Escrow Lifecycle & HMAC-SHA256 Execution Receipt Orchestrator (V3.1)
export {
  EscrowOrchestrator,
  ESCROW_ID_PREFIX,
  type EscrowState,
  type ToolReceipt,
  type ExecutionReceipt,
  type EscrowContext
} from './escrow/orchestrator';

// 4. OpacusPay x402 HTTP Micropayment Manager & Express Middleware
export {
  OpacusPaymentManager
} from './payment/x402';

// 5. AutoPaymentClient (Per-Call, Per-Byte, Per-Second Streaming & Express Verification Middleware)
export {
  AutoPaymentClient,
  PaymentMiddleware,
  type PaymentConfig,
  type ServicePricing,
  type AgentPaymentRequest
} from './payment/auto-payment-client';

// 6. Gasless Relayer Payment Facilitator
export {
  OpacusPayFacilitator,
  type GaslessPaymentRequest,
  type FacilitatorConfig,
  type PaymentResult
} from './payment/facilitator';

// 7. H3-DAC V2 Datagram & Streaming Escrow + ZK Batch Settlement
export {
  H3DACPaymentV2,
  type DatagramPayment,
  type StreamingSession,
  type BatchSettlement,
  type RelayerReputation
} from './payment/h3-dac-v2';

// 8. Payment Channels & Replay-Protected Datagram Settlement
export {
  PaymentManager,
  openPaymentChannel,
  updateChannel,
  closeChannel,
  type PaymentIntent,
  type AssetIdentifier,
  type EscrowCondition,
  type PaymentChannel,
  type PaymentChannelUpdate
} from './payment/payment-channels';

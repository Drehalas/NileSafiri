/**
 * OpacusPay Celo SDK — Unified Export
 */

export { CeloFeeManager } from './fee-currency.js';
export type { FeeEstimate } from './fee-currency.js';

export {
  getMiniPayAutoConnectScript,
  detectMiniPayFromUA,
  buildMiniPayDeeplink,
  buildReceiptDeeplink,
} from './minipay-connector.js';
export type { MiniPayDetectionResult } from './minipay-connector.js';

export { SocialConnectResolver } from './social-connect.js';
export type { PhoneLookupResult } from './social-connect.js';

export { OpacusCeloEscrow, EscrowStatus } from './escrow-celo.js';
export type { EscrowDetails, EscrowLockResult } from './escrow-celo.js';

export { X402Middleware } from './x402-middleware.js';
export type { X402RouteConfig, X402PaymentHeaders } from './x402-middleware.js';

export {
  CELO_MAINNET,
  CELO_SEPOLIA,
  MINIPAY_DEEPLINKS,
} from '../config/celo-constants.js';
export type { TokenConfig, NetworkConfig } from '../config/celo-constants.js';

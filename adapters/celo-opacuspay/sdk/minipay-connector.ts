/**
 * MiniPay Connector — Auto-connect for Opera MiniPay (Android/iOS)
 * 
 * MiniPay injects window.ethereum with isMiniPay=true.
 * No connect button, no sign-in step. The wallet connects on page load.
 * This module provides server-side detection helpers and client-side
 * JavaScript snippets for the Mini-App UI.
 */

export interface MiniPayDetectionResult {
  isMiniPay: boolean;
  userAddress: string | null;
  chainId: number | null;
}

/**
 * Client-side JavaScript to inject into the Mini-App HTML.
 * Detects MiniPay, auto-connects, and posts the result back.
 */
export function getMiniPayAutoConnectScript(): string {
  return `
<script>
(function() {
  const CELO_MAINNET_CHAIN_ID = '0xa4ec';   // 42220
  const CELO_SEPOLIA_CHAIN_ID = '0xaa36a7'; // 11142220 (0xa9ec5c)

  window.__opacusPay = {
    isMiniPay: false,
    address: null,
    chainId: null,
    ready: false
  };

  async function autoConnect() {
    // MiniPay detection
    if (window.ethereum && window.ethereum.isMiniPay) {
      window.__opacusPay.isMiniPay = true;
      try {
        const accounts = await window.ethereum.request({ method: 'eth_requestAccounts' });
        if (accounts && accounts.length > 0) {
          window.__opacusPay.address = accounts[0];
        }
        const chainId = await window.ethereum.request({ method: 'eth_chainId' });
        window.__opacusPay.chainId = parseInt(chainId, 16);
        window.__opacusPay.ready = true;

        // Dispatch custom event for UI reactivity
        window.dispatchEvent(new CustomEvent('opacuspay:connected', {
          detail: window.__opacusPay
        }));
        console.log('[OpacusPay] MiniPay connected:', window.__opacusPay.address);
      } catch (err) {
        console.error('[OpacusPay] MiniPay connect error:', err);
      }
    } else if (window.ethereum) {
      // Standard injected provider (MetaMask, etc.) — show connect button
      window.__opacusPay.isMiniPay = false;
      window.dispatchEvent(new CustomEvent('opacuspay:no-minipay'));
    } else {
      // No wallet at all
      window.dispatchEvent(new CustomEvent('opacuspay:no-wallet'));
    }
  }

  if (document.readyState === 'complete' || document.readyState === 'interactive') {
    autoConnect();
  } else {
    document.addEventListener('DOMContentLoaded', autoConnect);
  }
})();
</script>`;
}

/**
 * Detect MiniPay by checking the User-Agent header for Opera Mini / MiniPay signatures.
 * Server-side helper for conditional rendering.
 */
export function detectMiniPayFromUA(userAgent: string): boolean {
  if (!userAgent) return false;
  const ua = userAgent.toLowerCase();
  return (
    ua.includes('minipay') ||
    ua.includes('opera mini') ||
    ua.includes('opr/') // Opera mobile browser
  );
}

/**
 * Build a MiniPay deeplink to open the OpacusPay Mini-App inside MiniPay.
 */
export function buildMiniPayDeeplink(appUrl: string): string {
  return `https://link.minipay.xyz/browse?url=${encodeURIComponent(appUrl)}`;
}

/**
 * Build a receipt deeplink with celebration animation.
 */
export function buildReceiptDeeplink(txHash: string): string {
  return `https://link.minipay.xyz/receipt?tx=${txHash}&celebrate`;
}

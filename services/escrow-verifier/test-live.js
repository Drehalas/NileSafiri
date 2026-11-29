require('dotenv').config({ path: '../../.env.base' });
const { ethers } = require('ethers');
const { escrowValidFlow } = require('./escrow-service');
const crypto = require('crypto');

function sha256(content) {
  return crypto.createHash("sha256").update(content).digest("hex");
}

async function runLiveTest() {
  const privateKey = process.env.PRIVATE_KEY;
  if (!privateKey) {
    console.error("No PRIVATE_KEY found in .env.base");
    process.exit(1);
  }

  const wallet = new ethers.Wallet(privateKey);
  console.log(`[TEST] Starting escrow test with Env Base Wallet: ${wallet.address}`);

  try {
    const { capabilityGuard } = require('./escrow-service');
    // V3: Yetkilendirme (Capability Registration)
    capabilityGuard.registerAgentCapabilities("chalinke-agent-mpc", ["create_escrow"]);

    const result = await escrowValidFlow({
      agentId: "chalinke-agent-mpc",
      amount: 0, // Düşük risk ve state delta uyumu için
      vendorWallet: "0xVendorTestWallet",
      deliveryId: `CHK-LIVE-${Date.now()}`,
      documentHash: sha256("test document content"),
      deliveryTimestamp: Date.now(),
      executionTrace: "live_trace_999",
      toolReceipts: "receipt_888",
      customerSignature: "mock_sig_1",
      vendorSignature: "mock_sig_2"
    });

    console.log("[TEST] Escrow operation fully successful:", result);
  } catch (error) {
    console.error("[TEST] Escrow operation failed:", error.message);
  }
}

runLiveTest();

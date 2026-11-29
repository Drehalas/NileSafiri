const CHALINKE_CONFIG = {
  arbitrator: process.env.CHALINKE_ARBITRATOR_ADDRESS || "0xCHALINKE_GNOSIS_SAFE_ADDRESS",
  arbitratorThreshold: 2,
  arbitratorMembers: [
    "0xCHALINKE_LEGAL_WALLET",
    "0xCHALINKE_FINANCE_WALLET",
    "0xCHALINKE_TECH_WALLET"
  ]
};

async function initiateDispute(escrowId, reason) {
  await notifyArbitrators(escrowId, reason);
  await logDisputeOnChain(escrowId, reason, Date.now());
}

async function notifyArbitrators(escrowId, reason) {
  console.log(`Notifying Chalinke multisig members for escrow ${escrowId}: ${reason}`);
}

async function logDisputeOnChain(escrowId, reason, timestamp) {
  console.log(`Logging dispute on-chain for ${escrowId}: ${reason} at ${timestamp}`);
}

module.exports = {
  CHALINKE_CONFIG,
  initiateDispute
};

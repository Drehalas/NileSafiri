const axios = require("axios");
const crypto = require("crypto");

const WEBHOOK_CONFIG = {
  endpoint: process.env.CHALINKE_WEBHOOK_ENDPOINT || "https://api.chalinke.com/escrow/events",
  secret: process.env.CHALINKE_WEBHOOK_SECRET || "default_secret",
  retries: 3
};

function hmacSign(payloadStr, secret) {
  return crypto.createHmac("sha256", secret).update(payloadStr).digest("hex");
}

function sleep(ms) {
  return new Promise(resolve => setTimeout(resolve, ms));
}

async function notifyWebhook(event, escrowId, data) {
  const payload = {
    event,
    escrowId,
    timestamp: new Date().toISOString(),
    data: {
      escrowId: data.escrowId,
      status: data.status,
      grossAmountUsdc: data.grossAmountUsdc,
      netAmountUsdc: data.netAmountUsdc,
      txHash: data.txHash,
      proofHash: data.proofHash || null,
      deadline: data.deadline || null
    }
  };

  if (process.env.NODE_ENV === "test") return;

  const signature = hmacSign(JSON.stringify(payload), WEBHOOK_CONFIG.secret);

  for (let attempt = 1; attempt <= WEBHOOK_CONFIG.retries; attempt++) {
    try {
      await axios.post(WEBHOOK_CONFIG.endpoint, payload, {
        headers: {
          "X-Chalinke-Signature": signature,
          "Content-Type": "application/json"
        },
        timeout: 5000
      });
      break;
    } catch (err) {
      if (attempt === WEBHOOK_CONFIG.retries) {
        console.error(`WEBHOOK_FAILED: ${escrowId}`, err.message);
      }
      await sleep(attempt * 1000);
    }
  }
}

module.exports = { notifyWebhook };

const cron = require("node-cron");
const { initiateDispute } = require("./arbitrator-config");
const { notifyWebhook } = require("./webhook");

const escrowRegistry = new Map();

function runDeadlineMonitor() {
  const now = Date.now();
  
  for (const [escrowId, record] of escrowRegistry.entries()) {
    if (record.status !== "locked") continue;
    
    if (now >= record.deadline) {
      console.log(`TIMEOUT: escrowId ${escrowId} — arbitrator iade başlatıyor`);
      
      initiateDispute(escrowId, "DEADLINE_EXCEEDED").catch(console.error);
      notifyWebhook("timeout", escrowId, record).catch(console.error);
      
      escrowRegistry.set(escrowId, { ...record, status: "disputed" });
    }
  }
}

cron.schedule(`*/${process.env.DEADLINE_MONITOR_INTERVAL_MINUTES || 5} * * * *`, async () => {
  runDeadlineMonitor();
});

module.exports = { escrowRegistry, runDeadlineMonitor };

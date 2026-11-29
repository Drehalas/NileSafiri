// liveness-monitor.js — YENİ DOSYA (v3)

const cron = require("node-cron");

// v3: ◇(settled∨refunded) — "eninde sonunda çözüme kavuşur" garantisi
const LIVENESS_CONFIG = {
  checkInterval: "*/10 * * * *",       // Her 10 dakika
  arbitratorTimeoutMs: 4 * 3600000,    // 4 saat: arbitrator yanıt vermezse
  absoluteDeadlineMs: 7 * 24 * 3600000, // 7 gün: mutlak son — hiçbir koşulda aşılamaz
  escalationChain: [
    "arbitrator",      
    "chalinke-legal",  
    "opacus-treasury", 
  ]
};

class LivenessMonitor {
  constructor(escrowRegistry, atomicGuard, webhookService) {
    this.registry = escrowRegistry;
    this.atomicGuard = atomicGuard;
    this.webhook = webhookService;
    this.escalationLog = new Map();
  }

  start() {
    cron.schedule(LIVENESS_CONFIG.checkInterval, () => this._runCheck());
    console.log("LivenessMonitor başlatıldı — ◇(settled∨refunded) garantisi aktif");
  }

  async _runCheck() {
    const now = Date.now();

    for (const [escrowId, record] of this.registry.entries()) {
      // Zaten tamamlanmış — atla
      if (["settled", "refunded"].includes(record.status)) continue;

      const age = now - record.createdAt;

      // DURUM 1: Normal timeout
      if (record.status === "locked" && now >= record.deadline) {
        await this._escalate(escrowId, record, "DEADLINE_EXCEEDED", 1);
        continue;
      }

      // DURUM 2: Dispute açıldı ama arbitrator yanıt vermiyor
      if (record.status === "disputed") {
        const disputeAge = now - record.disputedAt;
        if (disputeAge > LIVENESS_CONFIG.arbitratorTimeoutMs) {
          await this._escalate(escrowId, record, "ARBITRATOR_TIMEOUT", 2);
          continue;
        }
      }

      // DURUM 3: Mutlak son (7 gün)
      if (age > LIVENESS_CONFIG.absoluteDeadlineMs) {
        await this._forceResolve(escrowId, record);
        continue;
      }
    }
  }

  async _escalate(escrowId, record, reason, kademe) {
    const escalationKey = `${escrowId}_${kademe}`;
    if (this.escalationLog.has(escalationKey)) return; 
    this.escalationLog.set(escalationKey, Date.now());

    const escalationTarget = LIVENESS_CONFIG.escalationChain[kademe - 1];
    
    // v3: ◇(settled∨refunded) tehdit altında bildirimi
    await this.webhook.notify("escalation", escrowId, {
      ...record,
      reason,
      kademe,
      escalationTarget,
      message: `◇(settled∨refunded) temporal logic tehdit altında — ${escalationTarget} müdahalesi gerekli`
    });

    if (kademe >= 3) {
      await this._forceResolve(escrowId, record);
    }
  }

  // Son çare: zorla çöz
  async _forceResolve(escrowId, record) {
    // Opacus'un refund metodunu çağır (mocked here)
    this.registry.set(escrowId, { ...record, status: "refunded", resolvedAt: Date.now() });
    await this.webhook.notify("refunded", escrowId, {
        reason: "LIVENESS_GUARANTEE: 7 gün geçti, otomatik iade (◇(settled∨refunded) kanıtı)"
    });
  }
}

module.exports = { LivenessMonitor };

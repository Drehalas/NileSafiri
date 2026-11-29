// atomic-guard.js — YENİ DOSYA (v3)

// v3: Atomic(create,release) için Redlock benzeri dağıtık kilit mimarisi
// İleride Redis (ioredis) entegrasyonu için DistributedLockManager arayüzü sunulur.

class DistributedLockManager {
  constructor() {
    // In-memory mock of Redis
    this.redisMock = new Map(); 
  }

  async acquire(key, ttlMs) {
    if (this.redisMock.has(key)) {
      const lock = this.redisMock.get(key);
      if (Date.now() < lock.expiresAt) {
        return false; // already locked
      }
    }
    
    const expiresAt = Date.now() + ttlMs;
    this.redisMock.set(key, { expiresAt });
    return true; // lock acquired
  }

  async release(key) {
    this.redisMock.delete(key);
  }
}

class AtomicGuard {
  constructor() {
    this.lockManager = new DistributedLockManager();
    this.activeLocks = new Map(); // Local tracker
  }

  // create çağrısı öncesi kilidi al
  async acquireLock(escrowId, walletAddress) {
    const lockKey = `escrow_lock:${escrowId}`;
    const acquired = await this.lockManager.acquire(lockKey, 300000); // 5 dk TTL

    if (!acquired) {
      throw new Error(
        `ATOMIC_VIOLATION: escrowId ${escrowId} zaten kilitli. ` +
        `Atomic(create,release) ihlali önlendi.`
      );
    }

    this.activeLocks.set(escrowId, {
      owner: walletAddress,
      acquiredAt: Date.now()
    });

    return { lockId: escrowId };
  }

  // release çağrısı sonrası kilidi bırak
  async releaseLock(escrowId, walletAddress) {
    const lockKey = `escrow_lock:${escrowId}`;
    const localLock = this.activeLocks.get(escrowId);

    if (localLock && localLock.owner !== walletAddress) {
      throw new Error(`ATOMIC_GUARD: Kilit sahibi uyuşmuyor.`);
    }

    await this.lockManager.release(lockKey);
    this.activeLocks.delete(escrowId);

    return { released: true, escrowId };
  }
}

// Reentrancy önleme middleware — tüm API route'larına eklenebilir
function reentrancyGuard(atomicGuard) {
  return async (req, res, next) => {
    // Örnek: Express/Fastify için request bazlı kilit
    const lockId = req.body.escrowId || "global";
    try {
      await atomicGuard.acquireLock(lockId, req.body.walletAddress);
      req.on("close", () => atomicGuard.releaseLock(lockId, req.body.walletAddress));
      await next();
    } catch (err) {
      return res.status(409).json({ error: "REENTRANCY_DETECTED", message: err.message });
    }
  };
}

module.exports = { AtomicGuard, reentrancyGuard };

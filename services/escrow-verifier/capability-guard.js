// capability-guard.js — YENİ DOSYA (v3)

const { ethers } = require("ethers");

/**
 * CapabilityRoot(agent)
 * Ajanın sahip olduğu yetkilerin (capabilities) merkle root'u.
 * Ajan sonradan yetkisini değiştiremez, bu root ile settlement anında doğrulanır.
 */
class CapabilityGuard {
  constructor() {
    this.capabilities = new Map();
  }

  // Ajan oluşturulurken çağrılır
  registerAgentCapabilities(agentId, permissions) {
    // permissions: ["create_escrow", "approve_delivery", "request_refund"]
    // Tüm izinlerin hashlerini alıp basit bir merkle root veya hash zinciri oluştur
    const sortedPerms = [...permissions].sort();
    const payload = JSON.stringify({ agentId, permissions: sortedPerms });
    const capabilityRoot = ethers.keccak256(ethers.toUtf8Bytes(payload));

    this.capabilities.set(agentId, {
      permissions: sortedPerms,
      capabilityRoot
    });

    return capabilityRoot;
  }

  getCapabilityRoot(agentId) {
    const record = this.capabilities.get(agentId);
    if (!record) return null;
    return record.capabilityRoot;
  }

  verifyCapability(agentId, requiredPermission) {
    const record = this.capabilities.get(agentId);
    if (!record) {
      throw new Error(`CAPABILITY_VIOLATION: ${agentId} için yetki kaydı bulunamadı.`);
    }

    if (!record.permissions.includes(requiredPermission)) {
      throw new Error(`CAPABILITY_VIOLATION: ${agentId} ajanı '${requiredPermission}' yetkisine sahip değil.`);
    }

    return record.capabilityRoot;
  }
}

module.exports = { CapabilityGuard };

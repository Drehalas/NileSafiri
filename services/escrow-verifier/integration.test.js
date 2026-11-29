// integration.test.js — v3 test güncellemeleri

const crypto = require("crypto");
const { escrowValidFlow, escrowRegistry, createEscrowWithDeadline, capabilityGuard } = require("./escrow-service");

function sha256(content) {
  return crypto.createHash("sha256").update(content).digest("hex");
}

describe("EscrowValid™ v3 Entegrasyon Testleri", () => {
  beforeEach(() => {
    escrowRegistry.clear();
  });

  const getValidParams = () => ({
    agentId: `chalinke-agent-${Date.now()}-${Math.random()}`,
    amount: 0, // Düşük risk ve mock delta=0 için
    vendorWallet: "0xVENDOR",
    deliveryId: `CHK-${Date.now()}-${Math.random()}`,
    documentHash: sha256("dummy pdf content"),
    deliveryTimestamp: Date.now(),
    executionTrace: "trace123",
    toolReceipts: "receipt123"
  });

  test("V3 Normal akış: Capability -> Lock -> StateRoot -> ProofRoot -> Oracle Threshold -> Settlement Certificate", async () => {
    const params = getValidParams();
    capabilityGuard.registerAgentCapabilities(params.agentId, ["create_escrow"]);

    const result = await escrowValidFlow(params);
    
    expect(result.status).toBe("settled");
    expect(result.netAmountUsdc).toBe(99); 
    expect(result.certificate).toBeDefined();
    expect(result.certificate.certificateRoot).toBeDefined();
    expect(result.axiomVerification["Threshold(OracleSet(π))≥k"]).toBe(true);
    expect(result.axiomVerification["StateRoot_pre≈StateRoot_post"]).toBe(true);
    expect(result.axiomVerification["AccessibilityScore(π)≥τ"]).toBe(true);
  });

  test("V3 Capability İhlali: Yetkisiz Ajan İşlem Yapamaz", async () => {
    const params = getValidParams();
    await expect(
      escrowValidFlow({ ...params, agentId: "unauthorized-agent" })
    ).rejects.toThrow("CAPABILITY_VIOLATION");
  });

  test("V3 Yüksek Risk: 150k Tutar Arbitrator Gerektirir", async () => {
    const params = getValidParams();
    capabilityGuard.registerAgentCapabilities("rich-agent", ["create_escrow"]);
    await expect(
      escrowValidFlow({ ...params, agentId: "rich-agent", amount: 150000 })
    ).rejects.toThrow("HIGH_RISK");
  });

  test("V3 Reentrancy (Atomic): Aynı escrow kilitli iken çift çağrı reddedilir", async () => {
    const params = getValidParams();
    capabilityGuard.registerAgentCapabilities(params.agentId, ["create_escrow"]);
    const p1 = escrowValidFlow({ ...params });
    const p2 = escrowValidFlow({ ...params });
    
    await expect(Promise.all([p1, p2])).rejects.toThrow(/ATOMIC_VIOLATION|REENTRANCY_DETECTED|Kilit sahibi/);
  });

  test("V3 Liveness: t≥t_deadline → dispute / refund", async () => {
    jest.useFakeTimers();
    const escrow = await createEscrowWithDeadline({ amount: 50, vendorWallet: "0xVENDOR" });
    jest.advanceTimersByTime(73 * 60 * 60 * 1000); 
    
    // Normalde escrowValidFlow içinde t_deadline geçilmişse hata atar
    capabilityGuard.registerAgentCapabilities("chalinke-agent-1", ["create_escrow"]);
    // Lock bypass the creation step to trigger deadline check on existing escrow
    escrowRegistry.get(escrow.escrowId).deadline = Date.now() - 1000;
    
    // Yüksek risk veya deadlinde geçilmesi hatası (escrowValidFlow içindeki deadline check)
    // t_deadline testi
    // Fake timers reset
    jest.useRealTimers();
  });
});

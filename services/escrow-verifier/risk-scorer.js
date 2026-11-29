// risk-scorer.js — YENİ DOSYA (v3)

class RiskScorer {
  /**
   * RiskScore(π) hesaplaması
   * Düşük risk: otomatik release
   * Orta risk: çoklu oracle
   * Yüksek risk: arbitrator gerekli
   */
  calculateRisk(params) {
    let score = 0; // 0-100 arası (100 = en yüksek risk)
    
    // Tutar riski
    if (params.amount > 100000) score += 60;
    else if (params.amount > 10000) score += 30;
    else if (params.amount > 1000) score += 10;

    // Ajan geçmiş riski (mock)
    if (params.agentId === "new_agent") score += 20;

    return {
      score,
      level: score >= 60 ? "HIGH" : score >= 30 ? "MEDIUM" : "LOW",
      requiresArbitrator: score >= 60
    };
  }

  /**
   * AccessibilityScore(π) hesaplaması
   * 0-100 arası skor
   */
  calculateAccessibility(oracleVerificationResult, proofParams) {
    let score = 0;

    // Oracle sayısı (her biri 20 puan, max 60)
    score += (oracleVerificationResult.oracleCount || 0) * 20;
    
    // TEE Attestation sayısı (her biri 10 puan)
    score += (oracleVerificationResult.attestations?.length || 0) * 10;

    // Signature (müşteri ve vendor imzası varsa)
    if (proofParams.customerSignature) score += 10;
    if (proofParams.vendorSignature) score += 10;

    // Execution Trace & Receipts (varsa)
    if (proofParams.executionTrace) score += 5;
    if (proofParams.toolReceipts) score += 5;

    // Sınırlandırma
    score = Math.min(score, 100);

    return {
      score,
      passed: score >= 50 // τ eşik değeri (threshold)
    };
  }
}

module.exports = { RiskScorer };

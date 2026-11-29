// proof-generator.js — v3 güncelleme

const { ethers } = require("ethers");
const { MerkleTree } = require("merkletreejs");
const keccak256 = require("keccak256");

function generateProofRoot(params) {
  // v3: Basit bir hash yerine Merkle DAG Root (Proof Root) oluşturuyoruz
  
  const executionTraceHash = ethers.keccak256(ethers.toUtf8Bytes(params.executionTrace || "trace_empty"));
  const toolReceiptsHash = ethers.keccak256(ethers.toUtf8Bytes(params.toolReceipts || "receipts_empty"));
  const oracleAttestationsHash = ethers.keccak256(ethers.toUtf8Bytes(JSON.stringify(params.oracleAttestations || [])));
  
  // customer & vendor signature hashes (varsa)
  const customerSigHash = ethers.keccak256(ethers.toUtf8Bytes(params.customerSignature || "no_sig"));
  const vendorSigHash = ethers.keccak256(ethers.toUtf8Bytes(params.vendorSignature || "no_sig"));
  
  const outputHashPayload = JSON.stringify({
    deliveryId: params.deliveryId,
    escrowId: params.escrowId,
    payee: params.payee,
    amount: params.amount,
    timestamp: params.timestamp,
    documentHash: params.documentHash
  });
  const outputHash = ethers.keccak256(ethers.toUtf8Bytes(outputHashPayload));

  const leaves = [
    executionTraceHash,
    toolReceiptsHash,
    oracleAttestationsHash,
    customerSigHash,
    vendorSigHash,
    outputHash
  ].map(x => Buffer.from(x.slice(2), "hex"));

  const hashFn = x => Buffer.from(ethers.keccak256(x).slice(2), 'hex');

  const tree = new MerkleTree(leaves, hashFn, { sortPairs: true });
  const root = tree.getRoot().toString('hex');
  
  return {
    proofRoot: "0x" + root,
    leaves: leaves.map(l => "0x" + l.toString('hex'))
  };
}

function verifyProofRoot(submittedProofRoot, locallyComputedProofRoot) {
  if (submittedProofRoot !== locallyComputedProofRoot) {
    throw new Error("PROOF_MISMATCH: Verify(MerkleRoot(π)) başarısız — root uyuşmuyor");
  }
  return true;
}

module.exports = {
  generateProofRoot,
  verifyProofRoot
};

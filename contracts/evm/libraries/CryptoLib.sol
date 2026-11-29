// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

import {ECDSA} from "@openzeppelin/contracts/utils/cryptography/ECDSA.sol";
import {MerkleProof} from "@openzeppelin/contracts/utils/cryptography/MerkleProof.sol";

/**
 * @title CryptoLib
 * @author Opacus Protocol
 * @notice Cryptographic verification, replay protection, and certificate generation.
 * @dev All hashing uses abi.encode (not abi.encodePacked) to prevent hash collisions.
 *      All settlement/certificate roots include block.chainid and contract address
 *      for cross-chain and cross-deployment replay protection.
 *
 * Trust Assumptions:
 *   - TEE: Single active TEE can attest execution. minActiveTeeNodes ensures liveness.
 *     Future: V13 targets aggregated BLS / 2-of-3 threshold TEE signatures.
 *   - MPC: On-chain sees a single ECDSA signature from mpcMasterAddress. The threshold
 *     MPC network (e.g., GG20/FROST) produces this signature off-chain. The contract
 *     cannot distinguish single-key from threshold-produced signatures by design.
 */
library CryptoLib {

    // ──────────────────────────────────────────────
    //  Custom Errors
    // ──────────────────────────────────────────────

    /// @dev Thrown when a settlement root has already been used in this epoch.
    error SettlementReplay();
    /// @dev Thrown when a proof root has already been used in this epoch.
    error ProofReplay();
    /// @dev Thrown when an attestation root has already been used in this epoch.
    error AttestationReplay();
    /// @dev Thrown when a job ID has already been executed in this epoch.
    error JobReplay();
    /// @dev Thrown when the TEE signer is not active.
    error InvalidTEESigner();
    /// @dev Thrown when the number of active TEEs is below the minimum threshold.
    error InsufficientTEEs();
    /// @dev Thrown when the MPC signature does not match mpcMasterAddress.
    error InvalidMPCSignature();
    /// @dev Thrown when the MPC signature has expired.
    error MPCSignatureExpired();
    /// @dev Thrown when a Merkle proof does not verify.
    error InvalidMerkleProof();

    // ──────────────────────────────────────────────
    //  Structs
    // ──────────────────────────────────────────────

    /// @notice Stores TEE node status.
    struct TEENode {
        bool isActive;
    }

    /// @notice Immutable settlement certificate generated after successful proposal.
    struct SettlementCertificate {
        bytes32 escrowId;
        bytes32 proofRoot;
        bytes32 capabilityRoot;
        bytes32 attestationRoot;
        bytes32 settlementRoot;
        uint64 accessibilityScore;
        uint256 settlementTime;
        bytes32 certificateRoot;
    }

    // ──────────────────────────────────────────────
    //  Replay Protection (Epoch-based)
    // ──────────────────────────────────────────────

    /**
     * @notice Computes an epoch-scoped, domain-separated replay key.
     * @dev Key = keccak256(epoch, block.chainid, address(this), root).
     *      This prevents replay across epochs, chains, and contract deployments.
     * @param epoch Current protocol epoch.
     * @param root The root value to protect against replay.
     * @return The domain-separated replay key.
     */
    function replayKey(uint256 epoch, bytes32 root) internal view returns (bytes32) {
        return keccak256(abi.encode(epoch, block.chainid, address(this), root));
    }

    /**
     * @notice Applies all four replay protections for a settlement.
     * @dev Marks settlement root, proof root, attestation root, and job ID as used.
     *      Reverts if any of them have been used before in the current epoch.
     * @param epoch Current protocol epoch.
     * @param proofRoot The proof root from the escrow.
     * @param attRoot The attestation root from the TEE.
     * @param jobId The unique job identifier.
     * @param settlementRoot The computed settlement root.
     * @param usedSettlementRoots Storage mapping for settlement root replay tracking.
     * @param usedProofRoots Storage mapping for proof root replay tracking.
     * @param usedAttestationRoots Storage mapping for attestation root replay tracking.
     * @param executedJobs Storage mapping for job ID replay tracking.
     */
    function applyReplayProtections(
        uint256 epoch,
        bytes32 proofRoot,
        bytes32 attRoot,
        bytes32 jobId,
        bytes32 settlementRoot,
        mapping(bytes32 => bool) storage usedSettlementRoots,
        mapping(bytes32 => bool) storage usedProofRoots,
        mapping(bytes32 => bool) storage usedAttestationRoots,
        mapping(bytes32 => bool) storage executedJobs
    ) internal {
        bytes32 srKey = replayKey(epoch, settlementRoot);
        bytes32 prKey = replayKey(epoch, proofRoot);
        bytes32 arKey = replayKey(epoch, attRoot);
        bytes32 jKey  = replayKey(epoch, jobId);

        if (usedSettlementRoots[srKey]) revert SettlementReplay();
        if (usedProofRoots[prKey])      revert ProofReplay();
        if (usedAttestationRoots[arKey]) revert AttestationReplay();
        if (executedJobs[jKey])          revert JobReplay();

        usedSettlementRoots[srKey] = true;
        usedProofRoots[prKey]      = true;
        usedAttestationRoots[arKey] = true;
        executedJobs[jKey]          = true;
    }

    // ──────────────────────────────────────────────
    //  Hash Helpers (Domain-separated)
    // ──────────────────────────────────────────────

    /**
     * @notice Computes a domain-separated settlement root.
     * @dev Includes block.chainid and address(this) to prevent cross-chain
     *      and cross-deployment replay.
     * @param escrowId The escrow identifier.
     * @param proofRoot The expected proof root.
     * @param attestationRoot The TEE attestation root.
     * @param capabilityRoot The capability root.
     * @return The settlement root hash.
     */
    function computeSettlementRoot(
        bytes32 escrowId,
        bytes32 proofRoot,
        bytes32 attestationRoot,
        bytes32 capabilityRoot
    ) internal view returns (bytes32) {
        return keccak256(abi.encode(
            escrowId,
            proofRoot,
            attestationRoot,
            capabilityRoot,
            block.chainid,
            address(this)
        ));
    }

    /**
     * @notice Computes a domain-separated certificate root.
     * @param escrowId The escrow identifier.
     * @param proofRoot The expected proof root.
     * @param capabilityRoot The capability root.
     * @param attestationRoot The TEE attestation root.
     * @param settlementRoot The computed settlement root.
     * @param accessibilityScore The accessibility score from TEE attestation.
     * @return The certificate root hash.
     */
    function computeCertificateRoot(
        bytes32 escrowId,
        bytes32 proofRoot,
        bytes32 capabilityRoot,
        bytes32 attestationRoot,
        bytes32 settlementRoot,
        uint64 accessibilityScore
    ) internal view returns (bytes32) {
        return keccak256(abi.encode(
            escrowId,
            proofRoot,
            capabilityRoot,
            attestationRoot,
            settlementRoot,
            accessibilityScore,
            block.timestamp,
            block.chainid,
            address(this)
        ));
    }

    // ──────────────────────────────────────────────
    //  TEE Signature Verification
    // ──────────────────────────────────────────────

    /**
     * @notice Verifies a TEE attestation signature.
     * @dev Checks that: (1) enough TEEs are active, (2) signer is an active TEE.
     *      Uses EIP712 typed data hash for domain separation.
     * @param teeTypehash The EIP712 typehash for TEE attestations.
     * @param escrowId The escrow identifier.
     * @param proofRoot The expected proof root.
     * @param capabilityRoot The capability root.
     * @param accessibilityScore The TEE-reported accessibility score.
     * @param attestationRoot The attestation root.
     * @param teeSignature The TEE's ECDSA signature.
     * @param tees Storage mapping of TEE nodes.
     * @param activeTeeCount Current count of active TEE nodes.
     * @param minActiveTeeNodes Minimum required active TEE nodes.
     * @param eip712Digest The pre-computed EIP712 digest (from _hashTypedDataV4).
     */
    function verifyTEESignature(
        bytes32 teeTypehash,
        bytes32 escrowId,
        bytes32 proofRoot,
        bytes32 capabilityRoot,
        uint64 accessibilityScore,
        bytes32 attestationRoot,
        bytes memory teeSignature,
        mapping(address => TEENode) storage tees,
        uint256 activeTeeCount,
        uint256 minActiveTeeNodes,
        bytes32 eip712Digest
    ) internal view {
        if (activeTeeCount < minActiveTeeNodes) revert InsufficientTEEs();

        address teeSigner = ECDSA.recover(eip712Digest, teeSignature);
        if (!tees[teeSigner].isActive) revert InvalidTEESigner();
    }

    // ──────────────────────────────────────────────
    //  MPC Signature Verification (with expiry)
    // ──────────────────────────────────────────────

    /**
     * @notice Verifies an MPC master signature with expiry check.
     * @dev The MPC payload now includes a uint256 expiry timestamp.
     *      Signatures are rejected if block.timestamp >= expiry.
     * @param mpcMasterAddress The expected MPC master signer address.
     * @param mpcExpiry The signature expiry timestamp.
     * @param eip712Digest The pre-computed EIP712 digest (from _hashTypedDataV4).
     * @param mpcSignature The MPC's ECDSA signature.
     */
    function verifyMPCSignature(
        address mpcMasterAddress,
        uint256 mpcExpiry,
        bytes32 eip712Digest,
        bytes memory mpcSignature
    ) internal view {
        if (block.timestamp >= mpcExpiry) revert MPCSignatureExpired();

        address signer = ECDSA.recover(eip712Digest, mpcSignature);
        if (signer != mpcMasterAddress) revert InvalidMPCSignature();
    }

    // ──────────────────────────────────────────────
    //  Merkle Verification
    // ──────────────────────────────────────────────

    /**
     * @notice Verifies a Merkle proof for optimistic settlement.
     * @param jobId The unique job identifier.
     * @param resultHash The hash of the job result.
     * @param executionHash The hash of the execution trace.
     * @param attestationRoot The TEE attestation root.
     * @param lateness The lateness metric.
     * @param completeness The completeness metric.
     * @param merkleProof The Merkle proof path.
     * @param expectedProofRoot The expected root to verify against.
     */
    function verifyMerkleOptimistic(
        bytes32 jobId,
        bytes32 resultHash,
        bytes32 executionHash,
        bytes32 attestationRoot,
        uint256 lateness,
        uint256 completeness,
        bytes32[] memory merkleProof,
        bytes32 expectedProofRoot
    ) internal pure {
        bytes32 leaf = keccak256(abi.encode(
            jobId,
            resultHash,
            executionHash,
            attestationRoot,
            lateness,
            completeness
        ));
        if (!MerkleProof.verify(merkleProof, expectedProofRoot, leaf)) {
            revert InvalidMerkleProof();
        }
    }

    /**
     * @notice Verifies a Merkle proof for milestone settlement.
     * @param jobId The unique job identifier.
     * @param resultHash The hash of the job result.
     * @param executionHash The hash of the execution trace.
     * @param attestationRoot The TEE attestation root.
     * @param merkleProof The Merkle proof path.
     * @param expectedProofRoot The expected root to verify against.
     */
    function verifyMerkleMilestone(
        bytes32 jobId,
        bytes32 resultHash,
        bytes32 executionHash,
        bytes32 attestationRoot,
        bytes32[] calldata merkleProof,
        bytes32 expectedProofRoot
    ) internal pure {
        bytes32 leaf = keccak256(abi.encode(
            jobId, resultHash, executionHash, attestationRoot
        ));
        if (!MerkleProof.verify(merkleProof, expectedProofRoot, leaf)) {
            revert InvalidMerkleProof();
        }
    }
}

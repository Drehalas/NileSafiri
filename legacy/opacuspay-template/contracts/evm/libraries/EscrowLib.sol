// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

/**
 * @title EscrowLib
 * @author Opacus Protocol
 * @notice Escrow data structures, state machine transitions, and validation logic.
 * @dev Implements a central state transition function to prevent invalid state changes.
 *
 * State Machine:
 *   LOCKED → PROPOSED → SETTLED (happy path)
 *   LOCKED → PROPOSED → CHALLENGED → SETTLED (dispute, payee wins)
 *   LOCKED → PROPOSED → CHALLENGED → REFUNDED (dispute, payer wins)
 *   LOCKED → REFUNDED (expired or cancelled)
 *   CHALLENGED → REFUNDED (expired while challenged)
 *
 * Invariants:
 *   - Total funds held = sum(active escrows) + pendingFees
 *   - Escrow settles exactly once (finalized flag)
 *   - payee_amount + payer_refund + treasury_fee = locked_funds (for every path)
 */
library EscrowLib {

    // ──────────────────────────────────────────────
    //  Custom Errors
    // ──────────────────────────────────────────────

    /// @dev Thrown when a state transition is not allowed.
    error InvalidTransition(EscrowStatus from, EscrowStatus to);
    /// @dev Thrown when the escrow already exists (ID collision).
    error EscrowExists();
    /// @dev Thrown when caller is not the payer.
    error OnlyPayer();
    /// @dev Thrown when caller is not the payee.
    error OnlyPayee();
    /// @dev Thrown when caller is unauthorized.
    error Unauthorized();
    /// @dev Thrown when an address parameter is zero.
    error InvalidAddress();
    /// @dev Thrown when an amount parameter is zero or invalid.
    error InvalidAmount();
    /// @dev Thrown when the escrow deadline has been exceeded.
    error DeadlineExceeded();
    /// @dev Thrown when the escrow has not expired yet.
    error NotExpired();
    /// @dev Thrown when the escrow duration is too short.
    error DurationTooShort();
    /// @dev Thrown when the escrow duration is too long.
    error DurationTooLong();
    /// @dev Thrown when the lateness multiplier is out of range.
    error MultiplierOutOfRange();
    /// @dev Thrown when the fee exceeds the maximum allowed percentage.
    error FeeTooHigh();
    /// @dev Thrown when a commit already exists (cannot cancel).
    error CommitExists();
    /// @dev Thrown when the escrow has already been finalized.
    error AlreadyFinalized();
    /// @dev Thrown when a fee-on-transfer token is detected.
    error FeeOnTransferDetected();
    /// @dev Thrown when too many milestones are provided.
    error TooManyMilestones();
    /// @dev Thrown when no milestones are provided.
    error NoMilestones();
    /// @dev Thrown when a milestone amount is zero.
    error InvalidMilestoneAmount();
    /// @dev Thrown when a milestone deadline is in the past.
    error InvalidMilestoneDeadline();
    /// @dev Thrown when a milestone index is out of bounds.
    error MilestoneIndexOutOfBounds();
    /// @dev Thrown when the expected proof root of a milestone is zero.
    error InvalidExpectedProofRoot();

    // ──────────────────────────────────────────────
    //  Enums
    // ──────────────────────────────────────────────

    enum EscrowStatus {
        LOCKED,
        PROPOSED,
        SETTLED,
        CHALLENGED,
        REFUNDED
    }

    // ──────────────────────────────────────────────
    //  Structs
    // ──────────────────────────────────────────────

    /// @notice Core escrow data.
    struct Escrow {
        address payer;
        address payee;
        uint256 amount;
        uint256 fee;
        uint256 deadline;
        uint256 disputeWindow;
        bytes32 expectedProofRoot;
        bytes32 expectedAttestationRoot;
        bytes32 capabilityRoot;
        EscrowStatus status;
        uint256 latenessMultiplier;
        bool finalized;
        uint256 proposedScore;
        uint256 proposedDeadline;
    }

    /// @notice Commit-reveal state for proof submission.
    /// @dev Nonce is NOT stored on-chain. Commitment = keccak256(proof, nonce, escrowId, payer).
    struct CommitReveal {
        bytes32 commitment;
        bytes32 revealedProof;
        uint64 revealDeadline;
        uint64 freezeSeconds;
        bool isRevealed;
    }

    /// @notice Milestone data for milestone-based escrows.
    struct Milestone {
        bytes32 milestoneId;
        uint256 amount;
        uint256 deadline;
        bytes32 expectedProofRoot;
        EscrowStatus status;
    }

    /// @notice Parameters for creating a new escrow.
    struct CreateEscrowParams {
        bytes32 escrowId;
        address payee;
        uint256 fee;
        uint256 duration;
        uint256 disputeDuration;
        bytes32 expectedProofRoot;
        bytes32 expectedAttestationRoot;
        bytes32 capabilityRoot;
        uint256 amount;
        uint256 latenessMultiplier;
    }

    /// @notice Parameters for settlement proposal and release.
    struct ReleaseParams {
        bytes32 escrowId;
        bytes32 jobId;
        bytes32 resultHash;
        bytes32 executionHash;
        bytes32 attestationRoot;
        uint64 accessibilityScore;
        bytes32[] merkleProof;
        bytes teeSignature;
        bytes mpcSignature;
        uint256 mpcExpiry;
    }

    // ──────────────────────────────────────────────
    //  Constants
    // ──────────────────────────────────────────────

    uint256 internal constant COMMIT_REVEAL_TIMEOUT = 3 days;
    uint256 internal constant OPTIMISTIC_WINDOW = 24 hours;
    uint256 internal constant MIN_ESCROW_DURATION = COMMIT_REVEAL_TIMEOUT + OPTIMISTIC_WINDOW + 1 hours;
    uint256 internal constant MAX_ESCROW_DURATION = 365 days;
    uint256 internal constant MIN_LATENESS_MULTIPLIER = 50;
    uint256 internal constant MAX_LATENESS_MULTIPLIER = 500;
    uint256 internal constant MAX_FEE_BPS = 1000; // 10%
    uint256 internal constant MAX_MILESTONES = 20;

    // ──────────────────────────────────────────────
    //  State Machine (C-07)
    // ──────────────────────────────────────────────

    /**
     * @notice Validates and executes a state transition.
     * @dev Allowed transitions:
     *      LOCKED → PROPOSED
     *      LOCKED → REFUNDED (expired, cancelled)
     *      PROPOSED → SETTLED (finalized)
     *      PROPOSED → CHALLENGED (disputed)
     *      CHALLENGED → SETTLED (payee wins dispute)
     *      CHALLENGED → REFUNDED (payer wins dispute, or expired)
     * @param esc The escrow storage reference.
     * @param newStatus The target status.
     */
    function transition(Escrow storage esc, EscrowStatus newStatus) internal {
        EscrowStatus current = esc.status;

        bool allowed;

        if (current == EscrowStatus.LOCKED) {
            allowed = (newStatus == EscrowStatus.PROPOSED || newStatus == EscrowStatus.REFUNDED);
        } else if (current == EscrowStatus.PROPOSED) {
            allowed = (newStatus == EscrowStatus.SETTLED || newStatus == EscrowStatus.CHALLENGED);
        } else if (current == EscrowStatus.CHALLENGED) {
            allowed = (newStatus == EscrowStatus.SETTLED || newStatus == EscrowStatus.REFUNDED);
        } else {
            allowed = false; // SETTLED and REFUNDED are terminal
        }

        if (!allowed) revert InvalidTransition(current, newStatus);

        esc.status = newStatus;
    }

    /**
     * @notice Asserts that an escrow is in a specific state.
     * @param esc The escrow storage reference.
     * @param expected The expected status.
     */
    function requireState(Escrow storage esc, EscrowStatus expected) internal view {
        if (esc.status != expected) revert InvalidTransition(esc.status, expected);
    }

    // ──────────────────────────────────────────────
    //  Validation Helpers
    // ──────────────────────────────────────────────

    /**
     * @notice Validates escrow creation parameters.
     * @param p The creation parameters.
     * @param existingPayer The payer field from storage (should be address(0) for new escrow).
     */
    function validateCreateParams(
        CreateEscrowParams calldata p,
        address existingPayer
    ) internal pure {
        if (existingPayer != address(0)) revert EscrowExists();
        if (p.payee == address(0)) revert InvalidAddress();
        if (p.amount == 0) revert InvalidAmount();
        if (p.duration < MIN_ESCROW_DURATION) revert DurationTooShort();
        if (p.duration > MAX_ESCROW_DURATION) revert DurationTooLong();

        // Fee cap: fee <= amount * MAX_FEE_BPS / 10000 (max 10%)
        if (p.fee > (p.amount * MAX_FEE_BPS) / 10000) revert FeeTooHigh();
    }

    /**
     * @notice Validates and normalizes the lateness multiplier.
     * @param multiplier The provided multiplier (0 = use default 200).
     * @return The validated multiplier.
     */
    function validateMultiplier(uint256 multiplier) internal pure returns (uint256) {
        if (multiplier == 0) multiplier = 200;
        if (multiplier < MIN_LATENESS_MULTIPLIER || multiplier > MAX_LATENESS_MULTIPLIER) {
            revert MultiplierOutOfRange();
        }
        return multiplier;
    }

    // ──────────────────────────────────────────────
    //  Score Calculation (B4 enhanced)
    // ──────────────────────────────────────────────

    /**
     * @notice Pure deterministic score calculation with parametric multiplier.
     * @dev latenessMultiplier is stored on-chain at creation time and cannot be
     *      altered post-creation. Not included in Merkle leaf (B4 trade-off).
     *
     * Invariant: score <= completeness
     * Invariant: completeness == 0 → score == 0
     * Invariant: completeness > 10000 → revert
     *
     * @param lateness The lateness metric from TEE attestation.
     * @param completeness The completeness metric (0-10000 basis points).
     * @param latenessMultiplier The parametric multiplier.
     * @return score The calculated score.
     */
    function calculateScore(
        uint256 lateness,
        uint256 completeness,
        uint256 latenessMultiplier
    ) internal pure returns (uint256 score) {
        if (completeness == 0) return 0;
        if (completeness > 10000) revert InvalidAmount();
        if (latenessMultiplier == 0) latenessMultiplier = 200;

        unchecked {
            if (lateness > type(uint256).max / latenessMultiplier) {
                return 0;
            }
        }

        uint256 penalty = lateness * latenessMultiplier;
        if (penalty >= completeness) return 0;
        return completeness - penalty;
    }
}

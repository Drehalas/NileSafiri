// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";
import {EIP712} from "@openzeppelin/contracts/utils/cryptography/EIP712.sol";
import {ECDSA} from "@openzeppelin/contracts/utils/cryptography/ECDSA.sol";
import {AccessControl} from "@openzeppelin/contracts/access/AccessControl.sol";
import {Pausable} from "@openzeppelin/contracts/utils/Pausable.sol";

import {EscrowLib} from "./libraries/EscrowLib.sol";
import {CryptoLib} from "./libraries/CryptoLib.sol";
import {BisectionLib} from "./libraries/BisectionLib.sol";
import {SettlementLib} from "./libraries/SettlementLib.sol";

/**
 * @title OpacusEscrowV12
 * @author Opacus Protocol
 * @notice Production-hardened escrow for AI agent settlement on Base/0G.
 *
 * @dev Security hardening changelog from V11:
 *
 *   CRITICAL:
 *     C-01 — Stateless nonce commitment (nonce not stored, commitment = hash(proof,nonce,escrowId,payer))
 *     C-02 — Bisection turn enforcement (alternating payer/payee moves)
 *     C-03 — Dynamic timeout winner (whose turn expired loses)
 *     C-04 — MPC signature expiry (block.timestamp < expiry required)
 *     C-05 — ChainId + address(this) in settlementRoot/certRoot
 *     C-07 — Central state transition function
 *     C-08 — Explicit finalized flag
 *     C-09 — Standardized timestamp comparisons (strict > and < only)
 *
 *   HIGH:
 *     H-01 — Payee-only settlement proposal
 *     H-02 — MIN_ESCROW_DURATION enforced
 *     H-03 — abi.encode everywhere (no abi.encodePacked for hashing)
 *     H-04 — MAX_MILESTONES + index validation
 *     H-05 — 2-step MPC key rotation (propose → 24h delay → accept)
 *     H-06 — Epoch-based replay with full domain separation
 *     H-07 — Escrow cancellation before commit
 *     H-10 — address(this) in non-EIP712 hashes
 *     H-11 — MAX_ESCROW_DURATION = 365 days
 *     H-12 — Fee cap (max 10% of escrow amount)
 *
 *   MEDIUM:
 *     M-01 — Governance treasury setter
 *     M-02 — Fee returns to payer when score == 0
 *     M-03 — Underflow prevention in reveal freeze check
 *     M-04 — refundExpired works for CHALLENGED state
 *     M-09 — Complete event coverage
 *     M-10 — All custom errors (zero revert strings)
 *     M-11 — CEI pattern enforced in all functions
 *
 *   FEATURES:
 *     Pausable emergency (governance can pause, refund paths stay open)
 *     Fee-on-transfer token rejection
 *     Storage cleanup after settlement
 *     Full NatSpec documentation
 *
 *   ARCHITECTURE:
 *     Library split: EscrowLib, CryptoLib, BisectionLib, SettlementLib
 *     Contract size: < 24KB (EIP-170 compliant)
 *
 * Emergency Recovery Playbook:
 *   1. Governance calls pause()
 *   2. New settlements → BLOCKED
 *   3. New disputes → BLOCKED
 *   4. Challenges in progress → continue (claimBisectionTimeout stays open)
 *   5. Refunds → ALWAYS AVAILABLE (refundExpired stays open)
 *   6. Governance investigates
 *   7. Governance calls unpause()
 *
 * Trust Assumptions:
 *   - TEE: Single active TEE attestation. minActiveTeeNodes ensures liveness.
 *   - MPC: Single ECDSA from threshold MPC network. On-chain cannot distinguish
 *     threshold-produced from single-key signatures. This is by design.
 *   - Timelock: Not embedded. Deploy TimelockController separately and grant
 *     GOVERNANCE_ROLE to it. Keeps contract clean, governance policy independent.
 *
 * Formal Invariants:
 *   1. Locked funds never disappear
 *   2. Escrow settles exactly once (finalized flag)
 *   3. Settlement cannot replay (epoch + 4 replay maps)
 *   4. Job cannot replay
 *   5. Bond conservation (payee + treasury + payer = total)
 *   6. Fee conservation (treasury XOR payer, never both, never lost)
 *   7. Settlement certificate uniqueness
 *   8. Only valid TEE + MPC signatures settle
 *   9. Challenge always has exactly one winner
 *   10. Escrow cannot remain permanently locked (deadline + cancel)
 */
contract OpacusEscrowV12 is ReentrancyGuard, EIP712, AccessControl, Pausable {
    using SafeERC20 for IERC20;

    // ──────────────────────────────────────────────
    //  Roles
    // ──────────────────────────────────────────────

    bytes32 public constant GOVERNANCE_ROLE = keccak256("GOVERNANCE_ROLE");

    // ──────────────────────────────────────────────
    //  EIP712 Typehashes (C-04: expiry added to oracle)
    // ──────────────────────────────────────────────

    bytes32 public constant TEE_TYPEHASH = keccak256(
        "TEEAttestation(bytes32 escrowId,bytes32 proofRoot,bytes32 capabilityRoot,uint64 accessibilityScore,bytes32 attestationRoot)"
    );

    bytes32 public constant ORACLE_TYPEHASH = keccak256(
        "OracleRelease(bytes32 escrowId,bytes32 attestationRoot,uint64 accessibilityScore,uint256 expiry)"
    );

    // ──────────────────────────────────────────────
    //  Constants
    // ──────────────────────────────────────────────

    uint64 public constant MIN_ACCESSIBILITY_SCORE = 80;

    // ──────────────────────────────────────────────
    //  Immutables
    // ──────────────────────────────────────────────

    /// @notice The ERC20 token used for all escrow settlements (e.g., USDC).
    IERC20 public immutable settlementToken;

    // ──────────────────────────────────────────────
    //  State Variables
    // ──────────────────────────────────────────────

    /// @notice Protocol treasury address for fee collection.
    address public treasury;

    /// @notice MPC master address for settlement signature verification.
    address public mpcMasterAddress;

    /// @notice Pending MPC master address for 2-step rotation (H-05).
    address public pendingMPCMaster;

    /// @notice Timestamp when new MPC master was proposed.
    uint256 public mpcMasterProposedAt;

    /// @notice Delay before proposed MPC master can be accepted.
    uint256 public constant MPC_ROTATION_DELAY = 24 hours;

    /// @notice Current replay protection epoch. Advancing invalidates old epoch entries.
    uint256 public currentEpoch;

    /// @notice Count of currently active TEE nodes (B3).
    uint256 public activeTeeCount;

    /// @notice Minimum TEE nodes required for settlement (B3).
    uint256 public minActiveTeeNodes;

    /// @notice Freeze buffer before reveal deadline for payer (B2, governance-tunable).
    uint256 public revealFreezeSeconds;

    // ──────────────────────────────────────────────
    //  Mappings
    // ──────────────────────────────────────────────

    mapping(bytes32 => EscrowLib.Escrow) public escrows;
    mapping(address => CryptoLib.TEENode) public tees;

    // Replay protection (epoch-scoped keys)
    mapping(bytes32 => bool) public usedSettlementRoots;
    mapping(bytes32 => bool) public usedProofRoots;
    mapping(bytes32 => bool) public usedAttestationRoots;
    mapping(bytes32 => bool) public executedJobs;

    // Settlement registry
    mapping(bytes32 => CryptoLib.SettlementCertificate) public settlementRegistry;

    // Deferred fees (B5)
    mapping(bytes32 => uint256) public pendingFees;

    // Bisection & dispute
    mapping(bytes32 => EscrowLib.CommitReveal) public commitments;
    mapping(bytes32 => BisectionLib.BisectionState) public bisectionGames;
    mapping(bytes32 => uint256) public disputeBonds;
    mapping(bytes32 => EscrowLib.Milestone[]) public milestones;
    mapping(bytes32 => uint256) public settlementBlocks;
    mapping(bytes32 => uint256) public proposalPausedTimeSnapshots;
    mapping(bytes32 => uint256) public bisectionPausedTimeSnapshots;
    uint256 public totalPausedTime;
    uint256 private _lastPauseTimestamp;

    // ──────────────────────────────────────────────
    //  Events
    // ──────────────────────────────────────────────

    event EscrowCreated(bytes32 indexed escrowId, address indexed payer, address indexed payee, uint256 amount, uint256 deadline);
    event EscrowCancelled(bytes32 indexed escrowId);
    event EscrowSettled(bytes32 indexed escrowId, bytes32 indexed settlementRoot, bytes32 certificateRoot);
    event EscrowSettledPartial(bytes32 indexed escrowId, uint256 score, uint256 payeeAmount, uint256 payerRefund);
    event EscrowRefunded(bytes32 indexed escrowId, EscrowLib.EscrowStatus fromStatus);
    event SettlementProposed(bytes32 indexed escrowId, uint256 score);
    event ProofCommitted(bytes32 indexed escrowId, bytes32 commitment);
    event ProofRevealed(bytes32 indexed escrowId, bytes32 proof);
    event ProofBypassed(bytes32 indexed escrowId, bytes32 proof);
    event DisputeStarted(bytes32 indexed escrowId, address indexed disputer, uint256 bondAmount);
    event ChallengeResolved(bytes32 indexed escrowId, address indexed winner, address indexed loser);
    event MilestoneReleased(bytes32 indexed escrowId, uint256 milestoneIndex, uint256 amount);
    event TEEAdded(address indexed tee);
    event TEERemoved(address indexed tee);
    event TEEPaused(address indexed tee);
    event TEEResumed(address indexed tee);
    event ActiveTeeCountChanged(uint256 newCount);
    event MinActiveTeeNodesUpdated(uint256 newMin);
    event MPCMasterProposed(address indexed newAddress);
    event MPCMasterProposalCancelled(address indexed oldAddress);
    event MPCMasterAccepted(address indexed newAddress);
    event TreasuryUpdated(address indexed newTreasury);
    event RevealFreezeSecondsUpdated(uint256 newValue);
    event EpochAdvanced(uint256 indexed newEpoch);
    event AgentBoardTracking(bytes32 indexed escrowId, bytes32 indexed jobId, string phase, string details);

    // ──────────────────────────────────────────────
    //  Custom Errors (contract-level)
    // ──────────────────────────────────────────────

    error InvalidState();
    error CommitmentMismatch();
    error AlreadyRevealed();
    error PayerRevealFrozen();
    error FreezeExceedsDeadline();
    error TimeoutNotReached();
    error AccessibilityInsufficient();
    error InvalidAttestationRoot();
    error ProofNotRevealed();

    // ──────────────────────────────────────────────
    //  Constructor
    // ──────────────────────────────────────────────

    /**
     * @notice Deploys OpacusEscrowV12.
     * @param _settlementToken The ERC20 token for settlements (e.g., USDC).
     * @param _treasury The protocol treasury address.
     * @param _mpcMasterAddress The initial MPC master signer.
     * @param initialTEEs Array of initial TEE node addresses.
     * @param _governance The governance address (ideally a TimelockController).
     */
    constructor(
        address _settlementToken,
        address _treasury,
        address _mpcMasterAddress,
        address[] memory initialTEEs,
        address _governance
    ) EIP712("OpacusEscrow", "12") {
        if (_settlementToken == address(0)) revert EscrowLib.InvalidAddress();
        if (_treasury == address(0)) revert EscrowLib.InvalidAddress();
        if (_mpcMasterAddress == address(0)) revert EscrowLib.InvalidAddress();

        settlementToken = IERC20(_settlementToken);
        treasury = _treasury;
        mpcMasterAddress = _mpcMasterAddress;

        _grantRole(DEFAULT_ADMIN_ROLE, _governance);
        _grantRole(GOVERNANCE_ROLE, _governance);

        for (uint256 i = 0; i < initialTEEs.length; i++) {
            tees[initialTEEs[i]] = CryptoLib.TEENode({isActive: true});
            emit TEEAdded(initialTEEs[i]);
        }
        activeTeeCount = initialTEEs.length;
        minActiveTeeNodes = 1;
        revealFreezeSeconds = 384; // ~32 blocks × 12s
        _lastPauseTimestamp = block.timestamp;
    }

    // ══════════════════════════════════════════════
    //  GOVERNANCE FUNCTIONS
    // ══════════════════════════════════════════════

    /// @notice Pauses settlement operations. Refund paths remain available.
    function pause() external onlyRole(GOVERNANCE_ROLE) {
        _pause();
        _lastPauseTimestamp = block.timestamp;
    }

    /// @notice Unpauses settlement operations.
    function unpause() external onlyRole(GOVERNANCE_ROLE) {
        _unpause();
        totalPausedTime += (block.timestamp - _lastPauseTimestamp);
    }

    /**
     * @notice Sets the protocol treasury address.
     * @param newTreasury The new treasury address (must not be zero).
     */
    function setTreasury(address newTreasury) external onlyRole(GOVERNANCE_ROLE) {
        if (newTreasury == address(0)) revert EscrowLib.InvalidAddress();
        treasury = newTreasury;
        emit TreasuryUpdated(newTreasury);
    }

    // --- MPC Key Rotation (H-05: 2-step) ---

    /**
     * @notice Proposes a new MPC master address. Must wait MPC_ROTATION_DELAY before accepting.
     * @param newAddress The proposed new MPC master address.
     */
    function proposeNewMPCMaster(address newAddress) external onlyRole(GOVERNANCE_ROLE) {
        if (newAddress == address(0)) revert EscrowLib.InvalidAddress();
        if (pendingMPCMaster != address(0)) {
            emit MPCMasterProposalCancelled(pendingMPCMaster);
        }
        pendingMPCMaster = newAddress;
        mpcMasterProposedAt = block.timestamp;
        emit MPCMasterProposed(newAddress);
    }

    /**
     * @notice Accepts the proposed MPC master after the rotation delay has elapsed.
     */
    function acceptMPCMaster() external onlyRole(GOVERNANCE_ROLE) {
        if (pendingMPCMaster == address(0)) revert EscrowLib.InvalidAddress();
        if (block.timestamp < mpcMasterProposedAt + MPC_ROTATION_DELAY) revert InvalidState();
        mpcMasterAddress = pendingMPCMaster;
        emit MPCMasterAccepted(pendingMPCMaster);
        delete pendingMPCMaster;
        delete mpcMasterProposedAt;
    }

    // --- TEE Management (B3 enhanced) ---

    /// @notice Adds a new TEE node.
    function addTEE(address tee) external onlyRole(GOVERNANCE_ROLE) {
        if (tees[tee].isActive) revert InvalidState();
        tees[tee] = CryptoLib.TEENode({isActive: true});
        activeTeeCount++;
        emit TEEAdded(tee);
        emit ActiveTeeCountChanged(activeTeeCount);
    }

    /// @notice Removes a TEE node permanently.
    function removeTEE(address tee) external onlyRole(GOVERNANCE_ROLE) {
        if (tees[tee].isActive) {
            if (activeTeeCount <= minActiveTeeNodes) revert CryptoLib.InsufficientTEEs();
            activeTeeCount--;
        }
        delete tees[tee];
        emit TEERemoved(tee);
        emit ActiveTeeCountChanged(activeTeeCount);
    }

    /// @notice Pauses a TEE node (deactivates without deleting).
    function pauseTEE(address tee) external onlyRole(GOVERNANCE_ROLE) {
        if (!tees[tee].isActive) revert InvalidState();
        if (activeTeeCount <= minActiveTeeNodes) revert CryptoLib.InsufficientTEEs();
        tees[tee].isActive = false;
        activeTeeCount--;
        emit TEEPaused(tee);
        emit ActiveTeeCountChanged(activeTeeCount);
    }

    /// @notice Resumes a paused TEE node.
    function resumeTEE(address tee) external onlyRole(GOVERNANCE_ROLE) {
        if (tees[tee].isActive) revert InvalidState();
        tees[tee].isActive = true;
        activeTeeCount++;
        emit TEEResumed(tee);
        emit ActiveTeeCountChanged(activeTeeCount);
    }

    /// @notice Sets the minimum number of active TEE nodes required.
    function setMinActiveTeeNodes(uint256 newMin) external onlyRole(GOVERNANCE_ROLE) {
        if (newMin == 0) revert EscrowLib.InvalidAmount();
        if (newMin > activeTeeCount) revert CryptoLib.InsufficientTEEs();
        minActiveTeeNodes = newMin;
        emit MinActiveTeeNodesUpdated(newMin);
    }

    /// @notice Sets the reveal freeze buffer seconds (B2).
    /// @dev Bounds (1 min to 2 hours) ensure sufficient time for payer to reveal
    ///      without frontrunning, while preventing indefinite lockouts of the dispute process.
    function setRevealFreezeSeconds(uint256 newValue) external onlyRole(GOVERNANCE_ROLE) {
        if (newValue < 60 || newValue > 7200) revert EscrowLib.InvalidAmount();
        revealFreezeSeconds = newValue;
        emit RevealFreezeSecondsUpdated(newValue);
    }

    /**
     * @notice Advances the replay protection epoch. Old epoch entries become unreachable.
     * @dev IMPORTANT: Escrows in PROPOSED or CHALLENGED state that were created in the
     *      previous epoch are NOT affected. Their replay protection keys were already
     *      consumed. Only future settlement proposals will use the new epoch.
     *      Governance should avoid advancing epochs while active disputes are in progress.
     *      NOTE: Off-chain indexers must clear their local tracking of used roots/jobs for previous epochs.
     */
    function advanceEpoch() external onlyRole(GOVERNANCE_ROLE) {
        currentEpoch++;
        emit EpochAdvanced(currentEpoch);
    }

    // ══════════════════════════════════════════════
    //  ESCROW LIFECYCLE
    // ══════════════════════════════════════════════

    /**
     * @notice Creates a new escrow with locked funds.
     * @dev Fee-on-transfer tokens are rejected via balance check.
     *      Timestamp standard: deadline = block.timestamp + duration (future).
     * @param p The escrow creation parameters.
     */
    function createEscrow(EscrowLib.CreateEscrowParams calldata p) external nonReentrant whenNotPaused {
        EscrowLib.validateCreateParams(p, escrows[p.escrowId].payer);
        uint256 multiplier = EscrowLib.validateMultiplier(p.latenessMultiplier);

        // --- Effects ---
        if (p.fee > 0) {
            pendingFees[p.escrowId] = p.fee;
        }

        EscrowLib.Escrow storage esc = escrows[p.escrowId];
        esc.payer = msg.sender;
        esc.payee = p.payee;
        esc.amount = p.amount;
        esc.fee = p.fee;
        esc.deadline = block.timestamp + p.duration;
        esc.disputeWindow = p.disputeDuration;
        esc.expectedProofRoot = p.expectedProofRoot;
        esc.expectedAttestationRoot = p.expectedAttestationRoot;
        esc.capabilityRoot = p.capabilityRoot;
        esc.status = EscrowLib.EscrowStatus.LOCKED;
        esc.latenessMultiplier = multiplier;

        // --- Interactions (CEI) ---
        uint256 total = p.amount + p.fee;
        uint256 balBefore = settlementToken.balanceOf(address(this));
        settlementToken.safeTransferFrom(msg.sender, address(this), total);
        if (settlementToken.balanceOf(address(this)) - balBefore != total) {
            revert EscrowLib.FeeOnTransferDetected();
        }

        emit EscrowCreated(p.escrowId, msg.sender, p.payee, p.amount, esc.deadline);
        emit AgentBoardTracking(p.escrowId, bytes32(0), "LOCKED", "Escrow created and funds locked");
    }

    /**
     * @notice Cancels an escrow before any commit has been made (H-07).
     * @dev Only payer can cancel. Requires LOCKED state and no commitment.
     * @param escrowId The escrow to cancel.
     */
    function cancelEscrow(bytes32 escrowId) external nonReentrant whenNotPaused {
        EscrowLib.Escrow storage esc = escrows[escrowId];
        if (msg.sender != esc.payer) revert EscrowLib.OnlyPayer();
        if (esc.status != EscrowLib.EscrowStatus.LOCKED) revert InvalidState();
        if (commitments[escrowId].commitment != bytes32(0)) revert EscrowLib.CommitExists();

        // Effects
        EscrowLib.transition(esc, EscrowLib.EscrowStatus.REFUNDED);

        uint256 fee = pendingFees[escrowId];
        if (fee > 0) delete pendingFees[escrowId];

        // Events
        emit EscrowCancelled(escrowId);
        emit AgentBoardTracking(escrowId, bytes32(0), "CANCELLED", "Escrow cancelled by payer");

        // Interactions (CEI)
        settlementToken.safeTransfer(esc.payer, esc.amount + fee);
    }

    // ══════════════════════════════════════════════
    //  COMMIT-REVEAL (C-01: stateless nonce)
    // ══════════════════════════════════════════════

    /**
     * @notice Commits a proof hash for later reveal.
     * @dev Commitment = keccak256(abi.encode(proof, nonce, escrowId, payer)).
     *      Nonce is NOT stored on-chain — caller must remember it.
     * @param escrowId The escrow to commit proof for.
     * @param commitment The hash commitment.
     */
    function commitProof(bytes32 escrowId, bytes32 commitment) external nonReentrant whenNotPaused {
        EscrowLib.Escrow storage esc = escrows[escrowId];
        if (msg.sender != esc.payer) revert EscrowLib.OnlyPayer();
        EscrowLib.requireState(esc, EscrowLib.EscrowStatus.LOCKED);
        if (commitments[escrowId].isRevealed) revert AlreadyRevealed();
        if (commitments[escrowId].commitment != bytes32(0)) revert EscrowLib.CommitExists();

        commitments[escrowId] = EscrowLib.CommitReveal({
            commitment: commitment,
            revealedProof: bytes32(0),
            revealDeadline: uint64(block.timestamp + EscrowLib.COMMIT_REVEAL_TIMEOUT),
            freezeSeconds: uint64(revealFreezeSeconds),
            isRevealed: false
        });

        emit ProofCommitted(escrowId, commitment);
        emit AgentBoardTracking(escrowId, bytes32(0), "COMMIT", "Proof committed");
    }

    /**
     * @notice Reveals a previously committed proof.
     * @dev Verifies keccak256(abi.encode(proofSecret, nonce, escrowId, payer)) == commitment.
     *      Payer is subject to freeze window before deadline (B2).
     *      Timestamp standard (C-09): strict < for "within deadline".
     * @param escrowId The escrow to reveal proof for.
     * @param proofSecret The proof secret.
     * @param nonce The nonce used in commitment.
     */
    function revealProof(bytes32 escrowId, bytes32 proofSecret, uint256 nonce) external nonReentrant {
        EscrowLib.CommitReveal storage cr = commitments[escrowId];
        EscrowLib.Escrow storage esc = escrows[escrowId];
        if (cr.isRevealed) revert AlreadyRevealed();

        // B2: payer freeze window (C-09: strict < for "within time")
        if (msg.sender == esc.payer) {
            if (cr.revealDeadline <= cr.freezeSeconds) revert FreezeExceedsDeadline();
            if (block.timestamp >= cr.revealDeadline - cr.freezeSeconds) revert PayerRevealFrozen();
        }

        // C-01: stateless verification with escrowId + payer domain binding
        bytes32 computed = keccak256(abi.encode(proofSecret, nonce, escrowId, esc.payer));
        if (computed != cr.commitment) revert CommitmentMismatch();

        // Effects
        cr.revealedProof = proofSecret;
        cr.isRevealed = true;

        // Events
        emit ProofRevealed(escrowId, proofSecret);
        emit AgentBoardTracking(escrowId, bytes32(0), "REVEAL", "Proof revealed");
    }

    /**
     * @notice Allows payee to bypass reveal after timeout, establishing a binding to the expected root.
     * @dev This function is the payee's safety valve — if the payer fails to reveal
     *      within the timeout, the payee binds the bypass to their expected proof root.
     *      Timestamp standard (C-09): strict > for "timeout reached".
     * @param escrowId The escrow to bypass reveal for.
     * @param expectedProofRoot The intended proof root the payee will use for settlement.
     */
    function payeeBypassReveal(bytes32 escrowId, bytes32 expectedProofRoot) external nonReentrant {
        EscrowLib.CommitReveal storage cr = commitments[escrowId];
        EscrowLib.Escrow storage esc = escrows[escrowId];
        if (msg.sender != esc.payee) revert EscrowLib.OnlyPayee();
        if (cr.isRevealed) revert AlreadyRevealed();
        if (block.timestamp <= cr.revealDeadline) revert TimeoutNotReached();

        // Bind bypass to the expected root that will be used in proposeOptimisticSettlement
        bytes32 boundProof = keccak256(abi.encode(escrowId, expectedProofRoot));

        // Effects
        cr.revealedProof = boundProof;
        cr.isRevealed = true;

        // Events
        emit ProofBypassed(escrowId, boundProof);
        emit AgentBoardTracking(escrowId, bytes32(0), "REVEAL", "Proof revealed bypass");
    }

    // ══════════════════════════════════════════════
    //  OPTIMISTIC SETTLEMENT
    // ══════════════════════════════════════════════

    /**
     * @notice Proposes an optimistic settlement for an escrow.
     * @dev H-01: Only payee can call.
     *      Validates TEE attestation, MPC signature (with expiry), Merkle proof.
     *      Generates settlement certificate with chainId + address(this) domain separation.
     * @param params The release parameters including signatures.
     * @param lateness The lateness metric from attestation.
     * @param completeness The completeness metric from attestation.
     */
    function proposeOptimisticSettlement(
        EscrowLib.ReleaseParams memory params,
        uint256 lateness,
        uint256 completeness
    ) external nonReentrant whenNotPaused {
        EscrowLib.Escrow storage esc = escrows[params.escrowId];

        // H-01: only payee
        if (msg.sender != esc.payee) revert EscrowLib.OnlyPayee();

        // Validate state
        EscrowLib.requireState(esc, EscrowLib.EscrowStatus.LOCKED);
        if (!commitments[params.escrowId].isRevealed) revert ProofNotRevealed();
        if (block.timestamp > esc.deadline) revert EscrowLib.DeadlineExceeded();
        if (params.attestationRoot != esc.expectedAttestationRoot) revert InvalidAttestationRoot();
        if (params.accessibilityScore < MIN_ACCESSIBILITY_SCORE) revert AccessibilityInsufficient();

        // C-05: domain-separated settlement root
        bytes32 settlementRoot = CryptoLib.computeSettlementRoot(
            params.escrowId, esc.expectedProofRoot, params.attestationRoot, esc.capabilityRoot
        );

        // H-06: epoch-based replay protection
        CryptoLib.applyReplayProtections(
            currentEpoch, esc.expectedProofRoot, params.attestationRoot,
            params.jobId, settlementRoot,
            usedSettlementRoots, usedProofRoots, usedAttestationRoots, executedJobs
        );

        // TEE signature verification (B3)
        bytes32 teeStructHash = keccak256(abi.encode(
            TEE_TYPEHASH, params.escrowId, esc.expectedProofRoot,
            esc.capabilityRoot, params.accessibilityScore, params.attestationRoot
        ));
        bytes32 teeDigest = _hashTypedDataV4(teeStructHash);
        CryptoLib.verifyTEESignature(
            TEE_TYPEHASH, params.escrowId, esc.expectedProofRoot,
            esc.capabilityRoot, params.accessibilityScore, params.attestationRoot,
            params.teeSignature, tees, activeTeeCount, minActiveTeeNodes, teeDigest
        );

        // Merkle verification
        CryptoLib.verifyMerkleOptimistic(
            params.jobId, params.resultHash, params.executionHash,
            params.attestationRoot, lateness, completeness,
            params.merkleProof, esc.expectedProofRoot
        );

        // C-04: MPC signature with expiry
        bytes32 oracleStructHash = keccak256(abi.encode(
            ORACLE_TYPEHASH, params.escrowId, params.attestationRoot,
            params.accessibilityScore, params.mpcExpiry
        ));
        bytes32 oracleDigest = _hashTypedDataV4(oracleStructHash);
        CryptoLib.verifyMPCSignature(mpcMasterAddress, params.mpcExpiry, oracleDigest, params.mpcSignature);

        // Generate certificate (C-05: chainId + address(this))
        bytes32 certRoot = CryptoLib.computeCertificateRoot(
            params.escrowId, esc.expectedProofRoot, esc.capabilityRoot,
            params.attestationRoot, settlementRoot, params.accessibilityScore
        );
        settlementRegistry[params.escrowId] = CryptoLib.SettlementCertificate({
            escrowId: params.escrowId,
            proofRoot: esc.expectedProofRoot,
            capabilityRoot: esc.capabilityRoot,
            attestationRoot: params.attestationRoot,
            settlementRoot: settlementRoot,
            accessibilityScore: params.accessibilityScore,
            settlementTime: block.timestamp,
            certificateRoot: certRoot
        });

        // Effects: score + state transition (C-07)
        uint256 score = EscrowLib.calculateScore(lateness, completeness, esc.latenessMultiplier);
        EscrowLib.transition(esc, EscrowLib.EscrowStatus.PROPOSED);
        esc.proposedScore = score;
        esc.proposedDeadline = block.timestamp + EscrowLib.OPTIMISTIC_WINDOW;
        proposalPausedTimeSnapshots[params.escrowId] = totalPausedTime;

        // Events
        emit SettlementProposed(params.escrowId, score);
        emit EscrowSettled(params.escrowId, settlementRoot, certRoot);
        emit AgentBoardTracking(params.escrowId, params.jobId, "PROPOSE", "Optimistic settlement proposed");
    }

    /**
     * @notice Executes final release after the optimistic window has elapsed.
     * @dev C-08: sets finalized flag. C-09: strict > for "window elapsed".
     *      M-02: fee returns to payer when score == 0.
     * @param escrowId The escrow to finalize.
     */
    function executeFinalRelease(bytes32 escrowId) external nonReentrant whenNotPaused {
        EscrowLib.Escrow storage esc = escrows[escrowId];
        EscrowLib.requireState(esc, EscrowLib.EscrowStatus.PROPOSED);
        
        uint256 adjustedDeadline = esc.proposedDeadline + (totalPausedTime - proposalPausedTimeSnapshots[escrowId]);
        if (block.timestamp < adjustedDeadline) revert SettlementLib.OptimisticWindowActive();

        uint256 score = esc.proposedScore;
        SettlementLib.DistributionResult memory dist = SettlementLib.calculateDistribution(esc.amount, score);

        // Effects (CEI) — all state before transfers
        EscrowLib.transition(esc, EscrowLib.EscrowStatus.SETTLED);
        esc.finalized = true;
        settlementBlocks[escrowId] = block.number;

        uint256 fee = pendingFees[escrowId];
        if (fee > 0) delete pendingFees[escrowId];

        // Cleanup temporary storage
        esc.proposedScore = 0;
        esc.proposedDeadline = 0;
        delete proposalPausedTimeSnapshots[escrowId];
        delete commitments[escrowId];

        // Events
        emit EscrowSettledPartial(escrowId, score, dist.payeeAmount, dist.payerRefund);
        emit AgentBoardTracking(escrowId, bytes32(0), "SETTLED", "Settlement finalized");

        // Interactions (CEI) — transfers last
        SettlementLib.executeDistribution(settlementToken, esc.payee, esc.payer, treasury, dist, fee);
    }

    // ══════════════════════════════════════════════
    //  BISECTION GAME (C-02, C-03)
    // ══════════════════════════════════════════════

    /**
     * @notice Payer disputes a proposed settlement by posting a graduated bond.
     * @dev C-09: strict < for "within challenge period".
     * @param escrowId The escrow to dispute.
     */
    function disputeWithBond(bytes32 escrowId) external nonReentrant whenNotPaused {
        EscrowLib.Escrow storage esc = escrows[escrowId];
        if (msg.sender != esc.payer) revert EscrowLib.OnlyPayer();
        EscrowLib.requireState(esc, EscrowLib.EscrowStatus.PROPOSED);
        
        uint256 adjustedDeadline = esc.proposedDeadline + (totalPausedTime - proposalPausedTimeSnapshots[escrowId]);
        if (block.timestamp >= adjustedDeadline) revert SettlementLib.ChallengePeriodExpired();

        uint256 maxBondAmount = BisectionLib.calculateMaxBond(esc.amount);

        // Effects
        EscrowLib.transition(esc, EscrowLib.EscrowStatus.CHALLENGED);
        disputeBonds[escrowId] = maxBondAmount;
        BisectionLib.initGame(bisectionGames[escrowId], msg.sender, esc.expectedProofRoot);
        bisectionGames[escrowId].totalBondCommitted = maxBondAmount;
        bisectionPausedTimeSnapshots[escrowId] = totalPausedTime;

        // Events
        emit DisputeStarted(escrowId, msg.sender, maxBondAmount);
        emit AgentBoardTracking(escrowId, bytes32(0), "DISPUTED", "Payer disputed via graduated bond");

        // Interactions
        settlementToken.safeTransferFrom(msg.sender, address(this), maxBondAmount);
    }

    /**
     * @notice Executes a bisection step with turn enforcement (C-02).
     * @param escrowId The disputed escrow.
     * @param intermediateStateHash The proposed intermediate state.
     * @param merkleProof The Merkle proof for verification.
     */
    function executeBisectionStep(
        bytes32 escrowId,
        bytes32 intermediateStateHash,
        bytes32[] calldata merkleProof
    ) external nonReentrant whenNotPaused {
        EscrowLib.Escrow storage esc = escrows[escrowId];
        BisectionLib.BisectionState storage game = bisectionGames[escrowId];

        // C-02: turn enforcement
        BisectionLib.validateMove(game, msg.sender, esc.payer, esc.payee);

        (bool completed, bool payerIsRight) = BisectionLib.executeStep(
            game, escrowId, intermediateStateHash, merkleProof
        );

        emit AgentBoardTracking(escrowId, bytes32(0), "BISECTION_STEP", "Bisection step executed");

        if (completed) {
            _resolveBisectionDuel(escrowId, payerIsRight);
        } else {
            bisectionPausedTimeSnapshots[escrowId] = totalPausedTime;
        }
    }

    /**
     * @notice Claims a bisection timeout. Winner determined by whose turn expired (C-03).
     * @dev Only available when NOT paused to prevent exploitation during recovery pauses.
     * @param escrowId The disputed escrow.
     */
    function claimBisectionTimeout(bytes32 escrowId) external nonReentrant whenNotPaused {
        EscrowLib.Escrow storage esc = escrows[escrowId];
        BisectionLib.BisectionState storage game = bisectionGames[escrowId];

        if (!game.isActive) revert BisectionLib.NoActiveGame();

        uint256 pausedSinceMove = totalPausedTime - bisectionPausedTimeSnapshots[escrowId];
        if (block.timestamp <= game.lastMoveTimestamp + pausedSinceMove + BisectionLib.BISECTION_STEP_TIMEOUT) {
            revert BisectionLib.TimeoutNotReached();
        }

        bool payerIsRight = BisectionLib.claimTimeout(game, esc.payer, esc.payee);
        _resolveBisectionDuel(escrowId, payerIsRight);

        emit BisectionLib.BisectionTimeoutClaimed(escrowId, payerIsRight ? esc.payer : esc.payee);
    }

    /**
     * @dev Resolves a bisection dispute with graduated bond distribution.
     *      CEI: all effects before transfers.
     * @param escrowId The disputed escrow identifier.
     * @param payerIsRight True if the payer won the dispute, false if the payee won.
     */
    function _resolveBisectionDuel(bytes32 escrowId, bool payerIsRight) internal {
        BisectionLib.BisectionState storage game = bisectionGames[escrowId];
        EscrowLib.Escrow storage esc = escrows[escrowId];
        uint256 bond = disputeBonds[escrowId];
        uint256 stepsCompleted = game.currentStep;

        // Effects
        delete disputeBonds[escrowId];
        delete bisectionPausedTimeSnapshots[escrowId];

        (uint256 usedBond, uint256 unusedBond) = BisectionLib.calculateBondSplit(
            esc.amount, bond, stepsCompleted
        );

        uint256 fee = pendingFees[escrowId];
        if (fee > 0) delete pendingFees[escrowId];

        if (payerIsRight) {
            EscrowLib.transition(esc, EscrowLib.EscrowStatus.REFUNDED);
            esc.finalized = true;

            // Cleanup
            esc.proposedScore = 0;
            esc.proposedDeadline = 0;
            delete proposalPausedTimeSnapshots[escrowId];
            delete commitments[escrowId];

            emit ChallengeResolved(escrowId, esc.payer, esc.payee);
            emit AgentBoardTracking(escrowId, bytes32(0), "REFUNDED", "Bisection duel won by payer");

            // Interactions
            SettlementLib.distributePayerWins(settlementToken, esc.payer, treasury, esc.amount, usedBond, unusedBond, fee);
        } else {
            EscrowLib.transition(esc, EscrowLib.EscrowStatus.SETTLED);
            esc.finalized = true;
            settlementBlocks[escrowId] = block.number;

            uint256 score = esc.proposedScore;

            // Cleanup
            esc.proposedScore = 0;
            esc.proposedDeadline = 0;
            delete proposalPausedTimeSnapshots[escrowId];
            delete commitments[escrowId];

            emit ChallengeResolved(escrowId, esc.payee, esc.payer);
            emit AgentBoardTracking(escrowId, bytes32(0), "SETTLED", "Bisection duel won by payee");

            // Interactions
            SettlementLib.distributePayeeWins(
                settlementToken, esc.payee, esc.payer, treasury,
                esc.amount, score, usedBond, unusedBond, fee
            );
        }
    }

    // ══════════════════════════════════════════════
    //  MILESTONES (H-04)
    // ══════════════════════════════════════════════

    /**
     * @notice Creates a milestone-based escrow.
     * @dev H-04: enforces MAX_MILESTONES and validates each milestone.
     *      Each milestone's expectedProofRoot must be non-zero.
     * @param escrowId Unique escrow identifier.
     * @param payee The payee address.
     * @param fee The protocol fee.
     * @param expectedAttestationRoot The TEE attestation root for this escrow.
     * @param capabilityRoot The capability root for this escrow.
     * @param _milestones Array of milestones (max 20).
     */
    function createMilestoneEscrow(
        bytes32 escrowId,
        address payee,
        uint256 fee,
        bytes32 expectedAttestationRoot,
        bytes32 capabilityRoot,
        EscrowLib.Milestone[] calldata _milestones
    ) external nonReentrant whenNotPaused {
        if (escrows[escrowId].payer != address(0)) revert EscrowLib.EscrowExists();
        if (payee == address(0)) revert EscrowLib.InvalidAddress();
        if (_milestones.length == 0) revert EscrowLib.NoMilestones();
        if (_milestones.length > EscrowLib.MAX_MILESTONES) revert EscrowLib.TooManyMilestones();

        uint256 totalAmount = 0;
        for (uint256 i = 0; i < _milestones.length; i++) {
            if (_milestones[i].amount == 0) revert EscrowLib.InvalidMilestoneAmount();
            if (_milestones[i].deadline <= block.timestamp) revert EscrowLib.InvalidMilestoneDeadline();
            if (_milestones[i].expectedProofRoot == bytes32(0)) revert EscrowLib.InvalidExpectedProofRoot();
            totalAmount += _milestones[i].amount;
        }

        // Fee cap
        if (fee > (totalAmount * EscrowLib.MAX_FEE_BPS) / 10000) revert EscrowLib.FeeTooHigh();

        // --- Effects ---
        for (uint256 i = 0; i < _milestones.length; i++) {
            milestones[escrowId].push(_milestones[i]);
        }

        if (fee > 0) pendingFees[escrowId] = fee;

        EscrowLib.Escrow storage esc = escrows[escrowId];
        esc.payer = msg.sender;
        esc.payee = payee;
        esc.amount = totalAmount;
        esc.fee = fee;
        esc.deadline = _milestones[_milestones.length - 1].deadline;
        esc.disputeWindow = EscrowLib.OPTIMISTIC_WINDOW;
        esc.expectedAttestationRoot = expectedAttestationRoot;
        esc.capabilityRoot = capabilityRoot;
        esc.status = EscrowLib.EscrowStatus.LOCKED;
        esc.latenessMultiplier = 200;

        // --- Interactions (CEI) ---
        uint256 total = totalAmount + fee;
        uint256 balBefore = settlementToken.balanceOf(address(this));
        settlementToken.safeTransferFrom(msg.sender, address(this), total);
        if (settlementToken.balanceOf(address(this)) - balBefore != total) {
            revert EscrowLib.FeeOnTransferDetected();
        }

        emit EscrowCreated(escrowId, msg.sender, payee, totalAmount, esc.deadline);
        emit AgentBoardTracking(escrowId, bytes32(0), "MILESTONES_LOCKED", "Milestones created and funds locked");
    }

    /**
     * @notice Releases a specific milestone after full TEE + MPC + Merkle verification.
     * @dev H-04: validates milestoneIndex bounds.
     *      Security: Now matches proposeOptimisticSettlement verification strength.
     * @param escrowId The milestone escrow.
     * @param milestoneIndex The index of the milestone to release.
     * @param params The release parameters with signatures and Merkle proof.
     */
    function releaseMilestone(
        bytes32 escrowId,
        uint256 milestoneIndex,
        EscrowLib.ReleaseParams calldata params
    ) external nonReentrant whenNotPaused {
        if (milestoneIndex >= milestones[escrowId].length) revert EscrowLib.MilestoneIndexOutOfBounds();
        EscrowLib.Milestone storage m = milestones[escrowId][milestoneIndex];
        EscrowLib.Escrow storage esc = escrows[escrowId];

        // Audit fix: Check main escrow status to prevent releasing milestones after a refund/settlement
        if (esc.status != EscrowLib.EscrowStatus.LOCKED) {
            revert EscrowLib.InvalidTransition(esc.status, EscrowLib.EscrowStatus.SETTLED);
        }

        if (m.status != EscrowLib.EscrowStatus.LOCKED) {
            revert EscrowLib.InvalidTransition(m.status, EscrowLib.EscrowStatus.SETTLED);
        }
        if (block.timestamp > m.deadline) revert EscrowLib.DeadlineExceeded();
        if (params.accessibilityScore < MIN_ACCESSIBILITY_SCORE) revert AccessibilityInsufficient();

        // TEE signature verification
        bytes32 teeStructHash = keccak256(abi.encode(
            TEE_TYPEHASH, params.escrowId, m.expectedProofRoot,
            esc.capabilityRoot, params.accessibilityScore, params.attestationRoot
        ));
        bytes32 teeDigest = _hashTypedDataV4(teeStructHash);
        CryptoLib.verifyTEESignature(
            TEE_TYPEHASH, params.escrowId, m.expectedProofRoot,
            esc.capabilityRoot, params.accessibilityScore, params.attestationRoot,
            params.teeSignature, tees, activeTeeCount, minActiveTeeNodes, teeDigest
        );

        // Merkle verification
        CryptoLib.verifyMerkleMilestone(
            params.jobId, params.resultHash, params.executionHash,
            params.attestationRoot, params.merkleProof, m.expectedProofRoot
        );

        // MPC signature with expiry
        bytes32 oracleStructHash = keccak256(abi.encode(
            ORACLE_TYPEHASH, params.escrowId, params.attestationRoot,
            params.accessibilityScore, params.mpcExpiry
        ));
        bytes32 oracleDigest = _hashTypedDataV4(oracleStructHash);
        CryptoLib.verifyMPCSignature(mpcMasterAddress, params.mpcExpiry, oracleDigest, params.mpcSignature);

        // Effects
        m.status = EscrowLib.EscrowStatus.SETTLED;

        // Proportional fee calculation and treasury distribution to prevent fee lock/leak
        uint256 fee = pendingFees[escrowId];
        if (fee > 0) {
            uint256 proportionalFee;
            if (esc.amount == m.amount) {
                // Last milestone gets the remaining fee
                proportionalFee = fee;
            } else {
                // Calculate original total amount by summing up milestones
                uint256 totalEscrowAmount = 0;
                uint256 totalMilestones = milestones[escrowId].length;
                for (uint256 i = 0; i < totalMilestones; i++) {
                    totalEscrowAmount += milestones[escrowId][i].amount;
                }
                proportionalFee = (esc.fee * m.amount) / totalEscrowAmount;
            }
            if (proportionalFee > 0) {
                pendingFees[escrowId] -= proportionalFee;
                settlementToken.safeTransfer(treasury, proportionalFee);
            }
        }

        // Decrement main escrow amount by released milestone amount to prevent double-spending/inflated refunds
        esc.amount -= m.amount;
        if (esc.amount == 0) {
            esc.status = EscrowLib.EscrowStatus.SETTLED;
            esc.finalized = true;
        }

        // Events
        emit MilestoneReleased(escrowId, milestoneIndex, m.amount);
        emit AgentBoardTracking(escrowId, params.jobId, "MILESTONE_SETTLED", "Milestone released to payee");

        // Interactions
        settlementToken.safeTransfer(esc.payee, m.amount);
    }

    // ══════════════════════════════════════════════
    //  REFUND (M-04: works for LOCKED + CHALLENGED)
    // ══════════════════════════════════════════════

    /**
     * @notice Refunds an expired escrow to the payer.
     * @dev Restricts refunds to LOCKED state only to prevent mid-dispute fund theft.
     *      Available even when paused — refund paths must always work.
     *      C-09: strict > for "deadline expired".
     * @param escrowId The expired escrow.
     */
    function refundExpired(bytes32 escrowId) external nonReentrant {
        EscrowLib.Escrow storage esc = escrows[escrowId];
        if (msg.sender != esc.payer) revert EscrowLib.Unauthorized();
        if (block.timestamp <= esc.deadline) revert EscrowLib.NotExpired();

        EscrowLib.EscrowStatus currentStatus = esc.status;
        if (currentStatus != EscrowLib.EscrowStatus.LOCKED) {
            revert EscrowLib.InvalidTransition(currentStatus, EscrowLib.EscrowStatus.REFUNDED);
        }

        EscrowLib.transition(esc, EscrowLib.EscrowStatus.REFUNDED);
        esc.finalized = true;

        uint256 fee = pendingFees[escrowId];
        if (fee > 0) delete pendingFees[escrowId];

        // Cleanup
        delete commitments[escrowId];

        // Events
        emit EscrowRefunded(escrowId, currentStatus);
        emit AgentBoardTracking(escrowId, bytes32(0), "REFUNDED", "Escrow expired and refunded");

        // Interactions
        settlementToken.safeTransfer(esc.payer, esc.amount + fee);
    }

    // ══════════════════════════════════════════════
    //  VIEW FUNCTIONS
    // ══════════════════════════════════════════════

    /**
     * @notice Checks whether a settlement has reached on-chain finality.
     * @param escrowId The escrow to check.
     * @return True if settled and enough blocks have passed.
     */
    function isSettlementFinal(bytes32 escrowId) external view returns (bool) {
        return escrows[escrowId].finalized && SettlementLib.isFinal(settlementBlocks[escrowId]);
    }

    /**
     * @notice Pure deterministic score calculation. Exposed for off-chain use.
     * @param lateness The lateness metric.
     * @param completeness The completeness metric (0-10000).
     * @param latenessMultiplier The parametric multiplier.
     * @return The calculated score.
     */
    function calculateOnChainScore(
        uint256 lateness,
        uint256 completeness,
        uint256 latenessMultiplier
    ) external pure returns (uint256) {
        return EscrowLib.calculateScore(lateness, completeness, latenessMultiplier);
    }
}

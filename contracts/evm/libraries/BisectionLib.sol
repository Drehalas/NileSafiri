// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import {MerkleProof} from "@openzeppelin/contracts/utils/cryptography/MerkleProof.sol";

/**
 * @title BisectionLib
 * @author Opacus Protocol
 * @notice Bisection game logic for escrow disputes with graduated bonds and turn enforcement.
 * @dev Implements an alternating-turn bisection protocol:
 *      - Payer initiates dispute (step 0)
 *      - Payee responds (step 0 → 1)
 *      - Payer responds (step 1 → 2)
 *      - ...alternating until max steps or timeout
 *
 * Bond Distribution (B1 graduated):
 *   - Bond rate starts at BASE_BOND_RATE and increases by BOND_STEP_INCREMENT per step.
 *   - Maximum bond is pre-collected at dispute initiation.
 *   - On resolution, only the "used" portion (based on steps completed) is distributed.
 *   - Unused portion returns to disputer.
 *
 * Timeout Resolution (C-03):
 *   - If it's payee's turn and they timeout → payer wins.
 *   - If it's payer's turn and they timeout → payee wins.
 *
 * Invariant: bond_to_payee + bond_to_treasury + bond_to_payer = total_bond_committed
 */
library BisectionLib {
    using SafeERC20 for IERC20;

    // ──────────────────────────────────────────────
    //  Custom Errors
    // ──────────────────────────────────────────────

    /// @dev Thrown when there is no active bisection game for this escrow.
    error NoActiveGame();
    /// @dev Thrown when it is not the caller's turn in the bisection game.
    error WrongTurn();
    /// @dev Thrown when the bisection step has timed out.
    error StepTimeout();
    /// @dev Thrown when claiming timeout but the step has not timed out yet.
    error TimeoutNotReached();

    // ──────────────────────────────────────────────
    //  Constants
    // ──────────────────────────────────────────────

    uint256 internal constant BASE_BOND_RATE = 300;           // 3%
    uint256 internal constant BOND_STEP_INCREMENT = 50;       // +0.5% per step
    uint256 internal constant MAX_BOND_RATE = 1000;           // 10% cap
    uint256 internal constant PAYEE_COMPENSATION_RATE = 5000; // 50% of forfeited bond
    uint256 internal constant BISECTION_MAX_STEPS = 10;
    uint256 internal constant BISECTION_STEP_TIMEOUT = 1 hours;

    // ──────────────────────────────────────────────
    //  Structs
    // ──────────────────────────────────────────────

    /// @notice State of an active bisection dispute game.
    struct BisectionState {
        address disputer;
        uint256 currentStep;
        uint256 maxSteps;
        bytes32 lastValidState;
        uint256 startedAt;
        bool isActive;
        uint256 totalBondCommitted;
        uint256 lastMoveTimestamp;
    }

    // ──────────────────────────────────────────────
    //  Events
    // ──────────────────────────────────────────────

    event DisputeStarted(bytes32 indexed escrowId, address indexed disputer, uint256 bondAmount);
    event BisectionStepExecuted(bytes32 indexed escrowId, uint256 indexed step, bytes32 stateHash);
    event BisectionTimeoutClaimed(bytes32 indexed escrowId, address indexed winner);

    // ──────────────────────────────────────────────
    //  Bond Calculation
    // ──────────────────────────────────────────────

    /**
     * @notice Calculates the maximum possible bond amount for an escrow.
     * @dev Pre-collects worst-case bond at dispute initiation.
     * @param escrowAmount The total escrowed amount.
     * @return maxBondAmount The maximum bond to collect.
     */
    function calculateMaxBond(uint256 escrowAmount) internal pure returns (uint256) {
        uint256 totalPossibleBondRate = BASE_BOND_RATE + (BISECTION_MAX_STEPS * BOND_STEP_INCREMENT);
        if (totalPossibleBondRate > MAX_BOND_RATE) totalPossibleBondRate = MAX_BOND_RATE;
        return (escrowAmount * totalPossibleBondRate) / 10000;
    }

    /**
     * @notice Calculates used vs unused bond based on steps completed.
     * @param escrowAmount The total escrowed amount.
     * @param totalBond The total bond committed.
     * @param stepsCompleted Number of bisection steps completed.
     * @return usedBond The portion of bond consumed by completed steps.
     * @return unusedBond The portion of bond to return.
     */
    function calculateBondSplit(
        uint256 escrowAmount,
        uint256 totalBond,
        uint256 stepsCompleted
    ) internal pure returns (uint256 usedBond, uint256 unusedBond) {
        uint256 usedBondRate = BASE_BOND_RATE + (stepsCompleted * BOND_STEP_INCREMENT);
        if (usedBondRate > MAX_BOND_RATE) usedBondRate = MAX_BOND_RATE;
        usedBond = (escrowAmount * usedBondRate) / 10000;
        if (usedBond > totalBond) usedBond = totalBond;
        unusedBond = totalBond - usedBond;
    }

    // ──────────────────────────────────────────────
    //  Game Initialization
    // ──────────────────────────────────────────────

    /**
     * @notice Initializes a new bisection game for an escrow dispute.
     * @param game Storage reference to the bisection game state.
     * @param disputer Address of the payer who initiated the dispute.
     * @param expectedProofRoot The proof root to bisect against.
     */
    function initGame(
        BisectionState storage game,
        address disputer,
        bytes32 expectedProofRoot
    ) internal {
        game.disputer = disputer;
        game.currentStep = 0;
        game.maxSteps = BISECTION_MAX_STEPS;
        game.lastValidState = expectedProofRoot;
        game.startedAt = block.timestamp;
        game.isActive = true;
        game.lastMoveTimestamp = block.timestamp;
    }

    // ──────────────────────────────────────────────
    //  Turn Enforcement (C-02)
    // ──────────────────────────────────────────────

    /**
     * @notice Determines the expected responder for the current step.
     * @dev Turn order: payer disputes → payee responds (step 0) → payer (step 1) → ...
     *      Even steps = payee's turn, odd steps = payer's turn.
     * @param currentStep The current bisection step.
     * @param payer The payer address.
     * @param payee The payee address.
     * @return The address expected to make the next move.
     */
    function expectedSender(
        uint256 currentStep,
        address payer,
        address payee
    ) internal pure returns (address) {
        // Step 0: payee responds (payer initiated dispute)
        // Step 1: payer responds
        // Step 2: payee responds
        return (currentStep % 2 == 0) ? payee : payer;
    }

    /**
     * @notice Validates that the caller is the expected sender and the step hasn't timed out.
     * @param game The bisection game state.
     * @param caller The msg.sender.
     * @param payer The payer address.
     * @param payee The payee address.
     */
    function validateMove(
        BisectionState storage game,
        address caller,
        address payer,
        address payee
    ) internal view {
        if (!game.isActive) revert NoActiveGame();

        address expected = expectedSender(game.currentStep, payer, payee);
        if (caller != expected) revert WrongTurn();

        if (block.timestamp > game.lastMoveTimestamp + BISECTION_STEP_TIMEOUT) {
            revert StepTimeout();
        }
    }

    /**
     * @notice Executes a bisection step with Merkle proof verification.
     * @param game The bisection game state.
     * @param escrowId The escrow identifier (for events).
     * @param intermediateStateHash The proposed intermediate state.
     * @param merkleProof The Merkle proof for the intermediate state.
     * @return completed True if the game concluded.
     * @return payerIsRight True if payer proved fraud.
     */
    function executeStep(
        BisectionState storage game,
        bytes32 escrowId,
        bytes32 intermediateStateHash,
        bytes32[] calldata merkleProof
    ) internal returns (bool completed, bool payerIsRight) {
        bytes32 leaf = keccak256(abi.encode(intermediateStateHash, game.currentStep));
        bool stepValid = MerkleProof.verify(
            merkleProof,
            game.lastValidState,
            leaf
        );

        if (!stepValid) {
            game.isActive = false;
            return (true, true); // Payer proved fraud
        }

        game.currentStep++;
        game.lastValidState = intermediateStateHash;
        game.lastMoveTimestamp = block.timestamp;

        emit BisectionStepExecuted(escrowId, game.currentStep, intermediateStateHash);

        if (game.currentStep >= game.maxSteps) {
            game.isActive = false;
            return (true, false); // Payee defended all steps
        }

        return (false, false); // Game continues
    }

    // ──────────────────────────────────────────────
    //  Timeout Resolution (C-03)
    // ──────────────────────────────────────────────

    /**
     * @notice Claims a bisection timeout and determines the winner dynamically.
     * @dev If it was payee's turn that expired → payer wins.
     *      If it was payer's turn that expired → payee wins.
     * @param game The bisection game state.
     * @param payer The payer address.
     * @param payee The payee address.
     * @return payerIsRight True if payer wins the timeout.
     */
    function claimTimeout(
        BisectionState storage game,
        address payer,
        address payee
    ) internal returns (bool payerIsRight) {
        if (!game.isActive) revert NoActiveGame();

        if (block.timestamp <= game.lastMoveTimestamp + BISECTION_STEP_TIMEOUT) {
            revert TimeoutNotReached();
        }

        game.isActive = false;

        // Whose turn was it? If payee's turn expired, payer wins.
        bool isPayeeTurn = (game.currentStep % 2 == 0);
        return isPayeeTurn; // payee's turn expired → payer wins
    }
}

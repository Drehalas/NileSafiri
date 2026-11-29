// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";

/**
 * @title SettlementLib
 * @author Opacus Protocol
 * @notice Settlement execution, fee routing, and fund distribution logic.
 * @dev Strictly follows Checks-Effects-Interactions (CEI) pattern:
 *      1. Validate state (checks)
 *      2. Update storage (effects)
 *      3. Emit events (effects)
 *      4. Transfer tokens (interactions)
 *
 * Invariants:
 *   - payee_amount + payer_refund = escrow.amount (for every settlement path)
 *   - fee goes to treasury if score > 0, back to payer if score == 0
 *   - bond_to_payee + bond_to_treasury + bond_to_payer = total_bond (for dispute resolution)
 *   - No rounding loss beyond integer division
 */
library SettlementLib {
    using SafeERC20 for IERC20;

    // ──────────────────────────────────────────────
    //  Custom Errors
    // ──────────────────────────────────────────────

    /// @dev Thrown when the optimistic window has not elapsed yet.
    error OptimisticWindowActive();
    /// @dev Thrown when the challenge period has expired.
    error ChallengePeriodExpired();

    // ──────────────────────────────────────────────
    //  Constants
    // ──────────────────────────────────────────────

    uint256 internal constant PAYEE_COMPENSATION_RATE = 5000; // 50% of forfeited bond
    uint256 internal constant FINALITY_BLOCKS = 32;

    // ──────────────────────────────────────────────
    //  Settlement Distribution
    // ──────────────────────────────────────────────

    /// @notice Result of a settlement distribution calculation.
    struct DistributionResult {
        uint256 payeeAmount;
        uint256 payerRefund;
        bool feeToTreasury;
    }

    /**
     * @notice Calculates settlement distribution based on score.
     * @dev When score == 0, fee returns to payer (M-02).
     *      payeeAmount + payerRefund always equals escrowAmount.
     * @param escrowAmount The total escrowed amount.
     * @param score The calculated score (0-10000 basis points).
     * @return result The distribution breakdown.
     */
    function calculateDistribution(
        uint256 escrowAmount,
        uint256 score
    ) internal pure returns (DistributionResult memory result) {
        result.payeeAmount = (escrowAmount * score) / 10000;
        result.payerRefund = escrowAmount - result.payeeAmount;
        result.feeToTreasury = (score > 0);
    }

    /**
     * @notice Executes the final token distribution for a settled escrow.
     * @dev CEI: All state changes must be done BEFORE calling this function.
     *      This function only performs token transfers (the "I" in CEI).
     * @param token The settlement token.
     * @param payee The payee address.
     * @param payer The payer address.
     * @param treasury The treasury address.
     * @param dist The distribution result.
     * @param fee The pending fee amount.
     */
    function executeDistribution(
        IERC20 token,
        address payee,
        address payer,
        address treasury,
        DistributionResult memory dist,
        uint256 fee
    ) internal {
        // Fee routing: treasury if score > 0, payer if score == 0 (M-02)
        if (fee > 0) {
            if (dist.feeToTreasury) {
                token.safeTransfer(treasury, fee);
            } else {
                token.safeTransfer(payer, fee);
            }
        }

        if (dist.payeeAmount > 0) token.safeTransfer(payee, dist.payeeAmount);
        if (dist.payerRefund > 0) token.safeTransfer(payer, dist.payerRefund);
    }

    // ──────────────────────────────────────────────
    //  Dispute Resolution Distribution
    // ──────────────────────────────────────────────

    /**
     * @notice Distributes funds after a bisection dispute resolution where payer wins.
     * @dev Payer gets: escrow amount + unused bond + half of used bond + fee refund.
     *      Treasury gets: half of used bond.
     * @param token The settlement token.
     * @param payer The payer address.
     * @param treasury The treasury address.
     * @param escrowAmount The total escrowed amount.
     * @param usedBond The portion of bond consumed by steps.
     * @param unusedBond The portion of bond to return.
     * @param fee The pending fee amount.
     */
    function distributePayerWins(
        IERC20 token,
        address payer,
        address treasury,
        uint256 escrowAmount,
        uint256 usedBond,
        uint256 unusedBond,
        uint256 fee
    ) internal {
        uint256 payerTotal = escrowAmount + unusedBond + (usedBond / 2) + fee;
        uint256 treasuryShare = usedBond - (usedBond / 2);

        token.safeTransfer(payer, payerTotal);
        if (treasuryShare > 0) token.safeTransfer(treasury, treasuryShare);
    }

    /**
     * @notice Distributes funds after a bisection dispute resolution where payee wins.
     * @dev Payee gets: proportional escrow + 50% of used bond.
     *      Payer gets: proportional refund + unused bond.
     *      Treasury gets: 50% of used bond + fee.
     * @param token The settlement token.
     * @param payee The payee address.
     * @param payer The payer address.
     * @param treasury The treasury address.
     * @param escrowAmount The total escrowed amount.
     * @param score The settlement score.
     * @param usedBond The portion of bond consumed.
     * @param unusedBond The portion of bond to return.
     * @param fee The pending fee amount.
     */
    function distributePayeeWins(
        IERC20 token,
        address payee,
        address payer,
        address treasury,
        uint256 escrowAmount,
        uint256 score,
        uint256 usedBond,
        uint256 unusedBond,
        uint256 fee
    ) internal {
        uint256 payeeAmount = (escrowAmount * score) / 10000;
        uint256 payerRefund = escrowAmount - payeeAmount;

        uint256 payeeCompensation = (usedBond * PAYEE_COMPENSATION_RATE) / 10000;
        uint256 treasuryFromBond = usedBond - payeeCompensation;

        token.safeTransfer(payee, payeeAmount + payeeCompensation);
        if (payerRefund > 0 || unusedBond > 0) {
            token.safeTransfer(payer, payerRefund + unusedBond);
        }
        if (treasuryFromBond > 0 || fee > 0) {
            token.safeTransfer(treasury, treasuryFromBond + fee);
        }
    }

    /**
     * @notice Checks whether a settlement has reached finality.
     * @param settlementBlock The block number when settlement was recorded.
     * @return True if enough blocks have passed for finality.
     */
    function isFinal(uint256 settlementBlock) internal view returns (bool) {
        return settlementBlock > 0 && block.number > settlementBlock + FINALITY_BLOCKS;
    }
}

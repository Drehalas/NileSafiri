// SPDX-License-Identifier: MIT
pragma solidity ^0.8.19;

/**
 * @title IStellarLiquidityHook
 * @notice Interface for capturing one-way liquidity events bridged from Stellar (Soroban)
 * via Allbridge Core into EVM-based strategies.
 */
interface IStellarLiquidityHook {
    /**
     * @notice Emitted when a validated deposit from Stellar is registered.
     * @param intentId The unique H3/escrow formatted ID generated on Stellar
     * @param amount The token amount received
     * @param recipient The intended recipient address on EVM
     * @param sourceChain The source chain identifier (e.g., "stellar")
     */
    event StellarLiquidityReceived(
        bytes32 indexed intentId,
        uint256 amount,
        address indexed recipient,
        string sourceChain
    );

    /**
     * @notice Called by the trusted bridge relayer (Allbridge Core) when liquidity
     * is successfully locked on Stellar and released on EVM.
     * @param intentId The unique identifier of the Stellar lock
     * @param amount The bridged amount
     * @param recipient The address receiving the liquidity
     */
    function onStellarDeposit(
        bytes32 intentId,
        uint256 amount,
        address recipient
    ) external;

    /**
     * @notice Checks if an intentId has already been processed to enforce idempotency.
     * @param intentId The unique identifier of the Stellar lock
     * @return bool True if already processed
     */
    function isIntentProcessed(bytes32 intentId) external view returns (bool);
}

// SPDX-License-Identifier: MIT
pragma solidity ^0.8.19;

import "../interfaces/IStellarLiquidityHook.sol";

// Mock interface for the existing kernel
interface IStrategyExecutorKernel {
    function notifyLiquidityAvailable(address asset, uint256 amount, address recipient) external;
}

/**
 * @title ActionExecutor
 * @notice Processes bridged liquidity from Stellar via Allbridge Core.
 */
contract ActionExecutor is IStellarLiquidityHook {
    mapping(bytes32 => bool) public processedIntents;
    
    // Address of the trusted relayer (e.g., Allbridge Core endpoint)
    address public trustedRelayer;
    
    // Reference to the main kernel
    IStrategyExecutorKernel public kernel;
    
    // Default asset (e.g., USDC or ftUSD on this chain)
    address public defaultAsset;

    modifier onlyRelayer() {
        require(msg.sender == trustedRelayer, "ActionExecutor: Unauthorized caller");
        _;
    }

    constructor(address _trustedRelayer, address _kernel, address _defaultAsset) {
        trustedRelayer = _trustedRelayer;
        kernel = IStrategyExecutorKernel(_kernel);
        defaultAsset = _defaultAsset;
    }

    /**
     * @inheritdoc IStellarLiquidityHook
     */
    function onStellarDeposit(
        bytes32 intentId,
        uint256 amount,
        address recipient
    ) external override onlyRelayer {
        // Enforce idempotency
        require(!processedIntents[intentId], "ActionExecutor: Intent already processed");
        processedIntents[intentId] = true;

        // Emit standard event
        emit StellarLiquidityReceived(intentId, amount, recipient, "stellar");

        // Forward liquidity notification to the kernel.
        // The Kernel handles the strategy routing without needing to know the exact source chain.
        kernel.notifyLiquidityAvailable(defaultAsset, amount, recipient);
    }

    /**
     * @inheritdoc IStellarLiquidityHook
     */
    function isIntentProcessed(bytes32 intentId) external view override returns (bool) {
        return processedIntents[intentId];
    }
}

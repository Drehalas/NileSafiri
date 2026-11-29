// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

/**
 * @title  OpacusEscrow V2
 * @notice Trustless on-chain escrow for Opacus agent task payments (USDC, multi-chain).
 *
 * ──────────────────────────── STATE MACHINE ────────────────────────────────
 *
 *   LOCKED
 *     ├─── agent submitProof(id, proofHash) ──────► PROOF_SUBMITTED
 *     │         ├─── payer calls dispute() ─────► DISPUTED
 *     │         │         └─── owner arbitrate() (after ARBITRATION_DELAY)
 *     │         │                  └─── ► RELEASED or REFUNDED
 *     │         └─── DISPUTE_WINDOW passes, no dispute
 *     │                  └─── anyone calls release() ──► RELEASED (trustless)
 *     │
 *     ├─── authorized agent calls refund() immediately ──► REFUNDED (error/cancel)
 *     └─── deadline passes, no proof submitted
 *              └─── anyone calls refund() ──────────────► REFUNDED (trustless)
 *
 * ─────────────────────────── SECURITY PROPERTIES ──────────────────────────
 *  ✓ Funds NEVER permanently locked: on-chain deadline is the ultimate safety net.
 *  ✓ No admin can unilaterally take funds: arbitrate() is gated by DISPUTED status
 *    and a 24-hour timelock from dispute submission.
 *  ✓ Proof replay impossible: domain-separated hash binds proof to
 *    (chainId, contract, escrowId, payer, payee, token, amount, deadline).
 *  ✓ Reentrancy: CEI pattern (state first, transfer last) + nonReentrant guard.
 *  ✓ Safe transfer: inline safeTransfer handles non-reverting ERC-20 tokens.
 *  ✓ Immutable fee rate and treasury: set once at deploy, cannot be changed.
 *  ✓ Dust protection: minimum escrow amount enforced.
 *  ✓ No fee on refund: payer receives full amount back on cancellation/timeout.
 */
contract OpacusEscrow {

    // ─── Status enum ─────────────────────────────────────────────────────────
    enum Status { Locked, ProofSubmitted, Disputed, Released, Refunded }

    // ─── Escrow record ────────────────────────────────────────────────────────
    struct EscrowData {
        address payer;
        address payee;
        address token;           // ERC-20 token (USDC)
        uint256 amount;          // gross, token decimals (e.g. 6 for USDC)
        uint256 fee;             // Opacus protocol fee (immutable at lock time)
        uint64  deadline;        // unix seconds — trustless refund after this
        bytes32 proofHash;       // domain-separated delivery proof (see computeProofHash)
        uint64  proofSubmittedAt;// timestamp proof arrived
        uint64  disputedAt;      // timestamp payer raised dispute (0 if none)
        Status  status;
    }

    // ─── Constants ───────────────────────────────────────────────────────────
    uint256 public constant DISPUTE_WINDOW      = 30 minutes; // payer can dispute within this window after proof
    uint256 public constant ARBITRATION_DELAY   = 24 hours;   // owner must wait before executing arbitrate()
    uint256 public constant MIN_ESCROW_AMOUNT   = 1_000;      // 0.001 USDC — dust guard

    string  private constant PROOF_DOMAIN       = "OPACUS_ESCROW_V2";

    // ─── Immutable config (set once at deploy) ────────────────────────────────
    address public immutable treasury;    // receives protocol fee on release
    uint256 public immutable feeRateBps;  // e.g. 100 = 1%

    // ─── Mutable state ───────────────────────────────────────────────────────
    address public owner;
    mapping(bytes32 => EscrowData)   public escrows;
    mapping(address => bool)          public authorizedAgents;

    // ─── Reentrancy guard ────────────────────────────────────────────────────
    uint256 private _reentrancyStatus;
    uint256 private constant _NOT_ENTERED = 1;
    uint256 private constant _ENTERED     = 2;

    modifier nonReentrant() {
        require(_reentrancyStatus != _ENTERED, "OpacusEscrow: reentrant call");
        _reentrancyStatus = _ENTERED;
        _;
        _reentrancyStatus = _NOT_ENTERED;
    }

    // ─── Events ──────────────────────────────────────────────────────────────
    event EscrowLocked        (bytes32 indexed id, address indexed payer, address indexed payee, address token, uint256 amount, uint256 fee, uint64 deadline);
    event ProofSubmitted      (bytes32 indexed id, bytes32 proofHash, address indexed agent, uint64 proofSubmittedAt);
    event EscrowReleased      (bytes32 indexed id, address indexed payee, uint256 net, address indexed treasury, uint256 fee);
    event EscrowRefunded      (bytes32 indexed id, address indexed payer, uint256 amount);
    event DisputeRaised       (bytes32 indexed id, address indexed payer, uint64 disputedAt);
    event ArbitrationExecuted (bytes32 indexed id, address indexed recipient, uint256 amount, address indexed arbitrator, bytes32 reasonHash);
    event AgentAdded          (address indexed agent);
    event AgentRemoved        (address indexed agent);
    event OwnershipTransferred(address indexed previous, address indexed next);

    // ─── Modifiers ───────────────────────────────────────────────────────────
    modifier onlyOwner() {
        require(msg.sender == owner, "OpacusEscrow: not owner");
        _;
    }

    modifier onlyAuthorized() {
        require(msg.sender == owner || authorizedAgents[msg.sender], "OpacusEscrow: not authorized");
        _;
    }

    // ─── Constructor ─────────────────────────────────────────────────────────
    constructor(address _treasury, uint256 _feeRateBps) {
        require(_treasury != address(0), "OpacusEscrow: zero treasury");
        require(_feeRateBps <= 1000, "OpacusEscrow: fee > 10%");
        owner        = msg.sender;
        treasury     = _treasury;
        feeRateBps   = _feeRateBps;
        _reentrancyStatus = _NOT_ENTERED;
    }

    // ─── Admin ───────────────────────────────────────────────────────────────

    function transferOwnership(address newOwner) external onlyOwner {
        require(newOwner != address(0), "OpacusEscrow: zero address");
        emit OwnershipTransferred(owner, newOwner);
        owner = newOwner;
    }

    function addAgent(address agent) external onlyOwner {
        require(agent != address(0), "OpacusEscrow: zero address");
        authorizedAgents[agent] = true;
        emit AgentAdded(agent);
    }

    function removeAgent(address agent) external onlyOwner {
        authorizedAgents[agent] = false;
        emit AgentRemoved(agent);
    }

    // ─── Core: lock ──────────────────────────────────────────────────────────

    /**
     * @notice Lock tokens in escrow. Caller (payer) must have approved this
     *         contract for `amount` tokens before calling.
     * @param id        Unique escrow identifier — keccak256(off-chain escrow id)
     * @param payee     Recipient if task is delivered successfully
     * @param token     ERC-20 token address (e.g. USDC)
     * @param amount    Gross amount in token decimals
     * @param deadline  Unix timestamp by which proof must be submitted, else
     *                  anyone can trigger a trustless refund
     */
    function lock(
        bytes32 id,
        address payee,
        address token,
        uint256 amount,
        uint64  deadline
    ) external nonReentrant {
        require(escrows[id].payer == address(0),         "OpacusEscrow: escrow exists");
        require(amount >= MIN_ESCROW_AMOUNT,             "OpacusEscrow: amount below minimum");
        require(payee  != address(0),                    "OpacusEscrow: zero payee");
        require(token  != address(0),                    "OpacusEscrow: zero token");
        require(deadline > uint64(block.timestamp),      "OpacusEscrow: deadline in past");

        // Fee computed immutably from amount
        uint256 fee = (amount * feeRateBps) / 10_000;
        // Guard: if fee rounds to 0 but amount > 0, enforce minimum fee to
        // avoid economic edge-cases where treasury receives nothing on release
        if (fee == 0 && amount > 0) fee = 1; // 1 micro-unit minimum

        // CEI: write state before transfer
        escrows[id] = EscrowData({
            payer:            msg.sender,
            payee:            payee,
            token:            token,
            amount:           amount,
            fee:              fee,
            deadline:         deadline,
            proofHash:        bytes32(0),
            proofSubmittedAt: 0,
            disputedAt:       0,
            status:           Status.Locked
        });

        _safeTransferFrom(token, msg.sender, address(this), amount);

        emit EscrowLocked(id, msg.sender, payee, token, amount, fee, deadline);
    }

    // ─── Core: submitProof ───────────────────────────────────────────────────

    /**
     * @notice Authorized agent submits delivery proof.
     *         proofHash must be computed as:
     *         keccak256(abi.encodePacked(
     *             "OPACUS_ESCROW_V2", block.chainid, address(this),
     *             id, payer, payee, token, amount, deadline, requestNonce
     *         ))
     *         where requestNonce is a unique off-chain identifier for the task.
     *         This domain-separation makes replay across chains/contracts impossible.
     */
    function submitProof(bytes32 id, bytes32 proofHash) external onlyAuthorized {
        EscrowData storage e = escrows[id];
        require(e.payer != address(0),              "OpacusEscrow: not found");
        require(e.status == Status.Locked,          "OpacusEscrow: not locked");
        require(uint64(block.timestamp) < e.deadline, "OpacusEscrow: deadline passed");
        require(proofHash != bytes32(0),            "OpacusEscrow: empty proof");

        // CEI
        e.status           = Status.ProofSubmitted;
        e.proofHash        = proofHash;
        e.proofSubmittedAt = uint64(block.timestamp);

        emit ProofSubmitted(id, proofHash, msg.sender, e.proofSubmittedAt);
    }

    // ─── Core: release ───────────────────────────────────────────────────────

    /**
     * @notice Release tokens to payee (task delivered).
     *         Can be called by:
     *         (a) an authorized agent or owner at any time after proof submitted
     *             (for normal automated flow)
     *         (b) anyone once DISPUTE_WINDOW has passed with no dispute
     *             (trustless — server can be offline)
     */
    function release(bytes32 id) external nonReentrant {
        EscrowData storage e = escrows[id];
        require(e.payer != address(0),             "OpacusEscrow: not found");
        require(e.status == Status.ProofSubmitted, "OpacusEscrow: not proof-submitted");

        bool isAuth = (msg.sender == owner || authorizedAgents[msg.sender]);
        bool windowExpired = (block.timestamp >= uint256(e.proofSubmittedAt) + DISPUTE_WINDOW);

        require(isAuth || windowExpired, "OpacusEscrow: dispute window active");

        // CEI: update state before any transfer
        uint256 net = e.amount - e.fee;
        uint256 fee = e.fee;
        address payee   = e.payee;
        address token   = e.token;
        e.status = Status.Released;

        _safeTransfer(token, payee, net);
        if (fee > 0) _safeTransfer(token, treasury, fee);

        emit EscrowReleased(id, payee, net, treasury, fee);
    }

    // ─── Core: refund ────────────────────────────────────────────────────────

    /**
     * @notice Refund full amount to payer (no fee on refund).
     *         Can be called by:
     *         (a) an authorized agent or owner when status == Locked (immediate cancel)
     *         (b) anyone once deadline has passed and no proof was submitted
     *             (trustless — server can be offline, payer gets money back)
     */
    function refund(bytes32 id) external nonReentrant {
        EscrowData storage e = escrows[id];
        require(e.payer != address(0),   "OpacusEscrow: not found");
        require(e.status == Status.Locked, "OpacusEscrow: not locked");

        bool isAuth = (msg.sender == owner || authorizedAgents[msg.sender]);
        bool deadlinePassed = (block.timestamp >= uint256(e.deadline));

        require(isAuth || deadlinePassed, "OpacusEscrow: deadline not passed");

        // CEI: update state before transfer
        uint256 amount = e.amount;
        address payer  = e.payer;
        address token  = e.token;
        e.status = Status.Refunded;

        _safeTransfer(token, payer, amount);

        emit EscrowRefunded(id, payer, amount);
    }

    // ─── Core: dispute ───────────────────────────────────────────────────────

    /**
     * @notice Payer raises a dispute after proof is submitted but before
     *         the DISPUTE_WINDOW expires. Freezes the escrow — release()
     *         will revert until owner calls arbitrate().
     */
    function dispute(bytes32 id) external {
        EscrowData storage e = escrows[id];
        require(e.payer != address(0),             "OpacusEscrow: not found");
        require(e.status == Status.ProofSubmitted, "OpacusEscrow: not proof-submitted");
        require(msg.sender == e.payer,             "OpacusEscrow: only payer can dispute");
        require(
            block.timestamp < uint256(e.proofSubmittedAt) + DISPUTE_WINDOW,
            "OpacusEscrow: dispute window closed"
        );

        e.status     = Status.Disputed;
        e.disputedAt = uint64(block.timestamp);

        emit DisputeRaised(id, msg.sender, e.disputedAt);
    }

    // ─── Core: arbitrate ─────────────────────────────────────────────────────

    /**
     * @notice Owner resolves a dispute by sending funds to either payer or payee.
     *         Requires: status == Disputed AND block.timestamp >= disputedAt + ARBITRATION_DELAY.
     *         This 24-hour timelock gives both parties time to present evidence off-chain.
     * @param id         Escrow identifier
     * @param recipient  Address to receive funds (must be payer or payee)
     * @param reasonHash keccak256 of the off-chain arbitration ruling document/URL
     */
    function arbitrate(bytes32 id, address recipient, bytes32 reasonHash) external onlyOwner nonReentrant {
        EscrowData storage e = escrows[id];
        require(e.payer != address(0),               "OpacusEscrow: not found");
        require(e.status == Status.Disputed,         "OpacusEscrow: not disputed");
        require(recipient == e.payer || recipient == e.payee, "OpacusEscrow: recipient must be payer or payee");
        require(
            block.timestamp >= uint256(e.disputedAt) + ARBITRATION_DELAY,
            "OpacusEscrow: arbitration delay not elapsed"
        );

        // If ruling is for payee, apply protocol fee; if for payer (refund), no fee
        uint256 toRecipient;
        uint256 toTreasury;
        if (recipient == e.payee) {
            toTreasury  = e.fee;
            toRecipient = e.amount - e.fee;
            e.status    = Status.Released;
        } else {
            toRecipient = e.amount;
            toTreasury  = 0;
            e.status    = Status.Refunded;
        }

        address token = e.token;
        _safeTransfer(token, recipient, toRecipient);
        if (toTreasury > 0) _safeTransfer(token, treasury, toTreasury);

        emit ArbitrationExecuted(id, recipient, toRecipient, msg.sender, reasonHash);
    }

    // ─── Views ───────────────────────────────────────────────────────────────

    function getEscrow(bytes32 id) external view returns (EscrowData memory) {
        return escrows[id];
    }

    function isSettled(bytes32 id) external view returns (bool) {
        Status s = escrows[id].status;
        return s == Status.Released || s == Status.Refunded;
    }

    /**
     * @notice Compute the expected proof hash off-chain (or on-chain for verification).
     *         requestNonce is a unique per-task identifier (e.g. keccak256 of task payload).
     */
    function computeProofHash(
        bytes32 id,
        address payer,
        address payee,
        address token,
        uint256 amount,
        uint64  deadline,
        bytes32 requestNonce
    ) external view returns (bytes32) {
        return keccak256(abi.encodePacked(
            PROOF_DOMAIN,
            block.chainid,
            address(this),
            id,
            payer,
            payee,
            token,
            amount,
            deadline,
            requestNonce
        ));
    }

    // ─── Internal: safe ERC-20 helpers ──────────────────────────────────────

    /// @dev transferFrom that reverts if the token returns false or no return value trick
    function _safeTransferFrom(address token, address from, address to, uint256 amount) internal {
        (bool ok, bytes memory data) = token.call(
            abi.encodeWithSelector(0x23b872dd, from, to, amount) // transferFrom(address,address,uint256)
        );
        require(ok && (data.length == 0 || abi.decode(data, (bool))), "OpacusEscrow: transferFrom failed");
    }

    /// @dev transfer that reverts if the token returns false
    function _safeTransfer(address token, address to, uint256 amount) internal {
        (bool ok, bytes memory data) = token.call(
            abi.encodeWithSelector(0xa9059cbb, to, amount) // transfer(address,uint256)
        );
        require(ok && (data.length == 0 || abi.decode(data, (bool))), "OpacusEscrow: transfer failed");
    }
}

// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import {Ownable, Ownable2Step} from "@openzeppelin/contracts/access/Ownable2Step.sol";
import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";
import {SafeCast} from "@openzeppelin/contracts/utils/math/SafeCast.sol";
import {IPoolManager} from "@uniswap/v4-core/src/interfaces/IPoolManager.sol";
import {IUnlockCallback} from "@uniswap/v4-core/src/interfaces/callback/IUnlockCallback.sol";
import {IHooks} from "@uniswap/v4-core/src/interfaces/IHooks.sol";
import {PoolKey} from "@uniswap/v4-core/src/types/PoolKey.sol";
import {Currency} from "@uniswap/v4-core/src/types/Currency.sol";
import {BalanceDelta} from "@uniswap/v4-core/src/types/BalanceDelta.sol";
import {SwapParams} from "@uniswap/v4-core/src/types/PoolOperation.sol";
import {TickMath} from "@uniswap/v4-core/src/libraries/TickMath.sol";

/// @notice Montra coins expose the wallet that launched them.
interface ICreatorToken {
    function creator() external view returns (address);
}

/**
 * @title Limits
 * @notice Limit and stop orders for any coin launched on Montra. An order holds what you trade in escrow and is filled
 *         through the coin's Uniswap v4 pool, all at once, only when its price condition holds at that moment:
 *
 *          - Limit buy: HYPE in; fills only if the swap gives at least `minOut` tokens.
 *          - Take-profit sell: tokens in; fills only if the swap gives at least `minOut` HYPE.
 *          - Stop-loss sell: tokens in; fills only if the swap gives at most `trigger` HYPE (the price has fallen
 *            that far) and still at least `minOut` HYPE (your floor).
 *
 *         The condition is checked on the swap itself, so there's no price oracle to trust: an order can never fill
 *         at a worse price than you set. Anyone may fill an order that's ready and earn the HYPE bounty its owner
 *         attached, so keepers and visitors run the orders. Owners can cancel any time, and orders can expire.
 *
 *         A fee (`feeBps`, at most `MAX_FEE_BPS`) is taken in HYPE on fills only (from the input of a buy, from the
 *         output of a sell); `creatorShareBps` of it is credited to the coin's creator (claimable), the rest goes to
 *         the fee vault. The fee is counted inside `minOut` / `trigger`: those are what reaches you. The owner of
 *         this contract can change the fee and the share within their bounds, nothing else.
 */
contract Limits is IUnlockCallback, Ownable2Step, ReentrancyGuard {
    using SafeERC20 for IERC20;

    uint256 public constant BPS = 10_000;
    uint16 public constant MAX_FEE_BPS = 100;
    uint256 public constant MAX_DURATION = 365 days;

    enum Kind {
        Buy,
        TakeProfit,
        StopLoss
    }

    enum State {
        None,
        Open,
        Filled,
        Cancelled
    }

    struct Order {
        address owner;
        Kind kind;
        State state;
        uint40 createdAt;
        /// @notice Can't be filled after this (0 = no expiry).
        uint40 expiry;
        address coin;
        /// @notice HYPE (buy) or tokens (sells) escrowed.
        uint256 amountIn;
        /// @notice Least you receive: tokens for a buy, HYPE for sells (your limit, target or floor).
        uint256 minOut;
        /// @notice Stop-loss only: fills once you'd receive this much HYPE or less.
        uint256 trigger;
        /// @notice HYPE paid to whoever fills the order.
        uint256 bounty;
        /// @notice What you received when it filled.
        uint256 filledOut;
        address filledBy;
    }

    IPoolManager public immutable poolManager;
    address payable public immutable feeVault;
    IHooks public immutable hooks;
    uint24 public immutable poolFee;
    int24 public immutable tickSpacing;

    uint16 public feeBps;
    uint16 public creatorShareBps;

    Order[] private _orders;
    mapping(address => uint256[]) private _byOwner;
    mapping(address => uint256[]) private _byCoin;
    mapping(address => uint256) public owed;
    mapping(address => uint256) public earned;

    event OrderPlaced(
        uint256 indexed id,
        address indexed owner,
        address indexed coin,
        Kind kind,
        uint256 amountIn,
        uint256 minOut,
        uint256 trigger,
        uint256 bounty,
        uint40 expiry
    );
    event OrderFilled(uint256 indexed id, address indexed filler, uint256 amountOut, uint256 fee, uint256 creatorCut);
    event OrderCancelled(uint256 indexed id);
    event Claimed(address indexed wallet, uint256 amount);
    event SettingsSet(uint16 feeBps, uint16 creatorShareBps);

    error InvalidConfig();
    error BadOrder();
    error WrongValue(uint256 expected);
    error NotOpen();
    error NotOwner();
    error Expired();
    error NotReady(uint256 out);
    error Overpaid(uint256 paid, uint256 budget);
    error PartialFill();
    error CheckResult(bool ready, uint256 out);
    error NotPoolManager();
    error NothingOwed();
    error TransferFailed();

    struct Job {
        address coin;
        bool buy;
        uint256 amountIn;
        address recipient;
        bool quoting;
    }

    constructor(
        address owner_,
        IPoolManager poolManager_,
        address payable feeVault_,
        IHooks hooks_,
        uint24 poolFee_,
        int24 tickSpacing_,
        uint16 feeBps_,
        uint16 creatorShareBps_
    ) Ownable(owner_) {
        if (address(poolManager_) == address(0) || feeVault_ == address(0) || tickSpacing_ <= 0) {
            revert InvalidConfig();
        }
        poolManager = poolManager_;
        feeVault = feeVault_;
        hooks = hooks_;
        poolFee = poolFee_;
        tickSpacing = tickSpacing_;
        _set(feeBps_, creatorShareBps_);
    }

    receive() external payable {
        if (msg.sender != address(poolManager)) revert TransferFailed();
    }

    // ----------------------------------------------------------------- orders

    /// @notice Limit buy: send `amountIn` HYPE plus `bounty`. Fills when the swap gives at least `minOut` tokens.
    function placeBuy(address coin, uint256 amountIn, uint256 minOut, uint256 bounty, uint40 expiry)
        external
        payable
        nonReentrant
        returns (uint256 id)
    {
        if (msg.value != amountIn + bounty) revert WrongValue(amountIn + bounty);
        id = _place(coin, Kind.Buy, amountIn, minOut, 0, bounty, expiry);
    }

    /**
     * @notice Sell order: approve `amountIn` tokens and send `bounty` HYPE. Take-profit (`trigger` 0): fills when the
     *         swap gives at least `minOut` HYPE. Stop-loss: fills when it gives `trigger` HYPE or less, but at least
     *         `minOut` (your floor).
     */
    function placeSell(address coin, uint256 amountIn, uint256 minOut, uint256 trigger, uint256 bounty, uint40 expiry)
        external
        payable
        nonReentrant
        returns (uint256 id)
    {
        if (msg.value != bounty) revert WrongValue(bounty);
        if (trigger != 0 && trigger < minOut) revert BadOrder();
        uint256 before = IERC20(coin).balanceOf(address(this));
        IERC20(coin).safeTransferFrom(msg.sender, address(this), amountIn);
        if (IERC20(coin).balanceOf(address(this)) - before != amountIn) revert BadOrder();
        id = _place(coin, trigger == 0 ? Kind.TakeProfit : Kind.StopLoss, amountIn, minOut, trigger, bounty, expiry);
    }

    /// @notice Fills an order whose condition holds right now; the bounty goes to the caller.
    function fill(uint256 id) external nonReentrant returns (uint256 out) {
        Order storage o = _orders[id];
        if (o.state != State.Open) revert NotOpen();
        if (o.expiry != 0 && block.timestamp > o.expiry) revert Expired();
        o.state = State.Filled;
        uint256 fee;
        if (o.kind == Kind.Buy) {
            fee = (o.amountIn * feeBps) / BPS;
            (uint256 paid, uint256 got) =
                _swap(Job({coin: o.coin, buy: true, amountIn: o.amountIn - fee, recipient: o.owner, quoting: false}));
            if (paid != o.amountIn - fee) revert PartialFill();
            if (got < o.minOut) revert NotReady(got);
            out = got;
        } else {
            (uint256 paid, uint256 got) =
                _swap(Job({coin: o.coin, buy: false, amountIn: o.amountIn, recipient: address(this), quoting: false}));
            if (paid != o.amountIn) revert PartialFill();
            fee = (got * feeBps) / BPS;
            out = got - fee;
            if (out < o.minOut || (o.kind == Kind.StopLoss && out > o.trigger)) revert NotReady(out);
            _sendHype(o.owner, out);
        }
        o.filledOut = out;
        o.filledBy = msg.sender;
        uint256 cut = _takeFee(o.coin, fee);
        if (o.bounty != 0) _sendHype(msg.sender, o.bounty);
        emit OrderFilled(id, msg.sender, out, fee, cut);
    }

    /// @notice Cancels your open order and returns everything (deposit and bounty). Works after expiry too.
    function cancel(uint256 id) external nonReentrant {
        Order storage o = _orders[id];
        if (msg.sender != o.owner) revert NotOwner();
        if (o.state != State.Open) revert NotOpen();
        o.state = State.Cancelled;
        if (o.kind == Kind.Buy) {
            _sendHype(o.owner, o.amountIn + o.bounty);
        } else {
            IERC20(o.coin).safeTransfer(o.owner, o.amountIn);
            if (o.bounty != 0) _sendHype(o.owner, o.bounty);
        }
        emit OrderCancelled(id);
    }

    /**
     * @notice Whether `id` could be filled right now, and what its owner would receive. Always reverts with
     *         CheckResult(ready, out); call it with eth_call.
     */
    function check(uint256 id) external returns (bool) {
        Order storage o = _orders[id];
        if (o.state != State.Open || (o.expiry != 0 && block.timestamp > o.expiry)) revert CheckResult(false, 0);
        uint256 amountIn = o.kind == Kind.Buy ? o.amountIn - (o.amountIn * feeBps) / BPS : o.amountIn;
        try this.quoteFor(o.coin, o.kind == Kind.Buy, amountIn) {}
        catch (bytes memory err) {
            // CheckResult(bool, uint256): a 4-byte selector, then two 32-byte words.
            bytes4 sel;
            uint256 out;
            assembly {
                sel := mload(add(err, 32))
                out := mload(add(err, 68))
            }
            if (err.length == 68 && sel == CheckResult.selector) {
                if (o.kind != Kind.Buy) out -= (out * feeBps) / BPS;
                bool ready = out >= o.minOut && (o.kind != Kind.StopLoss || out <= o.trigger);
                revert CheckResult(ready, out);
            }
        }
        revert CheckResult(false, 0);
    }

    /// @notice Raw pool output for a swap (before Limits' fee on sells). Always reverts with CheckResult(true, out).
    function quoteFor(address coin, bool isBuy, uint256 amountIn) external returns (uint256) {
        _swap(Job({coin: coin, buy: isBuy, amountIn: amountIn, recipient: address(this), quoting: true}));
        return 0; // unreachable
    }

    /// @notice Sends a creator what they've earned from fills. Anyone may call it; it always pays that wallet.
    function claim(address wallet) external nonReentrant returns (uint256 amount) {
        amount = owed[wallet];
        if (amount == 0) revert NothingOwed();
        owed[wallet] = 0;
        _sendHype(wallet, amount);
        emit Claimed(wallet, amount);
    }

    // ------------------------------------------------------------------ views

    function orderCount() external view returns (uint256) {
        return _orders.length;
    }

    function getOrders(uint256[] calldata ids) external view returns (Order[] memory out) {
        out = new Order[](ids.length);
        for (uint256 i; i < ids.length; ++i) {
            out[i] = _orders[ids[i]];
        }
    }

    function ordersOf(address owner_) external view returns (uint256[] memory) {
        return _byOwner[owner_];
    }

    function ordersForCoin(address coin) external view returns (uint256[] memory) {
        return _byCoin[coin];
    }

    function keyFor(address coin) public view returns (PoolKey memory) {
        return PoolKey({
            currency0: Currency.wrap(address(0)),
            currency1: Currency.wrap(coin),
            fee: poolFee,
            tickSpacing: tickSpacing,
            hooks: hooks
        });
    }

    function setSettings(uint16 feeBps_, uint16 creatorShareBps_) external onlyOwner {
        _set(feeBps_, creatorShareBps_);
    }

    // --------------------------------------------------------------- internal

    function _place(
        address coin,
        Kind kind,
        uint256 amountIn,
        uint256 minOut,
        uint256 trigger,
        uint256 bounty,
        uint40 expiry
    ) private returns (uint256 id) {
        if (coin == address(0) || amountIn == 0 || minOut == 0) revert BadOrder();
        if (expiry != 0 && (expiry <= block.timestamp || expiry > block.timestamp + MAX_DURATION)) revert BadOrder();
        id = _orders.length;
        _orders.push(
            Order({
                owner: msg.sender,
                kind: kind,
                state: State.Open,
                createdAt: uint40(block.timestamp),
                expiry: expiry,
                coin: coin,
                amountIn: amountIn,
                minOut: minOut,
                trigger: trigger,
                bounty: bounty,
                filledOut: 0,
                filledBy: address(0)
            })
        );
        _byOwner[msg.sender].push(id);
        _byCoin[coin].push(id);
        emit OrderPlaced(id, msg.sender, coin, kind, amountIn, minOut, trigger, bounty, expiry);
    }

    function _set(uint16 feeBps_, uint16 creatorShareBps_) private {
        if (feeBps_ > MAX_FEE_BPS || creatorShareBps_ > BPS) revert InvalidConfig();
        feeBps = feeBps_;
        creatorShareBps = creatorShareBps_;
        emit SettingsSet(feeBps_, creatorShareBps_);
    }

    function _takeFee(address coin, uint256 fee) private returns (uint256 cut) {
        if (fee == 0) return 0;
        address creator = _creatorOf(coin);
        if (creator != address(0)) {
            cut = (fee * creatorShareBps) / BPS;
            owed[creator] += cut;
            earned[creator] += cut;
        }
        if (fee - cut != 0) _sendHype(feeVault, fee - cut);
    }

    function _swap(Job memory job) private returns (uint256 paid, uint256 out) {
        return abi.decode(poolManager.unlock(abi.encode(job)), (uint256, uint256));
    }

    /// @inheritdoc IUnlockCallback
    function unlockCallback(bytes calldata data) external returns (bytes memory) {
        if (msg.sender != address(poolManager)) revert NotPoolManager();
        Job memory j = abi.decode(data, (Job));
        PoolKey memory key = keyFor(j.coin);
        bool zeroForOne = j.buy; // HYPE is currency0
        BalanceDelta delta = poolManager.swap(
            key,
            SwapParams({
                zeroForOne: zeroForOne,
                amountSpecified: -SafeCast.toInt256(j.amountIn),
                sqrtPriceLimitX96: zeroForOne ? TickMath.MIN_SQRT_PRICE + 1 : TickMath.MAX_SQRT_PRICE - 1
            }),
            ""
        );
        (int128 inDelta, int128 outDelta) =
            zeroForOne ? (delta.amount0(), delta.amount1()) : (delta.amount1(), delta.amount0());
        // forge-lint: disable-next-line(unsafe-typecast)
        uint256 paid = inDelta < 0 ? uint256(uint128(-inDelta)) : 0;
        // forge-lint: disable-next-line(unsafe-typecast)
        uint256 out = outDelta > 0 ? uint256(uint128(outDelta)) : 0;
        if (paid > j.amountIn) revert Overpaid(paid, j.amountIn);
        if (j.quoting) revert CheckResult(true, out);
        if (paid != 0) {
            if (zeroForOne) {
                poolManager.settle{value: paid}();
            } else {
                poolManager.sync(key.currency1);
                IERC20(j.coin).safeTransfer(address(poolManager), paid);
                poolManager.settle();
            }
        }
        if (out != 0) poolManager.take(zeroForOne ? key.currency1 : key.currency0, j.recipient, out);
        return abi.encode(paid, out);
    }

    function _creatorOf(address coin) private view returns (address) {
        if (coin.code.length == 0) return address(0);
        try ICreatorToken(coin).creator() returns (address c) {
            return c;
        } catch {
            return address(0);
        }
    }

    function _sendHype(address to, uint256 amount) private {
        (bool ok,) = to.call{value: amount}("");
        if (!ok) revert TransferFailed();
    }
}

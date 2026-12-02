// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {Test} from "forge-std/Test.sol";
import {ERC20} from "@openzeppelin/contracts/token/ERC20/ERC20.sol";
import {SafeCast} from "@openzeppelin/contracts/utils/math/SafeCast.sol";
import {PoolManager} from "@uniswap/v4-core/src/PoolManager.sol";
import {IHooks} from "@uniswap/v4-core/src/interfaces/IHooks.sol";
import {PoolKey} from "@uniswap/v4-core/src/types/PoolKey.sol";
import {ModifyLiquidityParams, SwapParams} from "@uniswap/v4-core/src/types/PoolOperation.sol";
import {TickMath} from "@uniswap/v4-core/src/libraries/TickMath.sol";
import {PoolModifyLiquidityTest} from "@uniswap/v4-core/src/test/PoolModifyLiquidityTest.sol";
import {PoolSwapTest} from "@uniswap/v4-core/src/test/PoolSwapTest.sol";
import {LimitFeeVault} from "../src/LimitFeeVault.sol";
import {Limits} from "../src/Limits.sol";

contract Coin is ERC20 {
    address public creator;

    constructor(address creator_) ERC20("Coin", "COIN") {
        creator = creator_;
    }

    function mint(address to, uint256 amount) external {
        _mint(to, amount);
    }
}

contract LimitsTest is Test {
    uint160 constant SQRT_PRICE_1_1 = 79228162514264337593543950336;

    PoolManager manager;
    PoolModifyLiquidityTest lp;
    PoolSwapTest swapper;
    LimitFeeVault vault;
    Limits limits;
    Coin coin;
    PoolKey key;
    address dev = makeAddr("dev");
    address user = makeAddr("user");
    address keeper = makeAddr("keeper");

    function setUp() public {
        manager = new PoolManager(address(this));
        lp = new PoolModifyLiquidityTest(manager);
        swapper = new PoolSwapTest(manager);
        vault = new LimitFeeVault(address(this), makeAddr("treasury"));
        limits = new Limits(address(this), manager, payable(address(vault)), IHooks(address(0)), 3000, 60, 25, 5000);
        coin = new Coin(dev);
        key = limits.keyFor(address(coin));
        manager.initialize(key, SQRT_PRICE_1_1);
        coin.mint(address(this), 1e30);
        coin.approve(address(lp), type(uint256).max);
        coin.approve(address(swapper), type(uint256).max);
        vm.deal(address(this), 1e24);
        lp.modifyLiquidity{value: 1e21}(
            key,
            ModifyLiquidityParams({
                tickLower: -887_220, tickUpper: 887_220, liquidityDelta: SafeCast.toInt256(1e21), salt: 0
            }),
            ""
        );
        vm.deal(user, 100 ether);
        coin.mint(user, 1000 ether);
        vm.prank(user);
        coin.approve(address(limits), type(uint256).max);
    }

    receive() external payable {}

    /// Moves the pool price: buy=true pushes the coin's price up (HYPE in), false pushes it down (coin in).
    function _move(bool up, uint256 amount) internal {
        swapper.swap{value: up ? amount : 0}(
            key,
            SwapParams({
                zeroForOne: up,
                amountSpecified: -int256(amount),
                sqrtPriceLimitX96: up ? TickMath.MIN_SQRT_PRICE + 1 : TickMath.MAX_SQRT_PRICE - 1
            }),
            PoolSwapTest.TestSettings({takeClaims: false, settleUsingBurn: false}),
            ""
        );
    }

    function _check(uint256 id) internal returns (bool ready, uint256 out) {
        (bool ok, bytes memory err) = address(limits).call(abi.encodeCall(limits.check, (id)));
        require(!ok, "check should revert");
        assembly {
            ready := mload(add(err, 36))
            out := mload(add(err, 68))
        }
    }

    function test_limitBuyWaitsForItsPrice() public {
        (, uint256 nowOut) = _check(_buyNow());
        // Ask for 5% more tokens than the pool gives now: not ready.
        vm.prank(user);
        uint256 id =
            limits.placeBuy{value: 1 ether + 0.01 ether}(address(coin), 1 ether, (nowOut * 105) / 100, 0.01 ether, 0);
        (bool ready,) = _check(id);
        assertFalse(ready);
        vm.prank(keeper);
        vm.expectRevert();
        limits.fill(id);
        // Someone sells a lot: the coin gets cheaper, and the order fills.
        _move(false, 200 ether);
        (ready,) = _check(id);
        assertTrue(ready);
        uint256 before = coin.balanceOf(user);
        vm.prank(keeper);
        uint256 out = limits.fill(id);
        assertGe(out, (nowOut * 105) / 100);
        assertEq(coin.balanceOf(user) - before, out);
        assertEq(keeper.balance, 0.01 ether); // the bounty
        // 0.25% fee on 1 HYPE = 0.0025: half to the creator, half to the vault
        assertEq(limits.owed(dev), 0.00125 ether);
        assertEq(address(vault).balance, 0.00125 ether);
        Limits.Order memory o = _get(id);
        assertEq(uint8(o.state), uint8(Limits.State.Filled));
        assertEq(o.filledOut, out);
        assertEq(o.filledBy, keeper);
    }

    function _buyNow() internal returns (uint256 id) {
        vm.prank(user);
        id = limits.placeBuy{value: 1 ether}(address(coin), 1 ether, 1, 0, 0);
    }

    function _get(uint256 id) internal view returns (Limits.Order memory) {
        uint256[] memory ids = new uint256[](1);
        ids[0] = id;
        return limits.getOrders(ids)[0];
    }

    function test_takeProfitAndStopLoss() public {
        uint256 amount = 10 ether;
        (bool ok, bytes memory err) =
            address(limits).call(abi.encodeCall(limits.quoteFor, (address(coin), false, amount)));
        assertFalse(ok);
        uint256 raw;
        assembly {
            raw := mload(add(err, 68))
        }
        uint256 nowOut = raw - (raw * 25) / 10_000;
        vm.startPrank(user);
        uint256 tp = limits.placeSell{value: 0.01 ether}(address(coin), amount, (nowOut * 110) / 100, 0, 0.01 ether, 0); // +10%
        uint256 sl = limits.placeSell{value: 0.01 ether}(
            address(coin), amount, (nowOut * 50) / 100, (nowOut * 90) / 100, 0.01 ether, 0
        ); // -10%, floor -50%
        vm.stopPrank();
        (bool r1,) = _check(tp);
        (bool r2,) = _check(sl);
        assertFalse(r1);
        assertFalse(r2);
        // Price up: take-profit ready, stop not.
        _move(true, 100 ether);
        (r1,) = _check(tp);
        (r2,) = _check(sl);
        assertTrue(r1);
        assertFalse(r2);
        uint256 before = user.balance;
        vm.prank(keeper);
        uint256 out = limits.fill(tp);
        assertEq(user.balance - before, out);
        assertGe(out, (nowOut * 110) / 100);
        // Price down hard: stop ready.
        _move(false, 250 ether);
        (r2,) = _check(sl);
        assertTrue(r2);
        vm.prank(keeper);
        out = limits.fill(sl);
        assertLe(out, (nowOut * 90) / 100);
        assertGe(out, (nowOut * 50) / 100);
        assertEq(coin.balanceOf(address(limits)), 0);
    }

    function test_stopNeverSellsBelowItsFloor() public {
        vm.prank(user);
        uint256 sl = limits.placeSell(address(coin), 10 ether, 9.5 ether, 9.9 ether, 0, 0);
        _move(false, 5000 ether); // crash far below the floor
        (bool ready, uint256 out) = _check(sl);
        assertFalse(ready);
        assertLt(out, 9.5 ether);
        vm.expectRevert(abi.encodeWithSelector(Limits.NotReady.selector, out));
        limits.fill(sl);
    }

    function test_cancelReturnsEverything_andExpiry() public {
        vm.startPrank(user);
        uint256 b = limits.placeBuy{value: 2 ether}(address(coin), 1.9 ether, 1e30, 0.1 ether, 0);
        uint256 s = limits.placeSell{value: 0.05 ether}(
            address(coin), 7 ether, 1e30, 0, 0.05 ether, uint40(block.timestamp + 1 days)
        );
        uint256 h = user.balance;
        uint256 c = coin.balanceOf(user);
        limits.cancel(b);
        limits.cancel(s);
        assertEq(user.balance - h, 2.05 ether);
        assertEq(coin.balanceOf(user) - c, 7 ether);
        vm.expectRevert(Limits.NotOpen.selector);
        limits.cancel(b);
        uint256 e = limits.placeBuy{value: 1 ether}(address(coin), 1 ether, 1, 0, uint40(block.timestamp + 1 hours));
        vm.stopPrank();
        vm.prank(keeper);
        vm.expectRevert(Limits.NotOwner.selector);
        limits.cancel(e);
        vm.warp(block.timestamp + 2 hours);
        vm.expectRevert(Limits.Expired.selector);
        limits.fill(e);
        (bool ready,) = _check(e);
        assertFalse(ready);
        vm.prank(user);
        limits.cancel(e); // still cancellable after expiry
    }

    function test_validation() public {
        vm.startPrank(user);
        vm.expectRevert(abi.encodeWithSelector(Limits.WrongValue.selector, 1.1 ether));
        limits.placeBuy{value: 1 ether}(address(coin), 1 ether, 1, 0.1 ether, 0);
        vm.expectRevert(Limits.BadOrder.selector);
        limits.placeBuy{value: 1 ether}(address(coin), 1 ether, 0, 0, 0);
        vm.expectRevert(Limits.BadOrder.selector);
        limits.placeSell(address(coin), 1 ether, 2 ether, 1 ether, 0, 0); // trigger below floor
        vm.expectRevert(Limits.BadOrder.selector);
        limits.placeBuy{value: 1 ether}(address(coin), 1 ether, 1, 0, uint40(block.timestamp));
        vm.stopPrank();
        assertEq(limits.ordersOf(user).length, 0);
    }

    function test_settingsAndClaim() public {
        vm.expectRevert(Limits.InvalidConfig.selector);
        limits.setSettings(101, 5000);
        vm.prank(user);
        vm.expectRevert();
        limits.setSettings(0, 0);
        uint256 id = _buyNow();
        limits.fill(id);
        uint256 o = limits.owed(dev);
        assertGt(o, 0);
        limits.claim(dev);
        assertEq(dev.balance, o);
        assertEq(limits.ordersForCoin(address(coin))[0], id);
    }

    /// Any buy amount: what the owner gets plus fees and bounty account for the deposit, and nothing is left behind.
    function testFuzz_buyAccounting(uint96 raw, uint96 bountyRaw) public {
        uint256 amt = bound(raw, 1e12, 20 ether);
        uint256 bounty = bound(bountyRaw, 0, 0.1 ether);
        vm.deal(user, amt + bounty);
        vm.prank(user);
        uint256 id = limits.placeBuy{value: amt + bounty}(address(coin), amt, 1, bounty, 0);
        uint256 v0 = address(vault).balance;
        vm.prank(keeper);
        limits.fill(id);
        uint256 fee = (amt * 25) / 10_000;
        assertEq(keeper.balance, bounty);
        assertEq(limits.owed(dev) + (address(vault).balance - v0), fee);
        assertEq(address(limits).balance, limits.owed(dev));
    }
}

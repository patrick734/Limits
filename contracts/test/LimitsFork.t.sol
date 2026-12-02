// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {Test} from "forge-std/Test.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {IPoolManager} from "@uniswap/v4-core/src/interfaces/IPoolManager.sol";
import {IHooks} from "@uniswap/v4-core/src/interfaces/IHooks.sol";
import {LimitFeeVault} from "../src/LimitFeeVault.sol";
import {Limits} from "../src/Limits.sol";

/// Orders against a live Montra pool on a fork of Elysium. Skipped unless ELYSIUM_RPC_URL is set.
///   ELYSIUM_RPC_URL=https://rpc.elysium.kinetiq.xyz forge test --match-contract LimitsFork -vv
contract LimitsForkTest is Test {
    address constant ROOM = 0x431387f7f22370553B15cC561cD325CFd0b70ac1;

    function setUp() public {
        string memory url = vm.envOr("ELYSIUM_RPC_URL", string(""));
        if (bytes(url).length == 0) vm.skip(true);
        vm.createSelectFork(url);
    }

    function _check(Limits l, uint256 id) internal returns (bool ready, uint256 out) {
        (bool ok, bytes memory err) = address(l).call(abi.encodeCall(l.check, (id)));
        require(!ok, "check should revert");
        assembly {
            ready := mload(add(err, 36))
            out := mload(add(err, 68))
        }
    }

    function test_ordersOnARealPool() public {
        LimitFeeVault vault = new LimitFeeVault(address(this), address(this));
        Limits l = new Limits(
            address(this),
            IPoolManager(0xE2e105d3F7209A9DA11f83cCf3E7398a753823F1),
            payable(address(vault)),
            IHooks(0x6b1216A40B65c83e9c9e18a562C446697B8cf8EC),
            8388608,
            200,
            25,
            5000
        );
        address user = makeAddr("user");
        address keeper = makeAddr("keeper");
        vm.deal(user, 3 ether);
        // A buy that's ready now (asks for 1 token) and one that isn't (asks for far more than 1 HYPE buys).
        vm.startPrank(user);
        uint256 ready = l.placeBuy{value: 1.01 ether}(ROOM, 1 ether, 1, 0.01 ether, 0);
        uint256 waiting = l.placeBuy{value: 1 ether}(ROOM, 1 ether, 1e30, 0, 0);
        vm.stopPrank();
        (bool r1, uint256 o1) = _check(l, ready);
        (bool r2,) = _check(l, waiting);
        assertTrue(r1);
        assertFalse(r2);
        vm.prank(keeper);
        uint256 got = l.fill(ready);
        assertEq(got, o1);
        assertEq(IERC20(ROOM).balanceOf(user), got);
        assertEq(keeper.balance, 0.01 ether);
        emit log_named_decimal_uint("ROOM bought by the limit order", got, 18);
        // A take-profit with the tokens just bought, ready at once (target 1 wei): sells them back.
        vm.startPrank(user);
        IERC20(ROOM).approve(address(l), got);
        uint256 tp = l.placeSell(ROOM, got, 1, 0, 0, 0);
        vm.stopPrank();
        uint256 h = user.balance;
        l.fill(tp);
        emit log_named_decimal_uint("HYPE back from the take-profit", user.balance - h, 18);
        vm.prank(user);
        l.cancel(waiting);
        assertEq(IERC20(ROOM).balanceOf(address(l)), 0);
    }
}

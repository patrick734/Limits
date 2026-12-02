# Limits ($LIMIT)

Limit buys, take-profits and stop-losses for any coin launched on Montra on **Elysium mainnet** (chain 99901). Orders
wait in the Limits contract with a small HYPE bounty. Once the price gets there, anyone can fill an order through the
coin's own Uniswap v4 pool and collect the bounty, and the owner always receives at least the amount they set.

| Folder | What's in it |
|---|---|
| `contracts/` | Foundry: `Limits`, `LimitFeeVault`, tests (incl. a fuzz test and a fork test on a live Montra pool), deploy and verify scripts |
| `web/` | Next.js site: order form on every coin (targets set as % from the live price), ready-to-fill board, open orders, my orders, creator earnings, docs |
| `brand/` | Token image, X profile picture and banner |

## The contract

- **Orders.**
  - `placeBuy(coin, amountIn, minOut, bounty, expiry)`: send `amountIn + bounty` in HYPE; `minOut` is the least
    number of tokens you accept.
  - `placeSell(coin, amountIn, minOut, trigger, bounty, expiry)`: approve the tokens first and send `bounty` in HYPE.
    `trigger == 0` is a take-profit (fills once you'd get at least `minOut` HYPE). `trigger > 0` is a stop-loss: it
    fills once you'd get `trigger` HYPE or less, but never less than `minOut` (its floor).
  - `expiry` is a unix time up to 365 days ahead, or 0 for none. Fee-on-transfer tokens are refused.
- **Filling.** `fill(id)` can be called by anyone. It swaps through the coin's Montra pool (HYPE is currency0, Montra's
  hook, dynamic fee, tick spacing 200) all at once. It reverts with `NotReady(out)` unless the order's conditions hold,
  and with `PartialFill` if the pool can't take the whole order. The filler is paid the bounty.
- **Checking.** `check(id)` reverts with `CheckResult(ready, out)` (use `eth_call`); `quoteFor(coin, isBuy, amountIn)`
  reverts with the raw pool output the same way.
- **Cancelling.** Only the owner can `cancel(id)`, which refunds the deposit and the bounty, including after expiry.
- **The fee.** `feeBps` (0.25% at launch, capped at 1%) is taken in HYPE only when an order fills: from the input on a
  buy, from the output on a sell.
  - `creatorShareBps` of it (50% at launch) is credited to the coin's `creator()`, and the rest goes to the fee vault.
  - Creators `claim` whenever they like, and anyone can trigger a claim, which always pays the creator.
- **Reading.** `orderCount`, `getOrders(ids)`, `ordersOf(owner)` and `ordersForCoin(coin)`; events `OrderPlaced`,
  `OrderFilled` and `OrderCancelled`.
- **Owner:** can change the fee within its cap and the creator share, nothing else. It can't touch open orders,
  deposits or earnings.

## Tests

```bash
cd contracts && npm install && forge test        # 7 tests incl. a fuzz test on buy accounting
ELYSIUM_RPC_URL=https://rpc.elysium.kinetiq.xyz forge test --match-contract LimitsFork -vv   # real $ROOM pool
cd ../web && npm install && npm run typecheck && npm run build
```

The site was also tested end to end on a fork of Elysium with $ROOM, using a browser wallet:
- placing a limit buy at −5%, a take-profit at +10%, a stop-loss at −10% and a far limit buy at −30%;
- a 100 HYPE buy by someone else made the take-profit ready; a second wallet filled it from the home page's "Ready to
  fill" board and received the bounty, and the owner received 10.85 HYPE (its minimum was 1.28);
- selling the price down made the limit buy and the stop-loss ready. Both were filled from the board: the buy got
  22.37M tokens (minimum 20.66M), and the stop sold for 0.264 HYPE (trigger 0.2676, floor 0.2408);
- the owner cancelled the far buy from "My orders" and was refunded;
- the coin's creator had fee earnings to claim;
- no page errors, and no horizontal overflow on a phone.

Montra's hook only accepts swaps that complete in full. A sell bigger than the HYPE left in a pool above its launch
price can't fill, so the order waits and the site says the pool can't take it whole. The owner can cancel and place
smaller orders.

## Launch runbook

1. **Deploy** from a fresh wallet: `forge script script/Deploy.s.sol --rpc-url https://rpc.elysium.kinetiq.xyz --broadcast --account <keystore>`.
   Optional env: `OWNER`, `TREASURY`, `FEE_BPS`, `CREATOR_SHARE_BPS`. The pool settings default to Montra's.
2. **Verify**: `OWNER=0x… ./script/verify.sh <vault> <limits>`.
3. **Fill in `web/src/config/site.ts`** (`limits`, `feeVault`, `deployBlock`) and put the site on Vercel (root `web`).
4. **Before launching $LIMIT**: `python3 tools/launch-check.py bots` from the Flip repo; afterwards its `report` command.
5. **After $LIMIT launches**: set `addresses.token`. Its own order page is then `/coin/<token>`.

"use client";

import { useAccount, useReadContract } from "wagmi";
import { IS_LIVE, SITE } from "@/config/site";
import { lastIds, limits } from "@/lib/coins";
import { STATE, useChecks, useOrders } from "@/lib/orders";
import { ClaimBox } from "./claim-box";
import { OrderList } from "./order-list";
import { Section } from "./ui";

/** Open orders that could be filled right now, out of the latest `boardSize`. Filling one pays its bounty. */
export function ReadyBoard({ index }: { index: string }) {
  const count = useReadContract({ ...limits, functionName: "orderCount", query: { enabled: IS_LIVE, refetchInterval: 12_000 } }).data as bigint | undefined;
  const { orders, isLoading } = useOrders(lastIds(count, SITE.boardSize));
  const now = Math.floor(Date.now() / 1000);
  const open = orders.filter((o) => o.state === STATE.Open && (!o.expiry || o.expiry > now));
  const checks = useChecks(open);
  const ready = open.filter((o) => checks.data?.[String(o.id)]?.ready);
  const waiting = open.filter((o) => !checks.data?.[String(o.id)]?.ready);
  return (
    <>
      <Section id="ready" index={index} title="Ready to fill" right={<span className="num text-[11.5px] text-muted">{ready.length} ready · anyone can fill for the bounty</span>}>
        <OrderList
          orders={ready}
          showCoin
          empty={!IS_LIVE ? "Orders appear here once Limits is live." : isLoading || checks.isLoading ? "Checking prices…" : "Nothing is ready right now. Orders move here the moment their price is reached."}
        />
      </Section>
      <Section id="open" index={String(Number(index) + 1).padStart(2, "0")} title="Waiting for their price" right={<span className="num text-[11.5px] text-muted">{waiting.length} open</span>}>
        <OrderList orders={waiting} showCoin empty={IS_LIVE ? "No open orders yet." : "Orders appear here once Limits is live."} />
      </Section>
    </>
  );
}

/** The connected wallet's orders, newest first, plus its creator earnings. */
export function MyOrders({ index }: { index: string }) {
  const { address } = useAccount();
  const ids = useReadContract({ ...limits, functionName: "ordersOf", args: [address!], query: { enabled: IS_LIVE && !!address, refetchInterval: 12_000 } }).data as
    | readonly bigint[]
    | undefined;
  const { orders } = useOrders([...(ids ?? [])].reverse().slice(0, SITE.boardSize));
  return (
    <Section id="mine" index={index} title="My orders">
      {!address ? (
        <p className="text-[13px] text-muted">Connect your wallet to see your orders.</p>
      ) : (
        <div className="grid gap-5 lg:grid-cols-[1fr_320px]">
          <OrderList orders={orders} showCoin empty="You haven't placed any orders yet. Open a coin to place one." />
          <div>
            <span className="label">If you launched a coin: your share of Limits&apos; fee on its orders</span>
            <div className="mt-3">
              <ClaimBox creator={address} mine />
            </div>
          </div>
        </div>
      )}
    </Section>
  );
}

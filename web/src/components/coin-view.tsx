"use client";

import type { Address } from "viem";
import { useAccount, useReadContract } from "wagmi";
import { IS_LIVE, SITE } from "@/config/site";
import { limits, useCoin, useNames } from "@/lib/coins";
import { explorerAddress } from "@/lib/chain";
import { short } from "@/lib/format";
import { STATE, useOrders } from "@/lib/orders";
import { ClaimBox } from "./claim-box";
import { CoinArt } from "./coin-art";
import { OrderList } from "./order-list";
import { PlaceOrder } from "./place-order";
import { Stat } from "./ui";

/** A coin's page: place orders on it, and see its open and past orders. */
export function CoinView({ coin }: { coin: Address }) {
  const { address } = useAccount();
  const c = useCoin(coin);
  const ids = useReadContract({ ...limits, functionName: "ordersForCoin", args: [coin], query: { enabled: IS_LIVE, refetchInterval: 12_000 } }).data as readonly bigint[] | undefined;
  const { orders, refetch } = useOrders([...(ids ?? [])].reverse().slice(0, SITE.boardSize));
  const open = orders.filter((o) => o.state === STATE.Open);
  const done = orders.filter((o) => o.state !== STATE.Open);
  const creatorName = useNames(c.creator ? [c.creator] : [])(c.creator ?? "");
  const mine = !!address && !!c.creator && address.toLowerCase() === c.creator.toLowerCase();
  const sym = c.symbol ? `$${c.symbol}` : "this coin";
  return (
    <div className="space-y-4">
      <div className="panel p-4 sm:p-5">
        <div className="flex flex-wrap items-center gap-4">
          <CoinArt src={c.image} symbol={c.symbol} size={72} />
          <div className="min-w-0 flex-1">
            <span className="label">Orders</span>
            <h1 className="mt-1 break-words text-[24px] font-semibold tracking-tight sm:text-[32px]">
              {c.name ?? "…"} <span className="text-gold">{c.symbol ? `$${c.symbol}` : ""}</span>
            </h1>
            {c.description && <p className="mt-1 line-clamp-2 text-[13.5px] leading-relaxed text-soft">{c.description}</p>}
          </div>
        </div>
        <div className="mt-4 grid grid-cols-2 gap-2.5 sm:grid-cols-3">
          <Stat label="Open orders" accent="gold" value={String(open.length)} sub={`${ids?.length ?? 0} placed in all`} />
          <Stat label="Creator" value={c.creator ? (creatorName ?? short(c.creator)) : c.loading ? "…" : "none"} sub={c.creator ? "earns a share of the fee on fills" : "this coin names no creator"} />
          <Stat label="Coin" accent="sea" value={short(coin)} sub={<a href={explorerAddress(coin)} target="_blank" rel="noreferrer" className="hover:text-sea">explorer ↗</a>} />
        </div>
      </div>
      <div className="grid gap-4 lg:grid-cols-[1fr_400px]">
        <div className="space-y-4">
          <div className="panel p-4 sm:p-5">
            <span className="label">Open orders on {sym}</span>
            <div className="mt-3">
              <OrderList orders={open} symbol={c.symbol} decimals={c.decimals ?? 18} empty="No open orders on this coin yet. Place the first one." />
            </div>
          </div>
          {done.length > 0 && (
            <div className="panel p-4 sm:p-5">
              <span className="label">Filled and cancelled</span>
              <div className="mt-3">
                <OrderList orders={done} symbol={c.symbol} decimals={c.decimals ?? 18} empty="" />
              </div>
            </div>
          )}
        </div>
        <div className="space-y-4">
          <div className="panel p-4 sm:p-5">
            <PlaceOrder coin={coin} symbol={c.symbol} decimals={c.decimals ?? 18} onDone={refetch} />
          </div>
          {c.creator && (
            <div className="panel p-4 sm:p-5">
              <span className="label">{mine ? "Your earnings from this coin's orders" : "The creator's earnings"}</span>
              <div className="mt-3">
                <ClaimBox creator={c.creator} mine={mine} />
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

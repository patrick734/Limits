"use client";

import { useQueryClient } from "@tanstack/react-query";
import Link from "next/link";
import { useState } from "react";
import { useAccount, usePublicClient, useWriteContract } from "wagmi";
import { ELYSIUM } from "@/config/site";
import { limits, useNames, useTickers } from "@/lib/coins";
import { explorerAddress, explorerTx } from "@/lib/chain";
import { amount as fmt, short } from "@/lib/format";
import { confirmed, explain, useNow, useReadyWallet } from "@/lib/hooks";
import { KIND, KIND_LABEL, STATE, useChecks, type Order } from "@/lib/orders";

const STATE_LABEL = ["", "Open", "Filled", "Cancelled"];

function left(expiry: number, now: number) {
  if (!expiry) return "no expiry";
  const s = expiry - now;
  if (s <= 0) return "expired";
  if (s < 3600) return `${Math.ceil(s / 60)}m left`;
  if (s < 86_400) return `${Math.floor(s / 3600)}h left`;
  return `${Math.floor(s / 86_400)}d ${Math.floor((s % 86_400) / 3600)}h left`;
}

/** A list of orders: what each wants, whether it can be filled right now, and Fill (anyone) / Cancel (owner). */
export function OrderList({
  orders,
  symbol,
  decimals = 18,
  showCoin = false,
  empty,
}: {
  orders: readonly Order[];
  symbol?: string;
  decimals?: number;
  showCoin?: boolean;
  empty: string;
}) {
  const qc = useQueryClient();
  const pc = usePublicClient({ chainId: ELYSIUM.id });
  const { address } = useAccount();
  const { ensure } = useReadyWallet();
  const { writeContractAsync } = useWriteContract();
  const now = useNow();
  const checks = useChecks(orders).data ?? {};
  const tickers = useTickers(showCoin ? orders.map((o) => o.coin) : []);
  const names = useNames(orders.map((o) => o.owner));
  const [busy, setBusy] = useState<string | null>(null);
  const [msg, setMsg] = useState<{
    id: string;
    text: string;
    tx?: string;
  } | null>(null);

  const act = async (o: Order, fn: "fill" | "cancel") => {
    const id = String(o.id);
    setMsg(null);
    try {
      setBusy(id);
      await ensure();
      const hash = await writeContractAsync({
        ...limits,
        functionName: fn,
        args: [o.id],
      });
      await confirmed(pc!, hash);
      setMsg({
        id,
        text:
          fn === "fill"
            ? `Filled. The ${fmt(o.bounty)} HYPE bounty is in your wallet.`
            : "Cancelled. Everything you put in was sent back.",
        tx: hash,
      });
      await qc.invalidateQueries();
    } catch (e) {
      setMsg({ id, text: explain(e) });
    } finally {
      setBusy(null);
    }
  };

  // Shown below the list, not in the row: a filled or cancelled order can leave the list as soon as it confirms.
  const note = msg && (
    <p className="num mt-2 text-[12px] text-soft">
      #{msg.id}: {msg.text}{" "}
      {msg.tx && (
        <a
          href={explorerTx(msg.tx)}
          target="_blank"
          rel="noreferrer"
          className="text-sea hover:underline"
        >
          tx ↗
        </a>
      )}
    </p>
  );
  if (orders.length === 0)
    return (
      <div>
        {empty && <p className="text-[13px] text-muted">{empty}</p>}
        {note}
      </div>
    );
  return (
    <div>
      <div className="divide-y divide-line border-y border-line">
        {orders.map((o) => {
          const id = String(o.id);
          const c = checks[id];
          const isBuy = o.kind === KIND.Buy;
          const open = o.state === STATE.Open;
          const expired = !!o.expiry && o.expiry <= now;
          const mine =
            !!address && address.toLowerCase() === o.owner.toLowerCase();
          const ready = open && !expired && !!c?.ready;
          const tick =
            (showCoin ? tickers(o.coin) : symbol ? `$${symbol}` : undefined) ??
            "tokens";
          const unit = isBuy ? tick : "HYPE";
          const dec = isBuy ? decimals : 18;
          return (
            <div
              key={id}
              data-order={id}
              className="num grid gap-2 py-3 text-[12.5px] sm:grid-cols-[1.1fr_1.7fr_1fr_auto] sm:items-center"
            >
              <div>
                <div className="flex items-center gap-2">
                  <span
                    className={`font-semibold ${isBuy ? "text-gold" : o.kind === KIND.TakeProfit ? "text-sea" : "text-amber"}`}
                  >
                    {KIND_LABEL[o.kind]}
                  </span>
                  <span className="text-dim">#{id}</span>
                </div>
                <div className="text-[11.5px] text-muted">
                  {showCoin && (
                    <>
                      <Link
                        href={`/coin/${o.coin}`}
                        className="text-soft hover:text-sea"
                      >
                        {tickers(o.coin) ?? short(o.coin)}
                      </Link>
                      {" · "}
                    </>
                  )}
                  by{" "}
                  <a
                    href={explorerAddress(o.owner)}
                    target="_blank"
                    rel="noreferrer"
                    className="hover:text-sea"
                  >
                    {mine ? "you" : (names(o.owner) ?? short(o.owner))}
                  </a>
                </div>
              </div>
              <div className="text-soft">
                {isBuy
                  ? `${fmt(o.amountIn)} HYPE →`
                  : `${fmt(o.amountIn, decimals)} ${tick} →`}{" "}
                {o.kind === KIND.StopLoss ? (
                  <>
                    once ≤ {fmt(o.trigger)} HYPE{" "}
                    <span className="text-muted">(floor {fmt(o.minOut)})</span>
                  </>
                ) : (
                  <>
                    at least {fmt(o.minOut, dec)} {unit}
                  </>
                )}
                <div className="text-[11.5px] text-muted">
                  {o.state === STATE.Filled
                    ? `got ${fmt(o.filledOut, dec)} ${unit}`
                    : open && c
                      ? c.out === 0n
                        ? "the pool can't take the whole order right now"
                        : `right now: ${fmt(c.out, dec)} ${unit}`
                      : ""}
                </div>
              </div>
              <div className="text-[11.5px] text-muted">
                <div
                  className={
                    ready
                      ? "text-gold"
                      : o.state === STATE.Filled
                        ? "text-sea"
                        : ""
                  }
                >
                  {open
                    ? expired
                      ? "Expired"
                      : ready
                        ? "Ready to fill"
                        : "Waiting"
                    : STATE_LABEL[o.state]}
                </div>
                <div>
                  {fmt(o.bounty)} HYPE bounty
                  {open ? ` · ${left(o.expiry, now)}` : ""}
                </div>
              </div>
              <div className="flex gap-1.5 sm:justify-end">
                {ready && (
                  <button
                    onClick={() => void act(o, "fill")}
                    disabled={!!busy}
                    className="btn btn-gold h-9 px-3 text-[11px]"
                  >
                    {busy === id ? "Filling…" : `Fill · earn ${fmt(o.bounty)}`}
                  </button>
                )}
                {open && mine && (
                  <button
                    onClick={() => void act(o, "cancel")}
                    disabled={!!busy}
                    className="btn h-9 px-3 text-[11px]"
                  >
                    {busy === id ? "…" : "Cancel"}
                  </button>
                )}
              </div>
            </div>
          );
        })}
      </div>
      {note}
    </div>
  );
}

"use client";

import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { formatUnits, parseEther, parseUnits, type Address } from "viem";
import { useAccount, useBalance, usePublicClient, useReadContract, useWriteContract } from "wagmi";
import { ELYSIUM, IS_LIVE, SITE } from "@/config/site";
import { erc20Abi } from "@/lib/abis";
import { limits } from "@/lib/coins";
import { explorerTx } from "@/lib/chain";
import { amount as fmt } from "@/lib/format";
import { confirmed, explain, useReadyWallet } from "@/lib/hooks";
import { poolQuote, scale, useDebounced } from "@/lib/orders";

const chip = (on: boolean) => `chip ${on ? "border-gold/60 text-gold" : "text-muted"}`;
type Tab = "buy" | "tp" | "sl";

/** Place a limit buy, a take-profit or a stop-loss on a coin, with targets set relative to the live price. */
export function PlaceOrder({ coin, symbol, decimals = 18, onDone }: { coin: Address; symbol?: string; decimals?: number; onDone?: () => unknown }) {
  const qc = useQueryClient();
  const pc = usePublicClient({ chainId: ELYSIUM.id });
  const { address } = useAccount();
  const { ensure } = useReadyWallet();
  const { writeContractAsync } = useWriteContract();
  const [tab, setTab] = useState<Tab>("buy");
  const [amt, setAmt] = useState<string>(SITE.buyAmounts[0]);
  const [pct, setPct] = useState<number>(SITE.buyDips[1]);
  const [floor, setFloor] = useState<number>(SITE.stopFloors[1]);
  const [bounty, setBounty] = useState<string>(SITE.bounties[1]);
  const [days, setDays] = useState<number>(SITE.expiries[1]);
  const [busy, setBusy] = useState<string | null>(null);
  const [msg, setMsg] = useState<{ text: string; tx?: string } | null>(null);
  const sym = symbol ?? "tokens";
  const isBuy = tab === "buy";
  const feeBps = (useReadContract({ ...limits, functionName: "feeBps", query: { enabled: IS_LIVE } }).data as number | undefined) ?? 0;
  const hype = useBalance({ address, chainId: ELYSIUM.id, query: { enabled: !!address, refetchInterval: 10_000 } }).data?.value;
  const held = useReadContract({ address: coin, abi: erc20Abi, functionName: "balanceOf", args: [address!], chainId: ELYSIUM.id, query: { enabled: !!address, refetchInterval: 10_000 } })
    .data as bigint | undefined;

  let amountIn = 0n;
  try {
    amountIn = amt ? (isBuy ? parseEther(amt) : parseUnits(amt, decimals)) : 0n;
  } catch {
    amountIn = 0n;
  }
  let bountyWei = 0n;
  try {
    bountyWei = bounty ? parseEther(bounty) : 0n;
  } catch {
    bountyWei = 0n;
  }
  const debounced = useDebounced(amountIn);
  // What this order would get if filled right now (after Limits' fee).
  const now = useQuery({
    queryKey: ["now", coin, isBuy, String(debounced)],
    enabled: IS_LIVE && !!pc && debounced > 0n,
    refetchInterval: 10_000,
    retry: false,
    queryFn: async () => {
      const inAfterFee = isBuy ? debounced - (debounced * BigInt(feeBps)) / 10_000n : debounced;
      const raw = await poolQuote(pc!, coin, isBuy, inAfterFee);
      return isBuy ? raw : raw - (raw * BigInt(feeBps)) / 10_000n;
    },
  });
  const nowOut = now.data;
  // Buy: a price `pct`% lower means `1/(1-pct)` times the tokens. Take-profit: `pct`% more HYPE. Stop: `pct`% less.
  const minOut =
    nowOut == null ? undefined : tab === "buy" ? (nowOut * 10_000n) / BigInt(Math.round((100 - pct) * 100)) : tab === "tp" ? scale(nowOut, pct) : scale(scale(nowOut, -pct), -floor);
  const trigger = tab === "sl" && nowOut != null ? scale(nowOut, -pct) : 0n;
  const need = isBuy ? amountIn + bountyWei : bountyWei;
  const tooMuch = (hype != null && need > hype) || (!isBuy && held != null && amountIn > held);
  const picks = tab === "buy" ? SITE.buyDips : tab === "tp" ? SITE.takeProfits : SITE.stopDrops;

  const switchTab = (t: Tab) => {
    setTab(t);
    setMsg(null);
    setPct(t === "buy" ? SITE.buyDips[1] : t === "tp" ? SITE.takeProfits[0] : SITE.stopDrops[0]);
    setAmt(t === "buy" ? SITE.buyAmounts[0] : held ? formatUnits(held, decimals) : "");
  };

  const place = async () => {
    if (minOut == null) return;
    setMsg(null);
    try {
      setBusy("Preparing…");
      await ensure();
      const expiry = days ? Math.floor(Date.now() / 1000) + days * 86_400 : 0;
      let hash: `0x${string}`;
      if (isBuy) {
        setBusy("Place the order: confirm in wallet…");
        hash = await writeContractAsync({ ...limits, functionName: "placeBuy", args: [coin, amountIn, minOut, bountyWei, expiry], value: amountIn + bountyWei });
      } else {
        const allowed = await pc!.readContract({ address: coin, abi: erc20Abi, functionName: "allowance", args: [address!, limits.address] });
        if (allowed < amountIn) {
          setBusy(`Approve ${sym} in your wallet…`);
          const h = await writeContractAsync({ address: coin, abi: erc20Abi, functionName: "approve", args: [limits.address, amountIn], chainId: ELYSIUM.id });
          setBusy("Approving…");
          await confirmed(pc!, h);
        }
        setBusy("Place the order: confirm in wallet…");
        hash = await writeContractAsync({ ...limits, functionName: "placeSell", args: [coin, amountIn, minOut, trigger, bountyWei, expiry], value: bountyWei });
      }
      setBusy("Placing…");
      await confirmed(pc!, hash);
      setMsg({ text: "Order placed. It fills on its own once the price gets there (anyone can fill it for the bounty).", tx: hash });
      await Promise.all([qc.invalidateQueries(), onDone?.()]);
    } catch (e) {
      setMsg({ text: explain(e) });
    } finally {
      setBusy(null);
    }
  };

  const outLabel = (v: bigint) => (isBuy ? `${fmt(v, decimals)} ${sym}` : `${fmt(v)} HYPE`);
  return (
    <div className="space-y-3">
      <div className="grid grid-cols-3 gap-1.5">
        {(["buy", "tp", "sl"] as Tab[]).map((t) => (
          <button key={t} onClick={() => switchTab(t)} className={`btn h-10 px-2 text-[11px] ${tab === t ? (t === "buy" ? "btn-gold" : "btn-sea !bg-sea/15") : ""}`}>
            {t === "buy" ? "Limit buy" : t === "tp" ? "Take profit" : "Stop loss"}
          </button>
        ))}
      </div>
      <div>
        <div className="flex items-center justify-between">
          <span className="label">{isBuy ? "Spend (HYPE)" : `Sell (${sym})`}</span>
          <span className="num text-[11px] text-muted">{isBuy ? (hype != null ? `you hold ${fmt(hype)}` : "") : held != null ? `you hold ${fmt(held, decimals)}` : ""}</span>
        </div>
        <input
          value={amt}
          onChange={(e) => (setAmt(e.target.value.replace(/[^0-9.]/g, "")), setMsg(null))}
          inputMode="decimal"
          aria-label="amount"
          className="num mt-2 h-11 w-full border border-line bg-panel-2 px-3 text-[15px] outline-none focus:border-gold/60"
        />
        {isBuy && (
          <div className="mt-2 flex flex-wrap gap-1.5">
            {SITE.buyAmounts.map((a) => (
              <button key={a} onClick={() => setAmt(a)} className={chip(amt === a)}>
                {a}
              </button>
            ))}
          </div>
        )}
      </div>
      <div>
        <span className="label">{tab === "buy" ? "Buy when the price is lower by" : tab === "tp" ? "Sell when the price is higher by" : "Sell if the price falls by"}</span>
        <div className="mt-2 flex flex-wrap gap-1.5">
          {picks.map((p) => (
            <button key={p} onClick={() => setPct(p)} className={chip(pct === p)}>
              {tab === "tp" ? "+" : "−"}
              {p}%
            </button>
          ))}
        </div>
      </div>
      {tab === "sl" && (
        <div>
          <span className="label">But never sell for less than the stop price minus</span>
          <div className="mt-2 flex flex-wrap gap-1.5">
            {SITE.stopFloors.map((p) => (
              <button key={p} onClick={() => setFloor(p)} className={chip(floor === p)}>
                {p}%
              </button>
            ))}
          </div>
        </div>
      )}
      <div className="num border border-line bg-panel-2 px-3.5 py-3 text-[12.5px] leading-relaxed">
        <div className="flex justify-between">
          <span className="text-muted">Right now you&apos;d get</span>
          <span className="text-soft">{now.isError ? "no Montra pool" : nowOut != null ? outLabel(nowOut) : amountIn > 0n ? "…" : "—"}</span>
        </div>
        {tab === "sl" ? (
          <>
            <div className="flex justify-between">
              <span className="text-muted">Sells once you&apos;d get</span>
              <b className="text-gold">{nowOut != null ? `${fmt(trigger)} HYPE or less` : "—"}</b>
            </div>
            <div className="flex justify-between">
              <span className="text-muted">but never below</span>
              <span className="text-soft">{minOut != null ? `${fmt(minOut)} HYPE` : "—"}</span>
            </div>
          </>
        ) : (
          <div className="flex justify-between">
            <span className="text-muted">Fills once you&apos;d get at least</span>
            <b className="text-gold">{minOut != null ? outLabel(minOut) : "—"}</b>
          </div>
        )}
        <div className="mt-1 text-[11px] text-dim">Includes the pool&apos;s fee and Limits&apos; {feeBps / 100}% (only charged when it fills).</div>
      </div>
      <div className="flex flex-wrap items-center gap-1.5">
        <span className="label">Bounty</span>
        {SITE.bounties.map((b) => (
          <button key={b} onClick={() => setBounty(b)} className={chip(bounty === b)}>
            {b} HYPE
          </button>
        ))}
      </div>
      <div className="flex flex-wrap items-center gap-1.5">
        <span className="label">Lasts</span>
        {SITE.expiries.map((d) => (
          <button key={d} onClick={() => setDays(d)} className={chip(days === d)}>
            {d ? `${d}d` : "until cancelled"}
          </button>
        ))}
      </div>
      {tooMuch && <p className="num text-[11.5px] text-amber">More than you hold{isBuy ? " (with the bounty)" : ""}.</p>}
      <button onClick={() => void place()} disabled={!IS_LIVE || !!busy || amountIn === 0n || minOut == null || tooMuch} className={`btn h-12 w-full ${isBuy ? "btn-gold" : "btn-sea !bg-sea/15"}`}>
        {busy ?? (!IS_LIVE ? "Opens at launch" : "Place order")}
      </button>
      {msg && (
        <p className="num text-[12.5px] text-soft">
          {msg.text}{" "}
          {msg.tx && (
            <a href={explorerTx(msg.tx)} target="_blank" rel="noreferrer" className="text-sea hover:underline">
              tx ↗
            </a>
          )}
        </p>
      )}
      <p className="text-[11px] leading-relaxed text-dim">
        Your {isBuy ? "HYPE" : sym} and the bounty stay in the contract until the order fills or you cancel. The bounty pays whoever fills it, so set it above their gas.
      </p>
    </div>
  );
}

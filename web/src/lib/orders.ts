"use client";

import { useQuery } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { BaseError, ContractFunctionRevertedError, type Address, type PublicClient } from "viem";
import { usePublicClient, useReadContract } from "wagmi";
import { ELYSIUM, IS_LIVE } from "@/config/site";
import { limits } from "./coins";

/** Matches the contract's Kind and State enums. */
export const KIND = { Buy: 0, TakeProfit: 1, StopLoss: 2 } as const;
export const STATE = { None: 0, Open: 1, Filled: 2, Cancelled: 3 } as const;
export const KIND_LABEL = ["Limit buy", "Take profit", "Stop loss"] as const;

export type Order = {
  id: bigint;
  owner: Address;
  kind: number;
  state: number;
  createdAt: number;
  expiry: number;
  coin: Address;
  amountIn: bigint;
  minOut: bigint;
  trigger: bigint;
  bounty: bigint;
  filledOut: bigint;
  filledBy: Address;
};

/** Reads orders by id. */
export function useOrders(ids: readonly bigint[]) {
  const q = useReadContract({ ...limits, functionName: "getOrders", args: [ids as bigint[]], query: { enabled: IS_LIVE && ids.length > 0, refetchInterval: 12_000 } });
  const orders: Order[] = ((q.data as unknown[] | undefined) ?? []).map((x, i) => {
    const o = x as Record<string, unknown>;
    return { ...(o as unknown as Order), id: ids[i], kind: Number(o.kind), state: Number(o.state), createdAt: Number(o.createdAt), expiry: Number(o.expiry) };
  });
  return { orders, refetch: q.refetch, isLoading: q.isLoading && ids.length > 0 };
}

/** Reads a revert that carries CheckResult(ready, out). */
function readCheck(e: unknown): { ready: boolean; out: bigint } {
  const r = e instanceof BaseError ? (e.walk((x) => x instanceof ContractFunctionRevertedError) as ContractFunctionRevertedError | null) : null;
  if (r?.data?.errorName === "CheckResult") return { ready: r.data.args?.[0] as boolean, out: r.data.args?.[1] as bigint };
  throw e;
}

/** Whether an order could be filled right now, and what its owner would receive. */
export async function checkOrder(pc: PublicClient, id: bigint) {
  try {
    await pc.simulateContract({ ...limits, functionName: "check", args: [id] });
  } catch (e) {
    return readCheck(e);
  }
  throw new Error("No check result");
}

/** What the pool gives right now for a swap (before Limits' fee on sells). */
export async function poolQuote(pc: PublicClient, coin: Address, buy: boolean, amountIn: bigint) {
  try {
    await pc.simulateContract({ ...limits, functionName: "quoteFor", args: [coin, buy, amountIn] });
  } catch (e) {
    return readCheck(e).out;
  }
  throw new Error("No quote");
}

export function useChecks(orders: readonly Order[]) {
  const pc = usePublicClient({ chainId: ELYSIUM.id });
  const open = orders.filter((o) => o.state === STATE.Open);
  return useQuery({
    queryKey: ["checks", open.map((o) => String(o.id)).join(",")],
    enabled: IS_LIVE && !!pc && open.length > 0,
    refetchInterval: 10_000,
    queryFn: async () => {
      const out: Record<string, { ready: boolean; out: bigint }> = {};
      await Promise.all(
        open.map(async (o) => {
          try {
            out[String(o.id)] = await checkOrder(pc!, o.id);
          } catch {
            out[String(o.id)] = { ready: false, out: 0n };
          }
        }),
      );
      return out;
    },
  });
}

/** Waits until `value` has stopped changing for `ms`. */
export function useDebounced<T>(value: T, ms = 350) {
  const [v, setV] = useState(value);
  useEffect(() => {
    const t = setTimeout(() => setV(value), ms);
    return () => clearTimeout(t);
  }, [value, ms]);
  return v;
}

/** Scales `x` by (1 + pct/100), pct may be negative. */
export const scale = (x: bigint, pct: number) => (x * BigInt(Math.round((100 + pct) * 100))) / 10_000n;

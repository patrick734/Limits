"use client";

import { SITE } from "@/config/site";
import { explorerAddress } from "@/lib/chain";
import { Section } from "./ui";

/** What the contracts guarantee, and every address worth checking. */
export function Contracts() {
  const a = SITE.addresses;
  const rows: [string, string][] = [
    ["Limits", a.limits],
    ["Fee vault", a.feeVault],
    ["$" + SITE.brand.ticker + " token", a.token],
  ];
  const rules = [
    "Your HYPE (limit buys) or tokens (take-profits and stop-losses) and the bounty sit in the Limits contract until the order fills or you cancel. Only you can cancel, and cancelling refunds everything, even after it expires.",
    "An order fills only through the coin's own Montra pool, all at once, and only if you receive at least the amount you set. A stop-loss also needs the price to have fallen to its trigger, and never sells below its floor.",
    "Anyone can fill an order that's ready and is paid its bounty for doing so; they can't change what you receive.",
    "Limits' fee (0.25% at launch, never more than 1%) is taken in HYPE only when an order fills. Half of it (adjustable) goes to the coin's creator, read from the coin; the rest to the fee vault. The pool charges its own fee too.",
    "The team can change the fee within its cap and the creator's share, nothing else. It can't touch open orders, deposits or earnings.",
  ];
  return (
    <Section id="contracts" index="05" title="Contracts & guarantees">
      <div className="grid gap-5 lg:grid-cols-2">
        <ul className="space-y-2 text-[13.5px] leading-relaxed text-soft">
          {rules.map((r) => (
            <li key={r} className="flex gap-2.5">
              <span className="num text-gold">›</span>
              {r}
            </li>
          ))}
        </ul>
        <div className="divide-y divide-line self-start border border-line">
          {rows.map(([label, addr]) => (
            <div key={label} className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 px-3.5 py-2.5">
              <span className="text-[13px] text-soft">{label}</span>
              {addr ? (
                <a href={explorerAddress(addr)} target="_blank" rel="noreferrer" className="num break-all text-[11.5px] text-sea hover:underline">
                  {addr} ↗
                </a>
              ) : (
                <span className="num text-[11.5px] text-dim">at launch</span>
              )}
            </div>
          ))}
        </div>
      </div>
    </Section>
  );
}

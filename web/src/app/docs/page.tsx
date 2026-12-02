import type { Metadata } from "next";
import { Bullets, DocLayout, type DocSection } from "@/components/doc-layout";
import { ELYSIUM, SITE } from "@/config/site";
import { explorerAddress } from "@/lib/chain";

export const metadata: Metadata = { title: `Docs · ${SITE.brand.name}` };

function A({ address }: { address?: string }) {
  if (!address)
    return <span className="num text-[12px] text-dim">at launch</span>;
  return (
    <a
      href={explorerAddress(address)}
      target="_blank"
      rel="noreferrer"
      className="num break-all text-[12px] text-sea hover:underline"
    >
      {address} ↗
    </a>
  );
}

export default function Docs() {
  const t = SITE.brand.ticker;
  const sections: DocSection[] = [
    {
      id: "what",
      title: "What Limits does",
      body: (
        <p>
          Limits lets you place limit buys, take-profits and stop-losses on any
          coin launched on Montra on Elysium (chain {ELYSIUM.id}). Orders wait
          in the Limits contract and fill through the coin&apos;s own Uniswap v4
          pool once the price gets there. Anyone can fill a ready order and is
          paid the bounty you attached.
        </p>
      ),
    },
    {
      id: "orders",
      title: "The three orders",
      body: (
        <Bullets
          items={[
            <>
              <b>Limit buy</b>: you deposit HYPE and set the least number of
              tokens you&apos;ll accept. Pick how far below today&apos;s price
              to buy (for example 10% lower), and the site turns it into that
              token amount.
            </>,
            <>
              <b>Take profit</b>: you deposit tokens and set the least HYPE
              you&apos;ll accept, for example 25% more than they&apos;d sell for
              now.
            </>,
            <>
              <b>Stop loss</b>: you deposit tokens and set a trigger. Once
              selling them would return that much HYPE or less, the order can be
              filled, but never below its floor, so a crash straight through the
              floor leaves your tokens unsold and you can cancel.
            </>,
          ]}
        />
      ),
    },
    {
      id: "fill",
      title: "Filling and bounties",
      body: (
        <Bullets
          items={[
            <>
              Each order carries a small HYPE bounty. The home page lists every
              order that&apos;s ready right now; pressing Fill sends it through
              the pool and pays you the bounty.
            </>,
            <>
              Fills are all or nothing and always give the owner at least what
              they set. A filler can&apos;t change the amount, only when it
              happens.
            </>,
            <>
              Nothing guarantees an order fills at a given moment: it depends on
              someone filling it. A bigger bounty makes that more likely.
            </>,
            <>
              Montra pools only take a swap whole. If a pool can&apos;t absorb
              your entire order (for example a large sell while the price is
              near the coin&apos;s launch level), the order shows as waiting
              until it can; you can cancel it and place smaller ones.
            </>,
          ]}
        />
      ),
    },
    {
      id: "cancel",
      title: "Cancelling and expiry",
      body: (
        <p>
          Only the owner can cancel an open order, and cancelling returns the
          deposit and the bounty in full. Orders can last 1, 7 or 30 days, or
          until cancelled; an expired order can&apos;t be filled but can still
          be cancelled for a refund.
        </p>
      ),
    },
    {
      id: "token",
      title: `Fees and $${t}`,
      body: (
        <p>
          Limits charges 0.25% (capped at 1%) in HYPE, only when an order fills.
          Half of it goes to the coin&apos;s creator, who can claim it any time;
          the rest goes to the fee vault, which sends it only to the treasury.
          The pool takes its own fee too. ${t} is Limits&apos; token on Montra.
        </p>
      ),
    },
    {
      id: "contracts",
      title: "Contracts & addresses",
      body: (
        <div className="space-y-2">
          {[
            ["Limits", SITE.addresses.limits],
            ["Fee vault", SITE.addresses.feeVault],
            [`$${t} token`, SITE.addresses.token],
          ].map(([k, v]) => (
            <div
              key={k}
              className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 border-b border-line pb-2"
            >
              <span className="text-text">{k}</span>
              <A address={v || undefined} />
            </div>
          ))}
        </div>
      ),
    },
    {
      id: "devs",
      title: "For developers and fill bots",
      body: (
        <p>
          Place with{" "}
          <span className="num">
            placeBuy(coin, amountIn, minOut, bounty, expiry)
          </span>{" "}
          (send amountIn + bounty) or{" "}
          <span className="num">
            placeSell(coin, amountIn, minOut, trigger, bounty, expiry)
          </span>{" "}
          (send the bounty; trigger 0 = take profit). Check with{" "}
          <span className="num">check(id)</span>, which reverts{" "}
          <span className="num">CheckResult(ready, out)</span> (call it with
          eth_call), then <span className="num">fill(id)</span>. Read with{" "}
          <span className="num">orderCount</span>,{" "}
          <span className="num">getOrders(ids)</span>,{" "}
          <span className="num">ordersOf(owner)</span>,{" "}
          <span className="num">ordersForCoin(coin)</span>. Events:{" "}
          <span className="num">OrderPlaced</span>,{" "}
          <span className="num">OrderFilled</span>,{" "}
          <span className="num">OrderCancelled</span>.
        </p>
      ),
    },
  ];
  return (
    <DocLayout
      label="Docs"
      title={`How ${SITE.brand.name} works`}
      summary={
        <p>
          Limit buys, take-profits and stop-losses for any Montra coin. Orders
          wait on-chain and anyone can fill a ready one for its bounty.
        </p>
      }
      sections={sections}
    />
  );
}

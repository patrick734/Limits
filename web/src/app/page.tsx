import { MyOrders, ReadyBoard } from "@/components/boards";
import { Contracts } from "@/components/contracts";
import { Footer } from "@/components/footer";
import { Header } from "@/components/header";
import { Lookup } from "@/components/lookup";

export default function Home() {
  return (
    <div id="top">
      <Header />
      <main className="mx-auto max-w-[1240px] space-y-4 px-4 pb-16 sm:px-6">
        <div className="py-8 sm:py-12">
          <span className="label !text-sea">Limit orders on Elysium mainnet</span>
          <h1 className="mt-3 max-w-[900px] text-[32px] font-semibold leading-[1.08] tracking-tight sm:text-[48px]">
            Set your price. <span className="text-gold">Walk away.</span>
          </h1>
          <p className="mt-4 max-w-[720px] text-[15px] leading-relaxed text-soft">
            Limit buys, take-profits and stop-losses for any coin launched on Montra. Your order waits on-chain with a small bounty; the moment the price gets there, anyone can fill
            it and collect the bounty, and you get at least the amount you set. Cancel any time for a full refund.
          </p>
        </div>
        <Lookup />
        <ReadyBoard index="02" />
        <MyOrders index="04" />
        <Contracts />
      </main>
      <Footer />
    </div>
  );
}

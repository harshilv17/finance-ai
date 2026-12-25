"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useMemo } from "react";
import StockSearch from "@/components/StockSearch";
import { fmtPct, useSummary } from "@/components/landing/data";
import { useStored } from "@/lib/lists";
import { marketOf, ticker, type MarketId } from "@/lib/market";

const STEPS = [
  ["Company profile", "What the business does, its sector, size and key ratios"],
  ["Financial statements", "Revenue, margins, debt and cash flow over the last years"],
  ["Peers", "How its valuation compares with its closest rivals"],
  ["Technicals", "Trend, relative strength and breakouts from today's scan"],
  ["News", "Recent headlines that could move the stock"],
];

export default function ResearchPage() {
  const router = useRouter();
  const { data } = useSummary("all");
  const [market] = useStored<MarketId>("fa:market", "IN"); // the one last used in the screener
  const open = (symbol: string) => router.push(`/stock/${encodeURIComponent(symbol)}?research=1`);
  const picks = useMemo(
    () =>
      (data?.stocks ?? [])
        .filter((s) => marketOf(s.symbol) === market && s.stage2 && s.rsTier === "A" && (s.cap === "Large" || s.cap === "Mid"))
        .sort((a, b) => (b.chg1d ?? 0) - (a.chg1d ?? 0))
        .slice(0, 8),
    [data, market],
  );

  return (
    <main className="max-w-3xl mx-auto px-5 py-10 sm:py-16">
      <h1 className="font-display text-4xl md:text-5xl font-bold tracking-tight">AI research</h1>
      <p className="mt-3 text-lg text-muted">
        Pick any Indian or US stock. The agent reads its financials, peers, technicals and news, then writes a report you can
        act on. It takes about 30 seconds.
      </p>
      <div className="mt-8"><StockSearch autoFocus button="Write report" onPick={open} /></div>

      {/* Always takes its place, so nothing below moves when the list arrives. */}
      <section className="mt-10 min-h-[11.5rem] sm:min-h-[8.75rem]" aria-busy={!data}>
        <h2 className="text-sm text-muted">Strong trends in today&apos;s scan</h2>
        <div className="mt-3 grid grid-cols-2 sm:grid-cols-4 gap-2">
          {data ? picks.map((s) => (
            <button key={s.symbol} onClick={() => open(s.symbol)} className="h-11 flex items-center justify-between gap-2 rounded-xl border border-border bg-panel/60 px-3 text-sm hover:border-brand active:bg-panel transition-colors">
              <span className="font-medium truncate">{ticker(s.symbol)}</span>
              <span className={`text-xs tabular-nums ${(s.chg1d ?? 0) >= 0 ? "text-accent" : "text-danger"}`}>{fmtPct(s.chg1d)}</span>
            </button>
          )) : Array.from({ length: 8 }, (_, i) => <div key={i} aria-hidden className="h-11 rounded-xl bone" />)}
          {data && !picks.length && <p className="col-span-full text-sm text-muted">No large or mid-sized company passes every trend rule today.</p>}
        </div>
      </section>

      <section className="mt-8 rounded-2xl border border-border bg-panel/60 p-6">
        <h2 className="font-display text-xl font-bold">What goes into a report</h2>
        <ul className="mt-4 space-y-3">
          {STEPS.map(([t, d]) => (
            <li key={t} className="flex gap-3">
              <span className="text-brand mt-0.5">✓</span>
              <span>
                <span className="font-medium">{t}</span>
                <span className="text-muted"> · {d}</span>
              </span>
            </li>
          ))}
        </ul>
        <p className="mt-5 text-sm text-muted">
          The agent decides which of these it needs for each stock. Reports can be wrong, so check the numbers.
          Want ideas instead of one stock? Try the <Link href="/ideas" className="text-brand hover:underline">idea engine</Link>.
        </p>
      </section>
    </main>
  );
}

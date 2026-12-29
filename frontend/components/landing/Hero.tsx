"use client";

import StockGrid from "./StockGrid";
import Counter from "./Counter";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useState } from "react";
import { PLACEHOLDER, fmtPct, type Stock, type Summary } from "./data";

function Line({ children, delay }: { children: React.ReactNode; delay: number }) {
  return (
    <span className="block overflow-hidden pb-[0.08em]">
      <span className="block rise" style={{ animationDelay: `${delay}s` }}>
        {children}
      </span>
    </span>
  );
}

export default function Hero({ data, missing }: { data: Summary | null; missing: boolean }) {
  const router = useRouter();
  const [on, setOn] = useState<Stock | null>(null);
  // On a phone the first press names the stock; the line under the grid opens it.
  const open = useCallback((s: Stock) => { if (matchMedia("(hover: hover)").matches) router.push(`/stock/${s.symbol}`); }, [router]);
  const date = data ? new Date(data.meta.scanDate).toLocaleDateString("en-IN", { day: "numeric", month: "short" }) : null;
  return (
    <section className="relative min-h-[calc(100vh-4rem)] grain overflow-hidden">
      <div className="max-w-[1400px] mx-auto px-5 pt-16 lg:pt-24 pb-16 grid lg:grid-cols-[1.3fr_1fr] gap-12 items-center">
        <div>
          <p className="text-sm text-muted">
            Nifty Total Market{date ? `, scanned after the close on ${date}` : missing ? ", first scan in progress" : ""}
          </p>
          <h1 className="font-display font-bold tracking-tight leading-[1.05] text-[clamp(2.5rem,4.6vw,4.5rem)] mt-4">
            <Line delay={0.15}>
              <Counter value={data?.meta.total ?? null} /> stocks in.
            </Line>
            <Line delay={0.3}>
              <span className="text-brand">
                <Counter value={data?.meta.stage2Passed ?? null} />
              </span>{" "}
              worth a look.
            </Line>
          </h1>
          <p
            style={{ animationDelay: "0.3s" }}
            className="enter mt-6 max-w-xl text-lg text-muted leading-relaxed"
          >
            After each close, Finance AI scans every stock in India and the US for trend, relative strength and
            breakouts. Filter the list, then get an AI research report on any stock.
          </p>
          <div
            style={{ animationDelay: "0.4s" }}
            className="enter mt-10 flex flex-wrap gap-4"
          >
            <Link href="/screener" className="inline-flex items-center gap-2 rounded-full bg-paper text-bg font-semibold px-6 py-3 hover:opacity-85 transition-opacity">
              Open screener <span aria-hidden>→</span>
            </Link>
            <Link href="/research" className="inline-flex items-center rounded-full border border-border px-6 py-3 hover:border-brand hover:text-brand transition-colors">
              Research a stock with AI
            </Link>
          </div>
        </div>
        <div
          style={{ animationDelay: "0.2s" }}
          className="tilt rounded-2xl border border-border bg-panel/70 p-4 sm:p-5 shadow-[0_30px_80px_-40px_rgba(0,0,0,0.8)]"
        >
          <div className="flex items-center justify-between font-mono text-[11px] text-muted mb-3">
            <span>{data ? `${data.stocks.length} stocks · 1-day change` : "750 stocks"}</span>
            <span className="flex items-center gap-2">
              <i className="h-2 w-2 rounded-sm bg-danger inline-block" /> down
              <i className="h-2 w-2 rounded-sm bg-accent inline-block ml-2" /> up
            </span>
          </div>
          <StockGrid stocks={data?.stocks ?? PLACEHOLDER} onPoint={setOn} onOpen={open} />
          <p className="font-mono text-[11px] text-muted mt-3 h-6 flex items-center gap-2 whitespace-nowrap">
            {on ? (
              <Link href={`/stock/${on.symbol}`} className="flex items-center gap-2 min-w-0 hover:text-brand">
                <span className="text-paper">{on.symbol}</span>
                <span className="truncate">{on.sector}</span>
                <span className={(on.chg1d ?? 0) >= 0 ? "text-accent" : "text-danger"}>{fmtPct(on.chg1d)}</span>
                <span aria-hidden>→</span>
              </Link>
            ) : "Grouped by sector. Point at a square."}
          </p>
        </div>
      </div>
    </section>
  );
}

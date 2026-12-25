"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useRef, useState } from "react";
import { fmtPct, useSummary } from "@/components/landing/data";
import { marketOf, ticker } from "@/lib/market";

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
  const [q, setQ] = useState("");
  // The box works before the page's code has loaded, so pick up what was typed until then.
  const box = useRef<HTMLInputElement>(null);
  useEffect(() => setQ(box.current!.value), []);
  const open = (sym: string) => router.push(`/stock/${encodeURIComponent(sym.trim().toUpperCase())}?research=1`);

  const matches = useMemo(() => {
    const t = q.trim().toLowerCase();
    if (!t || !data) return [];
    const size = ["Large", "Mid", "Small", "Micro", "SME", "Nano"];
    // Exact ticker, then names and tickers that start with it, then names that contain it. Bigger companies first, India before the US.
    const fit = (s: (typeof data.stocks)[number]) => {
      const sym = ticker(s.symbol).toLowerCase(), name = (s.name ?? "").toLowerCase();
      return sym === t ? 0 : sym.startsWith(t) || name.startsWith(t) ? 1 : name.includes(t) ? 2 : 3;
    };
    return data.stocks
      .map((s) => ({ s, k: fit(s) * 100 + size.indexOf(s.cap ?? "Nano") * 10 + +(marketOf(s.symbol) === "US") }))
      .filter((x) => x.k < 300)
      .sort((a, b) => a.k - b.k)
      .slice(0, 8)
      .map((x) => x.s);
  }, [q, data]);

  const picks = useMemo(
    () =>
      (data?.stocks ?? [])
        .filter((s) => s.stage2 && s.rsTier === "A" && s.cap !== "Nano" && s.cap !== "SME")
        .sort((a, b) => (b.chg1d ?? 0) - (a.chg1d ?? 0))
        .slice(0, 8),
    [data],
  );

  return (
    <main className="max-w-3xl mx-auto px-5 py-16">
      <h1 className="font-display text-4xl md:text-5xl font-bold tracking-tight">AI research</h1>
      <p className="mt-3 text-lg text-muted">
        Pick any Indian or US stock. The agent reads its financials, peers, technicals and news, then writes a report you can
        act on. It takes about 30 seconds.
      </p>

      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (matches[0]) open(matches[0].symbol);
          else if (q.trim()) open(q);
        }}
        className="mt-8 relative"
      >
        <label htmlFor="q" className="sr-only">Stock symbol or company name</label>
        <div className="flex rounded-2xl border border-border bg-panel p-2 focus-within:border-brand transition-colors">
          <input
            id="q"
            autoFocus
            ref={box}
            defaultValue=""
            onChange={(e) => setQ(e.target.value)}
            placeholder="Search a symbol or company, e.g. Tata Motors"
            className="flex-1 bg-transparent px-4 text-lg outline-none placeholder:text-muted/70"
            autoComplete="off"
          />
          <button className="rounded-xl bg-brand text-bg font-semibold px-6 py-3 hover:bg-paper transition-colors">
            Write report
          </button>
        </div>
        {matches.length > 0 && (
          <ul className="absolute z-10 mt-2 w-full rounded-2xl border border-border bg-panel p-2 shadow-2xl">
            {matches.map((s) => (
              <li key={s.symbol}>
                <button
                  type="button"
                  onClick={() => open(s.symbol)}
                  className="w-full flex items-center gap-3 rounded-xl px-3 py-2.5 text-left hover:bg-bg"
                >
                  <span className="font-mono text-sm w-28 shrink-0">{ticker(s.symbol)}</span>
                  <span className="text-sm text-muted truncate">{s.name}</span>
                  <span className={`ml-auto font-mono text-xs ${(s.chg1d ?? 0) >= 0 ? "text-accent" : "text-danger"}`}>
                    {fmtPct(s.chg1d)}
                  </span>
                </button>
              </li>
            ))}
          </ul>
        )}
      </form>

      {picks.length > 0 && (
        <section className="mt-10">
          <h2 className="text-sm text-muted">Strong trends in today&apos;s scan</h2>
          <div className="mt-3 flex flex-wrap gap-2">
            {picks.map((s) => (
              <button
                key={s.symbol}
                onClick={() => open(s.symbol)}
                className="rounded-full border border-border px-3 py-1.5 font-mono text-xs hover:border-brand hover:text-brand"
              >
                {s.symbol}
              </button>
            ))}
          </div>
        </section>
      )}

      <section className="mt-14 rounded-2xl border border-border bg-panel/60 p-6">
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

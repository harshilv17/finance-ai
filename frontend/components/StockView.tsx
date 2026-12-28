"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import CandleChart, { CHART_EMAS, EMA_TOKEN, type ChartEma } from "@/components/CandleChart";
import Research from "@/components/Research";
import { Segment, field } from "@/components/screener/ui";
import Technicals from "@/components/Technicals";
import { LIST_IDS, NO_LISTS, remember, useStored, type Lists } from "@/lib/lists";
import { MARKETS, marketOf, price, ticker } from "@/lib/market";
import type { NetError } from "@/lib/net";
import { fetchTechnicals, type FullRow } from "@/lib/screener";

const chg = (v: number | null, label: string) =>
  v == null ? null : (
    <span className={v >= 0 ? "text-accent" : "text-danger"}>
      {v >= 0 ? "+" : ""}
      {v.toFixed(2)}% <span className="text-muted">{label}</span>
    </span>
  );

export default function StockView({ symbol, initial }: { symbol: string; initial: FullRow | null }) {
  const [row, setRow] = useState(initial);
  const [tf, setTf] = useState<"D" | "W">("D");
  const [emas, setEmas] = useState<ChartEma[]>([20, 50, 200]);
  const [lists, setLists] = useStored<Lists>("fa:lists", NO_LISTS);
  const [notes, setNotes] = useStored<Record<string, string>>("fa:notes", {});
  const [err, setErr] = useState<NetError | null>(null);
  const [tries, setTries] = useState(0);
  const [auto, setAuto] = useState(false);
  useEffect(() => remember(symbol), [symbol]);
  useEffect(() => setAuto(new URLSearchParams(window.location.search).has("research")), []);

  useEffect(() => {
    setErr(null);
    if (!initial) fetchTechnicals(symbol).then(setRow).catch(setErr);
  }, [symbol, initial, tries]);

  const toggleList = (id: (typeof LIST_IDS)[number]) => {
    const items = { ...lists[id].items };
    if (items[symbol]) delete items[symbol];
    else if (row) items[symbol] = { at: row.candleDate, px: row.currentClose };
    setLists({ ...lists, [id]: { ...lists[id], items } });
  };

  return (
    <main className="max-w-7xl mx-auto px-4 py-8 space-y-6">
      <Link href="/screener" className="text-sm text-muted hover:text-brand">
        ← Screener
      </Link>

      <header className="flex flex-wrap items-baseline gap-x-4 gap-y-1">
        <div>
          <h1 className="font-display text-3xl font-bold tracking-tight">{row?.name ?? ticker(symbol)}</h1>
          <div className="text-sm text-muted">
            {ticker(symbol)} · {row?.exch ?? MARKETS[marketOf(symbol)].universe}{row ? ` · ${row.sector ?? "No sector"} · ${row.marketCap ?? "—"} cap` : ""}
          </div>
        </div>
        {row && (
          <div className="ml-auto text-right">
            <div className="text-3xl font-bold tabular-nums">{price(symbol, row.currentClose)}</div>
            <div className="text-sm flex gap-3 justify-end">
              {chg(row.chg1d, "1D")}
              {chg(row.chg1m, "1M")}
            </div>
          </div>
        )}
      </header>

      {row && (
        <div className="flex flex-wrap items-center gap-2 text-sm">
          {LIST_IDS.map((id) => {
            const on = symbol in lists[id].items;
            return (
              <button key={id} aria-pressed={on} onClick={() => toggleList(id)} className={`border rounded px-3 py-1.5 ${on ? "border-brand text-brand bg-brand/10" : "border-border text-muted hover:text-paper"}`}>
                {on ? "★" : "☆"} {lists[id].name}
              </button>
            );
          })}
          <input key={notes[symbol] ?? ""} defaultValue={notes[symbol] ?? ""} maxLength={500} placeholder="Your note on this stock" aria-label={`Note on ${symbol}`}
            onBlur={(e) => setNotes(Object.fromEntries(Object.entries({ ...notes, [symbol]: e.target.value.trim() }).filter(([, t]) => t)))}
            className={`${field} flex-1 min-w-[14rem]`} />
        </div>
      )}

      {err && (
        <div role="alert" className="bg-panel border border-border rounded p-3 text-sm text-muted">
          {err.status === 404 ? <>{symbol} is not in tonight&apos;s scan. The research agent still works for any listed symbol. US tickers end in .US, like AAPL.US.</>
            : <>{err.message} <button onClick={() => setTries(tries + 1)} className="text-brand hover:underline">Try again</button></>}
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-5 gap-6">
        <section className="lg:col-span-3 space-y-6">
          <div className="bg-panel border border-border rounded p-5 space-y-3">
            <div className="flex flex-wrap items-center gap-3">
              <Segment label="Timeframe" value={tf} onChange={setTf} options={[["D", "Daily"], ["W", "Weekly"]]} />
              {CHART_EMAS.map((e) => (
                <label key={e} className="py-1.5 text-xs text-muted flex items-center gap-1.5 cursor-pointer">
                  <input type="checkbox" checked={emas.includes(e)} onChange={() => setEmas(CHART_EMAS.filter((x) => (x === e) !== emas.includes(x)))} style={{ accentColor: `rgb(var(--${EMA_TOKEN[e]}))` }} />
                  EMA {e}
                </label>
              ))}
            </div>
            <CandleChart symbol={symbol} tf={tf} bars={tf === "W" ? 156 : 260} emas={emas} rsi height={480} tools />
          </div>
          {row && (
            <div className="bg-panel border border-border rounded p-5">
              <Technicals t={row} />
            </div>
          )}
        </section>
        <aside className="lg:col-span-2 order-first lg:order-none">
          <div className="bg-panel border border-border rounded p-5 lg:sticky lg:top-6">
            <Research key={String(auto)} symbol={symbol} autoStart={auto} />
          </div>
        </aside>
      </div>
    </main>
  );
}

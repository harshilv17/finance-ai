"use client";

import { useEffect, useState } from "react";
import PageHead from "@/components/PageHead";
import CandleChart, { CHART_EMAS, EMA_TOKEN, type ChartEma } from "@/components/CandleChart";
import Research from "@/components/Research";
import { Segment, field } from "@/components/screener/ui";
import Technicals from "@/components/Technicals";
import { LIST_IDS, NO_LISTS, remember, useStored, type Lists } from "@/lib/lists";
import { MARKETS, marketOf, price, ticker } from "@/lib/market";
import type { NetError } from "@/lib/net";
import { fetchTechnicals, type FullRow } from "@/lib/screener";

/** The scan's view of the stock in one sentence of facts. */
const sum = (r: FullRow) => [`Passes ${r.stage2Score} of 7 uptrend rules`, r.rsRankScore != null && `strength ${r.rsRankScore.toFixed(0)} of 99`, r.w52HighDist != null && (r.w52HighDist > -0.05 ? "at its high for the year" : `${(-r.w52HighDist).toFixed(0)}% below its high for the year`)].filter(Boolean).join(", ") + ".";

const chg = (v: number | null, label: string) =>
  v == null ? null : (
    <span className={v >= 0 ? "text-accent" : "text-danger"}>
      {v >= 0 ? "+" : ""}
      {v.toFixed(2)}% <span className="font-normal text-muted">{label}</span>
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
    <main>
      <PageHead title={row?.name ?? ticker(symbol)} aside={row && (
        <div className="tabular-nums sm:text-right">
          <div className="font-display text-[clamp(2.1rem,8vw,3.6rem)] font-extrabold leading-none tracking-[-0.035em]">{price(symbol, row.currentClose)}</div>
          <div className="mt-3 flex gap-4 text-[17px] font-semibold sm:justify-end">{chg(row.chg1d, "today")}{chg(row.chg1m, "in a month")}</div>
        </div>
      )} below={row && (
          <div className="flex flex-wrap items-center gap-2">
            {LIST_IDS.map((id) => {
              const on = symbol in lists[id].items;
              return <button key={id} aria-pressed={on} onClick={() => toggleList(id)} className={`h-10 max-w-[12rem] truncate rounded-full border-2 border-paper px-4 text-sm font-semibold ${on ? "bg-paper text-bg" : "hover:bg-panel"}`}>{on ? "In" : "Add to"} {lists[id].name}</button>;
            })}
          </div>
      )}>
        <p>{ticker(symbol)}, {row?.exch ?? MARKETS[marketOf(symbol)].universe}{row?.sector ? `, ${row.sector}` : ""}</p>
        {row && <p className="mt-1">{sum(row)}</p>}
      </PageHead>
      <div className="mx-auto max-w-[1400px] space-y-6 px-5 pb-16 pt-6">
      {row && (
        <input key={notes[symbol] ?? ""} defaultValue={notes[symbol] ?? ""} maxLength={500} placeholder="Your note on this stock" aria-label={`Note on ${symbol}`}
          onBlur={(e) => setNotes(Object.fromEntries(Object.entries({ ...notes, [symbol]: e.target.value.trim() }).filter(([, t]) => t)))}
          className={`${field} h-11 w-full`} />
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
      </div>
    </main>
  );
}

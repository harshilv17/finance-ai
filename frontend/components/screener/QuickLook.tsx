"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import CandleChart from "@/components/CandleChart";
import { healthCheck, score } from "@/lib/health";
import { LIST_IDS, type ListId, type Lists } from "@/lib/lists";
import { MARKETS, marketOf, price, ticker } from "@/lib/market";
import type { TF } from "@/lib/rules";
import type { Row } from "@/lib/screener";
import { Segment, day, pct, tone } from "./ui";

/** One stock beside the table: chart, key numbers and health check. ← and → walk through the filtered list. */
export default function QuickLook({ rows, all, symbol, show, lists, toggleList, tf: from }: {
  rows: Row[]; all: Row[]; symbol: string; show: (symbol: string | null) => void;
  lists: Lists; toggleList: (id: ListId, r: Row) => void; tf: TF;
}) {
  const box = useRef<HTMLElement>(null);
  const [tf, setTf] = useState(from);
  const i = rows.findIndex((r) => r.symbol === symbol);
  const r = rows[i] ?? all.find((x) => x.symbol === symbol);
  const step = (d: 1 | -1) => {
    const next = rows[i + d];
    if (!next) return;
    show(next.symbol);
    document.querySelector(`[data-row="${next.symbol}"]`)?.scrollIntoView({ block: "nearest" });
  };
  useEffect(() => {
    const before = document.activeElement as HTMLElement | null;
    box.current?.focus({ preventScroll: true });
    return () => before?.focus?.({ preventScroll: true });
  }, []);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.target as Element).closest?.("input, textarea, select, dialog") || e.metaKey || e.ctrlKey || e.altKey) return;
      if (e.key === "Escape") show(null);
      else if (e.key === "ArrowRight" || e.key === "j") step(1);
      else if (e.key === "ArrowLeft" || e.key === "k") step(-1);
      else return;
      e.preventDefault();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });
  if (!r) return null;
  const checks = healthCheck(r), s = score(checks);
  const facts: [string, string, string?][] = [
    ["Strength", r.rsRankScore?.toFixed(0) ?? "—"], ["Stage 2", `${r.stage2Score}/7`], ["RSI", r.rsi?.toFixed(0) ?? "—"], ["Volume", r.volRatio == null ? "—" : `${r.volRatio.toFixed(1)}×`],
    ["1 week", `${pct(r.chg1w)}%`, tone(r.chg1w)], ["1 month", `${pct(r.chg1m)}%`, tone(r.chg1m)], ["From high", `${pct(r.w52HighDist, 0)}%`], ["Results", day(r.nextEarn)],
    ["P/E", r.pe?.toFixed(1) ?? "—"], ["ROE", r.roe == null ? "—" : `${r.roe.toFixed(0)}%`], ["Debt/Eq.", r.de == null ? "—" : `${r.de.toFixed(0)}%`],
    ["Value", r.mcapCr == null ? "—" : `${MARKETS[marketOf(r.symbol)].cur}${Intl.NumberFormat("en", { notation: "compact", maximumFractionDigits: 1 }).format(r.mcapCr)}${marketOf(r.symbol) === "US" ? "M" : " Cr"}`],
  ];
  const nav = "w-10 h-10 rounded-full border border-border text-muted hover:text-paper hover:border-brand disabled:opacity-30 transition-colors";
  return (
    <aside ref={box} tabIndex={-1} role="dialog" aria-label={`Quick look at ${ticker(r.symbol)}`} data-lenis-prevent
      className="!mt-0 sheet [--from:0_24px] sm:[--from:24px_0] fixed z-[55] inset-x-0 bottom-0 top-20 rounded-t-2xl border-t sm:rounded-none sm:left-auto sm:top-16 sm:w-[25rem] xl:w-[29rem] sm:border-t-0 sm:border-l border-border bg-panel shadow-2xl flex flex-col !outline-none">
      <header className="flex items-center gap-2 px-4 py-3 border-b border-border">
        <div className="min-w-0 flex-1">
          <div className="flex items-baseline gap-3">
            <Link href={`/stock/${r.symbol}`} className="font-display text-xl font-bold hover:text-brand">{ticker(r.symbol)}</Link>
            <span className="tabular-nums whitespace-nowrap">{price(r.symbol, r.currentClose)} <span className={`text-sm ${tone(r.chg1d)}`}>{pct(r.chg1d)}%</span></span>
          </div>
          <div className="text-xs text-muted truncate">{r.name}{r.sector ? ` · ${r.sector}` : ""}</div>
        </div>
        <button onClick={() => step(-1)} disabled={i <= 0} aria-label="Previous stock" aria-keyshortcuts="ArrowLeft" className={nav}>‹</button>
        <button onClick={() => step(1)} disabled={i < 0 || i >= rows.length - 1} aria-label="Next stock" aria-keyshortcuts="ArrowRight" className={nav}>›</button>
        <button onClick={() => show(null)} aria-label="Close" aria-keyshortcuts="Escape" className={nav}>×</button>
      </header>
      <div className="flex-1 overflow-y-auto overscroll-contain px-4 py-4 space-y-5">
        <div>
          <div className="flex items-center justify-between mb-2">
            <Segment label="Timeframe" value={tf} onChange={setTf} options={[["D", "Daily"], ["W", "Weekly"]]} />
            {i >= 0 && <span className="text-xs text-muted tabular-nums">{(i + 1).toLocaleString()} of {rows.length.toLocaleString()} <span className="hidden sm:inline">· ← → to browse</span></span>}
          </div>
          <CandleChart symbol={r.symbol} tf={tf} bars={tf === "W" ? 104 : 126} emas={[20, 50, 200]} rsi={false} height={240} />
        </div>
        <div className="flex gap-2">
          {LIST_IDS.map((id) => {
            const on = r.symbol in lists[id].items;
            return <button key={id} aria-pressed={on} onClick={() => toggleList(id, r)} className={`flex-1 min-w-0 truncate border rounded px-2 h-10 text-sm transition-colors ${on ? "border-brand text-brand bg-brand/10" : "border-border text-muted hover:text-paper"}`}>{on ? "★" : "☆"} {lists[id].name}</button>;
          })}
        </div>
        <dl className="grid grid-cols-4 gap-x-3 gap-y-3 text-sm tabular-nums">
          {facts.map(([k, v, c]) => <div key={k}><dt className="text-[11px] text-muted">{k}</dt><dd className={`font-medium ${c ?? ""}`}>{v}</dd></div>)}
        </dl>
        <section>
          <h3 className="text-sm font-semibold mb-2">Health check <span className="font-normal text-muted">{s.good} pass, {s.bad} fail</span></h3>
          <div className="flex h-1.5 rounded-full overflow-hidden gap-0.5 mb-3" aria-hidden><i className="bg-accent" style={{ flex: s.good }} /><i className="bg-danger" style={{ flex: s.bad }} /></div>
          <ul>{[...checks].sort((a, b) => +a.ok - +b.ok).map((x) => (
            <li key={x.text} className="flex gap-2 py-1.5 text-sm border-t border-border/60"><span className={x.ok ? "text-accent" : "text-danger"}>{x.ok ? "✓" : "✗"}<span className="sr-only">{x.ok ? " passes:" : " fails:"}</span></span>{x.text}</li>
          ))}</ul>
        </section>
      </div>
      <footer className="flex gap-2 p-3 border-t border-border pb-[calc(0.75rem+env(safe-area-inset-bottom))]">
        <Link href={`/stock/${r.symbol}?research=1`} className="flex-1 h-11 grid place-items-center rounded-full bg-brand text-bg font-semibold text-sm hover:bg-paper transition-colors">Write AI report</Link>
        <Link href={`/stock/${r.symbol}`} className="flex-1 h-11 grid place-items-center rounded-full border border-border text-sm hover:border-brand hover:text-brand transition-colors">Full page</Link>
      </footer>
    </aside>
  );
}

"use client";

import { useState } from "react";
import { CAPS, type Cap, type Setup, type Val } from "@/lib/rules";
import type { BreadthBlock, BreadthPoint, IndexRow } from "@/lib/screener";
import { Segment, day, pct, tone } from "./ui";

/** `rule`: the filter that lists the stocks a tile counts. */
const CARDS: { key: keyof BreadthBlock; label: string; unit: string; rule?: [string, Val[]] }[] = [
  { key: "pctAboveEma20", label: "Above EMA 20", unit: "%", rule: ["emaDist", ["20", 0, null]] },
  { key: "pctAboveEma200", label: "Above EMA 200", unit: "%", rule: ["emaDist", ["200", 0, null]] },
  { key: "pctRsiAbove60", label: "RSI ≥ 60", unit: "%", rule: ["rsi60", [60, 100]] },
  { key: "pctAbovePivot", label: "Above daily pivot", unit: "%" }, // no rule: this is the day's own pivot, the filter's is the next day's
  { key: "pctNear52wHigh", label: "Near 52w high", unit: "%", rule: ["near", [10]] },
  { key: "pctBreakout", label: "In a breakout", unit: "%", rule: ["breakout", []] },
  { key: "advDecRatio", label: "Adv / Dec", unit: "" },
];

export function IndexStrip({ indices }: { indices: IndexRow[] }) {
  return (
    <div className="swipe max-sm:gap-2 sm:grid sm:grid-cols-2 lg:grid-cols-4 sm:border border-border rounded sm:overflow-hidden text-sm">
      {indices.slice(0, 4).map((x) => (
        <div key={x.symbol} className="flex flex-wrap justify-between gap-x-3 px-3 py-2 bg-panel border-border max-sm:border max-sm:rounded sm:odd:border-r lg:border-r lg:last:border-r-0">
          <span className="text-muted">{x.name}</span>
          <span className="tabular-nums">{x.currentClose.toLocaleString("en-IN")} <span className={tone(x.chg1d)}>{pct(x.chg1d, 2)}%</span></span>
        </div>
      ))}
    </div>
  );
}

/** A small trend line. Days without a value are bridged. `at` marks one day. */
function Spark({ values, at }: { values: (number | null | undefined)[]; at: number | null }) {
  const pts = values.flatMap((v, i) => (v == null ? [] : [[i, v]]));
  const lo = Math.min(...pts.map((p) => p[1])), span = Math.max(...pts.map((p) => p[1])) - lo || 1;
  const y = (v: number) => 100 - ((v - lo) / span) * 100, end = Math.max(values.length - 1, 1);
  const v = at == null ? null : values[at];
  return (
    <div className="relative h-10 mt-1" aria-hidden>
      <svg viewBox={`0 0 ${end} 100`} preserveAspectRatio="none" className="w-full h-full overflow-visible">
        <polyline points={pts.map(([i, v]) => `${i},${y(v).toFixed(1)}`).join(" ")} fill="none" stroke="rgb(var(--brand))" strokeWidth={1.5} vectorEffect="non-scaling-stroke" strokeLinejoin="round" />
      </svg>
      {at != null && v != null && (
        <>
          <i className="absolute inset-y-0 w-px bg-muted/50" style={{ left: `${(at / end) * 100}%` }} />
          <i className="absolute w-2 h-2 -ml-1 -mt-1 rounded-full bg-brand ring-2 ring-panel" style={{ left: `${(at / end) * 100}%`, top: `${y(v)}%` }} />
        </>
      )}
    </div>
  );
}

/** Share of the market in each state. Point at a line to read a day on every tile; press a tile to list its stocks. */
export function Breadth({ points, cap, setCap, on, toggle, hide, narrow }: {
  points: BreadthPoint[]; cap: Cap; setCap: (c: Cap) => void; on: Setup["on"]; toggle: (id: string, vals: Val[]) => void;
  hide: () => void; narrow: boolean;
}) {
  const [at, setAt] = useState<number | null>(null);
  const caps = CAPS.filter((c) => c === "all" || points[points.length - 1][c]);
  const series = points.slice(-120).map((p) => ({ date: p.date, ...(p[cap as "Large"] ?? p.all) }));
  const last = series[series.length - 1], then = at == null ? last : series[at];
  const weekAgo = series[Math.max(0, series.length - 6)];
  const cards = CARDS.filter((c) => last[c.key] !== undefined); // older scans lack the newer tiles
  return (
    <section className="space-y-3">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
        <div className="text-xs text-muted">Market health · <span className={at == null ? "" : "text-paper"}>{day(then.date)}</span></div>
        <button onClick={hide} aria-expanded className="text-xs text-muted hover:text-brand py-1.5 max-sm:ml-auto">Hide</button>
        <div className="sm:ml-auto max-w-full">
          <Segment label="Company size" value={cap} onChange={setCap} options={caps.map((c) => [c, c === "all" ? "All" : c] as const)} />
        </div>
      </div>
      <div className={`swipe max-sm:gap-2 sm:grid sm:grid-cols-3 sm:gap-3 ${narrow ? "lg:grid-cols-4" : "lg:grid-cols-4 xl:grid-cols-7"}`} onPointerLeave={() => setAt(null)}>
        {cards.map(({ key, label, unit, rule }) => {
          const v = then[key] as number | null;
          const d = at == null && v != null && weekAgo[key] != null ? v - (weekAgo[key] as number) : null;
          const active = !!rule && JSON.stringify(on[rule[0]]) === JSON.stringify(rule[1]);
          const Tile = rule ? "button" : "div";
          return (
            <Tile key={key} {...(rule && { onClick: () => toggle(...rule), "aria-pressed": active, title: active ? "Take this filter off" : "List these stocks. The share counts only stocks that traded on the day" })}
              onPointerMove={(e: React.PointerEvent) => {
                if (e.pointerType !== "mouse") return;
                const b = e.currentTarget.getBoundingClientRect();
                setAt(Math.max(0, Math.min(series.length - 1, Math.round(((e.clientX - b.left - 12) / (b.width - 24)) * (series.length - 1)))));
              }}
              className={`flex flex-col items-stretch text-left max-sm:w-36 bg-panel border rounded p-3 transition-colors ${active ? "border-brand" : "border-border"} ${rule ? "hover:border-brand/60 active:bg-bg" : ""}`}>
              <div className={`text-xs ${active ? "text-brand" : "text-muted"}`}>{label}{active && " ✓"}</div>
              <div className="flex items-baseline gap-2 mt-1">
                <div className="text-xl font-semibold tabular-nums">{v == null ? "—" : `${v}${unit}`}</div>
                <div className={`text-xs whitespace-nowrap ${tone(d)}`}>{d == null ? "" : `${pct(d, unit ? 1 : 2)} 1w`}</div>
              </div>
              <Spark values={series.map((x) => x[key] as number | null)} at={at} />
            </Tile>
          );
        })}
      </div>
    </section>
  );
}

"use client";

import { CAPS, type Cap } from "@/lib/rules";
import type { BreadthBlock, BreadthPoint, IndexRow } from "@/lib/screener";
import { Segment, pct, tone } from "./ui";

const CARDS: { key: keyof BreadthBlock; label: string; unit: string }[] = [
  { key: "pctAboveEma20", label: "Above EMA 20", unit: "%" },
  { key: "pctAboveEma200", label: "Above EMA 200", unit: "%" },
  { key: "pctRsiAbove60", label: "RSI ≥ 60", unit: "%" },
  { key: "pctAbovePivot", label: "Above daily pivot", unit: "%" },
  { key: "pctNear52wHigh", label: "Near 52w high", unit: "%" },
  { key: "pctBreakout", label: "In a breakout", unit: "%" },
  { key: "advDecRatio", label: "Adv / Dec", unit: "" },
];

export function IndexStrip({ indices }: { indices: IndexRow[] }) {
  return (
    <div className="grid grid-cols-2 lg:grid-cols-4 border border-border rounded overflow-hidden text-sm">
      {indices.slice(0, 4).map((x) => (
        <div key={x.symbol} className="flex flex-wrap justify-between gap-x-3 px-3 py-2 bg-panel border-border odd:border-r lg:border-r lg:last:border-r-0">
          <span className="text-muted">{x.name}</span>
          <span className="tabular-nums">{x.currentClose.toLocaleString("en-IN")} <span className={tone(x.chg1d)}>{pct(x.chg1d, 2)}%</span></span>
        </div>
      ))}
    </div>
  );
}

/** A small trend line. Days without a value are bridged. */
function Spark({ values }: { values: (number | null | undefined)[] }) {
  const pts = values.flatMap((v, i) => (v == null ? [] : [[i, v]]));
  const lo = Math.min(...pts.map((p) => p[1])), span = Math.max(...pts.map((p) => p[1])) - lo || 1;
  return (
    <svg viewBox={`0 0 ${Math.max(values.length - 1, 1)} 100`} preserveAspectRatio="none" className="w-full h-full overflow-visible" aria-hidden>
      <polyline points={pts.map(([i, v]) => `${i},${(100 - ((v - lo) / span) * 100).toFixed(1)}`).join(" ")} fill="none" stroke="rgb(var(--brand))" strokeWidth={1.5} vectorEffect="non-scaling-stroke" strokeLinejoin="round" />
    </svg>
  );
}

export function Breadth({ points, cap, setCap }: { points: BreadthPoint[]; cap: Cap; setCap: (c: Cap) => void }) {
  const caps = CAPS.filter((c) => c === "all" || points[points.length - 1][c]);
  const series = points.map((p) => ({ date: p.date, ...(p[cap as "Large"] ?? p.all) }));
  const last = series[series.length - 1];
  const weekAgo = series[Math.max(0, series.length - 6)];
  const cards = CARDS.filter((c) => last[c.key] !== undefined); // older scans lack the newer tiles
  return (
    <section className="space-y-3">
      <div className="flex flex-wrap items-center gap-3">
        <div className="text-xs text-muted">Market health · {last.date}</div>
        <div className="sm:ml-auto">
          <Segment label="Company size" value={cap} onChange={setCap} options={caps.map((c) => [c, c === "all" ? "All" : c] as const)} />
        </div>
      </div>
      <div className={`grid grid-cols-2 sm:grid-cols-3 gap-3 ${cards.length > 5 ? "lg:grid-cols-4 xl:grid-cols-7" : "lg:grid-cols-5"}`}>
        {cards.map(({ key, label, unit }) => {
          const v = last[key] as number | null;
          const d = v != null && weekAgo[key] != null ? v - (weekAgo[key] as number) : null;
          return (
            <div key={key} className="bg-panel border border-border rounded p-3">
              <div className="text-xs text-muted">{label}</div>
              <div className="flex items-baseline gap-2 mt-1">
                <div className="text-xl font-semibold tabular-nums">{v == null ? "—" : `${v}${unit}`}</div>
                <div className={`text-xs ${tone(d)}`}>{d == null ? "" : `${pct(d, unit ? 1 : 2)} 1w`}</div>
              </div>
              <div className="h-10 mt-1">
                <Spark values={series.slice(-120).map((x) => x[key] as number | null)} />
              </div>
            </div>
          );
        })}
      </div>
    </section>
  );
}

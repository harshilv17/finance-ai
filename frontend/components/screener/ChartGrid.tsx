"use client";

import Link from "next/link";
import type { IChartApi } from "lightweight-charts";
import { useRef, useState } from "react";
import CandleChart, { CHART_EMAS, EMA_TOKEN, type ChartEma } from "@/components/CandleChart";
import { download, useStored } from "@/lib/lists";
import { price, ticker } from "@/lib/market";
import type { TF } from "@/lib/rules";
import type { Row } from "@/lib/screener";
import { token } from "@/lib/theme";
import { Segment, pct, quiet, tone } from "./ui";

const PAGE = 12;
type Prefs = { months: "3" | "6" | "12"; per: "1" | "2" | "3"; emas: ChartEma[]; rsi: boolean };

/** The filtered stocks as charts, a page at a time. Each chart is one API call, so pages stay small. */
export default function ChartGrid({ rows, tf, setTf }: { rows: Row[]; tf: TF; setTf: (t: TF) => void }) {
  const [p, setP] = useStored<Prefs>("fa:charts", { months: "6", per: "2", emas: [...CHART_EMAS], rsi: true });
  const [page, setPage] = useState(0);
  const charts = useRef(new Map<string, IChartApi>());
  const pages = Math.max(1, Math.ceil(rows.length / PAGE));
  const at = Math.min(page, pages - 1);
  const shown = rows.slice(at * PAGE, (at + 1) * PAGE);
  const bars = Math.max(20, Math.round((+p.months / 12) * (tf === "W" ? 52 : 252)));

  /** Every chart on this page in one image, in the same grid. */
  function exportPage() {
    const shots = shown.flatMap((r) => {
      const c = charts.current.get(r.symbol);
      return c ? [{ r, img: c.takeScreenshot() }] : [];
    });
    if (!shots.length) return;
    const [w, h, gap, cap] = [shots[0].img.width, shots[0].img.height, 24, 44], per = +p.per;
    const out = document.createElement("canvas");
    out.width = per * (w + gap) + gap;
    out.height = Math.ceil(shots.length / per) * (h + cap + gap) + gap;
    const g = out.getContext("2d")!;
    g.fillStyle = token("bg");
    g.fillRect(0, 0, out.width, out.height);
    g.fillStyle = token("paper");
    g.font = "600 26px sans-serif";
    shots.forEach(({ r, img }, i) => {
      const x = gap + (i % per) * (w + gap), y = gap + Math.floor(i / per) * (h + cap + gap);
      g.fillText(`${ticker(r.symbol)}  ${price(r.symbol, r.currentClose)}  ${pct(r.chg1d)}%`, x, y + 28);
      g.drawImage(img, x, y + cap);
    });
    out.toBlob((b) => b && download(`charts-${tf}-page${at + 1}.png`, b));
  }

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-3">
        <Segment label="Timeframe" value={tf} onChange={setTf} options={[["D", "Daily"], ["W", "Weekly"]]} />
        <Segment label="Period" value={p.months} onChange={(months) => setP({ ...p, months })} options={[["3", "3M"], ["6", "6M"], ["12", "1Y"]]} />
        <Segment label="Charts per row" value={p.per} onChange={(per) => setP({ ...p, per })} options={[["1", "1 a row"], ["2", "2"], ["3", "3"]]} />
        {CHART_EMAS.map((e) => (
          <label key={e} className="py-1.5 text-xs text-muted flex items-center gap-1.5 cursor-pointer">
            <input type="checkbox" checked={p.emas.includes(e)} onChange={() => setP({ ...p, emas: CHART_EMAS.filter((x) => (x === e) !== p.emas.includes(x)) })} style={{ accentColor: `rgb(var(--${EMA_TOKEN[e]}))` }} />
            EMA {e}
          </label>
        ))}
        <label className="py-1.5 text-xs text-muted flex items-center gap-1.5 cursor-pointer">
          <input type="checkbox" checked={p.rsi} onChange={() => setP({ ...p, rsi: !p.rsi })} />RSI
        </label>
        <button onClick={exportPage} className={`${quiet} ml-auto`}>Save page as image</button>
      </div>
      {shown.length === 0 && <div className="p-6 text-center text-muted border border-border rounded">No stocks match these filters.</div>}
      <div className={`grid gap-4 ${{ 1: "", 2: "lg:grid-cols-2", 3: "lg:grid-cols-2 xl:grid-cols-3" }[p.per]}`}>
        {shown.map((r) => (
          <section key={r.symbol} className="bg-panel border border-border rounded p-3 min-w-0">
            <div className="flex items-baseline gap-3 mb-1">
              <Link href={`/stock/${r.symbol}`} className="font-medium hover:text-brand">{ticker(r.symbol)}</Link>
              <span className="text-sm tabular-nums">{price(r.symbol, r.currentClose)} <span className={tone(r.chg1d)}>{pct(r.chg1d)}%</span></span>
              <span className="text-xs text-muted truncate ml-auto">{r.sector}</span>
            </div>
            <CandleChart symbol={r.symbol} tf={tf} bars={bars} emas={p.emas} rsi={p.rsi} height={p.per === "1" ? 460 : 320}
              onChart={(c) => { if (c) charts.current.set(r.symbol, c); else charts.current.delete(r.symbol); }} />
          </section>
        ))}
      </div>
      {pages > 1 && (
        <div className="flex items-center justify-center gap-4 text-sm text-muted">
          <button disabled={at === 0} onClick={() => setPage(at - 1)} className="hover:text-brand disabled:opacity-40">← Previous</button>
          <span className="tabular-nums">Page {at + 1} of {pages}</span>
          <button disabled={at === pages - 1} onClick={() => setPage(at + 1)} className="hover:text-brand disabled:opacity-40">Next →</button>
        </div>
      )}
    </div>
  );
}

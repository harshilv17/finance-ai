"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { MARKETS, price, ticker, type MarketId } from "@/lib/market";
import type { Row } from "@/lib/screener";
import { treemap } from "@/lib/treemap";
import { Segment, pct, tone } from "./ui";

/** The move that gets the full colour. A month moves further than a day. */
const FULL = { chg1d: 4, chg1w: 8, chg1m: 15 } as const;
type Span = keyof typeof FULL;
const LABEL = 18;
const MOST = 350; // the rest would be specks

const shade = (v: number | null, full: number) =>
  v == null ? "rgb(var(--border))" : `rgb(var(--${v >= 0 ? "accent" : "danger"}) / ${(0.1 + Math.min(Math.abs(v) / full, 1) * 0.46).toFixed(2)})`;
const worthText = (r: Row, { cur, locale, unit }: (typeof MARKETS)[MarketId]) => `${cur}${r.mcapCr!.toLocaleString(locale, { maximumFractionDigits: 0 })}${unit.replace(cur, "")}`;

/** The filtered stocks as tiles: size is the company's market value, colour its move, grouped by sector. The Stocks
 *  view holds the same numbers as a table. */
export default function MarketMap({ rows, market, onOpen, onSector }: {
  rows: Row[]; market: MarketId; onOpen: (symbol: string) => void; onSector: (sector: string) => void;
}) {
  const box = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({ w: 0, h: 0 });
  const [span, setSpan] = useState<Span>("chg1d");
  const [on, setOn] = useState<{ r: Row; x: number; y: number } | null>(null);
  useEffect(() => {
    const o = new ResizeObserver(([e]) => setSize({ w: e.contentRect.width, h: e.contentRect.height }));
    o.observe(box.current!);
    return () => o.disconnect();
  }, []);

  const big = useMemo(() => rows.filter((r) => r.mcapCr).sort((a, b) => b.mcapCr! - a.mcapCr!).slice(0, MOST), [rows]);
  const sectors = useMemo(() => {
    const by = new Map<string, Row[]>();
    for (const r of big) by.set(r.sector ?? "No sector", [...(by.get(r.sector ?? "No sector") ?? []), r]);
    const worth = (rs: Row[]) => rs.reduce((a, r) => a + r.mcapCr!, 0);
    const list = [...by].map(([name, rs]) => ({ name, rs, worth: worth(rs) })).sort((a, b) => b.worth - a.worth);
    return treemap(list.map((s) => s.worth), { x: 0, y: 0, ...size }).map((at, i) => {
      const head = at.w > 60 && at.h > 50 ? LABEL : 0;
      const tiles = treemap(list[i].rs.map((r) => r.mcapCr!), { x: 0, y: head, w: at.w - 2, h: at.h - head - 2 });
      return { ...list[i], at, head, tiles };
    });
  }, [big, size]);
  const bySymbol = useMemo(() => new Map(big.map((r) => [r.symbol, r])), [big]);
  const rowAt = (e: React.SyntheticEvent) => bySymbol.get((e.target as Element).closest<HTMLElement>("[data-s]")?.dataset.s ?? "");

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-3">
        <Segment label="Colour by move over" value={span} onChange={setSpan} options={[["chg1d", "1 day"], ["chg1w", "1 week"], ["chg1m", "1 month"]]} />
        <div className="flex items-center gap-2 text-xs text-muted tabular-nums" aria-hidden>
          −{FULL[span]}%
          <span className="flex">{[-1, -0.5, -0.1, 0.1, 0.5, 1].map((k) => <i key={k} className="w-5 h-3" style={{ background: shade(k * FULL[span], FULL[span]) }} />)}</span>
          +{FULL[span]}%
        </div>
        <span className="text-xs text-muted sm:ml-auto">{big.length < rows.length ? `The ${big.length} largest of these stocks. ` : ""}Size is market value.</span>
      </div>
      <div ref={box} className="relative h-[70vh] min-h-[24rem] cursor-pointer select-none" role="img"
        aria-label={`Map of ${big.length} stocks by market value and price move. The Stocks view lists the same data.`}
        onPointerMove={(e) => { const r = rowAt(e); setOn(r && e.pointerType === "mouse" ? { r, x: e.clientX, y: e.clientY } : null); }}
        onPointerLeave={() => setOn(null)}
        onClick={(e) => { const r = rowAt(e); if (r) onOpen(r.symbol); }}>
        {sectors.map((s) => (
          <div key={s.name} className="absolute" style={{ left: s.at.x, top: s.at.y, width: s.at.w - 2, height: s.at.h - 2 }}>
            {s.head > 0 && (
              <button onClick={(e) => { e.stopPropagation(); onSector(s.name); }} title={`Show only ${s.name}`}
                className="block w-full h-[18px] text-left text-[11px] leading-[18px] text-muted truncate hover:text-brand">{s.name}</button>
            )}
            {s.rs.map((r, i) => {
              const t = s.tiles[i];
              if (!t) return null;
              const name = ticker(r.symbol), fits = t.w > name.length * 6.7 + 2 && t.h > 16;
              return (
                <div key={r.symbol} data-s={r.symbol} className="absolute overflow-hidden rounded-[2px] flex flex-col items-center justify-center text-paper hover:ring-2 ring-paper ring-inset"
                  style={{ left: t.x, top: t.y, width: Math.max(t.w - 1.5, 1), height: Math.max(t.h - 1.5, 1), background: shade(r[span], FULL[span]) }}>
                  {fits && <span className="font-medium leading-tight" style={{ fontSize: Math.min(22, Math.max(11, t.w / (name.length + 2))) }}>{name}</span>}
                  {fits && t.h > 34 && <span className="text-[11px] tabular-nums">{pct(r[span])}%</span>}
                </div>
              );
            })}
          </div>
        ))}
        {!big.length && size.w > 0 && <p className="absolute inset-0 grid place-items-center text-sm text-muted cursor-default">None of these stocks has a market value on record.</p>}
      </div>
      {on && (
        <div className="fixed z-50 pointer-events-none w-60 bg-panel border border-border rounded-lg shadow-xl p-3 text-sm"
          style={{ left: Math.min(on.x + 14, innerWidth - 256), top: on.y + 150 > innerHeight ? on.y - 140 : on.y + 14 }}>
          <div className="flex justify-between gap-3 font-medium"><span>{ticker(on.r.symbol)}</span><span className="tabular-nums">{price(on.r.symbol, on.r.currentClose)}</span></div>
          <div className="text-xs text-muted truncate">{on.r.name}</div>
          <dl className="mt-2 grid grid-cols-3 text-xs tabular-nums">
            {(["chg1d", "chg1w", "chg1m"] as const).map((k) => <div key={k}><dt className="text-muted">{{ chg1d: "1 day", chg1w: "1 week", chg1m: "1 month" }[k]}</dt><dd className={tone(on.r[k])}>{pct(on.r[k])}%</dd></div>)}
          </dl>
          <div className="mt-2 text-xs text-muted">{on.r.sector} · {worthText(on.r, MARKETS[market])}</div>
        </div>
      )}
    </div>
  );
}

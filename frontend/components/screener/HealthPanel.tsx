"use client";

import Link from "next/link";
import { useMemo, useState } from "react";
import { healthCheck, score } from "@/lib/health";
import { LIST_IDS, parseHoldings, type Holding, type Lists } from "@/lib/lists";
import { price, resolve, ticker } from "@/lib/market";
import type { Row } from "@/lib/screener";
import { Dialog, Segment, field, pct, tone } from "./ui";

/** Pass/fail review of one stock, a watchlist, or holdings from a broker file. */
export default function HealthPanel({ open, onClose, rows, symbol, setSymbol, lists }: {
  open: boolean; onClose: () => void; rows: Row[]; symbol: string; setSymbol: (s: string) => void; lists: Lists;
}) {
  const [tab, setTab] = useState<"stock" | "lists" | "holdings">("stock");
  const [held, setHeld] = useState<Holding[] | null>(null);
  const by = useMemo(() => new Map(rows.map((r) => [r.symbol, r])), [rows]);
  const row = by.get(resolve(symbol.toUpperCase().trim(), by) ?? "");
  const show = (s: string) => {
    setSymbol(s);
    setTab("stock");
  };
  return (
    <Dialog open={open} onClose={onClose} title="Health check">
      <div className="px-5 pt-4 shrink-0">
        <Segment label="What to check" value={tab} onChange={setTab} options={[["stock", "One stock"], ["lists", "My watchlists"], ["holdings", "My holdings"]]} />
      </div>
      <div className="overflow-y-auto px-5 py-4 min-h-[22rem]">
        {tab === "stock" && (
          <>
            <input data-focus list="hc-symbols" value={symbol} onChange={(e) => setSymbol(e.target.value.toUpperCase())} placeholder="Type a symbol, e.g. TCS" aria-label="Symbol" className={`${field} w-full mb-4`} />
            <datalist id="hc-symbols">{rows.map((r) => <option key={r.symbol} value={ticker(r.symbol)}>{r.name}</option>)}</datalist>
            {row ? <One r={row} /> : <p className="text-sm text-muted">{symbol ? `${symbol} is not in the latest scan.` : "Pick a stock to see what passes and what fails."}</p>}
          </>
        )}
        {tab === "lists" && LIST_IDS.map((id) => {
          const syms = Object.keys(lists[id].items);
          return (
            <section key={id} className="mb-6">
              <h3 className="text-sm font-semibold mb-2">{lists[id].name}</h3>
              {syms.length ? <Many items={syms.map((s) => ({ symbol: s, qty: null, avg: null }))} by={by} onPick={show} /> : <p className="text-sm text-muted">Empty. Use the A, B and C buttons in the table to add stocks.</p>}
            </section>
          );
        })}
        {tab === "holdings" && (
          <>
            <label className="block border border-dashed border-border rounded-lg p-5 text-sm mb-4 cursor-pointer hover:border-brand">
              <span className="font-medium">Choose your broker&apos;s holdings CSV</span>
              <span className="block text-muted text-xs mt-1">It is read in this browser and never uploaded. It is gone when you reload the page.</span>
              <input type="file" accept=".csv,text/csv" className="mt-3 block text-xs" onChange={async (e) => { const f = e.target.files?.[0]; if (f) setHeld(parseHoldings(await f.text())); }} />
            </label>
            {held && (held.length ? <Many items={held} by={by} onPick={show} /> : <p className="text-sm text-danger">No symbol column found in that file. Export holdings as CSV and try again.</p>)}
          </>
        )}
      </div>
    </Dialog>
  );
}

function One({ r }: { r: Row }) {
  const checks = healthCheck(r);
  const s = score(checks);
  return (
    <>
      <div className="flex flex-wrap items-baseline gap-x-3 mb-4">
        <Link href={`/stock/${r.symbol}`} className="text-xl font-semibold hover:text-brand">{ticker(r.symbol)}</Link>
        <span className="tabular-nums">{price(r.symbol, r.currentClose)} <span className={tone(r.chg1d)}>{pct(r.chg1d)}%</span></span>
        <span className="text-sm text-muted">{r.name} · {r.sector}</span>
      </div>
      <div className="grid sm:grid-cols-2 gap-x-8 gap-y-6">
        {([[true, "Passes", s.good, "✓", "text-accent"], [false, "Fails", s.bad, "✗", "text-danger"]] as const).map(([ok, title, n, mark, c]) => (
          <section key={title}>
            <h3 className={`text-sm font-semibold flex justify-between border-b border-border pb-1.5 ${c}`}>{title}<span>{n}</span></h3>
            <ul>{checks.filter((x) => x.ok === ok).map((x) => (
              <li key={x.text} className="text-sm py-2 border-b border-border/60 flex gap-2"><span className={c} aria-hidden>{mark}</span>{x.text}</li>
            ))}</ul>
          </section>
        ))}
      </div>
    </>
  );
}

function Many({ items, by, onPick }: { items: Holding[]; by: Map<string, Row>; onPick: (s: string) => void }) {
  const known = items.flatMap((h) => {
    const r = by.get(resolve(h.symbol, by) ?? "");
    return r ? [{ h, r, s: score(healthCheck(r)) }] : [];
  }).sort((a, b) => a.s.good - a.s.bad - (b.s.good - b.s.bad));
  const missing = items.filter((h) => !resolve(h.symbol, by)).map((h) => h.symbol);
  const cost = known.some((k) => k.h.avg);
  return (
    <>
      <table className="w-full text-sm tabular-nums">
        <thead className="text-xs text-muted text-right">
          <tr><th className="text-left py-1.5 font-normal">Weakest first</th><th className="font-normal">1D %</th><th className="font-normal">1M %</th><th className="font-normal">Stage 2</th><th className="font-normal">RS</th>{cost && <th className="font-normal">Your gain %</th>}<th className="font-normal">Pass / fail</th></tr>
        </thead>
        <tbody className="text-right">
          {known.map(({ h, r, s }) => {
            const gain = h.avg ? (r.currentClose / h.avg - 1) * 100 : null;
            return (
              <tr key={r.symbol} className="border-t border-border">
                <td className="text-left py-2"><button onClick={() => onPick(r.symbol)} className="font-medium hover:text-brand">{ticker(r.symbol)}</button></td>
                <td className={tone(r.chg1d)}>{pct(r.chg1d)}</td>
                <td className={tone(r.chg1m)}>{pct(r.chg1m)}</td>
                <td>{r.stage2Score}/7</td>
                <td>{r.rsRankScore?.toFixed(0) ?? "—"}</td>
                {cost && <td className={tone(gain)}>{pct(gain)}</td>}
                <td><span className="text-accent">{s.good}</span> / <span className="text-danger">{s.bad}</span></td>
              </tr>
            );
          })}
        </tbody>
      </table>
      {missing.length > 0 && <p className="text-xs text-muted mt-3">Not in the scan: {missing.join(", ")}</p>}
    </>
  );
}

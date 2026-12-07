"use client";

import { useEffect, useState } from "react";
import { useParams } from "next/navigation";
import Link from "next/link";
import PriceChart from "@/components/PriceChart";
import Research from "@/components/Research";
import Technicals from "@/components/Technicals";
import { fetchChart, fetchTechnicals, type Chart, type Row } from "@/lib/screener";

const chg = (v: number | null, label: string) =>
  v == null ? null : (
    <span className={v >= 0 ? "text-accent" : "text-danger"}>
      {v >= 0 ? "+" : ""}
      {v.toFixed(2)}% <span className="text-neutral-500">{label}</span>
    </span>
  );

export default function StockPage() {
  const symbol = String(useParams<{ symbol: string }>().symbol).toUpperCase();
  const [row, setRow] = useState<Row | null>(null);
  const [chart, setChart] = useState<Chart | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [auto, setAuto] = useState(false);
  useEffect(() => setAuto(new URLSearchParams(window.location.search).has("research")), []);

  useEffect(() => {
    fetchTechnicals(symbol).then(setRow).catch((e) => setErr(String(e.message ?? e)));
    fetchChart(symbol).then(setChart).catch(() => {});
  }, [symbol]);

  return (
    <main className="max-w-7xl mx-auto px-4 py-8 space-y-6">
      <Link href="/screener" className="text-sm text-neutral-500 hover:text-accent">
        ← Screener
      </Link>

      <header className="flex flex-wrap items-baseline gap-x-4 gap-y-1">
        <div>
          <h1 className="font-display text-3xl font-bold tracking-tight">{row?.name ?? symbol}</h1>
          <div className="text-sm text-neutral-500">
            {symbol} · NSE{row ? ` · ${row.sector} · ${row.marketCap ?? "—"} cap` : ""}
          </div>
        </div>
        {row && (
          <div className="ml-auto text-right">
            <div className="text-3xl font-bold tabular-nums">₹{row.currentClose.toLocaleString("en-IN")}</div>
            <div className="text-sm flex gap-3 justify-end">
              {chg(row.chg1d, "1D")}
              {chg(row.chg1m, "1M")}
            </div>
          </div>
        )}
      </header>

      {err && (
        <div className="bg-panel border border-border rounded p-3 text-sm text-neutral-400">
          {symbol} is not in tonight&apos;s scan. The research agent still works for any NSE symbol.
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-5 gap-6">
        <section className="lg:col-span-3 space-y-6">
          {chart && (
            <div className="bg-panel border border-border rounded p-5">
              <div className="text-xs text-neutral-500 mb-3">Price · 1Y · daily EMAs</div>
              <PriceChart chart={chart} />
            </div>
          )}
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

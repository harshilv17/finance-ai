"use client";

import dynamic from "next/dynamic";
import Link from "next/link";
import { useState } from "react";
import { healthCheck } from "@/lib/health";
import { LIST_IDS, type ListId, type Lists } from "@/lib/lists";
import { MARKETS, marketOf } from "@/lib/market";
import type { TF } from "@/lib/rules";
import type { Row } from "@/lib/screener";
import { Segment, day, pct, tone } from "./ui";

// Brings the chart library, so it waits until a stock is opened.
const CandleChart = dynamic(() => import("@/components/CandleChart"), { loading: () => <div className="bone h-[280px] rounded" /> });

/** One stock, opened in place: chart, key numbers and every check in words. It has no scroll of its own. */
export default function StockDetail({ r, lists, toggleList, tf: from }: { r: Row; lists: Lists; toggleList: (id: ListId, r: Row) => void; tf: TF }) {
  const [tf, setTf] = useState(from);
  const m = MARKETS[marketOf(r.symbol)], checks = healthCheck(r);
  const facts: [string, string, string?][] = [
    ["Strength, of 99", r.rsRankScore?.toFixed(0) ?? "—"], ["Uptrend rules", `${r.stage2Score} of 7`], ["RSI", r.rsi?.toFixed(0) ?? "—"], ["Usual volume", r.volRatio == null ? "—" : `${r.volRatio.toFixed(1)}×`],
    ["1 week", `${pct(r.chg1w)}%`, tone(r.chg1w)], ["1 month", `${pct(r.chg1m)}%`, tone(r.chg1m)], ["From year's high", `${pct(r.w52HighDist, 0)}%`], ["Next results", day(r.nextEarn)],
    ["P/E", r.pe?.toFixed(1) ?? "—"], ["Return on equity", r.roe == null ? "—" : `${r.roe.toFixed(0)}%`], ["Debt to equity", r.de == null ? "—" : `${r.de.toFixed(0)}%`],
    ["Company value", r.mcapCr == null ? "—" : `${m.cur}${Intl.NumberFormat("en", { notation: "compact", maximumFractionDigits: 1 }).format(r.mcapCr)}${m.cur === "$" ? "M" : " Cr"}`],
  ];
  const list = (ok: boolean) => checks.filter((c) => c.ok === ok).map((c) => <li key={c.text} className="py-1 text-[15px] leading-snug">{c.text}</li>);
  return (
    <div className="space-y-7 pb-8 pt-2">
      <div className="grid gap-x-10 gap-y-6 lg:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
        <div className="min-w-0">
          <Segment label="Timeframe" value={tf} onChange={setTf} options={[["D", "Daily"], ["W", "Weekly"]]} />
          <div className="mt-3"><CandleChart symbol={r.symbol} tf={tf} bars={tf === "W" ? 104 : 126} emas={[20, 50, 200]} rsi={false} height={280} /></div>
        </div>
        <dl className="grid grid-cols-3 content-start gap-x-4 gap-y-5 tabular-nums sm:grid-cols-4 lg:grid-cols-3">
          {facts.map(([k, v, c]) => <div key={k} className="min-w-0"><dd className={`truncate text-lg font-semibold ${c ?? ""}`}>{v}</dd><dt className="text-xs text-muted">{k}</dt></div>)}
        </dl>
      </div>
      <div className="grid gap-x-10 gap-y-5 sm:grid-cols-2">
        <section><h3 className="font-display text-lg font-bold">Checks it passes</h3><ul className="mt-1">{list(true)}</ul></section>
        <section><h3 className="font-display text-lg font-bold">Checks it fails</h3><ul className="mt-1">{list(false)}</ul></section>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <Link href={`/stock/${encodeURIComponent(r.symbol)}`} className="grid h-11 place-items-center rounded-full bg-paper px-6 font-semibold text-bg">Open full page</Link>
        {LIST_IDS.map((id) => {
          const on = r.symbol in lists[id].items;
          return <button key={id} aria-pressed={on} onClick={() => toggleList(id, r)} className={`h-11 max-w-[12rem] truncate rounded-full border-2 border-paper px-4 text-sm font-semibold ${on ? "bg-paper text-bg" : "hover:bg-panel"}`}>{on ? "In" : "Add to"} {lists[id].name}</button>;
        })}
      </div>
    </div>
  );
}

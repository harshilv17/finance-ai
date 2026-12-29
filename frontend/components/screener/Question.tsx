"use client";

import { ADJ, SORTS, isQuietRule, quietAmount, sayRule } from "@/lib/ask";
import type { MarketId } from "@/lib/market";
import { BY_ID, defaults, type Setup } from "@/lib/rules";
import type { Sort } from "./StockTable";

const SIZES = ["all", "Large", "Mid", "Small", "Micro", "Nano", "SME"] as const;
const QUICK: [string, string][] = [["breakout", "Broke out"], ["stage2", "In an uptrend"], ["rsA", "Leaders"], ["near", "Near high"], ["vol", "Heavy volume"]];

/** A word in the sentence that is also a menu. The browser's own picker sits invisibly on top, so phones get their wheel. */
function Word({ text, set, label, value, options, onPick }: { text: string; set: boolean; label: string; value: string; options: [string, string][]; onPick: (v: string) => void }) {
  return (
    <span className={`relative inline-block border-b-[3px] leading-[1.02] transition-colors focus-within:border-dashed ${set ? "border-paper" : "border-paper/30 text-paper/55 hover:text-paper"}`}>
      {text}
      <select aria-label={label} value={value} onChange={(e) => onPick(e.target.value)} className="absolute inset-0 h-full w-full cursor-pointer opacity-0 text-base">
        {options.map(([v, t]) => <option key={v} value={v}>{t}</option>)}
      </select>
    </span>
  );
}

/** The screener as one sentence people can edit. Pale words are choices not made yet. */
export default function Question({ count, market, setMarket, setup, setSetup, sort, setSort, sectors, sortLabel, openRules }: {
  count: number | null; market: MarketId; setMarket: (m: MarketId) => void; setup: Setup; setSetup: (s: Setup) => void;
  sort: Sort; setSort: (s: Sort) => void; sectors: string[]; sortLabel: string; openRules: (focus?: string) => void;
}) {
  const conditions = Object.entries(setup.on).filter(([id, p]) => !isQuietRule(id, p));
  const drop = (id: string) => setSetup({ ...setup, on: Object.fromEntries(Object.entries(setup.on).filter(([k]) => k !== id)) });
  const toggle = (id: string) => (setup.on[id] ? drop(id) : setSetup({ ...setup, on: { ...setup.on, [id]: defaults(id) } }));
  const thin = Object.entries(setup.on).some(([id, p]) => isQuietRule(id, p));
  const at = SORTS.findIndex(([, s]) => s.key === sort.key && s.dir === sort.dir);
  const sizes = SIZES.filter((s) => market === "IN" || s !== "SME");
  return (
    <div>
      <h1 className="max-w-[20em] font-display text-[clamp(1.85rem,7.4vw,2.6rem)] font-extrabold leading-[1.18] tracking-[-0.03em] lg:text-[clamp(2.6rem,3.7vw,3.7rem)]">
        <span aria-live="polite" className="tabular-nums">{count == null ? "" : `${count.toLocaleString("en-IN")} `}</span>
        <Word label="Market" set value={market} text={ADJ[market]} options={[["IN", "Indian"], ["US", "US"]]} onPick={(v) => setMarket(v as MarketId)} />
        {count === 1 ? " stock of " : " stocks of "}
        <Word label="Company size" set={setup.cap !== "all"} value={setup.cap} text={setup.cap === "all" ? "any size" : setup.cap === "SME" ? "SME size" : `${setup.cap.toLowerCase()} size`}
          options={sizes.map((s) => [s, s === "all" ? "Any size" : s])} onPick={(cap) => setSetup({ ...setup, cap: cap as Setup["cap"] })} />
        {" in "}
        <Word label="Sector" set={!!setup.sector} value={setup.sector} text={setup.sector || "any sector"} options={[["", "Any sector"], ...sectors.map((s): [string, string] => [s, s])]} onPick={(sector) => setSetup({ ...setup, sector })} />
        {conditions.map(([id, p], i) => (
          <span key={id}>
            {i === 0 ? " with " : i === conditions.length - 1 ? " and " : ", "}
            <span className="inline-flex items-baseline">
              <button onClick={() => openRules(id)} title={BY_ID.get(id)?.hint} className="border-b-[3px] border-paper text-left leading-[1.02] hover:border-dashed">{sayRule(id, p)}</button>
              <button onClick={() => drop(id)} aria-label={`Remove: ${sayRule(id, p)}`} className="-mr-1 grid h-7 w-6 shrink-0 self-start place-items-center rounded-full text-xl font-semibold leading-none tracking-normal text-paper/60 hover:text-paper">×</button>
            </span>
          </span>
        ))}
        {", "}
        <Word label="Order" set value={String(at)} text={at < 0 ? `by ${sortLabel}` : SORTS[at][0]} options={[...(at < 0 ? [["-1", `By ${sortLabel}`] as [string, string]] : []), ...SORTS.map(([t], i): [string, string] => [String(i), t])]}
          onPick={(v) => +v >= 0 && setSort(SORTS[+v][1])} />.
      </h1>
      <div className="mt-6 flex flex-wrap items-center gap-2">
        {QUICK.map(([id, text]) => (
          <button key={id} aria-pressed={!!setup.on[id]} title={BY_ID.get(id)!.hint} onClick={() => toggle(id)}
            className={`h-10 rounded-full border-2 border-paper px-3 text-sm sm:px-4 sm:text-[15px] font-semibold transition-colors ${setup.on[id] ? "bg-paper text-bg" : "hover:bg-panel"}`}>{text}</button>
        ))}
        <button onClick={() => openRules()} className="h-10 px-2 text-[15px] font-semibold underline decoration-2 underline-offset-4">More filters</button>
        {conditions.length > 1 && <button onClick={() => setSetup({ ...setup, on: thin ? { liquid: [5] } : {} })} className="h-10 px-2 text-[15px] underline underline-offset-4">Start over</button>}
      </div>
      <p className="mt-4 text-sm text-muted">
        {thin ? `Stocks that traded under ${quietAmount(market)} today are left out. ` : "Includes stocks that are hard to buy or sell. "}
        <button onClick={() => (thin ? drop("liquid") : toggle("liquid"))} className="py-1 font-semibold text-paper underline underline-offset-4">{thin ? "Include them" : "Leave them out"}</button>
      </p>
    </div>
  );
}

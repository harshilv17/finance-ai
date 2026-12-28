"use client";

import Link from "next/link";
import { Fragment, memo, useMemo, useState } from "react";
import { LIST_IDS, type ListId, type Lists } from "@/lib/lists";
import { ticker } from "@/lib/market";
import type { Row } from "@/lib/screener";
import type { TF } from "@/lib/rules";
import { useFit } from "./fit";
import { COL, type Col, type ColCtx } from "./columns";
import StockDetail from "./StockDetail";

const PAGE = 100;
const FIRST = 50; // painting more than this makes every filter tap feel slow on a phone
export type Sort = { key: string; dir: 1 | -1 };

type RowProps = {
  r: Row; shown: Col[]; ctx: ColCtx; lists: Lists;
  toggleList: (id: ListId, r: Row) => void; setNote: (symbol: string, text: string) => void; onOpen: (symbol: string) => void; picked: boolean;
};
/** Its own component so React can pause between rows, and skip the ones a new filter keeps. The handlers change on
 *  every render but only read lists and notes (in ctx), so they are left out of the comparison. */
const StockRow = memo(function StockRow({ r, shown, ctx, lists, toggleList, setNote, onOpen, picked }: RowProps) {
  return (
    <tr data-row={r.symbol} onClick={(e) => { if (!(e.target as Element).closest("a, button, input")) onOpen(r.symbol); }}
      className="scroll-mt-28 border-t border-border cursor-pointer hover:bg-panel">
      <td className="py-2 pr-3">
        {/* A plain press opens it in place. ⌘, Ctrl or middle click still opens the stock's page in a new tab. */}
        <Link href={`/stock/${r.symbol}`} prefetch={false} className="font-medium hover:text-brand"
          onClick={(e) => { if (e.metaKey || e.ctrlKey || e.shiftKey) return; e.preventDefault(); onOpen(r.symbol); }}>{ticker(r.symbol)}</Link>
        <div className="text-xs text-muted truncate max-w-[8rem] sm:max-w-[190px]"><span title={r.name ?? undefined}>{r.sector ?? "No sector"} · {r.marketCap ?? "—"}</span></div>
      </td>
      <td className="px-2 py-2 whitespace-nowrap max-sm:hidden">
        {LIST_IDS.map((id) => {
          const on = r.symbol in lists[id].items;
          return (
            <button key={id} aria-pressed={on} aria-label={`${lists[id].name}: ${r.symbol}`} title={`${on ? "Remove from" : "Add to"} ${lists[id].name}`} onClick={() => toggleList(id, r)}
              className={`w-7 h-7 mr-0.5 rounded text-xs border ${on ? "bg-paper text-bg border-brand font-bold" : "border-border text-muted/70 hover:text-paper"}`}>
              {id}
            </button>
          );
        })}
      </td>
      {shown.map((c) => (
        <td key={c.key} className={`px-1.5 py-2 sm:px-3 ${c.key === "signals" ? "" : "whitespace-nowrap"} ${c.text ? "text-left" : "text-right"} ${c.cls?.(r, ctx) ?? ""}`}>
          {c.key === "note" ? (
            <input key={ctx.notes[r.symbol] ?? ""} defaultValue={ctx.notes[r.symbol] ?? ""} maxLength={500} placeholder="Add a note" aria-label={`Note on ${r.symbol}`}
              onBlur={(e) => e.target.value.trim() !== (ctx.notes[r.symbol] ?? "") && setNote(r.symbol, e.target.value.trim())}
              onKeyDown={(e) => e.key === "Enter" && e.currentTarget.blur()}
              className="bg-transparent w-44 py-1 text-base sm:text-sm border-b border-transparent hover:border-border focus:border-brand outline-none placeholder:text-muted/40" />
          ) : c.cell ? c.cell(r, ctx) : String(c.v(r, ctx) ?? "—")}
        </td>
      ))}
    </tr>
  );
}, (a, b) => a.r === b.r && a.shown === b.shown && a.ctx === b.ctx && a.lists === b.lists && a.picked === b.picked);

/** Pixels a column needs, where that is not the usual 88. */
export const WIDE: Record<string, number> = { signals: 190, rsHist: 170, emas: 130, note: 200, boPct: 104, rsRankScore: 92, turnoverCr: 100, mcapCr: 112, lastEarn: 100, nextEarn: 104 };
export default function StockTable({ rows, cols, ctx, sort, setSort, lists, toggleList, setNote, onOpen, open, tf, empty }: {
  rows: Row[]; cols: string[]; ctx: ColCtx; sort: Sort; setSort: (s: Sort) => void;
  lists: Lists; toggleList: (id: ListId, r: Row) => void; setNote: (symbol: string, text: string) => void;
  onOpen: (symbol: string | null) => void; open: string | null; tf: TF; empty: React.ReactNode;
}) {
  const [limit, setLimit] = useState(FIRST);
  const every = useMemo(() => cols.flatMap((k) => COL.get(k) ?? []).filter((c) => !c.only || c.only === ctx.market), [cols.join(), ctx.market]); // eslint-disable-line react-hooks/exhaustive-deps
  const { box, start, end, pager } = useFit(every.map((c) => WIDE[c.key] ?? 88), [140, 320]);
  const shown = useMemo(() => every.slice(start, end), [every, start, end]);
  const head = (key: string, label: string, text: boolean | undefined, hint?: string) => (
    <th key={key} scope="col" title={hint} aria-sort={sort.key === key ? (sort.dir === 1 ? "ascending" : "descending") : undefined}
      className={`bg-bg py-1.5 font-normal whitespace-nowrap ${key === "symbol" ? "pr-3" : "px-1.5 sm:px-3"} ${text ? "text-left" : "text-right"}`}>
      <button className={`py-1 min-w-6 hover:text-paper ${sort.key === key ? "font-semibold text-paper" : ""}`} onClick={() => setSort({ key, dir: sort.key === key ? (-sort.dir as 1 | -1) : text ? 1 : -1 })}>
        {label}{sort.key === key ? (sort.dir === 1 ? " ↑" : " ↓") : ""}
      </button>
    </th>
  );
  return (
    <div ref={box}>
      {pager}
      <table className="w-full text-sm tabular-nums">
        <thead className="sticky top-[var(--nav,4rem)] z-10 bg-bg text-muted text-xs shadow-[0_1px_0_rgb(var(--border))] transition-[top] duration-300">
          <tr>
            {head("symbol", "Stock", true)}
            <th scope="col" className="bg-bg px-2 py-2 font-normal max-sm:hidden" title="Your watchlists">Lists</th>
            {shown.map((c) => head(c.key, c.label(ctx), c.text, c.hint))}
          </tr>
        </thead>
        <tbody>
          {rows.slice(0, limit).map((r) => (
            <Fragment key={r.symbol}>
              <StockRow {...{ r, shown, ctx, lists, toggleList, setNote }} onOpen={(s) => onOpen(open === s ? null : s)} picked={r.symbol === open} />
              {r.symbol === open && <tr><td colSpan={shown.length + 2} className="whitespace-normal"><StockDetail r={r} lists={lists} toggleList={toggleList} tf={tf} /></td></tr>}
            </Fragment>
          ))}
        </tbody>
      </table>
      {rows.length === 0 && empty}
      {rows.length > limit && <button onClick={() => setLimit(limit + PAGE)} className="mt-6 h-12 w-full rounded-full border-2 border-paper font-semibold hover:bg-paper hover:text-bg">Show {Math.min(PAGE, rows.length - limit)} more of {rows.length.toLocaleString("en-IN")}</button>}
    </div>
  );
}

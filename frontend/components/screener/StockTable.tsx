"use client";

import Link from "next/link";
import { memo, useMemo, useState } from "react";
import { LIST_IDS, type ListId, type Lists } from "@/lib/lists";
import { ticker } from "@/lib/market";
import type { Row } from "@/lib/screener";
import { COL, type Col, type ColCtx } from "./columns";

const PAGE = 100;
const FIRST = 50; // painting more than this makes every filter tap feel slow on a phone
export type Sort = { key: string; dir: 1 | -1 };

type RowProps = {
  r: Row; shown: Col[]; ctx: ColCtx; lists: Lists;
  toggleList: (id: ListId, r: Row) => void; setNote: (symbol: string, text: string) => void; onCheck: (symbol: string) => void;
};
/** Its own component so React can pause between rows, and skip the ones a new filter keeps. The handlers change on
 *  every render but only read lists and notes (in ctx), so they are left out of the comparison. */
const StockRow = memo(function StockRow({ r, shown, ctx, lists, toggleList, setNote, onCheck }: RowProps) {
  return (
    <tr className="group border-t border-border hover:bg-panel">
      <td className="px-3 py-2 sticky left-0 z-10 bg-bg group-hover:bg-panel">
        <div className="flex items-center gap-2">
          <Link href={`/stock/${r.symbol}`} className="font-medium hover:text-brand">{ticker(r.symbol)}</Link>
          <button onClick={() => onCheck(r.symbol)} aria-label={`Health check for ${r.symbol}`} title="Health check"
            className="text-[11px] text-muted border border-border rounded px-1 hover:text-brand hover:border-brand">check</button>
        </div>
        <div className="text-xs text-muted truncate max-w-[11rem] sm:max-w-[220px]"><span title={r.name ?? undefined}>{r.sector ?? "No sector"} · {r.marketCap ?? "—"}</span></div>
      </td>
      <td className="px-2 py-2 whitespace-nowrap">
        {LIST_IDS.map((id) => {
          const on = r.symbol in lists[id].items;
          return (
            <button key={id} aria-pressed={on} aria-label={`${lists[id].name}: ${r.symbol}`} title={`${on ? "Remove from" : "Add to"} ${lists[id].name}`} onClick={() => toggleList(id, r)}
              className={`w-5 h-5 mr-0.5 rounded text-[11px] border ${on ? "bg-brand text-bg border-brand font-bold" : "border-border text-muted/70 hover:text-paper"}`}>
              {id}
            </button>
          );
        })}
      </td>
      {shown.map((c) => (
        <td key={c.key} className={`px-3 py-2 ${c.key === "signals" ? "" : "whitespace-nowrap"} ${c.text ? "text-left" : "text-right"} ${c.cls?.(r, ctx) ?? ""}`}>
          {c.key === "note" ? (
            <input key={ctx.notes[r.symbol] ?? ""} defaultValue={ctx.notes[r.symbol] ?? ""} maxLength={500} placeholder="Add a note" aria-label={`Note on ${r.symbol}`}
              onBlur={(e) => e.target.value.trim() !== (ctx.notes[r.symbol] ?? "") && setNote(r.symbol, e.target.value.trim())}
              onKeyDown={(e) => e.key === "Enter" && e.currentTarget.blur()}
              className="bg-transparent w-44 border-b border-transparent hover:border-border focus:border-brand outline-none placeholder:text-muted/40" />
          ) : c.cell ? c.cell(r, ctx) : String(c.v(r, ctx) ?? "—")}
        </td>
      ))}
    </tr>
  );
}, (a, b) => a.r === b.r && a.shown === b.shown && a.ctx === b.ctx && a.lists === b.lists);

export default function StockTable({ rows, cols, ctx, sort, setSort, lists, toggleList, setNote, onCheck }: {
  rows: Row[]; cols: string[]; ctx: ColCtx; sort: Sort; setSort: (s: Sort) => void;
  lists: Lists; toggleList: (id: ListId, r: Row) => void; setNote: (symbol: string, text: string) => void; onCheck: (symbol: string) => void;
}) {
  const [limit, setLimit] = useState(FIRST);
  const shown = useMemo(() => cols.flatMap((k) => COL.get(k) ?? []).filter((c) => !c.only || c.only === ctx.market), [cols.join(), ctx.market]); // eslint-disable-line react-hooks/exhaustive-deps
  const head = (key: string, label: string, text: boolean | undefined, hint?: string, sticky?: boolean) => (
    <th key={key} scope="col" title={hint} aria-sort={sort.key === key ? (sort.dir === 1 ? "ascending" : "descending") : undefined}
      className={`px-3 py-2 font-normal whitespace-nowrap bg-panel ${text ? "text-left" : "text-right"} ${sticky ? "sticky left-0 z-10" : ""}`}>
      <button className="hover:text-paper" onClick={() => setSort({ key, dir: sort.key === key ? (-sort.dir as 1 | -1) : text ? 1 : -1 })}>
        {label}{sort.key === key ? (sort.dir === 1 ? " ↑" : " ↓") : ""}
      </button>
    </th>
  );
  return (
    <>
      <table className="w-full text-sm tabular-nums">
        <thead className="bg-panel text-muted text-xs">
          <tr>
            {head("symbol", "Symbol", true, undefined, true)}
            <th scope="col" className="px-2 py-2 font-normal bg-panel" title="Your watchlists">Lists</th>
            {shown.map((c) => head(c.key, c.label(ctx), c.text, c.hint))}
          </tr>
        </thead>
        <tbody>
          {rows.slice(0, limit).map((r) => <StockRow key={r.symbol} {...{ r, shown, ctx, lists, toggleList, setNote, onCheck }} />)}
        </tbody>
      </table>
      {rows.length === 0 && <div className="p-6 text-center text-muted">No stocks match these filters.</div>}
      {rows.length > limit && (
        <div className="p-3 text-center border-t border-border sticky left-0">
          <button onClick={() => setLimit(limit + PAGE)} className="text-sm text-muted hover:text-brand">Show more ({rows.length - limit} left)</button>
        </div>
      )}
    </>
  );
}

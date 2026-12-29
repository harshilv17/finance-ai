"use client";

import Link from "next/link";
import { memo, useEffect, useState } from "react";
import { isWatched, type ListId, type Lists } from "@/lib/lists";
import { price, ticker } from "@/lib/market";
import type { TF } from "@/lib/rules";
import type { Row } from "@/lib/screener";
import { COL, type ColCtx } from "./columns";
import Shape from "./Shape";
import StockDetail from "./StockDetail";
import { tone } from "./ui";

const PAGE = 40;
const NAMES: Record<string, string> = {
  rsRankScore: "strength", chg1m: "1 month", chg1w: "1 week", w52HighDist: "from high", volRatio: "usual volume", stage2Score: "trend rules", mcapCr: "company value", pe: "P/E", gain: "since your date", added: "since added",
};
/** Numbers that read badly without their unit. */
const plain: Record<string, (v: number) => string> = {
  volRatio: (v) => `${v.toFixed(1)}×`, rsRankScore: (v) => v.toFixed(0), w52HighDist: (v) => `${v.toFixed(0)}%`, chg1m: (v) => signed(v), chg1w: (v) => signed(v), gain: (v) => signed(v), added: (v) => signed(v),
  roe: (v) => `${v.toFixed(0)}%`, de: (v) => `${v.toFixed(0)}%`, divY: (v) => `${v.toFixed(1)}%`, revG: (v) => signed(v), epsG: (v) => signed(v),
};
const signed = (v: number) => `${v > 0 ? "+" : v < 0 ? "−" : ""}${Math.abs(v).toFixed(1)}%`;
const MOVES = new Set(["chg1m", "chg1w", "gain", "added", "gapPct", "emaDistPct", "eDayPct", "mfChg", "revG", "epsG"]);

const Fact = ({ k, r, ctx }: { k: string; r: Row; ctx: ColCtx }) => {
  const c = COL.get(k)!, v = c.v(r, ctx);
  return (
    <span className="min-w-0">
      <span className={`block truncate font-semibold tabular-nums ${MOVES.has(k) ? tone(v as number) : ""}`}>{v == null || v === "" ? "—" : typeof v === "number" && plain[k] ? plain[k](v) : c.cell ? c.cell(r, ctx) : String(v)}</span>
      <span className="block truncate text-xs text-muted">{NAMES[k] ?? c.label(ctx)}</span>
    </span>
  );
};

const Item = memo(function Item({ r, facts, ctx, shape, open, watched, onOpen, onWatch }: {
  r: Row; facts: string[]; ctx: ColCtx; shape: string | undefined; open: boolean; watched: boolean; onOpen: (s: string | null) => void; onWatch: (r: Row) => void;
}) {
  return (
    <div className="relative grid cursor-pointer grid-cols-[minmax(0,1fr)_auto_2.5rem] items-center gap-x-4 gap-y-2 py-4 sm:gap-x-6 lg:grid-cols-[minmax(0,15rem)_10rem_minmax(0,1fr)_7rem_2.5rem]"
      onClick={(e) => { if (!(e.target as Element).closest("button, a")) onOpen(open ? null : r.symbol); }}>
      <span className="min-w-0">
        <button aria-expanded={open} onClick={() => onOpen(open ? null : r.symbol)} className="block max-w-full truncate py-0.5 text-left font-display text-lg font-bold leading-tight tracking-tight hover:underline">{ticker(r.symbol)}</button>
        <span className="block truncate text-xs text-muted">{r.name}</span>
      </span>
      <Shape s={shape} className="h-9 max-lg:order-4 max-lg:col-span-1 max-lg:w-full lg:h-10" />
      <span className="order-5 grid grid-flow-col gap-x-5 text-sm max-lg:col-span-2 max-lg:justify-self-end lg:order-none lg:auto-cols-fr lg:gap-x-4 lg:text-base">
        {facts.map((k, i) => <span key={k} className={i > 1 ? "max-sm:hidden min-w-0" : "min-w-0"}><Fact k={k} r={r} ctx={ctx} /></span>)}
      </span>
      <span className="text-right tabular-nums max-lg:order-2">
        <span className="block font-semibold">{price(r.symbol, r.currentClose)}</span>
        <span className={`block text-xs font-semibold ${tone(r.chg1d)}`}>{r.chg1d == null ? "—" : `${signed(r.chg1d)} today`}</span>
      </span>
      <button aria-pressed={watched} aria-label={`${watched ? "Stop watching" : "Watch"} ${ticker(r.symbol)}`} title={watched ? "Watching" : "Watch"} onClick={() => onWatch(r)}
        className={`grid h-10 w-10 place-items-center rounded-full text-xl leading-none max-lg:order-3 ${watched ? "text-brand" : "text-muted/70 hover:text-paper"}`}>{watched ? "★" : "☆"}</button>
    </div>
  );
}, (a, b) => a.r === b.r && a.facts === b.facts && a.ctx === b.ctx && a.shape === b.shape && a.open === b.open && a.watched === b.watched);

/** The answer: one line a stock, opened in place. Only the page scrolls. */
export default function StockList({ rows, facts, ctx, shapes, lists, onWatch, toggleList, open, setOpen, tf, empty }: {
  rows: Row[]; facts: string[]; ctx: ColCtx; shapes: Record<string, string>; lists: Lists; onWatch: (r: Row) => void; toggleList: (id: ListId, r: Row) => void;
  open: string | null; setOpen: (s: string | null) => void; tf: TF; empty: React.ReactNode;
}) {
  const [limit, setLimit] = useState(PAGE);
  const i = rows.findIndex((r) => r.symbol === open);
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if ((e.target as Element).closest?.("input, textarea, select, dialog") || e.metaKey || e.ctrlKey || e.altKey) return;
      const next = e.key === "Escape" ? null : e.key === "ArrowRight" || e.key === "j" ? rows[i + 1]?.symbol : e.key === "ArrowLeft" || e.key === "k" ? rows[i - 1]?.symbol : undefined;
      if (next === undefined) return;
      e.preventDefault();
      setOpen(next);
      if (next) requestAnimationFrame(() => document.querySelector(`[data-row="${CSS.escape(next)}"]`)?.scrollIntoView({ block: "start" }));
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, i, rows, setOpen]);
  if (!rows.length) return <>{empty}</>;
  return (
    <>
      <ul>
        {rows.slice(0, Math.max(limit, i + 1)).map((r) => (
          <li key={r.symbol} data-row={r.symbol} className="scroll-mt-[calc(var(--nav,4rem)+0.5rem)] border-b border-border">
            <Item {...{ r, facts, ctx, onOpen: setOpen, onWatch }} shape={shapes[r.symbol]} open={open === r.symbol} watched={isWatched(lists, r.symbol)} />
            {open === r.symbol && <StockDetail r={r} lists={lists} toggleList={toggleList} tf={tf} />}
          </li>
        ))}
      </ul>
      {rows.length > limit && <button onClick={() => setLimit(limit + PAGE)} className="mt-6 h-12 w-full rounded-full border-2 border-paper font-semibold hover:bg-paper hover:text-bg">Show {Math.min(PAGE, rows.length - limit)} more of {rows.length.toLocaleString("en-IN")}</button>}
    </>
  );
}

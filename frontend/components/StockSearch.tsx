"use client";

import { useEffect, useId, useMemo, useRef, useState } from "react";
import { fmtPct, useSummary } from "@/components/landing/data";
import { marketOf, ticker } from "@/lib/market";
import { findStocks } from "@/lib/search";

/** Search box over every stock in both markets. ↑ ↓ choose, Enter picks. The stock list loads on first focus. */
export default function StockSearch({ onPick, button, autoFocus, children }: {
  onPick: (symbol: string) => void; button?: string; autoFocus?: boolean;
  /** Shown under the box until something is typed. */
  children?: React.ReactNode;
}) {
  const id = useId();
  const box = useRef<HTMLInputElement>(null);
  const [on, setOn] = useState(!!autoFocus);
  const { data } = useSummary("all", on);
  const [q, setQ] = useState("");
  const [at, setAt] = useState(0);
  // The box works before the page's code has loaded, so pick up what was typed until then.
  useEffect(() => {
    setQ(box.current!.value);
    if (document.activeElement === box.current) setOn(true);
  }, []);
  const found = useMemo(() => (data ? findStocks(data.stocks, q) : []), [data, q]);
  const pick = (s?: string) => {
    const symbol = s ?? found[at]?.symbol ?? q.trim().toUpperCase();
    if (symbol) onPick(symbol);
  };
  const move = (d: 1 | -1) => setAt((found.length + at + d) % Math.max(found.length, 1));
  return (
    <form className="relative" onSubmit={(e) => { e.preventDefault(); pick(); }}>
      <div className="flex rounded-2xl border border-border bg-panel p-1.5 focus-within:border-brand transition-colors">
        <input
          ref={box}
          autoFocus={autoFocus}
          data-focus={autoFocus || undefined}
          defaultValue=""
          onFocus={() => setOn(true)}
          onChange={(e) => { setQ(e.target.value); setAt(0); }}
          onKeyDown={(e) => {
            if (e.key === "ArrowDown" || e.key === "ArrowUp") { e.preventDefault(); move(e.key === "ArrowDown" ? 1 : -1); }
          }}
          role="combobox" aria-expanded={found.length > 0} aria-controls={id} aria-activedescendant={found.length ? `${id}-${at}` : undefined}
          aria-label="Stock symbol or company name" placeholder="Symbol or company" autoComplete="off" autoCapitalize="off" spellCheck={false} enterKeyHint="go"
          className="flex-1 min-w-0 bg-transparent px-3 sm:px-4 py-2 text-base sm:text-lg placeholder:text-muted/70"
        />
        {button && <button className="shrink-0 whitespace-nowrap rounded-xl bg-paper text-bg font-semibold px-4 sm:px-6 hover:opacity-85 transition-opacity">{button}</button>}
      </div>
      {q.trim() ? (
        <ul id={id} role="listbox" aria-label="Matching stocks" className={`mt-2 w-full rounded-2xl border border-border bg-panel p-2 ${children ? "" : "absolute z-10 shadow-2xl"}`}>
          {found.map((s, i) => (
            <li key={s.symbol} id={`${id}-${i}`} role="option" aria-selected={i === at} onPointerMove={() => setAt(i)} onClick={() => pick(s.symbol)}
              className={`flex items-center gap-3 rounded-xl px-3 py-2.5 cursor-pointer ${i === at ? "bg-bg" : ""}`}>
              <span className="font-medium w-24 sm:w-28 shrink-0 truncate">{ticker(s.symbol)}</span>
              <span className="text-sm text-muted truncate">{s.name}</span>
              <span className="ml-auto shrink-0 text-[11px] text-muted">{marketOf(s.symbol)}</span>
              <span className={`w-16 shrink-0 text-right text-xs tabular-nums ${(s.chg1d ?? 0) >= 0 ? "text-accent" : "text-danger"}`}>{fmtPct(s.chg1d)}</span>
            </li>
          ))}
          {!found.length && <li className="px-3 py-2.5 text-sm text-muted">{data ? `No stock matches “${q.trim()}”. Try the company's name.` : "Loading the stock list…"}</li>}
        </ul>
      ) : children}
    </form>
  );
}

"use client";

import { memo } from "react";
import { heat, type Stock } from "./data";

/** One square per stock. `keep` decides who is still in the running; the rest fade out in a ripple. */
function StockGrid({ stocks, keep, cols = 30, onPoint, onOpen }: {
  stocks: Stock[]; keep?: (s: Stock) => boolean; cols?: number; onPoint?: (s: Stock) => void; onOpen?: (s: Stock) => void;
}) {
  const at = (e: React.SyntheticEvent) => stocks[+((e.target as HTMLElement).dataset.i ?? -1)];
  return (
    <div className={`grid gap-[3px] ${onOpen ? "cursor-pointer" : ""}`} style={{ gridTemplateColumns: `repeat(${cols}, minmax(0, 1fr))` }} aria-hidden
      onPointerOver={onPoint && ((e) => { const s = at(e); if (s?.symbol) onPoint(s); })}
      onClick={onOpen && ((e) => { const s = at(e); if (s?.symbol) onOpen(s); })}>
      {stocks.map((s, i) => {
        const row = Math.floor(i / cols);
        const col = i % cols;
        return (
          <div
            key={s.symbol || i}
            data-i={i}
            className={`cell aspect-square rounded-[3px] ${onOpen ? "hover:ring-2 ring-paper" : ""}`}
            data-out={keep ? !keep(s) : false}
            style={{
              background: heat(s.chg1d),
              animationDelay: `${(row + col) * 18}ms`,
              transitionDelay: `${col * 9 + row * 4}ms`,
            }}
          />
        );
      })}
    </div>
  );
}

export default memo(StockGrid);

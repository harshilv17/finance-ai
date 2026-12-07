"use client";

import { memo } from "react";
import { fmtPct, heat, type Stock } from "./data";

/** One square per stock. `keep` decides who is still in the running; the rest fade out in a ripple. */
function StockGrid({ stocks, keep, cols = 30 }: { stocks: Stock[]; keep?: (s: Stock) => boolean; cols?: number }) {
  return (
    <div className="grid gap-[3px]" style={{ gridTemplateColumns: `repeat(${cols}, minmax(0, 1fr))` }} aria-hidden>
      {stocks.map((s, i) => {
        const row = Math.floor(i / cols);
        const col = i % cols;
        return (
          <div
            key={s.symbol || i}
            className="cell aspect-square rounded-[3px] group relative"
            data-out={keep ? !keep(s) : false}
            title={s.symbol ? `${s.symbol} · ${s.sector ?? ""} · ${fmtPct(s.chg1d)}` : undefined}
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

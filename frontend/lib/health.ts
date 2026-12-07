import type { Row } from "@/lib/screener";

export type Check = { ok: boolean; text: string };

const n1 = (v: number) => v.toFixed(1);

/** Plain-language pass/fail checks for one stock, built only from the scan row. */
export function healthCheck(r: Row): Check[] {
  const out: Check[] = [];
  const add = (ok: boolean, text: string) => out.push({ ok, text });

  // Trend
  add(r.aboveEma200, r.aboveEma200 ? "Above its 200-day average" : "Below its 200-day average");
  add(r.emaAligned, r.emaAligned ? "Averages stacked up (20 > 50 > 200)" : "Averages not stacked in an uptrend");
  add(r.stage2Pass, `${r.stage2Score} of 7 Stage 2 trend rules pass`);

  // Momentum and strength
  if (r.rsi != null && r.rsiMa != null)
    add(r.rsiAboveMa, `RSI ${r.rsi.toFixed(0)} is ${r.rsiAboveMa ? "above" : "below"} its average (${r.rsiMa.toFixed(0)})`);
  if (r.rsTier) add(r.rsTier <= "B", `Relative strength tier ${r.rsTier} against the Nifty 50`);
  const h = (r.rsHist ?? []).filter((x): x is number => x != null);
  if (h.length >= 2 && h[0] !== h[h.length - 1])
    add(h[h.length - 1] > h[0], `Strength rank ${h[h.length - 1] > h[0] ? "rising" : "falling"} (${h.join(" → ")}) over 30 sessions`);
  if (r.w52HighDist != null)
    add(r.w52HighDist >= -15, `${n1(-r.w52HighDist)}% below its 52-week high`);

  // Price action
  if (r.breakoutPass) add(true, r.isBaseBreakout ? "Broke out of a tight base" : "Broke out of a 40-day base");
  if (r.darvasBreakout) add(true, "Closed above its Darvas box");
  if (r.accumulationPass) add(true, `Accumulation: ${r.accumulationScore} of 5 buying signals`);
  if ((r.volRatio ?? 0) >= 1.5) add(true, `Volume ${n1(r.volRatio!)}× its 20-day average`);

  // Fundamentals
  if (r.roe != null) add(r.roe >= 12, `Return on equity ${n1(r.roe)}%`);
  if (r.de != null) add(r.de < 100, `Debt is ${r.de.toFixed(0)}% of equity`);
  if (r.epsG != null) add(r.epsG >= 0, `Profit ${r.epsG >= 0 ? "up" : "down"} ${n1(Math.abs(r.epsG))}% year on year`);
  if (r.pe != null && r.pe > 0) add(r.pe <= 60, r.pe <= 60 ? `P/E of ${r.pe.toFixed(0)}` : `P/E of ${r.pe.toFixed(0)}, priced richly`);

  return out;
}

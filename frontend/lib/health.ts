import { MARKETS, marketOf } from "./market";
import { crossOf } from "./rules";
import type { Row } from "./screener";

export type Check = { ok: boolean; text: string };

const n1 = (v: number) => v.toFixed(1);
const near = (k: number) => (k === 0 ? "in the latest session" : k === 1 ? "1 session ago" : `${k} sessions ago`);

/** Plain-language pass/fail checks for one stock, built only from the scan row. A check without data is left out. */
export function healthCheck(r: Row): Check[] {
  const out: Check[] = [];
  const add = (ok: boolean, text: string) => out.push({ ok, text });

  // Trend
  const emas = ([10, 20, 50, 200] as const).filter((p) => r[`ema${p}`] != null);
  const below = emas.filter((p) => r.currentClose <= r[`ema${p}`]!);
  if (emas.length) add(!below.length, below.length ? `Below its EMA ${below.join(", ")}` : `Above EMA ${emas.join(", ")}`);
  const wBelow = ([20, 50] as const).filter((p) => r[`wEma${p}`] != null && r.currentClose <= r[`wEma${p}`]!);
  if (r.wEma20 != null) add(!wBelow.length, wBelow.length ? `Below its weekly EMA ${wBelow.join(", ")}` : "Above its weekly EMA 20 and 50");
  add(r.stage2Score >= 6, `${r.stage2Score} of 7 Stage 2 trend rules pass`);
  if (r.stage2Rules.ema200Rising !== undefined) add(r.stage2Rules.ema200Rising, `200-day average is ${r.stage2Rules.ema200Rising ? "rising" : "not rising"}`);
  const cross = crossOf(r, "D", "10x20");
  if (cross) add(cross > 0, `EMA 10 has been ${cross > 0 ? "above" : "below"} EMA 20 for ${Math.abs(cross)}${Math.abs(cross) === 50 ? "+" : ""} sessions`);
  if (r.emaDistPct != null && r.emaDistPct > 12) add(false, `Stretched: ${n1(r.emaDistPct)}% above its EMA 20`);

  // Momentum and strength
  if (r.rsi != null && r.rsiMa != null) add(r.rsiAboveMa, `RSI ${n1(r.rsi)} is ${r.rsiAboveMa ? "above" : "below"} its average (${n1(r.rsiMa)})`);
  if (r.wRsi != null) add(r.wRsiAboveMa, `Weekly RSI ${n1(r.wRsi)} is ${r.wRsiAboveMa ? "above" : "below"} its average`);
  if (r.rsRankScore != null) add(r.rsRankScore >= 60, `Relative strength rank ${r.rsRankScore.toFixed(0)} of 99 against the ${MARKETS[marketOf(r.symbol)].bench}`);
  const [, was, , now] = r.rsHist ?? [];
  if (was != null && now != null && Math.abs(now - was) >= 5) add(now > was, `Strength rank ${now > was ? "up" : "down"} from ${was} to ${now} in 15 sessions`);
  if (r.w52HighDist != null) add(r.w52HighDist >= -15, `${n1(-r.w52HighDist)}% below its 52-week high`);

  // Price action
  add(r.currentClose >= r.dailyPivots.pp, `${r.currentClose >= r.dailyPivots.pp ? "Above" : "Below"} the daily pivot (${r.dailyPivots.pp})`);
  if (r.weeklyPivots) add(r.currentClose >= r.weeklyPivots.pp, `${r.currentClose >= r.weeklyPivots.pp ? "Above" : "Below"} the weekly pivot (${r.weeklyPivots.pp})`);
  if (r.breakoutPass) add(true, r.isBaseBreakout ? "Broke out of a tight base" : "Broke out of a 40-day base");
  if (r.boPct != null && r.boAgo != null && r.boAgo <= 10) add(true, `${n1(r.boPct)}% breakout candle on ${r.boVol}× volume, ${near(r.boAgo)}`);
  if (r.darvasAgo != null) add(true, `Closed above its Darvas box ${near(r.darvasAgo)}`);
  if (r.fractalAgo != null) add(true, `Fractal breakout ${near(r.fractalAgo)}`);
  const ud = r.accumulationDetails?.volUpDownRatio;
  if (ud != null) add(ud >= 1, `Up-day volume is ${ud}× down-day volume over 20 sessions`);
  if (r.vol5x20 != null && (r.vol5x20 >= 1.3 || r.vol5x20 <= 0.6)) add(r.vol5x20 >= 1.3, `5-day volume is ${r.vol5x20}× its 20-day average`);

  // Business and ownership
  if (r.roe != null) add(r.roe >= 12, `Return on equity ${n1(r.roe)}%`);
  if (r.de != null && r.sector !== "Financial Services") add(r.de < 100, `Debt is ${r.de.toFixed(0)}% of equity`);
  if (r.epsG != null) add(r.epsG >= 0, `Profit ${r.epsG >= 0 ? "up" : "down"} ${n1(Math.abs(r.epsG))}% year on year`);
  if (r.pe != null && r.pe > 60) add(false, `P/E of ${r.pe.toFixed(0)}, priced richly`);
  if (r.mfChg != null && Math.abs(r.mfChg) >= 0.25) add(r.mfChg > 0, `Mutual funds ${r.mfChg > 0 ? "raised" : "cut"} their stake by ${Math.abs(r.mfChg)} points last quarter`);
  return out;
}

export const score = (c: Check[]) => ({ good: c.filter((x) => x.ok).length, bad: c.filter((x) => !x.ok).length });

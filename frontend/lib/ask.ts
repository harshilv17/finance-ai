import type { MarketId } from "./market";
import { BY_ID, type Setup, type Val } from "./rules";
import type { Sort } from "@/components/screener/StockTable";

/** The screener's question in words. Every filter reads as "with …". */
const SAY: Record<string, (p: Val[]) => string> = {
  breakout: () => "a breakout",
  tight: () => "a breakout from a tight base",
  stage2: ([m]) => (+(m ?? 7) >= 7 ? "a full uptrend" : `${m}+ of 7 uptrend rules`),
  rsA: ([x]) => `strength of ${x ?? 0}+`,
  near: ([x]) => `a price within ${x ?? 0}% of the year's high`,
  vol: ([x]) => `${x ?? 0}× the usual volume`,
  ipo: () => "a listing under a year old",
  noted: () => "a note of yours",
};
export function sayRule(id: string, p: Val[]): string {
  if (SAY[id]) return SAY[id](p);
  const s = BY_ID.get(id)!.label(p);
  return /^[A-Z][a-z]/.test(s) ? s[0].toLowerCase() + s.slice(1) : s; // "Low debt" → "low debt", but RSI and EMAs stay
}

/** The default "not too thin to trade" filter has its own line under the question, so it stays out of the sentence. */
export const isQuietRule = (id: string, p: Val[]) => id === "liquid" && +(p[0] ?? 0) === 5;
export const quietAmount = (m: MarketId) => (m === "US" ? "$5 million" : "₹5 crore");
export const ADJ: Record<MarketId, string> = { IN: "Indian", US: "US" };

export const SORTS: [string, Sort][] = [
  ["strongest first", { key: "rsRankScore", dir: -1 }],
  ["today's risers first", { key: "chg1d", dir: -1 }],
  ["today's fallers first", { key: "chg1d", dir: 1 }],
  ["busiest first", { key: "volRatio", dir: -1 }],
  ["nearest their high first", { key: "w52HighDist", dir: -1 }],
  ["largest first", { key: "mcapCr", dir: -1 }],
  ["lowest P/E first", { key: "pe", dir: 1 }],
  ["A to Z", { key: "symbol", dir: 1 }],
];

/** The numbers beside a stock follow the question: ask about volume and you see volume. */
const SHOWS: Record<string, string> = {
  vol: "volRatio", volExp: "vol5x20", rsi60: "rsi", rsiMa: "rsi", near: "w52HighDist", stage2: "stage2Score", rsA: "rsRankScore", rsUp: "rsHist",
  gap: "gapPct", emaDist: "emaDistPct", aligned: "emas", aboveAll: "emas", converge: "emas", bull: "cross", boCandle: "boPct", breakout: "volRatio", tight: "volRatio",
  acc: "accumulationScore", dZone: "dailyZone", wZone: "weeklyZone", pivot: "dailyZone", wPivot: "weeklyZone", liquid: "turnoverCr", earnUp: "eDayPct",
  mcap: "mcapCr", pe25: "pe", roe15: "roe", lowdebt: "de", revg: "revG", epsg: "epsG", div: "divY", mfUp: "mfChg", mfNew: "mfFunds", mfHeld: "mfPct",
  noEarn: "nextEarn", earnSoon: "nextEarn", gainSince: "gain",
};
const ALWAYS = ["rsRankScore", "chg1m", "w52HighDist", "volRatio"];
export function factsFor(setup: Setup, sort: Sort, n: number, extra: string[] = []): string[] {
  const asked = Object.entries(setup.on).flatMap(([id, p]) => (isQuietRule(id, p) ? [] : SHOWS[id.replace(/^w:/, "")] ?? []));
  const skip = new Set(["symbol", "chg1d", "currentClose"]); // already on the row
  return [...new Set([...extra, ...asked, sort.key, ...ALWAYS])].filter((k) => !skip.has(k)).slice(0, n);
}

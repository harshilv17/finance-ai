import type { MarketId } from "./market";
import { getJson } from "./net";

export type Change = {
  symbol: string; name: string | null; sector: string | null; close: number; chg1d: number | null;
  /** One plain sentence: what happened, with the numbers. */
  line: string;
  drawn: Drawn | null;
};
/** Its last 90 sessions, and the line it crossed: a level, or `avg` for its 150-day average. */
export type Drawn = { kind: "ceiling" | "strength" | "average"; points: number[]; level: number | null; avg: (number | null)[] };
export type ListKey = "out" | "up" | "down";
export type TonightData = {
  scanDate: string; stocks: number; counts: Record<ListKey, number>; trends: boolean;
  lists: Record<ListKey, Change[]>;
  /** Everything worth telling whoever watches a stock. */
  changed: Record<string, string[]>;
};
export const fetchTonight = (market: MarketId) => getJson<TonightData>(`/api/tonight?market=${market}`, { ms: 20_000 });

export const SAY: Record<ListKey, (n: number) => string> = {
  out: (n) => (n === 0 ? "No stock broke out." : n === 1 ? "1 stock broke out." : `${n} stocks broke out.`),
  up: (n) => (n === 0 ? "None joined an uptrend." : `${n} joined an uptrend.`),
  down: (n) => (n === 0 ? "None dropped out of one." : `${n} dropped out of one.`),
};
export const sayDay = (iso: string) => new Date(`${iso}T00:00`).toLocaleDateString("en-IN", { weekday: "long", day: "numeric", month: "long" });

/** Points of a stock's drawing in a w × h box: the price, and the line it crossed (a level, or its 150-day average). */
export function drawing(c: Drawn, w: number, h: number) {
  const mark = c.points.map((_, i) => c.level ?? c.avg[i] ?? null);
  const all = [...c.points, ...mark.filter((v): v is number => v != null)];
  const lo = Math.min(...all), hi = Math.max(...all), pad = h * 0.08;
  const x = (i: number) => (i / Math.max(c.points.length - 1, 1)) * w;
  const y = (v: number) => pad + (1 - (v - lo) / (hi - lo || 1)) * (h - 2 * pad);
  return {
    price: c.points.map((v, i) => [x(i), y(v)] as const),
    mark: mark.flatMap((v, i) => (v == null ? [] : [[x(i), y(v)] as const])),
  };
}

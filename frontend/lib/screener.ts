export type Pivots = { pp: number; r1: number; r2: number; s1: number; s2: number };

import type { MarketId } from "./market";

/** EMA periods the nightly scan stores, daily (`ema20`) and weekly (`wEma20`). */
export const EMA_PERIODS = [5, 9, 10, 20, 21, 50, 100, 200] as const;
export type Ema = (typeof EMA_PERIODS)[number];
type EmaFields = Partial<Record<`ema${Ema}` | `wEma${Ema}`, number | null>>;

/** Everything added after the first public scans is optional, so old snapshots still render. */
type Added = {
  volRatio9: number | null;
  vol5x20: number | null;
  turnoverCr: number | null;
  /** Bars since the fast EMA crossed the slow one: + above, - below, capped at 50. Keys like "10x20". */
  crosses: Record<string, number>;
  wCrosses: Record<string, number>;
  rsiCrossN: number;
  wRsiCrossN: number;
  weeklyPivots: Pivots | null;
  weeklyZone: string | null;
  /** Bars since the signal, 0 (latest) to 4. Null when it is older than that. */
  pivotAgo: number | null;
  wPivotAgo: number | null;
  fractalAgo: number | null;
  wFractalAgo: number | null;
  darvasAgo: number | null;
  wDarvasAgo: number | null;
  patterns: string[];
  wPatterns: string[];
  tight3: boolean;
  /** Latest candle to clear the 20-bar high on 1.5x volume: its day change, volume multiple, age. */
  boPct: number | null;
  boVol: number | null;
  boAgo: number | null;
  /** Mutual funds' share of the company, from the last quarterly filing. Changes are vs the quarter before. */
  mfPct: number | null;
  mfChg: number | null;
  mfFunds: number | null;
  mfFundsChg: number | null;
  mfDate: string | null;
  fno: boolean;
  series: string;
  exch: string;
};

export type Row = EmaFields & Partial<Added> & {
  symbol: string;
  name: string | null;
  sector: string | null;
  marketCap: "Large" | "Mid" | "Small" | "Micro" | "Nano" | "SME" | null;
  candleDate: string;
  currentClose: number;
  chg1d: number | null;
  chg1w: number | null;
  chg1m: number | null;
  gapPct: number | null;
  ema20: number | null;
  ema50: number | null;
  ema200: number | null;
  emaAligned: boolean;
  aboveEma200: boolean;
  emaCross: "bull" | "bear" | "none";
  emaCrossCandles: number;
  emaDistPct: number | null;
  rsi: number | null;
  rsiMa: number | null;
  rsiAboveMa: boolean;
  wRsi: number | null;
  volRatio: number | null;
  w52HighDist: number | null;
  dailyPivots: Pivots;
  monthlyPivots: Pivots | null;
  dailyZone: string;
  monthlyZone: string | null;
  nr7: boolean;
  isDoji: boolean;
  marubozu: boolean;
  baseHigh: number | null;
  baseDepthPct: number | null;
  breakoutPass: boolean;
  breakoutDate: string | null;
  breakoutGain: number | null;
  isBaseBreakout: boolean;
  accumulationScore: number;
  accumulationPass: boolean;
  accumulationDetails: Record<string, number | null>;
  stage2Rules: Record<string, boolean>;
  stage2Score: number;
  stage2Pass: boolean;
  rs5: number | null;
  rs20: number | null;
  rs50: number | null;
  rs20Rank: number | null;
  rs50Rank: number | null;
  rsRankScore: number | null;
  rsTier: "A" | "B" | "C" | "D" | null;
  rsRankTrend: "up" | "down" | "flat";
  ipo: boolean;
  wEma20: number | null;
  wEmaAligned: boolean;
  wEmaDistPct: number | null;
  wRsiAboveMa: boolean;
  wEmaCross: "bull" | "bear" | "none";
  wEmaCrossCandles: number;
  emaConverge: boolean;
  crossedPivot: boolean;
  fractalHigh: number | null;
  fractalBreakout: boolean;
  darvasTop: number | null;
  darvasBottom: number | null;
  darvasBreakout: boolean;
  /** RS rank score at T-30, T-15, T-5, T0 */
  rsHist: (number | null)[];
  lastEarn: string | null;
  ePrePct: number | null;
  eDayPct: number | null;
  ePostPct: number | null;
  nextEarn: string | null;
  /** Fundamentals, refreshed weekly. Missing on scans made before they were added. */
  mcapCr?: number | null;
  pe?: number | null;
  pb?: number | null;
  roe?: number | null;
  opm?: number | null;
  npm?: number | null;
  revG?: number | null;
  epsG?: number | null;
  de?: number | null;
  divY?: number | null;
};

export type IndexRow = Pick<
  Row,
  | "symbol" | "name" | "currentClose" | "chg1d" | "chg1w" | "chg1m" | "w52HighDist" | "rsi" | "rsiAboveMa"
  | "emaDistPct" | "ema10" | "ema20" | "ema50" | "ema200" | "crosses" | "dailyZone" | "weeklyZone" | "rsRankScore" | "rsHist"
>;

/** Per sector, one value per date. value: Rs crore traded. share: % of the market's value.
 *  net: -1 (all value in falling stocks) to 1. rel: value / the sector's own prior 9-session average. */
export type SectorFlow = {
  dates: string[];
  sectors: Record<string, Record<"value" | "share" | "net" | "rel", (number | null)[]>>;
};

export type Snapshot = {
  meta: {
    indices?: IndexRow[];
    sectorFlow?: SectorFlow;
    id: number;
    scanDate: string;
    scanTime: string;
    universe: string;
    total: number;
    stage2Passed: number;
    breakoutPassed: number;
    accumulationPassed: number;
    seconds: number;
  };
  rows: Row[];
};

export type BreadthBlock = {
  pctAboveEma20: number | null;
  pctAboveEma200: number | null;
  pctRsiAbove60: number | null;
  pctNear52wHigh: number | null;
  pctAbovePivot?: number | null;
  pctBreakout?: number | null;
  advDecRatio: number | null;
  sampleSize: number;
};

export type BreadthPoint = {
  date: string;
  niftyClose: number | null;
  all: BreadthBlock;
  Large?: BreadthBlock;
  Mid?: BreadthBlock;
  Small?: BreadthBlock;
  Micro?: BreadthBlock;
  Nano?: BreadthBlock;
  SME?: BreadthBlock;
};

export type Status = {
  status: "idle" | "running" | "error";
  stage?: string;
  message?: string;
  done?: number;
  total?: number;
  finishedAt?: string;
};

export type Chart = { dates: string[] } & Record<
  "open" | "high" | "low" | "close" | "volume" | "ema10" | "ema20" | "ema50" | "ema200" | "rsi" | "rsiMa",
  (number | null)[]
>;

export type IndexHistory = { dates: string[]; series: { symbol: string; name: string; closes: (number | null)[] }[] };

async function get<T>(url: string): Promise<T> {
  const r = await fetch(url, { cache: "no-store" });
  if (!r.ok) throw new Error(`${url} → ${r.status}`);
  return r.json();
}

/** Rows travel as arrays in `cols` order, which halves the download. Servers from before that sent objects. */
export const fetchSnapshot = (market: MarketId) =>
  get<{ meta: Snapshot["meta"]; cols?: string[]; rows: unknown[] }>(`/api/scanner/snapshot?market=${market}`).then(({ meta, cols, rows }) => ({
    meta,
    rows: (cols ? rows.map((r) => Object.fromEntries(cols.map((c, i) => [c, (r as unknown[])[i]]))) : rows) as Row[],
  }));
export const fetchBreadth = (market: MarketId, limit = 260) =>
  get<{ items: BreadthPoint[] }>(`/api/scanner/breadth?limit=${limit}&market=${market}`).then((d) => d.items);
export const fetchStatus = () => get<Status>("/api/scanner/status");
export const fetchTechnicals = (sym: string) => get<Row>(`/api/scanner/stock/${encodeURIComponent(sym)}`);
export const fetchChart = (sym: string, tf: "D" | "W" = "D", bars = 260) =>
  get<Chart>(`/api/scanner/chart/${encodeURIComponent(sym)}?bars=${bars}&tf=${tf}`);
export const fetchClosesOn = (day: string, market: MarketId) =>
  get<{ closes: Record<string, number> }>(`/api/scanner/closes?on=${day}&market=${market}`).then((d) => d.closes);
export const fetchIndexHistory = (days: number, market: MarketId) => get<IndexHistory>(`/api/scanner/indices?days=${days}&market=${market}`);

export async function runScan(market: MarketId): Promise<void> {
  const r = await fetch(`/api/scanner/run?market=${market}`, { method: "POST" });
  if (!r.ok && r.status !== 409) throw new Error(`Run failed (${r.status})`);
}

/** Read an NDJSON response line by line, calling onEvent for each parsed object. */
export async function streamNdjson<T>(url: string, onEvent: (e: T) => void): Promise<void> {
  const r = await fetch(url);
  if (!r.ok || !r.body) throw new Error(`Request failed (${r.status})`);
  const reader = r.body.getReader();
  const dec = new TextDecoder();
  let buf = "";
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    buf += dec.decode(value, { stream: true });
    const lines = buf.split("\n");
    buf = lines.pop() ?? "";
    lines.filter(Boolean).forEach((l) => onEvent(JSON.parse(l)));
  }
}

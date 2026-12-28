export type Pivots = { pp: number; r1: number; r2: number; s1: number; s2: number };

import type { MarketId } from "./market";
import { SLOW, getJson, problem, request } from "./net";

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
  /** Middle pivot of the day and the week. */
  pivot: number | null;
  wPivot: number | null;
  ema200Rising: boolean | null;
  /** Up-day volume over down-day volume, 20 sessions. */
  volUpDown: number | null;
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

/** One stock as the list pages get it. */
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
  emaCross: "bull" | "bear" | "none";
  emaCrossCandles: number;
  emaDistPct: number | null;
  rsi: number | null;
  rsiMa: number | null;
  rsiAboveMa: boolean;
  wRsi: number | null;
  volRatio: number | null;
  w52HighDist: number | null;
  dailyZone: string;
  nr7: boolean;
  isDoji: boolean;
  marubozu: boolean;
  baseDepthPct: number | null;
  breakoutPass: boolean;
  isBaseBreakout: boolean;
  accumulationScore: number;
  accumulationPass: boolean;
  stage2Score: number;
  stage2Pass: boolean;
  rsRankScore: number | null;
  rsTier: "A" | "B" | "C" | "D" | null;
  rsRankTrend: "up" | "down" | "flat";
  ipo: boolean;
  wEma20: number | null;
  wEmaDistPct: number | null;
  wRsiAboveMa: boolean;
  wEmaCross: "bull" | "bear" | "none";
  wEmaCrossCandles: number;
  crossedPivot: boolean;
  fractalBreakout: boolean;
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

/** One stock as its own page gets it, from /api/scanner/stock. */
export type FullRow = Row & {
  emaAligned: boolean;
  aboveEma200: boolean;
  dailyPivots: Pivots;
  monthlyPivots: Pivots | null;
  monthlyZone: string | null;
  baseHigh: number | null;
  breakoutDate: string | null;
  breakoutGain: number | null;
  accumulationDetails: Record<string, number | null>;
  stage2Rules: Record<string, boolean>;
  rs5: number | null;
  rs20: number | null;
  rs50: number | null;
  rs20Rank: number | null;
  rs50Rank: number | null;
  wEmaAligned: boolean;
  emaConverge: boolean;
  fractalHigh: number | null;
  darvasTop: number | null;
  darvasBottom: number | null;
  weeklyPivots?: Pivots | null;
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
  /** Only the strongest stocks so far; the rest are on their way. */
  partial?: boolean;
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

const get = <T,>(url: string, cache: RequestCache = "no-store", ms?: number) => getJson<T>(url, { cache, ms });

/** Tables travel as one array per column, which more than halves the download. */
export type Packed<M> = { meta: M; cols: string[]; data: unknown[][] };
export const unpack = <T>({ cols, data }: Packed<unknown>, from = 0, to = data[0]?.length ?? 0): T[] =>
  Array.from({ length: to - from }, (_, i) => {
    const row: Record<string, unknown> = {};
    cols.forEach((c, k) => (row[c] = data[k][from + i]));
    return row as T;
  });
async function fetchSnapshot(query: string): Promise<Snapshot> {
  const p = await get<Packed<Snapshot["meta"]>>(`/api/scanner/snapshot?${query}`, "default", 60_000);
  const total = p.data[0]?.length ?? 0;
  const rows: Row[] = [];
  // In slices, with a gap after each, so taps still get through while 5,000 stocks are built on a slow phone.
  for (let i = 0; i < total; i += 400) {
    if (i) await new Promise((r) => setTimeout(r));
    rows.push(...unpack<Row>(p, i, Math.min(i + 400, total)));
  }
  return { meta: p.meta, rows };
}

const kept = new Map<MarketId, Snapshot>();
/** Calls `show` with the strongest stocks first, then with all of them. The full scan is asked for by its id, an address
 *  whose content never changes, so the browser downloads it once per scan. Coming back in the same tab shows it at once. */
export async function loadSnapshot(market: MarketId, show: (s: Snapshot, breadth: BreadthPoint[]) => void): Promise<void> {
  const had = kept.get(market);
  const breadth = fetchBreadth(market).catch(() => []);
  const first = fetchSnapshot(`market=${market}&first=true`);
  if (had) show(had, await breadth);
  const { meta, rows } = await first;
  if (had?.meta.id === meta.id) return;
  if (!had) show({ meta, rows, partial: true }, await breadth);
  const all = await fetchSnapshot(`market=${market}&v=${meta.id}`);
  kept.set(market, all);
  show(all, await breadth);
}
export const fetchBreadth = (market: MarketId, limit = 120) =>
  get<{ items: BreadthPoint[] }>(`/api/scanner/breadth?limit=${limit}&market=${market}`, "default").then((d) => d.items);
/** Each stock's last 90 sessions as a string of heights, "0" to "X". The address carries the scan, so it downloads once. */
export const fetchShapes = (market: MarketId, id: number) => get<Record<string, string>>(`/api/scanner/shapes?market=${market}&v=${id}`, "default", 60_000);
export const fetchStatus = () => get<Status>("/api/scanner/status");
export const fetchTechnicals = (sym: string) => get<FullRow>(`/api/scanner/stock/${encodeURIComponent(sym)}`);
export const fetchChart = (sym: string, tf: "D" | "W" = "D", bars = 260) =>
  get<Chart>(`/api/scanner/chart/${encodeURIComponent(sym)}?bars=${bars}&tf=${tf}`, "default");
export const fetchClosesOn = (day: string, market: MarketId) =>
  get<{ closes: Record<string, number> }>(`/api/scanner/closes?on=${day}&market=${market}`).then((d) => d.closes);
export const fetchIndexHistory = (days: number, market: MarketId) => get<IndexHistory>(`/api/scanner/indices?days=${days}&market=${market}`);

export async function runScan(market: MarketId): Promise<void> {
  const r = await request(`/api/scanner/run?market=${market}`, { method: "POST" });
  if (!r.ok && r.status !== 409) throw new Error(`Run failed (${r.status})`);
}

/** For AI answers, which are shared between visitors and may have to wait their turn. */
export const waiting = (ahead: number) => (ahead ? `${ahead} ${ahead === 1 ? "request is" : "requests are"} ahead of yours. It starts by itself.` : "Yours is next. It starts by itself.");
export const when = (iso: string) => new Date(iso).toLocaleString("en-IN", { day: "numeric", month: "short", hour: "numeric", minute: "2-digit" });

const QUIET = 120_000; // one step of the AI can take 90 s with its retry

/** Read an NDJSON response line by line, calling onEvent for each parsed object. `last` names the event types that end
 *  it. A stream that goes quiet, or stops before one of those, is an error and not a finished answer. */
export async function streamNdjson<T extends { type: string }>(url: string, last: T["type"][], onEvent: (e: T) => void): Promise<void> {
  const stop = new AbortController();
  let timer = setTimeout(() => stop.abort(), QUIET);
  let ended = false;
  try {
    const r = await fetch(url, { signal: stop.signal });
    if (!r.ok || !r.body) throw problem(r);
    await readLines<T>(r.body, (e) => {
      ended ||= last.includes(e.type);
      onEvent(e);
    }, () => {
      clearTimeout(timer);
      timer = setTimeout(() => stop.abort(), QUIET);
    });
  } catch (e) {
    if (stop.signal.aborted) throw new Error(SLOW);
    if (e instanceof TypeError) throw new Error("The connection dropped. Try again."); // how browsers report a lost network
    throw e;
  } finally {
    clearTimeout(timer);
  }
  if (!ended) throw new Error("The connection dropped before the answer was finished. Try again.");
}

async function readLines<T>(body: ReadableStream<Uint8Array>, onEvent: (e: T) => void, onData: () => void): Promise<void> {
  const reader = body.getReader();
  const dec = new TextDecoder();
  let buf = "";
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    onData();
    buf += dec.decode(value, { stream: true });
    const lines = buf.split("\n");
    buf = lines.pop() ?? "";
    lines.filter(Boolean).forEach((l) => onEvent(JSON.parse(l)));
  }
}

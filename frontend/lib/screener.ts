export type Pivots = { pp: number; r1: number; r2: number; s1: number; s2: number };

export type Row = {
  symbol: string;
  name: string | null;
  sector: string | null;
  marketCap: "Large" | "Mid" | "Small" | "Micro" | null;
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

export type Snapshot = {
  meta: {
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
};

export type Status = {
  status: "idle" | "running" | "error";
  stage?: string;
  message?: string;
  done?: number;
  total?: number;
  finishedAt?: string;
};

export type Chart = {
  dates: string[];
  close: (number | null)[];
  ema20: (number | null)[];
  ema50: (number | null)[];
  ema200: (number | null)[];
};

async function get<T>(url: string): Promise<T> {
  const r = await fetch(url, { cache: "no-store" });
  if (!r.ok) throw new Error(`${url} → ${r.status}`);
  return r.json();
}

export const fetchSnapshot = () => get<Snapshot>("/api/scanner/snapshot");
export const fetchBreadth = (limit = 260) =>
  get<{ items: BreadthPoint[] }>(`/api/scanner/breadth?limit=${limit}`).then((d) => d.items);
export const fetchStatus = () => get<Status>("/api/scanner/status");
export const fetchTechnicals = (sym: string) => get<Row>(`/api/scanner/stock/${encodeURIComponent(sym)}`);
export const fetchChart = (sym: string) => get<Chart>(`/api/scanner/chart/${encodeURIComponent(sym)}?bars=260`);

export async function runScan(): Promise<void> {
  const r = await fetch("/api/scanner/run", { method: "POST" });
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

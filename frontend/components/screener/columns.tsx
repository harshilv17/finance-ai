import type { Entry } from "@/lib/lists";
import { MARKETS, num as fmt, type MarketId } from "@/lib/market";
import { PATTERNS, crossOf, type TF } from "@/lib/rules";
import type { Row } from "@/lib/screener";
import { Badge, EmaChips, RsHistory, Tier, crossText, day, pct, tone } from "./ui";

export type ColCtx = {
  market: MarketId;
  tf: TF;
  /** Closes on the "gain since" date, when one is set. */
  past: Record<string, number> | null;
  /** Entries of the watchlist being viewed, for performance since each was added. */
  list: Record<string, Entry> | null;
  notes: Record<string, string>;
};
type V = string | number | boolean | null | undefined;
export type Col = {
  key: string;
  group: string;
  label: (c: ColCtx) => string;
  hint?: string;
  /** Sort and export value. */
  v: (r: Row, c: ColCtx) => V;
  cell?: (r: Row, c: ColCtx) => React.ReactNode;
  cls?: (r: Row, c: ColCtx) => string;
  text?: boolean;
  only?: MarketId;
};

const col = (key: string, group: string, label: string | Col["label"], v: Col["v"], x: Partial<Col> = {}): Col => ({
  key, group, v, label: typeof label === "string" ? () => label : label, ...x,
});
/** Signed percentage, coloured by direction. */
const move = (key: string, group: string, label: string | Col["label"], v: (r: Row, c: ColCtx) => number | null | undefined, x: Partial<Col> = {}) =>
  col(key, group, label, v, { cell: (r, c) => pct(v(r, c)), cls: (r, c) => tone(v(r, c)), ...x });
const num = (key: string, group: string, label: string | Col["label"], v: (r: Row) => number | null | undefined, d: number, good?: (v: number) => boolean, hint?: string) =>
  col(key, group, label, v, { hint, cell: (r) => v(r)?.toFixed(d) ?? "—", cls: (r) => (good && v(r) != null && good(v(r)!) ? "text-accent" : "") });

const since = (now: number, then: number | undefined) => (then ? (now / then - 1) * 100 : null);
const P = "Price and volume", E = "Averages and pivots", B = "Breakouts and trend", R = "Relative strength", M = "Mutual funds", X = "Results", F = "Fundamentals", O = "Yours";

export const COLUMNS: Col[] = [
  col("exch", P, "Exchange", (r) => r.exch, { text: true }),
  col("cap", P, "Size", (r) => r.marketCap, { text: true }),
  col("currentClose", P, "Close", (r) => r.currentClose, { cell: (r) => fmt(r.symbol, r.currentClose) }),
  move("chg1d", P, "1D %", (r) => r.chg1d),
  move("chg1w", P, "1W %", (r) => r.chg1w),
  move("chg1m", P, "1M %", (r) => r.chg1m),
  col("rsi", P, (c) => (c.tf === "W" ? "W-RSI" : "RSI"), (r, c) => (c.tf === "W" ? r.wRsi : r.rsi), {
    hint: "Green when above its own 14-bar average",
    cell: (r, c) => (c.tf === "W" ? r.wRsi : r.rsi)?.toFixed(0) ?? "—",
    cls: (r, c) => ((c.tf === "W" ? r.wRsiAboveMa : r.rsiAboveMa) ? "text-accent" : "text-muted"),
  }),
  num("volRatio", P, "Vol ×", (r) => r.volRatio, 1, (v) => v >= 2, "Today against the 20-day average"),
  num("volRatio9", P, "Vol × 9d", (r) => r.volRatio9, 1, (v) => v >= 2, "Today against the 9-day average"),
  num("vol5x20", P, "Vol 5d/20d", (r) => r.vol5x20, 2, (v) => v >= 1.5),
  num("turnoverCr", P, (c) => `Traded ${MARKETS[c.market].unit}`, (r) => r.turnoverCr, 1),
  move("gapPct", P, "Gap %", (r) => r.gapPct),
  num("w52HighDist", P, "52wH %", (r) => r.w52HighDist, 1, (v) => v >= -10, "Distance from the 52-week high"),

  col("emas", E, "EMAs", (r, c) => ([10, 20, 50, 200] as const).filter((p) => r.currentClose > ((c.tf === "W" ? r[`wEma${p}`] : r[`ema${p}`]) ?? Infinity)).length, {
    hint: "Price above or below EMA 10, 20, 50, 200", cell: (r, c) => <EmaChips r={r} tf={c.tf} />,
  }),
  move("emaDistPct", E, (c) => (c.tf === "W" ? "Δ W-EMA20" : "Δ EMA20"), (r, c) => (c.tf === "W" ? r.wEmaDistPct : r.emaDistPct)),
  col("cross", E, "10×20", (r, c) => crossOf(r, c.tf, "10x20"), {
    hint: "Bars since EMA 10 crossed EMA 20", cell: (r, c) => crossText(crossOf(r, c.tf, "10x20")), cls: (r, c) => tone(crossOf(r, c.tf, "10x20")),
  }),
  col("dailyZone", E, "D-pivot", (r) => r.dailyZone, { text: true, cls: (r) => (r.dailyZone.startsWith("R1") ? "text-accent" : "text-muted") }),
  col("weeklyZone", E, "W-pivot", (r) => r.weeklyZone, { text: true, cls: (r) => (r.weeklyZone?.startsWith("R1") ? "text-accent" : "text-muted") }),

  col("boPct", B, "BO candle", (r) => r.boPct, {
    hint: "Day gain of the latest candle that cleared the 20-bar high on 1.5× volume, and how many bars ago",
    cell: (r) => (r.boPct == null ? "—" : <>{pct(r.boPct)} <span className="text-muted">{r.boAgo}b</span></>), cls: (r) => tone(r.boPct),
  }),
  num("boVol", B, "BO vol ×", (r) => r.boVol, 1, (v) => v >= 3),
  col("stage2Score", B, "Stage 2", (r) => r.stage2Score, { cell: (r) => `${r.stage2Score}/7`, cls: (r) => (r.stage2Pass ? "text-accent font-medium" : "text-muted") }),
  col("accumulationScore", B, "Acc", (r) => r.accumulationScore, { hint: "Accumulation signals", cell: (r) => `${r.accumulationScore}/5`, cls: (r) => (r.accumulationPass ? "text-accent font-medium" : "text-muted") }),
  col("signals", B, "Signals", (r) => [r.breakoutPass, r.darvasBreakout, r.fractalBreakout, r.tight3].filter(Boolean).length, {
    text: true,
    cell: (r, c) => {
      const x = crossOf(r, c.tf, "10x20");
      return (
        <div className="flex gap-1 flex-wrap min-w-[9rem]">
          {r.breakoutPass && <Badge on>{r.isBaseBreakout ? "Tight BO" : "Breakout"}</Badge>}
          {r.darvasBreakout && <Badge on>Darvas</Badge>}
          {r.fractalBreakout && <Badge on>Fractal</Badge>}
          {x != null && x > 0 && x <= 5 && <Badge on>Bull ×{x}</Badge>}
          {r.tight3 && <Badge on>3 tight</Badge>}
          {r.nr7 && <Badge>NR7</Badge>}
          {(r.patterns ?? (r.isDoji ? ["doji"] : [])).map((p) => <Badge key={p}>{PATTERNS[p] ?? p}</Badge>)}
          {r.ipo && <Badge>IPO</Badge>}
          {r.fno && <Badge>F&amp;O</Badge>}
        </div>
      );
    },
  }),

  col("rsRankScore", R, "RS", (r) => r.rsRankScore, {
    hint: "Strength against the index, ranked 1 to 99",
    cell: (r) => <><Tier t={r.rsTier} /> <span className="text-muted">{r.rsRankScore?.toFixed(0) ?? "—"}{r.rsRankTrend === "up" ? "▲" : r.rsRankTrend === "down" ? "▼" : ""}</span></>,
  }),
  col("rsHist", R, "RS history", (r) => (r.rsHist?.[1] != null && r.rsHist[3] != null ? r.rsHist[3] - r.rsHist[1] : null), {
    hint: "Rank 30, 15 and 5 sessions ago, then today. Sorts by the 15-session change", text: true, cell: (r) => <RsHistory h={r.rsHist} />, cls: () => "text-muted",
  }),

  { ...num("mfPct", M, "Funds %", (r) => r.mfPct, 1, undefined, "Share of the company held by mutual funds, last quarterly filing"), only: "IN" },
  move("mfChg", M, "Funds chg", (r) => r.mfChg, { only: "IN", hint: "Change in points since the quarter before", cell: (r) => pct(r.mfChg, 2) }),
  col("mfFunds", M, "Fund count", (r) => r.mfFunds, { only: "IN", cell: (r) => (r.mfFunds == null ? "—" : <>{r.mfFunds} {!!r.mfFundsChg && <span className={tone(r.mfFundsChg)}>{pct(r.mfFundsChg, 0)}</span>}</>) }),

  col("lastEarn", X, "Last results", (r) => r.lastEarn, { text: true, cell: (r) => day(r.lastEarn), cls: () => "text-muted" }),
  move("ePrePct", X, "−1D %", (r) => r.ePrePct, { hint: "Move the day before results" }),
  move("eDayPct", X, "E-day %", (r) => r.eDayPct),
  move("ePostPct", X, "+1D %", (r) => r.ePostPct, { hint: "Move the day after results" }),
  col("nextEarn", X, "Next results", (r) => r.nextEarn, { text: true, cell: (r) => day(r.nextEarn), cls: () => "text-muted" }),

  col("mcapCr", F, (c) => `Mcap ${MARKETS[c.market].unit}`, (r) => r.mcapCr, { cell: (r) => (r.mcapCr == null ? "—" : fmt(r.symbol, Math.round(r.mcapCr))) }),
  num("pe", F, "P/E", (r) => r.pe, 1, (v) => v > 0 && v < 25),
  num("pb", F, "P/B", (r) => r.pb, 1),
  num("roe", F, "ROE %", (r) => r.roe, 1, (v) => v >= 15),
  num("opm", F, "Op. margin %", (r) => r.opm, 1),
  num("npm", F, "Net margin %", (r) => r.npm, 1),
  num("revG", F, "Sales growth %", (r) => r.revG, 1, (v) => v >= 15),
  num("epsG", F, "Profit growth %", (r) => r.epsG, 1, (v) => v >= 15),
  num("de", F, "Debt/Equity %", (r) => r.de, 0, (v) => v < 50),
  num("divY", F, "Div. yield %", (r) => r.divY, 2),

  col("past", O, "Close then", (r, c) => c.past?.[r.symbol], { hint: "Close on the date picked in Gain since", cell: (r, c) => (c.past?.[r.symbol] == null ? "—" : fmt(r.symbol, c.past[r.symbol])) }),
  move("gain", O, "Gain since %", (r, c) => since(r.currentClose, c.past?.[r.symbol])),
  move("added", O, "Since added %", (r, c) => since(r.currentClose, c.list?.[r.symbol]?.px), { hint: "Move since you added it to this watchlist" }),
  col("note", O, "Note", (r, c) => c.notes[r.symbol], { text: true }),
];
export const COL = new Map(COLUMNS.map((c) => [c.key, c]));

export const DEFAULT_COLS = {
  tech: ["currentClose", "chg1d", "chg1w", "chg1m", "rsi", "volRatio", "gapPct", "w52HighDist", "emas", "emaDistPct", "cross", "dailyZone", "weeklyZone",
    "boPct", "stage2Score", "accumulationScore", "rsRankScore", "rsHist", "mfPct", "mfChg", "lastEarn", "ePrePct", "eDayPct", "ePostPct", "nextEarn", "signals", "note"],
  fund: ["currentClose", "chg1d", "mcapCr", "pe", "pb", "roe", "opm", "npm", "revG", "epsG", "de", "divY", "mfPct", "mfChg", "mfFunds", "note"],
};

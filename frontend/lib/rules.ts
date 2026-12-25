import type { MarketId } from "./market";
import { EMA_PERIODS, type Ema, type Row } from "./screener";

/** Every screen condition in one list. The page's chips and the filter panel both render from it. */
export type TF = "D" | "W";
export type Val = number | string | null;
type Num = number | null | undefined;
export type Param = { label: string; def: Val; options?: [string, string][] };
/** `past`: closes on the page's "Gain since" date, when one is set. */
export type Ctx = { tf: TF; notes: Record<string, string>; today: string; past?: Record<string, number> | null };
export const GROUPS = ["Trend and momentum", "Signals", "Fundamentals", "Mutual funds", "Workflow"] as const;
export type Rule = {
  id: string;
  group: (typeof GROUPS)[number];
  label: (p: Val[]) => string;
  hint: string;
  params: Param[];
  /** Shown as a one-click chip above the table. */
  chip: boolean;
  /** Set when only one market has the data. */
  only?: MarketId;
  test: (r: Row, p: Val[], c: Ctx) => boolean;
};

export const CAPS = ["all", "Large", "Mid", "Small", "Micro", "Nano", "SME"] as const;
export type Cap = (typeof CAPS)[number];
/** What a saved setup or a share link holds. `on` maps rule id to its parameter values. */
export type Setup = { on: Record<string, Val[]>; cap: Cap; sector: string; tf: TF };
export const EMPTY: Setup = { on: {}, cap: "all", sector: "", tf: "D" };
/** What the screener opens on: stocks with enough trading to buy and sell. LIQUID in the backend's store.py must match. */
export const START: Setup = { ...EMPTY, on: { liquid: [5] } };
/** Whether the first stocks to arrive are already the right answer. The timeframe only changes columns. */
export const isStart = (s: Setup) => JSON.stringify({ ...s, tf: "D" }) === JSON.stringify(START);

export const PATTERNS: Record<string, string> = {
  doji: "Doji", marubozu: "Marubozu", hammer: "Hammer", shootingStar: "Shooting star",
  bullEngulf: "Bullish engulfing", bearEngulf: "Bearish engulfing", insideBar: "Inside bar",
};
const ZONES: [string, string][] = [["", "Any"], ["R1", "Above R1"], ["R1-PP", "Pivot to R1"], ["PP-S1", "S1 to pivot"], ["S1", "Below S1"]];
const PAIRS: [string, string][] = ["5x20", "9x21", "10x20", "20x50", "50x200"].map((k) => [k, k.replace("x", " over ")]);
const STACKS: [string, string][] = ["20,50,200", "10,20,50,200", "10,20,50", "9,21,50"].map((s) => [s, s.replaceAll(",", " > ")]);

const between = (v: Num, lo: Val, hi: Val) => v != null && (lo == null || v >= +lo) && (hi == null || v <= +hi);
const atLeast = (v: Num, lo: Val) => between(v, lo, null);
const n = (label: string, def: number | null): Param => ({ label, def });
const pick = (label: string, options: [string, string][]): Param => ({ label, def: options[0][0], options });
const emaOf = (r: Row, tf: TF, period: Val) => r[`${tf === "W" ? "wEma" : "ema"}${period as Ema}`] ?? null;
const fromEma = (r: Row, tf: TF, period: Val) => {
  const e = emaOf(r, tf, period);
  return e ? (r.currentClose / e - 1) * 100 : null;
};
export const crossOf = (r: Row, tf: TF, pair: string): number | null => {
  const c = tf === "W" ? r.wCrosses : r.crosses;
  if (c) return c[pair] ?? null;
  if (pair !== "10x20") return null; // scans from before `crosses` only carried this pair
  const [side, bars] = tf === "W" ? [r.wEmaCross, r.wEmaCrossCandles] : [r.emaCross, r.emaCrossCandles];
  return side === "bull" ? bars : side === "bear" ? -bars : 0;
};
const agoOf = (v: Num, flag: boolean): Num => (v === undefined ? (flag ? 0 : null) : v);

type Def = Partial<Pick<Rule, "params" | "chip" | "only">> & { label: string | Rule["label"] };
const rule = (id: string, group: Rule["group"], hint: string, d: Def, test: Rule["test"]): Rule => ({
  id, group, hint, test, params: d.params ?? [], chip: d.chip ?? false, only: d.only,
  label: typeof d.label === "string" ? () => d.label as string : d.label,
});
/** A rule that follows the Daily/Weekly toggle, plus a weekly-only twin so both can be required at once. */
const both = (
  id: string, group: Rule["group"], hint: string, d: Def, test: (r: Row, p: Val[], tf: TF) => boolean,
): Rule[] => {
  const base = rule(id, group, hint, d, (r, p, c) => test(r, p, c.tf));
  return [base, { ...base, id: `w:${id}`, chip: false, label: (p) => `Weekly: ${base.label(p)}`, test: (r, p) => test(r, p, "W") }];
};

const T = "Trend and momentum", S = "Signals", F = "Fundamentals", M = "Mutual funds", W = "Workflow";

export const RULES: Rule[] = [
  ...both("aligned", T, "Price above the shortest average, and the averages stacked in order", { label: "EMAs aligned", chip: true, params: [pick("Stack", STACKS)] },
    (r, [stack], tf) => {
      const v = [r.currentClose, ...String(stack).split(",").map((p) => emaOf(r, tf, p))];
      return v.every((x, i) => x != null && (i === 0 || (v[i - 1] as number) > x));
    }),
  ...both("aboveAll", T, "Price above EMA 10, 20, 50 and 200 in any order. An average without enough history is skipped", { label: "Above all EMAs" },
    (r, _, tf) => {
      const v = [10, 20, 50, 200].map((p) => emaOf(r, tf, p)).filter((x) => x != null);
      return v.length > 0 && v.every((x) => r.currentClose > x);
    }),
  ...both("converge", T, "EMA 10, 20 and 50 squeezed together", { label: "EMAs converge", chip: true, params: [n("Within %", 2)] },
    (r, [max], tf) => {
      const v = [10, 20, 50].map((p) => emaOf(r, tf, p));
      if (v.some((x) => x == null)) return false;
      return ((Math.max(...(v as number[])) - Math.min(...(v as number[]))) / r.currentClose) * 100 <= +(max ?? 100);
    }),
  ...both("emaDist", T, "How far price sits from one average. Negative is below it", {
    label: "% from EMA", params: [pick("EMA", [20, ...EMA_PERIODS.filter((p) => p !== 20)].map((p) => [String(p), String(p)])), n("From %", 0), n("To %", 5)],
  }, (r, [p, lo, hi], tf) => between(fromEma(r, tf, p), lo, hi)),
  ...both("bull", T, "Fast average crossed above the slow one recently", {
    label: "Fresh bull cross", chip: true, params: [{ ...pick("Pair", PAIRS), def: "10x20" }, n("Within bars", 5)],
  }, (r, [pair, max], tf) => between(crossOf(r, tf, String(pair)), 1, max)),
  ...both("rsi60", T, "RSI-14 inside a range", { label: ([lo, hi]) => (hi == null || +hi >= 100 ? `RSI ≥ ${lo ?? 0}` : `RSI ${lo ?? 0} to ${hi}`), chip: true, params: [n("From", 60), n("To", 100)] },
    (r, [lo, hi], tf) => between(tf === "W" ? r.wRsi : r.rsi, lo, hi)),
  ...both("rsiMa", T, "RSI-14 above its own 14-bar average. Leave bars empty for any time", { label: "RSI > MA", chip: true, params: [n("Crossed within bars", null)] },
    (r, [max], tf) => {
      if (!(tf === "W" ? r.wRsiAboveMa : r.rsiAboveMa)) return false;
      return max == null || between(tf === "W" ? r.wRsiCrossN : r.rsiCrossN, 1, max);
    }),
  rule("stage2", T, "Rules passed in the 7-point trend template", { label: ([m]) => (+(m ?? 7) >= 7 ? "Stage 2" : `Stage 2 (${m}+ of 7)`), chip: true, params: [n("Rules, at least", 7)] },
    (r, [min]) => atLeast(r.stage2Score, min)),
  rule("rsA", T, "Percentile strength against the index over 5, 20 and 50 days", { label: "RS leaders", chip: true, params: [n("Rank, at least", 80)] },
    (r, [min]) => atLeast(r.rsRankScore, min)),
  rule("rsUp", T, "Strength rank now minus the rank 15 sessions ago", { label: "RS rank rising", params: [n("Points, at least", 15)] },
    (r, [min]) => r.rsHist?.[1] != null && r.rsHist[3] != null && r.rsHist[3] - r.rsHist[1] >= +(min ?? 0)),
  rule("vol", T, "Today's volume against its average", {
    label: ([x]) => `Volume ≥ ${x ?? 0}×`, chip: true, params: [n("Times", 2), pick("Average", [["20", "20 days"], ["9", "9 days"]])],
  }, (r, [min, avg]) => atLeast(avg === "9" ? r.volRatio9 : r.volRatio, min)),
  rule("liquid", T, "Value traded in the last session, in ₹ crore (India) or $ million (US). Leaves out stocks too thin to buy or sell easily", { label: ([x]) => `Traded ≥ ${x ?? 0}`, chip: true, params: [n("At least", 5)] },
    (r, [min]) => atLeast(r.turnoverCr, min)),
  rule("volExp", T, "Average volume of the last 5 days against the last 20", { label: "Volume expanding", params: [n("Times", 1.5)] },
    (r, [min]) => atLeast(r.vol5x20, min)),
  rule("gap", T, "Open against the previous close", {
    label: "Opening gap", params: [n("At least %", 3), pick("Direction", [["up", "Up"], ["down", "Down"], ["any", "Either"]])],
  }, (r, [min, dir]) => r.gapPct != null && (dir === "up" ? r.gapPct : dir === "down" ? -r.gapPct : Math.abs(r.gapPct)) >= +(min ?? 0)),
  rule("near", T, "Distance below the 52-week high", { label: "Near 52w high", chip: true, params: [n("Within %", 10)] },
    (r, [max]) => r.w52HighDist != null && -r.w52HighDist <= +(max ?? 100)),

  rule("breakout", S, "Closed above a 40-bar base on 1.5× volume in the last 10 bars, and still above it", { label: "Breakout", chip: true }, (r) => r.breakoutPass),
  rule("tight", S, "The same breakout, from a shallow base", { label: "Tight-base breakout", chip: true, params: [n("Base depth, at most %", 15)] },
    (r, [max]) => r.breakoutPass && between(r.baseDepthPct, null, max)),
  rule("boCandle", S, "A single candle that cleared the 20-bar high on 1.5× volume", { label: "Breakout candle", params: [n("Day gain, at least %", 5), n("Within bars", 10)] },
    (r, [min, max]) => atLeast(r.boPct, min) && between(r.boAgo, null, max)),
  ...both("fractal", S, "Close crossed the latest Williams fractal high. 0 is the latest bar, up to 4 back", { label: "Fractal breakout", chip: true, params: [n("Bars ago, at most", 0)] },
    (r, [max], tf) => between(tf === "W" ? r.wFractalAgo : agoOf(r.fractalAgo, r.fractalBreakout), 0, max)),
  ...both("darvas", S, "Close crossed the top of a 20-bar Darvas box. 0 is the latest bar, up to 4 back", { label: "Darvas breakout", chip: true, params: [n("Bars ago, at most", 0)] },
    (r, [max], tf) => between(tf === "W" ? r.wDarvasAgo : agoOf(r.darvasAgo, r.darvasBreakout), 0, max)),
  rule("pivot", S, "Close crossed above the daily pivot. 0 is the latest session, up to 4 back", { label: "Crossed pivot", chip: true, params: [n("Sessions ago, at most", 0)] },
    (r, [max]) => between(agoOf(r.pivotAgo, r.crossedPivot), 0, max)),
  rule("wPivot", S, "Daily close crossed above the weekly pivot", { label: "Crossed weekly pivot", params: [n("Sessions ago, at most", 0)] },
    (r, [max]) => between(r.wPivotAgo, 0, max)),
  rule("dZone", S, "Where price sits between today's pivot levels", { label: "Daily pivot zone", params: [pick("Zone", ZONES)] }, (r, [z]) => !z || r.dailyZone === z),
  rule("wZone", S, "Where price sits between this week's pivot levels", { label: "Weekly pivot zone", params: [pick("Zone", ZONES)] }, (r, [z]) => !z || r.weeklyZone === z),
  rule("tight3", S, "Three closes within 1.5% of each other, above the 20 EMA", { label: "3 tight closes", chip: true }, (r) => !!r.tight3),
  ...both("candle", S, "Candlestick shape on the latest bar", { label: "Candle pattern", params: [pick("Pattern", [["", "Any"], ...Object.entries(PATTERNS)])] },
    (r, [k], tf) => { const p = (tf === "W" ? r.wPatterns : r.patterns) ?? []; return k ? p.includes(String(k)) : p.length > 0; }),
  rule("acc", S, "Buying signals out of 5: up-day volume, OBV, A/D line, tight bands, volume dry-up", { label: "Accumulation", chip: true, params: [n("Signals, at least", 4)] },
    (r, [min]) => atLeast(r.accumulationScore, min)),
  rule("nr7", S, "Narrowest range of the last 7 bars", { label: "NR7", chip: true }, (r) => r.nr7),
  rule("earnUp", S, "Best of the day before, the day of and the day after the last results", { label: "Good results reaction", params: [n("At least %", 5)] },
    (r, [min]) => [r.ePrePct, r.eDayPct, r.ePostPct].some((x) => atLeast(x, min))),

  rule("mcap", F, "Market value in ₹ crore (India) or $ million (US)", { label: "Market cap range", params: [n("From", 1000), n("To", null)] }, (r, [lo, hi]) => between(r.mcapCr, lo, hi)),
  rule("pe25", F, "Trailing price to earnings, profitable companies only", { label: ([x]) => `P/E under ${x ?? "any"}`, chip: true, params: [n("Under", 25)] },
    (r, [max]) => r.pe != null && r.pe > 0 && (max == null || r.pe < +max)),
  rule("roe15", F, "Return on equity", { label: ([x]) => `ROE ${x ?? 0}%+`, chip: true, params: [n("At least %", 15)] }, (r, [min]) => atLeast(r.roe, min)),
  rule("lowdebt", F, "Debt as a share of equity", { label: "Low debt", chip: true, params: [n("Under %", 50)] }, (r, [max]) => r.de != null && (max == null || r.de < +max)),
  rule("revg", F, "Revenue against the same quarter last year", { label: ([x]) => `Sales growth ${x ?? 0}%+`, chip: true, params: [n("At least %", 15)] }, (r, [min]) => atLeast(r.revG, min)),
  rule("epsg", F, "Earnings against the same quarter last year", { label: ([x]) => `Profit growth ${x ?? 0}%+`, chip: true, params: [n("At least %", 15)] }, (r, [min]) => atLeast(r.epsG, min)),
  rule("div", F, "Dividend yield", { label: ([x]) => `Dividend ${x ?? 0}%+`, chip: true, params: [n("At least %", 1)] }, (r, [min]) => atLeast(r.divY, min)),

  rule("mfUp", M, "Funds' share of the company rose by this many points since the quarter before", { label: "Funds adding", chip: true, only: "IN", params: [n("Points, at least", 0.5)] },
    (r, [min]) => atLeast(r.mfChg, min)),
  rule("mfNew", M, "More funds hold it than the quarter before", { label: "More funds holding", only: "IN", params: [n("Funds, at least", 2)] }, (r, [min]) => atLeast(r.mfFundsChg, min)),
  rule("mfHeld", M, "Funds' total share of the company", { label: "Funds hold", only: "IN", params: [n("From %", 5), n("To %", null)] }, (r, [lo, hi]) => between(r.mfPct, lo, hi)),

  rule("noEarn", W, "Leave out stocks with results due soon", { label: "No results soon", params: [n("Days", 7)] },
    (r, [days], c) => !r.nextEarn || r.nextEarn < c.today || (Date.parse(r.nextEarn) - Date.parse(c.today)) / 864e5 > +(days ?? 0)),
  rule("earnSoon", W, "Only stocks with a results date coming up. Leave days empty for any future date", { label: "Results coming up", params: [n("Within days", 14)] },
    (r, [days], c) => !!r.nextEarn && r.nextEarn >= c.today && (days == null || (Date.parse(r.nextEarn) - Date.parse(c.today)) / 864e5 <= +days)),
  rule("gainSince", W, "Move since the date picked in Gain since, above the table. Does nothing until you pick one", { label: "Gain since date", params: [n("From %", 0), n("To %", null)] },
    (r, [lo, hi], c) => {
      if (!c.past) return true;
      const then = c.past[r.symbol];
      return !!then && between((r.currentClose / then - 1) * 100, lo, hi);
    }),
  rule("noted", W, "Only stocks you wrote a note on", { label: "Has a note" }, (r, _, c) => !!c.notes[r.symbol]),
  rule("ipo", W, "Listed less than about a year ago", { label: "IPO stocks", chip: true }, (r) => r.ipo),
  rule("fno", W, "Stocks with futures and options, or everything else", { label: ([k]) => (k === "no" ? "Not in F&O" : "F&O stocks"), chip: true, only: "IN", params: [pick("Show", [["yes", "Only F&O"], ["no", "Exclude F&O"]])] },
    (r, [k]) => (k === "no" ? r.fno === false : r.fno === true)),
  rule("exch", W, "Where the stock is listed. BSE means it trades there and not on NSE", { label: ([x]) => `Listed on ${x}`, only: "IN", params: [pick("Exchange", [["NSE", "NSE"], ["BSE", "BSE only"]])] }, (r, [x]) => r.exch === x),
  rule("noT2T", W, "Leave out trade-to-trade stocks (series BE and BZ), which allow no intraday selling", { label: "Exclude BE / BZ", only: "IN" },
    (r) => r.series !== "BE" && r.series !== "BZ"),
];
export const BY_ID = new Map(RULES.map((r) => [r.id, r]));

export const defaults = (id: string): Val[] => BY_ID.get(id)!.params.map((p) => p.def);

export function matches(rows: Row[], s: Setup, notes: Record<string, string>, today: string, market: MarketId = "IN", past: Ctx["past"] = null): Row[] {
  // A setup saved in one market still works in the other: rules it has no data for are skipped, not failed.
  const tests = Object.entries(s.on).map(([id, p]) => [BY_ID.get(id)!, p] as const).filter(([r]) => !r.only || r.only === market);
  const ctx: Ctx = { tf: s.tf, notes, today, past };
  return rows.filter(
    (r) => (s.cap === "all" || r.marketCap === s.cap) && (!s.sector || r.sector === s.sector) && tests.every(([t, p]) => t.test(r, p, ctx)),
  );
}

/** Rebuild a setup from storage or a share link. Anything unknown or of the wrong type falls back to a default. */
export function cleanSetup(raw: unknown): Setup {
  const x = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  // Filter sets saved before rules had parameters held a plain list of chip names.
  const on = (Array.isArray(x.active) ? Object.fromEntries(x.active.map((k) => [k, []])) : x.on ?? {}) as Record<string, unknown>;
  const out: Setup["on"] = {};
  for (const [id, vals] of Object.entries(on)) {
    const r = BY_ID.get(id);
    if (!r) continue;
    const v = Array.isArray(vals) ? vals : [];
    out[id] = r.params.map((p, i) => {
      if (p.options) return p.options.some(([k]) => k === v[i]) ? (v[i] as string) : p.def;
      return v[i] === null || (typeof v[i] === "number" && Number.isFinite(v[i])) ? (v[i] as number | null) : p.def;
    });
  }
  return {
    on: out,
    cap: CAPS.includes(x.cap as Cap) ? (x.cap as Cap) : "all",
    sector: typeof x.sector === "string" ? x.sector.slice(0, 80) : "",
    tf: x.tf === "W" ? "W" : "D",
  };
}

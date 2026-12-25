// Run: bun lib/rules.check.ts   (plain asserts, no test framework)
import assert from "node:assert/strict";
import { csvCell, parseHoldings, parseTickers } from "./lists";
import { resolve, tvSymbol } from "./market";
import { treemap } from "./treemap";
import { findStocks } from "./search";
import { EMPTY, RULES, START, cleanSetup, defaults, isStart, matches, type Setup, type Val } from "./rules";
import type { Row } from "./screener";

const row = (x: Partial<Row>) => ({ symbol: "X", currentClose: 100, marketCap: "Large", sector: "IT", rsHist: [], ...x }) as Row;
const hits = (on: Setup["on"], r: Partial<Row>, tf: "D" | "W" = "D") =>
  matches([row(r)], { on, cap: "all", sector: "", tf }, { NOTED: "hi" }, "2026-12-24").length === 1;
const d = (id: string, ...p: Val[]) => ({ [id]: p.length ? p : defaults(id) });

assert.equal(new Set(RULES.map((r) => r.id)).size, RULES.length, "duplicate rule id");

const stacked = { ema10: 99, ema20: 95, ema50: 90, ema200: 80, wEma20: 110, wEma50: 90, wEma200: 80 };
assert(hits(d("aligned"), stacked) && !hits(d("aligned"), { ...stacked, ema50: 96 }));
assert(!hits(d("aligned"), stacked, "W"), "follows the weekly toggle");
assert(!hits({ ...d("aligned"), ...d("w:aligned") }, stacked), "weekly twin applies while viewing daily");
assert(!hits(d("aligned"), { ...stacked, ema200: null }), "missing history never passes");
assert(hits(d("aboveAll"), { ema10: 90, ema20: 95 }) && !hits(d("aboveAll"), {}));
assert(hits(d("emaDist", "50", 0, 12), stacked) && !hits(d("emaDist", "50", 0, 10), stacked));
assert(hits(d("bull"), { crosses: { "10x20": 3 } }) && !hits(d("bull"), { crosses: { "10x20": -3 } }) && !hits(d("bull"), { crosses: { "10x20": 9 } }));
assert(hits(d("bull"), { emaCross: "bull", emaCrossCandles: 2 }), "snapshot from before `crosses`");
assert(hits(d("near"), { w52HighDist: -10 }) && !hits(d("near"), { w52HighDist: -10.1 }) && !hits(d("near"), { w52HighDist: null }));
assert(hits(d("gap", 3, "down"), { gapPct: -4 }) && !hits(d("gap", 3, "up"), { gapPct: -4 }));
assert(hits(d("fractal"), { fractalAgo: 0 }) && !hits(d("fractal"), { fractalAgo: 2 }) && hits(d("fractal", 2), { fractalAgo: 2 }) && !hits(d("fractal", 4), { fractalAgo: null }));
assert(hits(d("fno"), { fno: true }) && !hits(d("fno"), {}) && hits(d("fno", "no"), { fno: false }));
assert(hits(d("noEarn"), {}) && !hits(d("noEarn"), { nextEarn: "2026-12-30" }) && hits(d("noEarn"), { nextEarn: "2027-01-10" }));
assert(hits(d("earnSoon"), { nextEarn: "2026-12-24" }) && hits(d("earnSoon"), { nextEarn: "2027-01-07" }) && !hits(d("earnSoon"), { nextEarn: "2027-01-08" }));
assert(!hits(d("earnSoon"), {}) && !hits(d("earnSoon", null), { nextEarn: "2026-12-23" }) && hits(d("earnSoon", null), { nextEarn: "2027-06-01" }));
const gained = (then: Record<string, number> | null, ...p: Val[]) =>
  matches([row({})], { on: d("gainSince", ...p), cap: "all", sector: "", tf: "D" }, {}, "2026-12-24", "IN", then).length === 1;
assert(gained({ X: 80 }, 25, null) && !gained({ X: 80 }, 26, null) && !gained({ X: 80 }, 0, 20) && gained({ X: 125 }, -20, 0));
assert(gained(null) && !gained({}), "no date picked changes nothing; a stock with no price that day fails");
assert.equal(matches([row({ symbol: "AAPL.US" })], { on: d("fno"), cap: "all", sector: "", tf: "D" }, {}, "2026-12-24", "US").length, 1, "India-only rule is skipped in the US");
assert(hits(d("liquid"), { turnoverCr: 9 }) && !hits(d("liquid"), { turnoverCr: 1 }));
assert(isStart(START) && isStart({ ...START, tf: "W" }) && isStart(cleanSetup(START)) && !isStart(EMPTY) && !isStart({ ...START, sector: "IT" }));
assert(hits(d("noted"), { symbol: "NOTED" }) && !hits(d("noted"), {}));
assert(!hits(d("pe25"), { pe: -4 }) && hits(d("pe25"), { pe: 24 }));

// Old saved filters, and hostile share links
assert.deepEqual(cleanSetup({ active: ["stage2", "gone"], cap: "Mid", sector: "IT", tf: "W", watchOnly: true }),
  { on: { stage2: [7] }, cap: "Mid", sector: "IT", tf: "W" });
assert.deepEqual(cleanSetup({ on: { gap: ["<b>", "sideways"], __proto__: [1], near: [null] }, cap: "Huge", tf: 5 }),
  { on: { gap: [3, "up"], near: [null] }, cap: "all", sector: "", tf: "D" });
assert.deepEqual(cleanSetup(null), { on: {}, cap: "all", sector: "", tf: "D" });

assert.deepEqual(parseTickers('NSE:TCS, infy.NS\nM&M;BAJAJ-AUTO-EQ "TCS" <script>'), ["TCS", "INFY", "M&M", "BAJAJ-AUTO"]);
assert.deepEqual(parseTickers("NASDAQ:AAPL BRK-B.US 3CIT.BO X.EVIL"), ["AAPL", "BRK-B.US", "3CIT.BO"]);
assert.equal(resolve("AAPL", new Set(["AAPL.US"])), "AAPL.US");
assert.deepEqual([tvSymbol({ symbol: "BRK-B.US", exch: "NYSE" }), tvSymbol({ symbol: "3CIT.BO", exch: "BSE" }), tvSymbol({ symbol: "BAJAJ-AUTO" })], ["NYSE:BRK.B", "BSE:3CIT", "NSE:BAJAJ-AUTO"]);
assert.deepEqual(
  parseHoldings('Client ID,AB1234\n\nSymbol,ISIN,Sector,Quantity Available,Average Price\nTCS,INE1,"IT, services",10,"3,200.50"\n,,,,\nINFY-EQ,INE2,IT,5,'),
  [{ symbol: "TCS", qty: 10, avg: 3200.5 }, { symbol: "INFY", qty: 5, avg: null }]);
assert.deepEqual(parseHoldings("nothing useful"), []);
assert.equal(csvCell('=cmd|"x"'), `"'=cmd|""x"""`);
assert.equal(csvCell(-3.2), "-3.2");

const S = (symbol: string, name: string, cap = "Large") => ({ symbol, name, cap });
const list = [S("RS.US", "Reliance, Inc."), S("RELIANCE", "Reliance Industries"), S("RELY.US", "Remitly", "Mid"), S("TCS", "Tata Consultancy"), S("ZZ", "Old Reliance", "Nano")];
assert.deepEqual(findStocks(list, "reli").map((s) => s.symbol), ["RELIANCE", "RS.US", "ZZ"]);
assert.deepEqual([findStocks(list, "rs")[0].symbol, findStocks(list, "  "), findStocks(list, "qqq")], ["RS.US", [], []]);

const vals = [50, 30, 10, 5, 3, 1, 1], tiles = treemap(vals, { x: 10, y: 20, w: 300, h: 200 });
tiles.forEach((t, i) => assert(Math.abs(t.w * t.h - (vals[i] / 100) * 60000) < 1e-6 && t.x >= 10 - 1e-9 && t.y >= 20 - 1e-9 && t.x + t.w <= 310 + 1e-9 && t.y + t.h <= 220 + 1e-9, "area and bounds"));
tiles.forEach((a, i) => tiles.slice(i + 1).forEach((b) => assert(a.x + a.w <= b.x + 1e-6 || b.x + b.w <= a.x + 1e-6 || a.y + a.h <= b.y + 1e-6 || b.y + b.h <= a.y + 1e-6, "no overlap")));
assert(tiles.length === 7 && Math.max(...tiles.slice(0, 3).map((t) => Math.max(t.w / t.h, t.h / t.w))) < 3 && treemap([], { x: 0, y: 0, w: 1, h: 1 }).length === 0);
console.log(`ok: ${RULES.length} rules`);

/** Run: bun lib/screen.check.ts. The screener's words, the numbers it picks, and a table that always fits. */
import assert from "node:assert/strict";
import { fit } from "../components/screener/fit";
import { COL, DEFAULT_COLS } from "../components/screener/columns";
import { SORTS, factsFor, isQuietRule, sayRule } from "./ask";
import { RULES, START, defaults } from "./rules";

for (const r of RULES) assert(sayRule(r.id, defaults(r.id)).length > 2, r.id);
assert.equal(sayRule("rsA", [90]), "strength of 90+");
assert.equal(sayRule("lowdebt", [50]), "low debt");
assert.match(sayRule("rsi60", [60, null]), /^RSI/);
assert(isQuietRule("liquid", [5]) && !isQuietRule("liquid", [50]));

const strongest = SORTS[0][1];
assert.deepEqual(factsFor(START, strongest, 4), ["rsRankScore", "chg1m", "w52HighDist", "volRatio"]);
assert.deepEqual(factsFor({ ...START, on: { pe25: [25], lowdebt: [50] } }, strongest, 3), ["pe", "de", "rsRankScore"], "what was asked comes first");
for (const r of RULES) for (const [, s] of SORTS) for (const k of factsFor({ ...START, on: { [r.id]: defaults(r.id) } }, s, 4)) assert(COL.has(k), `${r.id} shows ${k}`);

const cols = DEFAULT_COLS.tech, widths = cols.map((_, i) => 80 + (i % 3) * 40);
for (const width of [90, 300, 350, 390, 700, 1024, 1400, 2200]) {
  const seen: string[] = [];
  for (let at = 0; at < cols.length; ) {
    const n = fit(widths, at, width);
    assert(n >= 1);
    seen.push(...cols.slice(at, at + n));
    at += n;
  }
  assert.deepEqual(seen, DEFAULT_COLS.tech, `every column is reached once at ${width}`);
}
console.log("ok: screener");

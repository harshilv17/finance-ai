import { marketOf, ticker } from "./market";

type Named = { symbol: string; name?: string | null; cap: string | null };
const SIZE = ["Large", "Mid", "Small", "Micro", "SME", "Nano"];

/** Exact ticker, then tickers and names that start with the text, then names that contain it. Within each, bigger
 *  companies first, and India before the US at equal size. */
export function findStocks<T extends Named>(stocks: T[], text: string, limit = 8): T[] {
  const t = text.trim().toLowerCase();
  if (!t) return [];
  const rank = (s: T) => {
    const sym = ticker(s.symbol).toLowerCase(), name = (s.name ?? "").toLowerCase();
    const fit = sym === t ? 0 : sym.startsWith(t) || name.startsWith(t) ? 1 : name.includes(t) ? 2 : 3;
    return fit * 100 + Math.max(0, SIZE.indexOf(s.cap ?? "Nano")) * 10 + +(marketOf(s.symbol) === "US");
  };
  return stocks.map((s) => ({ s, k: rank(s) })).filter((x) => x.k < 300).sort((a, b) => a.k - b.k).slice(0, limit).map((x) => x.s);
}

/** What differs between the two markets. A symbol says which one it is in: "TCS", "3CIT.BO" (BSE only), "AAPL.US". */
export const MARKETS = {
  IN: { label: "India", universe: "NSE and BSE", cur: "₹", unit: "₹ Cr", locale: "en-IN", bench: "Nifty 50" },
  US: { label: "US", universe: "NYSE, Nasdaq and AMEX", cur: "$", unit: "$ M", locale: "en-US", bench: "S&P 500" },
} as const;
export type MarketId = keyof typeof MARKETS;

export const marketOf = (symbol: string): MarketId => (symbol.endsWith(".US") ? "US" : "IN");
/** The ticker people know: AAPL, not AAPL.US. BSE-only stocks keep .BO because NSE may have the same letters. */
export const ticker = (symbol: string) => symbol.replace(/\.US$/, "");
export const num = (symbol: string, v: number) => v.toLocaleString(MARKETS[marketOf(symbol)].locale);
export const price = (symbol: string, v: number) => MARKETS[marketOf(symbol)].cur + num(symbol, v);
/** EXCHANGE:TICKER, the form TradingView imports. */
export const tvSymbol = (r: { symbol: string; exch?: string }) =>
  `${r.exch ?? (r.symbol.endsWith(".BO") ? "BSE" : "NSE")}:${ticker(r.symbol).replace(/\.BO$/, "").replace("-", marketOf(r.symbol) === "US" ? "." : "-")}`;
/** Find a typed ticker in a set of known symbols: India first, then US, then BSE-only. */
export const resolve = (typed: string, known: { has(s: string): boolean }) =>
  [typed, `${typed}.US`, `${typed}.BO`].find((s) => known.has(s));

import type { Metadata } from "next";
import { cache } from "react";
import { preload } from "react-dom";
import StockView from "@/components/StockView";
import { ticker } from "@/lib/market";
import type { FullRow } from "@/lib/screener";

type Props = { params: Promise<{ symbol: string }> };
const symbolOf = async (p: Props) => decodeURIComponent((await p.params).symbol).toUpperCase();
const rowOf = cache((symbol: string): Promise<FullRow | null> =>
  fetch(`${process.env.API_URL}/api/scanner/stock/${encodeURIComponent(symbol)}`, { cache: "no-store", signal: AbortSignal.timeout(1500) })
    .then((r) => (r.ok ? r.json() : null))
    .catch(() => null));

export async function generateMetadata(p: Props): Promise<Metadata> {
  const symbol = await symbolOf(p);
  const name = (await rowOf(symbol))?.name;
  return { title: name ? `${ticker(symbol)}: ${name}` : ticker(symbol) };
}

/** The scan's row for this stock goes out inside the page, so the price is there on first paint. Without it (server
 *  slow, or stock not in the scan) the browser asks for it itself. */
export default async function StockPage(p: Props) {
  const symbol = await symbolOf(p);
  // The chart asks for this same address once its code has loaded.
  preload(`/api/scanner/chart/${encodeURIComponent(symbol)}?bars=260&tf=D`, { as: "fetch", crossOrigin: "anonymous" });
  return <StockView key={symbol} symbol={symbol} initial={await rowOf(symbol)} />;
}

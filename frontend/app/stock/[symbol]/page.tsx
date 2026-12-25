import { preload } from "react-dom";
import StockView from "@/components/StockView";
import type { FullRow } from "@/lib/screener";

/** The scan's row for this stock goes out inside the page, so the price is there on first paint. Without it (server
 *  slow, or stock not in the scan) the browser asks for it itself. */
export default async function StockPage({ params }: { params: Promise<{ symbol: string }> }) {
  const symbol = decodeURIComponent((await params).symbol).toUpperCase();
  // The chart asks for this same address once its code has loaded.
  preload(`/api/scanner/chart/${encodeURIComponent(symbol)}?bars=260&tf=D`, { as: "fetch", crossOrigin: "anonymous" });
  const row: FullRow | null = await fetch(`${process.env.API_URL}/api/scanner/stock/${encodeURIComponent(symbol)}`, { cache: "no-store", signal: AbortSignal.timeout(1500) })
    .then((r) => (r.ok ? r.json() : null))
    .catch(() => null);
  return <StockView key={symbol} symbol={symbol} initial={row} />;
}

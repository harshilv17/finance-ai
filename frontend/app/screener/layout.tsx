import type { Metadata } from "next";
import { preload } from "react-dom";

export const metadata: Metadata = { title: "Screener" };

/** Starts the first two downloads with the page itself, not after its code has loaded. The addresses must match
 *  loadSnapshot's. Someone who last looked at the US loses about 40 KB to this. */
export default function ScreenerLayout({ children }: { children: React.ReactNode }) {
  for (const url of ["/api/scanner/snapshot?market=IN&first=true", "/api/scanner/breadth?limit=120&market=IN"]) preload(url, { as: "fetch", crossOrigin: "anonymous" });
  return children;
}

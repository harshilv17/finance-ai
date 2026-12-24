"use client";

import { useEffect, useState } from "react";
import type { BreadthPoint } from "@/lib/screener";

export type Stock = {
  symbol: string;
  chg1d: number | null;
  sector: string | null;
  cap: string | null;
  close: number | null;
  above200: boolean;
  stage2: boolean;
  rsTier: string | null;
  breakout: boolean;
  name?: string | null;
};

export type Summary = {
  meta: { scanDate: string; total: number; stage2Passed: number; universe: string };
  stocks: Stock[];
  breadth: BreadthPoint | null;
};

/** "core": the 750 stocks of the Nifty Total Market, for the landing page. "all": both markets, for search. */
export function useSummary(scope: "core" | "all" = "core") {
  const [data, setData] = useState<Summary | null>(null);
  const [missing, setMissing] = useState(false);
  useEffect(() => {
    fetch(`/api/scanner/summary?scope=${scope}`, { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : Promise.reject(r.status)))
      .then((d: { meta: Summary["meta"]; cols: string[]; rows: unknown[][]; breadth: BreadthPoint | null }) => {
        const stocks = d.rows.map((r) => Object.fromEntries(d.cols.map((c, i) => [c, r[i]])) as unknown as Stock);
        // Sector bands, strongest first inside each band, so the grid reads like a heat map.
        stocks.sort((a, b) => (a.sector ?? "~").localeCompare(b.sector ?? "~") || (b.chg1d ?? 0) - (a.chg1d ?? 0));
        setData({ meta: d.meta, stocks, breadth: d.breadth });
      })
      .catch(() => setMissing(true));
  }, [scope]);
  return { data, missing };
}

export const fmtPct = (v: number | null) => (v == null ? "—" : `${v >= 0 ? "+" : ""}${v.toFixed(2)}%`);

export function heat(chg: number | null): string {
  if (chg == null) return "rgb(var(--muted) / 0.16)";
  const a = Math.min(Math.abs(chg) / 4, 1) * 0.85 + 0.15;
  return chg >= 0 ? `rgb(var(--accent) / ${a})` : `rgb(var(--danger) / ${a})`;
}

export const PLACEHOLDER: Stock[] = Array.from({ length: 750 }, (_, i) => ({
  symbol: "", chg1d: null, sector: null, cap: null, close: null,
  above200: i % 2 === 0, stage2: i % 5 === 0, rsTier: i % 9 === 0 ? "A" : null, breakout: i % 27 === 0,
}));

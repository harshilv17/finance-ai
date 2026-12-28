"use client";

import { useEffect, useState } from "react";
import { SYNCED, pushSoon } from "./sync";

// Watchlists, notes and setups live in this browser's localStorage. With a sync code (lib/sync.ts) they
// are also copied to the server, so another device with the same code sees them.
export function useStored<T>(key: string, init: T, load: (raw: unknown) => T = (x) => x as T): [T, (v: T) => void] {
  const [val, setVal] = useState(init);
  useEffect(() => {
    const read = () => {
      try {
        const raw = localStorage.getItem(key);
        if (raw) setVal(load(JSON.parse(raw)));
      } catch {}
    };
    read();
    window.addEventListener("fa:synced", read);
    return () => window.removeEventListener("fa:synced", read);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
  return [
    val,
    (v: T) => {
      setVal(v);
      try {
        localStorage.setItem(key, JSON.stringify(v));
        if (SYNCED.includes(key)) pushSoon();
      } catch {}
    },
  ];
}

/** Stocks opened lately, newest first, for the search box. */
export function remember(symbol: string) {
  try {
    const old: string[] = JSON.parse(localStorage.getItem("fa:recent") ?? "[]");
    localStorage.setItem("fa:recent", JSON.stringify([symbol, ...old.filter((s) => s !== symbol)].slice(0, 8)));
  } catch {}
}

export const LIST_IDS = ["A", "B", "C"] as const;
export type ListId = (typeof LIST_IDS)[number];
/** `at` and `px`: the scan date and close when the stock was added, for performance since then. */
export type Entry = { at: string; px: number };
export type Lists = Record<ListId, { name: string; items: Record<string, Entry> }>;
export const NO_LISTS: Lists = {
  A: { name: "Watchlist A", items: {} }, B: { name: "Watchlist B", items: {} }, C: { name: "Watchlist C", items: {} },
};

export const isWatched = (lists: Lists, symbol: string) => LIST_IDS.some((id) => symbol in lists[id].items);
/** One tap to follow or forget a stock: into the first list, or out of all of them. */
export function toggleWatch(lists: Lists, symbol: string, entry: Entry): Lists {
  const on = LIST_IDS.filter((id) => symbol in lists[id].items);
  const next = { ...lists };
  for (const id of on.length ? on : (["A"] as const)) {
    const items = { ...lists[id].items };
    if (on.length) delete items[symbol];
    else items[symbol] = entry;
    next[id] = { ...lists[id], items };
  }
  return next;
}

const SYMBOL = /^[A-Z0-9][A-Z0-9&-]{0,19}(\.(BO|US))?$/;

/** Tickers from pasted text: commas, spaces or lines, with or without an exchange prefix, .NS or -EQ. */
export function parseTickers(text: string): string[] {
  const out = text.toUpperCase().split(/[\s,;]+/).map((t) => t.replace(/^"|"$/g, "").replace(/^(NSE|BSE|NASDAQ|NYSE|AMEX):/, "").replace(/(\.NS|-EQ)$/, ""));
  return [...new Set(out.filter((t) => SYMBOL.test(t)))];
}

export type Holding = { symbol: string; qty: number | null; avg: number | null };

/** Holdings from a broker's CSV (Zerodha, Groww, Upstox and similar all have a symbol column in some header row). */
export function parseHoldings(csv: string): Holding[] {
  const rows = csv.split(/\r?\n/).map((l) =>
    [...l.matchAll(/("([^"]*)"|[^,]*)(,|$)/g)].map((m) => (m[2] ?? m[1]).trim()));
  const head = rows.findIndex((r) => r.some((c) => /^(symbol|instrument|trading ?symbol|ticker|stock symbol)$/i.test(c)));
  if (head < 0) return [];
  const col = (re: RegExp) => rows[head].findIndex((c) => re.test(c));
  const s = col(/^(symbol|instrument|trading ?symbol|ticker|stock symbol)$/i), q = col(/^(qty|quantity)/i), a = col(/av(era)?g/i);
  const num = (x: string | undefined) => {
    const v = parseFloat((x ?? "").replace(/[₹,\s]/g, ""));
    return Number.isFinite(v) ? v : null;
  };
  return rows.slice(head + 1).flatMap((r) => {
    const [symbol] = parseTickers(r[s] ?? "");
    return symbol ? [{ symbol, qty: q < 0 ? null : num(r[q]), avg: a < 0 ? null : num(r[a]) }] : [];
  });
}

/** Save text or an image to the user's disk. */
export function download(name: string, data: Blob | string) {
  const url = URL.createObjectURL(typeof data === "string" ? new Blob([data], { type: "text/csv;charset=utf-8" }) : data);
  const a = Object.assign(document.createElement("a"), { href: url, download: name });
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/** One CSV cell. A leading = + - @ in text would run as a formula in Excel, so it gets a quote in front. */
export const csvCell = (v: unknown) => {
  if (v == null) return "";
  const s = typeof v === "string" && /^[=+\-@]/.test(v) ? `'${v}` : String(v);
  return /[",\n]/.test(s) ? `"${s.replaceAll('"', '""')}"` : s;
};

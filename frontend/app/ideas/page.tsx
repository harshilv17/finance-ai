"use client";

import { useState } from "react";
import Link from "next/link";
import { streamNdjson } from "@/lib/screener";

type Candidate = {
  symbol: string;
  name: string | null;
  sector: string | null;
  marketCap: string | null;
  currentClose: number;
  chg1d: number | null;
  rsRankScore: number | null;
  stage2Score: number;
  breakoutPass: boolean;
  score: number;
  ok?: boolean;
};
type Pick = { symbol: string; conviction: string; thesis: string; catalyst?: string | null; risk: string };
type Event =
  | { type: "candidates"; scanDate: string; items: Candidate[] }
  | { type: "result"; symbol: string; ok: boolean }
  | { type: "ideas"; market: string; picks: Pick[] }
  | { type: "error"; message: string };

export default function IdeasPage() {
  const [cands, setCands] = useState<Candidate[]>([]);
  const [scanDate, setScanDate] = useState("");
  const [ideas, setIdeas] = useState<{ market: string; picks: Pick[] } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [running, setRunning] = useState(false);

  function apply(e: Event) {
    if (e.type === "candidates") {
      setCands(e.items);
      setScanDate(e.scanDate);
    } else if (e.type === "result") setCands((c) => c.map((x) => (x.symbol === e.symbol ? { ...x, ok: e.ok } : x)));
    else if (e.type === "ideas") setIdeas(e);
    else setError(e.message);
  }

  async function run() {
    setCands([]);
    setIdeas(null);
    setError(null);
    setRunning(true);
    try {
      await streamNdjson<Event>("/api/ideas", apply);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setRunning(false);
    }
  }

  return (
    <main className="max-w-5xl mx-auto px-4 py-8 space-y-6">
      <header className="flex items-center gap-4">
        <div>
          <h1 className="font-display text-3xl font-extrabold tracking-tight">Idea engine</h1>
          <p className="text-sm text-neutral-500">
            Shortlists the strongest setups from the latest scan, pulls fundamentals and news for each, then ranks
            them against market breadth.
          </p>
        </div>
        <button
          onClick={run}
          disabled={running}
          className="ml-auto shrink-0 whitespace-nowrap bg-accent text-black font-medium px-4 py-2 rounded text-sm disabled:opacity-50"
        >
          {running ? "Researching…" : ideas ? "Re-run" : "Find stocks"}
        </button>
      </header>

      {error && <div className="text-danger text-sm">{error}</div>}

      {ideas && (
        <section className="space-y-3">
          {ideas.market && (
            <div className="bg-panel border border-border rounded p-4 text-sm text-neutral-300">
              <span className="text-xs uppercase tracking-wide text-accent mr-2">Market</span>
              {ideas.market}
            </div>
          )}
          {ideas.picks.length === 0 && (
            <div className="text-sm text-neutral-500">No shortlisted stock had fundamentals to back the setup.</div>
          )}
          {ideas.picks.map((p, i) => (
            <div key={p.symbol} className="bg-panel border border-border rounded p-4 space-y-2 text-sm">
              <div className="flex items-baseline gap-3">
                <span className="text-neutral-500 tabular-nums">{i + 1}</span>
                <Link href={`/stock/${p.symbol}`} className="text-lg font-semibold hover:text-accent">
                  {p.symbol}
                </Link>
                <span className="text-neutral-500">{cands.find((c) => c.symbol === p.symbol)?.name}</span>
                <span className="ml-auto text-xs border border-border rounded px-2 py-0.5">
                  {p.conviction} conviction
                </span>
              </div>
              <p className="text-neutral-200 leading-relaxed">{p.thesis}</p>
              {p.catalyst && (
                <p className="text-neutral-400">
                  <span className="text-accent">Catalyst:</span> {p.catalyst}
                </p>
              )}
              <p className="text-neutral-400">
                <span className="text-danger">Risk:</span> {p.risk}
              </p>
            </div>
          ))}
          <p className="text-xs text-neutral-500">Education only. Not investment advice.</p>
        </section>
      )}

      {cands.length > 0 && (
        <section className="bg-panel border border-border rounded p-4">
          <div className="text-xs uppercase tracking-wide text-neutral-500 mb-3">
            Shortlist · scan {scanDate}
            {running && !ideas && <span className="ml-2 animate-pulse">researching…</span>}
          </div>
          <table className="w-full text-sm tabular-nums">
            <thead className="text-xs text-neutral-500 text-right">
              <tr>
                <th className="text-left font-normal py-1">Stock</th>
                <th className="text-left font-normal">Sector</th>
                <th className="font-normal">Close</th>
                <th className="font-normal">1D %</th>
                <th className="font-normal">RS</th>
                <th className="font-normal">Stage 2</th>
                <th className="font-normal">Setup score</th>
              </tr>
            </thead>
            <tbody className="text-right">
              {cands.map((c) => (
                <tr key={c.symbol} className="border-t border-border">
                  <td className="text-left py-1.5">
                    <span className={c.ok === undefined ? "text-neutral-500" : c.ok ? "text-accent" : "text-danger"}>
                      {c.ok === undefined ? "…" : c.ok ? "✓" : "✗"}
                    </span>{" "}
                    <Link href={`/stock/${c.symbol}`} className="font-medium hover:text-accent">
                      {c.symbol}
                    </Link>
                    {c.breakoutPass && <span className="ml-2 text-xs text-accent">breakout</span>}
                  </td>
                  <td className="text-left text-neutral-400">{c.sector}</td>
                  <td>{c.currentClose.toLocaleString("en-IN")}</td>
                  <td className={(c.chg1d ?? 0) >= 0 ? "text-accent" : "text-danger"}>{c.chg1d?.toFixed(2) ?? "—"}</td>
                  <td>{c.rsRankScore ?? "—"}</td>
                  <td>{c.stage2Score}/7</td>
                  <td className="font-medium">{c.score}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      )}
    </main>
  );
}

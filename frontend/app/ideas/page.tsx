"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Segment } from "@/components/screener/ui";
import { useStored } from "@/lib/lists";
import { num, ticker, type MarketId } from "@/lib/market";
import { getJson } from "@/lib/net";
import { streamNdjson, waiting, when } from "@/lib/screener";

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
  | { type: "ideas"; market: string; picks: Pick[]; at?: string }
  | { type: "queued"; ahead: number }
  | { type: "error"; message: string };

export default function IdeasPage() {
  const router = useRouter();
  const [cands, setCands] = useState<Candidate[]>([]);
  const [scanDate, setScanDate] = useState("");
  const [ideas, setIdeas] = useState<{ market: string; picks: Pick[]; at?: string } | null>(null);
  const [ahead, setAhead] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [running, setRunning] = useState(false);
  const [market, setMarket] = useStored<MarketId>("fa:market", "IN");
  const [failed, setFailed] = useState(false);
  const [tries, setTries] = useState(0);

  // The shortlist comes straight from the scan, so it is here before anyone asks the AI to rank it.
  const wanted = useRef(market);
  useEffect(() => {
    wanted.current = market;
    setCands([]);
    setIdeas(null);
    setError(null);
    setFailed(false);
    getJson<{ scanDate: string; items: Candidate[] }>(`/api/ideas/shortlist?market=${market}`)
      .then((d) => { if (wanted.current === market) { setCands(d.items); setScanDate(d.scanDate); } })
      .catch(() => wanted.current === market && setFailed(true));
  }, [market, tries]);

  function apply(e: Event) {
    if (e.type === "queued") return setAhead(e.ahead);
    setAhead(null);
    if (e.type === "candidates") {
      setCands(e.items);
      setScanDate(e.scanDate);
    } else if (e.type === "result") setCands((c) => c.map((x) => (x.symbol === e.symbol ? { ...x, ok: e.ok } : x)));
    else if (e.type === "ideas") setIdeas(e);
    else setError(e.message);
  }

  async function run() {
    setCands((c) => c.map((x) => ({ ...x, ok: undefined })));
    setIdeas(null);
    setError(null);
    setRunning(true);
    try {
      await streamNdjson<Event>(`/api/ideas?market=${market}`, ["ideas", "error"], apply);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setAhead(null);
      setRunning(false);
    }
  }

  return (
    <main className="max-w-5xl mx-auto px-4 py-8 space-y-6">
      <header className="flex flex-wrap items-end gap-4">
        <div className="max-w-2xl">
          <h1 className="font-display text-3xl font-bold tracking-tight">Idea engine</h1>
          <p className="text-sm text-muted">
            The strongest setups in the latest scan. The AI can read each one&apos;s fundamentals and news, then rank them.
          </p>
        </div>
        <div className={`sm:ml-auto shrink-0 ${running ? "pointer-events-none opacity-50" : ""}`}>
          <Segment label="Market" value={market} onChange={setMarket} options={[["IN", "India"], ["US", "US"]]} />
        </div>
        {!ideas && <button
          onClick={run}
          disabled={running}
          className="shrink-0 whitespace-nowrap bg-brand text-bg font-semibold px-4 py-2 rounded-full text-sm hover:bg-paper transition-colors disabled:opacity-50"
        >
          {running ? (ahead === null ? "Reading 8 stocks…" : "Waiting…") : "Rank with AI"}
        </button>}
      </header>

      {error && <div role="alert" className="bg-panel border border-border rounded p-4 text-sm">{error} <span className="text-muted">The shortlist below comes from the scan and still holds.</span></div>}

      {ahead !== null && <p role="status" className="text-sm text-muted">{waiting(ahead)}</p>}
      {ideas && (
        <section className="space-y-3">
          {ideas.market && (
            <div className="bg-panel border border-border rounded p-4 text-sm text-paper/90">
              <span className="text-xs text-accent mr-2">Market</span>
              {ideas.market}
            </div>
          )}
          {ideas.picks.length === 0 && (
            <div className="text-sm text-muted">No shortlisted stock had fundamentals to back the setup.</div>
          )}
          {ideas.picks.map((p, i) => (
            <div key={p.symbol} className="bg-panel border border-border rounded p-4 space-y-2 text-sm">
              <div className="flex items-baseline gap-3">
                <span className="text-muted tabular-nums">{i + 1}</span>
                <Link href={`/stock/${p.symbol}`} className="text-lg font-semibold hover:text-brand">
                  {ticker(p.symbol)}
                </Link>
                <span className="text-muted">{cands.find((c) => c.symbol === p.symbol)?.name}</span>
                <span className="ml-auto text-xs border border-border rounded px-2 py-0.5">
                  {p.conviction} conviction
                </span>
              </div>
              <p className="text-paper leading-relaxed">{p.thesis}</p>
              {p.catalyst && (
                <p className="text-muted">
                  <span className="text-accent">Catalyst:</span> {p.catalyst}
                </p>
              )}
              <p className="text-muted">
                <span className="text-danger">Risk:</span> {p.risk}
              </p>
            </div>
          ))}
          <p className="text-xs text-muted">{ideas.at && `Ranked ${when(ideas.at)}. A new ranking can be made after the next scan. `}Education only. Not investment advice.</p>
        </section>
      )}

      {failed && (
        <div role="alert" className="bg-panel border border-border rounded p-4 text-sm">
          We couldn&apos;t load the shortlist. <button onClick={() => setTries(tries + 1)} className="text-brand hover:underline">Try again</button>
        </div>
      )}
      {!failed && (
        <section className="bg-panel border border-border rounded p-4 overflow-x-auto" aria-busy={!cands.length}>
          <div className="text-xs text-muted mb-3">
            Shortlist from the scan of {scanDate || "…"}. Setup score is out of 100: trend, strength against the index, buying and breakouts.
          </div>
          <table className="w-full min-w-[34rem] text-sm tabular-nums">
            <thead className="text-xs text-muted text-right">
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
                <tr key={c.symbol} onClick={(e) => { if (!(e.target as Element).closest("a")) router.push(`/stock/${c.symbol}`); }} className="border-t border-border cursor-pointer hover:bg-bg transition-colors">
                  <td className="text-left py-2.5">
                    {(running || ideas) && (
                      <span title={c.ok === undefined ? "Reading" : c.ok ? "Fundamentals and news found" : "No fundamentals found"} className={`mr-2 ${c.ok === undefined ? "text-muted animate-pulse" : c.ok ? "text-accent" : "text-danger"}`}>
                        {c.ok === undefined ? "…" : c.ok ? "✓" : "✗"}
                      </span>
                    )}
                    <Link href={`/stock/${c.symbol}`} className="font-medium hover:text-brand">
                      {ticker(c.symbol)}
                    </Link>
                    {c.breakoutPass && <span className="ml-2 text-xs text-accent">breakout</span>}
                  </td>
                  <td className="text-left text-muted">{c.sector}</td>
                  <td>{num(c.symbol, c.currentClose)}</td>
                  <td className={(c.chg1d ?? 0) >= 0 ? "text-accent" : "text-danger"}>{c.chg1d?.toFixed(2) ?? "—"}</td>
                  <td>{c.rsRankScore ?? "—"}</td>
                  <td>{c.stage2Score}/7</td>
                  <td>
                    <span className="inline-flex items-center gap-2 font-medium">
                      <span aria-hidden className="w-16 h-1.5 rounded-full bg-border overflow-hidden"><span className="block h-full bg-brand rounded-full" style={{ width: `${c.score}%` }} /></span>
                      {c.score}
                    </span>
                  </td>
                </tr>
              ))}
              {!cands.length && Array.from({ length: 8 }, (_, i) => <tr key={i} aria-hidden className="border-t border-border"><td colSpan={7} className="py-2.5"><div className="h-5 rounded bone" /></td></tr>)}
            </tbody>
          </table>
        </section>
      )}
    </main>
  );
}

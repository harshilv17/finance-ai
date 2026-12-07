"use client";

import { Fragment, useState } from "react";
import { streamNdjson } from "@/lib/screener";

type Event =
  | { type: "tool"; name: string; args: Record<string, string> }
  | { type: "result"; name: string; ok: boolean }
  | { type: "report"; text: string }
  | { type: "error"; message: string };

type Step = { name: string; args: Record<string, string>; ok?: boolean };

const LABEL: Record<string, string> = {
  get_company_profile: "Company profile & ratios",
  get_financial_statements: "Financial statements",
  get_peers: "Peer valuation",
  get_technicals: "Screener technicals",
  get_news: "News headlines",
  get_market_breadth: "Market breadth",
};

// Minimal markdown: **bold** and "- " bullets. The agent's prompt only asks for those.
function Report({ text }: { text: string }) {
  return (
    <div className="space-y-1.5 text-sm leading-relaxed text-neutral-200">
      {text.split("\n").map((line, i) => {
        const bullet = /^\s*[-*•]\s+/.test(line);
        const parts = line.replace(/^\s*[-*•]\s+/, "").split(/\*\*(.+?)\*\*/g);
        const body = parts.map((p, j) =>
          j % 2 ? <strong key={j} className="text-white">{p}</strong> : <Fragment key={j}>{p}</Fragment>,
        );
        if (!line.trim()) return <div key={i} className="h-1" />;
        return bullet ? (
          <div key={i} className="pl-4 relative before:content-['•'] before:absolute before:left-0 before:text-accent">
            {body}
          </div>
        ) : (
          <p key={i}>{body}</p>
        );
      })}
    </div>
  );
}

export default function Research({ symbol }: { symbol: string }) {
  const [steps, setSteps] = useState<Step[]>([]);
  const [report, setReport] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [running, setRunning] = useState(false);

  function apply(e: Event) {
    if (e.type === "tool") setSteps((s) => [...s, { name: e.name, args: e.args }]);
    else if (e.type === "result")
      setSteps((s) => {
        const i = s.findIndex((x) => x.name === e.name && x.ok === undefined);
        return i < 0 ? s : s.map((x, j) => (j === i ? { ...x, ok: e.ok } : x));
      });
    else if (e.type === "report") setReport(e.text);
    else setError(e.message);
  }

  async function run() {
    setSteps([]);
    setReport("");
    setError(null);
    setRunning(true);
    try {
      await streamNdjson<Event>(`/api/research/${encodeURIComponent(symbol)}`, apply);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setRunning(false);
    }
  }

  return (
    <div className="space-y-4">
      <div className="flex items-center gap-3">
        <div>
          <div className="text-xs uppercase tracking-wide text-accent">Fundamental research agent</div>
          <div className="text-xs text-neutral-500">
            Groq tool-calling loop: decides what to fetch, then writes the report
          </div>
        </div>
        <button
          onClick={run}
          disabled={running}
          className="ml-auto shrink-0 whitespace-nowrap bg-accent text-black font-medium px-4 py-2 rounded text-sm disabled:opacity-50"
        >
          {running ? "Researching…" : report ? "Re-run" : "Run research"}
        </button>
      </div>

      {steps.length > 0 && (
        <ol className="space-y-1 text-sm border-l border-border pl-4">
          {steps.map((s, i) => (
            <li key={i} className="flex items-center gap-2">
              <span className={s.ok === undefined ? "text-neutral-500 animate-pulse" : s.ok ? "text-accent" : "text-danger"}>
                {s.ok === undefined ? "…" : s.ok ? "✓" : "✗"}
              </span>
              <span className="text-neutral-300">{LABEL[s.name] ?? s.name}</span>
              {s.args.statement && (
                <span className="text-xs text-neutral-500">
                  {s.args.statement} · {s.args.period ?? "annual"}
                </span>
              )}
            </li>
          ))}
          {running && !report && <li className="text-neutral-500 text-sm animate-pulse">thinking…</li>}
        </ol>
      )}

      {error && <div className="text-danger text-sm">{error}</div>}
      {report && <Report text={report} />}
    </div>
  );
}

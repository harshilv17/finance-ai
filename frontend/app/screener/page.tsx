"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { Line, LineChart, ResponsiveContainer, YAxis } from "recharts";
import {
  fetchBreadth,
  fetchSnapshot,
  fetchStatus,
  runScan,
  type BreadthBlock,
  type BreadthPoint,
  type Row,
  type Snapshot,
  type Status,
} from "@/lib/screener";

type TF = "D" | "W";

// The Daily/Weekly toggle swaps the trend + momentum fields the table and chips read.
const view = (r: Row, tf: TF) =>
  tf === "D"
    ? { aligned: r.emaAligned, rsi: r.rsi, rsiAboveMa: r.rsiAboveMa, cross: r.emaCross, crossN: r.emaCrossCandles }
    : { aligned: r.wEmaAligned, rsi: r.wRsi, rsiAboveMa: r.wRsiAboveMa, cross: r.wEmaCross, crossN: r.wEmaCrossCandles };

// Each chip is one screen condition. All active chips AND together.
const FILTERS: { key: string; label: string; hint: string; fund?: boolean; test: (r: Row, tf: TF) => boolean }[] = [
  { key: "aligned", label: "EMAs aligned", hint: "Close > EMA20 > EMA50 > EMA200", test: (r, tf) => view(r, tf).aligned },
  { key: "converge", label: "EMAs converge", hint: "EMA 10/20/50 within 2% of price", test: (r) => r.emaConverge },
  { key: "stage2", label: "Stage 2", hint: "All 7 trend-template rules pass", test: (r) => r.stage2Pass },
  { key: "rsA", label: "RS tier A", hint: "Top relative strength vs Nifty 50", test: (r) => r.rsTier === "A" },
  { key: "rsiMa", label: "RSI > MA", hint: "RSI-14 above its 14 EMA", test: (r, tf) => view(r, tf).rsiAboveMa },
  { key: "rsi60", label: "RSI ≥ 60", hint: "Momentum zone", test: (r, tf) => (view(r, tf).rsi ?? 0) >= 60 },
  { key: "breakout", label: "Breakout", hint: "Closed above 40-bar base on ≥1.5× volume in last 10 bars", test: (r) => r.breakoutPass },
  { key: "tight", label: "Tight-base breakout", hint: "Breakout from a base ≤ 15% deep", test: (r) => r.isBaseBreakout },
  { key: "fractal", label: "Fractal breakout", hint: "Today's close crossed the latest Williams fractal high", test: (r) => r.fractalBreakout },
  { key: "darvas", label: "Darvas breakout", hint: "Today's close crossed the top of a 20-bar Darvas box", test: (r) => r.darvasBreakout },
  { key: "pivot", label: "Crossed pivot", hint: "Today's close crossed above the daily pivot", test: (r) => r.crossedPivot },
  { key: "acc", label: "Accumulation", hint: "≥ 4 of 5 accumulation signals", test: (r) => r.accumulationPass },
  { key: "vol", label: "Volume ≥ 2×", hint: "Today vs 20-day average", test: (r) => (r.volRatio ?? 0) >= 2 },
  { key: "near", label: "Near 52w high", hint: "Within 10% of 52-week high", test: (r) => (r.w52HighDist ?? -99) >= -10 },
  { key: "bull", label: "Fresh bull cross", hint: "EMA10 crossed above EMA20 ≤ 5 bars ago", test: (r, tf) => view(r, tf).cross === "bull" && view(r, tf).crossN <= 5 },
  { key: "nr7", label: "NR7", hint: "Narrowest range of last 7 bars", test: (r) => r.nr7 },
  { key: "ipo", label: "IPO stocks", hint: "Listed less than ~1 year", test: (r) => r.ipo },
  { key: "pe25", fund: true, label: "P/E under 25", hint: "Trailing price to earnings below 25", test: (r) => r.pe != null && r.pe > 0 && r.pe < 25 },
  { key: "roe15", fund: true, label: "ROE 15%+", hint: "Return on equity at least 15%", test: (r) => (r.roe ?? -1) >= 15 },
  { key: "lowdebt", fund: true, label: "Low debt", hint: "Debt to equity below 50%", test: (r) => r.de != null && r.de < 50 },
  { key: "revg", fund: true, label: "Sales growth 15%+", hint: "Revenue up at least 15% year on year", test: (r) => (r.revG ?? -1) >= 15 },
  { key: "epsg", fund: true, label: "Profit growth 15%+", hint: "Earnings up at least 15% year on year", test: (r) => (r.epsG ?? -1) >= 15 },
  { key: "div", fund: true, label: "Dividend 1%+", hint: "Dividend yield at least 1%", test: (r) => (r.divY ?? 0) >= 1 },
];

const FUND_COLS: { key: SortKey; label: string; fmt: (r: Row) => string; good?: (r: Row) => boolean }[] = [
  { key: "mcapCr", label: "Mcap ₹ Cr", fmt: (r) => (r.mcapCr == null ? "—" : Math.round(r.mcapCr).toLocaleString("en-IN")) },
  { key: "pe", label: "P/E", fmt: (r) => r.pe?.toFixed(1) ?? "—", good: (r) => r.pe != null && r.pe > 0 && r.pe < 25 },
  { key: "pb", label: "P/B", fmt: (r) => r.pb?.toFixed(1) ?? "—" },
  { key: "roe", label: "ROE %", fmt: (r) => r.roe?.toFixed(1) ?? "—", good: (r) => (r.roe ?? 0) >= 15 },
  { key: "opm", label: "Op. margin %", fmt: (r) => r.opm?.toFixed(1) ?? "—" },
  { key: "npm", label: "Net margin %", fmt: (r) => r.npm?.toFixed(1) ?? "—" },
  { key: "revG", label: "Sales growth %", fmt: (r) => r.revG?.toFixed(1) ?? "—", good: (r) => (r.revG ?? 0) >= 15 },
  { key: "epsG", label: "Profit growth %", fmt: (r) => r.epsG?.toFixed(1) ?? "—", good: (r) => (r.epsG ?? 0) >= 15 },
  { key: "de", label: "Debt/Equity %", fmt: (r) => r.de?.toFixed(0) ?? "—", good: (r) => r.de != null && r.de < 50 },
  { key: "divY", label: "Div. yield %", fmt: (r) => r.divY?.toFixed(2) ?? "—" },
];

type SortKey = keyof Row;
const cols = (tf: TF): { key: SortKey; label: string; num?: boolean }[] => [
  { key: "symbol", label: "Symbol" },
  { key: "currentClose", label: "Close", num: true },
  { key: "chg1d", label: "1D %", num: true },
  { key: "chg1w", label: "1W %", num: true },
  { key: "chg1m", label: "1M %", num: true },
  { key: tf === "D" ? "rsi" : "wRsi", label: tf === "D" ? "RSI" : "W-RSI", num: true },
  { key: "volRatio", label: "Vol ×", num: true },
  { key: tf === "D" ? "emaDistPct" : "wEmaDistPct", label: tf === "D" ? "Δ EMA20" : "Δ W-EMA20", num: true },
  { key: "w52HighDist", label: "52wH", num: true },
  { key: "rsRankScore", label: "RS", num: true },
  { key: "stage2Score", label: "Stage 2", num: true },
  { key: "accumulationScore", label: "Acc", num: true },
  { key: "lastEarn", label: "Last earn." },
  { key: "ePrePct", label: "−1D %", num: true },
  { key: "eDayPct", label: "E-day %", num: true },
  { key: "ePostPct", label: "+1D %", num: true },
  { key: "nextEarn", label: "Next earn." },
];

const CAPS = ["all", "Large", "Mid", "Small", "Micro"] as const;
type Cap = (typeof CAPS)[number];

const CARDS: { key: keyof BreadthBlock; label: string; unit: string }[] = [
  { key: "pctAboveEma20", label: "Above EMA 20", unit: "%" },
  { key: "pctAboveEma200", label: "Above EMA 200", unit: "%" },
  { key: "pctRsiAbove60", label: "RSI ≥ 60", unit: "%" },
  { key: "pctNear52wHigh", label: "Near 52w high", unit: "%" },
  { key: "advDecRatio", label: "Adv / Dec", unit: "" },
];

const pct = (v: number | null | undefined, d = 1) =>
  v == null ? "—" : `${v > 0 ? "+" : ""}${v.toFixed(d)}`;
const tone = (v: number | null | undefined) =>
  v == null ? "" : v > 0 ? "text-accent" : v < 0 ? "text-danger" : "";
const day = (iso: string | null) =>
  iso ? new Date(iso).toLocaleDateString("en-IN", { day: "2-digit", month: "short" }) : "—";

type Saved = { active: string[]; cap: Cap; sector: string; tf: TF; watchOnly: boolean };

// ponytail: watchlist + saved filters live in this browser's localStorage. Move to Postgres
// when there are user accounts or a second device.
function useStored<T>(key: string, init: T): [T, (v: T) => void] {
  const [val, setVal] = useState(init);
  useEffect(() => {
    try {
      const raw = localStorage.getItem(key);
      if (raw) setVal(JSON.parse(raw));
    } catch {}
  }, [key]);
  return [
    val,
    (v: T) => {
      setVal(v);
      try {
        localStorage.setItem(key, JSON.stringify(v));
      } catch {}
    },
  ];
}

const pill = (on: boolean) =>
  `px-3 py-1.5 rounded-full text-sm border transition-colors ${
    on ? "bg-brand/15 border-brand text-brand" : "bg-panel border-border text-muted hover:text-paper"
  }`;

function Segment<T extends string>({ value, options, onChange }: { value: T; options: [T, string][]; onChange: (v: T) => void }) {
  return (
    <div className="flex bg-panel border border-border rounded overflow-hidden text-xs">
      {options.map(([v, label]) => (
        <button
          key={v}
          onClick={() => onChange(v)}
          className={`px-3 py-1.5 ${value === v ? "bg-brand text-bg font-medium" : "text-muted"}`}
        >
          {label}
        </button>
      ))}
    </div>
  );
}

export default function ScreenerPage() {
  const [snap, setSnap] = useState<Snapshot | null>(null);
  const [breadth, setBreadth] = useState<BreadthPoint[]>([]);
  const [status, setStatus] = useState<Status | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [active, setActive] = useState<Set<string>>(new Set());
  const [cap, setCap] = useState<Cap>("all");
  const [sector, setSector] = useState("");
  const [q, setQ] = useState("");
  const [sort, setSort] = useState<{ key: SortKey; dir: 1 | -1 }>({ key: "rsRankScore", dir: -1 });
  const [tab, setTab] = useState<"stocks" | "sectors">("stocks");
  const [tf, setTf] = useState<TF>("D");
  const [mode, setMode] = useState<"tech" | "fund">("tech");
  const [watchOnly, setWatchOnly] = useState(false);
  const [watch, setWatch] = useStored<string[]>("fa:watchlist", []);
  const [saved, setSaved] = useStored<Record<string, Saved>>("fa:filters", {});
  const [copied, setCopied] = useState(false);

  async function load() {
    try {
      const [s, b, st] = await Promise.all([fetchSnapshot(), fetchBreadth(), fetchStatus()]);
      setSnap(s);
      setBreadth(b);
      setStatus(st);
      setErr(null);
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e));
      fetchStatus().then(setStatus).catch(() => {});
    }
  }

  useEffect(() => {
    load();
  }, []);

  // Poll while a scan runs, reload when it finishes.
  useEffect(() => {
    if (status?.status !== "running") return;
    const id = setInterval(async () => {
      const st = await fetchStatus();
      setStatus(st);
      if (st.status !== "running") load();
    }, 2000);
    return () => clearInterval(id);
  }, [status?.status]);

  async function onRun() {
    await runScan();
    setStatus({ status: "running", message: "Starting…" });
  }

  const sectors = useMemo(
    () => [...new Set((snap?.rows ?? []).map((r) => r.sector).filter(Boolean) as string[])].sort(),
    [snap],
  );

  const rows = useMemo(() => {
    if (!snap) return [];
    const tests = FILTERS.filter((f) => active.has(f.key)).map((f) => f.test);
    const needle = q.trim().toUpperCase();
    const out = snap.rows.filter(
      (r) =>
        (cap === "all" || r.marketCap === cap) &&
        (!sector || r.sector === sector) &&
        (!watchOnly || watch.includes(r.symbol)) &&
        (!needle || r.symbol.includes(needle) || (r.name ?? "").toUpperCase().includes(needle)) &&
        tests.every((t) => t(r, tf)),
    );
    const { key, dir } = sort;
    return out.sort((a, b) => {
      const x = a[key] as unknown, y = b[key] as unknown;
      if (x == null) return 1;
      if (y == null) return -1;
      return (x < y ? -1 : x > y ? 1 : 0) * dir;
    });
  }, [snap, active, cap, sector, q, sort, tf, watchOnly, watch]);

  const toggle = (k: string) =>
    setActive((s) => {
      const n = new Set(s);
      n.has(k) ? n.delete(k) : n.add(k);
      return n;
    });

  const toggleWatch = (sym: string) => setWatch(watch.includes(sym) ? watch.filter((s) => s !== sym) : [...watch, sym]);

  function saveFilter() {
    const name = window.prompt("Name this filter set")?.trim();
    if (name) setSaved({ ...saved, [name]: { active: [...active], cap, sector, tf, watchOnly } });
  }

  function applySaved(name: string) {
    const f = saved[name];
    if (!f) return;
    setActive(new Set(f.active));
    setCap(f.cap);
    setSector(f.sector);
    setTf(f.tf);
    setWatchOnly(f.watchOnly);
    setTab("stocks");
  }

  async function copyTickers() {
    await navigator.clipboard.writeText(rows.map((r) => `NSE:${r.symbol}`).join(","));
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  }

  const running = status?.status === "running";
  const COLS = cols(tf);

  return (
    <main className="max-w-[1600px] mx-auto px-4 py-8 space-y-6">
      <header className="flex flex-wrap items-end gap-4">
        <div className="space-y-1">
          <h1 className="font-display text-3xl font-bold tracking-tight">
            Screener <span className="text-accent">·</span>{" "}
            <span className="text-muted text-lg font-normal">{snap?.meta.universe ?? "NIFTY TOTAL MARKET"} · EOD</span>
          </h1>
          <p className="text-sm text-muted">
            {snap
              ? `Scan of ${snap.meta.scanDate} · ${snap.meta.total} stocks · computed in ${snap.meta.seconds}s`
              : "Nightly batch: ingest → indicators → cross-sectional RS rank → snapshot"}
          </p>
        </div>
        <div className="ml-auto flex items-center gap-3 text-sm">
          {status && (
            <span className={status.status === "error" ? "text-danger" : "text-muted"}>
              {running ? status.message : status.status === "error" ? `Last run failed: ${status.message}` : ""}
            </span>
          )}
          {/* ponytail: scans run nightly on the public site; the button only shows in local dev */}
          {process.env.NODE_ENV === "development" && <button
            onClick={onRun}
            disabled={running}
            className="bg-brand text-bg font-medium px-4 py-2 rounded disabled:opacity-50"
          >
            {running ? "Scanning…" : "Run scan"}
          </button>}
        </div>
      </header>

      {err && !snap && (
        <div className="bg-panel border border-border rounded p-4 text-sm text-muted">
          No snapshot yet ({err}). Click <b>Run scan</b>. The first run backfills 5 years of prices and results
          dates for ~750 stocks (a few minutes).
        </div>
      )}

      {breadth.length > 0 && <Breadth points={breadth} cap={cap} setCap={setCap} />}

      {snap && (
        <>
          <section className="space-y-3">
            <div className="flex flex-wrap gap-2 items-center">
              <Segment value={tab} onChange={setTab} options={[["stocks", "Stocks"], ["sectors", "Sectors"]]} />
              <Segment value={mode} onChange={setMode} options={[["tech", "Technicals"], ["fund", "Fundamentals"]]} />
              <Segment value={tf} onChange={setTf} options={[["D", "Daily"], ["W", "Weekly"]]} />
              <button onClick={() => setWatchOnly(!watchOnly)} className={pill(watchOnly)}>
                ★ Watchlist ({watch.length})
              </button>
              <select
                value=""
                onChange={(e) => applySaved(e.target.value)}
                className="bg-panel border border-border rounded px-3 py-1.5 text-sm outline-none"
              >
                <option value="">My filters ({Object.keys(saved).length})</option>
                {Object.keys(saved).map((n) => (
                  <option key={n}>{n}</option>
                ))}
              </select>
              <button onClick={saveFilter} className="text-sm text-muted hover:text-brand">
                Save current
              </button>
              {Object.keys(saved).length > 0 && (
                <button
                  onClick={() => {
                    const name = window.prompt(`Delete which filter set?\n${Object.keys(saved).join(", ")}`)?.trim();
                    if (name && saved[name]) setSaved(Object.fromEntries(Object.entries(saved).filter(([k]) => k !== name)));
                  }}
                  className="text-sm text-muted hover:text-danger"
                >
                  Delete
                </button>
              )}
              <button onClick={copyTickers} title="Comma-separated NSE:SYMBOL list, pastes into a TradingView watchlist" className="ml-auto text-sm text-muted hover:text-brand">
                {copied ? "Copied ✓" : "Copy tickers"}
              </button>
            </div>
            {[false, true].map((fund) => (
              <div key={String(fund)} className="flex flex-wrap gap-2 items-center">
                <span className="w-24 shrink-0 text-xs text-muted">{fund ? "Fundamentals" : "Technicals"}</span>
                {FILTERS.filter((f) => !!f.fund === fund).map((f) => (
                  <button key={f.key} title={f.hint} onClick={() => toggle(f.key)} className={pill(active.has(f.key))}>
                    {f.label}
                  </button>
                ))}
                {fund && active.size > 0 && (
                  <button onClick={() => setActive(new Set())} className="px-3 py-1.5 text-sm text-muted underline">
                    Clear filters
                  </button>
                )}
              </div>
            ))}
            <div className="flex flex-wrap gap-2 items-center">
              <input
                value={q}
                onChange={(e) => setQ(e.target.value)}
                placeholder="Search symbol or name"
                className="bg-panel border border-border rounded px-3 py-2 text-sm outline-none focus:border-accent w-56"
              />
              <select
                value={sector}
                onChange={(e) => setSector(e.target.value)}
                className="bg-panel border border-border rounded px-3 py-2 text-sm outline-none"
              >
                <option value="">All sectors</option>
                {sectors.map((s) => (
                  <option key={s}>{s}</option>
                ))}
              </select>
              <span className="text-sm text-muted ml-auto">
                {rows.length} of {snap.rows.length} · {cap === "all" ? "all caps" : `${cap} cap`} ·{" "}
                {tf === "D" ? "daily" : "weekly"}
              </span>
            </div>
          </section>

          {tab === "stocks" && mode === "fund" ? (
            <div className="overflow-x-auto border border-border rounded">
              <table className="w-full text-sm tabular-nums">
                <thead className="bg-panel text-muted text-xs">
                  <tr>
                    <th className="px-3 py-2 text-left">Symbol</th>
                    <th className="px-3 py-2 text-right">Close</th>
                    <th className="px-3 py-2 text-right">1D %</th>
                    {FUND_COLS.map((c) => (
                      <th
                        key={c.key}
                        onClick={() => setSort((s) => ({ key: c.key, dir: s.key === c.key ? ((-s.dir) as 1 | -1) : -1 }))}
                        className="px-3 py-2 text-right cursor-pointer select-none whitespace-nowrap"
                      >
                        {c.label}
                        {sort.key === c.key ? (sort.dir === 1 ? " ↑" : " ↓") : ""}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {rows.map((r) => (
                    <tr key={r.symbol} className="border-t border-border hover:bg-panel/70">
                      <td className="px-3 py-2">
                        <Link href={`/stock/${r.symbol}`} className="font-medium hover:text-brand">{r.symbol}</Link>
                        <div className="text-xs text-muted truncate max-w-[220px]">{r.sector} · {r.marketCap ?? "—"}</div>
                      </td>
                      <td className="px-3 py-2 text-right">{r.currentClose.toLocaleString("en-IN")}</td>
                      <td className={`px-3 py-2 text-right ${tone(r.chg1d)}`}>{pct(r.chg1d)}</td>
                      {FUND_COLS.map((c) => (
                        <td key={c.key} className={`px-3 py-2 text-right ${c.good?.(r) ? "text-accent" : ""}`}>{c.fmt(r)}</td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
              {rows.length === 0 && <div className="p-6 text-center text-muted">No stocks match these filters.</div>}
              {snap.rows.every((r) => r.pe == null) && (
                <div className="p-6 text-center text-muted">Fundamentals arrive with the next daily scan.</div>
              )}
            </div>
          ) : tab === "sectors" ? (
            <Sectors
              rows={rows}
              onPick={(s) => {
                setSector(s);
                setTab("stocks");
              }}
            />
          ) : (
            <div className="overflow-x-auto border border-border rounded">
              <table className="w-full text-sm tabular-nums">
                <thead className="bg-panel text-muted text-xs">
                  <tr>
                    <th className="px-2 py-2" />
                    {COLS.map((c) => (
                      <th
                        key={c.key}
                        onClick={() =>
                          setSort((s) => ({ key: c.key, dir: s.key === c.key ? ((-s.dir) as 1 | -1) : c.num ? -1 : 1 }))
                        }
                        className={`px-3 py-2 cursor-pointer select-none whitespace-nowrap ${c.num ? "text-right" : "text-left"}`}
                      >
                        {c.label}
                        {sort.key === c.key ? (sort.dir === 1 ? " ↑" : " ↓") : ""}
                      </th>
                    ))}
                    <th className="px-3 py-2 text-left whitespace-nowrap" title="RS rank score 30, 15 and 5 sessions ago, then today">
                      RS history
                    </th>
                    <th className="px-3 py-2 text-left">Signals</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((r) => {
                    const v = view(r, tf);
                    return (
                      <tr key={r.symbol} className="border-t border-border hover:bg-panel/70">
                        <td className="pl-3">
                          <button
                            onClick={() => toggleWatch(r.symbol)}
                            aria-label={`${watch.includes(r.symbol) ? "Remove" : "Add"} ${r.symbol} ${watch.includes(r.symbol) ? "from" : "to"} watchlist`}
                            className={watch.includes(r.symbol) ? "text-accent" : "text-muted/60 hover:text-paper/90"}
                          >
                            {watch.includes(r.symbol) ? "★" : "☆"}
                          </button>
                        </td>
                        <td className="px-3 py-2">
                          <Link href={`/stock/${r.symbol}`} className="font-medium hover:text-brand">
                            {r.symbol}
                          </Link>
                          <div className="text-xs text-muted truncate max-w-[220px]">
                            {r.sector} · {r.marketCap ?? "—"}
                          </div>
                        </td>
                        <td className="px-3 py-2 text-right">{r.currentClose.toLocaleString("en-IN")}</td>
                        <td className={`px-3 py-2 text-right ${tone(r.chg1d)}`}>{pct(r.chg1d)}</td>
                        <td className={`px-3 py-2 text-right ${tone(r.chg1w)}`}>{pct(r.chg1w)}</td>
                        <td className={`px-3 py-2 text-right ${tone(r.chg1m)}`}>{pct(r.chg1m)}</td>
                        <td className="px-3 py-2 text-right">
                          <span className={v.rsiAboveMa ? "text-accent" : "text-muted"}>{v.rsi?.toFixed(0) ?? "—"}</span>
                        </td>
                        <td className={`px-3 py-2 text-right ${(r.volRatio ?? 0) >= 2 ? "text-accent font-medium" : ""}`}>
                          {r.volRatio?.toFixed(1) ?? "—"}
                        </td>
                        {(() => {
                          const dist = tf === "D" ? r.emaDistPct : r.wEmaDistPct;
                          return <td className={`px-3 py-2 text-right ${tone(dist)}`}>{pct(dist)}</td>;
                        })()}
                        <td className="px-3 py-2 text-right text-muted">{r.w52HighDist?.toFixed(1) ?? "—"}</td>
                        <td className="px-3 py-2 text-right whitespace-nowrap">
                          <Tier t={r.rsTier} />
                          <span className="text-muted ml-1">
                            {r.rsRankScore?.toFixed(0) ?? "—"}
                            {r.rsRankTrend === "up" ? "▲" : r.rsRankTrend === "down" ? "▼" : ""}
                          </span>
                        </td>
                        <td className={`px-3 py-2 text-right ${r.stage2Pass ? "text-accent font-medium" : "text-muted"}`}>
                          {r.stage2Score}/7
                        </td>
                        <td className={`px-3 py-2 text-right ${r.accumulationPass ? "text-accent font-medium" : "text-muted"}`}>
                          {r.accumulationScore}/5
                        </td>
                        <td className="px-3 py-2 whitespace-nowrap text-muted">{day(r.lastEarn)}</td>
                        <td className={`px-3 py-2 text-right ${tone(r.ePrePct)}`}>{pct(r.ePrePct)}</td>
                        <td className={`px-3 py-2 text-right ${tone(r.eDayPct)}`}>{pct(r.eDayPct)}</td>
                        <td className={`px-3 py-2 text-right ${tone(r.ePostPct)}`}>{pct(r.ePostPct)}</td>
                        <td className="px-3 py-2 whitespace-nowrap text-muted">{day(r.nextEarn)}</td>
                        <td className="px-3 py-2 whitespace-nowrap text-muted">
                          {(r.rsHist ?? []).map((x, i, a) => (
                            <span key={i} className={i === a.length - 1 ? "text-paper font-medium" : ""}>
                              {x ?? "?"}
                              {i < a.length - 1 && <span className="text-muted/60"> → </span>}
                            </span>
                          ))}
                        </td>
                        <td className="px-3 py-2">
                          <div className="flex gap-1 flex-wrap">
                            {r.breakoutPass && <Badge on>{r.isBaseBreakout ? "Tight BO" : "Breakout"}</Badge>}
                            {r.darvasBreakout && <Badge on>Darvas</Badge>}
                            {r.fractalBreakout && <Badge on>Fractal</Badge>}
                            {v.cross === "bull" && v.crossN <= 5 && <Badge on>Bull ×{v.crossN}</Badge>}
                            {r.nr7 && <Badge>NR7</Badge>}
                            {r.isDoji && <Badge>Doji</Badge>}
                            {r.ipo && <Badge>IPO</Badge>}
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
              {rows.length === 0 && <div className="p-6 text-center text-muted">No stocks match these filters.</div>}
            </div>
          )}
          <p className="text-xs text-muted/60">
            Daily bars and results dates via yfinance. RS = return vs Nifty 50 over 5/20/50 days, percentile-ranked
            across the universe. Education only, not investment advice.
          </p>
        </>
      )}
    </main>
  );
}

const avg = (xs: (number | null)[]) => {
  const v = xs.filter((x): x is number => x != null);
  return v.length ? v.reduce((a, b) => a + b, 0) / v.length : null;
};

/** Sector rotation view over whatever the current filters leave in. */
function Sectors({ rows, onPick }: { rows: Row[]; onPick: (sector: string) => void }) {
  const data = useMemo(() => {
    const by = new Map<string, Row[]>();
    rows.forEach((r) => r.sector && by.set(r.sector, [...(by.get(r.sector) ?? []), r]));
    return [...by.entries()]
      .map(([sector, rs]) => ({
        sector,
        n: rs.length,
        d1: avg(rs.map((r) => r.chg1d)),
        w1: avg(rs.map((r) => r.chg1w)),
        m1: avg(rs.map((r) => r.chg1m)),
        rs: avg(rs.map((r) => r.rsRankScore)),
        above200: (rs.filter((r) => r.aboveEma200).length / rs.length) * 100,
        stage2: rs.filter((r) => r.stage2Pass).length,
        breakouts: rs.filter((r) => r.breakoutPass).length,
      }))
      .sort((a, b) => (b.rs ?? 0) - (a.rs ?? 0));
  }, [rows]);

  if (!data.length) return <div className="p-6 text-center text-muted">No stocks match these filters.</div>;
  return (
    <div className="overflow-x-auto border border-border rounded">
      <table className="w-full text-sm tabular-nums">
        <thead className="bg-panel text-muted text-xs text-right">
          <tr>
            <th className="px-3 py-2 text-left">Sector</th>
            <th className="px-3 py-2">Stocks</th>
            <th className="px-3 py-2">Avg 1D %</th>
            <th className="px-3 py-2">Avg 1W %</th>
            <th className="px-3 py-2">Avg 1M %</th>
            <th className="px-3 py-2">Avg RS ↓</th>
            <th className="px-3 py-2">Above EMA 200</th>
            <th className="px-3 py-2">Stage 2</th>
            <th className="px-3 py-2">Breakouts</th>
          </tr>
        </thead>
        <tbody className="text-right">
          {data.map((s) => (
            <tr key={s.sector} className="border-t border-border hover:bg-panel/70">
              <td className="px-3 py-2 text-left">
                <button onClick={() => onPick(s.sector)} className="font-medium hover:text-brand">
                  {s.sector}
                </button>
              </td>
              <td className="px-3 py-2 text-muted">{s.n}</td>
              <td className={`px-3 py-2 ${tone(s.d1)}`}>{pct(s.d1)}</td>
              <td className={`px-3 py-2 ${tone(s.w1)}`}>{pct(s.w1)}</td>
              <td className={`px-3 py-2 ${tone(s.m1)}`}>{pct(s.m1)}</td>
              <td className="px-3 py-2 font-medium">{s.rs?.toFixed(0) ?? "—"}</td>
              <td className="px-3 py-2">{s.above200.toFixed(0)}%</td>
              <td className="px-3 py-2">{s.stage2}</td>
              <td className="px-3 py-2">{s.breakouts}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function Tier({ t }: { t: Row["rsTier"] }) {
  const c = { A: "bg-accent text-bg", B: "bg-accent/30 text-accent", C: "bg-border text-paper/90", D: "bg-danger/20 text-danger" };
  if (!t) return <span>—</span>;
  return <span className={`inline-block w-5 text-center rounded text-xs font-bold ${c[t]}`}>{t}</span>;
}

function Badge({ children, on }: { children: React.ReactNode; on?: boolean }) {
  return (
    <span
      className={`text-[11px] px-1.5 py-0.5 rounded border ${
        on ? "border-accent/50 text-accent" : "border-border text-muted"
      }`}
    >
      {children}
    </span>
  );
}

function Breadth({ points, cap, setCap }: { points: BreadthPoint[]; cap: Cap; setCap: (c: Cap) => void }) {
  const series = points.map((p) => ({ date: p.date, ...(p[cap] ?? p.all) }));
  const last = series[series.length - 1];
  const weekAgo = series[Math.max(0, series.length - 6)];
  return (
    <section className="space-y-3">
      <div className="flex items-center gap-3">
        <div className="text-xs text-muted">Market health · {last.date}</div>
        <div className="ml-auto">
          <Segment value={cap} onChange={setCap} options={CAPS.map((c) => [c, c === "all" ? "All" : c])} />
        </div>
      </div>
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-3">
        {CARDS.map(({ key, label, unit }) => {
          const v = last[key] as number | null;
          const d = v != null && weekAgo[key] != null ? v - (weekAgo[key] as number) : null;
          return (
            <div key={key} className="bg-panel border border-border rounded p-3">
              <div className="text-xs text-muted">{label}</div>
              <div className="flex items-baseline gap-2 mt-1">
                <div className="text-xl font-semibold tabular-nums">
                  {v == null ? "—" : `${v}${unit}`}
                </div>
                <div className={`text-xs ${tone(d)}`}>{d == null ? "" : `${pct(d, unit ? 1 : 2)} 1w`}</div>
              </div>
              <div className="h-10 mt-1">
                <ResponsiveContainer width="100%" height="100%">
                  <LineChart data={series.slice(-120)}>
                    <YAxis hide domain={["auto", "auto"]} />
                    <Line type="monotone" dataKey={key} stroke="#F0A73A" strokeWidth={1.5} dot={false} isAnimationActive={false} />
                  </LineChart>
                </ResponsiveContainer>
              </div>
            </div>
          );
        })}
      </div>
    </section>
  );
}

"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { AnimatePresence, motion } from "motion/react";
import { healthCheck } from "@/lib/health";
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
const GROUPS = ["Trend", "Momentum", "Breakouts", "Fundamentals"] as const;
const FILTERS: { key: string; label: string; hint: string; group: (typeof GROUPS)[number]; test: (r: Row, tf: TF) => boolean }[] = [
  { key: "aligned", group: "Trend", label: "EMAs aligned", hint: "Close > EMA20 > EMA50 > EMA200", test: (r, tf) => view(r, tf).aligned },
  { key: "converge", group: "Trend", label: "EMAs converge", hint: "EMA 10/20/50 within 2% of price", test: (r) => r.emaConverge },
  { key: "stage2", group: "Trend", label: "Stage 2", hint: "All 7 trend-template rules pass", test: (r) => r.stage2Pass },
  { key: "rsA", group: "Momentum", label: "RS tier A", hint: "Top relative strength vs Nifty 50", test: (r) => r.rsTier === "A" },
  { key: "rsiMa", group: "Momentum", label: "RSI > MA", hint: "RSI-14 above its 14 EMA", test: (r, tf) => view(r, tf).rsiAboveMa },
  { key: "rsi60", group: "Momentum", label: "RSI ≥ 60", hint: "Momentum zone", test: (r, tf) => (view(r, tf).rsi ?? 0) >= 60 },
  { key: "breakout", group: "Breakouts", label: "Breakout", hint: "Closed above 40-bar base on ≥1.5× volume in last 10 bars", test: (r) => r.breakoutPass },
  { key: "tight", group: "Breakouts", label: "Tight-base breakout", hint: "Breakout from a base ≤ 15% deep", test: (r) => r.isBaseBreakout },
  { key: "fractal", group: "Breakouts", label: "Fractal breakout", hint: "Today's close crossed the latest Williams fractal high", test: (r) => r.fractalBreakout },
  { key: "darvas", group: "Breakouts", label: "Darvas breakout", hint: "Today's close crossed the top of a 20-bar Darvas box", test: (r) => r.darvasBreakout },
  { key: "pivot", group: "Breakouts", label: "Crossed pivot", hint: "Today's close crossed above the daily pivot", test: (r) => r.crossedPivot },
  { key: "acc", group: "Momentum", label: "Accumulation", hint: "≥ 4 of 5 accumulation signals", test: (r) => r.accumulationPass },
  { key: "vol", group: "Momentum", label: "Volume ≥ 2×", hint: "Today vs 20-day average", test: (r) => (r.volRatio ?? 0) >= 2 },
  { key: "near", group: "Trend", label: "Near 52w high", hint: "Within 10% of 52-week high", test: (r) => (r.w52HighDist ?? -99) >= -10 },
  { key: "bull", group: "Trend", label: "Fresh bull cross", hint: "EMA10 crossed above EMA20 ≤ 5 bars ago", test: (r, tf) => view(r, tf).cross === "bull" && view(r, tf).crossN <= 5 },
  { key: "nr7", group: "Breakouts", label: "NR7", hint: "Narrowest range of last 7 bars", test: (r) => r.nr7 },
  { key: "ipo", group: "Breakouts", label: "IPO stocks", hint: "Listed less than ~1 year", test: (r) => r.ipo },
  { key: "pe25", group: "Fundamentals", label: "P/E under 25", hint: "Trailing price to earnings below 25", test: (r) => r.pe != null && r.pe > 0 && r.pe < 25 },
  { key: "roe15", group: "Fundamentals", label: "ROE 15%+", hint: "Return on equity at least 15%", test: (r) => (r.roe ?? -1) >= 15 },
  { key: "lowdebt", group: "Fundamentals", label: "Low debt", hint: "Debt to equity below 50%", test: (r) => r.de != null && r.de < 50 },
  { key: "revg", group: "Fundamentals", label: "Sales growth 15%+", hint: "Revenue up at least 15% year on year", test: (r) => (r.revG ?? -1) >= 15 },
  { key: "epsg", group: "Fundamentals", label: "Profit growth 15%+", hint: "Earnings up at least 15% year on year", test: (r) => (r.epsG ?? -1) >= 15 },
  { key: "div", group: "Fundamentals", label: "Dividend 1%+", hint: "Dividend yield at least 1%", test: (r) => (r.divY ?? 0) >= 1 },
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
  const [picked, setPicked] = useState<Row | null>(null);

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

  useEffect(() => {
    const esc = (e: KeyboardEvent) => e.key === "Escape" && setPicked(null);
    window.addEventListener("keydown", esc);
    return () => window.removeEventListener("keydown", esc);
  }, []);

  const sectors = useMemo(
    () => [...new Set((snap?.rows ?? []).map((r) => r.sector).filter(Boolean) as string[])].sort(),
    [snap],
  );

  // Everything except the filter chips: cap, sector, search, watchlist.
  const base = useMemo(() => {
    if (!snap) return [];
    const needle = q.trim().toUpperCase();
    return snap.rows.filter(
      (r) =>
        (cap === "all" || r.marketCap === cap) &&
        (!sector || r.sector === sector) &&
        (!watchOnly || watch.includes(r.symbol)) &&
        (!needle || r.symbol.includes(needle) || (r.name ?? "").toUpperCase().includes(needle)),
    );
  }, [snap, cap, sector, q, watchOnly, watch]);

  const passing = useMemo(() => {
    const tests = FILTERS.filter((f) => active.has(f.key)).map((f) => f.test);
    return base.filter((r) => tests.every((t) => t(r, tf)));
  }, [base, active, tf]);

  // How many stocks would remain if this filter were switched on too.
  const counts = useMemo(
    () => Object.fromEntries(FILTERS.map((f) => [f.key, active.has(f.key) ? passing.length : passing.filter((r) => f.test(r, tf)).length])),
    [passing, active, tf],
  );

  const rows = useMemo(() => {
    const { key, dir } = sort;
    return [...passing].sort((a, b) => {
      const x = a[key] as unknown, y = b[key] as unknown;
      if (x == null) return 1;
      if (y == null) return -1;
      return (x < y ? -1 : x > y ? 1 : 0) * dir;
    });
  }, [passing, sort]);

  const toggle = (k: string) =>
    setActive((s) => {
      const n = new Set(s);
      n.has(k) ? n.delete(k) : n.add(k);
      return n;
    });
  const toggleWatch = (sym: string) => setWatch(watch.includes(sym) ? watch.filter((s) => s !== sym) : [...watch, sym]);
  const sortBy = (key: SortKey, num = true) =>
    setSort((s) => ({ key, dir: s.key === key ? ((-s.dir) as 1 | -1) : num ? -1 : 1 }));
  const arrow = (key: SortKey) => (sort.key === key ? (sort.dir === 1 ? " ↑" : " ↓") : "");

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

  const rail = (
    <div className="space-y-6">
      <input
        value={q}
        onChange={(e) => setQ(e.target.value)}
        placeholder="Search symbol or company"
        className="w-full bg-panel border border-border rounded-lg px-3 py-2 text-sm outline-none focus:border-brand"
      />
      <div className="space-y-2">
        <Segment value={cap} onChange={setCap} options={CAPS.map((c) => [c, c === "all" ? "All" : c])} />
        <select
          value={sector}
          onChange={(e) => setSector(e.target.value)}
          className="w-full bg-panel border border-border rounded-lg px-3 py-2 text-sm outline-none"
        >
          <option value="">All sectors</option>
          {sectors.map((s) => (
            <option key={s}>{s}</option>
          ))}
        </select>
        <div className="flex gap-2">
          <Segment value={tf} onChange={setTf} options={[["D", "Daily"], ["W", "Weekly"]]} />
          <button onClick={() => setWatchOnly(!watchOnly)} className={`${pill(watchOnly)} text-xs`}>
            ★ Watchlist {watch.length}
          </button>
        </div>
      </div>

      {GROUPS.map((g) => (
        <div key={g}>
          <div className="text-xs text-muted mb-1.5">{g}</div>
          <ul className="space-y-0.5">
            {FILTERS.filter((f) => f.group === g).map((f) => {
              const on = active.has(f.key);
              return (
                <li key={f.key}>
                  <button
                    onClick={() => toggle(f.key)}
                    title={f.hint}
                    className={`w-full flex items-center gap-2.5 rounded-md px-2 py-1.5 text-sm text-left transition-colors ${
                      on ? "bg-brand/10 text-paper" : "text-paper/80 hover:bg-panel"
                    }`}
                  >
                    <span className={`h-3.5 w-3.5 rounded-[4px] border flex items-center justify-center text-[10px] ${on ? "bg-brand border-brand text-bg" : "border-border"}`}>
                      {on && "✓"}
                    </span>
                    <span className="flex-1">{f.label}</span>
                    <span className="font-mono text-[11px] text-muted tabular-nums">{snap ? counts[f.key] : ""}</span>
                  </button>
                </li>
              );
            })}
          </ul>
        </div>
      ))}

      <div className="space-y-2 border-t border-border pt-4 text-sm">
        {active.size > 0 && (
          <button onClick={() => setActive(new Set())} className="block text-brand hover:underline">
            Clear {active.size} filter{active.size > 1 ? "s" : ""}
          </button>
        )}
        <button onClick={saveFilter} className="block text-muted hover:text-paper">Save this filter set</button>
        {Object.keys(saved).length > 0 && (
          <select
            value=""
            onChange={(e) => applySaved(e.target.value)}
            className="w-full bg-panel border border-border rounded-lg px-3 py-2 outline-none"
          >
            <option value="">Load a saved set ({Object.keys(saved).length})</option>
            {Object.keys(saved).map((n) => (
              <option key={n}>{n}</option>
            ))}
          </select>
        )}
      </div>
    </div>
  );

  return (
    <main className="max-w-[1600px] mx-auto px-5 py-8">
      <header className="flex flex-wrap items-end gap-4 mb-6">
        <div>
          <h1 className="font-display text-3xl font-bold tracking-tight">Screener</h1>
          <p className="text-sm text-muted mt-1">
            {snap
              ? `${snap.meta.total} NSE stocks · scanned after the close on ${day(snap.meta.scanDate)}`
              : "Loading the latest scan…"}
            {running && status?.message ? ` · ${status.message}` : ""}
          </p>
        </div>
        {process.env.NODE_ENV === "development" && (
          <button onClick={async () => { await runScan(); setStatus({ status: "running", message: "Starting…" }); }}
            disabled={running} className="ml-auto bg-brand text-bg font-medium px-4 py-2 rounded disabled:opacity-50">
            {running ? "Scanning…" : "Run scan"}
          </button>
        )}
      </header>

      {err && !snap && (
        <div className="bg-panel border border-border rounded-lg p-4 text-sm text-muted">
          The scan isn&apos;t available right now ({err}). Try again in a minute.
        </div>
      )}

      {breadth.length > 0 && <Breadth points={breadth} cap={cap} setCap={setCap} />}

      {snap && (
        <div className="mt-8 grid lg:grid-cols-[250px_minmax(0,1fr)] gap-8">
          <aside className="hidden lg:block sticky top-24 self-start max-h-[calc(100vh-7rem)] overflow-y-auto pr-1">{rail}</aside>
          <details className="lg:hidden rounded-lg border border-border bg-panel/50 p-4">
            <summary className="cursor-pointer text-sm">Filters{active.size ? ` (${active.size})` : ""}</summary>
            <div className="mt-4">{rail}</div>
          </details>

          <section className="min-w-0 space-y-3">
            <div className="flex flex-wrap items-center gap-3">
              <div className="font-display text-2xl font-bold tabular-nums">{rows.length}</div>
              <div className="text-sm text-muted">
                {rows.length === 1 ? "stock matches" : "stocks match"}
                {active.size > 0 && ` ${active.size} filter${active.size > 1 ? "s" : ""}`}
              </div>
              <div className="ml-auto flex flex-wrap items-center gap-2">
                <Segment value={tab} onChange={setTab} options={[["stocks", "Stocks"], ["sectors", "Sectors"]]} />
                {tab === "stocks" && <Segment value={mode} onChange={setMode} options={[["tech", "Technicals"], ["fund", "Fundamentals"]]} />}
                <button onClick={copyTickers} title="Comma-separated NSE:SYMBOL list for a TradingView watchlist" className="text-sm text-muted hover:text-brand px-2">
                  {copied ? "Copied ✓" : "Copy tickers"}
                </button>
              </div>
            </div>

            {tab === "sectors" ? (
              <Sectors rows={rows} onPick={(s) => { setSector(s); setTab("stocks"); }} />
            ) : (
              <div className="overflow-x-auto rounded-lg border border-border">
                <table className="w-full text-sm tabular-nums">
                  <thead className="text-muted text-xs border-b border-border">
                    <tr className="[&>th]:px-3 [&>th]:py-2.5 [&>th]:font-normal [&>th]:whitespace-nowrap">
                      <th className="w-8" />
                      <th className="text-left cursor-pointer" onClick={() => sortBy("symbol", false)}>Stock{arrow("symbol")}</th>
                      <th className="text-right cursor-pointer" onClick={() => sortBy("currentClose")}>Price{arrow("currentClose")}</th>
                      <th className="text-right cursor-pointer" onClick={() => sortBy("chg1d")}>1D{arrow("chg1d")}</th>
                      <th className="text-right cursor-pointer" onClick={() => sortBy("chg1m")}>1M{arrow("chg1m")}</th>
                      {mode === "tech" ? (
                        <>
                          <th className="text-left cursor-pointer" onClick={() => sortBy("rsRankScore")}>Strength{arrow("rsRankScore")}</th>
                          <th className="text-left cursor-pointer" onClick={() => sortBy("stage2Score")}>Trend{arrow("stage2Score")}</th>
                          <th className="text-right cursor-pointer" onClick={() => sortBy(tf === "D" ? "rsi" : "wRsi")}>RSI{arrow(tf === "D" ? "rsi" : "wRsi")}</th>
                          <th className="text-right cursor-pointer" onClick={() => sortBy("volRatio")}>Volume{arrow("volRatio")}</th>
                          <th className="text-left">Signals</th>
                        </>
                      ) : (
                        FUND_COLS.map((c) => (
                          <th key={c.key} className="text-right cursor-pointer" onClick={() => sortBy(c.key)}>{c.label}{arrow(c.key)}</th>
                        ))
                      )}
                    </tr>
                  </thead>
                  <tbody>
                    {rows.map((r) => {
                      const v = view(r, tf);
                      const sel = picked?.symbol === r.symbol;
                      return (
                        <tr
                          key={r.symbol}
                          onClick={() => setPicked(r)}
                          className={`border-t border-border/60 cursor-pointer [&>td]:px-3 [&>td]:py-2.5 ${sel ? "bg-brand/[0.07]" : "hover:bg-panel/70"}`}
                        >
                          <td onClick={(e) => e.stopPropagation()}>
                            <button
                              onClick={() => toggleWatch(r.symbol)}
                              aria-label={`${watch.includes(r.symbol) ? "Remove" : "Add"} ${r.symbol} ${watch.includes(r.symbol) ? "from" : "to"} watchlist`}
                              className={watch.includes(r.symbol) ? "text-brand" : "text-muted/50 hover:text-paper"}
                            >
                              {watch.includes(r.symbol) ? "★" : "☆"}
                            </button>
                          </td>
                          <td>
                            <div className="font-medium">{r.symbol}</div>
                            <div className="text-xs text-muted truncate max-w-[220px]">{r.name ?? r.sector}</div>
                          </td>
                          <td className="text-right">{r.currentClose.toLocaleString("en-IN")}</td>
                          <td className={`text-right ${tone(r.chg1d)}`}>{pct(r.chg1d)}%</td>
                          <td className={`text-right ${tone(r.chg1m)}`}>{pct(r.chg1m)}%</td>
                          {mode === "tech" ? (
                            <>
                              <td><Strength r={r} /></td>
                              <td><Dots n={r.stage2Score} of={7} on={r.stage2Pass} /></td>
                              <td className={`text-right ${v.rsiAboveMa ? "text-paper" : "text-muted"}`}>{v.rsi?.toFixed(0) ?? "—"}</td>
                              <td className={`text-right ${(r.volRatio ?? 0) >= 2 ? "text-brand" : "text-muted"}`}>{r.volRatio?.toFixed(1) ?? "—"}×</td>
                              <td>
                                <div className="flex gap-1 flex-wrap">
                                  {r.breakoutPass && <Badge on>{r.isBaseBreakout ? "Tight breakout" : "Breakout"}</Badge>}
                                  {r.darvasBreakout && <Badge on>Darvas</Badge>}
                                  {r.fractalBreakout && <Badge on>Fractal</Badge>}
                                  {v.cross === "bull" && v.crossN <= 5 && <Badge on>Fresh cross</Badge>}
                                  {r.nr7 && <Badge>NR7</Badge>}
                                  {r.ipo && <Badge>IPO</Badge>}
                                </div>
                              </td>
                            </>
                          ) : (
                            FUND_COLS.map((c) => (
                              <td key={c.key} className={`text-right ${c.good?.(r) ? "text-accent" : ""}`}>{c.fmt(r)}</td>
                            ))
                          )}
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
                {rows.length === 0 && (
                  <div className="p-8 text-center text-muted">No stocks match. Switch off a filter to see more.</div>
                )}
              </div>
            )}
            <p className="text-xs text-muted/70">
              End-of-day data. Strength = return against the Nifty 50, ranked across all stocks. Not investment advice.
            </p>
          </section>
        </div>
      )}

      <AnimatePresence>
        {picked && <Detail r={picked} onClose={() => setPicked(null)} watching={watch.includes(picked.symbol)} onWatch={() => toggleWatch(picked.symbol)} />}
      </AnimatePresence>
    </main>
  );
}

function Strength({ r }: { r: Row }) {
  const h = (r.rsHist ?? []).map((x) => x ?? 0);
  return (
    <div className="flex items-center gap-2">
      <Tier t={r.rsTier} />
      <span className="w-6 text-right">{r.rsRankScore?.toFixed(0) ?? "—"}</span>
      <span className="flex items-end gap-[2px] h-4" title={`Rank 30, 15, 5 sessions ago and today: ${(r.rsHist ?? []).join(" → ")}`}>
        {h.map((x, i) => (
          <i key={i} className={`w-1 rounded-sm ${i === h.length - 1 ? "bg-brand" : "bg-muted/40"}`} style={{ height: `${Math.max(10, x)}%` }} />
        ))}
      </span>
    </div>
  );
}

function Dots({ n, of, on }: { n: number; of: number; on: boolean }) {
  return (
    <span className="flex gap-[3px]" title={`${n} of ${of} Stage 2 rules pass`}>
      {Array.from({ length: of }, (_, i) => (
        <i key={i} className={`h-2 w-2 rounded-full ${i < n ? (on ? "bg-accent" : "bg-paper/60") : "bg-border"}`} />
      ))}
    </span>
  );
}

function Detail({ r, onClose, watching, onWatch }: { r: Row; onClose: () => void; watching: boolean; onWatch: () => void }) {
  const checks = healthCheck(r);
  const good = checks.filter((c) => c.ok);
  const bad = checks.filter((c) => !c.ok);
  return (
    <>
      <motion.div className="fixed inset-0 z-40 bg-black/40" onClick={onClose} initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} />
      <motion.aside
        role="dialog"
        aria-label={`${r.symbol} details`}
        initial={{ x: "100%" }}
        animate={{ x: 0 }}
        exit={{ x: "100%" }}
        transition={{ type: "spring", damping: 32, stiffness: 320 }}
        data-lenis-prevent
        className="fixed right-0 top-0 bottom-0 z-50 w-full sm:w-[440px] bg-bg border-l border-border overflow-y-auto"
      >
        <div className="p-6 space-y-6">
          <div className="flex items-start gap-3">
            <div className="flex-1 min-w-0">
              <div className="font-display text-2xl font-bold">{r.symbol}</div>
              <div className="text-sm text-muted truncate">{r.name}</div>
              <div className="text-xs text-muted mt-0.5">{r.sector} · {r.marketCap ?? "—"} cap</div>
            </div>
            <button onClick={onClose} aria-label="Close" className="text-muted hover:text-paper text-xl leading-none">×</button>
          </div>

          <div className="flex items-baseline gap-3">
            <div className="text-3xl font-semibold tabular-nums">₹{r.currentClose.toLocaleString("en-IN")}</div>
            <div className="text-sm space-x-3 tabular-nums">
              <span className={tone(r.chg1d)}>{pct(r.chg1d)}% 1D</span>
              <span className={tone(r.chg1m)}>{pct(r.chg1m)}% 1M</span>
            </div>
          </div>

          <div className="grid grid-cols-3 gap-2">
            <Link href={`/stock/${r.symbol}?research=1`} className="col-span-2 text-center rounded-full bg-brand text-bg font-semibold py-2.5 hover:bg-paper transition-colors">
              Write AI report
            </Link>
            <button onClick={onWatch} className="rounded-full border border-border py-2.5 hover:border-brand">
              {watching ? "★ Watching" : "☆ Watch"}
            </button>
          </div>

          <div>
            <div className="flex items-baseline justify-between">
              <h3 className="font-display text-lg font-bold">Health check</h3>
              <span className="text-sm">
                <span className="text-accent">{good.length} pass</span>
                <span className="text-muted"> · </span>
                <span className="text-danger">{bad.length} fail</span>
              </span>
            </div>
            <div className="mt-2 h-1.5 rounded-full bg-danger/40 overflow-hidden">
              <div className="h-full bg-accent" style={{ width: `${(good.length / Math.max(1, checks.length)) * 100}%` }} />
            </div>
            <ul className="mt-4 space-y-2 text-sm">
              {[...good, ...bad].map((c) => (
                <li key={c.text} className="flex gap-2.5">
                  <span className={c.ok ? "text-accent" : "text-danger"}>{c.ok ? "✓" : "✗"}</span>
                  <span className={c.ok ? "" : "text-paper/80"}>{c.text}</span>
                </li>
              ))}
            </ul>
          </div>

          <div className="grid grid-cols-2 gap-px bg-border rounded-lg overflow-hidden text-sm">
            {[
              ["Next results", day(r.nextEarn)],
              ["Last results move", r.eDayPct == null ? "—" : `${pct(r.eDayPct)}%`],
              ["From 52-week high", r.w52HighDist == null ? "—" : `${r.w52HighDist.toFixed(1)}%`],
              ["Market cap", r.mcapCr == null ? "—" : `₹${Math.round(r.mcapCr).toLocaleString("en-IN")} Cr`],
            ].map(([k, v]) => (
              <div key={k} className="bg-bg p-3">
                <div className="text-xs text-muted">{k}</div>
                <div className="mt-0.5 tabular-nums">{v}</div>
              </div>
            ))}
          </div>

          <Link href={`/stock/${r.symbol}`} className="block text-center text-sm text-brand hover:underline">
            Open the full stock page →
          </Link>
        </div>
      </motion.aside>
    </>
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

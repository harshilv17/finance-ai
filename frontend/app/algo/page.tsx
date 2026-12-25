"use client";

import { useCallback, useEffect, useState } from "react";
import { Bar, BarChart, CartesianGrid, Cell, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { Segment, field } from "@/components/screener/ui";
import { algo, pass, type AlgoState, type Backtest, type Config, type LiveTrade, type Paper, type Stats, type Trade } from "@/lib/algo";
import { parseTickers } from "@/lib/lists";

const rs = (v: number | null | undefined) => (v == null ? "—" : `${v < 0 ? "−" : ""}₹${Math.abs(Math.round(v)).toLocaleString("en-IN")}`);
const tone = (v: number | null | undefined) => (!v ? "" : v > 0 ? "text-accent" : "text-danger");
const at = (iso: string) => (iso ? new Date(iso).toLocaleString("en-IN", { timeZone: "Asia/Kolkata", day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit", hour12: false }) : "—");
const card = "bg-panel border border-border rounded p-5";
const primary = "bg-brand text-bg font-medium px-4 py-2 rounded disabled:opacity-50";
const NAMES = { orb: "Opening range", vwap: "VWAP reclaim", prevday: "Previous-day breakout" } as const;

export default function AlgoPage() {
  const [s, setS] = useState<AlgoState | null>(null);
  const [locked, setLocked] = useState(false);
  const [err, setErr] = useState("");
  const [tab, setTab] = useState<"test" | "paper" | "live">("test");

  const load = useCallback(async () => {
    try {
      setS(await algo<AlgoState>("/state"));
      setLocked(false);
      setErr("");
    } catch (e) {
      const { status, message } = e as Error & { status?: number };
      setLocked(status === 401);
      setErr(status === 401 && !pass.get() ? "" : message);
    }
  }, []);
  useEffect(() => {
    load();
    if (new URLSearchParams(location.search).has("login")) setTab("live");
  }, [load]);

  return (
    <main className="max-w-6xl mx-auto px-4 py-8 space-y-5">
      <header className="space-y-1">
        <h1 className="font-display text-3xl font-bold tracking-tight">Algo trading</h1>
        <p className="text-sm text-muted max-w-3xl">
          Intraday strategies on NSE stocks: test on past prices, run on paper, then trade live through Zerodha. SEBI found 71% of
          individual intraday traders lost money in 2022-23, so let a strategy earn its way from one step to the next.
        </p>
      </header>
      {err && <p role="alert" className="text-sm text-danger">{err}</p>}
      {locked && (
        <>
        <p className="text-sm text-muted max-w-3xl">This page can place real orders, so it opens only with the owner&apos;s passphrase. The <a href="/screener" className="text-brand hover:underline">screener</a> and <a href="/research" className="text-brand hover:underline">research</a> are open to everyone.</p>
        <form className={`${card} max-w-md flex gap-2`} onSubmit={(e) => { e.preventDefault(); pass.set(String(new FormData(e.currentTarget).get("p"))); load(); }}>
          <input name="p" type="password" autoFocus autoComplete="current-password" placeholder="Algo passphrase" aria-label="Algo passphrase" className={`${field} flex-1`} />
          <button className={primary}>Unlock</button>
        </form>
        </>
      )}
      {s && (
        <>
          <div className="flex items-center gap-4">
            <Segment label="Step" value={tab} onChange={setTab} options={[["test", "1. Backtest"], ["paper", "2. Paper"], ["live", "3. Live"]]} />
            <button onClick={() => { pass.clear(); setS(null); setLocked(true); }} className="ml-auto text-sm text-muted hover:text-brand">Lock</button>
          </div>
          {tab === "test" && <Test s={s} reload={load} />}
          {tab === "paper" && <PaperTab s={s} />}
          {tab === "live" && <Live s={s} reload={load} />}
        </>
      )}
    </main>
  );
}

const FIELDS: { k: "capital" | "risk_pct" | "max_loss_pct" | "max_positions" | "max_trades" | "target_r" | "slippage_pct"; label: string; hint: string; step?: number }[] = [
  { k: "capital", label: "Capital ₹", hint: "All open positions together never cost more than this. No leverage.", step: 1000 },
  { k: "risk_pct", label: "Risk per trade %", hint: "Share of capital lost when one stop is hit", step: 0.1 },
  { k: "max_loss_pct", label: "Daily loss limit %", hint: "Closes everything and stops for the day", step: 0.1 },
  { k: "max_positions", label: "Open at once", hint: "Most positions held together" },
  { k: "max_trades", label: "Trades a day", hint: "Most trades in one day" },
  { k: "target_r", label: "Target, × risk", hint: "2 means the target is twice as far as the stop", step: 0.5 },
  { k: "slippage_pct", label: "Slippage %", hint: "Assumed on every market fill", step: 0.01 },
];

function Test({ s, reload }: { s: AlgoState; reload: () => void }) {
  const [cfg, setCfg] = useState<Config>(s.config);
  const [stocks, setStocks] = useState(s.config.symbols.join(", "));
  const [days, setDays] = useState("59");
  const [r, setR] = useState<Backtest | null>(null);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState("");
  const full = { ...cfg, symbols: parseTickers(stocks) };
  const act = async (f: () => Promise<void>) => {
    setBusy(true);
    setMsg("");
    try {
      await f();
    } catch (e) {
      setMsg((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="space-y-5">
      <form className={`${card} space-y-4`} onSubmit={(e) => { e.preventDefault(); act(async () => setR(await algo<Backtest>("/backtest", "POST", { config: full, days: +days }))); }}>
        <div>
          <Segment label="Strategy" value={cfg.strategy} onChange={(strategy) => setCfg({ ...cfg, strategy })} options={[["orb", NAMES.orb], ["vwap", NAMES.vwap], ["prevday", NAMES.prevday]]} />
          <p className="text-sm text-muted mt-2">{s.strategies[cfg.strategy]}</p>
        </div>
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
          {FIELDS.map((f) => (
            <label key={f.k} title={f.hint} className="text-xs text-muted">{f.label}
              <input type="number" step={f.step ?? 1} value={cfg[f.k]} onChange={(e) => setCfg({ ...cfg, [f.k]: +e.target.value })} className={`${field} block w-full text-paper mt-1`} />
            </label>
          ))}
          <label className="text-xs text-muted">Direction
            <select value={cfg.side} onChange={(e) => setCfg({ ...cfg, side: e.target.value as Config["side"] })} className={`${field} block w-full text-paper mt-1`}>
              <option value="both">Buy and short</option><option value="long">Buy only</option><option value="short">Short only</option>
            </select>
          </label>
          <label className="text-xs text-muted">Opening range
            <select value={cfg.range_minutes} onChange={(e) => setCfg({ ...cfg, range_minutes: +e.target.value as 15 })} className={`${field} block w-full text-paper mt-1`}>
              {[15, 30, 60].map((m) => <option key={m} value={m}>{m} minutes</option>)}
            </select>
          </label>
          <label className="text-xs text-muted">Last entry
            <input type="time" value={cfg.entry_until.slice(0, 5)} onChange={(e) => setCfg({ ...cfg, entry_until: e.target.value })} className={`${field} block w-full text-paper mt-1`} />
          </label>
          <label className="text-xs text-muted">Close all by
            <input type="time" value={cfg.square_off.slice(0, 5)} onChange={(e) => setCfg({ ...cfg, square_off: e.target.value })} className={`${field} block w-full text-paper mt-1`} />
          </label>
        </div>
        <label className="text-xs text-muted block">Stocks (empty uses the {s.defaultSymbols.length} most traded F&amp;O stocks)
          <input value={stocks} onChange={(e) => setStocks(e.target.value)} placeholder={s.defaultSymbols.slice(0, 8).join(", ")} className={`${field} block w-full text-paper mt-1`} />
        </label>
        <div className="flex flex-wrap items-center gap-3">
          <Segment label="Period" value={days} onChange={setDays} options={[["10", "10 days"], ["30", "30 days"], ["59", "59 days"]]} />
          <button disabled={busy} className={primary}>{busy ? "Working…" : "Run backtest"}</button>
          <button type="button" disabled={busy} onClick={() => act(async () => { setCfg(await algo<Config>("/config", "PUT", full)); reload(); setMsg("Saved. Paper trading uses these settings from now on."); })} className="text-sm text-muted hover:text-brand">Save for paper and live</button>
          <span role="status" className="text-sm text-muted">{msg}</span>
        </div>
      </form>
      {r && <Results r={r} />}
    </div>
  );
}

function Results({ r }: { r: Backtest }) {
  return (
    <div className="space-y-5">
      <Numbers s={r.stats} />
      <section className={card}>
        <h2 className="text-sm text-muted mb-3">Profit and loss each day, after charges</h2>
        <div className="h-56">
          <ResponsiveContainer width="100%" height="100%">
            <BarChart data={r.days} margin={{ top: 4, right: 4, left: 0, bottom: 0 }}>
              <CartesianGrid stroke="rgb(var(--border))" vertical={false} />
              <XAxis dataKey="date" stroke="rgb(var(--border))" tick={{ fontSize: 11, fill: "rgb(var(--muted))" }} minTickGap={40} tickFormatter={(d: string) => new Date(d).toLocaleDateString("en-IN", { day: "2-digit", month: "short" })} />
              <YAxis stroke="rgb(var(--border))" tick={{ fontSize: 11, fill: "rgb(var(--muted))" }} width={64} tickFormatter={(v: number) => rs(v)} />
              <ReferenceLine y={0} stroke="rgb(var(--muted))" />
              <Tooltip cursor={{ fill: "rgb(var(--border) / 0.4)" }} contentStyle={{ background: "rgb(var(--panel))", border: "1px solid rgb(var(--border))", borderRadius: 8, fontSize: 12 }} itemStyle={{ color: "rgb(var(--paper))" }} formatter={(v: number, _n, p) => [`${rs(v)} from ${p.payload.trades} trades`, "Net"]} />
              <Bar dataKey="net" radius={[3, 3, 0, 0]} isAnimationActive={false}>{r.days.map((d) => <Cell key={d.date} fill={`rgb(var(--${d.net >= 0 ? "accent" : "danger"}))`} />)}</Bar>
            </BarChart>
          </ResponsiveContainer>
        </div>
      </section>
      <Trades trades={[...r.trades].reverse()} />
      <p className="text-xs text-muted">
        {r.symbols.length} stocks tested{r.missing.length ? `. No prices for ${r.missing.join(", ")}` : ""}. Signals fill at the next 5-minute bar with slippage and Zerodha&apos;s
        charges. If one bar touches both stop and target, the stop counts. The default stock list is today&apos;s most traded, which flatters the past a little.
        Two months is one kind of market: a good result here is a reason to paper trade, not to trust it.
      </p>
    </div>
  );
}

function Numbers({ s }: { s: Stats }) {
  const items: [string, string, string?][] = [
    ["Net result", `${rs(s.net)} (${s.netPct}%)`, tone(s.net)], ["Before charges", rs(s.gross), tone(s.gross)], ["Charges", rs(-s.costs)], ["Trades", `${s.trades} in ${s.days} days`],
    ["Winning trades", s.winRate == null ? "—" : `${s.winRate}%`], ["Average win / loss", `${rs(s.avgWin)} / ${rs(s.avgLoss)}`], ["Profit factor", s.profitFactor?.toFixed(2) ?? "—"], ["Worst fall", rs(-s.maxDrawdown)],
  ];
  return (
    <>
      {s.trades > 0 && s.net <= 0 && <p className="border border-danger/50 bg-danger/10 rounded px-4 py-3 text-sm">This setup lost money after charges{s.gross > 0 ? ". It made a little before them, so charges are what sank it" : ""}. Do not take it live.</p>}
      <dl className="grid grid-cols-2 sm:grid-cols-4 gap-3">
        {items.map(([k, v, c]) => <div key={k} className="bg-panel border border-border rounded p-3"><dt className="text-xs text-muted">{k}</dt><dd className={`font-medium mt-1 tabular-nums ${c ?? ""}`}>{v}</dd></div>)}
      </dl>
    </>
  );
}

function Trades({ trades }: { trades: Trade[] }) {
  const [all, setAll] = useState(false);
  if (!trades.length) return <p className="text-sm text-muted">No trades.</p>;
  return (
    <div className="overflow-x-auto border border-border rounded">
      <table className="w-full text-sm tabular-nums">
        <thead className="bg-panel text-muted text-xs text-right"><tr><th className="px-3 py-2 text-left font-normal">Stock</th>{["Qty", "In", "Price", "Stop", "Out", "Price"].map((h, i) => <th key={i} className="px-3 font-normal">{h}</th>)}<th className="px-3 text-left font-normal">Why out</th><th className="px-3 font-normal">Net</th></tr></thead>
        <tbody className="text-right">
          {trades.slice(0, all ? undefined : 25).map((t, i) => (
            <tr key={i} className="border-t border-border">
              <td className="px-3 py-2 text-left font-medium">{t.symbol} <span className="text-xs text-muted font-normal">{t.side > 0 ? "buy" : "short"}</span></td>
              <td className="px-3">{t.qty}</td><td className="px-3 whitespace-nowrap text-muted">{at(t.entry_at)}</td><td className="px-3">{t.entry}</td><td className="px-3 text-muted">{t.stop}</td>
              <td className="px-3 whitespace-nowrap text-muted">{at(t.exit_at)}</td><td className="px-3">{t.exit}</td><td className="px-3 text-left text-muted">{t.reason}</td><td className={`px-3 ${tone(t.net)}`}>{rs(t.net)}</td>
            </tr>
          ))}
        </tbody>
      </table>
      {trades.length > 25 && !all && <button onClick={() => setAll(true)} className="w-full p-3 text-sm text-muted hover:text-brand border-t border-border">Show all {trades.length} trades</button>}
    </div>
  );
}

function PaperTab({ s }: { s: AlgoState }) {
  const [p, setP] = useState<Paper | null>(null);
  const [err, setErr] = useState("");
  useEffect(() => {
    let live = true;
    const go = () => algo<Paper>("/paper/today").then((x) => live && setP(x)).catch((e) => live && setErr(e.message));
    go();
    const id = setInterval(go, 60_000);
    return () => { live = false; clearInterval(id); };
  }, []);
  const total = s.paper.reduce((a, d) => a + d.stats.net, 0);
  return (
    <div className="space-y-5">
      <section className={`${card} space-y-3`}>
        <h2 className="font-medium">Today, {NAMES[s.config.strategy]} with your saved settings</h2>
        {err ? <p className="text-sm text-danger">{err}</p> : !p ? <p className="text-sm text-muted">Loading today&apos;s prices…</p> : !p.open ? <p className="text-sm text-muted">No session yet today.</p> : (
          <p className="text-sm">So far <b className={tone(p.net)}>{rs(p.net)}</b> after charges, {p.trades.length} trades.</p>
        )}
        {p && p.trades.length > 0 && <Trades trades={p.trades} />}
        <p className="text-xs text-muted">No money moves. Prices come from Yahoo and can be 15 minutes behind. Refreshes every minute.</p>
      </section>
      <section className={card}>
        <h2 className="font-medium mb-3">Record {s.paper.length > 0 && <span className={`text-sm ${tone(total)}`}>{rs(total)} over {s.paper.length} days</span>}</h2>
        {s.paper.length === 0 ? <p className="text-sm text-muted">Each day&apos;s result is saved here after the evening scan.</p> : (
          <table className="w-full text-sm tabular-nums"><tbody>{s.paper.map((d) => (
            <tr key={d.date} className="border-t border-border"><td className="py-2">{d.date}</td><td className="text-muted">{NAMES[d.strategy as Config["strategy"]] ?? d.strategy}</td><td className="text-right">{d.stats.trades} trades</td><td className={`text-right ${tone(d.stats.net)}`}>{rs(d.stats.net)}</td></tr>
          ))}</tbody></table>
        )}
      </section>
    </div>
  );
}

function Live({ s, reload }: { s: AlgoState; reload: () => void }) {
  const [word, setWord] = useState("");
  const [msg, setMsg] = useState("");
  const L = s.live, cfg = s.armedConfig ?? s.config; // once armed, later edits wait for the next day
  useEffect(() => {
    const how = new URLSearchParams(location.search).get("login");
    if (how) setMsg({ ok: "Logged in to Kite for today.", "wrong-account": "That is not the Zerodha account set on the server.", expired: "That login link expired. Try again.", failed: "Kite did not accept the login. Try again." }[how] ?? "");
    const id = setInterval(reload, 5000);
    return () => clearInterval(id);
  }, [reload]);
  const act = (f: () => Promise<unknown>) => f().then(() => { setWord(""); setMsg(""); reload(); }).catch((e) => setMsg(e.message));
  const steps: [boolean, string, React.ReactNode][] = [
    [L.keys, "Kite Connect keys on the server", "KITE_API_KEY, KITE_API_SECRET, KITE_USER_ID"],
    [L.enabled, "Live trading enabled on the server", "ALGO_LIVE=1. The server's static IP must be registered in your Kite developer account"],
    [L.login, "Logged in to Kite today", <button key="l" disabled={!L.keys} onClick={() => act(async () => { location.href = (await algo<{ url: string }>("/kite/login")).url; })} className="text-brand disabled:opacity-40">{L.login ? "Log in again" : "Log in on Zerodha's site"}</button>],
    [L.armed && !L.stopped, "Armed for today", L.stopped ? "Stopped for today" : L.armed ? "The settings below are locked in until tomorrow" : "Last step"],
  ];
  return (
    <div className="space-y-5">
      <section className={`${card} space-y-4`}>
        <h2 className="font-medium">{L.armed && !L.stopped && L.enabled && L.login ? "Live: real orders are being placed today" : "Live trading is off"}</h2>
        <ol className="space-y-2 text-sm">
          {steps.map(([ok, t, more]) => <li key={t} className="flex flex-wrap gap-x-3"><span className={ok ? "text-accent" : "text-muted"}>{ok ? "✓" : "○"}</span><span>{t}</span><span className="text-muted">{more}</span></li>)}
        </ol>
        <p className="text-sm text-muted">
          {NAMES[cfg.strategy]}, {cfg.symbols.length || s.defaultSymbols.length} stocks. Risks {rs((cfg.capital * cfg.risk_pct) / 100)} a trade, stops for the day at {rs((-cfg.capital * cfg.max_loss_pct) / 100)},
          {" "}at most {cfg.max_trades} trades, no single order above {rs(L.maxOrderValue)}, all closed by {cfg.square_off.slice(0, 5)}.
        </p>
        {!L.armed && L.enabled && L.login && (
          <form className="flex flex-wrap gap-2 items-center" onSubmit={(e) => { e.preventDefault(); act(() => algo("/arm", "POST", { confirm: word })); }}>
            <input value={word} onChange={(e) => setWord(e.target.value)} placeholder="Type TRADE LIVE" aria-label="Type TRADE LIVE to confirm" className={field} />
            <button disabled={word !== "TRADE LIVE"} className="bg-danger text-bg font-medium px-4 py-2 rounded disabled:opacity-40">Trade real money today</button>
          </form>
        )}
        {L.armed && !L.stopped && <button onClick={() => act(() => algo("/stop", "POST"))} className="bg-danger text-bg font-semibold px-5 py-2.5 rounded">Stop and close everything</button>}
        <p role="status" className="text-sm text-muted">{msg}</p>
      </section>
      <section className={card}>
        <h2 className="font-medium mb-3">Today&apos;s live trades</h2>
        {s.liveTrades.length === 0 ? <p className="text-sm text-muted">None.</p> : (
          <div className="overflow-x-auto"><table className="w-full text-sm tabular-nums"><tbody>{s.liveTrades.map((t: LiveTrade) => (
            <tr key={t.id} className="border-t border-border"><td className="py-2 pr-3 font-medium">{t.symbol} <span className="text-xs text-muted font-normal">{t.side > 0 ? "buy" : "short"} {t.qty}</span></td><td className="pr-3">{t.state}</td><td className="pr-3">{t.entry ?? "—"} → {t.exit ?? "—"}</td><td className="pr-3 text-muted">stop {t.stop}, target {t.target ?? "—"}</td><td className="pr-3 text-muted">{t.reason ?? t.note}</td><td className={`text-right ${tone(t.net)}`}>{rs(t.net)}</td></tr>
          ))}</tbody></table></div>
        )}
      </section>
      <p className="text-xs text-muted">The stop order for each position sits at the exchange, so it works even if this server goes down. Keep the Kite app open on your phone all the same.</p>
    </div>
  );
}

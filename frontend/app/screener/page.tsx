"use client";

import dynamic from "next/dynamic";
import { startTransition, useDeferredValue, useEffect, useMemo, useRef, useState } from "react";
import { COL, COLUMNS, DEFAULT_COLS, type ColCtx } from "@/components/screener/columns";
import ListsMenu from "@/components/screener/ListsMenu";
import { Breadth, IndexStrip } from "@/components/screener/Market";
import RulesPanel from "@/components/screener/RulesPanel";
import StockTable, { type Sort } from "@/components/screener/StockTable";
import { Menu, Segment, Toast, field, pill, quiet, type Note } from "@/components/screener/ui";
import { LIST_IDS, NO_LISTS, csvCell, download, parseTickers, useStored, type ListId, type Lists } from "@/lib/lists";
import { MARKETS, ticker, tvSymbol, type MarketId } from "@/lib/market";
import type { NetError } from "@/lib/net";
import { BY_ID, RULES, START, cleanSetup, defaults, isStart, matches, type Setup, type Val } from "@/lib/rules";
import { fetchClosesOn, fetchStatus, loadSnapshot, runScan, type BreadthPoint, type Row, type Snapshot, type Status } from "@/lib/screener";

// Loaded when first opened: they bring the chart libraries.
const ChartGrid = dynamic(() => import("@/components/screener/ChartGrid"));
const Sectors = dynamic(() => import("@/components/screener/Sectors"));
const HealthPanel = dynamic(() => import("@/components/screener/HealthPanel"));
const MarketMap = dynamic(() => import("@/components/screener/MarketMap"));
const QuickLook = dynamic(() => import("@/components/screener/QuickLook"));

const chipsOf = (...groups: string[]) => RULES.filter((r) => r.chip && groups.includes(r.group));
const CHIP_ROWS = [
  ["Trend", chipsOf("Trend and momentum")], ["Signals", chipsOf("Signals")],
  ["Fundamentals", chipsOf("Fundamentals")], ["More", chipsOf("Mutual funds", "Workflow")],
] as const;
const cleanSaved = (raw: unknown) => Object.fromEntries(Object.entries((raw ?? {}) as object).map(([k, v]) => [k, cleanSetup(v)]));
const BY_STRENGTH: Sort = { key: "rsRankScore", dir: -1 }; // the order the first stocks arrive in
const listEntry = (r: Row, at: string) => ({ at, px: r.currentClose });

export default function ScreenerPage() {
  const [market, setMarket] = useStored<MarketId>("fa:market", "IN", (x) => (x === "US" ? "US" : "IN"));
  const [snap, setSnap] = useState<Snapshot | null>(null);
  const [breadth, setBreadth] = useState<BreadthPoint[]>([]);
  const [status, setStatus] = useState<Status | null>(null);
  const [err, setErr] = useState<NetError | null>(null);

  const [setup, setSetup] = useState<Setup>(START);
  const [q, setQ] = useState("");
  const [sort, setSort] = useState<Sort>(BY_STRENGTH);
  const [tab, setTab] = useState<"table" | "map" | "charts" | "sectors">("table");
  const [mode, setMode] = useState<"tech" | "fund">("tech");
  const [listView, setListView] = useState<ListId | null>(null);
  const [shared, setShared] = useState<{ name: string; symbols: string[] } | null>(null);
  const [panel, setPanel] = useState<"rules" | "health" | null>(null);
  const [checking, setChecking] = useState("");
  const [note, setNoteLine] = useState<Note | null>(null);
  const [look, setLook] = useState<string | null>(null); // the stock in the quick look

  const [lists, setLists] = useStored<Lists>("fa:lists", NO_LISTS);
  const [saved, setSaved] = useStored<Record<string, Setup>>("fa:filters", {}, cleanSaved);
  const [notes, setNotes] = useStored<Record<string, string>>("fa:notes", {});
  const [picked, setPicked] = useStored<typeof DEFAULT_COLS>("fa:cols", DEFAULT_COLS);
  const [showHealth, setShowHealth] = useStored("fa:breadth", true);
  const [since, setSince] = useState("");
  const [past, setPast] = useState<Record<string, number> | null>(null);
  const tableBox = useRef<HTMLDivElement>(null);

  const wanted = useRef(market);
  async function load(m: MarketId) {
    wanted.current = m;
    fetchStatus().then(setStatus).catch(() => {});
    try {
      await loadSnapshot(m, (s, b) => {
        if (wanted.current !== m) return; // switched again while this was loading
        startTransition(() => {
          setSnap(s);
          setBreadth(b);
          setErr(null);
        });
      });
    } catch (e) {
      if (wanted.current === m) setErr(e as NetError);
    }
  }
  useEffect(() => {
    setSnap(null);
    setBreadth([]);
    setErr(null);
    load(market);
  }, [market]);
  useEffect(() => {
    // Share links carry their data after the #, so it never reaches a server.
    const h = new URLSearchParams(location.hash.slice(1));
    try {
      if (h.has("setup")) setSetup(cleanSetup(JSON.parse(h.get("setup")!)));
    } catch {}
    const symbols = parseTickers(h.get("s") ?? "").slice(0, 750);
    if (h.has("list") && symbols.length) setShared({ name: h.get("list")!.slice(0, 40) || "Shared list", symbols });
    if (h.size) history.replaceState(null, "", location.pathname);
  }, []);

  // Poll while a scan runs, reload when it finishes.
  useEffect(() => {
    if (status?.status !== "running") return;
    const id = setInterval(async () => {
      const st = await fetchStatus().catch(() => null);
      if (!st) return; // missed one look; the next is in two seconds
      setStatus(st);
      if (st.status !== "running") load(market);
    }, 2000);
    return () => clearInterval(id);
  }, [status?.status, market]);

  // Watchlists used to be one plain array of symbols. Carry it over into list A once.
  useEffect(() => {
    if (!snap || snap.partial || localStorage.getItem("fa:lists")) return;
    try {
      const old: string[] = JSON.parse(localStorage.getItem("fa:watchlist") ?? "[]");
      const rows = snap.rows.filter((r) => old.includes(r.symbol));
      if (rows.length) setLists({ ...NO_LISTS, A: { ...NO_LISTS.A, items: Object.fromEntries(rows.map((r) => [r.symbol, listEntry(r, snap.meta.scanDate)])) } });
    } catch {}
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [snap]);

  useEffect(() => {
    if (!since) return setPast(null);
    let live = true;
    fetchClosesOn(since, market).then((c) => live && setPast(c)).catch(() => live && setNoteLine({ text: "Couldn't load prices for that date" }));
    return () => {
      live = false;
    };
  }, [since, market]);

  const tf = setup.tf;
  // Buttons and boxes follow `now` at once. The table follows `late`, which React works out in the background, so a
  // tap never waits for a hundred rows to redraw.
  const now = useMemo(() => ({ setup, q, sort, listView, shared }), [setup, q, sort, listView, shared]);
  const late = useDeferredValue(now);
  const ctx: ColCtx = useMemo(
    () => ({ market, tf: late.setup.tf, past, list: late.listView ? lists[late.listView].items : null, notes }),
    [market, late.setup.tf, past, late.listView, lists, notes],
  );
  const today = new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" });

  // What the rules leave, before search and list view. The filter panel counts these.
  const passing = useMemo(() => (snap ? matches(snap.rows, late.setup, notes, today, market, past) : []), [snap, late.setup, notes, today, market, past]);
  const rows = useMemo(() => {
    const { q, shared, listView, sort } = late;
    const needle = q.trim().toUpperCase();
    const only = shared ? new Set(shared.symbols) : listView ? new Set(Object.keys(lists[listView].items)) : null;
    const v = sort.key === "symbol" ? (r: Row) => r.symbol : (r: Row) => COL.get(sort.key)?.v(r, ctx);
    return passing
      .filter((r) => (!only || only.has(r.symbol)) && (!needle || r.symbol.includes(needle) || (r.name ?? "").toUpperCase().includes(needle)))
      .sort((a, b) => {
        const x = v(a), y = v(b);
        if (x == null) return y == null ? 0 : 1;
        if (y == null) return -1;
        return (x < y ? -1 : x > y ? 1 : 0) * sort.dir;
      });
  }, [passing, late, lists, ctx]);
  const sectors = useMemo(() => [...new Set((snap?.rows ?? []).flatMap((r) => r.sector ?? []))].sort(), [snap]);

  // Columns that only make sense in context join the picked ones automatically.
  const cols = [...(listView ? ["added"] : []), ...(past ? ["past", "gain"] : []), ...picked[mode]].filter((k, i, a) => a.indexOf(k) === i);
  const active = Object.keys(setup.on);
  // The first stocks are the right answer only for the untouched table. Anything else waits for all of them.
  const untouched = isStart(setup) && !q && !listView && !shared && !since && sort === BY_STRENGTH && tab === "table";
  const waiting = !!snap?.partial && !untouched;
  const running = status?.status === "running";

  const toggleRule = (id: string) => {
    const on = { ...setup.on };
    if (on[id]) delete on[id];
    else on[id] = defaults(id);
    setSetup({ ...setup, on });
  };
  const toggleTile = (id: string, vals: Val[]) => {
    const on = { ...setup.on };
    if (JSON.stringify(on[id]) === JSON.stringify(vals)) delete on[id];
    else on[id] = vals;
    setSetup({ ...setup, on });
    if (tab === "sectors") setTab("table");
  };
  const toggleList = (id: ListId, r: Row) => {
    const items = { ...lists[id].items };
    const had = items[r.symbol];
    if (had) delete items[r.symbol];
    else items[r.symbol] = listEntry(r, snap!.meta.scanDate);
    setLists({ ...lists, [id]: { ...lists[id], items } });
    // Undo brings back the date and price it was added at, which adding it again would lose.
    setNoteLine({ text: `${ticker(r.symbol)} ${had ? "removed from" : "added to"} ${lists[id].name}`, undo: had && (() => setLists(lists)) });
  };
  const setNote = (s: string, text: string) => setNotes(Object.fromEntries(Object.entries({ ...notes, [s]: text }).filter(([, t]) => t)));
  async function copy(text: string, done: string) {
    await navigator.clipboard.writeText(text);
    setNoteLine({ text: done });
  }
  const exportCsv = () =>
    // The leading byte-order mark tells Excel the file is UTF-8, so ₹ and × survive.
    download(`screener-${snap!.meta.scanDate}.csv`, "\ufeff" + [
      ["Symbol", "Name", "Sector", ...cols.map((k) => COL.get(k)!.label(ctx))],
      ...rows.map((r) => [r.symbol, r.name, r.sector, ...cols.map((k) => COL.get(k)!.v(r, ctx))]),
    ].map((l) => l.map(csvCell).join(",")).join("\n"));
  const pickSector = (sector: string) => {
    setSetup({ ...setup, sector });
    setTab("table");
  };

  const list = late.listView && lists[late.listView];
  const empty = (
    <div className="px-6 py-14 text-center text-sm">
      {list && !Object.keys(list.items).length ? (
        <>
          <p className="font-medium">{list.name} is empty</p>
          <p className="mt-1 text-muted">Press A, B or C beside any stock to keep it here and see how it moves from that day.</p>
          <button onClick={() => setListView(null)} className="mt-4 rounded-full bg-brand text-bg font-semibold px-5 py-2.5">Show all stocks</button>
        </>
      ) : (
        <>
          <p className="font-medium">{late.q.trim() ? `No stock here matches “${late.q.trim()}”` : "No stock passes every filter"}</p>
          <p className="mt-1 text-muted">{Object.keys(late.setup.on).length ? "Take one filter off, or clear them all." : "Try a different sector, list or search."}</p>
          <button onClick={() => { setSetup({ ...START, on: {}, tf: setup.tf }); setQ(""); setListView(null); setShared(null); }} className="mt-4 rounded-full bg-brand text-bg font-semibold px-5 py-2.5">Clear filters and search</button>
        </>
      )}
    </div>
  );

  // Kept while its inputs stand still, so opening a menu or typing does not redraw it.
  const table = useMemo(
    () => <StockTable rows={rows} cols={cols} ctx={ctx} sort={late.sort} setSort={setSort} lists={lists} toggleList={toggleList} setNote={setNote} onOpen={setLook} open={look} empty={empty} />,
    // eslint-disable-next-line react-hooks/exhaustive-deps -- the handlers only read lists, notes and snap, which rows and ctx follow
    [rows, cols.join(), ctx, late.sort, lists, look, late.setup],
  );

  return (
    <main className={`max-w-[1600px] mx-auto px-4 py-5 sm:py-8 space-y-4 sm:space-y-5 ${look ? "xl:pr-[30rem]" : ""}`}>
      <header className="flex flex-wrap items-end gap-4">
        <div className="space-y-1 max-sm:w-full">
          <h1 className="font-display text-3xl font-bold tracking-tight">Screener</h1>
          <p className="text-sm text-muted">
            {snap ? `Scan of ${snap.meta.scanDate}, after the close. ${snap.meta.total.toLocaleString()} stocks on ${MARKETS[market].universe}.` : err ? "" : "Loading the latest scan…"}
          </p>
        </div>
        <Segment label="Market" value={market} onChange={(m) => { setMarket(m); setSetup({ ...setup, sector: "", cap: setup.cap === "SME" ? "all" : setup.cap }); setShared(null); }} options={[["IN", "India"], ["US", "United States"]]} />
        <div className="ml-auto flex items-center gap-3 text-sm">
          {status && status.status !== "idle" && (
            <span className={status.status === "error" ? "text-danger" : "text-muted"}>{running ? status.message : `Last run failed: ${status.message}`}</span>
          )}
          <button onClick={() => setPanel("health")} disabled={!snap || snap.partial} className="border border-border rounded px-4 py-2 hover:border-brand hover:text-brand disabled:opacity-50">Health check</button>
          {/* ponytail: scans run nightly on the public site; the button only shows in local dev */}
          {process.env.NODE_ENV === "development" && (
            <button onClick={async () => { await runScan(market); setStatus({ status: "running", message: "Starting…" }); }} disabled={running} className="bg-brand text-bg font-medium px-4 py-2 rounded disabled:opacity-50">
              {running ? "Scanning…" : "Run scan"}
            </button>
          )}
        </div>
      </header>

      {err && !snap && (
        <div role="alert" className="bg-panel border border-border rounded px-6 py-14 text-center text-sm">
          <p className="font-medium">{err.status === 404 ? `No ${MARKETS[market].label} scan has finished yet` : "We couldn't load the stocks"}</p>
          <p className="mt-1 text-muted">{err.status === 404 ? "The first one downloads 5 years of prices and can take an hour." : `Your lists, notes and filters are safe. ${err.message}`}</p>
          <button onClick={() => { setErr(null); load(market); }} className="mt-4 rounded-full bg-brand text-bg font-semibold px-5 py-2.5">Try again</button>
        </div>
      )}
      {err && snap?.partial && (
        <p role="alert" className="bg-panel border border-border rounded px-4 py-3 text-sm">
          Only the strongest {snap.rows.length} stocks have loaded. <span className="text-muted">{err.message}</span>{" "}
          <button onClick={() => { setErr(null); load(market); }} className="text-brand hover:underline">Load the rest</button>
        </p>
      )}
      {!snap && !err && <Loading />}
      {!!snap?.meta.indices?.length && <IndexStrip indices={snap.meta.indices} />}
      {breadth.length > 0 && (
        showHealth ? <Breadth points={breadth} cap={setup.cap} setCap={(cap) => setSetup({ ...setup, cap })} on={setup.on} toggle={toggleTile} hide={() => setShowHealth(false)} narrow={!!look} />
          : <button onClick={() => setShowHealth(true)} aria-expanded={false} className="text-xs text-muted hover:text-brand py-1.5">Show market health</button>
      )}

      <Toast note={note} close={() => setNoteLine(null)} />

      {snap && (
        <>
          <section className="space-y-3">
            <div className="swipe flex flex-wrap gap-2 items-center">
              <Segment label="View" value={tab} onChange={setTab} options={[["table", "Stocks"], ["map", "Map"], ["charts", "Charts"], ["sectors", "Sectors"]]} />
              {tab === "table" && <Segment label="Columns" value={mode} onChange={setMode} options={[["tech", "Technicals"], ["fund", "Fundamentals"]]} />}
              {tab !== "sectors" && <Segment label="Timeframe" value={tf} onChange={(t) => setSetup({ ...setup, tf: t })} options={[["D", "Daily"], ["W", "Weekly"]]} />}
              <button onClick={() => setPanel("rules")} className={`${field} ${active.length ? "border-brand text-brand" : ""}`}>Filters{active.length ? ` (${active.length})` : ""}</button>
              <fieldset disabled={snap.partial} className="contents">
              <ListsMenu lists={lists} setLists={setLists} view={listView} setView={(v) => { setListView(v); setShared(null); }} all={snap.rows} onScreen={rows} asOf={snap.meta.scanDate} />
              </fieldset>
              <Menu label={`Setups (${Object.keys(saved).length})`}>
                <SetupsMenu saved={saved} setSaved={setSaved} setup={setup} apply={(s) => { setSetup(s); setTab((t) => (t === "sectors" ? "table" : t)); }} />
              </Menu>
              {tab === "table" && (
                <Menu label="Columns" wide>
                  <ColumnsMenu ctx={ctx} picked={picked[mode]} set={(k) => setPicked({ ...picked, [mode]: k })} reset={() => setPicked({ ...picked, [mode]: DEFAULT_COLS[mode] })} />
                </Menu>
              )}
            </div>

            <div className="swipe max-sm:gap-2 sm:space-y-2">
            {CHIP_ROWS.map(([title, chips]) => (
              <div key={title} className="flex sm:flex-wrap gap-2 items-center">
                <span className="w-24 shrink-0 text-xs text-muted max-sm:hidden">{title}</span>
                {chips.filter((r) => !r.only || r.only === market).map((r) => (
                  <button key={r.id} title={r.hint} aria-pressed={!!setup.on[r.id]} onClick={() => toggleRule(r.id)} className={pill(!!setup.on[r.id])}>
                    {r.label(setup.on[r.id] ?? defaults(r.id))}
                  </button>
                ))}
              </div>
            ))}
            </div>
            {active.length > 0 && (
              <div className="flex flex-wrap gap-2 items-center text-sm">
                <span className="w-24 shrink-0 text-xs text-muted max-sm:hidden">Active</span>
                {active.map((id) => (
                  <button key={id} onClick={() => toggleRule(id)} title="Remove this filter" className="px-2.5 py-1 rounded border border-brand/50 text-brand text-xs hover:line-through">
                    {BY_ID.get(id)!.label(setup.on[id])} ×
                  </button>
                ))}
                <button onClick={() => setSetup({ ...setup, on: {} })} className="py-1 text-muted underline">Clear all</button>
                <button onClick={() => copy(`${location.origin}/screener#${new URLSearchParams({ setup: JSON.stringify(setup) })}`, "Link copied")} className={quiet}>Copy link to these filters</button>
              </div>
            )}

            <div className="flex flex-wrap gap-x-4 gap-y-2 items-center">
              <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search symbol or name" aria-label="Search symbol or name" className={`${field} w-56 max-sm:flex-1`} />
              <select value={setup.sector} onChange={(e) => setSetup({ ...setup, sector: e.target.value })} aria-label="Sector" className={`${field} max-sm:w-36`}>
                <option value="">All sectors</option>
                {sectors.map((s) => <option key={s}>{s}</option>)}
              </select>
              {tab === "table" && (
                <label className="text-sm text-muted flex items-center gap-2">
                  Gain since
                  <input type="date" value={since} max={snap.meta.scanDate} onChange={(e) => setSince(e.target.value)} className={`${field} text-paper`} />
                  {since && <button onClick={() => setSince("")} aria-label="Clear date" className="hover:text-paper">×</button>}
                </label>
              )}
              <span className="text-sm text-muted sm:ml-auto tabular-nums" aria-live="polite">{snap.partial && err ? `${snap.rows.length} of ${snap.meta.total.toLocaleString()} stocks` : snap.partial ? `Loading all ${snap.meta.total.toLocaleString()} stocks…` : `${rows.length.toLocaleString()} of ${snap.rows.length.toLocaleString()} stocks`}</span>
              {tab === "table" && (
                <fieldset disabled={snap.partial} className="contents">
                  <button onClick={() => copy(rows.map(tvSymbol).join(","), "Tickers copied")} title="Comma-separated EXCHANGE:SYMBOL list, pastes into a TradingView watchlist" className={quiet}>Copy tickers</button>
                  <button onClick={exportCsv} title="These rows and columns as a file Excel opens" className={quiet}>Export CSV</button>
                  <button onClick={() => tableBox.current?.requestFullscreen?.()} className={quiet}>Full screen</button>
                </fieldset>
              )}
            </div>
            {shared && !snap.partial && (
              <div className="bg-brand/10 border border-brand/40 rounded px-4 py-3 text-sm flex flex-wrap items-center gap-3">
                <span>Shared list <b>{shared.name}</b>, {shared.symbols.length} stocks.</span>
                {LIST_IDS.map((id) => (
                  <button key={id} className={quiet} onClick={() => {
                    const add = snap.rows.filter((r) => shared.symbols.includes(r.symbol) && !(r.symbol in lists[id].items));
                    setLists({ ...lists, [id]: { ...lists[id], items: { ...lists[id].items, ...Object.fromEntries(add.map((r) => [r.symbol, listEntry(r, snap.meta.scanDate)])) } } });
                    setShared(null);
                    setListView(id);
                  }}>Add to {lists[id].name}</button>
                ))}
                <button onClick={() => setShared(null)} className={`${quiet} ml-auto`}>Close</button>
              </div>
            )}
          </section>

          {waiting ? (
            <div className="border border-border rounded p-10 text-center text-sm text-muted">Loading all {snap.meta.total.toLocaleString()} stocks…</div>
          ) : tab === "sectors" ? (
            <Sectors market={market} rows={rows} indices={snap.meta.indices} flow={snap.meta.sectorFlow} onPick={pickSector} />
          ) : tab === "map" ? (
            <MarketMap rows={rows} market={market} onOpen={setLook} onSector={(sector) => setSetup({ ...setup, sector: setup.sector === sector ? "" : sector })} />
          ) : tab === "charts" ? (
            <ChartGrid rows={rows} tf={tf} setTf={(t) => setSetup({ ...setup, tf: t })} />
          ) : (
            <div ref={tableBox} data-lenis-prevent className={`overflow-auto border border-border rounded bg-bg transition-opacity ${late !== now ? "opacity-60" : ""}`}>
              {table}
            </div>
          )}
          <p className="text-xs text-muted">
            Daily bars, results dates and ratios from Yahoo Finance{market === "IN" ? "; fund holdings from NSE filings" : ""}. RS is the return against the {MARKETS[market].bench} over 5, 20 and 50 days,
            ranked across all stocks. Education only, not investment advice.
          </p>
          <RulesPanel open={panel === "rules"} onClose={() => setPanel(null)} setup={setup} setSetup={setSetup} count={passing.length} market={market} />
          {panel === "health" && <HealthPanel open onClose={() => setPanel(null)} rows={snap.rows} symbol={checking} setSymbol={setChecking} lists={lists} />}
          {look && <QuickLook rows={rows} all={snap.rows} symbol={look} show={setLook} lists={lists} toggleList={toggleList} tf={tf} />}
        </>
      )}
    </main>
  );
}

/** The page's own shape while the first stocks are on their way. */
function Loading() {
  return (
    <div role="status" aria-label="Loading stocks" className="space-y-5">
      <p className="late absolute px-3 py-2 text-sm text-muted">Taking longer than usual. Still trying…</p>
      <div aria-hidden className="space-y-5">
        <div className="bone rounded border border-border h-10 sm:h-[4.7rem] lg:h-[2.35rem]" />
        <div className="swipe max-sm:gap-2 sm:grid sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-7 sm:gap-3 pt-[4.5rem] sm:pt-[2.75rem]">{Array.from({ length: 7 }, (_, i) => <div key={i} className="bone rounded border border-border h-[7.4rem] max-sm:w-36" />)}</div>
        <div className="space-y-px pt-64">{Array.from({ length: 10 }, (_, i) => <div key={i} className="bone rounded-sm h-14" style={{ animationDelay: `${i * 80}ms` }} />)}</div>
      </div>
    </div>
  );
}

function SetupsMenu({ saved, setSaved, setup, apply }: { saved: Record<string, Setup>; setSaved: (s: Record<string, Setup>) => void; setup: Setup; apply: (s: Setup) => void }) {
  const [name, setName] = useState("");
  return (
    <div className="space-y-2 text-sm">
      {Object.keys(saved).length === 0 && <p className="text-muted text-xs">Save the current filters under a name and rerun them on every day&apos;s scan.</p>}
      {Object.entries(saved).map(([n, s]) => (
        <div key={n} className="flex items-center gap-2">
          <button onClick={() => apply(s)} className="flex-1 text-left truncate hover:text-brand">{n}</button>
          <span className="text-xs text-muted">{Object.keys(s.on).length} filters</span>
          <button aria-label={`Delete setup ${n}`} onClick={() => setSaved(Object.fromEntries(Object.entries(saved).filter(([k]) => k !== n)))} className="text-muted hover:text-danger px-1">×</button>
        </div>
      ))}
      <form className="flex gap-2 pt-2 border-t border-border" onSubmit={(e) => { e.preventDefault(); if (name.trim()) setSaved({ ...saved, [name.trim()]: setup }); setName(""); }}>
        <input value={name} onChange={(e) => setName(e.target.value)} maxLength={40} placeholder="Name this setup" aria-label="Name this setup" className={`${field} flex-1 min-w-0`} />
        <button className="bg-brand text-bg rounded px-3 font-medium disabled:opacity-50" disabled={!name.trim()}>Save</button>
      </form>
    </div>
  );
}

function ColumnsMenu({ picked, set, reset, ctx }: { picked: string[]; set: (k: string[]) => void; reset: () => void; ctx: ColCtx }) {
  const shift = (i: number, by: number) => {
    const k = [...picked];
    [k[i], k[i + by]] = [k[i + by], k[i]];
    set(k);
  };
  const groups = [...new Set(COLUMNS.map((c) => c.group))];
  return (
    <div className="text-sm space-y-4">
      <div>
        <div className="flex justify-between text-xs text-muted mb-1"><span>Shown, in order</span><button onClick={reset} className="hover:text-brand">Reset</button></div>
        {picked.map((k, i) => (
          <div key={k} className="flex items-center gap-1 py-0.5">
            <span className="flex-1">{COL.get(k)?.label(ctx)}</span>
            <button disabled={i === 0} onClick={() => shift(i, -1)} aria-label="Move earlier" className="px-1.5 text-muted hover:text-brand disabled:opacity-30">↑</button>
            <button disabled={i === picked.length - 1} onClick={() => shift(i, 1)} aria-label="Move later" className="px-1.5 text-muted hover:text-brand disabled:opacity-30">↓</button>
            <button onClick={() => set(picked.filter((x) => x !== k))} aria-label="Hide" className="px-1.5 text-muted hover:text-danger">×</button>
          </div>
        ))}
      </div>
      {groups.map((g) => {
        const off = COLUMNS.filter((c) => c.group === g && (!c.only || c.only === ctx.market) && !picked.includes(c.key) && !["past", "gain", "added"].includes(c.key));
        return off.length > 0 && (
          <div key={g}>
            <div className="text-xs text-muted mb-1">{g}</div>
            <div className="flex flex-wrap gap-1.5">{off.map((c) => <button key={c.key} title={c.hint} onClick={() => set([...picked, c.key])} className="text-xs border border-border rounded px-2 py-1 hover:border-brand hover:text-brand">+ {c.label(ctx)}</button>)}</div>
          </div>
        );
      })}
    </div>
  );
}

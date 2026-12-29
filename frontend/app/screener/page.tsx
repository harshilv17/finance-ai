"use client";

import dynamic from "next/dynamic";
import { startTransition, useDeferredValue, useEffect, useMemo, useRef, useState } from "react";
import StockDetail from "@/components/screener/StockDetail";
import { COL, COLUMNS, DEFAULT_COLS, type ColCtx } from "@/components/screener/columns";
import ListsMenu from "@/components/screener/ListsMenu";
import { Breadth, IndexStrip } from "@/components/screener/Market";
import Question from "@/components/screener/Question";
import RulesPanel from "@/components/screener/RulesPanel";
import StockList from "@/components/screener/StockList";
import StockTable, { type Sort } from "@/components/screener/StockTable";
import { Menu, Segment, Toast, field, quiet, type Note } from "@/components/screener/ui";
import { factsFor } from "@/lib/ask";
import { LIST_IDS, NO_LISTS, csvCell, download, isWatched, parseTickers, toggleWatch, useStored, type ListId, type Lists } from "@/lib/lists";
import { MARKETS, ticker, tvSymbol, type MarketId } from "@/lib/market";
import type { NetError } from "@/lib/net";
import { START, cleanSetup, isStart, matches, type Setup, type Val } from "@/lib/rules";
import { fetchClosesOn, fetchShapes, fetchStatus, loadSnapshot, runScan, type BreadthPoint, type Row, type Snapshot, type Status } from "@/lib/screener";

// Loaded when first opened: they bring the chart libraries.
const ChartGrid = dynamic(() => import("@/components/screener/ChartGrid"));
const Sectors = dynamic(() => import("@/components/screener/Sectors"));
const HealthPanel = dynamic(() => import("@/components/screener/HealthPanel"));
const MarketMap = dynamic(() => import("@/components/screener/MarketMap"));

const VIEWS = [["list", "Stocks"], ["table", "Numbers"], ["map", "Map"], ["charts", "Charts"], ["market", "Market"]] as const;
type View = (typeof VIEWS)[number][0];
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
  const [tab, setTab] = useState<View>("list");
  const [mode, setMode] = useState<"tech" | "fund">("tech");
  const [listView, setListView] = useState<ListId | null>(null);
  const [shared, setShared] = useState<{ name: string; symbols: string[] } | null>(null);
  const [panel, setPanel] = useState<"rules" | "health" | null>(null);
  const [focus, setFocus] = useState<string>();
  const [shapes, setShapes] = useState<Record<string, string>>({});
  const [checking, setChecking] = useState("");
  const [note, setNoteLine] = useState<Note | null>(null);
  const [look, setLook] = useState<string | null>(null); // the stock opened in place

  const [lists, setLists] = useStored<Lists>("fa:lists", NO_LISTS);
  const [saved, setSaved] = useStored<Record<string, Setup>>("fa:filters", {}, cleanSaved);
  const [notes, setNotes] = useStored<Record<string, string>>("fa:notes", {});
  const [picked, setPicked] = useStored<typeof DEFAULT_COLS>("fa:cols", DEFAULT_COLS);
  const [since, setSince] = useState("");
  const [past, setPast] = useState<Record<string, number> | null>(null);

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
    setLook(null);
    setShapes({});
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

  // The little drawings come after the list, so they never hold it up. Without them the list still works.
  const scan = snap?.meta.id;
  useEffect(() => {
    let live = true;
    if (scan) fetchShapes(market, scan).then((x) => live && setShapes(x)).catch(() => {});
    return () => {
      live = false;
    };
  }, [scan, market]);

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
  // The first stocks are the right answer only for the untouched table. Anything else waits for all of them.
  const untouched = isStart(setup) && !q && !listView && !shared && !since && sort === BY_STRENGTH && tab === "list";
  const waiting = !!snap?.partial && !untouched;
  const running = status?.status === "running";

  const toggleTile = (id: string, vals: Val[]) => {
    const on = { ...setup.on };
    if (JSON.stringify(on[id]) === JSON.stringify(vals)) delete on[id];
    else on[id] = vals;
    setSetup({ ...setup, on });
    setTab("list");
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
  const watch = (r: Row) => {
    const had = isWatched(lists, r.symbol);
    setLists(toggleWatch(lists, r.symbol, listEntry(r, snap!.meta.scanDate)));
    setNoteLine({ text: had ? `Stopped watching ${ticker(r.symbol)}` : `Watching ${ticker(r.symbol)}`, undo: had ? () => setLists(lists) : undefined });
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
    setTab("list");
  };

  const list = late.listView && lists[late.listView];
  const empty = (
    <div className="px-6 py-14 text-center text-sm">
      {list && !Object.keys(list.items).length ? (
        <>
          <p className="font-medium">{list.name} is empty</p>
          <p className="mt-1 text-muted">Press the star beside any stock to keep it here and see how it moves from that day.</p>
          <button onClick={() => setListView(null)} className="mt-4 rounded-full bg-paper text-bg font-semibold px-6 h-11">Show all stocks</button>
        </>
      ) : (
        <>
          <p className="font-medium">{late.q.trim() ? `No stock here matches “${late.q.trim()}”` : "No stock passes every filter"}</p>
          <p className="mt-1 text-muted">{Object.keys(late.setup.on).length ? "Take one filter off, or clear them all." : "Try a different sector, list or search."}</p>
          <button onClick={() => { setSetup({ ...START, on: {}, tf: setup.tf }); setQ(""); setListView(null); setShared(null); }} className="mt-4 rounded-full bg-paper text-bg font-semibold px-6 h-11">Clear filters and search</button>
        </>
      )}
    </div>
  );

  // Kept while its inputs stand still, so opening a menu or typing does not redraw it.
  const table = useMemo(
    () => <StockTable rows={rows} cols={cols} ctx={ctx} sort={late.sort} setSort={setSort} lists={lists} toggleList={toggleList} setNote={setNote} onOpen={setLook} open={look} tf={tf} empty={empty} />,
    // eslint-disable-next-line react-hooks/exhaustive-deps -- the handlers only read lists, notes and snap, which rows and ctx follow
    [rows, cols.join(), ctx, late.sort, lists, look, late.setup, tf],
  );

  const picks = look ? snap?.rows.find((r) => r.symbol === look) : undefined;
  const factKey = factsFor(late.setup, late.sort, 4, [...(late.listView ? ["added"] : []), ...(past ? ["gain"] : [])]).join();
  const facts = useMemo(() => factKey.split(","), [factKey]);
  const answers = <StockList rows={rows} facts={facts} ctx={ctx} shapes={shapes} lists={lists} onWatch={watch} toggleList={toggleList} open={look} setOpen={setLook} tf={tf} empty={empty} />;
  const openRules = (id?: string) => {
    setFocus(id);
    setPanel("rules");
  };

  return (
    <main className="pb-16">
      {/* The question sits on the same butter as Tonight; the answers on paler paper, where small numbers read best. */}
      <header className="border-b border-ask-line bg-ask">
        <div className="mx-auto max-w-[1400px] px-5 pb-8 pt-6 sm:pt-10">
          <Question count={snap && !snap.partial ? passing.length : null} market={market} sectors={sectors} setup={setup} setSetup={setSetup} sort={sort} setSort={setSort} openRules={openRules}
            sortLabel={COL.get(sort.key)?.label(ctx) ?? "name"}
            setMarket={(m) => { setMarket(m); setSetup({ ...setup, sector: "", cap: setup.cap === "SME" ? "all" : setup.cap }); setShared(null); }} />
        </div>
      </header>

      <div className="mx-auto max-w-[1400px] space-y-5 px-5 pt-5">
        <div className="flex flex-wrap items-center gap-x-6 gap-y-3">
          <div role="group" aria-label="View" className="flex gap-4 sm:gap-6">
            {VIEWS.map(([v, text]) => <button key={v} aria-pressed={tab === v} onClick={() => setTab(v)} className={`h-10 text-[15px] sm:text-base ${tab === v ? "font-bold underline decoration-[3px] underline-offset-8" : "text-muted hover:text-paper"}`}>{text}</button>)}
          </div>
          {snap && (
            <div className="flex flex-wrap items-center gap-2 max-sm:w-full sm:ml-auto">
              <input value={q} onChange={(e) => setQ(e.target.value)} type="search" placeholder="Find in this list" aria-label="Search symbol or name" className={`${field} h-10 w-44 max-sm:min-w-0 max-sm:flex-1`} />
              <fieldset disabled={snap.partial} className="contents">
                <ListsMenu lists={lists} setLists={setLists} view={listView} setView={(v) => { setListView(v); setShared(null); }} all={snap.rows} onScreen={rows} asOf={snap.meta.scanDate} />
                <Menu label="More" wide end>
                  <div className="space-y-5 text-sm">
                    <section><h3 className="mb-2 font-semibold">Saved questions</h3><SetupsMenu saved={saved} setSaved={setSaved} setup={setup} apply={(s) => { setSetup(s); setTab((t) => (t === "market" ? "list" : t)); }} /></section>
                    <section className="space-y-2 border-t border-border pt-4">
                      <label className="flex items-center justify-between gap-3">Gain since a date
                        <span className="flex items-center gap-1"><input type="date" value={since} max={snap.meta.scanDate} onChange={(e) => setSince(e.target.value)} className={field} />{since && <button onClick={() => setSince("")} aria-label="Clear date" className="h-8 w-8">×</button>}</span>
                      </label>
                      <label className="flex items-center justify-between gap-3">Averages and RSI from<Segment label="Timeframe" value={tf} onChange={(t) => setSetup({ ...setup, tf: t })} options={[["D", "Days"], ["W", "Weeks"]]} /></label>
                    </section>
                    <section className="flex flex-col items-start gap-1 border-t border-border pt-3">
                      <button onClick={() => setPanel("health")} className={act}>Check any stock or your holdings</button>
                      <button onClick={() => copy(`${location.origin}/screener#${new URLSearchParams({ setup: JSON.stringify(setup) })}`, "Link copied")} className={act}>Copy a link to this question</button>
                      <button onClick={() => copy(rows.map(tvSymbol).join(","), "Tickers copied")} title="Comma-separated EXCHANGE:SYMBOL list, pastes into a TradingView watchlist" className={act}>Copy tickers for TradingView</button>
                      <button onClick={exportCsv} className={act}>Download for Excel</button>
                      {/* ponytail: scans run nightly on the public site; the button only shows in local dev */}
                      {process.env.NODE_ENV === "development" && <button onClick={async () => { await runScan(market); setStatus({ status: "running", message: "Starting…" }); }} disabled={running} className={act}>Run a scan now</button>}
                    </section>
                  </div>
                </Menu>
              </fieldset>
            </div>
          )}
        </div>

        {status && status.status !== "idle" && <p role="status" className={`text-sm ${status.status === "error" ? "text-danger" : "text-muted"}`}>{running ? status.message : `Last run failed: ${status.message}`}</p>}
        {err && !snap && (
          <div role="alert" className="py-14 text-center">
            <p className="font-display text-3xl font-extrabold tracking-tight">{err.status === 404 ? `No ${MARKETS[market].label} scan has finished yet.` : "We couldn't load the stocks."}</p>
            <p className="mt-3 text-muted">{err.status === 404 ? "The first one downloads 5 years of prices and can take an hour." : `Your lists, notes and filters are safe. ${err.message}`}</p>
            <button onClick={() => { setErr(null); load(market); }} className="mt-5 h-11 rounded-full bg-paper px-6 font-semibold text-bg">Try again</button>
          </div>
        )}
        {err && snap?.partial && (
          <p role="alert" className="rounded-lg bg-panel px-4 py-3 text-sm">
            Only the strongest {snap.rows.length} stocks have loaded. <span className="text-muted">{err.message}</span>{" "}
            <button onClick={() => { setErr(null); load(market); }} className="font-semibold underline underline-offset-4">Load the rest</button>
          </p>
        )}
        {!snap && !err && <Loading />}
        {listView && <p className="text-sm">Showing <b>{lists[listView].name}</b>. <button onClick={() => setListView(null)} className="font-semibold underline underline-offset-4">Show all stocks</button></p>}
        {shared && snap && !snap.partial && (
          <div className="flex flex-wrap items-center gap-3 rounded-lg bg-panel px-4 py-3 text-sm">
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
        <Toast note={note} close={() => setNoteLine(null)} />

        {snap && (
          <>
            {tab === "table" && (
              <div className="flex flex-wrap items-center gap-3">
                <Segment label="Columns" value={mode} onChange={setMode} options={[["tech", "Price and trend"], ["fund", "Company"]]} />
                <Menu label="Choose numbers" wide><ColumnsMenu ctx={ctx} picked={picked[mode]} set={(k) => setPicked({ ...picked, [mode]: k })} reset={() => setPicked({ ...picked, [mode]: DEFAULT_COLS[mode] })} /></Menu>
              </div>
            )}
            <div className={`transition-opacity ${late !== now ? "opacity-60" : ""}`}>
              {waiting ? <p className="py-16 text-center text-muted">Loading all {snap.meta.total.toLocaleString()} stocks…</p>
                : tab === "market" ? (
                  <div className="space-y-8">
                    {!!snap.meta.indices?.length && <IndexStrip indices={snap.meta.indices} />}
                    {breadth.length > 0 && <Breadth points={breadth} cap={setup.cap} setCap={(cap) => setSetup({ ...setup, cap })} on={setup.on} toggle={toggleTile} />}
                    <Sectors market={market} rows={rows} indices={snap.meta.indices} flow={snap.meta.sectorFlow} onPick={pickSector} />
                  </div>
                ) : tab === "map" ? (
                  <>
                    <MarketMap rows={rows} market={market} onOpen={setLook} onSector={(sector) => setSetup({ ...setup, sector: setup.sector === sector ? "" : sector })} />
                    {picks && <section className="mt-6 border-t border-border pt-5"><h2 className="font-display text-2xl font-bold">{picks.name ?? ticker(picks.symbol)}</h2><StockDetail key={picks.symbol} r={picks} lists={lists} toggleList={toggleList} tf={tf} /></section>}
                  </>
                ) : tab === "charts" ? <ChartGrid rows={rows} tf={tf} setTf={(t) => setSetup({ ...setup, tf: t })} />
                : tab === "table" ? table : answers}
            </div>
            <p className="pt-4 text-xs text-muted">
              {`Scan of ${snap.meta.scanDate}, after the close: ${snap.meta.total.toLocaleString("en-IN")} stocks on ${MARKETS[market].universe}. `}
              Prices, results dates and ratios from Yahoo Finance{market === "IN" ? "; fund holdings from NSE filings" : ""}. Strength is the return against the {MARKETS[market].bench} over 5, 20 and 50 days, ranked 1 to 99
              across all stocks. Not investment advice.
            </p>
            <RulesPanel open={panel === "rules"} onClose={() => setPanel(null)} setup={setup} setSetup={setSetup} count={passing.length} market={market} focus={focus} />
            {panel === "health" && <HealthPanel open onClose={() => setPanel(null)} rows={snap.rows} symbol={checking} setSymbol={setChecking} lists={lists} />}
          </>
        )}
      </div>
    </main>
  );
}
const act = "py-1.5 text-left hover:underline underline-offset-4";

function Loading() {
  return (
    <div role="status" aria-label="Loading stocks">
      <p className="late absolute text-sm text-muted">Taking longer than usual. Still trying…</p>
      <div aria-hidden className="space-y-px pt-7">{Array.from({ length: 10 }, (_, i) => <div key={i} className="bone h-[4.4rem] rounded-sm" style={{ animationDelay: `${i * 80}ms` }} />)}</div>
    </div>
  );
}

function SetupsMenu({ saved, setSaved, setup, apply }: { saved: Record<string, Setup>; setSaved: (s: Record<string, Setup>) => void; setup: Setup; apply: (s: Setup) => void }) {
  const [name, setName] = useState("");
  return (
    <div className="space-y-2 text-sm">
      {Object.keys(saved).length === 0 && <p className="text-muted text-xs">Save this question under a name and ask it again any evening.</p>}
      {Object.entries(saved).map(([n, s]) => (
        <div key={n} className="flex items-center gap-2">
          <button onClick={() => apply(s)} className="flex-1 text-left truncate hover:text-brand">{n}</button>
          <span className="text-xs text-muted">{Object.keys(s.on).length} filters</span>
          <button aria-label={`Delete setup ${n}`} onClick={() => setSaved(Object.fromEntries(Object.entries(saved).filter(([k]) => k !== n)))} className="text-muted hover:text-danger px-1">×</button>
        </div>
      ))}
      <form className="flex gap-2 pt-2 border-t border-border" onSubmit={(e) => { e.preventDefault(); if (name.trim()) setSaved({ ...saved, [name.trim()]: setup }); setName(""); }}>
        <input value={name} onChange={(e) => setName(e.target.value)} maxLength={40} placeholder="Name this question" aria-label="Name this question" className={`${field} flex-1 min-w-0`} />
        <button className="bg-paper text-bg rounded-full px-4 font-semibold disabled:opacity-40" disabled={!name.trim()}>Save</button>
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

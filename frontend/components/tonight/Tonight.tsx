"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import Drawing from "./Drawing";
import { LIST_IDS, NO_LISTS, useStored, type Lists } from "@/lib/lists";
import { MARKETS, marketOf, price, ticker, type MarketId } from "@/lib/market";
import type { NetError } from "@/lib/net";
import { savePoster } from "@/lib/poster";
import { SAY, fetchTonight, sayDay, type Change, type ListKey, type TonightData } from "@/lib/tonight";

type Tab = ListKey | "mine";
const KEYS: ListKey[] = ["out", "up", "down"];
const FIRST = 8;

export default function Tonight() {
  const [market, setMarket] = useStored<MarketId>("fa:market", "IN", (x) => (x === "US" ? "US" : "IN"));
  const [data, setData] = useState<TonightData | null>(null);
  const [err, setErr] = useState<NetError | null>(null);
  const [tries, setTries] = useState(0);
  const [tab, setTab] = useState<Tab>("out");
  const [all, setAll] = useState(false);
  const [lists, setLists] = useStored<Lists>("fa:lists", NO_LISTS);
  const top = useRef<HTMLDivElement>(null);

  useEffect(() => {
    let live = true;
    setErr(null);
    setData(null);
    fetchTonight(market).then((d) => {
      if (!live) return;
      setData(d);
      setTab(KEYS.find((k) => d.counts[k]) ?? "out"); // never open on an empty list when another has something
      setAll(false);
    }).catch((e) => live && setErr(e));
    return () => {
      live = false;
    };
  }, [market, tries]);

  const watched = [...new Set(LIST_IDS.flatMap((id) => Object.keys(lists[id].items)))];
  const mine = data ? watched.filter((s) => data.changed[s]) : [];
  const now = tab === "mine" && !mine.length ? "out" : tab;

  const pick = (t: Tab) => {
    setTab(t);
    setAll(false);
    // On a phone the list is under the sentence. If it is out of view, bring it up.
    const y = top.current?.getBoundingClientRect().top ?? 0;
    if (y > innerHeight * 0.75 || y < 0) top.current?.scrollIntoView({ block: "start", behavior: "smooth" });
  };
  const watch = (c: Change) => {
    const on = LIST_IDS.filter((id) => c.symbol in lists[id].items);
    const next = { ...lists };
    for (const id of on.length ? on : (["A"] as const)) {
      const items = { ...lists[id].items };
      if (on.length) delete items[c.symbol];
      else items[c.symbol] = { at: data!.scanDate, px: c.close };
      next[id] = { ...lists[id], items };
    }
    setLists(next);
  };

  const line = (t: Tab, text: string, n: number) => (
    <button key={t} id={`tab-${t}`} aria-pressed={now === t} disabled={!n} onClick={() => pick(t)}
      className={`block text-left text-balance transition-opacity duration-300 ${now === t ? "" : "opacity-55 enabled:hover:opacity-100"}`}>
      {text}
    </button>
  );

  const save = data && now !== "mine" && data.counts[now] > 0 && (
    <button onClick={() => savePoster(data, now)} className="mt-3 py-1.5 text-sm font-semibold underline decoration-2 underline-offset-4">Save as a picture to share</button>
  );

  return (
    <main data-mood={now} className="min-h-[calc(100dvh-4rem)]">
      <div className="mx-auto grid max-w-[1400px] gap-x-16 gap-y-10 px-5 pb-20 pt-6 sm:pt-12 lg:grid-cols-[minmax(0,6fr)_minmax(0,5fr)]">
        <header className="lg:sticky lg:top-24 lg:self-start">
          <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-sm">
            <span className="font-medium">{data ? `${sayDay(data.scanDate)}, after the close` : "After the close"}</span>
            <div role="group" aria-label="Market" className="flex gap-3">
              {(Object.keys(MARKETS) as MarketId[]).map((m) => (
                <button key={m} aria-pressed={market === m} onClick={() => setMarket(m)} className={`min-h-8 px-1 ${market === m ? "font-bold underline decoration-2 underline-offset-4" : "text-muted hover:text-paper"}`}>{MARKETS[m].label}</button>
              ))}
            </div>
          </div>

          <h1 className="sr-only">What changed in the market tonight</h1>
          {data ? (
            <div role="group" aria-label="Choose a list" className="mt-4 space-y-1.5 font-display text-[clamp(2.35rem,10.5vw,3.6rem)] font-extrabold leading-[0.98] tracking-[-0.035em] sm:mt-8 lg:text-[clamp(3.2rem,5.4vw,5.4rem)]">
              {KEYS.filter((k) => k === "out" || data.trends).map((k) => line(k, SAY[k](data.counts[k]), data.counts[k]))}
              {mine.length > 0 && line("mine", `${mine.length} of yours ${mine.length === 1 ? "has" : "have"} news.`, mine.length)}
            </div>
          ) : err ? (
            <div role="alert" className="mt-8 max-w-md">
              <p className="font-display text-4xl font-extrabold leading-none tracking-tight">{err.status === 404 ? "The first scan isn't done yet." : "Tonight's list didn't load."}</p>
              <p className="mt-4">{err.status === 404 ? "It downloads five years of prices, which can take an hour." : err.message}</p>
              <button onClick={() => setTries(tries + 1)} className="mt-5 rounded-full bg-paper px-6 py-3 font-semibold text-bg">Try again</button>
            </div>
          ) : (
            <div role="status" aria-label="Loading tonight's changes" className="mt-4 space-y-3 sm:mt-8">
              {["w-[85%]", "w-[70%]", "w-[78%]"].map((w) => <div key={w} aria-hidden className={`bone h-10 rounded-lg sm:h-16 ${w}`} />)}
              <p className="late text-sm">Taking longer than usual. Still trying…</p>
            </div>
          )}
          {data && (
            <div className="mt-6 max-lg:hidden">
              <p className="max-w-md text-[15px] leading-relaxed">{ABOUT[now]}</p>
              {save}
            </div>
          )}
        </header>

        <section ref={top} aria-labelledby={`tab-${now}`} aria-live="polite" className="min-w-0 scroll-mt-20">
          {data && <p className="mb-6 text-[15px] leading-relaxed lg:hidden">{ABOUT[now]}</p>}
          {data && (now === "mine"
            ? <Mine symbols={mine} data={data} />
            : <Stocks key={market + now} stocks={data.lists[now]} count={data.counts[now]} all={all} showAll={() => setAll(true)} watched={watched} watch={watch} />)}
          <div className="mt-10 lg:hidden">{save}</div>
          {data && <Foot market={market} />}
        </section>
      </div>
    </main>
  );
}

const KIND = {
  ceiling: () => "Price over 90 sessions. The pale part is above the ceiling.",
  average: () => "Price over 90 sessions. The pale part is above its 150-day average.",
  strength: (bench: string) => `Price against the ${bench} over 90 sessions. The pale part is ahead of it.`,
};
const ABOUT: Record<Tab, string> = {
  out: "Each closed above a price it could not pass for 40 sessions, on at least 1.5 times its usual volume.",
  up: "Each now passes all seven uptrend rules. Yesterday at least one was missing.",
  down: "Each passed all seven uptrend rules yesterday. Today at least one broke.",
  mine: "Stocks on your watchlists where something happened today.",
};

function Stocks({ stocks, count, all, showAll, watched, watch }: { stocks: Change[]; count: number; all: boolean; showAll: () => void; watched: string[]; watch: (c: Change) => void }) {
  const shown = all ? stocks : stocks.slice(0, FIRST);
  return (
    <>
      <ol className="space-y-11">
        {shown.map((c, i) => {
          const on = watched.includes(c.symbol);
          return (
            <li key={c.symbol} className="enter" style={{ animationDelay: `${Math.min(i, 6) * 50}ms` }}>
              <Link href={`/stock/${encodeURIComponent(c.symbol)}`} className="group block">
                <div className="flex items-baseline justify-between gap-4">
                  <h2 className="min-w-0 truncate font-display text-2xl font-bold tracking-tight underline-offset-4 group-hover:underline">{c.name ? short(c.name) : ticker(c.symbol)}</h2>
                  <span className="shrink-0 text-lg font-semibold tabular-nums">{price(c.symbol, c.close)}</span>
                </div>
                <div className="mt-0.5 flex justify-between gap-4 text-sm">
                  <span className="truncate text-muted">{ticker(c.symbol)}{c.sector ? `, ${c.sector}` : ""}</span>
                  {c.chg1d != null && <span className="shrink-0 font-semibold tabular-nums">{c.chg1d > 0 ? "+" : c.chg1d < 0 ? "−" : ""}{Math.abs(c.chg1d).toFixed(1)}% today</span>}
                </div>
                {c.drawn && (
                  <>
                    <Drawing c={c.drawn} className="mt-4 h-24 sm:h-28" />
                    <p className="mt-1.5 text-xs text-muted">{KIND[c.drawn.kind](MARKETS[marketOf(c.symbol)].bench)}</p>
                  </>
                )}
              </Link>
              <div className="mt-2.5 flex items-start justify-between gap-4">
                <p className="text-[15px] leading-snug">{c.line}</p>
                <button aria-pressed={on} onClick={() => watch(c)} className={`-mt-1.5 shrink-0 rounded-full border border-paper px-3.5 py-1.5 text-sm font-semibold transition-colors ${on ? "bg-paper text-bg" : "hover:bg-paper hover:text-bg"}`}>
                  {on ? "Watching" : "Watch"}
                </button>
              </div>
            </li>
          );
        })}
      </ol>
      {!all && count > FIRST && <button onClick={showAll} className="mt-10 w-full rounded-full bg-paper py-3.5 font-semibold text-bg">Show {stocks.length < count ? `the strongest ${stocks.length}` : `all ${count}`}</button>}
      {all && stocks.length < count && <p className="mt-8 text-sm">These are the strongest {stocks.length} of {count}.</p>}
    </>
  );
}

const short = (name: string) => name.replace(/[,.]?\s+(limited|ltd|inc|incorporated|corp|corporation|plc|company|co)\.?$/i, "").replace(/,$/, "");

function Mine({ symbols, data }: { symbols: string[]; data: TonightData }) {
  return (
    <ul className="space-y-7">
      {symbols.map((s) => (
        <li key={s}>
          <Link href={`/stock/${encodeURIComponent(s)}`} className="font-display text-2xl font-bold tracking-tight underline-offset-4 hover:underline">{ticker(s)}</Link>
          {data.changed[s].map((t) => <p key={t} className="mt-1 text-[15px] leading-snug">{t}</p>)}
        </li>
      ))}
    </ul>
  );
}

function Foot({ market }: { market: MarketId }) {
  return (
    <footer className="mt-16 space-y-6 text-sm">
      <Link href="/screener" className="block font-display text-xl font-bold underline decoration-2 underline-offset-4">Search every stock yourself</Link>
      <details>
        <summary className="cursor-pointer py-1.5 font-semibold">The exact rules</summary>
        <div className="mt-3 space-y-3 leading-relaxed">
          <p><b>Broke out:</b> closed above the highest price of a 40-session stretch that ended two weeks ago, for the first time, with volume at least 1.5 times its 20-day average.</p>
          <p><b>Uptrend:</b> all seven hold. Price is above its 150-day average. That average is rising. The 50-day average is above the 200-day. The 200-day is rising. Price is above its 50-week average. The last 13 weeks made a higher high and a higher low. It beat the {MARKETS[market].bench} over 50 days.</p>
          <p><b>Left out:</b> stocks that traded under {market === "US" ? "$5 million" : "₹5 crore"} today, because they are hard to buy or sell. On your watchlists you hear about them anyway.</p>
        </div>
      </details>
      <nav aria-label="More" className="flex flex-wrap gap-x-5 gap-y-1">
        {[["/about", "About"], ["/ideas", "Ideas"], ["/algo", "Algo"]].map(([h, t]) => <Link key={h} href={h} className="py-1.5 underline underline-offset-4">{t}</Link>)}
      </nav>
      <p className="text-muted">End-of-day prices. These are facts about price and volume, not advice to buy or sell.</p>
    </footer>
  );
}

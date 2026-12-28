"use client";

import { useState } from "react";
import { LIST_IDS, parseTickers, type ListId, type Lists } from "@/lib/lists";
import { resolve } from "@/lib/market";
import type { Row } from "@/lib/screener";
import { newCode, pull, push, syncCode } from "@/lib/sync";
import { Menu, field, pct, quiet, tone } from "./ui";

/** Three named watchlists: view, rename, share, fill, import, clear. */
export default function ListsMenu({ lists, setLists, view, setView, all, onScreen, asOf }: {
  lists: Lists; setLists: (l: Lists) => void; view: ListId | null; setView: (v: ListId | null) => void; all: Row[]; onScreen: Row[]; asOf: string;
}) {
  const [target, setTarget] = useState<ListId>("A");
  const [text, setText] = useState("");
  const [msg, setMsg] = useState("");
  const [sure, setSure] = useState<ListId | null>(null);
  const by = new Map(all.map((r) => [r.symbol, r]));

  const put = (id: ListId, patch: Partial<Lists[ListId]>) => setLists({ ...lists, [id]: { ...lists[id], ...patch } });
  const add = (rows: Row[]) => {
    const fresh = rows.filter((r) => !(r.symbol in lists[target].items));
    put(target, { items: { ...lists[target].items, ...Object.fromEntries(fresh.map((r) => [r.symbol, { at: asOf, px: r.currentClose }])) } });
    return fresh.length;
  };
  const gain = (id: ListId) => {
    const g = Object.entries(lists[id].items).flatMap(([s, e]) => (by.has(s) && e.px ? [(by.get(s)!.currentClose / e.px - 1) * 100] : []));
    return g.length ? g.reduce((a, b) => a + b, 0) / g.length : null;
  };
  async function share(id: ListId) {
    const q = new URLSearchParams({ list: lists[id].name, s: Object.keys(lists[id].items).join(",") });
    await navigator.clipboard.writeText(`${location.origin}/screener#${q}`);
    setMsg(`Link to ${lists[id].name} copied`);
  }

  return (
    <Menu wide end label={`★ ${view ? lists[view].name : "Watchlists"}`}>
      <div className="space-y-3 text-sm">
        {LIST_IDS.map((id) => {
          const count = Object.keys(lists[id].items).length, g = gain(id);
          return (
            <div key={id} className="border-b border-border pb-3">
              <div className="flex items-center gap-2">
                <span className="w-5 h-5 grid place-items-center rounded text-[11px] border border-border text-muted">{id}</span>
                <input key={lists[id].name} defaultValue={lists[id].name} maxLength={40} aria-label={`Name of list ${id}`} onBlur={(e) => put(id, { name: e.target.value.trim() || `Watchlist ${id}` })}
                  className="bg-transparent flex-1 min-w-0 py-1 text-base sm:text-sm outline-none border-b border-transparent hover:border-border focus:border-brand" />
                <span className="text-xs text-muted tabular-nums">{count}</span>
                {g != null && <span title="Average move since each stock was added" className={`text-xs tabular-nums ${tone(g)}`}>{pct(g)}%</span>}
              </div>
              <div className="flex gap-4 mt-1.5 ml-7 text-xs">
                <button disabled={!count} onClick={() => setView(view === id ? null : id)} className="text-muted hover:text-brand disabled:opacity-40">{view === id ? "Show all stocks" : "View"}</button>
                <button disabled={!count} onClick={() => share(id)} className="text-muted hover:text-brand disabled:opacity-40">Copy link</button>
                <button disabled={!count} onBlur={() => setSure(null)} onClick={() => { if (sure !== id) return setSure(id); put(id, { items: {} }); setSure(null); if (view === id) setView(null); }}
                  className={`disabled:opacity-40 ${sure === id ? "text-danger font-medium" : "text-muted hover:text-danger"}`}>
                  {sure === id ? `Remove all ${count}?` : "Clear"}
                </button>
              </div>
            </div>
          );
        })}
        <div className="space-y-2">
          <label className="flex items-center gap-2 text-xs text-muted">Add to
            <select value={target} onChange={(e) => setTarget(e.target.value as ListId)} className={`${field} text-paper`}>{LIST_IDS.map((id) => <option key={id} value={id}>{lists[id].name}</option>)}</select>
          </label>
          <button onClick={() => setMsg(`Added ${add(onScreen)} stocks`)} className={quiet}>All {onScreen.length} stocks on screen</button>
          <textarea value={text} onChange={(e) => setText(e.target.value)} rows={2} placeholder="Or paste tickers: TCS, INFY, AAPL" aria-label="Tickers to import" className={`${field} w-full`} />
          <button disabled={!text.trim()} className={`${quiet} disabled:opacity-40`} onClick={() => {
            const want = parseTickers(text), known = want.flatMap((s) => by.get(resolve(s, by) ?? "") ?? []);
            const n = add(known), miss = want.filter((s) => !resolve(s, by));
            setMsg(`Added ${n}${miss.length ? `. Not in this market: ${miss.slice(0, 8).join(", ")}${miss.length > 8 ? "…" : ""}` : ""}`);
            setText("");
          }}>Import tickers</button>
          <p className="text-xs text-muted" role="status">{msg}</p>
        </div>
        <Sync />
      </div>
    </Menu>
  );
}

/** Lists, notes and setups on more than one device, without an account. */
function Sync() {
  const [code, setCode] = useState(syncCode);
  const [typed, setTyped] = useState("");
  const [msg, setMsg] = useState("");
  const run = (f: () => Promise<string>) => f().then(setMsg).catch((e) => setMsg((e as Error).message));
  return (
    <details className="border-t border-border pt-3 text-xs text-muted">
      <summary className="cursor-pointer hover:text-brand">{code ? "Synced across your devices" : "Use on another device"}</summary>
      <div className="mt-2 space-y-2">
        {code ? (
          <>
            <p>Enter this code on your other device. Anyone who has it can see and change your lists.</p>
            <code className="block break-all bg-bg border border-border rounded p-2 text-paper select-all">{code}</code>
            <button className="hover:text-danger" onClick={() => { syncCode(null); setCode(""); }}>Stop syncing here</button>
          </>
        ) : (
          <>
            <button className="text-brand" onClick={() => run(async () => { const c = newCode(); syncCode(c); try { await push(); } catch (e) { syncCode(null); throw e; } setCode(c); return ""; })}>Create a sync code</button>
            <form className="flex gap-2" onSubmit={(e) => { e.preventDefault(); run(async () => { syncCode(typed.trim()); if (!(await pull().catch((e) => { syncCode(null); throw e; }))) { syncCode(null); throw new Error("No lists found for that code"); } setCode(typed.trim()); return "Lists loaded"; }); }}>
              <input value={typed} onChange={(e) => setTyped(e.target.value)} placeholder="or paste a code" aria-label="Sync code" className={`${field} flex-1 min-w-0 text-paper`} />
              <button disabled={typed.trim().length < 20} className="disabled:opacity-40 hover:text-brand">Load</button>
            </form>
            <p>Loading a code replaces the lists, notes and setups in this browser.</p>
          </>
        )}
        <p role="status">{msg}</p>
      </div>
    </details>
  );
}

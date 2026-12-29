"use client";

import { useEffect, useState } from "react";
import { EMPTY, GROUPS, RULES, defaults, type Setup, type Val } from "@/lib/rules";
import type { MarketId } from "@/lib/market";
import { Dialog, field } from "./ui";

/** Every rule with its thresholds. Changes apply as you make them, so the count stays live. */
export default function RulesPanel({ open, onClose, setup, setSetup, count, market, focus }: {
  open: boolean; onClose: () => void; setup: Setup; setSetup: (s: Setup) => void; count: number; market: MarketId; focus?: string;
}) {
  const set = (id: string, vals: Val[] | null) => {
    const on = { ...setup.on };
    if (vals) on[id] = vals;
    else delete on[id];
    setSetup({ ...setup, on });
  };
  const [find, setFind] = useState("");
  useEffect(() => {
    setFind("");
    if (open && focus) requestAnimationFrame(() => document.getElementById(`rule-${focus}`)?.scrollIntoView({ block: "center" }));
  }, [open, focus]);
  const need = find.trim().toLowerCase();
  const fits = (r: (typeof RULES)[number]) => (!r.only || r.only === market) && (!need || `${r.label(defaults(r.id))} ${r.hint} ${r.group}`.toLowerCase().includes(need));
  return (
    <Dialog open={open} onClose={onClose} title="Filters" side>
      <div className="px-5 pt-4"><input type="search" value={find} onChange={(e) => setFind(e.target.value)} placeholder="Find a filter: volume, debt, results…" aria-label="Find a filter" className={`${field} h-11 w-full`} /></div>
      <div className="flex-1 overflow-y-auto overscroll-contain px-5 py-4 space-y-7">
        {!RULES.some(fits) && <p className="py-8 text-center text-muted">No filter matches “{find.trim()}”.</p>}
        {GROUPS.filter((g) => RULES.some((r) => r.group === g && fits(r))).map((g) => (
          <section key={g}>
            <h3 className="font-display text-lg font-bold mb-1">{g}</h3>
            {RULES.filter((r) => r.group === g && fits(r)).map((r) => {
              const vals = setup.on[r.id];
              const shown = vals ?? defaults(r.id);
              return (
                <div key={r.id} id={`rule-${r.id}`} className="py-3 border-b border-border flex flex-wrap gap-x-4 gap-y-2 items-start">
                  <label className="flex gap-3 flex-1 min-w-[14rem] cursor-pointer">
                    <input type="checkbox" checked={!!vals} onChange={(e) => set(r.id, e.target.checked ? shown : null)} className="mt-1 accent-[rgb(var(--brand))]" />
                    <span>
                      <span className="text-sm font-medium">{r.label(shown)}</span>
                      <span className="block text-xs text-muted">{r.hint}</span>
                    </span>
                  </label>
                  {r.params.length > 0 && (
                    <div className="flex gap-2 ml-7 sm:ml-0">
                      {r.params.map((p, i) => {
                        const put = (v: Val) => set(r.id, shown.map((x, j) => (j === i ? v : x)));
                        return (
                          <label key={p.label} className="text-[11px] text-muted">
                            {p.label}
                            {p.options ? (
                              <select value={String(shown[i])} onChange={(e) => put(e.target.value)} className={`${field} block text-paper`}>
                                {p.options.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
                              </select>
                            ) : (
                              <input type="number" step="any" value={shown[i] ?? ""} placeholder="any" onChange={(e) => put(e.target.value === "" ? null : Number(e.target.value))} className={`${field} block w-20 text-paper`} />
                            )}
                          </label>
                        );
                      })}
                    </div>
                  )}
                </div>
              );
            })}
          </section>
        ))}
      </div>
      <div className="flex items-center gap-4 px-5 py-3 border-t border-border shrink-0">
        <button onClick={() => setSetup({ ...EMPTY, tf: setup.tf })} className="text-sm text-muted hover:text-paper">Reset</button>
        <span className="text-sm text-muted" aria-live="polite">{count} stocks match</span>
        <button onClick={onClose} className="ml-auto h-11 rounded-full bg-paper px-6 font-semibold text-bg">Show matches</button>
      </div>
    </Dialog>
  );
}

"use client";

import { useEffect, useMemo, useState } from "react";
import { CartesianGrid, Line, LineChart, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { MARKETS, ticker, type MarketId } from "@/lib/market";
import { fetchIndexHistory, type IndexHistory, type IndexRow, type Row, type SectorFlow } from "@/lib/screener";
import { useFit } from "./fit";
import { EmaChips, RsHistory, Segment, crossText, pct, tone } from "./ui";

const TABS = [["rank", "Ranking"], ["indices", "Indices"], ["net", "Buying vs selling"], ["rel", "Turnover"], ["funds", "Fund holdings"], ["rs", "Strength"]] as const;
type Tab = (typeof TABS)[number][0];

const avg = (xs: (number | null | undefined)[]) => {
  const v = xs.filter((x): x is number => x != null);
  return v.length ? v.reduce((a, b) => a + b, 0) / v.length : null;
};
const last = (x: (number | null)[] | undefined, back = 1) => x?.[x.length - back] ?? null;

export default function Sectors({ market, rows, indices, flow, onPick }: {
  market: MarketId;
  rows: Row[]; indices: IndexRow[] | undefined; flow: SectorFlow | undefined; onPick: (sector: string) => void;
}) {
  const [tab, setTab] = useState<Tab>("rank");
  const groups = useMemo(() => {
    const by = new Map<string, Row[]>();
    rows.forEach((r) => r.sector && by.set(r.sector, [...(by.get(r.sector) ?? []), r]));
    return [...by.entries()];
  }, [rows]);
  const wait = <p className="p-6 text-center text-muted border border-border rounded">This arrives with the next daily scan.</p>;
  return (
    <div className="space-y-3">
      <Segment label="Sector view" value={tab} onChange={setTab} options={TABS.filter(([t]) => t !== "funds" || market === "IN")} />
      {tab === "rank" && <Ranking market={market} groups={groups} flow={flow} onPick={onPick} />}
      {tab === "indices" && (indices?.length ? <Indices key={market} market={market} rows={indices} /> : wait)}
      {tab === "net" && (flow ? <Heat flow={flow} field="net" onPick={onPick} /> : wait)}
      {tab === "rel" && (flow ? <Heat flow={flow} field="rel" onPick={onPick} /> : wait)}
      {tab === "funds" && (rows.some((r) => r.mfPct != null) ? <Funds groups={groups} onPick={onPick} /> : wait)}
      {tab === "rs" && <Strength groups={groups} onPick={onPick} />}
    </div>
  );
}

type Cell = { v: number | string | null; show?: React.ReactNode; cls?: string };
/** Small sortable table: first column is the sector, the rest are {value, display}. */
function Table({ head, rows, start, onPick }: { head: [string, string?][]; rows: { name: string; cells: Cell[] }[]; start: number; onPick: (s: string) => void }) {
  const [sort, setSort] = useState({ i: start, dir: -1 });
  const sorted = [...rows].sort((a, b) => {
    const x = a.cells[sort.i].v, y = b.cells[sort.i].v;
    return x == null ? 1 : y == null ? -1 : (x < y ? -1 : x > y ? 1 : 0) * sort.dir;
  });
  const { box, start: from, end, pager } = useFit(head.map(([h]) => (/Leaders|Most/.test(h) ? 270 : 40 + h.length * 6.5)), [130, 240]);
  if (!rows.length) return <div ref={box} className="p-6 text-center text-muted">No stocks match these filters.</div>;
  return (
    <div ref={box}>
      {pager}
      <table className="w-full text-sm tabular-nums">
        <thead className="text-muted text-xs text-right">
          <tr>
            <th className="py-2 pr-3 text-left font-normal">Sector</th>
            {head.map(([h, hint], i) => i >= from && i < end && (
              <th key={h} title={hint} className="px-1.5 py-2 font-normal whitespace-nowrap sm:px-3" aria-sort={sort.i === i ? (sort.dir === 1 ? "ascending" : "descending") : undefined}>
                <button className="hover:text-paper" onClick={() => setSort({ i, dir: sort.i === i ? -sort.dir : -1 })}>{h}{sort.i === i ? (sort.dir === 1 ? " ↑" : " ↓") : ""}</button>
              </th>
            ))}
          </tr>
        </thead>
        <tbody className="text-right">
          {sorted.map((r) => (
            <tr key={r.name} className="group border-t border-border hover:bg-panel">
              <td className="py-2 pr-3 text-left"><button onClick={() => onPick(r.name)} className="font-medium hover:text-brand text-left">{r.name}</button></td>
              {r.cells.map((c, i) => i >= from && i < end && <td key={i} className={`px-1.5 py-2 sm:px-3 ${typeof c.v === "string" ? "" : "whitespace-nowrap"} ${c.cls ?? ""}`}>{c.show ?? c.v ?? "—"}</td>)}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

type Groups = [string, Row[]][];
const move = (v: number | null, d = 1): Cell => ({ v, show: pct(v, d), cls: tone(v) });
const names = (rs: Row[], by: (r: Row) => number, k = 3) => [...rs].sort((a, b) => by(b) - by(a)).slice(0, k).map((r) => ticker(r.symbol)).join(", ");

function Ranking({ market, groups, flow, onPick }: { market: MarketId; groups: Groups; flow?: SectorFlow; onPick: (s: string) => void }) {
  return (
    <Table onPick={onPick} start={5} head={[["Stocks"], ["1D %", "Average move"], ["1W %"], ["1M %"], [`Traded ${MARKETS[market].unit}`], ["RS", "Average strength rank"], ["Share chg", "Change today in the sector's share of all value traded, in points"], ["Above EMA 20"], ["Above EMA 200"], ["Stage 2"], ["Breakouts"], ["Leaders", "Highest strength rank"]]}
      rows={groups.map(([name, rs]) => {
        const f = flow?.sectors[name], a = last(f?.share), b = last(f?.share, 2), rank = avg(rs.map((r) => r.rsRankScore));
        const above = (k: "ema20" | "ema200") => (rs.filter((r) => r[k] != null && r.currentClose > r[k]!).length / rs.length) * 100;
        const traded = rs.reduce((s, r) => s + (r.turnoverCr ?? 0), 0);
        const lead = names(rs, (r) => r.rsRankScore ?? 0);
        return {
          name, cells: [
            { v: rs.length, cls: "text-muted" }, move(avg(rs.map((r) => r.chg1d))), move(avg(rs.map((r) => r.chg1w))), move(avg(rs.map((r) => r.chg1m))),
            { v: traded, show: traded ? Math.round(traded).toLocaleString(MARKETS[market].locale) : "—" }, { v: rank, show: rank?.toFixed(0), cls: "font-medium" },
            move(a != null && b != null ? a - b : null, 2),
            { v: above("ema20"), show: `${above("ema20").toFixed(0)}%` }, { v: above("ema200"), show: `${above("ema200").toFixed(0)}%` },
            { v: rs.filter((r) => r.stage2Pass).length }, { v: rs.filter((r) => r.breakoutPass).length }, { v: lead, show: <span className="text-muted">{lead}</span> },
          ],
        };
      })} />
  );
}

function Funds({ groups, onPick }: { groups: Groups; onPick: (s: string) => void }) {
  const date = groups.flatMap(([, rs]) => rs.map((r) => r.mfDate ?? "")).sort().at(-1);
  return (
    <div className="space-y-2">
      <Table onPick={onPick} start={2} head={[["Held / total", "Stocks with any fund holding"], ["Avg stake %"], ["Avg change", "Points since the quarter before"], ["Raised"], ["Cut"], ["≈ ₹ Cr bought", "Change in stake × market value. Approximate"], ["Most added"], ["Most cut"]]}
        rows={groups.map(([name, rs]) => {
          const k = rs.filter((r) => r.mfChg != null), up = k.filter((r) => r.mfChg! > 0), dn = k.filter((r) => r.mfChg! < 0);
          const held = rs.filter((r) => (r.mfPct ?? 0) > 0).length, stake = avg(rs.map((r) => r.mfPct));
          const cash = k.some((r) => r.mcapCr) ? k.reduce((s, r) => s + (r.mfChg! / 100) * (r.mcapCr ?? 0), 0) : null;
          const most = names(up, (r) => r.mfChg!), least = names(dn, (r) => -r.mfChg!);
          return {
            name, cells: [
              { v: held, show: `${held} / ${rs.length}`, cls: "text-muted" }, { v: stake, show: stake?.toFixed(1) }, move(avg(k.map((r) => r.mfChg)), 2),
              { v: up.length, cls: "text-accent" }, { v: dn.length, cls: "text-danger" }, { v: cash, show: cash == null ? "—" : `${cash > 0 ? "+" : ""}${Math.round(cash).toLocaleString("en-IN")}`, cls: tone(cash) },
              { v: most, show: <span className="text-muted">{most || "—"}</span> }, { v: least, show: <span className="text-muted">{least || "—"}</span> },
            ],
          };
        })} />
      <p className="text-xs text-muted">From each company&apos;s shareholding filing with NSE, published once a quarter. Latest quarter shown: {date}. Counts all mutual funds, index funds included.</p>
    </div>
  );
}

const HEAT = {
  net: { title: "Value traded in rising stocks minus falling stocks, as a share of both. +100% means every rupee went into stocks that rose.", scale: (v: number) => v, show: (v: number) => `${v > 0 ? "+" : ""}${(v * 100).toFixed(0)}` },
  rel: { title: "Value traded against the sector's own average over the 9 sessions before. 1.0 is a normal day.", scale: (v: number) => Math.max(-1, Math.min(1, v - 1)), show: (v: number) => v.toFixed(1) },
};
/** Sector by date. Colour runs out from a neutral middle and every cell prints its value, so it reads without colour. */
function Heat({ flow, field, onPick }: { flow: SectorFlow; field: "net" | "rel"; onPick: (s: string) => void }) {
  const h = HEAT[field], every = flow.dates.map((_, i) => flow.dates.length - 1 - i);
  const { box, start, end, pager } = useFit(every.map(() => 56), [190, 260], "days");
  const days = every.slice(start, end);
  const five = (s: string) => avg(flow.sectors[s][field].slice(-5));
  const order = Object.keys(flow.sectors).sort((a, b) => (five(b) ?? -9) - (five(a) ?? -9));
  return (
    <div className="space-y-2">
      <p className="text-sm text-muted">{h.title} Sorted by the last 5 sessions.</p>
      <div ref={box}>
        {pager}
        <table className="w-full text-xs tabular-nums border-separate border-spacing-0.5">
          <thead className="text-muted">
            <tr>
              <th className="text-left font-normal pr-2 py-1.5">Sector</th><th className="font-normal px-2">5-day</th>
              {days.map((i) => <th key={i} className="font-normal px-1 whitespace-nowrap">{flow.dates[i].slice(8)}/{flow.dates[i].slice(5, 7)}</th>)}
            </tr>
          </thead>
          <tbody>
            {order.map((s) => {
              const cell = (v: number | null, key: React.Key, when: string) => {
                const x = v == null ? 0 : h.scale(v);
                return (
                  <td key={key} title={v == null ? undefined : `${s}, ${when}: ${h.show(v)}${field === "net" ? "%" : "× normal"}`} className="text-center py-1.5 px-1 rounded-sm hover:outline hover:outline-1 hover:outline-paper"
                    style={{ background: x === 0 ? "rgb(var(--border) / 0.4)" : `rgb(var(--${x > 0 ? "accent" : "danger"}) / ${(Math.abs(x) * 0.55 + 0.03).toFixed(2)})` }}>
                    {v == null ? "—" : h.show(v)}
                  </td>
                );
              };
              return (
                <tr key={s}>
                  <th scope="row" className="text-left font-medium pr-2 leading-tight"><button onClick={() => onPick(s)} className="text-left hover:text-brand">{s}</button></th>
                  {cell(five(s), "5", "last 5 sessions")}
                  {days.map((i) => cell(flow.sectors[s][field][i], i, flow.dates[i]))}
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}

const AGO = [["2", "5 sessions ago"], ["1", "15 sessions ago"], ["0", "30 sessions ago"]] as const;
function Strength({ groups, onPick }: { groups: Groups; onPick: (s: string) => void }) {
  const [ago, setAgo] = useState<"0" | "1" | "2">("2");
  const data = groups.map(([name, rs]) => ({ name, now: avg(rs.map((r) => r.rsHist?.[3])), then: avg(rs.map((r) => r.rsHist?.[+ago])) }))
    .filter((d) => d.now != null).sort((a, b) => b.now! - a.now!);
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-4 text-xs text-muted">
        <Segment label="Compare with" value={ago} onChange={setAgo} options={AGO} />
        <span className="flex items-center gap-1.5"><i className="w-4 h-2 rounded-sm bg-brand inline-block" />Average strength rank today</span>
        <span className="flex items-center gap-1.5"><i className="w-0.5 h-3 bg-paper inline-block" />{AGO.find(([k]) => k === ago)![1]}</span>
      </div>
      <div className="border border-border rounded p-4 space-y-1.5">
        {data.map((d) => (
          <div key={d.name} title={`${d.name}: ${d.now!.toFixed(0)} today, ${d.then?.toFixed(0) ?? "—"} then`} className="grid grid-cols-[9rem_1fr_5.5rem] sm:grid-cols-[14rem_1fr_6rem] items-center gap-3 text-sm hover:bg-panel rounded">
            <button onClick={() => onPick(d.name)} className="text-left truncate hover:text-brand">{d.name}</button>
            <div className="relative h-3">
              <div className="absolute inset-y-0.5 left-0 bg-brand rounded-r" style={{ width: `${d.now}%` }} />
              {d.then != null && <div className="absolute inset-y-0 w-0.5 bg-paper ring-2 ring-bg" style={{ left: `${d.then}%` }} />}
            </div>
            <span className="tabular-nums text-right">{d.now!.toFixed(0)} <span className="text-muted">{pct(d.then == null ? null : d.now! - d.then, 0)}</span></span>
          </div>
        ))}
      </div>
    </div>
  );
}

const SLOTS = ["c1", "c2", "c3", "c4"];
const coloured = (v: number | null | undefined, d = 1) => <span className={tone(v)}>{pct(v, d)}</span>;
const COLS: [string, number, (r: IndexRow) => React.ReactNode][] = [
  ["Close", 96, (r) => r.currentClose.toLocaleString("en-IN")], ["1D %", 72, (r) => coloured(r.chg1d, 2)], ["1W %", 72, (r) => coloured(r.chg1w)], ["1M %", 72, (r) => coloured(r.chg1m)],
  ["From high %", 100, (r) => r.w52HighDist?.toFixed(1) ?? "—"], ["RSI", 60, (r) => <span className={r.rsiAboveMa ? "text-accent" : "text-muted"}>{r.rsi?.toFixed(0) ?? "—"}</span>],
  ["EMAs", 140, (r) => <EmaChips r={r} tf="D" />], ["10×20", 76, (r) => <span className={tone(r.crosses?.["10x20"])}>{crossText(r.crosses?.["10x20"] ?? null)}</span>],
  ["D-pivot", 80, (r) => r.dailyZone], ["W-pivot", 80, (r) => r.weeklyZone], ["Strength before and now", 190, (r) => <span className="text-muted"><RsHistory h={r.rsHist} /></span>],
];

function Indices({ market, rows }: { market: MarketId; rows: IndexRow[] }) {
  // A slot is a colour. Removing an index empties its slot, so the others keep their colours.
  const [picked, setPicked] = useState<(string | null)[]>(() => [...rows.slice(0, 4).map((r) => r.symbol), null, null, null, null].slice(0, 4));
  const [days, setDays] = useState<"90" | "180" | "365" | "1095">("180");
  const [hist, setHist] = useState<IndexHistory | null>(null);
  useEffect(() => {
    let live = true;
    fetchIndexHistory(+days, market).then((h) => live && setHist(h)).catch(() => {});
    return () => {
      live = false;
    };
  }, [days, market]);
  const toggle = (s: string) => {
    const i = picked.indexOf(s), free = picked.indexOf(null);
    if (i >= 0) setPicked(picked.map((x) => (x === s ? null : x)));
    else if (free >= 0) setPicked(picked.map((x, j) => (j === free ? s : x)));
  };
  const lines = picked.flatMap((s, slot) => {
    const x = hist?.series.find((h) => h.symbol === s);
    return x ? [{ ...x, slot }] : [];
  });
  const data = useMemo(() => {
    const base = lines.map((l) => l.closes.find((c) => c != null) ?? null);
    return hist?.dates.map((date, i) => ({ date, ...Object.fromEntries(lines.map((l, j) => [l.symbol, l.closes[i] != null && base[j] ? +((l.closes[i]! / base[j]! - 1) * 100).toFixed(2) : null])) })) ?? [];
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [hist, picked]);
  const full = !picked.includes(null);
  const { box, start, end, pager } = useFit(COLS.map(([, w]) => w), [150, 260]);
  const name = new Map(rows.map((r) => [r.symbol, r.name]));
  return (
    <div className="space-y-4">
      <section className="border border-border rounded p-4">
        <div className="flex flex-wrap items-center gap-x-5 gap-y-2 mb-3">
          <Segment label="Period" value={days} onChange={setDays} options={[["90", "3M"], ["180", "6M"], ["365", "1Y"], ["1095", "3Y"]]} />
          {lines.map((l) => (
            <button key={l.symbol} onClick={() => toggle(l.symbol)} title="Remove from chart" className="text-xs flex items-center gap-1.5 hover:line-through">
              <i className="w-4 h-0.5 inline-block" style={{ background: `rgb(var(--${SLOTS[l.slot]}))` }} />{l.name}
              <span className="text-muted tabular-nums">{pct(data.at(-1)?.[l.symbol as "date"] as unknown as number)}%</span>
            </button>
          ))}
          <span className="text-xs text-muted ml-auto">% change over the period. Compare up to 4.</span>
        </div>
        <div className="h-72">
          <ResponsiveContainer width="100%" height="100%">
            <LineChart data={data} margin={{ top: 6, right: 8, left: 0, bottom: 0 }}>
              <CartesianGrid stroke="rgb(var(--border))" vertical={false} />
              <ReferenceLine y={0} stroke="rgb(var(--muted))" />
              <XAxis dataKey="date" stroke="rgb(var(--border))" tick={{ fontSize: 11, fill: "rgb(var(--muted))" }} minTickGap={50} tickFormatter={(d: string) => new Date(d).toLocaleDateString("en-IN", { month: "short", year: "2-digit" })} />
              <YAxis stroke="rgb(var(--border))" tick={{ fontSize: 11, fill: "rgb(var(--muted))" }} width={44} tickFormatter={(v: number) => `${v}%`} />
              <Tooltip contentStyle={{ background: "rgb(var(--panel))", border: "1px solid rgb(var(--border))", borderRadius: 8, fontSize: 12 }} itemStyle={{ color: "rgb(var(--paper))" }} formatter={(v: number, k: string) => [`${pct(v)}%`, name.get(k) ?? k]} />
              {lines.map((l) => <Line key={l.symbol} dataKey={l.symbol} stroke={`rgb(var(--${SLOTS[l.slot]}))`} strokeWidth={2} dot={false} connectNulls isAnimationActive={false} />)}
            </LineChart>
          </ResponsiveContainer>
        </div>
      </section>
      <div ref={box}>
        {pager}
        <table className="w-full text-sm tabular-nums">
          <thead className="text-muted text-xs text-right">
            <tr><th className="py-2 pr-3 text-left font-normal">Index</th>{COLS.slice(start, end).map(([h]) => <th key={h} className="px-1.5 font-normal whitespace-nowrap sm:px-3">{h}</th>)}</tr>
          </thead>
          <tbody className="text-right">
            {[...rows].sort((a, b) => (b.rsRankScore ?? 0) - (a.rsRankScore ?? 0)).map((r) => {
              const on = picked.includes(r.symbol);
              return (
                <tr key={r.symbol} className="border-t border-border hover:bg-panel">
                  <td className="py-2 pr-3 text-left">
                    <label className={`flex items-center gap-2 ${!on && full ? "text-muted" : "cursor-pointer"}`}>
                      <input type="checkbox" checked={on} disabled={!on && full} onChange={() => toggle(r.symbol)} aria-label={`Show ${r.name} on the chart`} />{r.name}
                    </label>
                  </td>
                  {COLS.slice(start, end).map(([h, , cell]) => <td key={h} className="px-1.5 whitespace-nowrap sm:px-3">{cell(r)}</td>)}
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}

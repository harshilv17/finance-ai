import { request, type NetError } from "./net";

/** Client for the owner-only algo endpoints. The passphrase stays in this tab's sessionStorage. */
export type Config = {
  strategy: "orb" | "vwap" | "prevday"; symbols: string[]; side: "both" | "long" | "short"; capital: number; risk_pct: number;
  max_loss_pct: number; max_positions: number; max_trades: number; target_r: number; range_minutes: 15 | 30 | 60;
  entry_until: string; square_off: string; slippage_pct: number;
};
export type Trade = {
  symbol: string; side: 1 | -1; qty: number; entry_at: string; entry: number; stop: number; target: number;
  exit_at: string; exit: number; reason: string; gross: number; costs: number; net: number;
};
export type Stats = {
  days: number; trades: number; net: number; netPct: number; gross: number; costs: number; winRate: number | null; avgWin: number | null;
  avgLoss: number | null; profitFactor: number | null; maxDrawdown: number; greenDays: number; redDays: number;
};
export type Backtest = { stats: Stats; days: { date: string; net: number; trades: number }[]; trades: Trade[]; symbols: string[]; missing: string[] };
export type LiveTrade = { id: number; symbol: string; side: 1 | -1; qty: number; state: string; stop: number; entry?: number; target?: number; exit?: number; net?: number; reason?: string; note?: string; at: string };
export type AlgoState = {
  config: Config; armedConfig: Config | null; strategies: Record<Config["strategy"], string>; defaultSymbols: string[];
  live: { enabled: boolean; login: boolean; armed: boolean; stopped: boolean; keys: boolean; maxOrderValue: number };
  liveTrades: LiveTrade[]; paper: { date: string; strategy: string; trades: Trade[]; stats: Stats }[];
};
export type Paper = { date: string; open: boolean; net: number; trades: Trade[] };

const KEY = "fa:algo-pass";
export const pass = { get: () => sessionStorage.getItem(KEY) ?? "", set: (v: string) => sessionStorage.setItem(KEY, v), clear: () => sessionStorage.removeItem(KEY) };

export async function algo<T>(path: string, method: "GET" | "POST" | "PUT" = "GET", body?: unknown): Promise<T> {
  const r = await request(`/api/algo${path}`, {
    ms: path === "/backtest" || path === "/paper/today" ? 90_000 : 15_000, // these two download prices first
    method, cache: "no-store", headers: { "X-Algo-Token": pass.get(), ...(body ? { "Content-Type": "application/json" } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  }).catch((e: NetError) => {
    if (path === "/stop") throw new Error("No answer from the server, so we don't know if the stop went through. Press it again, and check your positions in the Kite app.");
    if (path === "/arm") throw new Error("No answer from the server. Reload this page to see whether trading is armed before you try again.");
    throw e;
  });
  const d = await r.json().catch(() => ({}));
  if (!r.ok) {
    const detail = Array.isArray(d.detail) ? d.detail.map((x: { loc: string[]; msg: string }) => `${x.loc.at(-1)}: ${x.msg}`).join(". ") : d.detail;
    throw Object.assign(new Error(detail || `Request failed (${r.status})`), { status: r.status });
  }
  return d;
}

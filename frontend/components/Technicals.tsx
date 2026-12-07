"use client";

import type { Row } from "@/lib/screener";

const RULES: Record<string, string> = {
  priceAboveSma150: "Price > SMA 150",
  sma150Rising: "SMA 150 rising (1m)",
  ema50AboveEma200: "EMA 50 > EMA 200",
  ema200Rising: "EMA 200 rising (1m)",
  rsPositive: "Beating Nifty (50d)",
  weeklyHigherHighLow: "Weekly higher high & low",
  priceAboveWeeklyEma50: "Price > weekly EMA 50",
};

function Stat({ label, value, good }: { label: string; value: string; good?: boolean | null }) {
  return (
    <div className="bg-bg border border-border rounded p-3">
      <div className="text-xs text-neutral-500 uppercase tracking-wide">{label}</div>
      <div className={`text-base mt-1 font-medium ${good == null ? "" : good ? "text-accent" : "text-danger"}`}>{value}</div>
    </div>
  );
}

export default function Technicals({ t }: { t: Row }) {
  const p = t.dailyPivots;
  return (
    <div className="space-y-4">
      <div className="flex items-baseline justify-between">
        <div className="text-xs uppercase tracking-wide text-neutral-500">Technicals · screener scan {t.candleDate}</div>
        <a href="/screener" className="text-xs text-accent">Open screener →</a>
      </div>

      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
        <Stat label="RS tier vs Nifty" value={`${t.rsTier ?? "—"} · ${t.rsRankScore?.toFixed(0) ?? "—"} ${t.rsRankTrend === "up" ? "▲" : t.rsRankTrend === "down" ? "▼" : ""}`} good={t.rsTier ? t.rsTier <= "B" : null} />
        <Stat label="Stage 2" value={`${t.stage2Score}/7`} good={t.stage2Pass} />
        <Stat label="RSI 14 / MA" value={`${t.rsi ?? "—"} / ${t.rsiMa ?? "—"}`} good={t.rsiAboveMa} />
        <Stat label="EMA 20/50/200" value={t.emaAligned ? "Aligned ↑" : t.aboveEma200 ? "Above 200" : "Below 200"} good={t.emaAligned || t.aboveEma200} />
        <Stat label="EMA 10×20" value={`${t.emaCross} · ${t.emaCrossCandles}d`} good={t.emaCross === "bull"} />
        <Stat label="Volume vs 20d" value={`${t.volRatio?.toFixed(2) ?? "—"}×`} good={t.volRatio == null ? null : t.volRatio >= 1} />
        <Stat label="Accumulation" value={`${t.accumulationScore}/5`} good={t.accumulationPass} />
        <Stat
          label="Breakout"
          value={t.breakoutPass ? `+${t.breakoutGain}% over ${t.baseHigh}` : `Base high ${t.baseHigh ?? "—"}`}
          good={t.breakoutPass || null}
        />
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-sm">
        <div className="bg-bg border border-border rounded p-3">
          <div className="text-xs text-neutral-500 uppercase tracking-wide mb-2">Trend template</div>
          <ul className="space-y-1">
            {Object.entries(t.stage2Rules).map(([k, v]) => (
              <li key={k} className="flex justify-between">
                <span className="text-neutral-400">{RULES[k] ?? k}</span>
                <span className={v ? "text-accent" : "text-danger"}>{v ? "✓" : "✗"}</span>
              </li>
            ))}
          </ul>
        </div>
        <div className="bg-bg border border-border rounded p-3">
          <div className="text-xs text-neutral-500 uppercase tracking-wide mb-2">
            Daily pivots · zone {t.dailyZone}
          </div>
          <div className="grid grid-cols-5 text-center tabular-nums">
            {(["s2", "s1", "pp", "r1", "r2"] as const).map((k) => (
              <div key={k}>
                <div className="text-xs text-neutral-500 uppercase">{k}</div>
                <div>{p[k]}</div>
              </div>
            ))}
          </div>
          <div className="text-xs text-neutral-500 mt-3">
            RS vs Nifty: 5d {t.rs5 ?? "—"} · 20d {t.rs20 ?? "—"} · 50d {t.rs50 ?? "—"} pts · 52w-high dist {t.w52HighDist}%
          </div>
        </div>
      </div>
    </div>
  );
}

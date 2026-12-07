"use client";

import {
  Area,
  CartesianGrid,
  ComposedChart,
  Legend,
  Line,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import type { Chart } from "@/lib/screener";

const LINES = [
  { key: "ema20", color: "#6FA8DC" },
  { key: "ema50", color: "#F0A73A" },
  { key: "ema200", color: "#B28DD9" },
] as const;

export default function PriceChart({ chart }: { chart: Chart }) {
  const data = chart.dates.map((date, i) => ({
    date,
    close: chart.close[i],
    ema20: chart.ema20[i],
    ema50: chart.ema50[i],
    ema200: chart.ema200[i],
  }));
  const vals = data.flatMap((d) => [d.close, d.ema200]).filter((v): v is number => v != null);
  if (vals.length === 0) return <div className="text-muted">No price data.</div>;
  const min = Math.min(...vals);
  const max = Math.max(...vals);

  return (
    <div className="h-80 w-full">
      <ResponsiveContainer width="100%" height="100%">
        <ComposedChart data={data} margin={{ top: 10, right: 16, left: 0, bottom: 0 }}>
          <defs>
            <linearGradient id="px" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="#ECE9E3" stopOpacity={0.14} />
              <stop offset="100%" stopColor="#ECE9E3" stopOpacity={0} />
            </linearGradient>
          </defs>
          <CartesianGrid stroke="#2C2B29" vertical={false} />
          <XAxis dataKey="date" stroke="#8F8B84" tick={{ fontSize: 11 }} minTickGap={40} />
          <YAxis
            stroke="#8F8B84"
            tick={{ fontSize: 11 }}
            domain={[min * 0.97, max * 1.03]}
            tickFormatter={(v) => `₹${Math.round(v)}`}
            width={70}
          />
          <Tooltip
            contentStyle={{ background: "#1B1B1A", border: "1px solid #2C2B29", borderRadius: 8, color: "#ECE9E3" }}
            formatter={(v: number, name: string) => [`₹${v.toFixed(2)}`, name === "close" ? "Close" : name.toUpperCase()]}
          />
          <Area type="monotone" dataKey="close" stroke="#ECE9E3" strokeWidth={2} fill="url(#px)" />
          {LINES.map((l) => (
            <Line key={l.key} type="monotone" dataKey={l.key} stroke={l.color} strokeWidth={1.25} dot={false} connectNulls />
          ))}
          <Legend wrapperStyle={{ fontSize: 11 }} formatter={(v: string) => (v === "close" ? "Close" : v.toUpperCase())} />
        </ComposedChart>
      </ResponsiveContainer>
    </div>
  );
}

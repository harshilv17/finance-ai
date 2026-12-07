"use client";

import { motion } from "motion/react";
import type { BreadthPoint } from "@/lib/screener";
import Counter from "./Counter";

export default function Breadth({ point }: { point: BreadthPoint | null }) {
  if (!point) return null;
  const b = point.all;
  const items: [string, number | null][] = [
    ["above their 20-day average", b.pctAboveEma20],
    ["above their 200-day average", b.pctAboveEma200],
    ["with RSI above 60", b.pctRsiAbove60],
    ["within reach of a 52-week high", b.pctNear52wHigh],
  ];
  return (
    <section className="max-w-[1400px] mx-auto px-5 py-28">
      <p className="font-mono text-xs uppercase tracking-[0.2em] text-brand">Market breadth · {new Date(point.date).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" })}</p>
      <h2 className="font-display font-extrabold tracking-[-0.03em] text-[clamp(2.25rem,5vw,4.5rem)] leading-[0.95] mt-4 max-w-3xl">
        Is the whole market moving, or just a few names?
      </h2>
      <div className="mt-14 grid sm:grid-cols-2 lg:grid-cols-4 gap-5">
        {items.map(([label, v], i) => (
          <div key={label} className="rounded-2xl border border-border bg-panel/60 p-6">
            <div className="font-display text-6xl font-extrabold tracking-tight">
              <Counter value={v == null ? null : Math.round(v)} />
              <span className="text-3xl text-muted">%</span>
            </div>
            <p className="mt-2 text-muted">of stocks {label}</p>
            <div className="mt-6 h-1.5 rounded-full bg-border overflow-hidden">
              <motion.div
                className="h-full rounded-full bg-brand"
                initial={{ width: 0 }}
                whileInView={{ width: `${Math.max(0, Math.min(100, v ?? 0))}%` }}
                viewport={{ once: true }}
                transition={{ duration: 1.2, ease: [0.2, 0.8, 0.2, 1], delay: i * 0.12 }}
              />
            </div>
          </div>
        ))}
      </div>
    </section>
  );
}

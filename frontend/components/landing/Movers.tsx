"use client";

import Link from "next/link";
import { motion } from "motion/react";
import { fmtPct, type Stock } from "./data";

function Row({ items, dir }: { items: Stock[]; dir: 1 | -1 }) {
  const loop = [...items, ...items];
  return (
    <div className="overflow-hidden">
      <motion.div
        className="flex gap-4 w-max"
        animate={{ x: dir === 1 ? ["0%", "-50%"] : ["-50%", "0%"] }}
        transition={{ duration: 70, ease: "linear", repeat: Infinity }}
      >
        {loop.map((s, i) => (
          <Link
            key={`${s.symbol}-${i}`}
            href={`/stock/${s.symbol}`}
            className="flex items-baseline gap-4 rounded-xl border border-border bg-panel/60 px-5 py-3 hover:border-brand transition-colors"
          >
            <span className="font-display text-xl font-semibold">{s.symbol}</span>
            <span className={`font-mono text-sm ${(s.chg1d ?? 0) >= 0 ? "text-accent" : "text-danger"}`}>{fmtPct(s.chg1d)}</span>
            {s.close != null && <span className="font-mono text-sm text-muted">₹{s.close.toLocaleString("en-IN")}</span>}
          </Link>
        ))}
      </motion.div>
    </div>
  );
}

export default function Movers({ stocks }: { stocks: Stock[] }) {
  const ranked = stocks.filter((s) => s.chg1d != null).sort((a, b) => (b.chg1d ?? 0) - (a.chg1d ?? 0));
  if (ranked.length < 24) return null;
  return (
    <section className="py-24 space-y-5 border-y border-border/60">
      <div className="max-w-[1400px] mx-auto px-5 flex items-end justify-between mb-6">
        <h2 className="font-display font-bold tracking-tight text-3xl md:text-5xl leading-tight">
          Today&apos;s biggest moves
        </h2>
        <p className="font-mono text-xs text-muted hidden sm:block">Top and bottom 12 by 1-day change</p>
      </div>
      <Row items={ranked.slice(0, 12)} dir={1} />
      <Row items={ranked.slice(-12).reverse()} dir={-1} />
    </section>
  );
}

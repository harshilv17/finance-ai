"use client";

import { motion } from "motion/react";
import StockGrid from "./StockGrid";
import Counter from "./Counter";
import Magnetic from "./Magnetic";
import { PLACEHOLDER, type Summary } from "./data";

const ease = [0.2, 0.8, 0.2, 1] as const;

function Line({ children, delay }: { children: React.ReactNode; delay: number }) {
  return (
    <span className="block overflow-hidden pb-[0.08em]">
      <motion.span className="block" initial={{ y: "110%" }} animate={{ y: 0 }} transition={{ duration: 0.9, ease, delay }}>
        {children}
      </motion.span>
    </span>
  );
}

export default function Hero({ data, missing }: { data: Summary | null; missing: boolean }) {
  const date = data ? new Date(data.meta.scanDate).toLocaleDateString("en-IN", { day: "numeric", month: "short" }) : null;
  return (
    <section className="relative min-h-[calc(100vh-3.5rem)] grain overflow-hidden">
      <div className="pointer-events-none absolute -top-40 right-[-10%] h-[620px] w-[620px] rounded-full bg-brand/10 blur-[120px]" />
      <div className="max-w-[1400px] mx-auto px-5 pt-16 lg:pt-24 pb-16 grid lg:grid-cols-[1.3fr_1fr] gap-12 items-center">
        <div>
          <motion.p
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            transition={{ delay: 0.1 }}
            className="font-mono text-xs uppercase tracking-[0.2em] text-brand"
          >
            NSE · Nifty Total Market · {date ? `scanned after the close, ${date}` : missing ? "first scan in progress" : "loading tonight's scan"}
          </motion.p>
          <h1 className="font-display font-extrabold tracking-[-0.04em] leading-[0.92] text-[clamp(2.75rem,5.4vw,5.6rem)] mt-6">
            <Line delay={0.15}>
              <Counter value={data?.meta.total ?? null} /> stocks in.
            </Line>
            <Line delay={0.3}>
              <span className="text-brand">
                <Counter value={data?.meta.stage2Passed ?? null} />
              </span>{" "}
              worth a look.
            </Line>
          </h1>
          <motion.p
            initial={{ opacity: 0, y: 12 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ delay: 0.6, duration: 0.6, ease }}
            className="mt-8 max-w-xl text-lg text-muted leading-relaxed"
          >
            Every evening after the 3:30 PM close, Finance AI scans the whole market for trend, relative strength and
            breakouts. Filter the list, then get an AI research report on any stock.
          </motion.p>
          <motion.div
            initial={{ opacity: 0, y: 12 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ delay: 0.75, duration: 0.6, ease }}
            className="mt-10 flex flex-wrap gap-4"
          >
            <Magnetic href="/screener" className="inline-flex items-center gap-2 rounded-full bg-brand text-bg font-semibold px-7 py-3.5 text-base hover:bg-paper transition-colors">
              Open screener <span aria-hidden>→</span>
            </Magnetic>
            <Magnetic href="/ideas" className="inline-flex items-center rounded-full border border-border px-7 py-3.5 text-base hover:border-brand hover:text-brand transition-colors">
              Get today&apos;s ideas
            </Magnetic>
          </motion.div>
        </div>
        <motion.div
          initial={{ opacity: 0, rotateX: 18, y: 40 }}
          animate={{ opacity: 1, rotateX: 0, y: 0 }}
          transition={{ duration: 1.1, ease, delay: 0.2 }}
          style={{ transformPerspective: 1200 }}
          className="rounded-2xl border border-border bg-panel/70 p-4 sm:p-5 shadow-[0_40px_120px_-40px_rgba(255,178,36,0.25)]"
        >
          <div className="flex items-center justify-between font-mono text-[11px] text-muted mb-3">
            <span>{data ? `${data.stocks.length} stocks · 1-day change` : "750 stocks"}</span>
            <span className="flex items-center gap-2">
              <i className="h-2 w-2 rounded-sm bg-danger inline-block" /> down
              <i className="h-2 w-2 rounded-sm bg-accent inline-block ml-2" /> up
            </span>
          </div>
          <StockGrid stocks={data?.stocks ?? PLACEHOLDER} />
          <p className="font-mono text-[11px] text-muted mt-3">Grouped by sector. Hover a square to see the stock.</p>
        </motion.div>
      </div>
    </section>
  );
}

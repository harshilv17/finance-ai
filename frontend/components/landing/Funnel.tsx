"use client";

import Link from "next/link";
import { motion, useMotionValueEvent, useScroll, useTransform } from "motion/react";
import { useMemo, useRef, useState } from "react";
import StockGrid from "./StockGrid";
import Counter from "./Counter";
import { PLACEHOLDER, fmtPct, type Stock, type Summary } from "./data";

const STEPS: { label: string; rule: string; test: (s: Stock) => boolean }[] = [
  { label: "Every stock in the index", rule: "The full Nifty Total Market, from large caps to micro caps.", test: () => true },
  { label: "Above the 200-day average", rule: "Price sits above its 200-day exponential moving average.", test: (s) => s.above200 },
  { label: "Stage 2 uptrend", rule: "Passes all 7 rules of Minervini's trend template: averages stacked and rising, near highs, well off lows.", test: (s) => s.stage2 },
  { label: "Relative-strength leaders", rule: "Ranks in the top tier for strength against the Nifty 50.", test: (s) => s.rsTier === "A" },
  { label: "Breaking out", rule: "Cleared a recent base or a Darvas box top.", test: (s) => s.breakout },
];

export default function Funnel({ data }: { data: Summary | null }) {
  const ref = useRef<HTMLElement>(null);
  const { scrollYProgress } = useScroll({ target: ref, offset: ["start start", "end end"] });
  const [step, setStep] = useState(0);
  useMotionValueEvent(scrollYProgress, "change", (p) => setStep(Math.min(STEPS.length - 1, Math.floor(p * STEPS.length))));
  const bar = useTransform(scrollYProgress, [0, 1], ["0%", "100%"]);

  const stocks = data?.stocks ?? PLACEHOLDER;
  const counts = useMemo(
    () => STEPS.map((_, k) => stocks.filter((s) => STEPS.slice(0, k + 1).every((st) => st.test(s))).length),
    [stocks],
  );
  const keep = useMemo(() => (s: Stock) => STEPS.slice(0, step + 1).every((st) => st.test(s)), [step]);
  const survivors = step === STEPS.length - 1 ? stocks.filter(keep) : [];

  return (
    <section ref={ref} className="relative" style={{ height: `${STEPS.length * 90 + 60}vh` }}>
      <div className="sticky top-14 h-[calc(100vh-3.5rem)] flex items-center">
        <div className="max-w-[1400px] w-full mx-auto px-5 grid lg:grid-cols-[1fr_1.1fr] gap-10 lg:gap-16 items-center">
          <div>
            <p className="font-mono text-xs uppercase tracking-[0.2em] text-brand">How today&apos;s list is made</p>
            <div className="font-display font-extrabold tracking-[-0.04em] text-[clamp(3.5rem,10vw,9rem)] leading-none mt-4">
              <Counter value={data ? counts[step] : null} />
            </div>
            <p className="text-muted -mt-1">stocks still in</p>
            <ol className="mt-8 space-y-1">
              {STEPS.map((s, k) => (
                <li key={s.label} className={`relative pl-10 py-2 ${k === step ? "" : "hidden lg:block"}`}>
                  <span
                    className={`absolute left-0 top-2.5 font-mono text-xs transition-colors ${k <= step ? "text-brand" : "text-muted/50"}`}
                  >
                    {String(k + 1).padStart(2, "0")}
                  </span>
                  <div className={`font-display text-xl font-semibold transition-colors duration-300 ${k === step ? "text-paper" : k < step ? "text-muted" : "text-muted/40"}`}>
                    {s.label}
                    {data && k <= step && <span className="ml-3 font-mono text-sm text-muted">{counts[k]}</span>}
                  </div>
                  <motion.p
                    initial={false}
                    animate={{ height: k === step ? "auto" : 0, opacity: k === step ? 1 : 0 }}
                    className="overflow-hidden text-sm text-muted max-w-md"
                  >
                    {s.rule}
                  </motion.p>
                </li>
              ))}
            </ol>
            <div className="mt-6 h-px bg-border relative max-w-md">
              <motion.div className="absolute inset-y-0 left-0 bg-brand" style={{ width: bar }} />
            </div>
          </div>
          <div>
            <StockGrid stocks={stocks} keep={keep} />
            <div className="mt-5 min-h-[72px]">
              {step === STEPS.length - 1 && data && (
                <motion.div initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} className="flex flex-wrap gap-2">
                  {survivors.length === 0 && (
                    <p className="text-sm text-muted">Nothing passes every rule today. Loosen a filter in the screener to see more.</p>
                  )}
                  {survivors.slice(0, 18).map((s, i) => (
                    <motion.div key={s.symbol} initial={{ opacity: 0, scale: 0.8 }} animate={{ opacity: 1, scale: 1 }} transition={{ delay: i * 0.04 }}>
                      <Link href={`/stock/${s.symbol}`} className="inline-flex gap-2 rounded-full border border-border bg-panel px-3 py-1.5 font-mono text-xs hover:border-brand">
                        {s.symbol} <span className={(s.chg1d ?? 0) >= 0 ? "text-accent" : "text-danger"}>{fmtPct(s.chg1d)}</span>
                      </Link>
                    </motion.div>
                  ))}
                </motion.div>
              )}
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}

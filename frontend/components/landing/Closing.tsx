"use client";

import { motion, useScroll, useTransform } from "motion/react";
import { useRef } from "react";
import Magnetic from "./Magnetic";

export default function Closing() {
  const ref = useRef<HTMLElement>(null);
  const { scrollYProgress } = useScroll({ target: ref, offset: ["start end", "end end"] });
  const scale = useTransform(scrollYProgress, [0, 1], [0.82, 1]);
  const x = useTransform(scrollYProgress, [0, 1], ["-8%", "0%"]);
  return (
    <section ref={ref} className="relative overflow-hidden border-t border-border/60">
      <div className="max-w-[1400px] mx-auto px-5 pt-32 pb-16">
        <motion.h2
          style={{ scale, x }}
          className="origin-left font-display font-extrabold tracking-[-0.05em] leading-[0.88] text-[clamp(3rem,9vw,9rem)]"
        >
          The next scan runs at <span className="text-brand">4:30 PM.</span>
        </motion.h2>
        <div className="mt-12 flex flex-wrap items-center gap-6">
          <Magnetic href="/screener" className="inline-flex items-center gap-2 rounded-full bg-brand text-bg font-semibold px-8 py-4 text-lg hover:bg-paper transition-colors">
            Open screener <span aria-hidden>→</span>
          </Magnetic>
          <p className="text-muted max-w-sm">Weekdays, an hour after the NSE closes. Yesterday&apos;s list stays up until the new one is ready.</p>
        </div>
        <footer className="mt-32 pt-6 border-t border-border/60 flex flex-wrap gap-4 justify-between font-mono text-xs text-muted">
          <span>Finance AI · not investment advice</span>
          <span>End-of-day data. The AI can be wrong; check the numbers before you trade.</span>
        </footer>
      </div>
    </section>
  );
}

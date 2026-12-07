"use client";

import { motion } from "motion/react";
import { useRouter } from "next/navigation";
import { useState } from "react";

const TOOLS = [
  ["get_company_profile", "what the business does, its sector and size"],
  ["get_financial_statements", "revenue, margins, debt and cash flow"],
  ["get_peers", "valuation against its closest rivals"],
  ["get_technicals", "the stock's row from today's scan"],
  ["get_news", "recent headlines"],
  ["get_market_breadth", "how the wider market is doing"],
];

export default function Agent() {
  const router = useRouter();
  const [sym, setSym] = useState("");
  const go = (s: string) => s && router.push(`/stock/${s.trim().toUpperCase()}`);
  return (
    <section className="max-w-[1400px] mx-auto px-5 py-28 grid lg:grid-cols-2 gap-14 items-center">
      <div>
        <p className="font-mono text-xs uppercase tracking-[0.2em] text-brand">AI research agent</p>
        <h2 className="font-display font-extrabold tracking-[-0.03em] text-[clamp(2.25rem,5vw,4.5rem)] leading-[0.95] mt-4">
          Ask about any stock. Get a report, not a chatbot.
        </h2>
        <p className="mt-6 text-lg text-muted max-w-lg">
          The agent decides what it needs to know, fetches it, then writes a fundamental report with the numbers it found.
        </p>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            go(sym);
          }}
          className="mt-8 flex max-w-md rounded-full border border-border bg-panel p-1.5 focus-within:border-brand transition-colors"
        >
          <label htmlFor="sym" className="sr-only">NSE symbol</label>
          <input
            id="sym"
            value={sym}
            onChange={(e) => setSym(e.target.value)}
            placeholder="NSE symbol, e.g. RELIANCE"
            className="flex-1 bg-transparent px-4 font-mono text-sm uppercase outline-none placeholder:normal-case placeholder:text-muted/70"
          />
          <button className="rounded-full bg-brand text-bg font-semibold px-5 py-2.5 hover:bg-paper transition-colors">Research</button>
        </form>
        <div className="mt-4 flex gap-2 font-mono text-xs">
          {["TCS", "HDFCBANK", "TATAMOTORS"].map((s) => (
            <button key={s} onClick={() => go(s)} className="rounded-full border border-border px-3 py-1 text-muted hover:text-brand hover:border-brand">
              {s}
            </button>
          ))}
        </div>
      </div>
      <motion.div
        initial="hidden"
        whileInView="show"
        viewport={{ once: true, margin: "-120px" }}
        variants={{ show: { transition: { staggerChildren: 0.28 } } }}
        className="rounded-2xl border border-border bg-[#0A0817] p-6 font-mono text-[13px] shadow-[0_40px_120px_-50px_rgba(255,178,36,0.35)]"
      >
        <div className="flex gap-1.5 mb-5">
          <i className="h-3 w-3 rounded-full bg-danger/70" />
          <i className="h-3 w-3 rounded-full bg-brand/70" />
          <i className="h-3 w-3 rounded-full bg-accent/70" />
        </div>
        <motion.p variants={{ hidden: { opacity: 0 }, show: { opacity: 1 } }} className="text-paper">
          <span className="text-brand">❯</span> research RELIANCE
        </motion.p>
        <p className="text-muted mt-3 mb-2">tools the agent can call:</p>
        {TOOLS.map(([name, what]) => (
          <motion.div
            key={name}
            variants={{ hidden: { opacity: 0, x: -12 }, show: { opacity: 1, x: 0 } }}
            className="flex gap-3 py-1"
          >
            <span className="text-accent">✓</span>
            <span className="text-paper w-56 shrink-0">{name}</span>
            <span className="text-muted hidden sm:inline">{what}</span>
          </motion.div>
        ))}
        <motion.p variants={{ hidden: { opacity: 0 }, show: { opacity: 1 } }} className="mt-4 text-brand">
          writing report<motion.span animate={{ opacity: [1, 0, 1] }} transition={{ repeat: Infinity, duration: 1 }}>▍</motion.span>
        </motion.p>
      </motion.div>
    </section>
  );
}

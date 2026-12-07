"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { motion, useMotionValueEvent, useScroll } from "motion/react";
import { useState } from "react";

const LINKS = [
  ["/screener", "Screener"],
  ["/ideas", "Ideas"],
] as const;

export default function Nav() {
  const path = usePathname();
  const { scrollY } = useScroll();
  const [hidden, setHidden] = useState(false);
  useMotionValueEvent(scrollY, "change", (y) => setHidden(y > 120 && y > (scrollY.getPrevious() ?? 0)));

  return (
    <motion.nav
      animate={{ y: hidden ? -80 : 0 }}
      transition={{ duration: 0.35, ease: [0.2, 0.8, 0.2, 1] }}
      className="fixed top-0 inset-x-0 z-50 border-b border-border/60 bg-bg/70 backdrop-blur-xl"
    >
      <div className="max-w-[1400px] mx-auto px-5 h-14 flex items-center gap-8 text-sm">
        <Link href="/" className="font-display font-bold text-base tracking-tight flex items-center gap-2">
          <span className="relative flex h-2.5 w-2.5">
            <span className="absolute inline-flex h-full w-full rounded-full bg-brand opacity-60 animate-ping" />
            <span className="relative inline-flex h-2.5 w-2.5 rounded-full bg-brand" />
          </span>
          Finance AI
        </Link>
        <div className="flex items-center gap-1">
          {LINKS.map(([href, label]) => {
            const on = path.startsWith(href);
            return (
              <Link key={href} href={href} className="relative px-3 py-1.5 text-muted hover:text-paper transition-colors">
                {on && (
                  <motion.span layoutId="nav-pill" className="absolute inset-0 rounded-full bg-panel border border-border" />
                )}
                <span className={`relative ${on ? "text-paper" : ""}`}>{label}</span>
              </Link>
            );
          })}
          <span className="px-3 py-1.5 text-muted/60 hidden sm:inline">
            Algo trading <span className="font-mono text-[10px] uppercase border border-border rounded px-1 py-0.5 ml-1">soon</span>
          </span>
        </div>
        <Link
          href="/screener"
          className="ml-auto hidden sm:inline-flex rounded-full bg-brand text-bg font-semibold px-4 py-1.5 hover:bg-paper transition-colors"
        >
          Open screener
        </Link>
      </div>
    </motion.nav>
  );
}

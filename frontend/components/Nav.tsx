"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { motion, useMotionValueEvent, useScroll } from "motion/react";
import { useState } from "react";
import { setTheme, useTheme } from "@/lib/theme";

const LINKS = [
  ["/screener", "Screener"],
  ["/research", "Research"],
  ["/ideas", "Ideas"],
  ["/algo", "Algo"],
] as const;

export default function Nav() {
  const path = usePathname();
  const { scrollY } = useScroll();
  const [hidden, setHidden] = useState(false);
  const theme = useTheme();
  useMotionValueEvent(scrollY, "change", (y) => setHidden(y > 120 && y > (scrollY.getPrevious() ?? 0)));

  return (
    <motion.nav
      animate={{ y: hidden ? -90 : 0 }}
      transition={{ duration: 0.35, ease: [0.2, 0.8, 0.2, 1] }}
      className="fixed top-0 inset-x-0 z-50 border-b border-border/60 bg-bg/70 backdrop-blur-xl"
    >
      <div className="max-w-[1400px] mx-auto px-4 sm:px-5 h-16 flex items-center gap-2 sm:gap-10 text-[15px]">
        <Link href="/" className="font-display font-bold text-xl tracking-tight flex items-center gap-2">
          <span className="relative flex h-2.5 w-2.5">
            <span className="absolute inline-flex h-full w-full rounded-full bg-brand opacity-60 animate-ping" />
            <span className="relative inline-flex h-2.5 w-2.5 rounded-full bg-brand" />
          </span>
          <span className="sr-only sm:not-sr-only whitespace-nowrap">Finance AI</span>
        </Link>
        <div className="flex items-center gap-1">
          {LINKS.map(([href, label]) => {
            const on = path.startsWith(href);
            return (
              <Link key={href} href={href} className="relative px-3 sm:px-4 py-2 whitespace-nowrap text-muted hover:text-paper transition-colors">
                {on && (
                  <motion.span layoutId="nav-pill" className="absolute inset-0 rounded-full bg-panel border border-border" />
                )}
                <span className={`relative ${on ? "text-paper" : ""}`}>{label}</span>
              </Link>
            );
          })}
        </div>
        <button
          onClick={() => setTheme(theme === "dark" ? "light" : "dark")}
          aria-label={`Use ${theme === "dark" ? "light" : "dark"} theme`}
          title={`Use ${theme === "dark" ? "light" : "dark"} theme`}
          className="ml-auto shrink-0 w-9 h-9 rounded-full border border-border text-muted hover:text-paper"
        >
          {theme === "dark" ? "☀" : "☾"}
        </button>
        <Link
          href="/screener"
          className="hidden sm:inline-flex rounded-full bg-brand text-bg font-semibold px-5 py-2 hover:bg-paper transition-colors"
        >
          Open screener
        </Link>
      </div>
    </motion.nav>
  );
}

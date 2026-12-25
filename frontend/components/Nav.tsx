"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useState } from "react";
import { setTheme, useTheme } from "@/lib/theme";

const LINKS = [
  ["/screener", "Screener"],
  ["/research", "Research"],
  ["/ideas", "Ideas"],
  ["/algo", "Algo"],
] as const;

export default function Nav() {
  const path = usePathname();
  const [hidden, setHidden] = useState(false);
  const theme = useTheme();
  useEffect(() => {
    let last = window.scrollY;
    const onScroll = () => {
      setHidden(window.scrollY > 120 && window.scrollY > last);
      last = window.scrollY;
    };
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => window.removeEventListener("scroll", onScroll);
  }, []);

  return (
    <nav
      className={`transition-transform duration-300 ease-out focus-within:translate-y-0 ${hidden ? "-translate-y-full" : ""} fixed top-0 inset-x-0 z-50 border-b border-border/60 bg-bg/70 backdrop-blur-xl`}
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
              <Link key={href} href={href} aria-current={on ? "page" : undefined}
                className={`px-3 sm:px-4 py-2 whitespace-nowrap rounded-full border transition-colors ${on ? "text-paper bg-panel border-border" : "text-muted border-transparent hover:text-paper"}`}>
                {label}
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
    </nav>
  );
}

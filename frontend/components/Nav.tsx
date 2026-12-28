"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import StockSearch from "@/components/StockSearch";
import { Dialog } from "@/components/screener/ui";
import { useStored } from "@/lib/lists";
import { ticker } from "@/lib/market";
import { setTheme, useTheme } from "@/lib/theme";

const LINKS = [
  ["/", "Tonight", "M20 14.5A8.5 8.5 0 0 1 9.5 4a8.5 8.5 0 1 0 10.5 10.5z"],
  ["/screener", "Screener", "M3 5h18M6 12h12M10 19h4"],
  ["/research", "Research", "M6 3h9l4 4v14H6zM9 12h7M9 16h7"],
] as const;

const Icon = ({ d }: { d: string }) => (
  <svg viewBox="0 0 24 24" className="w-5 h-5" fill="none" stroke="currentColor" strokeWidth={1.7} strokeLinecap="round" strokeLinejoin="round" aria-hidden><path d={d} /></svg>
);

const isOn = (path: string, href: string) => (href === "/" ? path === "/" : path.startsWith(href));

export default function Nav() {
  const path = usePathname();
  const [hidden, setHidden] = useState(false);
  const [finding, setFinding] = useState(false);
  const theme = useTheme();
  useEffect(() => {
    let last = window.scrollY;
    const onScroll = () => {
      const hide = window.scrollY > 120 && window.scrollY > last;
      setHidden(hide);
      document.documentElement.style.setProperty("--nav", hide ? "0px" : "4rem"); // what sticks to the top sits under the menu
      last = window.scrollY;
    };
    // ⌘K or Ctrl K anywhere, and / when nobody is typing.
    const onKey = (e: KeyboardEvent) => {
      const typing = (e.target as HTMLElement).closest?.("input, textarea, select");
      if ((e.key === "k" && (e.metaKey || e.ctrlKey)) || (e.key === "/" && !typing)) {
        e.preventDefault();
        setFinding(true);
      }
    };
    window.addEventListener("scroll", onScroll, { passive: true });
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("scroll", onScroll);
      window.removeEventListener("keydown", onKey);
    };
  }, []);

  return (
    <>
      <nav aria-label="Main" className={`transition-transform duration-300 ease-out focus-within:translate-y-0 ${hidden ? "-translate-y-full" : ""} fixed top-0 inset-x-0 z-50 border-b border-border/60 bg-bg/80 backdrop-blur-xl`}>
        <div className="max-w-[1400px] mx-auto px-4 sm:px-5 h-16 flex items-center gap-3 sm:gap-10 text-[15px]">
          <Link href="/" className="font-display font-bold text-xl tracking-tight flex items-center gap-2 py-2 whitespace-nowrap">
            <span className="relative flex h-2.5 w-2.5">
              <span className="absolute inline-flex h-full w-full rounded-full bg-brand opacity-60 animate-ping" />
              <span className="relative inline-flex h-2.5 w-2.5 rounded-full bg-brand" />
            </span>
            Finance AI
          </Link>
          <div className="hidden sm:flex items-center gap-1">
            {LINKS.map(([href, label]) => {
              const on = isOn(path, href);
              return (
                <Link key={href} href={href} aria-current={on ? "page" : undefined}
                  className={`px-3 md:px-4 py-2 whitespace-nowrap rounded-full border transition-colors ${on ? "text-paper bg-panel border-border" : "text-muted border-transparent hover:text-paper"}`}>
                  {label}
                </Link>
              );
            })}
          </div>
          <button onClick={() => setFinding(true)} aria-label="Find a stock" aria-keyshortcuts="/ Meta+K Control+K"
            className="ml-auto h-10 min-w-10 flex items-center justify-center gap-2 rounded-full border border-border text-muted hover:text-paper hover:border-brand transition-colors md:px-4 text-sm">
            <Icon d="M11 4a7 7 0 1 0 0 14 7 7 0 0 0 0-14zM16.5 16.5L21 21" />
            <span className="hidden md:inline">Find a stock</span>
            <kbd className="hidden lg:inline font-sans text-xs border border-border rounded px-1.5">/</kbd>
          </button>
          <button
            onClick={() => setTheme(theme === "dark" ? "light" : "dark")}
            aria-label={`Use ${theme === "dark" ? "light" : "dark"} theme`}
            title={`Use ${theme === "dark" ? "light" : "dark"} theme`}
            className="shrink-0 w-10 h-10 rounded-full border border-border text-muted hover:text-paper hover:border-brand transition-colors sm:-ml-7"
          >
            {theme === "dark" ? "☀" : "☾"}
          </button>
        </div>
      </nav>

      {/* Phones: the same pages within reach of a thumb. */}
      <nav aria-label="Pages" className="sm:hidden fixed bottom-0 inset-x-0 z-50 grid grid-cols-3 border-t border-border/60 bg-bg/90 backdrop-blur-xl pb-[env(safe-area-inset-bottom)]">
        {LINKS.map(([href, label, d]) => {
          const on = isOn(path, href);
          return (
            <Link key={href} href={href} aria-current={on ? "page" : undefined} className={`h-14 flex flex-col items-center justify-center gap-0.5 text-[11px] transition-colors active:bg-panel ${on ? "text-brand" : "text-muted"}`}>
              <Icon d={d} />
              {label}
            </Link>
          );
        })}
      </nav>
      <Find open={finding} onClose={() => setFinding(false)} />
    </>
  );
}

function Find({ open, onClose }: { open: boolean; onClose: () => void }) {
  const router = useRouter();
  const go = (symbol: string) => {
    onClose();
    router.push(`/stock/${encodeURIComponent(symbol)}`);
  };
  return (
    <Dialog open={open} onClose={onClose} title="Find a stock" top>
      <div className="p-4 overflow-y-auto">
        <StockSearch autoFocus onPick={go}><Recent go={go} /></StockSearch>
      </div>
    </Dialog>
  );
}

function Recent({ go }: { go: (symbol: string) => void }) {
  const [recent] = useStored<string[]>("fa:recent", []);
  if (!recent.length) return <p className="pt-4 text-sm text-muted">Every stock on NSE, BSE, NYSE and Nasdaq. Type a few letters of the symbol or the company&apos;s name.</p>;
  return (
    <div className="pt-4">
      <div className="text-xs text-muted mb-2">Recently viewed</div>
      <div className="flex flex-wrap gap-2">
        {recent.map((s) => <button key={s} type="button" onClick={() => go(s)} className="rounded-full border border-border px-3 py-1.5 text-sm hover:border-brand hover:text-brand">{ticker(s)}</button>)}
      </div>
    </div>
  );
}

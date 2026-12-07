import "./globals.css";
import type { Metadata } from "next";

export const metadata: Metadata = {
  title: "Finance AI — Screener + Research Agent",
  description: "Nightly technical screener with a Groq fundamental research agent",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body suppressHydrationWarning>
        <nav className="border-b border-border">
          <div className="max-w-[1400px] mx-auto px-4 h-12 flex items-center gap-6 text-sm">
            <a href="/" className="font-semibold">
              Finance AI <span className="text-accent">·</span>{" "}
              <span className="text-neutral-500 font-normal">screener + research agent</span>
            </a>
            <a href="/screener" className="text-neutral-400 hover:text-accent">Screener</a>
            <a href="/ideas" className="text-neutral-400 hover:text-accent">Ideas</a>
            <a href="/algo" className="text-neutral-400 hover:text-accent">
              Algo trading <span className="text-[10px] uppercase border border-border rounded px-1 py-0.5 ml-1">soon</span>
            </a>
          </div>
        </nav>
        {children}
      </body>
    </html>
  );
}

import "./globals.css";
import type { Metadata } from "next";
import { Bricolage_Grotesque, Figtree, JetBrains_Mono } from "next/font/google";
import Nav from "@/components/Nav";
import SmoothScroll from "@/components/SmoothScroll";
import { THEME_SCRIPT } from "@/lib/theme-script";

const display = Bricolage_Grotesque({ subsets: ["latin"], variable: "--font-display", weight: ["400", "600", "800"] });
const body = Figtree({ subsets: ["latin"], variable: "--font-body" });
const mono = JetBrains_Mono({ subsets: ["latin"], variable: "--font-mono", preload: false }); // only on a few labels

export const metadata: Metadata = {
  title: "Finance AI: stock screener and AI research for India and the US",
  description: "Every stock on NSE, BSE, NYSE and Nasdaq, scanned after the close. Filter for strong trends and get an AI research report on any stock.",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className={`${display.variable} ${body.variable} ${mono.variable}`} suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: THEME_SCRIPT }} />
      </head>
      <body suppressHydrationWarning>
        <SmoothScroll />
        <Nav />
        <div className="pt-16">{children}</div>
      </body>
    </html>
  );
}

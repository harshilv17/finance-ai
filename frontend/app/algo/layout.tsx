import type { Metadata } from "next";

export const metadata: Metadata = { title: "Algo trading", description: "Intraday strategies on NSE stocks: test on past prices, run on paper, then trade." };

export default function Layout({ children }: { children: React.ReactNode }) {
  return children;
}

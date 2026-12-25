import type { Metadata } from "next";

export const metadata: Metadata = { title: "AI research", description: "Pick any Indian or US stock and get a report on its financials, peers, technicals and news." };

export default function Layout({ children }: { children: React.ReactNode }) {
  return children;
}

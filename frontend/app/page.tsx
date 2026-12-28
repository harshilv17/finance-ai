import type { Metadata } from "next";
import { preload } from "react-dom";
import Tonight from "@/components/tonight/Tonight";

export const metadata: Metadata = {
  title: { absolute: "What changed in the market tonight · Finance AI" },
  description: "After each close: the stocks that broke out, the ones that started or lost an uptrend, and the rule behind each. India and the US, in two minutes.",
};

export default function Home() {
  preload("/api/tonight?market=IN", { as: "fetch", crossOrigin: "anonymous" });
  return <Tonight />;
}

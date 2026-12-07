"use client";

import Hero from "@/components/landing/Hero";
import Funnel from "@/components/landing/Funnel";
import Movers from "@/components/landing/Movers";
import Agent from "@/components/landing/Agent";
import Breadth from "@/components/landing/Breadth";
import Closing from "@/components/landing/Closing";
import { useSummary } from "@/components/landing/data";

export default function Home() {
  const { data, missing } = useSummary();
  return (
    <main>
      <Hero data={data} missing={missing} />
      <Funnel data={data} />
      {data && <Movers stocks={data.stocks} />}
      <Agent />
      <Breadth point={data?.breadth ?? null} />
      <Closing />
    </main>
  );
}

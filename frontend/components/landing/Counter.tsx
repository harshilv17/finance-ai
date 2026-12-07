"use client";

import { animate, useInView } from "motion/react";
import { useEffect, useRef } from "react";

export default function Counter({ value, className }: { value: number | null; className?: string }) {
  const ref = useRef<HTMLSpanElement>(null);
  const seen = useInView(ref, { once: true });
  const last = useRef(0);
  useEffect(() => {
    const el = ref.current;
    if (!el || value == null || !seen) return;
    const ctl = animate(last.current, value, {
      duration: 0.9,
      ease: [0.2, 0.8, 0.2, 1],
      onUpdate: (v) => (el.textContent = Math.round(v).toLocaleString("en-IN")),
    });
    last.current = value;
    return () => ctl.stop();
  }, [value, seen]);
  return (
    <span ref={ref} className={`tabular-nums ${className ?? ""}`}>
      {value == null ? "—" : "0"}
    </span>
  );
}

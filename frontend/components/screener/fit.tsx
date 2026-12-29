"use client";

import { useEffect, useRef, useState } from "react";

/** How many of `widths`, from `from` on, fit in `room` pixels. Always at least one. */
export function fit(widths: number[], from: number, room: number): number {
  let n = 0;
  while (from + n < widths.length && (room -= widths[from + n]) >= 0) n++;
  return Math.max(n, 1);
}

/** For a wide table: which columns fit beside the first one, and buttons to turn to the rest. So no table ever needs a
 *  sideways scroll. `fixed` is the first column's width, on a phone and otherwise. */
export function useFit(widths: number[], fixed: [number, number], what = "numbers") {
  const box = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);
  const [from, setFrom] = useState(0);
  useEffect(() => {
    const o = new ResizeObserver(([e]) => setWidth(Math.round(e.contentRect.width)));
    o.observe(box.current!);
    return () => o.disconnect();
  }, []);
  const phone = width < 640, room = width - fixed[phone ? 0 : 1];
  const w = phone ? widths.map((x) => x * 0.78) : widths; // tighter there, with less padding
  const start = Math.min(from, Math.max(0, w.length - 1)), end = Math.min(w.length, start + fit(w, start, room));
  const back = () => { // the turn that ends where this one starts
    let s = start - 1;
    while (s > 0 && s - 1 + fit(w, s - 1, room) >= start) s--;
    setFrom(Math.max(0, s));
  };
  const turn = "h-9 rounded-full border-2 border-paper px-4 text-sm font-semibold hover:bg-paper hover:text-bg disabled:opacity-25 disabled:pointer-events-none";
  const pager = width > 0 && end - start < w.length && (
    <div className="mb-3 flex items-center gap-3">
      <button disabled={start === 0} onClick={back} className={turn}>← <span className="max-sm:sr-only">Earlier {what}</span></button>
      <span className="text-sm text-muted tabular-nums">{start + 1} to {end} of {w.length}</span>
      <button disabled={end >= w.length} onClick={() => setFrom(end)} className={turn}><span className="max-sm:sr-only">More {what}</span> →</button>
    </div>
  );
  return { box, start, end, pager };
}

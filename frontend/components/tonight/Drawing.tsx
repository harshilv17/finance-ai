import { drawing, type Drawn } from "@/lib/tonight";

const W = 300, H = 100;
const path = (p: readonly (readonly [number, number])[]) => p.map(([x, y], i) => `${i ? "L" : "M"}${x.toFixed(1)} ${y.toFixed(1)}`).join("");

/** A stock's last 90 sessions as a shape. The pale part is everything above the line that decides which list it is in,
 *  so a breakout is a line coming out into the light. */
export default function Drawing({ c, className = "" }: { c: Drawn; className?: string }) {
  if (c.points.length < 2) return null;
  const { price, mark } = drawing(c, W, H);
  const end = price.at(-1)!;
  return (
    <div aria-hidden className={`relative ${className}`}>
      <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" className="reveal absolute inset-0 h-full w-full overflow-visible" fill="none">
        {mark.length > 1 && (
          <>
            <path d={`${path(mark)}L${mark.at(-1)![0]} 0L${mark[0][0]} 0Z`} fill="rgb(var(--panel))" />
            <path d={path(mark)} stroke="rgb(var(--paper))" strokeWidth={1.25} strokeDasharray="4 4" vectorEffect="non-scaling-stroke" />
          </>
        )}
        <path d={path(price)} stroke="rgb(var(--paper))" strokeWidth={2.5} strokeLinejoin="round" strokeLinecap="round" vectorEffect="non-scaling-stroke" />
      </svg>
      <span className="absolute h-3 w-3 -translate-x-1/2 -translate-y-1/2 rounded-full bg-paper ring-4 ring-bg" style={{ left: `${(end[0] / W) * 100}%`, top: `${(end[1] / H) * 100}%` }} />
    </div>
  );
}

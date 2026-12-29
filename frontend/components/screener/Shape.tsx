/** A stock's last 90 sessions, drawn from the scan's string of heights ("0" lowest, "X" highest). */
export default function Shape({ s, className = "" }: { s: string | undefined; className?: string }) {
  if (!s || s.length < 2) return <span aria-hidden className={className} />;
  const at = [...s].map((c, i) => [(i / (s.length - 1)) * 100, 38 - ((c.charCodeAt(0) - 48) / 40) * 34] as const);
  const [x, y] = at[at.length - 1];
  return (
    <span aria-hidden className={`relative block ${className}`}>
      <svg viewBox="0 0 100 40" preserveAspectRatio="none" className="absolute inset-0 h-full w-full overflow-visible" fill="none">
        <path d={at.map(([px, py], i) => `${i ? "L" : "M"}${px.toFixed(1)} ${py.toFixed(1)}`).join("")} stroke="rgb(var(--paper))" strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" vectorEffect="non-scaling-stroke" />
      </svg>
      <span className="absolute h-2 w-2 -translate-x-1/2 -translate-y-1/2 rounded-full bg-paper" style={{ left: `${x}%`, top: `${(y / 40) * 100}%` }} />
    </span>
  );
}

export type Rect = { x: number; y: number; w: number; h: number };

/** Tiles whose areas match `values` (largest first), kept as close to square as they go: Bruls' squarified treemap. */
export function treemap(values: number[], { x, y, w, h }: Rect): Rect[] {
  const out: Rect[] = [];
  let left = values.reduce((a, b) => a + b, 0);
  for (let i = 0; i < values.length && left > 0 && w > 0 && h > 0; ) {
    const short = Math.min(w, h), scale = (w * h) / left;
    // Fill one strip along the short side for as long as its worst tile keeps getting squarer.
    let sum = 0, n = 0, worst = Infinity;
    while (i + n < values.length) {
      const next = sum + values[i + n], deep = (next * scale) / short;
      const ratio = Math.max(...[values[i], values[i + n]].map((v) => { const len = (v * scale) / deep; return Math.max(deep / len, len / deep); }));
      if (ratio > worst) break;
      [sum, worst, n] = [next, ratio, n + 1];
    }
    const deep = (sum * scale) / short;
    let at = 0;
    for (const v of values.slice(i, i + n)) {
      const len = (v * scale) / deep;
      out.push(w >= h ? { x, y: y + at, w: deep, h: len } : { x: x + at, y, w: len, h: deep });
      at += len;
    }
    if (w >= h) [x, w] = [x + deep, w - deep];
    else [y, h] = [y + deep, h - deep];
    [i, left] = [i + n, left - sum];
  }
  return out;
}

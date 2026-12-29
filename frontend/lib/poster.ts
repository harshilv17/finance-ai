import { price, ticker } from "./market";
import { SAY, drawing, sayDay, type ListKey, type TonightData } from "./tonight";

const W = 1080, H = 1350, M = 72; // 4:5, the tallest picture X shows without cropping
export type PosterOf = "all" | ListKey;
type Colors = { bg: string; pale: string; soft: string };
const INK = "#12264D";
/** The light colours of the page (app/globals.css). A picture looks the same whichever theme its maker uses. */
const COLORS: Record<ListKey, Colors> = {
  out: { bg: "#FBDD7C", pale: "#FFF1BE", soft: "#4F4A33" },
  up: { bg: "#B9E2D2", pale: "#DCF3E9", soft: "#284C4C" },
  down: { bg: "#C9D2E3", pale: "#E4EAF5", soft: "#3E4A68" },
};
const HEAD: Record<ListKey, (n: number) => string> = { ...SAY, down: (n) => (n ? `${n} dropped out of an uptrend.` : "None dropped out of an uptrend.") };
const name = (s: { name: string | null; symbol: string }) => s.name?.replace(/[,.]?\s+(limited|ltd|inc|corp|corporation|plc)\.?$/i, "") ?? ticker(s.symbol);

/** Words to post with the picture. Facts only. */
export function caption(d: TonightData, of: PosterOf): string {
  const some = (k: ListKey) => d.lists[k].slice(0, 5).map((s) => ticker(s.symbol)).join(", ") + (d.counts[k] > 5 ? ` +${d.counts[k] - 5} more` : "");
  const keys = (of === "all" ? (["out", "up", "down"] as const) : [of]).filter((k) => d.counts[k] || of !== "all");
  return [`What changed in the market on ${sayDay(d.scanDate)}:`, "", ...keys.map((k) => `${HEAD[k](d.counts[k])}${d.counts[k] ? ` ${some(k)}` : ""}`), "", `End-of-day facts, not advice. ${location.host}`].join("\n");
}

/** Tonight as a picture to post: the whole night, or one list with its drawings. */
export async function poster(d: TonightData, of: PosterOf): Promise<Blob> {
  const css = getComputedStyle(document.documentElement);
  const display = css.getPropertyValue("--font-display"), body = css.getPropertyValue("--font-body");
  // Only our own font, the first in the list. The second is Arial under another name, and asking for that is an error on
  // Android and Linux, which do not have it. A picture in a plain font is still better than none.
  const ready = (font: string, family: string) => document.fonts.load(`${font} ${family.split(",")[0]}`).catch(() => {});
  await Promise.all([ready("800 90px", display), ready("600 30px", body)]);
  const c = Object.assign(document.createElement("canvas"), { width: W, height: H }), g = c.getContext("2d")!;
  const text = (s: string, x: number, y: number, font: string, fill = INK, align: CanvasTextAlign = "left", max?: number) => {
    Object.assign(g, { font, fillStyle: fill, textAlign: align });
    while (max && s.length > 4 && g.measureText(s).width > max) s = `${s.replace(/…$/, "").slice(0, -1).trimEnd()}…`;
    g.fillText(s, x, y);
  };
  const paint = (color: string, y: number, h: number) => {
    g.fillStyle = color;
    g.fillRect(0, y, W, h);
  };
  /** `s` as large as fits, on at most `rows` lines. Returns where it ends. */
  const headline = (s: string, y: number, rows: number, most: number) => {
    const words = s.split(" "), cut = rows === 1 ? words.length : Math.max(2, Math.ceil(words.length / 2));
    const lines = [words.slice(0, cut).join(" "), words.slice(cut).join(" ")].filter(Boolean);
    let size = most;
    g.letterSpacing = "-4px";
    do g.font = `800 ${(size -= 2)}px ${display}`; while (Math.max(...lines.map((l) => g.measureText(l).width)) > W - 2 * M);
    lines.forEach((l, i) => text(l, M - 4, y + size * (0.8 + i * 0.94), g.font));
    g.letterSpacing = "0px";
    return y + size * (0.94 * lines.length + 0.06);
  };
  const foot = (soft: string) => {
    text(location.host, M, H - 48, `600 28px ${body}`);
    text("End-of-day facts, not advice", W - M, H - 48, `500 26px ${body}`, soft, "right");
  };

  if (of === "all") {
    const top = 140, band = (H - top - 90) / 3;
    paint(COLORS.out.bg, 0, H);
    text(`${sayDay(d.scanDate)}, after the close`, M, 100, `600 34px ${body}`);
    (["out", "up", "down"] as const).forEach((k, i) => {
      const y = top + i * band, list = d.lists[k];
      paint(COLORS[k].bg, y, i === 2 ? H - y : band + 1);
      const end = headline(SAY[k](d.counts[k]), y + 34, 1, 108);
      const shown = list.slice(0, d.counts[k] === 4 ? 4 : 3), rest = d.counts[k] - shown.length;
      shown.forEach((s, j) => {
        text(name(s), M, end + 50 + j * 48, `600 33px ${body}`, INK, "left", 700);
        text(`${(s.chg1d ?? 0) > 0 ? "+" : (s.chg1d ?? 0) < 0 ? "−" : ""}${Math.abs(s.chg1d ?? 0).toFixed(1)}%`, W - M, end + 50 + j * 48, `600 33px ${body}`, INK, "right");
      });
      if (rest > 0) text(`and ${rest} more`, M, end + 50 + shown.length * 48, `500 31px ${body}`, COLORS[k].soft);
    });
    foot(COLORS.down.soft);
  } else {
    const { bg, pale, soft } = COLORS[of];
    paint(bg, 0, H);
    text(sayDay(d.scanDate), M, 110, `600 32px ${body}`);
    const from = headline(HEAD[of](d.counts[of]), 160, 2, 170) + 54, picks = d.lists[of].slice(0, 4), step = (H - from - 90) / Math.max(picks.length, 3);
    picks.forEach((s, i) => {
      const y = from + i * step, w = W - 2 * M, h = step - 112;
      text(name(s), M, y + 30, `700 38px ${display}`, INK, "left", 620);
      text(`${price(s.symbol, s.close)}   ${(s.chg1d ?? 0) > 0 ? "+" : ""}${(s.chg1d ?? 0).toFixed(1)}%`, W - M, y + 30, `600 32px ${body}`, INK, "right");
      if (!s.drawn) return;
      const { price: line, mark } = drawing(s.drawn, w, h);
      const trace = (p: readonly (readonly [number, number])[]) => p.forEach(([px, py], j) => (j ? g.lineTo(M + px, y + 56 + py) : g.moveTo(M + px, y + 56 + py)));
      if (mark.length > 1) {
        g.beginPath();
        trace(mark);
        g.lineTo(M + mark.at(-1)![0], y + 56);
        g.lineTo(M + mark[0][0], y + 56);
        g.fillStyle = pale;
        g.fill();
      }
      g.beginPath();
      trace(line);
      Object.assign(g, { strokeStyle: INK, lineWidth: 5, lineJoin: "round", lineCap: "round" });
      g.stroke();
      const [ex, ey] = line.at(-1)!;
      g.beginPath();
      g.arc(M + ex, y + 56 + ey, 11, 0, 7);
      g.fillStyle = INK;
      g.fill();
    });
    foot(soft);
  }
  return new Promise((ok, no) => c.toBlob((b) => (b ? ok(b) : no(new Error("This browser could not make the picture"))), "image/png"));
}

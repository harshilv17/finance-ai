import { download } from "./lists";
import { price } from "./market";
import { SAY, drawing, sayDay, type ListKey, type TonightData } from "./tonight";

const W = 1080, H = 1350, M = 72; // 4:5, the tallest picture X shows without cropping

/** Tonight's list as a picture to post. Same colours and drawings as the page, read from the page itself. */
export async function savePoster(data: TonightData, list: ListKey) {
  const css = getComputedStyle(document.documentElement);
  const color = (n: string) => `rgb(${css.getPropertyValue(`--${n}`).trim().split(/\s+/).join(",")})`;
  const display = css.getPropertyValue("--font-display"), body = css.getPropertyValue("--font-body");
  await Promise.all([document.fonts.load(`800 90px ${display}`), document.fonts.load(`600 30px ${body}`)]);
  const c = Object.assign(document.createElement("canvas"), { width: W, height: H }), g = c.getContext("2d")!;
  const text = (s: string, x: number, y: number, font: string, fill = "paper", align: CanvasTextAlign = "left", max?: number) => {
    g.font = font;
    g.fillStyle = color(fill);
    g.textAlign = align;
    while (max && s.length > 4 && g.measureText(s).width > max) s = `${s.replace(/…$/, "").slice(0, -1).trimEnd()}…`;
    g.fillText(s, x, y);
  };
  g.fillStyle = color("bg");
  g.fillRect(0, 0, W, H);
  text(sayDay(data.scanDate), M, 110, `600 32px ${body}`);

  // The headline, as large as fits on two lines.
  g.letterSpacing = "-4px";
  const words = (list === "down" ? `${data.counts.down} dropped out of an uptrend.` : SAY[list](data.counts[list])).split(" ");
  const cut = words.length > 4 ? Math.ceil(words.length / 2) : 2;
  const lines = [words.slice(0, cut).join(" "), words.slice(cut).join(" ")];
  let size = 170;
  do g.font = `800 ${size -= 4}px ${display}`; while (Math.max(...lines.map((l) => g.measureText(l).width)) > W - 2 * M);
  lines.forEach((l, i) => text(l, M - 4, 160 + size * (0.8 + i * 0.94), g.font));
  g.letterSpacing = "0px";

  const from = 160 + size * 1.94 + 60, picks = data.lists[list].slice(0, 4), step = (H - from - 90) / Math.max(picks.length, 3);
  picks.forEach((s, i) => {
    const y = from + i * step, w = W - 2 * M, h = step - 112;
    text(s.name?.replace(/\s+(limited|ltd|inc|corp|corporation|plc)\.?$/i, "") ?? s.symbol, M, y + 30, `700 38px ${display}`, "paper", "left", 620);
    text(`${price(s.symbol, s.close)}   ${(s.chg1d ?? 0) > 0 ? "+" : ""}${(s.chg1d ?? 0).toFixed(1)}%`, W - M, y + 30, `600 32px ${body}`, "paper", "right");
    if (!s.drawn) return;
    const { price: line, mark } = drawing(s.drawn, w, h);
    const trace = (p: readonly (readonly [number, number])[]) => p.forEach(([px, py], j) => (j ? g.lineTo(M + px, y + 56 + py) : g.moveTo(M + px, y + 56 + py)));
    if (mark.length > 1) {
      g.beginPath();
      trace(mark);
      g.lineTo(M + mark.at(-1)![0], y + 56);
      g.lineTo(M + mark[0][0], y + 56);
      g.fillStyle = color("panel");
      g.fill();
    }
    g.beginPath();
    trace(line);
    Object.assign(g, { strokeStyle: color("paper"), lineWidth: 5, lineJoin: "round", lineCap: "round" });
    g.stroke();
    const [ex, ey] = line.at(-1)!;
    g.beginPath();
    g.arc(M + ex, y + 56 + ey, 11, 0, 7);
    g.fillStyle = color("paper");
    g.fill();
  });
  text(location.host, M, H - 52, `600 28px ${body}`);
  text("End-of-day facts, not advice", W - M, H - 52, `500 26px ${body}`, "muted", "right");
  const blob = await new Promise<Blob | null>((r) => c.toBlob(r, "image/png"));
  if (blob) download(`tonight-${data.scanDate}-${list}.png`, blob);
}

"use client";

import {
  CandlestickSeries, ColorType, CrosshairMode, HistogramSeries, LineSeries, createChart,
  type IChartApi, type ISeriesApi, type MouseEventParams, type Time,
} from "lightweight-charts";
import { useEffect, useRef, useState } from "react";
import { download } from "@/lib/lists";
import { fetchChart, type Chart } from "@/lib/screener";
import { token, useTheme } from "@/lib/theme";

export const CHART_EMAS = [10, 20, 50, 200] as const;
export type ChartEma = (typeof CHART_EMAS)[number];
/** Colour follows the EMA, not its position, so hiding one never repaints the others. */
export const EMA_TOKEN: Record<ChartEma, string> = { 10: "c1", 20: "c2", 50: "c3", 200: "c4" };

type Point = [time: string, price: number];
type Drawing = { t: "h"; p: number } | { t: "l"; a: Point; b: Point };
type Tool = "h" | "l" | null;

const loadDrawings = (key: string): Drawing[] => {
  try {
    return JSON.parse(localStorage.getItem(key) ?? "[]");
  } catch {
    return [];
  }
};

/** Candles, volume, EMAs and RSI for one symbol. `tools` adds line drawing, saved per symbol and timeframe. */
export default function CandleChart({
  symbol, tf, bars, emas, rsi, height, tools = false, onChart,
}: {
  symbol: string; tf: "D" | "W"; bars: number; emas: ChartEma[]; rsi: boolean; height: number; tools?: boolean;
  onChart?: (c: IChartApi | null) => void;
}) {
  const box = useRef<HTMLDivElement>(null);
  const api = useRef<{ chart: IChartApi; candles: ISeriesApi<"Candlestick"> } | null>(null);
  const theme = useTheme();
  const [data, setData] = useState<Chart | null>(null);
  const [failed, setFailed] = useState(false);
  const [tool, setTool] = useState<Tool>(null);
  const [start, setStart] = useState<Point | null>(null);
  const [drawings, setDrawings] = useState<Drawing[]>([]);
  const [hover, setHover] = useState<number | null>(null);
  const key = `fa:draw:${symbol}:${tf}`;

  useEffect(() => {
    let live = true;
    setFailed(false);
    fetchChart(symbol, tf, bars).then((c) => live && setData(c)).catch(() => live && setFailed(true));
    return () => {
      live = false;
    };
  }, [symbol, tf, bars]);
  useEffect(() => {
    setDrawings(tools ? loadDrawings(key) : []);
    setTool(null);
    setStart(null);
  }, [key, tools]);

  const save = (d: Drawing[]) => {
    setDrawings(d);
    try {
      localStorage.setItem(key, JSON.stringify(d));
    } catch {}
  };

  const emaKey = emas.join();
  useEffect(() => {
    if (!box.current || !data) return;
    const chart = createChart(box.current, {
      autoSize: true,
      layout: {
        background: { type: ColorType.Solid, color: token("panel") }, textColor: token("muted"), fontSize: 11,
        panes: { separatorColor: token("border") },
      },
      grid: { vertLines: { visible: false }, horzLines: { color: token("border") } },
      rightPriceScale: { borderColor: token("border") },
      timeScale: { borderColor: token("border") },
      crosshair: { mode: CrosshairMode.Normal },
      handleScroll: { mouseWheel: tools, vertTouchDrag: false },
      handleScale: { mouseWheel: tools },
    });
    const line = (k: keyof Omit<Chart, "dates">) =>
      data.dates.flatMap((time, i) => (data[k][i] == null ? [] : [{ time: time as Time, value: data[k][i]! }]));

    const candles = chart.addSeries(CandlestickSeries, {
      upColor: token("accent"), downColor: token("danger"), wickUpColor: token("accent"), wickDownColor: token("danger"), borderVisible: false,
    });
    candles.setData(data.dates.flatMap((time, i) => {
      const [open, high, low, close] = [data.open[i], data.high[i], data.low[i], data.close[i]];
      return open == null || high == null || low == null || close == null ? [] : [{ time: time as Time, open, high, low, close }];
    }));
    candles.priceScale().applyOptions({ scaleMargins: { top: 0.06, bottom: 0.22 } });

    const volume = chart.addSeries(HistogramSeries, { priceScaleId: "vol", priceFormat: { type: "volume" }, priceLineVisible: false, lastValueVisible: false });
    volume.setData(data.dates.map((time, i) => ({
      time: time as Time, value: data.volume[i] ?? 0,
      color: token((data.close[i] ?? 0) >= (data.open[i] ?? 0) ? "accent" : "danger", 0.4),
    })));
    volume.priceScale().applyOptions({ scaleMargins: { top: 0.82, bottom: 0 } });

    const thin = { lineWidth: 1 as const, priceLineVisible: false, lastValueVisible: false, crosshairMarkerVisible: false };
    for (const p of emas) chart.addSeries(LineSeries, { ...thin, color: token(EMA_TOKEN[p]) }).setData(line(`ema${p}`));
    if (rsi) {
      const r = chart.addSeries(LineSeries, { ...thin, color: token("paper"), lastValueVisible: true }, 1);
      r.setData(line("rsi"));
      r.createPriceLine({ price: 60, color: token("muted", 0.5), lineWidth: 1, axisLabelVisible: false });
      r.createPriceLine({ price: 40, color: token("muted", 0.5), lineWidth: 1, axisLabelVisible: false });
      chart.addSeries(LineSeries, { ...thin, color: token("brand") }, 1).setData(line("rsiMa"));
      chart.panes()[1]?.setStretchFactor(0.28);
    }
    chart.timeScale().fitContent();
    const index = new Map(data.dates.map((d, i) => [d, i]));
    chart.subscribeCrosshairMove((e) => setHover(e.time ? index.get(String(e.time)) ?? null : null));

    api.current = { chart, candles };
    onChart?.(chart);
    return () => {
      api.current = null;
      onChart?.(null);
      chart.remove();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [data, emaKey, rsi, theme, tools]);

  // Drawings are ordinary series and price lines, so pan, zoom and image export need no extra work.
  useEffect(() => {
    if (!api.current) return;
    const { chart, candles } = api.current;
    const undo = drawings.map((d) => {
      if (d.t === "h") {
        const l = candles.createPriceLine({ price: d.p, color: token("brand"), lineWidth: 2, title: "" });
        return () => candles.removePriceLine(l);
      }
      const s = chart.addSeries(LineSeries, { color: token("brand"), lineWidth: 2, priceLineVisible: false, lastValueVisible: false, crosshairMarkerVisible: false, autoscaleInfoProvider: () => null });
      const [a, b] = d.a[0] < d.b[0] ? [d.a, d.b] : [d.b, d.a];
      s.setData([{ time: a[0] as Time, value: a[1] }, { time: b[0] as Time, value: b[1] }]);
      return () => chart.removeSeries(s);
    });
    return () => {
      if (api.current?.chart === chart) undo.forEach((f) => f());
    };
  }, [drawings, data, emaKey, rsi, theme, tools]);

  useEffect(() => {
    const c = api.current;
    if (!c || !tool) return;
    const onClick = (e: MouseEventParams) => {
      if (!e.point || !e.time || (e.paneIndex ?? 0) !== 0) return;
      const price = c.candles.coordinateToPrice(e.point.y);
      if (price == null) return;
      const at: Point = [String(e.time), Math.round(price * 100) / 100];
      if (tool === "h") {
        save([...drawings, { t: "h", p: at[1] }]);
        setTool(null);
      } else if (!start) setStart(at);
      else if (start[0] !== at[0]) {
        save([...drawings, { t: "l", a: start, b: at }]);
        setStart(null);
        setTool(null);
      }
    };
    c.chart.subscribeClick(onClick);
    return () => c.chart.unsubscribeClick(onClick);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tool, start, drawings, data, emaKey, rsi, theme]);

  const at = data ? hover ?? data.dates.length - 1 : 0;
  const px = (v: number | null | undefined) => (v == null ? "—" : v.toLocaleString("en-IN", { maximumFractionDigits: 2 }));
  const btn = (on: boolean) => `px-2.5 py-1 rounded border text-xs ${on ? "border-brand text-brand bg-brand/10" : "border-border text-muted hover:text-paper"}`;

  return (
    <div>
      {tools && (
        <div className="flex flex-wrap items-center gap-2 mb-2">
          <button className={btn(tool === "l")} aria-pressed={tool === "l"} onClick={() => { setTool(tool === "l" ? null : "l"); setStart(null); }}>Trend line</button>
          <button className={btn(tool === "h")} aria-pressed={tool === "h"} onClick={() => { setTool(tool === "h" ? null : "h"); setStart(null); }}>Price level</button>
          {drawings.length > 0 && <button className={btn(false)} onClick={() => save(drawings.slice(0, -1))}>Undo line</button>}
          {drawings.length > 0 && <button className={btn(false)} onClick={() => save([])}>Clear lines</button>}
          <button className={btn(false)} onClick={() => api.current?.chart.takeScreenshot().toBlob((b) => b && download(`${symbol}-${tf}.png`, b))}>Save image</button>
          <span className="text-xs text-muted" role="status">
            {tool === "h" ? "Click the chart at a price" : tool === "l" ? (start ? "Click the second point" : "Click the first point") : ""}
          </span>
        </div>
      )}
      {data && data.dates.length > 0 && (
        <div className="text-[11px] text-muted tabular-nums flex flex-wrap gap-x-3 mb-1 min-h-[1rem]">
          <span>{data.dates[at]}</span>
          <span>O {px(data.open[at])} H {px(data.high[at])} L {px(data.low[at])} C <b className="text-paper font-medium">{px(data.close[at])}</b></span>
          {emas.map((p) => (
            <span key={p} className="inline-flex items-center gap-1">
              <i className="w-3 h-0.5 inline-block" style={{ background: `rgb(var(--${EMA_TOKEN[p]}))` }} />EMA {p} {px(data[`ema${p}`][at])}
            </span>
          ))}
          {rsi && <span>RSI {data.rsi[at]?.toFixed(0) ?? "—"}</span>}
        </div>
      )}
      <div ref={box} style={{ height }} className={`relative ${tool ? "cursor-crosshair" : ""}`} role="img" aria-label={`${symbol} ${tf === "D" ? "daily" : "weekly"} price chart`}>
        {!data && <div className="absolute inset-0 grid place-items-center text-sm text-muted">{failed ? `No price history for ${symbol}` : "Loading…"}</div>}
      </div>
    </div>
  );
}

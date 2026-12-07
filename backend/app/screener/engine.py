"""Screener engine: OHLCV in, snapshot rows + market breadth out. Pure pandas, no I/O.

Core indicator math is pinned by screener/RESEARCH.md §8 (matched to ~0 error against a
reference implementation, see tests/test_engine.py):
    EMA seeded with SMA(n), alpha = 2/(n+1) · Wilder RSI-14 · RSI-MA = EMA(RSI, 14)
    (RESEARCH.md said SMA-14; the parity test proved EMA-14, max err 0.003 vs SMA's 7.6)
    VolAvg = SMA(volume, 20) · weekly = same math on a W-FRI resample
Thresholds the research left open (accumulation, base/breakout, RS tier blend) are our own
definitions and are marked `ours:`.
"""
from __future__ import annotations

import numpy as np
import pandas as pd

EMAS = (10, 20, 50, 150, 200)
W_EMAS = (10, 20, 50, 200)


# ---------- core indicators ----------

def ema(s: pd.Series, n: int) -> pd.Series:
    """EMA seeded with SMA of the first n values (not pandas' default first-value seed)."""
    out = pd.Series(np.nan, index=s.index)
    if len(s) < n:
        return out
    seeded = s.iloc[n - 1:].copy()
    seeded.iloc[0] = s.iloc[:n].mean()
    out.iloc[n - 1:] = seeded.ewm(alpha=2 / (n + 1), adjust=False).mean().to_numpy()
    return out


def rsi(close: pd.Series, n: int = 14) -> pd.Series:
    """Wilder RSI: averages seeded with SMA of the first n changes, then alpha = 1/n."""
    out = pd.Series(np.nan, index=close.index)
    if len(close) <= n:
        return out
    d = close.diff()

    def wilder(x: pd.Series) -> pd.Series:
        y = x.iloc[n:].copy()
        y.iloc[0] = x.iloc[1:n + 1].mean()
        return y.ewm(alpha=1 / n, adjust=False).mean()

    gain, loss = wilder(d.clip(lower=0)), wilder(-d.clip(upper=0))
    r = 100 - 100 / (1 + gain / loss)
    r[loss == 0] = 100.0
    out.iloc[n:] = r.to_numpy()
    return out


def indicators(df: pd.DataFrame, emas=EMAS) -> pd.DataFrame:
    """df: open/high/low/close/volume indexed by date, ascending, no NaN closes."""
    out = df.copy()
    for n in emas:
        out[f"ema{n}"] = ema(df.close, n)
    out["sma150"] = df.close.rolling(150).mean()
    out["rsi"] = rsi(df.close)
    out["rsiMa"] = ema(out.rsi.dropna(), 14).reindex(out.index)  # EMA, not SMA: see test_engine
    out["volAvg"] = df.volume.rolling(20).mean()
    return out


def resample(df: pd.DataFrame, rule: str) -> pd.DataFrame:
    agg = {"open": "first", "high": "max", "low": "min", "close": "last", "volume": "sum"}
    return df.resample(rule).agg(agg).dropna(subset=["close"])


def pivots(bar: pd.Series) -> dict:
    """Classic floor pivots from one (previous) period's H/L/C."""
    h, l, c = bar.high, bar.low, bar.close
    pp = (h + l + c) / 3
    return {k: round(float(v), 2) for k, v in
            {"pp": pp, "r1": 2 * pp - l, "r2": pp + (h - l), "s1": 2 * pp - h, "s2": pp - (h - l)}.items()}


def zone(close: float, p: dict) -> str:
    if close >= p["r1"]:
        return "R1"
    if close >= p["pp"]:
        return "R1-PP"
    if close >= p["s1"]:
        return "PP-S1"
    return "S1"


# ---------- pattern + event helpers ----------

def fractal_breakout(d: pd.DataFrame) -> tuple[float | None, bool]:
    """Williams fractal high = a high above the 2 bars on each side.
    ours: level = latest fractal confirmed before today; breakout = today's close crosses it."""
    h = d.high.iloc[:-1]
    is_f = (h > h.shift(1)) & (h > h.shift(2)) & (h > h.shift(-1)) & (h > h.shift(-2))
    if len(d) < 7 or not is_f.any():
        return None, False
    level = float(h[is_f].iloc[-1])
    return level, bool(d.close.iloc[-1] > level >= d.close.iloc[-2])


def darvas(d: pd.DataFrame) -> tuple[float | None, float | None, bool]:
    """ours: box top = highest high of the 20 bars before today, valid once it has held for
    3+ bars; box bottom = lowest low since the top. Breakout = today's close crosses the top."""
    win = d.iloc[-21:-1]
    if len(win) < 20:
        return None, None, False
    pos = int(win.high.to_numpy().argmax())
    if len(win) - 1 - pos < 3:
        return None, None, False
    top, bottom = float(win.high.iloc[pos]), float(win.low.iloc[pos:].min())
    return top, bottom, bool(d.close.iloc[-1] > top >= d.close.iloc[-2])


def earnings_reaction(close: pd.Series, dates: list) -> dict:
    """Price reaction around the last results date, and the next one if known.
    ours: E-day = first bar on/after the announcement date (results often land after close,
    in which case the real reaction shows up in ePostPct)."""
    out = {"lastEarn": None, "ePrePct": None, "eDayPct": None, "ePostPct": None, "nextEarn": None}
    ds = sorted(pd.Timestamp(x) for x in dates)
    today = close.index[-1]
    future, past = [x for x in ds if x > today], [x for x in ds if x <= today]
    if future:
        out["nextEarn"] = future[0].date().isoformat()
    if past:
        out["lastEarn"] = past[-1].date().isoformat()
        i = int(close.index.searchsorted(past[-1]))
        chg = close.pct_change(fill_method=None) * 100
        for k, j in (("ePrePct", i - 1), ("eDayPct", i), ("ePostPct", i + 1)):
            if 0 < j < len(close):
                out[k] = _f(chg.iloc[j])
    return out


# ---------- per-symbol row ----------

def _f(x, nd: int = 2):
    return None if x is None or pd.isna(x) else round(float(x), nd)


def _pct(a, b):
    return None if b is None or pd.isna(b) or b == 0 else (a / b - 1) * 100


def _cross(fast: pd.Series, slow: pd.Series) -> tuple[str, int]:
    sign = np.sign(fast - slow).dropna()
    if sign.empty:
        return "none", 0
    last = sign.iloc[-1]
    run = int((sign[::-1] == last).cumprod().sum())
    return {1.0: "bull", -1.0: "bear"}.get(last, "none"), min(run, 50)


def symbol_row(d: pd.DataFrame, w: pd.DataFrame, m: pd.DataFrame) -> dict:
    """d/w: indicators() on daily/weekly bars. m: monthly bars. Latest-bar fields only."""
    c, h, l, o, v = d.close, d.high, d.low, d.open, d.volume
    last, close = d.iloc[-1], float(c.iloc[-1])
    rng = h - l

    cross, cross_n = _cross(d.ema10, d.ema20)
    w_cross, w_cross_n = _cross(w.ema10, w.ema20)

    # ours: accumulation = 5 sub-signals over 20 bars; pass at >= 4.
    chg = c.diff()
    vol20 = v.iloc[-20:]
    up_v, dn_v = vol20[chg.iloc[-20:] > 0].sum(), vol20[chg.iloc[-20:] < 0].sum()
    obv = (np.sign(chg).fillna(0) * v).cumsum()
    ad = ((((c - l) - (h - c)) / rng.replace(0, np.nan)).fillna(0) * v).cumsum()
    sd20, sma20 = c.rolling(20).std(ddof=0).iloc[-1], c.rolling(20).mean().iloc[-1]
    acc = {
        "volUpDownRatio": _f(up_v / dn_v) if dn_v else None,
        "obvTrendPct": _f((obv.iloc[-1] - obv.iloc[-21]) / vol20.sum() * 100) if len(d) > 21 and vol20.sum() else None,
        "adTrendPct": _f((ad.iloc[-1] - ad.iloc[-21]) / vol20.sum() * 100) if len(d) > 21 and vol20.sum() else None,
        "bbWidth": _f(4 * sd20 / sma20 * 100),
        "dryUpRatio": _f(v.iloc[-5:].mean() / v.iloc[-50:].mean()) if v.iloc[-50:].mean() else None,
    }
    acc_checks = [
        (acc["volUpDownRatio"] or 0) >= 1.2,
        (acc["obvTrendPct"] or 0) >= 5,
        (acc["adTrendPct"] or 0) >= 5,
        acc["bbWidth"] is not None and acc["bbWidth"] <= 12,
        acc["dryUpRatio"] is not None and acc["dryUpRatio"] <= 0.9,
    ]

    # ours: base = bars [-50:-10]; breakout = a close above base high on >= 1.5x avg volume
    # within the last 10 bars, still holding above it today.
    base, recent = d.iloc[-50:-10], d.iloc[-10:]
    base_high, base_low = (base.high.max(), base.low.min()) if len(base) else (np.nan, np.nan)
    hits = recent[(recent.close > base_high) & (recent.volume >= 1.5 * recent.volAvg)]
    breakout = bool(len(hits) and close > base_high)
    base_depth = (base_high - base_low) / base_high * 100 if base_high > 0 else None

    stage2 = {
        "priceAboveSma150": bool(close > last.sma150),
        "sma150Rising": bool(len(d) > 170 and d.sma150.iloc[-1] > d.sma150.iloc[-21]),
        "ema50AboveEma200": bool(last.ema50 > last.ema200),
        "ema200Rising": bool(len(d) > 220 and d.ema200.iloc[-1] > d.ema200.iloc[-21]),
        "rsPositive": False,  # filled by the cross-sectional pass
        # ours: last 13 weeks made a higher high AND a higher low than the 13 before.
        "weeklyHigherHighLow": bool(len(w) >= 26 and w.high.iloc[-13:].max() > w.high.iloc[-26:-13].max()
                                    and w.low.iloc[-13:].min() > w.low.iloc[-26:-13].min()),
        "priceAboveWeeklyEma50": bool(close > w.ema50.iloc[-1]),
    }

    f_level, f_break = fractal_breakout(d)
    d_top, d_bottom, d_break = darvas(d)
    w_close, w_last = float(w.close.iloc[-1]), w.iloc[-1]

    daily_p = pivots(d.iloc[-2])
    weekly_p = pivots(w.iloc[-2]) if len(w) > 1 else None
    monthly_p = pivots(m.iloc[-2]) if len(m) > 1 else None

    return {
        "candleDate": d.index[-1].date().isoformat(),
        "candleCount": len(d),
        "currentClose": _f(close),
        "chg1d": _f(_pct(close, c.iloc[-2])),
        "chg1w": _f(_pct(close, c.iloc[-6])) if len(d) > 6 else None,
        "chg1m": _f(_pct(close, c.iloc[-22])) if len(d) > 22 else None,
        "gapPct": _f(_pct(o.iloc[-1], c.iloc[-2])),
        **{f"ema{n}": _f(last[f"ema{n}"]) for n in EMAS},
        **{f"aboveEma{n}": bool(close > last[f"ema{n}"]) for n in (10, 20, 50, 200)},
        "emaAligned": bool(close > last.ema20 > last.ema50 > last.ema200),
        "emaCross": cross, "emaCrossCandles": cross_n,
        "emaDistPct": _f(_pct(close, last.ema20)),
        "rsi": _f(last.rsi, 1), "rsiMa": _f(last.rsiMa, 1),
        "rsiAboveMa": bool(last.rsi > last.rsiMa),
        "volume": int(v.iloc[-1]), "avgVolume20": _f(last.volAvg, 0),
        "volRatio": _f(v.iloc[-1] / last.volAvg) if last.volAvg else None,
        "w52HighDist": _f(_pct(close, h.iloc[-252:].max())),
        **{f"wEma{n}": _f(w[f"ema{n}"].iloc[-1]) for n in W_EMAS},
        "wRsi": _f(w.rsi.iloc[-1], 1),
        "wRsiAboveMa": bool(w.rsi.iloc[-1] > w.rsiMa.iloc[-1]),
        "wEmaCross": w_cross, "wEmaCrossCandles": w_cross_n,
        "dailyPivots": daily_p, "weeklyPivots": weekly_p, "monthlyPivots": monthly_p,
        "dailyZone": zone(close, daily_p),
        "monthlyZone": zone(close, monthly_p) if monthly_p else None,
        "nr4": bool(rng.iloc[-1] == rng.iloc[-4:].min()),
        "nr7": bool(rng.iloc[-1] == rng.iloc[-7:].min()),
        "isDoji": bool(rng.iloc[-1] > 0 and abs(close - o.iloc[-1]) <= 0.1 * rng.iloc[-1]),
        "marubozu": bool(rng.iloc[-1] > 0 and abs(close - o.iloc[-1]) >= 0.9 * rng.iloc[-1]),
        "baseHigh": _f(base_high), "baseLow": _f(base_low), "baseDepthPct": _f(base_depth),
        "breakoutPass": breakout,
        "breakoutDate": hits.index[0].date().isoformat() if len(hits) else None,
        "breakoutGain": _f(_pct(close, base_high)) if breakout else None,
        "isBaseBreakout": bool(breakout and base_depth is not None and base_depth <= 15),  # ours: tight base
        "wEmaAligned": bool(w_close > w_last.ema20 > w_last.ema50 > w_last.ema200),
        "wEmaDistPct": _f(_pct(w_close, w_last.ema20)),
        # ours: EMA 10/20/50 squeezed within 2% of price.
        "emaConverge": bool(np.ptp([last.ema10, last.ema20, last.ema50]) / close * 100 <= 2),
        "crossedPivot": bool(c.iloc[-2] < daily_p["pp"] <= close),
        "fractalHigh": _f(f_level), "fractalBreakout": f_break,
        "darvasTop": _f(d_top), "darvasBottom": _f(d_bottom), "darvasBreakout": d_break,
        "accumulationDetails": acc,
        "accumulationScore": int(sum(acc_checks)),
        "accumulationPass": sum(acc_checks) >= 4,
        "stage2Rules": stage2,
    }


# ---------- whole-universe pass ----------

def build_snapshot(frames: dict[str, pd.DataFrame], index_close: pd.Series,
                   universe: dict[str, dict], breadth_days: int = 260,
                   earnings: dict[str, list] | None = None) -> tuple[list[dict], list[dict]]:
    """frames: symbol -> raw daily OHLCV. Returns (rows, breadth history).

    Relative strength is cross-sectional: every symbol must be scored before any symbol can
    be ranked. That ordering is why this is a batch job and not a per-request computation.
    """
    rows: dict[str, dict] = {}
    daily: dict[str, pd.DataFrame] = {}
    for sym, raw in frames.items():
        raw = raw.dropna(subset=["close"])
        if len(raw) < 60:  # too new to say anything useful
            continue
        d = indicators(raw)
        w = indicators(resample(raw, "W-FRI"), emas=W_EMAS)
        m = resample(raw, "ME")
        meta = universe.get(sym, {})
        rows[sym] = {"symbol": sym, "name": meta.get("name"), "sector": meta.get("sector"),
                     "marketCap": meta.get("cap"), **symbol_row(d, w, m)}
        rows[sym]["ipo"] = len(raw) < 250
        rows[sym].update(earnings_reaction(raw.close, (earnings or {}).get(sym, [])))
        daily[sym] = d

    closes = pd.DataFrame({s: d.close for s, d in daily.items()}).sort_index()
    idx = index_close.reindex(closes.index).ffill()

    # Relative strength: stock N-day return minus Nifty 50 N-day return, ranked 1-99 per date.
    rs, rank = {}, {}
    for n in (5, 20, 50):
        rs[n] = closes.pct_change(n, fill_method=None).mul(100).sub(idx.pct_change(n, fill_method=None) * 100, axis=0)
        rank[n] = (rs[n].rank(axis=1, pct=True) * 98 + 1).round()
    # ours: tier = weighted blend of ranks, long horizon weighted most.
    score = 0.2 * rank[5] + 0.3 * rank[20] + 0.5 * rank[50]

    for sym, row in rows.items():
        def at(df, i=-1):
            s = df[sym].dropna()
            return s.iloc[i] if len(s) >= abs(i) else np.nan
        for n in (5, 20, 50):
            row[f"rs{n}"], row[f"rs{n}Rank"] = _f(at(rs[n])), _f(at(rank[n]), 0)
        sc = at(score)
        row["rsRankScore"] = _f(sc, 1)
        row["rsHist"] = [_f(at(score, i), 0) for i in (-31, -16, -6, -1)]  # T-30, T-15, T-5, T0
        row["rsTier"] = None if pd.isna(sc) else "A" if sc >= 80 else "B" if sc >= 60 else "C" if sc >= 40 else "D"
        delta = at(rank[20]) - at(rank[20], -16)
        row["rsRankTrend"] = "flat" if pd.isna(delta) or abs(delta) < 5 else ("up" if delta > 0 else "down")
        row["stage2Rules"]["rsPositive"] = bool((row["rs50"] or 0) > 0)
        row["stage2Score"] = sum(row["stage2Rules"].values())
        row["stage2Pass"] = row["stage2Score"] == 7

    return list(rows.values()), breadth(daily, closes, idx, universe, breadth_days)


def breadth(daily: dict[str, pd.DataFrame], closes: pd.DataFrame, idx: pd.Series,
            universe: dict[str, dict], days: int) -> list[dict]:
    """Market-health time series: % of stocks above key levels, per date, per cap bucket."""
    def frame(col):
        return pd.DataFrame({s: d[col] for s, d in daily.items()}).reindex(closes.index)

    e20, e200, r = frame("ema20"), frame("ema200"), frame("rsi")
    hi252 = pd.DataFrame({s: d.high.rolling(252, min_periods=120).max() for s, d in daily.items()}).reindex(closes.index)
    chg = closes.diff()

    def pct(cond, valid):
        n = valid.sum(axis=1)
        return ((cond & valid).sum(axis=1) / n.replace(0, np.nan) * 100).round(1)

    def block(cols):
        c = closes[cols]
        ups, downs = (chg[cols] > 0).sum(axis=1), (chg[cols] < 0).sum(axis=1)
        return pd.DataFrame({
            "pctAboveEma20": pct(c > e20[cols], e20[cols].notna()),
            "pctAboveEma200": pct(c > e200[cols], e200[cols].notna()),
            "pctRsiAbove60": pct(r[cols] > 60, r[cols].notna()),
            "pctNear52wHigh": pct(c >= 0.9 * hi252[cols], hi252[cols].notna()),
            "advDecRatio": (ups / downs.replace(0, np.nan)).round(2),
            "sampleSize": c.notna().sum(axis=1),
        })

    buckets = {"all": list(closes.columns)}
    for cap in ("Large", "Mid", "Small", "Micro"):
        cols = [s for s in closes.columns if universe.get(s, {}).get("cap") == cap]
        if cols:
            buckets[cap] = cols
    blocks = {k: block(v).iloc[-days:] for k, v in buckets.items()}

    out = []
    for i, dt in enumerate(blocks["all"].index):
        rec = {"date": dt.date().isoformat(), "niftyClose": _f(idx.get(dt))}
        for k, b in blocks.items():
            rec[k] = {c: (None if pd.isna(v) else (int(v) if c == "sampleSize" else float(v)))
                      for c, v in b.iloc[i].items()}
        out.append(rec)
    return out

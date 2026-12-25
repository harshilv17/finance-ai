"""Intraday strategies, risk limits, trading costs and the simulator behind backtests and paper trading.

Bars are 5-minute OHLCV frames indexed by IST start time. Every signal is computed from bars that have
closed; the simulator fills it at the next bar's open. The live runner calls the same signals(), size()
and charges(), so what is tested is what trades.
"""
from __future__ import annotations

from dataclasses import asdict, dataclass
from datetime import datetime, time, timedelta
from typing import Literal

import numpy as np
import pandas as pd
from pydantic import BaseModel, Field, field_validator, model_validator

BAR = timedelta(minutes=5)
STRATEGIES = {
    "orb": "Opening range breakout: trade the first close outside the opening range on above-average volume. Stop at the far side of the range.",
    "vwap": "VWAP reclaim: price closes back across the day's volume-weighted average price while EMA 9 is on the same side of EMA 21. Stop beyond the last 3 bars.",
    "prevday": "Previous-day breakout: first close beyond yesterday's high or low, on the right side of VWAP. Stop beyond the last 3 bars.",
}


class Config(BaseModel):
    strategy: Literal["orb", "vwap", "prevday"] = "orb"
    symbols: list[str] = Field(default=[], max_length=40)  # empty = the most traded F&O stocks of the last scan
    side: Literal["both", "long", "short"] = "both"
    capital: float = Field(100_000, ge=1_000, le=10_000_000)
    risk_pct: float = Field(0.5, gt=0, le=2)               # of capital lost when one stop is hit
    max_loss_pct: float = Field(1.5, gt=0, le=5)           # close everything and stop for the day
    max_positions: int = Field(3, ge=1, le=10)
    max_trades: int = Field(6, ge=1, le=30)                # per day
    target_r: float = Field(2.0, ge=0.5, le=10)            # target distance as a multiple of the stop distance
    range_minutes: Literal[15, 30, 60] = 15
    entry_until: time = time(14, 0)
    square_off: time = time(15, 10)                        # before the broker's own forced square-off
    slippage_pct: float = Field(0.05, ge=0, le=1)          # assumed on every market fill

    def entry_from(self) -> time:
        """The first moment a signal can exist: the opening range has to be complete."""
        return (datetime.combine(datetime.min, time(9, 15)) + timedelta(minutes=self.range_minutes + 5)).time()

    @field_validator("symbols")
    @classmethod
    def _clean(cls, v: list[str]) -> list[str]:
        return list(dict.fromkeys(s.strip().upper() for s in v if s.strip()))

    @model_validator(mode="after")
    def _times(self):
        if not time(9, 30) <= self.entry_until < self.square_off <= time(15, 15):
            raise ValueError("entries must stop before the square-off, and the square-off must be by 15:15")
        return self


@dataclass
class Signal:
    i: int          # index of the bar whose close produced it
    side: int       # 1 buy, -1 sell short
    price: float
    stop: float


@dataclass
class Trade:
    symbol: str
    side: int
    qty: int
    entry_at: str
    entry: float
    stop: float
    target: float
    exit_at: str = ""
    exit: float = 0.0
    reason: str = ""
    gross: float = 0.0
    costs: float = 0.0
    net: float = 0.0


def charges(buy: float, sell: float) -> float:
    """Zerodha's equity intraday charges for one round trip. ponytail: rates as of Dec 2026, checked on
    zerodha.com except the NSE transaction charge, which is the last figure we know. Update here if they change."""
    brokerage = min(20, 0.0003 * buy) + min(20, 0.0003 * sell)
    stt, stamp = 0.00025 * sell, 0.00003 * buy
    exchange, sebi = 0.0000307 * (buy + sell), 0.000001 * (buy + sell)
    return round(brokerage + stt + stamp + exchange + sebi + 0.18 * (brokerage + exchange + sebi), 2)


def size(price: float, stop: float, cfg: Config) -> int:
    """Shares that lose risk_pct of capital at the stop, never costing more than one position's share of
    capital. No leverage: all positions together cost at most the capital."""
    risk = abs(price - stop)
    if risk <= 0 or price <= 0:
        return 0
    return int(min(cfg.capital * cfg.risk_pct / 100 / risk, cfg.capital / cfg.max_positions / price))


def _ema(x: np.ndarray, n: int) -> np.ndarray:
    return pd.Series(x).ewm(span=n, adjust=False).mean().to_numpy()


def signals(day: pd.DataFrame, prev: dict | None, cfg: Config) -> list[Signal]:
    """Every signal in one stock's day so far, oldest first. Uses only bars up to each signal's own."""
    o, h, l, c, v = (day[k].to_numpy(float) for k in ("open", "high", "low", "close", "volume"))
    n = len(c)
    first = cfg.range_minutes // 5
    if n <= first or day.index[0].time() != time(9, 15):  # a day that starts late has no real opening range
        return []
    vol = np.cumsum(v)
    vwap = np.cumsum((h + l + c) / 3 * v) / np.where(vol > 0, vol, np.nan)
    out: list[Signal] = []

    def add(i: int, side: int, stop: float) -> None:
        gap = side * (c[i] - stop) / c[i] * 100
        if 0.2 <= gap <= 3 and cfg.side in ("both", "long" if side > 0 else "short"):  # too tight is noise, too wide is not a day trade
            out.append(Signal(i, side, float(c[i]), round(float(stop), 2)))

    if cfg.strategy == "orb":
        hi, lo = h[:first].max(), l[:first].min()
        busy = v > vol / np.arange(1, n + 1)
        up = [i for i in range(first, n) if c[i] > hi and busy[i]][:1]
        down = [i for i in range(first, n) if c[i] < lo and busy[i]][:1]
        for i, side in sorted([(i, 1) for i in up] + [(i, -1) for i in down])[:1]:  # the first break only
            add(i, side, lo if side > 0 else hi)
    elif cfg.strategy == "vwap":
        fast, slow = _ema(c, 9), _ema(c, 21)
        for i in range(max(first, 6), n):
            side = 1 if c[i - 1] <= vwap[i - 1] and c[i] > vwap[i] else -1 if c[i - 1] >= vwap[i - 1] and c[i] < vwap[i] else 0
            if side and side * (fast[i] - slow[i]) > 0:
                add(i, side, l[i - 2:i + 1].min() if side > 0 else h[i - 2:i + 1].max())
    elif prev:
        for side, level in ((1, prev["high"]), (-1, prev["low"])):
            i = next((i for i in range(first, n) if side * (c[i] - level) > 0 and side * (c[i - 1] - level) <= 0), None)
            if i is not None and side * (c[i] - vwap[i]) > 0:
                add(i, side, l[i - 2:i + 1].min() if side > 0 else h[i - 2:i + 1].max())
    return sorted(out, key=lambda s: s.i)


def simulate(day: dict[str, pd.DataFrame], prev: dict[str, dict], cfg: Config) -> list[Trade]:
    """One day across all stocks, bar by bar. Pessimistic where a bar is ambiguous: if both stop and target
    were touched the stop counts, and a gap through the stop fills at the worse open."""
    slip = cfg.slippage_pct / 100
    bars = {s: {k: d[k].to_numpy(float) for k in ("open", "high", "low", "close")} for s, d in day.items() if len(d)}
    where = {s: {t: i for i, t in enumerate(day[s].index)} for s in bars}
    todo: dict[datetime, list[tuple[str, Signal]]] = {}
    for s in bars:
        for sig in signals(day[s], prev.get(s), cfg):
            todo.setdefault(day[s].index[sig.i], []).append((s, sig))

    live: dict[str, Trade] = {}
    done: list[Trade] = []
    pending: list[tuple[str, Signal]] = []
    halted = False

    def close(tr: Trade, t: datetime, price: float, why: str, market: bool) -> None:
        tr.exit = round(price * (1 - tr.side * slip) if market else price, 2)
        tr.exit_at, tr.reason = t.isoformat(), why
        tr.gross = round(tr.side * (tr.exit - tr.entry) * tr.qty, 2)
        buy, sell = (tr.entry, tr.exit) if tr.side > 0 else (tr.exit, tr.entry)
        tr.costs = charges(buy * tr.qty, sell * tr.qty)
        tr.net = round(tr.gross - tr.costs, 2)
        done.append(live.pop(tr.symbol))

    for t in sorted({t for d in day.values() for t in d.index}):
        at = lambda s, k: bars[s][k][where[s][t]]  # noqa: E731
        for s, sig in pending:
            if halted or s in live or t not in where[s] or t.time() >= cfg.square_off:
                continue
            if len(live) >= cfg.max_positions or len(live) + len(done) >= cfg.max_trades:
                continue
            price = round(at(s, "open") * (1 + sig.side * slip), 2)
            qty = size(price, sig.stop, cfg)
            if qty and sig.side * (price - sig.stop) > 0:  # else it opened beyond its own stop
                live[s] = Trade(s, sig.side, qty, t.isoformat(), price, sig.stop,
                                round(price + sig.side * cfg.target_r * abs(price - sig.stop), 2))
        pending = []
        for s, tr in list(live.items()):
            if t not in where[s]:
                continue
            op, worst, best = at(s, "open"), at(s, "low" if tr.side > 0 else "high"), at(s, "high" if tr.side > 0 else "low")
            if t.time() >= cfg.square_off:
                close(tr, t, op, "square-off", True)
            elif tr.side * (worst - tr.stop) <= 0:
                close(tr, t, min(op, tr.stop) if tr.side > 0 else max(op, tr.stop), "stop", True)
            elif tr.side * (best - tr.target) >= 0:
                close(tr, t, tr.target, "target", False)
        mark = lambda tr: tr.side * (at(tr.symbol, "close") - tr.entry) * tr.qty if t in where[tr.symbol] else 0  # noqa: E731
        if not halted and sum(x.net for x in done) + sum(map(mark, live.values())) <= -cfg.capital * cfg.max_loss_pct / 100:
            halted = True
            for tr in list(live.values()):
                if t in where[tr.symbol]:
                    close(tr, t, at(tr.symbol, "close"), "daily loss limit", True)
        if t.time() < cfg.entry_until:
            pending = todo.get(t, [])
    for tr in list(live.values()):  # data ended early (or the day is still running)
        close(tr, day[tr.symbol].index[-1], bars[tr.symbol]["close"][-1], "open at last bar", True)
    return done


def by_day(bars: dict[str, pd.DataFrame]) -> list[tuple[str, dict[str, pd.DataFrame], dict[str, dict]]]:
    """[(date, {symbol: that day's bars}, {symbol: previous day's high and low})], oldest first."""
    split = {s: {d: g for d, g in df.groupby(df.index.date)} for s, df in bars.items()}
    out, last = [], {}
    for d in sorted({d for days in split.values() for d in days}):
        today = {s: days[d] for s, days in split.items() if d in days}
        out.append((d.isoformat(), today, dict(last)))
        last |= {s: {"high": float(g.high.max()), "low": float(g.low.min())} for s, g in today.items()}
    return out


def backtest(bars: dict[str, pd.DataFrame], cfg: Config) -> dict:
    days, trades = [], []
    for d, today, prev in by_day(bars):
        got = simulate(today, prev, cfg)
        trades += got
        days.append({"date": d, "net": round(sum(t.net for t in got), 2), "trades": len(got)})
    return {"stats": stats(trades, days, cfg.capital), "days": days, "trades": [asdict(t) for t in trades]}


def stats(trades: list[Trade], days: list[dict], capital: float) -> dict:
    net = np.array([t.net for t in trades])
    curve = np.cumsum([d["net"] for d in days]) if days else np.array([0.0])
    wins, losses = net[net > 0], net[net <= 0]
    r2 = lambda x: round(float(x), 2)  # noqa: E731
    return {
        "days": len(days), "trades": len(trades), "net": r2(net.sum()), "netPct": r2(net.sum() / capital * 100),
        "gross": r2(sum(t.gross for t in trades)), "costs": r2(sum(t.costs for t in trades)),
        "winRate": r2(len(wins) / len(net) * 100) if len(net) else None,
        "avgWin": r2(wins.mean()) if len(wins) else None, "avgLoss": r2(losses.mean()) if len(losses) else None,
        "profitFactor": r2(wins.sum() / -losses.sum()) if len(losses) and losses.sum() < 0 else None,
        "maxDrawdown": r2((np.maximum.accumulate(np.maximum(curve, 0)) - curve).max()),
        "greenDays": int(sum(d["net"] > 0 for d in days)), "redDays": int(sum(d["net"] < 0 for d in days)),
    }

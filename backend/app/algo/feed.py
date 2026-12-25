"""5-minute bars for backtests and paper trading (Yahoo, about 60 days, up to 15 minutes delayed),
and the default stock list."""
from __future__ import annotations

import time as clock
from datetime import date

import pandas as pd
import yfinance as yf

from app.screener import store
from app.screener.markets import yahoo

DEFAULT_STOCKS = 25
_cache: dict[tuple, tuple[float, dict]] = {}


def default_symbols() -> list[str]:
    """The most traded F&O stocks of the last scan: liquid enough that a small market order barely moves them."""
    snap = store.latest_snapshot("IN")
    rows = [r for r in snap["rows"] if r.get("fno")] if snap else []
    return [r["symbol"] for r in sorted(rows, key=lambda r: -(r.get("turnoverCr") or 0))[:DEFAULT_STOCKS]]


def yahoo_bars(symbols: list[str], days: int) -> dict[str, pd.DataFrame]:
    """{symbol: frame}. Cached for 5 minutes so changing one setting does not download everything again."""
    key = (tuple(sorted(symbols)), days)
    if (hit := _cache.get(key)) and clock.monotonic() - hit[0] < 300:
        return hit[1]
    tickers = {yahoo(s): s for s in symbols}
    raw = yf.download(list(tickers), interval="5m", period=f"{days}d", auto_adjust=False, group_by="ticker",
                      threads=True, progress=False)
    have, out = set(raw.columns.get_level_values(0)), {}
    for t, s in tickers.items():
        if t in have and len(df := raw[t].dropna(subset=["Close"]).rename(columns=str.lower)):
            df.index = df.index.tz_convert("Asia/Kolkata")
            out[s] = df[["open", "high", "low", "close", "volume"]].between_time("09:15", "15:25")
    _cache.clear()  # ponytail: remembers only the last request; an LRU if several people ever use this
    _cache[key] = (clock.monotonic(), out)
    return out


def prev_day(symbols: list[str], today: date) -> dict[str, dict]:
    """Yesterday's high and low from the nightly scan's candles."""
    with store.db() as c:
        rows = c.execute("""select distinct on (symbol) symbol, high, low from candles
                            where symbol = any(%s) and d < %s and d > %s::date - 10 order by symbol, d desc""",
                         (symbols, today, today)).fetchall()
    return {s: {"high": h, "low": low} for s, h, low in rows}

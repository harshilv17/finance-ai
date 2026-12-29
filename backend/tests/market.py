"""A made-up market in place of Yahoo and NSE, the same on every run. The scan tests use it, and

    DATABASE_URL=... REDIS_URL=... python -m tests.market IN

fills an empty database with it for the browser checks. Never point that at a database you want to keep."""
from __future__ import annotations

import dataclasses
import sys
import zlib
from datetime import date, timedelta
from types import SimpleNamespace

import numpy as np
import pandas as pd

from app.screener import job, store
from app.screener.markets import MARKETS

FRIDAY = date.today() - timedelta(days=(date.today().weekday() - 4) % 7 or 7)  # the last one that is surely over
DAYS = pd.bdate_range(end=FRIDAY, periods=420, name="Date")
SECTORS = ["Healthcare", "Financial Services", "Information Technology", "Capital Goods", "Chemicals", "Power"]
CAPS = ["Large", "Mid", "Small", "Micro", "Nano"]


def stocks(market: str, n: int) -> dict[str, dict]:
    """The stock list as markets.load_india and load_us return it."""
    names = ["TCS", "RELIANCE"] if market == "IN" else ["AAPL.US", "BRK-B.US"]
    names += [f"{'IN' if market == 'IN' else 'US'}{i:03}{'' if market == 'IN' else '.US'}" for i in range(2, n)]
    return {s: {"name": f"{s.removesuffix('.US').title()} Company", "sector": SECTORS[i % 6], "cap": CAPS[i % 5], "series": "EQ",
                "exch": "NSE" if market == "IN" else "NYSE", "fno": market == "IN" and i % 5 == 0,
                "quote": {"mcapCr": round(90_000 / (i + 1), 1), "pe": 10 + i % 40, "pb": 1 + i % 9, "divY": 1.0},
                "earnings": [(FRIDAY + timedelta(days=2 + i % 60)).isoformat()]} for i, s in enumerate(names)}


def prices(ticker: str) -> pd.DataFrame:
    """Every tenth stock breaks out on the last day, every tenth loses its uptrend, every tenth starts one."""
    rng, n = np.random.default_rng(zlib.crc32(ticker.encode())), len(DAYS)
    kind = zlib.crc32(ticker.encode()) % 10
    index = ticker.startswith("^") or ticker.startswith("NIFTY")
    drift, noise = (0.0003, 0.004) if index else {0: (0, 0.004), 1: (0.003, 0.004), 2: (0.003, 0.004)}.get(kind, (0.0007, 0.02))
    close = rng.uniform(80, 3000) * np.exp(np.cumsum(rng.normal(drift, noise, n)))
    volume = rng.uniform(0.8, 1.2, n) * (2e8 if zlib.crc32(ticker.encode()) % 7 else 1e3) / close[-1]  # one in seven hardly trades
    if not index and kind < 3:
        if kind == 0:
            close[-1] = close[-60:].max() * 1.05
        elif kind == 1:
            close[-1] *= 0.7
        else:
            close[-2] *= 0.75
        volume[-1] *= 3
    return pd.DataFrame({"Open": close * 0.998, "High": close * 1.004, "Low": close * 0.994, "Close": close, "Volume": volume.round()}, index=DAYS)


class Yahoo:
    """Stands in for the yfinance module. missing: tickers it has nothing for. days: how many sessions have happened.
    split: tickers whose whole history now reads at a fifth. down: refuse everything."""

    def __init__(self, days: int = len(DAYS)):
        self.days, self.missing, self.split, self.down, self.asked = days, set(), set(), False, []

    def download(self, tickers, start=None, period=None, **_):
        if self.down:
            raise ConnectionError("Yahoo refused")
        self.asked.append((start and str(start), sorted(tickers)))
        got = {}
        for t in set(tickers) - self.missing:
            df = prices(t).iloc[:self.days]
            if t in self.split:
                df = df.assign(**{c: df[c] / 5 for c in ("Open", "High", "Low", "Close")})
            got[t] = df.loc[str(start):] if start else df
        return pd.concat(got, axis=1) if got else pd.DataFrame(columns=pd.MultiIndex.from_tuples([], names=["t", "f"]))

    def Ticker(self, ticker):  # noqa: N802
        if self.down:
            raise ConnectionError("Yahoo refused")
        i = zlib.crc32(ticker.encode())
        return SimpleNamespace(info={"debtToEquity": i % 150, "returnOnEquity": i % 40 / 100, "operatingMargins": 0.2, "profitMargins": 0.1,
                                     "revenueGrowth": i % 50 / 100, "earningsGrowth": i % 60 / 100},
                               get_earnings_dates=lambda limit: None)


def no_nse():
    raise ConnectionError("no NSE in tests")


def install(put, put_item, source: Yahoo, size: int) -> None:
    """put and put_item: setattr and dict.__setitem__, or monkeypatch's versions that undo themselves."""
    for m in ("IN", "US"):
        put_item(MARKETS, m, dataclasses.replace(MARKETS[m], load=lambda m=m: stocks(m, size)))
    put(job, "yf", source)
    put(job.holdings, "client", no_nse)


if __name__ == "__main__":  # one market a run, so two can go side by side, each with its own Redis database for the run lock
    market = sys.argv[1]
    install(setattr, dict.__setitem__, Yahoo(), {"IN": 700, "US": 250}[market])
    store.init()
    assert not store.load_universe(market), f"this database already has {market} stocks"
    meta = job.run(market)
    print(market, meta["scanDate"], meta["total"], "stocks,", meta["breakoutPassed"], "breakouts,", meta["seconds"], "s")

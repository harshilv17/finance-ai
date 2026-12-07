"""Nightly scan: universe -> ingest OHLCV -> engine -> publish.

    python -m app.screener.job          # cron after NSE close, e.g. 30 16 * * 1-5 (IST)

Ingest is incremental: each symbol re-fetches from (last stored date - 5 days), so a missed
night or a revised bar self-heals. First run backfills 5 years.
"""
from __future__ import annotations

import io
import logging
import time
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timezone
from pathlib import Path

import httpx
import pandas as pd
import yfinance as yf

from app.screener import engine, store

log = logging.getLogger("screener")

DATA = Path(__file__).resolve().parents[2] / "data"
NSE_LIST = "https://archives.nseindia.com/content/indices/{}.csv"
CAP_LISTS = {"ind_nifty100list": "Large", "ind_niftymidcap150list": "Mid", "ind_niftysmallcap250list": "Small",
             "ind_niftymicrocap250_list": "Micro"}
# ponytail: Nifty Total Market (750) because NSE publishes it with a sector per stock. A wider
# universe (all NSE equities, EQUITY_L.csv) has no sector column; add a sector source first.
UNIVERSE_LIST, UNIVERSE_NAME = "ind_niftytotalmarket_list", "NIFTY TOTAL MARKET"
INDEX_TICKER, INDEX_SYMBOL = "^NSEI", "NIFTY50"
CHUNK = 100


def _csv(name: str) -> pd.DataFrame:
    """Fetch an NSE index constituent list; fall back to the last cached copy if NSE is down."""
    path = DATA / f"{name}.csv"
    try:
        r = httpx.get(NSE_LIST.format(name), headers={"User-Agent": "Mozilla/5.0"}, timeout=20)
        r.raise_for_status()
        DATA.mkdir(exist_ok=True)
        path.write_bytes(r.content)
    except Exception as e:
        if not path.exists():
            raise
        log.warning("using cached %s (%s)", name, e)
    return pd.read_csv(path)


def load_universe() -> dict[str, dict]:
    base = _csv(UNIVERSE_LIST).rename(columns={"Company Name": "name"})
    cap = {s: c for name, c in CAP_LISTS.items() for s in _csv(name)["Symbol"]}
    return {r.Symbol: {"name": r.name, "sector": r.Industry, "cap": cap.get(r.Symbol)}
            for r in base.itertuples()}


def _download(tickers: list[str], **kw) -> pd.DataFrame:
    """yfinance batch download -> long frame (symbol, d, ohlcv)."""
    raw = yf.download(tickers, interval="1d", auto_adjust=False, group_by="ticker",
                      threads=True, progress=False, **kw)
    out = []
    for t in tickers:
        if t not in raw.columns.get_level_values(0):
            continue
        df = raw[t].dropna(subset=["Close"]).rename(columns=str.lower)
        if df.empty:
            continue
        df = df.reset_index().rename(columns={"Date": "d"})
        df["d"] = df["d"].dt.date
        df["symbol"] = INDEX_SYMBOL if t == INDEX_TICKER else t.removesuffix(".NS")
        df["volume"] = df["volume"].fillna(0).astype("int64")
        out.append(df[["symbol", "d", "open", "high", "low", "close", "volume"]])
    return pd.concat(out) if out else pd.DataFrame()


def ingest(symbols: list[str], progress) -> int:
    last = store.last_dates()
    tickers = [f"{s}.NS" for s in symbols] + [INDEX_TICKER]
    # Group by start date so a normal night is one small download per chunk.
    groups: dict[str | None, list[str]] = {}
    for t in tickers:
        d = last.get(INDEX_SYMBOL if t == INDEX_TICKER else t.removesuffix(".NS"))
        start = (pd.Timestamp(d) - pd.Timedelta(days=5)).date().isoformat() if d else None
        groups.setdefault(start, []).append(t)

    jobs = [(start, ts[i:i + CHUNK]) for start, ts in groups.items() for i in range(0, len(ts), CHUNK)]
    rows = 0
    for i, (start, chunk) in enumerate(jobs, 1):
        df = _download(chunk, **({"start": start} if start else {"period": "5y"}))
        rows += store.upsert_candles(df)
        progress(i, len(jobs))
    return rows


def _earnings_dates(sym: str) -> list[str] | None:
    """Results dates (past + scheduled) in IST. None = fetch failed, retry next scan."""
    try:
        df = yf.Ticker(f"{sym}.NS").get_earnings_dates(limit=12)
    except Exception as e:
        log.warning("earnings %s: %s", sym, e)
        return None
    if df is None or df.empty:
        return []
    return sorted({x.date().isoformat() for x in df.index.tz_convert("Asia/Kolkata")})


FUND_KEYS = {  # row field -> tools._ratios key
    "mcapCr": "marketCapCr", "pe": "trailingPE", "pb": "priceToBook", "roe": "roePct",
    "opm": "operatingMarginPct", "npm": "profitMarginPct", "revG": "revenueGrowthYoYPct",
    "epsG": "earningsGrowthYoYPct", "de": "debtToEquityPct", "divY": "dividendYieldPct",
}


def _fundamentals(sym: str) -> dict | None:
    """Key ratios from Yahoo. None = fetch failed, retry next scan."""
    from app.research.tools import _ratios  # ponytail: same ratio math the research agent uses
    try:
        info = yf.Ticker(f"{sym}.NS").info or {}
    except Exception as e:
        log.warning("fundamentals %s: %s", sym, e)
        return None
    r = _ratios(info)
    return {k: r.get(v) for k, v in FUND_KEYS.items()}


def ingest_fundamentals(symbols: list[str], progress) -> None:
    """Same pacing as results dates: weekly refresh, 2 threads, stop after 10 straight failures."""
    stale = store.stale_fundamentals(symbols)
    ex, fails = ThreadPoolExecutor(2), 0
    try:
        for i, (sym, data) in enumerate(zip(stale, ex.map(_fundamentals, stale)), 1):
            fails = 0 if data is not None else fails + 1
            if fails >= 10:
                log.warning("fundamentals: rate limited, %d symbols left for the next scan", len(stale) - i)
                break
            if data is not None:
                store.save_fundamentals(sym, data)
            if i % 25 == 0 or i == len(stale):
                progress(i, len(stale))
    finally:
        ex.shutdown(wait=False, cancel_futures=True)


def ingest_earnings(symbols: list[str], progress) -> None:
    """Refresh results dates weekly; they only change once a quarter."""
    stale = store.stale_earnings(symbols)
    # ponytail: yfinance's unofficial endpoint rate-limits after ~400 calls. 2 threads, and give
    # up after 10 straight failures; whatever is left stays stale and is picked up next scan.
    ex, fails = ThreadPoolExecutor(2), 0
    try:
        for i, (sym, dates) in enumerate(zip(stale, ex.map(_earnings_dates, stale)), 1):
            fails = 0 if dates is not None else fails + 1
            if fails >= 10:
                log.warning("earnings: rate limited, %d symbols left for the next scan", len(stale) - i)
                break
            if dates is not None:
                store.save_earnings(sym, dates)
            if i % 25 == 0 or i == len(stale):
                progress(i, len(stale))
    finally:
        ex.shutdown(wait=False, cancel_futures=True)


def run() -> dict:
    if not store.acquire_lock():
        raise RuntimeError("scan already running")
    started = datetime.now(timezone.utc).isoformat()
    t0 = time.monotonic()

    def status(**kw):
        store.set_status(startedAt=started, **kw)

    store.R.delete(store.K_STATUS)
    try:
        store.init()
        status(status="running", stage="universe", message="Loading index constituents")
        universe = load_universe()
        store.save_universe(universe)

        rows = ingest(list(universe), lambda i, n: status(
            status="running", stage="ingest", done=i, total=n, message=f"Downloading prices {i}/{n}"))

        ingest_earnings(list(universe), lambda i, n: status(
            status="running", stage="earnings", done=i, total=n, message=f"Fetching results dates {i}/{n}"))

        ingest_fundamentals(list(universe), lambda i, n: status(
            status="running", stage="fundamentals", done=i, total=n, message=f"Fetching fundamentals {i}/{n}"))

        status(status="running", stage="compute", message="Computing indicators + RS ranks")
        candles = store.load_candles()
        frames = {s: g.set_index("d").drop(columns="symbol") for s, g in candles.groupby("symbol", observed=True)}
        index_close = frames.pop(INDEX_SYMBOL).close
        frames = {s: f for s, f in frames.items() if s in universe}
        snap_rows, breadth = engine.build_snapshot(frames, index_close, universe, earnings=store.load_earnings())

        funds = store.load_fundamentals()
        empty = dict.fromkeys(FUND_KEYS)
        for r in snap_rows:
            r.update(funds.get(r["symbol"], empty))

        scan_date = max(r["candleDate"] for r in snap_rows)
        meta = {
            "scanDate": scan_date, "scanTime": datetime.now(timezone.utc).isoformat(),
            "universe": UNIVERSE_NAME, "total": len(snap_rows),
            "stage2Passed": sum(r["stage2Pass"] for r in snap_rows),
            "breakoutPassed": sum(r["breakoutPass"] for r in snap_rows),
            "accumulationPassed": sum(r["accumulationPass"] for r in snap_rows),
            "candlesUpserted": rows, "seconds": round(time.monotonic() - t0, 1),
        }
        status(status="running", stage="publish", message="Saving snapshot")
        store.save_snapshot(meta, snap_rows, breadth)
        status(status="idle", stage="done", message="Ready", finishedAt=datetime.now(timezone.utc).isoformat(),
               snapshotId=meta["id"], seconds=meta["seconds"])
        return meta
    except Exception as e:
        status(status="error", stage="failed", message=str(e))
        raise
    finally:
        store.release_lock()


if __name__ == "__main__":
    from dotenv import load_dotenv

    load_dotenv()
    logging.basicConfig(level=logging.INFO)
    print(run())

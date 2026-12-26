"""Nightly scan of one market: stock lists -> prices -> engine -> publish.

    python -m app.screener.job IN       # after the NSE close
    python -m app.screener.job US       # after the New York close

Prices are incremental: each stock refetches from a few days before its last stored bar, so a missed
night or a revised bar self-heals. The first run backfills 5 years.
"""
from __future__ import annotations

import logging
import os
import time
from concurrent.futures import ThreadPoolExecutor
from contextlib import closing
from datetime import date, datetime, timedelta, timezone

import pandas as pd
import yfinance as yf

from app.screener import engine, holdings, store
from app.screener.markets import MARKETS, Market, market_of, yahoo

log = logging.getLogger("screener")

INDEX_FIELDS = ("symbol", "name", "currentClose", "chg1d", "chg1w", "chg1m", "w52HighDist", "rsi", "rsiAboveMa",
                "emaDistPct", "ema10", "ema20", "ema50", "ema200", "crosses", "dailyZone", "weeklyZone",
                "rsRankScore", "rsHist")
CHUNK = 200
SLOW_PER_NIGHT = int(os.getenv("SLOW_PER_NIGHT", "500"))  # stocks whose full ratios are refetched each night, biggest first


def with_known(fresh: dict[str, dict], known: dict[str, dict]) -> dict[str, dict]:
    """Fill gaps from the last good list. Yahoo sometimes refuses its screener for a while; that must not
    empty the market or strip sectors. A normal day's few delistings are not a gap."""
    for s, x in fresh.items():
        if not x["sector"] and s in known:
            x["sector"] = known[s]["sector"]
    if len(fresh) < 0.9 * len(known):
        log.warning("stock list has %d of the usual %d; keeping the rest from last time", len(fresh), len(known))
        return {**known, **fresh}
    return fresh


def drop_open_bar(df: pd.DataFrame, now: datetime, m: Market) -> pd.DataFrame:
    """Leave out today's bar until the session has closed. A scan can start late, during the next
    session, when Yahoo's "daily" bar is still moving."""
    now = now.astimezone(m.tz)
    return df if df.empty or now.time() >= m.close else df[df.d != now.date()]


def rescaled(new: pd.DataFrame, stored: pd.DataFrame) -> list[str]:
    """Symbols whose stored closes no longer match Yahoo's for the same dates. After a split or bonus
    Yahoo restates all history, but the nightly fetch only covers the last 5 days, so without a
    full refetch the old bars stay on the old scale and every average and return is wrong."""
    if new.empty or stored.empty:
        return []
    m = new.merge(stored, on=["symbol", "d"], suffixes=("", "_old"))
    return sorted(m[(m.close / m.close_old - 1).abs() > 0.15].symbol.unique())


def _download(m: Market, tickers: dict[str, str], **kw) -> pd.DataFrame:
    """{Yahoo ticker: our symbol} -> long frame (symbol, d, ohlcv)."""
    raw = yf.download(list(tickers), interval="1d", auto_adjust=False, group_by="ticker",
                      threads=True, progress=False, **kw)
    have = set(raw.columns.get_level_values(0))
    out = []
    for t, sym in tickers.items():
        if t not in have:
            continue
        df = raw[t].dropna(subset=["Close"]).rename(columns=str.lower)
        df = df[df.close > 0]
        if df.empty:
            continue
        df = df.reset_index().rename(columns={"Date": "d"})
        df["d"] = df["d"].dt.date
        df["symbol"] = sym
        df["volume"] = df["volume"].fillna(0).astype("int64")
        out.append(df[["symbol", "d", "open", "high", "low", "close", "volume"]])
    return drop_open_bar(pd.concat(out), datetime.now(timezone.utc), m) if out else pd.DataFrame()


def fetch_from(last: date | None, today: date) -> str | None:
    """Where a stock's next download starts. None = never seen, so take the full 5 years.
    Rounded to a week (a month for long-idle stocks) so thousands of thinly traded stocks,
    each with its own last bar, still share a few big downloads."""
    if last is None:
        return None
    start = last - timedelta(days=5)
    start -= timedelta(days=start.weekday())
    return (start if (today - last).days <= 21 else start.replace(day=1)).isoformat()


def ingest(m: Market, symbols: list[str], progress) -> int:
    last, today = store.last_dates(), datetime.now(m.tz).date()
    tickers = {yahoo(s): s for s in symbols} | {t: sym for t, (sym, _) in m.indices.items()}
    groups: dict[str | None, list[str]] = {}
    for t, s in tickers.items():
        groups.setdefault(fetch_from(last.get(s), today), []).append(t)

    jobs = [(start, {t: tickers[t] for t in ts[i:i + CHUNK]}) for start, ts in groups.items() for i in range(0, len(ts), CHUNK)]
    rows = 0
    for i, (start, chunk) in enumerate(jobs, 1):
        df = _download(m, chunk, **({"start": start} if start else {"period": "5y"}))
        # Compare with what is stored before overwriting it, or a restated price would look unchanged.
        stale = rescaled(df, store.closes_since(list(chunk.values()), start)) if start else []
        rows += store.upsert_candles(df)
        if stale:
            log.info("restated by Yahoo, refetching all history: %s", ", ".join(stale))
            # From the first stored bar, not "5y": anything older would stay on the old scale.
            again = {t: s for t, s in chunk.items() if s in stale}
            rows += store.upsert_candles(_download(m, again, start=store.first_date(stale)))
        progress(i, len(jobs))
    return rows


def _earnings_dates(sym: str) -> list[str] | None:
    """Results dates (past + scheduled) in the market's own time zone. None = fetch failed, retry next scan."""
    try:
        df = yf.Ticker(yahoo(sym)).get_earnings_dates(limit=12)
    except Exception as e:
        log.warning("earnings %s: %s", sym, e)
        return None
    if df is None or df.empty:
        return []
    return sorted({x.date().isoformat() for x in df.index.tz_convert(MARKETS[market_of(sym)].tz)})


FUND_KEYS = {  # row field -> tools._ratios key
    "mcapCr": "marketCapCr", "pe": "trailingPE", "pb": "priceToBook", "roe": "roePct",
    "opm": "operatingMarginPct", "npm": "profitMarginPct", "revG": "revenueGrowthYoYPct",
    "epsG": "earningsGrowthYoYPct", "de": "debtToEquityPct", "divY": "dividendYieldPct",
}


def _fundamentals(sym: str) -> dict | None:
    """Key ratios from Yahoo. None = fetch failed, retry next scan."""
    from app.research.tools import _ratios  # ponytail: same ratio math the research agent uses
    try:
        info = yf.Ticker(yahoo(sym)).info or {}
    except Exception as e:
        log.warning("fundamentals %s: %s", sym, e)
        return None
    r = _ratios(info, MARKETS[market_of(sym)].unit)
    return {k: r.get(v) for k, v in FUND_KEYS.items()}


def _refresh(label: str, stale: list[str], fetch, save, progress) -> None:
    """Refetch stale per-symbol data politely.
    ponytail: yfinance's unofficial endpoint rate-limits after ~400 calls. 2 threads, and give
    up after 10 straight failures; whatever is left stays stale and is picked up next scan."""
    ex, fails = ThreadPoolExecutor(2), 0
    try:
        for i, (sym, data) in enumerate(zip(stale, ex.map(fetch, stale)), 1):
            fails = 0 if data is not None else fails + 1
            if fails >= 10:
                log.warning("%s: rate limited, %d symbols left for the next scan", label, len(stale) - i)
                break
            if data is not None:
                save(sym, data)
            if i % 25 == 0 or i == len(stale):
                progress(i, len(stale))
    finally:
        ex.shutdown(wait=False, cancel_futures=True)


def ingest_holdings(symbols: list[str], progress) -> None:
    """Fund holdings are a nice-to-have: NSE refusing this machine must not fail the scan."""
    stale = store.stale("holdings", symbols, holdings.REFRESH_DAYS)[:600]  # about 8 minutes; the rest follow on later nights
    if not stale:
        return
    try:
        client = holdings.client()
    except Exception as e:
        log.warning("holdings: NSE unreachable (%s)", e)
        return
    with closing(client):  # not `with client`: httpx refuses to re-enter one that has made a request
        _refresh("holdings", stale, lambda s: holdings.fetch(client, s),
                 lambda s, d: store.save_json("holdings", s, d), progress)


def run(market: str = "IN") -> dict:
    if not store.acquire_lock():
        raise RuntimeError("scan already running")
    m = MARKETS[market]
    started = datetime.now(timezone.utc).isoformat()
    t0 = time.monotonic()

    def status(**kw):
        store.keep_lock()
        store.set_status(startedAt=started, market=market, **kw)

    store.R.delete(store.K_STATUS)
    try:
        store.init()
        status(status="running", stage="universe", message="Loading stock lists")
        universe = with_known(m.load(), store.load_universe(market))
        if not universe:
            raise RuntimeError("no stock list: Yahoo is refusing requests, try again later")
        store.save_universe(universe)
        symbols = list(universe)

        def step(stage: str, what: str):
            return lambda i, n: status(status="running", stage=stage, done=i, total=n, message=f"Fetching {what} {i}/{n}")

        rows = ingest(m, symbols, step("ingest", "prices"))

        # The stock lists already carry market cap, P/E, P/B, yield and the nearest results date for everyone.
        # Margins, growth, debt and older results dates need one request per stock, so they rotate.
        store.add_earnings({s: x["earnings"] for s, x in universe.items() if x.get("earnings")})
        by_size = sorted(symbols, key=lambda s: -(universe[s].get("quote", {}).get("mcapCr") or 0))
        _refresh("earnings", store.stale("earnings", by_size, 21)[:SLOW_PER_NIGHT], _earnings_dates, store.save_earnings,
                 step("earnings", "results dates"))
        _refresh("fundamentals", store.stale("fundamentals", by_size, 14)[:SLOW_PER_NIGHT], _fundamentals,
                 lambda s, d: store.save_json("fundamentals", s, d), step("fundamentals", "fundamentals"))
        if market == "IN":  # the filing exists for NSE's main board only
            ingest_holdings([s for s in by_size if universe[s]["exch"] == "NSE" and universe[s]["cap"] != "SME"],
                            step("holdings", "fund holdings"))

        status(status="running", stage="compute", message="Computing indicators + RS ranks")
        candles = store.load_candles(symbols + [sym for sym, _ in m.indices.values()])
        frames = {s: g.set_index("d").drop(columns="symbol") for s, g in candles.groupby("symbol", observed=True)}
        del candles
        index_close = frames[m.benchmark].close
        index_frames = {sym: frames.pop(sym) for sym, _ in m.indices.values() if sym in frames}
        # A stock that has not traded for two weeks is suspended or dead: its "1 day" change would be months old.
        cutoff = index_close.index[-1] - pd.Timedelta(days=14)
        frames = {s: f for s, f in frames.items() if f.index[-1] >= cutoff}
        snap_rows, breadth = engine.build_snapshot(frames, index_close, universe, earnings=store.load_earnings(), unit=m.unit)
        # Same engine for the indices, so they get the same columns and are ranked against each other.
        index_rows, _ = engine.build_snapshot(index_frames, index_close, {s: {"name": n} for s, n in m.indices.values()})

        funds, held = store.load_json("fundamentals"), store.load_json("holdings")
        empty = dict.fromkeys(FUND_KEYS)
        for r in snap_rows:
            s = r["symbol"]
            u = universe[s]
            r.update({**empty, **funds.get(s, {}), **u.get("quote", {})})
            if funds.get(s, {}).get("roe") is not None:  # reported ROE beats the one implied by P/B and P/E
                r["roe"] = funds[s]["roe"]
            r.update(holdings.row_fields(held.get(s)))
            r.update(fno=u["fno"], series=u["series"], exch=u["exch"])

        scan_date = max(r["candleDate"] for r in snap_rows)
        meta = {
            "market": market, "scanDate": scan_date, "scanTime": datetime.now(timezone.utc).isoformat(),
            "universe": m.universe, "total": len(snap_rows),
            "stage2Passed": sum(r["stage2Pass"] for r in snap_rows),
            "breakoutPassed": sum(r["breakoutPass"] for r in snap_rows),
            "accumulationPassed": sum(r["accumulationPass"] for r in snap_rows),
            "indices": [{k: r[k] for k in INDEX_FIELDS} for r in index_rows],
            "sectorFlow": engine.sector_flow(frames, universe, unit=m.unit),
            "candlesUpserted": rows, "seconds": round(time.monotonic() - t0, 1),
        }
        status(status="running", stage="publish", message="Saving snapshot")
        store.save_snapshot(meta, snap_rows, breadth, market)
        status(status="idle", stage="done", message="Ready", finishedAt=datetime.now(timezone.utc).isoformat(),
               snapshotId=meta["id"], seconds=meta["seconds"])
        return meta
    except Exception as e:
        status(status="error", stage="failed", message=str(e))
        raise
    finally:
        store.release_lock()


if __name__ == "__main__":
    import sys

    logging.basicConfig(level=logging.INFO)
    logging.getLogger("httpx").setLevel(logging.WARNING)
    logging.getLogger("yfinance").setLevel(logging.CRITICAL)  # one line per delisted ticker otherwise
    print({k: v for k, v in run(*sys.argv[1:2]).items() if k not in ("indices", "sectorFlow")})

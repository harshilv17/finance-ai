"""The markets we scan: their stock lists, indices and trading hours.

Symbols are unique across markets: NSE stocks are bare ("TCS"), stocks listed only on BSE keep Yahoo's
suffix ("3CIT.BO"), US stocks end in ".US" ("AAPL.US").
"""
from __future__ import annotations

import csv
import io
import logging
import os
import re
import time as clock
from collections import Counter
from concurrent.futures import ThreadPoolExecutor
from dataclasses import dataclass
from datetime import datetime, time, timedelta
from pathlib import Path
from typing import Callable
from zoneinfo import ZoneInfo

import httpx
import yfinance as yf

log = logging.getLogger("screener")
RETRY_WAITS = (120, 300)  # seconds

DATA = Path(__file__).resolve().parents[2] / "data"
NSE = "https://nsearchives.nseindia.com/"
INDEX_LIST = "content/indices/{}.csv"
CAP_LISTS = {"ind_nifty100list": "Large", "ind_niftymidcap150list": "Mid", "ind_niftysmallcap250list": "Small",
             "ind_niftymicrocap250_list": "Micro"}


def yahoo(symbol: str) -> str:
    """Our symbol -> Yahoo's ticker."""
    if symbol.endswith(".US"):
        return symbol[:-3]
    return symbol if symbol.endswith(".BO") else f"{symbol}.NS"


def market_of(symbol: str) -> str:
    return "US" if symbol.endswith(".US") else "IN"


def _csv(path: str, must_have: str) -> list[dict]:
    """Download a CSV, keeping the last good copy in data/ for days the source is down."""
    cached = DATA / path.rsplit("/", 1)[-1]
    try:
        r = httpx.get(path if path.startswith("http") else NSE + path, headers={"User-Agent": "Mozilla/5.0"}, timeout=25)
        r.raise_for_status()
        if must_have not in r.text[:400]:
            raise ValueError("unexpected content")
        DATA.mkdir(exist_ok=True)
        cached.write_bytes(r.content)
    except Exception as e:
        if not cached.exists():
            raise
        log.warning("using cached %s (%s)", cached.name, e)
    text = cached.read_text(encoding="utf-8-sig")
    rows = csv.DictReader(io.StringIO(text), delimiter="|" if cached.suffix == ".txt" else ",")
    return [{k.strip(): (v or "").strip() for k, v in r.items() if k} for r in rows]


# ---------- Yahoo's screener: sector, industry and headline ratios for a whole country ----------

def _industry(region: str, exchanges: list[str], sector: str, industry: str) -> list[dict]:
    q = yf.EquityQuery("and", [yf.EquityQuery("eq", ["region", region]), yf.EquityQuery("is-in", ["exchange", *exchanges]),
                               yf.EquityQuery("eq", ["industry", industry])])
    out, total = [], 1
    while len(out) < total:
        r = yf.screen(q, size=250, offset=len(out), sortField="ticker", sortAsc=True)
        total = r.get("total") or 0
        if not r.get("quotes"):
            break
        out += [{**x, "sector": sector, "industry": industry} for x in r["quotes"]]
    return out


def listing(region: str, exchanges: list[str]) -> dict[str, dict]:
    """{Yahoo ticker: quote} for every stock Yahoo files under an industry. After a lot of downloading Yahoo
    refuses this for a few minutes, so wait and try again. What is still missing after that is filled from
    the last good list by the caller."""
    industries = yf.EquityQuery("eq", ["region", region]).valid_values["industry"]
    jobs = [(s, i) for s, xs in industries.items() for i in xs]

    failed: list[str] = []

    def one(job):
        if len(failed) >= 5:  # Yahoo is refusing us: stop asking, the caller falls back to the last good list
            return []
        try:
            return _industry(region, exchanges, *job)
        except Exception as e:
            log.warning("listing %s %s: %s", region, job, e)
            failed.append(str(e))
            return []
    got: dict[str, dict] = {}
    for wait in (0, *RETRY_WAITS):
        clock.sleep(wait)
        failed.clear()
        with ThreadPoolExecutor(4) as ex:
            got |= {q["symbol"]: q for part in ex.map(one, jobs) for q in part}
        if not failed:
            break
    return got


def _day(ts: float | None, tz: ZoneInfo) -> str | None:
    return datetime.fromtimestamp(ts, tz).date().isoformat() if ts else None


def quote_fields(q: dict | None, unit: float, tz: ZoneInfo) -> dict:
    """Snapshot fields the bulk quote already answers, so they need no per-stock request."""
    if not q:
        return {}
    pe, pb, cap = q.get("trailingPE"), q.get("priceToBook") or None, q.get("marketCap")  # Yahoo sends 0 for unknown P/B
    r2 = lambda v: None if v is None else round(v, 2)  # noqa: E731
    out = {"mcapCr": cap and round(cap / unit, 1), "pe": r2(pe), "pb": r2(pb), "divY": r2(q.get("dividendYield")),
           "roe": round(pb / pe * 100, 2) if pe and pb and pe > 0 and pb > 0 else None}  # price/book over price/earnings
    dates = {_day(q.get(k), tz) for k in ("earningsTimestamp", "earningsTimestampStart")} - {None}
    return {"quote": {k: v for k, v in out.items() if v is not None}, "earnings": sorted(dates)}


# ---------- India ----------

def _norm(name: str) -> str:
    return re.sub(r"\b(limited|ltd|the|india)\b|[^a-z0-9]", "", name.lower())


def load_india() -> dict[str, dict]:
    m = MARKETS["IN"]
    core = {r["Symbol"]: r for r in _csv(INDEX_LIST.format("ind_niftytotalmarket_list"), "Symbol")}
    cap = {r["Symbol"]: c for name, c in CAP_LISTS.items() for r in _csv(INDEX_LIST.format(name), "Symbol")}
    fno = {r["SYMBOL"] for r in _csv("content/fo/fo_mktlots.csv", "SYMBOL")}
    out = {s: {"name": r["Company Name"], "sector": r["Industry"], "cap": cap.get(s), "series": r["Series"],
               "exch": "NSE", "fno": s in fno} for s, r in core.items()}
    if os.getenv("UNIVERSE") == "core":  # the 750 of the Nifty Total Market: fits a free database
        return out

    for r in _csv("content/equities/EQUITY_L.csv", "SYMBOL"):
        out.setdefault(r["SYMBOL"], {"name": r["NAME OF COMPANY"], "sector": None, "cap": "Nano", "series": r["SERIES"],
                                     "exch": "NSE", "fno": r["SYMBOL"] in fno})
    for r in _csv("emerge/corporates/content/SME_EQUITY_L.csv", "SYMBOL"):
        out.setdefault(r["SYMBOL"], {"name": r["NAME_OF_COMPANY"], "sector": None, "cap": "SME", "series": r["SERIES"],
                                     "exch": "NSE", "fno": False})

    quotes = listing("in", ["NSI", "BSE"])
    on_nse, names = {f"{s}.BO" for s in out}, {_norm(x["name"]) for x in out.values()}
    for t, q in quotes.items():  # what is left is listed on BSE alone
        name = q.get("longName") or q.get("shortName") or t
        if t.endswith(".BO") and t not in on_nse and _norm(name) not in names:
            out[t] = {"name": name, "sector": None, "cap": "Nano", "series": "", "exch": "BSE", "fno": False}

    # NSE names sectors only for its index members. Learn which NSE sector each Yahoo industry belongs to
    # from the 750 stocks that have both, then apply it to the rest.
    by_ind, by_sec = {}, {}
    for s, r in core.items():
        if q := quotes.get(f"{s}.NS"):
            by_ind.setdefault(q["industry"], Counter())[r["Industry"]] += 1
            by_sec.setdefault(q["sector"], Counter())[r["Industry"]] += 1
    for s, x in out.items():
        q = quotes.get(yahoo(s)) or quotes.get(f"{s}.BO")
        if q and not x["sector"]:
            votes = by_ind.get(q["industry"]) or by_sec.get(q["sector"])
            x["sector"] = votes.most_common(1)[0][0] if votes else q["sector"]
        x.update(quote_fields(q, m.unit, m.tz))
    return out


# ---------- United States ----------

NOT_COMMON = re.compile(r"\b(warrants?|units?|rights?|preferred|notes?|debentures?|bonds?|depositary shares? each)\b|%", re.I)


def load_us() -> dict[str, dict]:
    m = MARKETS["US"]
    skip = set()
    for url, col in (("https://www.nasdaqtrader.com/dynamic/SymDir/nasdaqlisted.txt", "Symbol"),
                     ("https://www.nasdaqtrader.com/dynamic/SymDir/otherlisted.txt", "NASDAQ Symbol")):
        for r in _csv(url, "Security Name"):
            if r.get("ETF") == "Y" or r.get("Test Issue") == "Y" or NOT_COMMON.search(r.get("Security Name", "")):
                skip.add(r.get(col, "").replace(".", "-"))
    out = {}
    for t, q in listing("us", ["NMS", "NYQ", "NGM", "NCM", "ASE"]).items():
        if t in skip or re.search(r"-(P[A-Z]?|WT[A-Z]?|UN?|RI?)$", t):
            continue
        cap = q.get("marketCap") or 0
        bucket = next(n for n, floor in (("Large", 1e10), ("Mid", 2e9), ("Small", 3e8), ("Micro", 5e7), ("Nano", -1)) if cap >= floor)
        out[f"{t}.US"] = {"name": q.get("longName") or q.get("shortName") or t, "sector": q["sector"], "cap": bucket,
                          "series": "", "exch": "NYSE" if q["exchange"] == "NYQ" else "AMEX" if q["exchange"] == "ASE" else "NASDAQ",
                          "fno": False, **quote_fields(q, m.unit, m.tz)}
    return out


# ---------- registry ----------

@dataclass(frozen=True)
class Market:
    id: str
    universe: str
    tz: ZoneInfo
    close: time                              # when the day's bar is final, a little after the bell
    unit: float                              # money is stored in crore (India) or million (US)
    benchmark: str
    indices: dict[str, tuple[str, str]]      # Yahoo ticker -> (candles symbol, name). First four are the header strip.
    load: Callable[[], dict[str, dict]]

    def closed_at(self, day) -> datetime:
        return datetime.combine(day, self.close, self.tz)

    def scan_due(self, now: datetime, last_scan: datetime | None) -> bool:
        """True once per weekday, from the close until the next open. A market with no scan yet is due at any
        time: the job leaves out an unfinished day."""
        if last_scan is None:
            return True
        now = now.astimezone(self.tz)
        day = now.date() if now.time() >= self.close else now.date() - timedelta(days=1)
        if day.weekday() > 4:
            day -= timedelta(days=day.weekday() - 4)
        in_session = now.weekday() < 5 and time(9, 0) <= now.time() < self.close
        return not in_session and last_scan < self.closed_at(day)


MARKETS = {
    "IN": Market(
        "IN", "All NSE and BSE stocks", ZoneInfo("Asia/Kolkata"), time(15, 45), 1e7, "NIFTY50", {
            "^NSEI": ("NIFTY50", "Nifty 50"), "^CNX100": ("IDX_100", "Nifty 100"),
            "NIFTYMIDCAP150.NS": ("IDX_MID150", "Nifty Midcap 150"), "NIFTYSMLCAP250.NS": ("IDX_SML250", "Nifty Smallcap 250"),
            "^NSEBANK": ("IDX_BANK", "Nifty Bank"), "NIFTY_FIN_SERVICE.NS": ("IDX_FIN", "Nifty Financial Services"),
            "^CNXPSUBANK": ("IDX_PSUBANK", "Nifty PSU Bank"), "^CNXIT": ("IDX_IT", "Nifty IT"),
            "^CNXAUTO": ("IDX_AUTO", "Nifty Auto"), "^CNXPHARMA": ("IDX_PHARMA", "Nifty Pharma"),
            "^CNXFMCG": ("IDX_FMCG", "Nifty FMCG"), "^CNXMETAL": ("IDX_METAL", "Nifty Metal"),
            "^CNXREALTY": ("IDX_REALTY", "Nifty Realty"), "^CNXENERGY": ("IDX_ENERGY", "Nifty Energy"),
            "^CNXINFRA": ("IDX_INFRA", "Nifty Infrastructure"),
        }, load_india),
    "US": Market(
        "US", "All NYSE, Nasdaq and AMEX stocks", ZoneInfo("America/New_York"), time(16, 15), 1e6, "IDX_SPX", {
            "^GSPC": ("IDX_SPX", "S&P 500"), "^IXIC": ("IDX_COMP", "Nasdaq Composite"), "^DJI": ("IDX_DJI", "Dow Jones"),
            "^RUT": ("IDX_RUT", "Russell 2000"), "^NDX": ("IDX_NDX", "Nasdaq 100"),
            "XLK": ("IDX_XLK", "Technology (XLK)"), "XLF": ("IDX_XLF", "Financials (XLF)"), "XLV": ("IDX_XLV", "Health care (XLV)"),
            "XLE": ("IDX_XLE", "Energy (XLE)"), "XLI": ("IDX_XLI", "Industrials (XLI)"), "XLY": ("IDX_XLY", "Consumer cyclical (XLY)"),
            "XLP": ("IDX_XLP", "Consumer staples (XLP)"), "XLU": ("IDX_XLU", "Utilities (XLU)"), "XLB": ("IDX_XLB", "Materials (XLB)"),
            "XLRE": ("IDX_XLRE", "Real estate (XLRE)"), "XLC": ("IDX_XLC", "Communication (XLC)"),
        }, load_us),
}

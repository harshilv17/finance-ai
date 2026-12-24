"""Mutual-fund ownership per stock, from the quarterly shareholding pattern every listed company
files with NSE. The filing's XBRL has one summary context for "Mutual Funds or UTI".

NSE publishes this once a quarter, so a stock is refetched every REFRESH_DAYS at most.
"""
from __future__ import annotations

import logging
import re
from datetime import datetime

import httpx

log = logging.getLogger("screener")

REFRESH_DAYS = 20
QUARTERS = 3
PAGE = "https://www.nseindia.com/companies-listing/corporate-filings-shareholding-pattern"
API = "https://www.nseindia.com/api/corporate-share-holdings-master"
HEADERS = {
    "User-Agent": "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126 Safari/537.36",
    "Accept": "*/*", "Referer": PAGE,
}
FIELD = r'<[\w-]+:{} contextRef="MutualFundsOrUTI_ContextI"[^>]*>([^<]*)<'
QUARTER_ENDS = ("31-MAR", "30-JUN", "30-SEP", "31-DEC")


def client() -> httpx.Client:
    """NSE's API answers only sessions that hold the cookies its page sets."""
    c = httpx.Client(headers=HEADERS, timeout=20, follow_redirects=True)
    c.get(PAGE)
    return c


def parse(xml: str) -> dict:
    """{pct, funds} held by mutual funds. A filing without the context means no fund holds it."""
    def field(name: str) -> float:
        m = re.search(FIELD.format(name), xml)
        return float(m.group(1)) if m and m.group(1).strip() else 0.0
    return {"pct": round(field("ShareholdingAsAPercentageOfTotalNumberOfShares") * 100, 2),
            "funds": int(field("NumberOfShareholders"))}


def fetch(c: httpx.Client, symbol: str) -> list[dict] | None:
    """Newest quarter first: [{date, pct, funds}, ...]. None = fetch failed, retry next scan."""
    try:
        r = c.get(API, params={"index": "equities", "symbol": symbol})
        r.raise_for_status()
        out: dict[str, dict] = {}
        for f in r.json():
            # Companies also file after a share issue; only quarter-end filings are comparable.
            # A filing without a file has "-" where the file name should be.
            if len(out) == QUARTERS or not (f.get("xbrl") or "").endswith(".xml") or not f["date"].startswith(QUARTER_ENDS):
                continue
            day = datetime.strptime(f["date"], "%d-%b-%Y").date().isoformat()
            if day not in out:  # a revised filing is listed before the one it replaces
                x = c.get(f["xbrl"])
                x.raise_for_status()
                out[day] = {"date": day, **parse(x.text)}
        return sorted(out.values(), key=lambda q: q["date"], reverse=True)
    except Exception as e:
        log.warning("holdings %s: %s", symbol, e)
        return None


def row_fields(q: list[dict] | None) -> dict:
    """Snapshot columns. Changes are against the quarter before."""
    now, prev = (q or [None])[0], (q[1] if q and len(q) > 1 else None)
    return {
        "mfPct": now and now["pct"], "mfFunds": now and now["funds"], "mfDate": now and now["date"],
        "mfChg": round(now["pct"] - prev["pct"], 2) if now and prev else None,
        "mfFundsChg": now["funds"] - prev["funds"] if now and prev else None,
    }

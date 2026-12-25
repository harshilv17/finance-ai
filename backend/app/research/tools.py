"""Tools the research agent can call. Each returns JSON-safe dicts; money in ₹ crore (India) or $ million (US)."""
from __future__ import annotations

import math
from concurrent.futures import ThreadPoolExecutor
from typing import Any, Callable

import pandas as pd
import yfinance as yf

from app.news import fetch_google_news
from app.screener import store
from app.screener.markets import MARKETS, market_of, yahoo


UNIT = {"IN": "₹ crore", "US": "$ million"}


def _clean(v: Any) -> Any:
    if isinstance(v, float) and (math.isnan(v) or math.isinf(v)):
        return None
    return v


def _cr(v: Any, unit: float) -> float | None:
    v = _clean(v)
    return None if v is None else round(v / unit, 1)


def _pct(v: Any) -> float | None:
    v = _clean(v)
    return None if v is None else round(v * 100, 2)


def _row(symbol: str) -> dict | None:
    snap = store.latest_snapshot(market_of(symbol))
    return next((r for r in snap["rows"] if r["symbol"] == symbol), None) if snap else None


def _ratios(info: dict, unit: float) -> dict:
    g = lambda k: _clean(info.get(k))  # noqa: E731
    return {
        "marketCapCr": _cr(info.get("marketCap"), unit),
        "price": g("currentPrice") or g("regularMarketPrice"),
        "trailingPE": g("trailingPE"), "forwardPE": g("forwardPE"),
        "priceToBook": g("priceToBook"), "evToEbitda": g("enterpriseToEbitda"),
        "dividendYieldPct": g("dividendYield"),  # yfinance already returns this in %
        "roePct": _pct(info.get("returnOnEquity")), "roaPct": _pct(info.get("returnOnAssets")),
        "operatingMarginPct": _pct(info.get("operatingMargins")),
        "profitMarginPct": _pct(info.get("profitMargins")),
        "revenueGrowthYoYPct": _pct(info.get("revenueGrowth")),
        "earningsGrowthYoYPct": _pct(info.get("earningsGrowth")),
        "debtToEquityPct": g("debtToEquity"),
        "currentRatio": g("currentRatio"),
    }


def get_company_profile(symbol: str) -> dict:
    info = yf.Ticker(yahoo(symbol)).info or {}
    if not (info.get("currentPrice") or info.get("regularMarketPrice")):
        return {"error": f"No data for {symbol}"}
    return {
        "symbol": symbol,
        "name": info.get("longName") or info.get("shortName"),
        "sector": info.get("sector"), "industry": info.get("industry"),
        "business": (info.get("longBusinessSummary") or "")[:1200],
        "fiftyTwoWeekHigh": _clean(info.get("fiftyTwoWeekHigh")),
        "fiftyTwoWeekLow": _clean(info.get("fiftyTwoWeekLow")),
        "promoterHoldingPct": _pct(info.get("heldPercentInsiders")),
        "institutionHoldingPct": _pct(info.get("heldPercentInstitutions")),
        "moneyUnit": UNIT[market_of(symbol)], **_ratios(info, MARKETS[market_of(symbol)].unit),
    }


STATEMENT_ROWS = {
    "income": ("income_stmt", ["Total Revenue", "Gross Profit", "EBITDA", "Operating Income", "Net Income", "Diluted EPS"]),
    "balance": ("balance_sheet", ["Total Assets", "Total Liabilities Net Minority Interest", "Stockholders Equity",
                                  "Total Debt", "Cash And Cash Equivalents", "Working Capital"]),
    "cashflow": ("cashflow", ["Operating Cash Flow", "Capital Expenditure", "Free Cash Flow"]),
}


def get_financial_statements(symbol: str, statement: str, period: str = "annual") -> dict:
    if statement not in STATEMENT_ROWS:
        return {"error": f"statement must be one of {list(STATEMENT_ROWS)}"}
    attr, rows = STATEMENT_ROWS[statement]
    t, market = yf.Ticker(yahoo(symbol)), market_of(symbol)
    df: pd.DataFrame = getattr(t, f"quarterly_{attr}" if period == "quarterly" else attr)
    if df is None or df.empty:
        return {"error": f"No {period} {statement} statement for {symbol}"}
    df = df.iloc[:, :5 if period == "quarterly" else 4]
    out = {}
    for r in rows:
        if r in df.index:
            vals = df.loc[r]
            out[r] = {c.date().isoformat(): (round(float(v), 2) if r == "Diluted EPS" else _cr(float(v), MARKETS[market].unit))
                      for c, v in vals.items() if not pd.isna(v)}
    return {"symbol": symbol, "statement": statement, "period": period,
            "unit": f"{UNIT[market]} (EPS per share)", "rows": out}


def get_peers(symbol: str, limit: int = 5) -> dict:
    """Same-sector stocks, nearest in market-cap bucket, with valuation ratios."""
    market = market_of(symbol)
    snap = store.latest_snapshot(market)
    me = _row(symbol)
    if not snap or not me:
        return {"error": f"{symbol} not in the screener universe; peers unavailable"}
    same = [r for r in snap["rows"] if r["sector"] == me["sector"] and r["symbol"] != symbol]
    same.sort(key=lambda r: (r["marketCap"] != me["marketCap"], -(r["rsRankScore"] or 0)))
    picked = [r["symbol"] for r in same[:limit]]

    def one(sym: str) -> dict:
        try:
            info = yf.Ticker(yahoo(sym)).info or {}
        except Exception as e:  # one bad peer must not sink the comparison
            return {"symbol": sym, "error": str(e)}
        keep = ("marketCapCr", "trailingPE", "priceToBook", "evToEbitda", "roePct",
                "operatingMarginPct", "revenueGrowthYoYPct", "debtToEquityPct")
        return {"symbol": sym, "name": info.get("shortName"), **{k: v for k, v in _ratios(info, MARKETS[market].unit).items() if k in keep}}

    with ThreadPoolExecutor(max_workers=limit or 1) as ex:
        peers = list(ex.map(one, picked))
    return {"symbol": symbol, "sector": me["sector"], "peers": peers}


def get_technicals(symbol: str) -> dict:
    r = _row(symbol)
    if not r:
        return {"error": f"{symbol} not in the screener universe"}
    keep = ("candleDate", "currentClose", "chg1w", "chg1m", "w52HighDist", "emaAligned", "emaCross",
            "emaCrossCandles", "rsi", "rsiMa", "volRatio", "stage2Score", "stage2Rules", "rs20", "rs50",
            "rsTier", "rsRankScore", "rsRankTrend", "breakoutPass", "breakoutGain", "accumulationScore",
            "dailyZone")
    return {"symbol": symbol, **{k: r.get(k) for k in keep}}


async def get_news(symbol: str) -> dict:
    return {"symbol": symbol, "headlines": [
        {"title": n["title"], "date": n["pubDate"], "source": n["source"]}
        for n in await fetch_google_news(symbol, limit=8)]}


def get_market_breadth(symbol: str = "") -> dict:
    """Latest breadth (all stocks + per cap bucket) of the market `symbol` trades in."""
    hist = store.breadth_history(1, market_of(symbol))
    return hist[-1] if hist else {"error": "No breadth data yet; run a scan"}


TOOLS: dict[str, Callable] = {
    "get_market_breadth": get_market_breadth,
    "get_company_profile": get_company_profile,
    "get_financial_statements": get_financial_statements,
    "get_peers": get_peers,
    "get_technicals": get_technicals,
    "get_news": get_news,
}

_sym = {"symbol": {"type": "string", "description": "Symbol as given, e.g. TCS or AAPL.US"}}

SCHEMAS = [
    {"type": "function", "function": {
        "name": "get_market_breadth",
        "description": "Market regime: % of the universe above EMA 20/200, % with RSI >= 60, % near 52-week high, advance/decline ratio.",
        "parameters": {"type": "object", "properties": _sym}}},
    {"type": "function", "function": {
        "name": "get_company_profile",
        "description": "Business description, sector, price, market cap, valuation and profitability ratios, holdings.",
        "parameters": {"type": "object", "properties": _sym, "required": ["symbol"]}}},
    {"type": "function", "function": {
        "name": "get_financial_statements",
        "description": "Key lines of the income statement, balance sheet or cash flow for the last 4 years (annual) or 5 quarters.",
        "parameters": {"type": "object", "properties": {
            **_sym,
            "statement": {"type": "string", "enum": ["income", "balance", "cashflow"]},
            "period": {"type": "string", "enum": ["annual", "quarterly"]}},
            "required": ["symbol", "statement"]}}},
    {"type": "function", "function": {
        "name": "get_peers",
        "description": "Up to 5 same-sector peers with valuation and profitability ratios, for relative valuation.",
        "parameters": {"type": "object", "properties": _sym, "required": ["symbol"]}}},
    {"type": "function", "function": {
        "name": "get_technicals",
        "description": "Tonight's screener row: trend template score, relative strength vs the index, RSI, EMAs, breakout.",
        "parameters": {"type": "object", "properties": _sym, "required": ["symbol"]}}},
    {"type": "function", "function": {
        "name": "get_news",
        "description": "Recent news headlines for the company.",
        "parameters": {"type": "object", "properties": _sym, "required": ["symbol"]}}},
]

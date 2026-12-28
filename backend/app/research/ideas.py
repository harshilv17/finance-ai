"""Idea engine: finds stocks instead of waiting to be asked about one.

    screener snapshot -> setup score -> top N -> fundamentals + news per stock (parallel)
                      -> one LLM call ranks them against market breadth -> picks

The shortlist is deterministic (pure function, tested); the LLM only ranks and explains what
the pipeline hands it, and any symbol it returns that wasn't a candidate is dropped.
Events (NDJSON):
    {"type": "candidates", "items": [...]}        shortlist from the screener
    {"type": "result", "symbol": ..., "ok": bool}  fundamentals + news fetched
    {"type": "ideas", "market": ..., "picks": [...]}
    {"type": "error", "message": ...}
"""
from __future__ import annotations

import asyncio
import json
import os
from typing import AsyncIterator

from groq import APIError, AsyncGroq

from app.research.agent import AI_LIMITS, BUSY, NO_AI, TOOL_LIMIT, Rest, ai_failed
from app.research.tools import get_company_profile, get_market_breadth, get_news
from app.screener import store

CARD = ("symbol", "name", "sector", "marketCap", "currentClose", "chg1d", "chg1m", "rsRankScore",
        "rsTier", "stage2Score", "accumulationScore", "breakoutPass")
TECH = CARD + ("w52HighDist", "emaAligned", "rsi", "volRatio", "rsRankTrend", "breakoutGain", "rsHist",
               "lastEarn", "ePrePct", "eDayPct", "ePostPct", "nextEarn")

SYSTEM = """You are an equity research analyst. You get a shortlist of
technically strong stocks from a screener, each with technicals, fundamentals and recent
headlines, plus market breadth. Pick the best ideas: strong setup AND fundamentals that back it.
Drop stocks with weak or missing fundamentals.

Reply with JSON only:
{"market": "1-2 lines on the market regime from breadth, and what it means for new positions",
 "picks": [{"symbol": "...", "conviction": "High" | "Medium" | "Low",
            "thesis": "2-3 lines quoting real numbers from the data",
            "catalyst": "from the headlines, or null",
            "risk": "the one risk that matters most"}]}

Rules: at most 5 picks, best first. Only symbols from the shortlist. Never invent a number.
No buy/sell calls or price targets."""


def setup_score(r: dict) -> float:
    # ponytail: fixed-weight blend, weights are ours and not backtested. Tune here (or fit them
    # on the `snapshots` history) once there is forward-return data to judge against.
    return round(0.4 * (r.get("rsRankScore") or 0) + 30 * (r.get("stage2Score") or 0) / 7
                 + 10 * (r.get("accumulationScore") or 0) / 5
                 + 10 * bool(r.get("breakoutPass")) + 10 * bool(r.get("emaAligned")), 1)


def shortlist(rows: list[dict], n: int = 8) -> list[dict]:
    # Leave out stocks too thin to buy: under 5 crore (India) or 5 million dollars (US) traded in the day.
    liquid = [r for r in rows if (r.get("turnoverCr") is None or r["turnoverCr"] >= 5)]
    return sorted(liquid, key=setup_score, reverse=True)[:n]


async def _enrich(r: dict) -> tuple[str, dict, bool]:
    sym = r["symbol"]
    prof, news = await asyncio.gather(asyncio.wait_for(asyncio.to_thread(get_company_profile, sym), TOOL_LIMIT),
                                      get_news(sym), return_exceptions=True)
    ok = isinstance(prof, dict) and "error" not in prof
    if ok:
        prof = {**prof, "business": prof.get("business", "")[:300]}
    return sym, {
        "technicals": {k: r.get(k) for k in TECH}, "setupScore": setup_score(r),
        "fundamentals": prof if ok else None,
        "headlines": [h["title"] for h in news["headlines"][:5]] if isinstance(news, dict) else [],
    }, ok


def candidates(snap: dict, n: int = 8) -> dict:
    """The shortlist as the page shows it. Needs no AI."""
    return {"scanDate": snap["meta"]["scanDate"],
            "items": [{**{k: r.get(k) for k in CARD}, "score": setup_score(r)} for r in shortlist(snap["rows"], n)]}


async def ideas(n: int = 8, market: str = "IN") -> AsyncIterator[dict]:
    key = os.getenv("GROQ_API_KEY")
    if not key:
        yield {"type": "error", "message": NO_AI}
        return
    if Rest.now():
        yield {"type": "error", "message": BUSY}
        return
    snap = await asyncio.to_thread(store.latest_snapshot, market)
    if not snap:
        yield {"type": "error", "message": "No screener snapshot yet. Run a scan first."}
        return

    cands = shortlist(snap["rows"], n)
    yield {"type": "candidates", **candidates(snap, n)}

    data = {}
    for fut in asyncio.as_completed([_enrich(r) for r in cands]):
        sym, d, ok = await fut
        data[sym] = d
        yield {"type": "result", "symbol": sym, "ok": ok}

    breadth = await asyncio.to_thread(get_market_breadth, ".US" if market == "US" else "")
    try:
        resp = await AsyncGroq(api_key=key, **AI_LIMITS).chat.completions.create(
            model=os.getenv("GROQ_MODEL", "llama-3.3-70b-versatile"), temperature=0.2, max_tokens=1500,
            response_format={"type": "json_object"},
            messages=[{"role": "system", "content": SYSTEM},
                      {"role": "user", "content": json.dumps(
                          {"breadth": breadth, "shortlist": data}, default=str)}],
        )
    except APIError as e:
        yield ai_failed(e)
        return
    Rest.note(ok=True)
    try:
        out = json.loads(resp.choices[0].message.content or "")
        picks = [p for p in out.get("picks", []) if p.get("symbol") in data]  # no invented tickers
    except (json.JSONDecodeError, AttributeError):
        yield {"type": "error", "message": "Model returned an unreadable answer. Run it again."}
        return
    yield {"type": "ideas", "market": out.get("market", ""), "picks": picks}

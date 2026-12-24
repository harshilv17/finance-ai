"""Idea engine: deterministic shortlist + pipeline with a fake Groq client (no network)."""
import asyncio
import json
from types import SimpleNamespace

from app.research import ideas


def _row(sym, rs, s2, **kw):
    return {"symbol": sym, "rsRankScore": rs, "stage2Score": s2, "accumulationScore": 0,
            "breakoutPass": False, "emaAligned": False, **kw}


ROWS = [_row("WEAK", 20, 1), _row("BEST", 95, 7, breakoutPass=True, emaAligned=True),
        _row("MID", 70, 5), _row("NODATA", None, 0)]


def test_shortlist_order():
    assert [r["symbol"] for r in ideas.shortlist(ROWS, 3)] == ["BEST", "MID", "WEAK"]
    assert ideas.setup_score(ROWS[1]) == 88.0  # 0.4*95 + 30 + 10 + 10


def test_pipeline_drops_invented_symbols(monkeypatch):
    sent = {}

    async def create(messages, **kw):
        sent["payload"] = json.loads(messages[1]["content"])
        content = json.dumps({"market": "ok", "picks": [{"symbol": "BEST"}, {"symbol": "MADEUP"}]})
        return SimpleNamespace(choices=[SimpleNamespace(message=SimpleNamespace(content=content))])

    async def news(sym):
        return {"headlines": [{"title": f"{sym} wins order"}]}

    fake = SimpleNamespace(chat=SimpleNamespace(completions=SimpleNamespace(create=create)))
    monkeypatch.setenv("GROQ_API_KEY", "test")
    monkeypatch.setattr(ideas, "AsyncGroq", lambda **_: fake)
    monkeypatch.setattr(ideas.store, "latest_snapshot", lambda market: {"meta": {"scanDate": "2026-11-13"}, "rows": ROWS})
    monkeypatch.setattr(ideas, "get_company_profile",
                        lambda s: {"error": "none"} if s == "MID" else {"symbol": s, "trailingPE": 20})
    monkeypatch.setattr(ideas, "get_news", news)
    monkeypatch.setattr(ideas, "get_market_breadth", lambda s: {"all": {"pctAboveEma200": 60}})

    async def run():
        return [e async for e in ideas.ideas(2)]

    ev = asyncio.run(run())
    assert [e["type"] for e in ev] == ["candidates", "result", "result", "ideas"]
    assert [c["symbol"] for c in ev[0]["items"]] == ["BEST", "MID"]
    assert {e["symbol"]: e["ok"] for e in ev[1:3]} == {"BEST": True, "MID": False}  # failed fetch is flagged, not fatal
    assert [p["symbol"] for p in ev[3]["picks"]] == ["BEST"]                       # MADEUP dropped
    assert sent["payload"]["shortlist"]["BEST"]["headlines"] == ["BEST wins order"]
    assert sent["payload"]["breadth"]["all"]["pctAboveEma200"] == 60

import asyncio
import json

import pytest
from fastapi.testclient import TestClient

import main
from app.research import agent, shared

REPORT = {"type": "report", "text": "ok"}


@pytest.fixture
def saved(monkeypatch):
    """In place of the database: what was saved, by (key, scan)."""
    box = {}
    monkeypatch.setattr(shared.store, "latest_snapshot", lambda m: {"meta": {"id": 5}})
    monkeypatch.setattr(shared.store, "get_answer", lambda k, scan: box.get((k, scan)))
    monkeypatch.setattr(shared.store, "save_answer", lambda k, scan, events: box.__setitem__((k, scan), events))
    shared._runs.clear()
    return box


def ai(runs, events=({"type": "tool", "name": "x"}, REPORT), wait=0.05):
    async def start():
        runs.append(1)
        for e in events:
            await asyncio.sleep(wait)
            yield e
    return start


async def listen(key, start):
    return [e["type"] async for e in shared.ask(key, "IN", start) if e]


def test_a_crowd_shares_one_run_and_later_visitors_get_the_saved_one(saved):
    runs = []
    async def go():
        first = asyncio.create_task(listen("TCS", ai(runs)))
        await asyncio.sleep(0.07)  # these arrive halfway and still see it from the beginning
        return [await first, *await asyncio.gather(*(listen("TCS", ai(runs)) for _ in range(20)))]
    assert all(x == ["tool", "report"] for x in asyncio.run(go())) and len(runs) == 1
    assert asyncio.run(listen("TCS", ai(runs))) == ["tool", "report"] and len(runs) == 1
    assert saved["TCS", 5][-1]["at"] and not shared._runs


def test_closing_the_tab_does_not_waste_the_run(saved):
    async def go():
        events = shared.ask("TCS", "IN", ai([]))
        await anext(events)
        await events.aclose()
        await asyncio.sleep(0.2)
    asyncio.run(go())
    assert saved["TCS", 5][-1]["type"] == "report"


def test_only_a_few_run_at_once_the_rest_wait_their_turn_and_too_many_are_told(saved, monkeypatch):
    monkeypatch.setattr(shared, "AT_ONCE", 2)
    monkeypatch.setattr(shared, "MAX_RUNS", 4)
    now, most = [], []
    async def start():
        now.append(1)
        most.append(len(now))
        await asyncio.sleep(0.2)
        now.pop()
        yield REPORT
    async def go():
        return await asyncio.gather(*(listen(f"S{i}", start) for i in range(6)))
    got = asyncio.run(go())
    assert max(most) == 2 and got[0] == ["report"] and got[3] == ["queued", "report"]
    assert got[4] == got[5] == ["error"] and not shared._runs


def test_failures_are_passed_on_but_never_saved(saved):
    async def boom():
        yield {"type": "tool"}
        raise ValueError("secret")
    assert asyncio.run(listen("A", boom)) == ["tool", "error"]
    assert asyncio.run(listen("B", ai([], [{"type": "error", "message": "x"}]))) == ["error"]
    assert not saved and not shared._runs


def test_a_quiet_run_shows_signs_of_life(saved, monkeypatch):
    monkeypatch.setattr(shared, "BEAT", 0.02)
    async def go():
        return [e async for e in shared.ask("A", "IN", ai([], [REPORT], wait=0.1))]
    got = asyncio.run(go())
    assert got[0] is None and got[-1]["type"] == "report"


def test_the_ai_gets_a_rest_after_three_failures(monkeypatch):
    monkeypatch.setattr(agent.Rest, "fails", 0)
    monkeypatch.setattr(agent.Rest, "until", 0.0)
    monkeypatch.setenv("GROQ_API_KEY", "x")
    monkeypatch.setattr(agent, "AsyncGroq", lambda **_: pytest.fail("should not be called"))
    for ok in (False, False, True, False, False):
        agent.Rest.note(ok)
    assert not agent.Rest.now()
    agent.Rest.note(False)
    async def go():
        return [e async for e in agent.research("TCS")]
    assert asyncio.run(go()) == [{"type": "error", "message": agent.BUSY}]


def test_saved_reports_through_the_real_api_and_database(database, monkeypatch):
    database.init()
    runs = []
    monkeypatch.setattr(main, "research", lambda sym: ai(runs)())
    c = TestClient(main.app)  # not entered, so the warm-up thread does not start
    a, b = ([json.loads(x) for x in c.get("/api/research/TCS.NS").text.splitlines()] for _ in range(2))
    assert a == b and len(runs) == 1 and a[-1]["text"] == "ok"
    with database.db() as c:
        c.execute("update ai_answers set at = now() - interval '13 hours'")
    assert database.get_answer("research:TCS", 0) is None

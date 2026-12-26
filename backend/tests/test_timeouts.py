"""A dependency that hangs or disappears must cost a visitor seconds, not the page."""
import asyncio
import socket
import time

import httpx
import psycopg
import pytest
from fastapi.testclient import TestClient
from groq import APITimeoutError

import main
from app import alerts, scheduler
from app.research import agent
from app.screener import store


@pytest.fixture
def black_hole():
    """Accepts connections and never says a word."""
    with socket.create_server(("127.0.0.1", 0)) as s:
        yield s.getsockname()[1]


def cached(checked: float) -> dict:
    row = {"symbol": "TCS", "currentClose": 1}
    return {"id": 1, "checked": checked, "snap": {"meta": {"id": 1}, "rows": [row]}, "wire": b"x", "first": b"x"}


def test_a_silent_database_gives_a_clear_answer(monkeypatch, black_hole):
    monkeypatch.setattr(store, "DB_URL", f"postgresql://x@127.0.0.1:{black_hole}/x")
    monkeypatch.setattr(store, "_cache", {})
    t = time.monotonic()
    r = TestClient(main.app).get("/api/scanner/stock/TCS")
    assert r.status_code == 503 and "Try again" in r.json()["detail"]
    assert time.monotonic() - t < 8


def test_visitors_keep_the_last_scan_while_the_database_is_down(monkeypatch):
    monkeypatch.setattr(store, "DB_URL", "postgresql://x@127.0.0.1:1/x")
    monkeypatch.setattr(store, "_cache", {"IN": cached(time.monotonic() - 999)})
    assert TestClient(main.app).get("/api/scanner/stock/TCS").json()["currentClose"] == 1


def test_a_runaway_query_is_cut_off(database, monkeypatch):
    monkeypatch.setattr(store, "QUERY_LIMIT_MS", 100)
    with pytest.raises(psycopg.OperationalError), store.db() as c:  # the kind visitors get a 503 for, not a 500
        c.execute("select pg_sleep(5)")


def test_a_hung_job_is_stopped():
    t = time.monotonic()
    assert scheduler.step("http.server", "0", "--bind", "127.0.0.1", limit=1) is False
    assert time.monotonic() - t < 5


def test_a_slow_source_does_not_stop_the_report(monkeypatch):
    monkeypatch.setattr(agent, "TOOL_LIMIT", 0.05)
    monkeypatch.setitem(agent.TOOLS, "slow", lambda symbol: time.sleep(0.5))
    assert "too long" in asyncio.run(agent._call("slow", {"symbol": "TCS"}))["error"]


def test_visitors_never_see_an_internal_ai_error():
    event = agent.ai_failed(APITimeoutError(httpx.Request("POST", "https://api.example/secret-path")))
    assert "secret" not in event["message"] and "ry again" in event["message"]


def test_a_failed_telegram_message_is_noticed_without_leaking_the_token(monkeypatch):
    monkeypatch.setenv("TELEGRAM_BOT_TOKEN", "123:SECRET")
    monkeypatch.setattr(alerts.httpx, "post", lambda *a, **k: httpx.Response(403, request=httpx.Request("POST", a[0])))
    with pytest.raises(RuntimeError) as e:
        alerts.send(1, "hi")
    assert "SECRET" not in str(e.value)

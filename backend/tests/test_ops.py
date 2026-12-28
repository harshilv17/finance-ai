import io
import json
import logging
from datetime import datetime, timedelta, timezone

import pytest
from fastapi.testclient import TestClient

import main
from app import ops

MON = datetime(2026, 12, 21, 16, 0, tzinfo=timezone.utc)  # 21:30 in India, after the close; New York is still open


@pytest.fixture
def lines(monkeypatch):
    out = io.StringIO()
    h = logging.StreamHandler(out)
    h.setFormatter(ops.Json())
    logging.getLogger().addHandler(h)
    monkeypatch.setattr(logging.getLogger(), "level", logging.INFO)
    ops._seen.clear()
    yield lambda: [json.loads(x) for x in out.getvalue().splitlines()]
    logging.getLogger().removeHandler(h)


@pytest.fixture
def well(monkeypatch):
    monkeypatch.setattr(ops.store, "last_scan", lambda m: MON)
    monkeypatch.setattr(ops.store.R, "ping", lambda: True)
    ops._seen.clear()


def test_a_crash_gives_a_reference_that_finds_the_reason(monkeypatch, lines):
    def boom(*_):
        raise ValueError("the real reason")
    monkeypatch.setattr(main.scr_store, "latest_snapshot", boom)
    r = TestClient(main.app).get("/api/scanner/stock/TCS", params={"request_token": "s3cret"})
    rid = r.headers["x-request-id"]
    assert r.status_code == 500 and rid in r.json()["detail"] and "real reason" not in r.text
    mine = [x for x in lines() if x.get("requestId") == rid]
    assert any("the real reason" in x.get("error", "") for x in mine)
    done = next(x for x in mine if x["msg"] == "request")
    assert done["route"] == "/api/scanner/stock/{symbol}" and done["status"] == 500
    assert "s3cret" not in json.dumps(lines())


def test_only_a_plain_request_id_is_taken_from_outside(lines):
    c = TestClient(main.app)
    assert c.get("/health", headers={"x-request-id": "from-the-site-1"}).headers["x-request-id"] == "from-the-site-1"
    assert c.get("/health", headers={"x-request-id": 'x" injected'}).headers["x-request-id"] != 'x" injected'


def test_health_is_quiet_when_all_is_well(well):
    assert ops.health(MON) == {"ok": True, "problems": [], "traffic": {}}


def test_health_names_a_late_scan(monkeypatch, well):
    monkeypatch.setattr(ops.store, "last_scan", lambda m: MON - timedelta(days=3) if m == "IN" else MON)
    assert [p[:15] for p in ops.health(MON)["problems"]] == ["IN scan is late"]
    assert ops.health(MON - timedelta(hours=5))["ok"]  # just after the close: due, but not late


def test_health_names_a_slow_or_failing_route_once_there_is_enough_traffic(well):
    slow, bad, now = "/api/scanner/snapshot", "/api/sync", ops.time.monotonic()
    ops._seen[slow].extend([(now, 50, False)] * 17)
    ops._seen[slow].extend([(now, 2000, False)] * 2)
    assert ops.health(MON)["ok"]
    ops._seen[slow].append((now, 2000, False))
    ops._seen[bad].extend([(now, 5, i < 5) for i in range(20)])
    got = ops.health(MON)["problems"]
    assert len(got) == 2 and "2000 ms" in got[0] and "25%" in got[1]
    ops._seen[slow].clear()
    ops._seen[slow].extend([(now - ops.WINDOW - 1, 2000, True)] * 50)  # old trouble clears by itself
    assert len(ops.health(MON)["problems"]) == 1


def test_health_answers_503_when_the_database_is_gone(monkeypatch, well):
    monkeypatch.setattr(ops.store, "last_scan", lambda m: 1 / 0)
    r = TestClient(main.app).get("/api/health")
    assert not ops._seen  # does not count its own bad news
    assert r.status_code == 503 and "Database" in r.json()["problems"][0]
    assert TestClient(main.app).get("/health").status_code == 200  # restarting the API would not help


def test_health_notices_a_backup_that_did_not_happen(monkeypatch, well, tmp_path):
    monkeypatch.setattr(ops, "BACKUPS", tmp_path)
    assert len(ops.health(MON)["problems"]) == 2
    for name, hours in (("finance_ai-2026-12-20.dump", 40), ("finance_ai-2026-12-21.dump", 15), ("last-drill", 24 * 6)):
        (tmp_path / name).touch()
        ops.os.utime(tmp_path / name, (MON.timestamp() - hours * 3600,) * 2)
    assert ops.health(MON)["ok"]
    assert [p[:14] for p in ops.health(MON + timedelta(hours=13))["problems"] if "Backup" in p] == ["Backup is late"]

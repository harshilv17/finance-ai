"""Many people at the same moment must cost about as much as one."""
import gzip
import json
import time
from concurrent.futures import ThreadPoolExecutor

import psycopg
import pytest
from fastapi.testclient import TestClient

import main
from app.screener import store


@pytest.fixture
def scan(monkeypatch):
    """Pretends one scan is in memory. Call it with an id to publish another."""
    def publish(id_: int) -> None:
        store._cache["IN"] = {"id": id_, "checked": time.monotonic(), "snap": {"meta": {"id": id_}, "rows": []}}
    monkeypatch.setattr(store, "_cache", {})
    store._answers.clear()
    store._failed.clear()
    publish(1)
    yield publish
    store._answers.clear()


def crowd(n, f):
    with ThreadPoolExecutor(n) as ex:
        return [x.result() for x in [ex.submit(f) for _ in range(n)]]


def test_a_crowd_asking_the_same_thing_makes_one_calculation(scan):
    runs = []
    def build():
        runs.append(1)
        time.sleep(0.1)
        return {"n": len(runs)}
    got = crowd(30, lambda: store.per_scan("IN", ("chart", "TCS"), build))
    assert len(runs) == 1 and {gzip.decompress(x) for x in got} == {b'{"n":1}'}
    store.per_scan("IN", ("chart", "INFY"), build)
    assert len(runs) == 2  # another question
    scan(2)
    assert json.loads(gzip.decompress(store.per_scan("IN", ("chart", "TCS"), build))) == {"n": 3}  # another scan
    assert not store._working


def test_a_failed_calculation_is_not_remembered(scan):
    with pytest.raises(ZeroDivisionError):
        store.per_scan("IN", ("x",), lambda: 1 / 0)
    assert gzip.decompress(store.per_scan("IN", ("x",), lambda: {})) == b"{}"


def test_answers_stay_within_their_memory(scan, monkeypatch):
    monkeypatch.setattr(store, "ANSWERS_MAX", 200)
    for i in range(50):
        store.per_scan("IN", (i,), lambda: {"i": i})
    assert sum(map(len, store._answers.values())) <= 200 and ("IN", 1, 49) in store._answers


def test_a_crowd_on_a_cold_start_loads_the_scan_once(scan, monkeypatch):
    store._cache.clear()
    loads = []
    def refresh(m):
        loads.append(m)
        time.sleep(0.1)
        scan(7)
        return store._cache[m]
    monkeypatch.setattr(store, "_refresh", refresh)
    assert {x["id"] for x in crowd(20, lambda: store._latest("IN"))} == {7} and len(loads) == 1


def test_nobody_waits_while_a_newer_scan_loads(scan, monkeypatch):
    store._cache["IN"]["checked"] -= 999
    monkeypatch.setattr(store, "_refresh", lambda m: time.sleep(0.5) or store._cache[m])
    def timed():
        t = time.monotonic()
        store._latest("IN")
        return time.monotonic() - t
    assert sorted(crowd(10, timed))[-2] < 0.2  # one of them does the work


def test_a_crowd_does_not_wait_in_line_for_a_dead_database(scan, monkeypatch):
    store._cache.clear()
    def refresh(m):
        time.sleep(0.3)
        raise psycopg.OperationalError
    monkeypatch.setattr(store, "_refresh", refresh)
    c, t = TestClient(main.app), time.monotonic()
    assert {r.status_code for r in crowd(20, lambda: c.get("/api/scanner/stock/TCS"))} == {503}
    assert time.monotonic() - t < 1.5  # 20 x 0.3 s in line would take 6

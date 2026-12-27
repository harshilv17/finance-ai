"""What people rely on, through the real API and a real Postgres."""
import json
from datetime import date, timedelta

import pandas as pd
import pytest
from fastapi.testclient import TestClient

import main

CODE, OTHER = "a" * 36, "b" * 36


@pytest.fixture
def api(database):
    database.init()
    main._summaries.clear()
    return TestClient(main.app)  # not entered, so startup hooks (Telegram, warm-up thread) do not run


def publish(store, close: float, day: str = "2026-12-24", market: str = "IN", symbol: str = "TCS") -> None:
    row = {"symbol": symbol, "name": "Tata Consultancy", "currentClose": close, "candleDate": day, "rsRankScore": 90, "turnoverCr": 50}
    store.save_snapshot({"scanDate": day, "universe": "test", "total": 1}, [row], [{"date": day, "all": {}}], market)
    store._cache.clear()


def test_a_scan_reaches_the_screener_and_the_stock_page(api, database):
    assert api.get("/api/scanner/snapshot").status_code == 404  # nothing scanned yet, and it says so
    publish(database, 3000)
    snap = api.get("/api/scanner/snapshot").json()
    assert snap["data"][snap["cols"].index("symbol")] == ["TCS"]
    assert api.get("/api/scanner/stock/TCS.NS").json()["currentClose"] == 3000
    assert api.get("/api/scanner/stock/NOPE").status_code == 404
    publish(database, 3100)  # the same day again: replaced, not doubled
    assert api.get("/api/scanner/stock/TCS").json()["currentClose"] == 3100
    assert len(api.get("/api/scanner/breadth").json()["items"]) == 1


def test_markets_do_not_mix(api, database):
    publish(database, 3000)
    publish(database, 200, market="US", symbol="AAPL.US")
    assert api.get("/api/scanner/stock/AAPL.US").json()["currentClose"] == 200
    assert api.get("/api/scanner/snapshot", params={"market": "IN"}).json()["meta"]["id"] == 1


def test_chart_draws_from_stored_prices_and_a_repeated_download_changes_nothing(api, database):
    days = [date(2026, 1, 1) + timedelta(days=i) for i in range(60)]
    df = pd.DataFrame([("TCS", d, 10.0, 12.0, 9.0, 10.0 + i, 1000) for i, d in enumerate(days)],
                      columns=["symbol", "d", "open", "high", "low", "close", "volume"])
    database.upsert_candles(df)
    database.upsert_candles(df)
    chart = api.get("/api/scanner/chart/TCS").json()
    assert len(chart["dates"]) == 60 and chart["close"][-1] == 69


def test_lists_follow_their_owner_and_nobody_else(api):
    lists = {"fa:lists": {"a": {"items": {"TCS": 1}}}}
    for _ in range(2):  # sent twice, as after a lost reply
        assert api.put("/api/sync", json=lists, headers={"X-Sync-Code": CODE}).status_code == 200
    assert api.get("/api/sync", headers={"X-Sync-Code": CODE}).json()["data"] == lists
    assert api.get("/api/sync", headers={"X-Sync-Code": OTHER}).json()["data"] is None
    assert api.get("/api/sync").status_code == 422
    with main.scr_store.db() as c:
        assert CODE not in str(c.execute("select * from sync").fetchall())  # only its hash is stored


def test_new_code_updates_an_old_database_without_losing_rows(api, database):
    """25 Dec 2026: the API met tables from before the `market` column, and every data request failed."""
    with database.db() as c:
        c.execute("drop table snapshots, breadth")
        c.execute("""create table snapshots (id serial primary key, scan_date date not null,
                     created_at timestamptz not null default now(), meta jsonb not null, rows jsonb not null)""")
        c.execute("create table breadth (d date primary key, data jsonb not null)")
        c.execute("insert into snapshots (scan_date, meta, rows) values ('2026-12-01', %s, %s)",
                  (json.dumps({"scanDate": "2026-12-01"}), json.dumps([{"symbol": "TCS", "currentClose": 1}])))
    database.init()
    database.init()  # every start runs it
    assert api.get("/api/scanner/stock/TCS").json()["currentClose"] == 1

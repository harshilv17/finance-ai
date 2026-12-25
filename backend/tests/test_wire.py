import gzip
import json

from app.screener import store
from fastapi.testclient import TestClient

import main

ROWS = [{"symbol": f"S{i}", "name": f"Stock {i}", "marketCap": "Large" if i else "Nano", "currentClose": 100 + i, "rsRankScore": i % 99, "turnoverCr": 9 if i > 20 else 0.1,
         "stage2Pass": i % 2 == 0, "dailyPivots": {"pp": i, "r1": 1}, "weeklyPivots": None, "stage2Rules": {"ema200Rising": True},
         "accumulationDetails": {"volUpDownRatio": 1.5}, "monthlyPivots": {"pp": 9}} for i in range(150)]


def rows_of(r) -> list[dict]:
    d = r.json()
    return [dict(zip(d["cols"], x)) for x in zip(*d["data"])]


def serve(monkeypatch, id_=7):
    meta = {"id": id_, "scanDate": "2026-12-24", "universe": "All", "total": len(ROWS)}
    listed = [store._listed(r) for r in ROWS]
    hit = {"id": id_, "snap": {"meta": meta, "rows": ROWS}, "wire": store.pack(meta, listed), "first": store.pack(meta, store.opening(listed))}
    monkeypatch.setattr(store, "_latest", lambda m: hit if m == "IN" else None)
    monkeypatch.setattr(store, "breadth_history", lambda n, m="IN": [])
    main._summaries.clear()
    return TestClient(main.app)  # not entered, so startup hooks (database, Telegram) do not run


def test_snapshot_keeps_every_stock_and_flattens_what_the_health_check_reads(monkeypatch):
    got = rows_of(serve(monkeypatch).get("/api/scanner/snapshot"))
    assert [r["symbol"] for r in got] == [r["symbol"] for r in ROWS]
    assert got[3]["pivot"] == 3 and got[3]["wPivot"] is None and got[3]["ema200Rising"] and got[3]["volUpDown"] == 1.5
    assert not store.NOT_LISTED & set(got[0])


def test_first_is_the_top_of_what_the_screener_opens_on(monkeypatch):
    c = serve(monkeypatch)
    full, first = (rows_of(c.get("/api/scanner/snapshot", params=p)) for p in ({}, {"first": True}))
    tradeable = [r for r in full if r["turnoverCr"] >= store.LIQUID]
    assert len(tradeable) == 129 and first == sorted(tradeable, key=lambda r: -r["rsRankScore"] if r["rsRankScore"] else 1)[:100]


def test_browsers_may_keep_only_the_exact_scan_they_asked_for(monkeypatch):
    c = serve(monkeypatch)
    cc = lambda **p: c.get("/api/scanner/snapshot", params=p).headers["cache-control"]  # noqa: E731
    assert "immutable" in cc(v=7)
    assert cc() == cc(v=6) == cc(v=7, first=True) == "no-cache"


def test_summary_follows_a_new_scan(monkeypatch):
    c = serve(monkeypatch)
    core, both = (c.get("/api/scanner/summary", params={"scope": s}) for s in ("core", "all"))
    assert len(rows_of(core)) == 149 and len(rows_of(both)) == 150  # the landing page leaves out Nano caps
    assert "sector" in core.json()["cols"] and "sector" not in both.json()["cols"]
    c = serve(monkeypatch, 8)
    assert c.get("/api/scanner/summary").status_code == 200 and list(main._summaries) == [("core", 8)]


def test_pack_survives_an_empty_scan():
    assert json.loads(gzip.decompress(store.pack({"id": 1}, []))) == {"meta": {"id": 1}, "cols": [], "data": []}

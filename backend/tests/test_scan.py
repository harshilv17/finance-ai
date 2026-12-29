"""The nightly scan from start to finish against a made-up Yahoo and a real Postgres. Visitors must keep the last good
scan whatever goes wrong halfway, and the next night must work again."""
import dataclasses

import pytest

from app.screener import engine, job
from app.screener.markets import MARKETS
from tests.market import DAYS, Yahoo, install

SIZE = 12


class Redis:
    """The few commands a scan uses."""
    def __init__(self): self.d = {}
    def set(self, k, v, nx=False, ex=None): return None if nx and k in self.d else self.d.update({k: v}) or True
    def delete(self, k): self.d.pop(k, None)
    def expire(self, k, s): pass
    def hset(self, k, mapping): self.d.setdefault(k, {}).update(mapping)
    def hgetall(self, k): return self.d.get(k, {})


@pytest.fixture
def night(database, monkeypatch):
    """Everything up to the second-last session is scanned. The last one is still to come."""
    yahoo = Yahoo(len(DAYS) - 1)
    install(monkeypatch.setattr, monkeypatch.setitem, yahoo, SIZE)
    monkeypatch.setattr(database, "R", Redis())
    job.run("IN")
    yahoo.days, yahoo.asked = len(DAYS), []
    return yahoo


def shown(store):
    store._cache.clear()
    return store.latest_snapshot("IN")


def day(i):
    return DAYS[i].date().isoformat()


def bars(store, symbol="TCS"):
    return store.load_candles(symbol).set_index("d").close


def test_the_next_night_adds_one_day_and_downloads_only_the_last_week(night, database):
    assert shown(database)["meta"]["scanDate"] == day(-2)
    job.run("IN")
    snap = shown(database)
    assert snap["meta"]["scanDate"] == day(-1) and snap["meta"]["total"] == len(snap["rows"]) == SIZE
    assert len(bars(database)) == len(DAYS)              # overlapping days were replaced, not doubled
    assert all(start and start >= day(-15) for start, _ in night.asked)
    assert database.get_status()["status"] == "idle" and database.acquire_lock()


def test_a_refused_download_keeps_the_last_scan_and_the_next_try_works(night, database):
    night.down = True
    with pytest.raises(ConnectionError):
        job.run("IN")
    assert shown(database)["meta"]["scanDate"] == day(-2)
    assert database.get_status()["status"] == "error" and "Yahoo refused" in database.get_status()["message"]
    night.down = False
    job.run("IN")
    assert shown(database)["meta"]["scanDate"] == day(-1)


def test_a_crash_after_the_download_keeps_the_last_scan(night, database, monkeypatch):
    with monkeypatch.context() as m:
        m.setattr(engine, "build_snapshot", lambda *a, **k: 1 / 0)
        with pytest.raises(ZeroDivisionError):
            job.run("IN")
    assert len(bars(database)) == len(DAYS)              # the new prices are in
    assert shown(database)["meta"]["scanDate"] == day(-2)  # but nobody sees half a scan
    job.run("IN")
    assert shown(database)["meta"]["scanDate"] == day(-1) and len(bars(database)) == len(DAYS)


def test_a_crash_while_publishing_leaves_nothing_half_written(night, database, monkeypatch):
    before = database.breadth_history(5000)
    real = database.save_snapshot
    # The rows go in first and the breadth fails after them, inside one transaction.
    monkeypatch.setattr(database, "save_snapshot", lambda meta, rows, breadth, m: real(meta, rows, [*breadth, {"date": "not a day"}], m))
    with pytest.raises(Exception, match="not a day"):
        job.run("IN")
    assert shown(database)["meta"]["scanDate"] == day(-2) and database.breadth_history(5000) == before


def test_a_stock_without_prices_tonight_does_not_stop_the_others(night, database):
    night.missing = {"RELIANCE.NS"}
    job.run("IN")
    got = {r["symbol"]: r["candleDate"] for r in shown(database)["rows"]}
    assert got["TCS"] == day(-1) and got["RELIANCE"] == day(-2)  # its row says which day it is from


def test_a_stock_that_never_had_prices_is_left_out(database, monkeypatch):
    yahoo = Yahoo()
    yahoo.missing = {"RELIANCE.NS"}
    install(monkeypatch.setattr, monkeypatch.setitem, yahoo, SIZE)
    monkeypatch.setattr(database, "R", Redis())
    job.run("IN")
    assert len(shown(database)["rows"]) == SIZE - 1


def test_after_a_split_the_whole_history_is_fetched_again(night, database):
    old = bars(database)
    night.split = {"TCS.NS"}
    job.run("IN")
    new = bars(database)
    assert len(new) == len(DAYS) and new.iloc[0] == pytest.approx(old.iloc[0] / 5)
    assert abs(new.pct_change()).max() < 0.35            # no cliff left in the middle
    assert bars(database, "RELIANCE").iloc[0] > 0 and [t for s, t in night.asked if s == day(0)] == [["TCS.NS"]]


def test_two_scans_never_run_at_once(night, database):
    assert database.acquire_lock()
    with pytest.raises(RuntimeError, match="already running"):
        job.run("IN")
    assert not database.acquire_lock()                   # the refused one did not open the door for a third


def test_no_stock_list_at_all_is_an_error_not_an_empty_site(database, monkeypatch):
    install(monkeypatch.setattr, monkeypatch.setitem, Yahoo(), 0)
    monkeypatch.setitem(MARKETS, "IN", dataclasses.replace(MARKETS["IN"], load=dict))
    monkeypatch.setattr(database, "R", Redis())
    with pytest.raises(RuntimeError, match="no stock list"):
        job.run("IN")
    assert shown(database) is None


def test_a_source_that_keeps_refusing_is_left_alone():
    """Ratios and results dates: ten refusals in a row and the rest wait for the next night."""
    saved = []
    job._refresh("x", [str(i) for i in range(50)], lambda s: None if int(s) >= 5 else {"v": s}, lambda s, d: saved.append(s), lambda *_: None)
    assert saved == ["0", "1", "2", "3", "4"]
    asked = []
    job._refresh("x", [str(i) for i in range(50)], lambda s: asked.append(s) or (None if int(s) % 2 else {}), lambda s, d: None, lambda *_: None)
    assert len(asked) == 50                              # refused now and then is not refused for good

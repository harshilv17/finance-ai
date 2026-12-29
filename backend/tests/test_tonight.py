from datetime import date

import numpy as np
import pandas as pd

from app.screener import engine, tonight

RULES = list(tonight.RULES)


def bars(c, start="2024-01-01", vol=None):
    c = np.asarray(c, float)
    return pd.DataFrame({"open": c, "high": c * 1.01, "low": c * 0.99, "close": c, "volume": 1e6 if vol is None else vol},
                        index=pd.bdate_range(start, periods=len(c)))


def rows_of(frames, index):
    return {r["symbol"]: r for r in engine.build_snapshot(frames, index, {}, breadth_days=5)[0]}


def test_the_day_before_is_what_the_scan_said_the_day_before():
    """prevRules is worked out by a shortcut. It must equal a full scan of the data without the last day."""
    rng, index, changed = np.random.default_rng(3), bars(np.full(420, 1000.0)).close, 0
    for n in range(415, 421):  # the last day falls on every weekday, Monday included
        frames = {f"S{i}": bars(100 * np.exp(np.cumsum(rng.normal(0.0015, 0.02, n)))) for i in range(40)}
        now, was = rows_of(frames, index.iloc[:n]), rows_of({s: f.iloc[:-1] for s, f in frames.items()}, index.iloc[:n - 1])
        for s in frames:
            assert now[s]["prevRules"] == was[s]["stage2Rules"], (n, s)
            changed += now[s]["prevRules"] != now[s]["stage2Rules"]
    assert changed > 10


def test_a_new_listing_is_in_the_scan_without_made_up_signals():
    index = bars(np.full(300, 1000.0)).close
    frames = {"OLD": bars(100 * 1.002 ** np.arange(300))}
    for n in (4, 5, 12, 30, 49):
        frames[f"NEW{n}"] = bars(np.linspace(100, 130, n), start=index.index[-n].date().isoformat(), vol=np.r_[np.full(n - 1, 1e6), 9e6])
    got = rows_of(frames, index)
    assert "NEW4" not in got and {"NEW5", "NEW12", "NEW30", "NEW49"} <= set(got)
    for s, r in got.items():
        if s != "OLD":
            assert r["ipo"] and not r["breakoutPass"] and not r["stage2Pass"] and r["rsRankScore"] is None and r["baseHigh"] is None
    share = engine.build_snapshot(frames, index, {}, breadth_days=5)[1][-1]["all"]
    assert share["sampleSize"] == 1  # and it does not drag down the market's numbers


def row(sym="A", now=(), was=(), **kw):
    """now/was: the rules that do NOT hold."""
    return {"symbol": sym, "name": sym, "sector": None, "candleDate": "2026-12-24", "currentClose": 105.0, "chg1d": 5.0, "turnoverCr": 9,
            "breakoutPass": False, "breakoutDate": None, "baseHigh": 102.5, "volRatio": 3.14, "rsRankScore": 50,
            "stage2Rules": {k: k not in now for k in RULES}, "prevRules": {k: k not in was for k in RULES}, **kw}


def test_each_change_is_named_by_the_rule_that_turned():
    assert tonight.change(row()) is None
    assert tonight.change(row(was=["rsPositive"])) == ("up", "Over 50 days it is now ahead of the Nifty 50.")
    assert tonight.change(row("X.US", now=["rsPositive", "sma150Rising"])) == (
        "down", "Its 150-day average turned down, and over 50 days it is now behind the S&P 500.")
    assert tonight.change(row(now=["rsPositive"], was=["sma150Rising"])) is None  # was never an uptrend


def test_a_drawing_shows_the_line_that_was_crossed():
    """A stock can rise and still fall behind the index. Its picture then shows strength, ending under its own line."""
    index = bars(100 * 1.004 ** np.arange(200)).close
    slow = bars(np.r_[100 * 1.006 ** np.arange(150), 100 * 1.006 ** 149 * 1.003 ** np.arange(1, 51)]).close
    got = tonight.draw(slow, index, None)
    assert got["kind"] == "strength" and got["points"][-1] < got["level"] and slow.iloc[-1] > slow.iloc[-51]
    assert tonight.draw(slow, None, 240.0)["level"] == 240 and tonight.draw(slow, None, None)["avg"][0] is None
    calm = tonight.change(row(now=["rsPositive"]))[1]
    assert calm == "Over 50 days it is now behind the Nifty 50. Its price still holds above its 150-day average."


def test_only_tonights_breakouts_count():
    hit = {"breakoutPass": True, "breakoutDate": "2026-12-24"}
    assert tonight.change(row(**hit)) == ("out", "Closed above ₹102.50, its ceiling for 40 sessions, on 3.1× its usual volume.")
    assert tonight.change(row(**{**hit, "breakoutDate": "2026-12-22"})) is None
    assert tonight.change(row(**hit, chg1d=1.0)) is None  # it was already above the line yesterday


def test_the_page_counts_everything_but_draws_only_what_can_be_traded():
    rows = [row(f"S{i}", was=["rsPositive"], rsRankScore=i) for i in range(70)]
    rows += [row("THIN", was=["rsPositive"], turnoverCr=0.1), row("STALE", was=["rsPositive"], candleDate="2026-12-20")]
    got = tonight.tonight({"meta": {"scanDate": "2026-12-24"}, "rows": rows}, drawings=lambda *_: {})
    assert got["counts"] == {"out": 0, "up": 70, "down": 0} and len(got["lists"]["up"]) == 60 and got["trends"]
    assert got["lists"]["up"][0]["symbol"] == "S69"
    assert "THIN" in got["changed"] and "STALE" not in got["changed"]


def test_watchers_hear_about_big_moves_and_results():
    r = row(chg1d=-6.2, nextEarn="2026-12-26")
    assert tonight.notes(r, date(2026, 12, 24)) == ["Down 6.2% in one session.", "Results on 26 December."]


def test_scans_from_before_this_page_still_open():
    old = row(chg1d=1.0)
    del old["prevRules"]
    got = tonight.tonight({"meta": {"scanDate": "2026-12-24"}, "rows": [old]}, drawings=lambda *_: {})
    assert not got["trends"] and got["counts"] == {"out": 0, "up": 0, "down": 0}

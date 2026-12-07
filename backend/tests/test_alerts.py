from datetime import date

from app.alerts import events


def test_events_reports_what_changed():
    now = {"breakoutPass": True, "breakoutDate": "2026-12-07", "candleDate": "2026-12-07", "darvasBreakout": False,
           "stage2Pass": True, "aboveEma200": True, "chg1d": 6.2, "nextEarn": "2026-12-09"}
    prev = {"stage2Pass": False, "aboveEma200": True}
    assert events(now, prev, date(2026, 12, 7)) == [
        "broke out of its base", "entered a Stage 2 uptrend", "moved +6.2% today", "reports results on 09 Dec"]
    assert events({"chg1d": 1.0, "candleDate": "2026-12-07"}, None, date(2026, 12, 7)) == []

"""Data-quality guards in the nightly job, and the NSE shareholding parser."""
from datetime import date, datetime, timezone

import pandas as pd

from app.screener import holdings, markets
from app.screener.job import drop_open_bar, fetch_from, rescaled, with_known
from app.screener.markets import MARKETS, NOT_COMMON, market_of, yahoo


def test_unfinished_bar_is_dropped_only_during_the_session():
    df = pd.DataFrame({"d": [date(2026, 12, 15), date(2026, 12, 16)], "close": [1.0, 2.0]})
    during = datetime(2026, 12, 16, 5, 5, tzinfo=timezone.utc)  # 10:35 IST, market open
    after = datetime(2026, 12, 16, 11, 0, tzinfo=timezone.utc)  # 16:30 IST
    assert list(drop_open_bar(df, during, MARKETS["IN"]).d) == [date(2026, 12, 15)]
    assert len(drop_open_bar(df, after, MARKETS["IN"])) == 2


def test_split_is_detected_but_a_big_day_is_not():
    d1, d2 = date(2026, 12, 15), date(2026, 12, 16)
    stored = pd.DataFrame({"symbol": ["SPLIT", "SPLIT", "HOT"], "d": [d1, d2, d1], "close": [1000.0, 1010.0, 100.0]})
    new = pd.DataFrame({"symbol": ["SPLIT", "SPLIT", "HOT", "HOT"], "d": [d1, d2, d1, d2],
                        "close": [200.0, 202.0, 100.0, 120.0]})
    assert rescaled(new, stored) == ["SPLIT"]
    assert rescaled(new, stored.iloc[:0]) == []


def test_fund_holdings():
    tag = '<in-bse-shp:{} contextRef="{}" decimals="INF" unitRef="pure">{}</in-bse-shp:{}>'
    pct, n = "ShareholdingAsAPercentageOfTotalNumberOfShares", "NumberOfShareholders"
    xml = (tag.format(pct, "MutualFundsOrUTI_Context15", 0.0129, pct) + tag.format(n, "MutualFundsOrUTI_ContextI", 44, n)
           + tag.format(pct, "MutualFundsOrUTI_ContextI", 0.0565, pct))
    assert holdings.parse(xml) == {"pct": 5.65, "funds": 44}  # the summary, not one fund's line
    assert holdings.parse("<xml/>") == {"pct": 0.0, "funds": 0}

    q = [{"date": "2026-09-30", "pct": 5.65, "funds": 44}, {"date": "2026-06-30", "pct": 5.0, "funds": 40}]
    assert holdings.row_fields(q) == {"mfPct": 5.65, "mfFunds": 44, "mfDate": "2026-09-30", "mfChg": 0.65, "mfFundsChg": 4}
    assert holdings.row_fields(q[:1])["mfChg"] is None
    assert set(holdings.row_fields(None).values()) == {None}


def test_symbols_map_to_yahoo():
    assert [yahoo(s) for s in ("TCS", "3CIT.BO", "AAPL.US", "BRK-B.US")] == ["TCS.NS", "3CIT.BO", "AAPL", "BRK-B"]
    assert [market_of(s) for s in ("TCS", "3CIT.BO", "AAPL.US")] == ["IN", "IN", "US"]
    assert NOT_COMMON.search("Acme Corp - Warrants") and NOT_COMMON.search("Bank 5.25% Series L")
    assert not NOT_COMMON.search("United Airlines Holdings, Inc. - Common Stock")


def test_downloads_are_grouped_by_week():
    today = date(2026, 12, 24)  # a Thursday
    assert fetch_from(None, today) is None
    assert {fetch_from(date(2026, 12, d), today) for d in (21, 22, 23, 24)} == {"2026-12-14"}
    assert fetch_from(date(2026, 8, 20), today) == "2026-08-01"  # idle for months: one group per month


def test_scan_is_due_once_per_trading_day():
    m = MARKETS["IN"]
    at = lambda d, h, mi=0: datetime(2026, 12, d, h, mi, tzinfo=m.tz)  # noqa: E731
    yesterday = at(23, 16)
    assert not m.scan_due(at(24, 15, 30), yesterday)      # Thursday, session still open
    assert m.scan_due(at(24, 15, 46), yesterday)          # closed
    assert not m.scan_due(at(24, 18), at(24, 16))         # already scanned
    assert m.scan_due(at(25, 6), yesterday)               # late start next morning still catches it
    assert not m.scan_due(at(27, 12), at(25, 16))         # Sunday, Friday is done
    assert m.scan_due(at(27, 12), at(24, 16))             # Sunday, Friday was missed
    assert m.scan_due(at(24, 20), None) and m.scan_due(at(24, 11), None)  # an empty database never waits
    us = MARKETS["US"]
    assert not us.scan_due(datetime(2026, 12, 23, 20, tzinfo=timezone.utc), datetime(2026, 12, 22, 22, tzinfo=timezone.utc))
    assert us.scan_due(datetime(2026, 12, 23, 21, 20, tzinfo=timezone.utc), datetime(2026, 12, 22, 22, tzinfo=timezone.utc))


def test_a_refused_stock_list_keeps_the_last_good_one():
    known = {f"S{i}": {"sector": "IT"} for i in range(100)}
    assert len(with_known({}, known)) == 100
    assert len(with_known({"S1": {"sector": None}}, known)) == 100
    assert with_known({"S1": {"sector": None}}, known)["S1"]["sector"] == "IT"
    assert len(with_known({f"S{i}": {"sector": "IT"} for i in range(95)}, known)) == 95  # ordinary delistings
    assert with_known({"NEW": {"sector": None}}, {}) == {"NEW": {"sector": None}}


def test_refused_stock_list_is_retried(monkeypatch):
    calls = {"n": 0}

    def industry(region, exchanges, sector, name):
        calls["n"] += 1
        if calls["n"] <= 5:
            raise ConnectionError("401")
        return [{"symbol": name}]
    monkeypatch.setattr(markets, "_industry", industry)
    monkeypatch.setattr(markets, "RETRY_WAITS", (0, 0))
    assert len(markets.listing("us", ["NMS"])) > 100   # the second round got everything
    monkeypatch.setattr(markets, "_industry", lambda *a: 1 / 0)
    assert markets.listing("us", ["NMS"]) == {}          # refused throughout: empty, not an exception

"""Engine checks. Run: python -m pytest tests  (or: python -m tests.test_engine)

Parity test: recompute indicators from a reference chart's raw candles and diff against the
reference's own precomputed arrays (screener/RESEARCH.md §8). The fixture is a third-party
API response, so it's gitignored; the test skips without it.
"""
import json
from pathlib import Path

import numpy as np
import pandas as pd

from app.screener import engine

FIXTURE = Path(__file__).parent / "fixtures" / "chart_PCJEWELLER.json"


def _frame(candles):
    df = pd.DataFrame(candles)
    df.index = pd.to_datetime(df.pop("date"))
    return df.astype(float)


def _max_err(ours: pd.Series, ref: list) -> float:
    ref = pd.Series(ref, index=ours.index, dtype=float)
    assert ours.isna().equals(ref.isna()), "warmup (first non-null index) differs"
    return float((ours - ref).abs().max())


def test_parity_with_reference():
    if not FIXTURE.exists():
        import pytest
        pytest.skip("reference fixture not present")
    ref = json.loads(FIXTURE.read_text())
    for block, emas in ((ref, (10, 20, 50, 200)), (ref["weekly"], (10, 20, 50, 200))):
        d = engine.indicators(_frame(block["candles"]), emas=emas)
        for n in emas:
            assert _max_err(d[f"ema{n}"], block[f"ema{n}"]) < 1e-6, f"ema{n}"
        assert _max_err(d.rsi, block["rsi"]) < 0.06, "rsi"          # reference rounds to 1dp
        assert _max_err(d.rsiMa, block["rsiAverage"]) < 0.06, "rsiMa"
        assert _max_err(d.volAvg, block["volumeAverage"]) < 1e-3, "volAvg"


def test_cross_sectional_rank_and_stage2():
    # 3 synthetic stocks over 300 days: strong uptrend, flat, downtrend. Index flat.
    dates = pd.bdate_range("2024-01-01", periods=300)
    t = np.arange(300)

    def mk(close):
        return pd.DataFrame({"open": close, "high": close * 1.01, "low": close * 0.99,
                             "close": close, "volume": 1e6}, index=dates)

    frames = {"UP": mk(100 * 1.004 ** t), "FLAT": mk(100 + np.sin(t / 5)), "DOWN": mk(100 * 0.997 ** t)}
    index = pd.Series(1000.0, index=dates)
    rows, breadth = engine.build_snapshot(frames, index, {"UP": {"cap": "Large"}}, breadth_days=50)
    by = {r["symbol"]: r for r in rows}

    assert by["UP"]["rs50Rank"] > by["FLAT"]["rs50Rank"] > by["DOWN"]["rs50Rank"]
    assert by["UP"]["rsTier"] == "A" and by["DOWN"]["rsTier"] == "D"
    rules = by["UP"]["stage2Rules"]
    assert all(rules[k] for k in ("priceAboveSma150", "sma150Rising", "ema50AboveEma200",
                                  "ema200Rising", "rsPositive", "priceAboveWeeklyEma50"))
    assert by["DOWN"]["stage2Score"] <= 1 and not by["DOWN"]["stage2Pass"]
    assert by["UP"]["emaAligned"] and by["UP"]["emaCross"] == "bull"
    assert len(breadth) == 50 and breadth[-1]["all"]["pctAboveEma200"] == round(100 / 3, 1)
    json.dumps(rows), json.dumps(breadth)  # must be JSON-safe (no numpy types)


def test_pivots():
    p = engine.pivots(pd.Series({"high": 110.0, "low": 90.0, "close": 100.0}))
    assert p == {"pp": 100.0, "r1": 110.0, "r2": 120.0, "s1": 90.0, "s2": 80.0}
    assert engine.zone(105, p) == "R1-PP" and engine.zone(85, p) == "S1"


if __name__ == "__main__":
    test_parity_with_reference(); test_cross_sectional_rank_and_stage2(); test_pivots()
    print("ok")


def _ohlc(closes, highs=None):
    c = pd.Series(closes, index=pd.bdate_range("2026-01-01", periods=len(closes)), dtype=float)
    h = pd.Series(highs, index=c.index, dtype=float) if highs else c + 1
    return pd.DataFrame({"open": c, "high": h, "low": c - 1, "close": c, "volume": 1000.0})


def test_patterns_and_earnings():
    # Fractal high of 20 at bar 3 (confirmed by bar 5); today's close crosses it.
    d = _ohlc([10, 11, 12, 15, 12, 11, 12, 13, 21], highs=[11, 12, 13, 20, 13, 12, 13, 14, 22])
    assert engine.fractal_breakout(d) == (20.0, True)
    assert engine.fractal_breakout(d.iloc[:-1]) == (20.0, False)  # yesterday: still below

    # Darvas: flat box with a top of 31 set early, held 20 bars, then a close above it.
    flat = _ohlc([25] * 5 + [30] + [27] * 19 + [33])
    assert engine.darvas(flat) == (31.0, 26.0, True)
    assert engine.darvas(flat.iloc[:-1])[2] is False
    fresh_top = _ohlc([25] * 23 + [30, 31])  # top made yesterday: box not formed yet
    assert engine.darvas(fresh_top) == (None, None, False)

    c = pd.Series([100, 100, 110, 121, 121], index=pd.bdate_range("2026-01-05", periods=5), dtype=float)
    e = engine.earnings_reaction(c, ["2025-10-01", "2026-01-07", "2026-04-08"])
    assert (e["lastEarn"], e["nextEarn"]) == ("2026-01-07", "2026-04-08")
    assert (e["ePrePct"], e["eDayPct"], e["ePostPct"]) == (0.0, 10.0, 10.0)
    assert engine.earnings_reaction(c, [])["lastEarn"] is None


def test_signal_ages_and_candles():
    c = pd.Series([10, 10, 12, 12, 12], dtype=float)
    assert engine.pivot_ago(c, pd.Series([11.0] * 5)) == 2       # crossed above 11 two bars ago
    assert engine.pivot_ago(c, pd.Series([20.0] * 5)) is None

    d = _ohlc([10, 11, 12, 15, 12, 11, 12, 13, 21, 22], highs=[11, 12, 13, 20, 13, 12, 13, 14, 22, 23])
    assert engine.ago(d, lambda x: engine.fractal_breakout(x)[1]) == 1  # broke out yesterday

    def bars(*rows):
        return pd.DataFrame(rows, columns=["open", "high", "low", "close"], dtype=float)
    assert "bullEngulf" in engine.patterns(bars((10, 10.2, 8.8, 9), (8.9, 10.6, 8.8, 10.5)))
    assert "hammer" in engine.patterns(bars((10, 11, 9, 10), (10, 10.4, 7, 10.4)))
    assert engine.patterns(bars((10, 12, 8, 11), (10, 11, 9, 10))) == ["doji", "insideBar"]

    # 40 quiet bars, then +10% on 5x volume two bars before the end.
    q = _ohlc([100.0] * 40 + [110, 110, 110])
    q["volume"] = [1000.0] * 40 + [5000, 1000, 1000]
    q["volAvg"] = q.volume.rolling(20).mean()
    b = engine.breakout_candle(q)
    assert (b["boPct"], b["boAgo"]) == (10.0, 2) and b["boVol"] > 4


def test_breakout_history_matches_the_row():
    # breadth's vectorised flag must agree with symbol_row's breakoutPass on the latest bar
    rng, dates, seen = np.random.default_rng(1), pd.bdate_range("2024-01-01", periods=300), set()
    for _ in range(60):
        c = 100 * np.exp(np.cumsum(rng.normal(0.001, 0.02, 300)))
        raw = pd.DataFrame({"open": c, "high": c * 1.01, "low": c * 0.99, "close": c,
                            "volume": rng.lognormal(10, 0.8, 300)}, index=dates)
        d = engine.indicators(raw)
        row = engine.symbol_row(d, engine.indicators(engine.resample(raw, "W-FRI"), emas=engine.W_EMAS),
                                engine.resample(raw, "ME"))
        assert bool(engine.breakout_flags(d).iloc[-1]) == row["breakoutPass"]
        seen.add(row["breakoutPass"])
    assert seen == {True, False}


def test_sector_flow():
    up, down = _ohlc([100.0] * 29 + [110]), _ohlc([100.0] * 29 + [90])
    up["volume"] = 3e6
    down["volume"] = 1e6
    f = engine.sector_flow({"A": up, "B": down}, {"A": {"sector": "X"}, "B": {"sector": "X"}}, days=3)
    x = f["sectors"]["X"]
    assert len(f["dates"]) == 3 and x["share"][-1] == 100.0
    assert x["net"][-1] == round((330 - 90) / (330 + 90), 2) and x["net"][0] is None  # nothing moved
    assert x["value"][-1] == 42 and x["rel"][-1] == round(42 / 40, 2)


def test_special_sessions_and_gaps_do_not_distort_strength():
    dates = pd.bdate_range("2024-01-01", periods=300)
    t = np.arange(300)
    mk = lambda k: pd.DataFrame({"open": 100 * k ** t, "high": 101 * k ** t, "low": 99 * k ** t,  # noqa: E731
                                 "close": 100 * k ** t, "volume": 1e6}, index=dates)
    frames = {f"S{i}": mk(1 + i / 10_000) for i in range(10)}
    odd = dates[-21] + pd.Timedelta(hours=1)          # a session only one stock traded in
    frames["S0"] = pd.concat([frames["S0"], frames["S0"].iloc[[-21]].set_axis([odd])]).sort_index()
    frames["S5"] = frames["S5"].drop(dates[-21])       # and a stock that skipped the day 20 sessions back
    rows, breadth = engine.build_snapshot(frames, pd.Series(1000.0, index=dates), {}, breadth_days=60)
    by = {r["symbol"]: r for r in rows}
    ranks = [by[f"S{i}"]["rsRankScore"] for i in range(10)]
    assert ranks == sorted(ranks) and None not in ranks
    assert min(b["all"]["sampleSize"] for b in breadth) >= 9


def test_shape_keeps_the_outline():
    up = engine.shape(pd.Series(np.arange(200.0)))
    assert len(up) == 30 and up[0] == "0" and up[-1] == "X" and list(up) == sorted(up)
    assert engine.shape(pd.Series([5.0] * 9)) == "D" * 9 and engine.shape(pd.Series([1.0])) == ""
    assert not set(engine.shape(pd.Series(np.random.default_rng(0).normal(100, 9, 300)))) & set('"\\')  # needs no escaping in JSON

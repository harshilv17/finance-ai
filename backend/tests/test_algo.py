"""Strategy signals, risk limits, costs and the simulator."""
import json
from datetime import time

import numpy as np
import pandas as pd
import pytest

from app.algo.strategy import Config, backtest, charges, signals, simulate, size


def day(rows, date="2026-12-01"):
    """rows: (open, high, low, close, volume) per 5-minute bar from 09:15."""
    idx = pd.date_range(f"{date} 09:15", periods=len(rows), freq="5min", tz="Asia/Kolkata")
    return pd.DataFrame(rows, columns=["open", "high", "low", "close", "volume"], index=idx, dtype=float)


FLAT = (100, 100.5, 99.5, 100, 1000)
BREAK = (100, 101.2, 100, 101, 5000)  # closes above the 100.5 range high on 5x volume
CFG = Config(slippage_pct=0, capital=100_000, risk_pct=0.5, max_positions=2)


def test_charges_match_a_hand_calculation():
    # buy 50,000, sell 50,500: brokerage 15 + 15.15, STT 12.625, stamp 1.5, exchange 3.08535, SEBI 0.1005, GST 18%
    assert charges(50_000, 50_500) == round(30.15 + 12.625 + 1.5 + 3.08535 + 0.1005 + 0.18 * (30.15 + 3.08535 + 0.1005), 2)
    assert charges(1_000_000, 0) < 20 * 1.18 + 30 + 40  # brokerage is capped at 20 an order


def test_size_respects_risk_and_capital():
    assert size(100, 95, CFG) == 100          # 500 at risk / 5 a share
    assert size(100, 99.9, CFG) == 500        # risk alone would allow 5,000; capped at half the capital
    assert size(100, 100, CFG) == 0 and size(60_000, 59_000, CFG) == 0


def test_breakout_hits_target_and_stop():
    up = day([FLAT] * 3 + [BREAK, (101, 101.5, 100.8, 101.4, 2000), (101.4, 104.5, 101.2, 104, 2000)] + [FLAT] * 3)
    [t] = simulate({"X": up}, {}, CFG)
    assert (t.side, t.entry, t.stop, t.target, t.reason, t.exit) == (1, 101, 99.5, 104, "target", 104)  # 1.5 risk, 2R
    assert t.qty == 333 and t.gross == 999 and t.net == round(999 - t.costs, 2)

    both = day([FLAT] * 3 + [BREAK, (101, 104.5, 99, 100, 2000)])  # touches stop and target in one bar
    assert simulate({"X": both}, {}, CFG)[0].reason == "stop"
    gap = day([FLAT] * 3 + [BREAK, (101, 101.2, 100.8, 101, 2000), (98, 98.5, 97, 98, 2000)])
    assert simulate({"X": gap}, {}, CFG)[0].exit == 98  # gapped through the stop: fills at the open, not the stop


def test_no_trade_without_volume_side_or_time():
    quiet = day([FLAT] * 3 + [(100, 101.2, 100, 101, 500), FLAT])
    assert simulate({"X": quiet}, {}, CFG) == []
    up = day([FLAT] * 3 + [BREAK, FLAT])
    assert simulate({"X": up}, {}, CFG.model_copy(update={"side": "short"})) == []
    late = day([FLAT] * 57 + [BREAK, FLAT, FLAT])  # breaks out at 14:00
    assert simulate({"X": late}, {}, CFG) == []
    assert signals(up.iloc[1:], None, CFG) == []  # first bar missing: no real opening range


def test_square_off_and_limits():
    hold = day([FLAT] * 3 + [BREAK] + [(101, 101.4, 100.6, 101, 1000)] * 71)
    [t] = simulate({"X": hold}, {}, CFG)
    assert t.reason == "square-off" and "T15:10" in t.exit_at
    many = {f"S{i}": hold for i in range(5)}
    assert len(simulate(many, {}, CFG)) == 2  # max_positions
    assert len(simulate(many, {}, CFG.model_copy(update={"max_positions": 5, "max_trades": 3}))) == 3
    drop = day([FLAT] * 3 + [BREAK, (101, 101, 99.6, 99.6, 2000), BREAK, BREAK])  # above the stop, but deep in loss
    cfg = CFG.model_copy(update={"max_loss_pct": 0.8, "max_positions": 2})
    got = simulate({"A": drop, "B": drop}, {}, cfg)
    assert {t.reason for t in got} == {"daily loss limit"} and len(got) == 2


@pytest.mark.parametrize("strategy", ["orb", "vwap", "prevday"])
def test_signals_never_use_the_future(strategy):
    rng = np.random.default_rng(3)
    cfg, seen = CFG.model_copy(update={"strategy": strategy}), 0
    for _ in range(25):
        c = 100 * np.exp(np.cumsum(rng.normal(0, 0.003, 75)))
        o = np.r_[100, c[:-1]]
        d = day(np.c_[o, np.maximum(o, c) * 1.001, np.minimum(o, c) * 0.999, c, rng.lognormal(8, 1, 75)])
        prev = {"high": 100.8, "low": 99.2}
        full = signals(d, prev, cfg)
        seen += len(full)
        for k in range(4, 75, 7):
            assert signals(d.iloc[:k], prev, cfg) == [s for s in full if s.i < k]
    assert seen > 5


def test_backtest_adds_up_and_config_is_guarded():
    d1 = day([FLAT] * 3 + [BREAK, (101, 104.5, 100.9, 104, 2000)])
    d2 = day([FLAT] * 3 + [BREAK, (101, 101, 99, 99, 2000)], "2026-12-02")
    r = backtest({"X": pd.concat([d1, d2])}, CFG)
    s = r["stats"]
    assert s["trades"] == 2 and s["winRate"] == 50 and s["days"] == 2
    assert s["net"] == round(sum(t["net"] for t in r["trades"]), 2) == round(s["gross"] - s["costs"], 2)
    assert s["maxDrawdown"] == -r["days"][1]["net"]
    json.dumps(r)  # goes over the API: no numpy types
    for bad in ({"risk_pct": 50}, {"square_off": time(15, 25)}, {"entry_until": time(15, 12)}, {"symbols": ["A"] * 41}):
        with pytest.raises(ValueError):
            Config(**bad)

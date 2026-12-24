"""The live runner against a fake broker that loses replies, refuses orders and fills late.
No test here can reach a real broker."""
from datetime import datetime, timedelta

import pytest

from app.algo import live
from app.algo.live import IST, Runner
from app.algo.strategy import Config
from tests.test_algo import BREAK, FLAT, day

CFG = Config(slippage_pct=0, capital=100_000, max_positions=2, max_loss_pct=1)


class Fake:
    """Market orders fill at once at `price`; stops wait. `lose`/`refuse` name legs to misbehave on, e.g. "e1"."""

    def __init__(self, bars):
        self.day, self.price, self.book, self.held = bars, 101.0, [], 0
        self.lose, self.refuse, self.hide, self.down = set(), set(), set(), False

    def _add(self, tag, side, qty, status, trigger=None):
        leg = tag.lstrip("fa0123456789")
        o = {"order_id": tag, "tag": tag, "side": side, "quantity": qty, "status": status, "trigger": trigger,
             "filled_quantity": 0, "average_price": 0, "status_message": None}
        if leg in self.refuse:
            o.update(status="REJECTED", status_message="margin")
        self.book.append(o)
        if o["status"] == "COMPLETE":
            self.fill(o)
        if leg in self.lose:
            raise ConnectionError("reply lost")

    def fill(self, o, price=None):
        o.update(status="COMPLETE", filled_quantity=o["quantity"], average_price=price or self.price)
        self.held += o["side"] * o["quantity"]

    def orders(self):
        if self.down:
            raise ConnectionError("down")
        return [dict(o) for o in self.book if o["tag"].lstrip("fa0123456789") not in self.hide]

    def market(self, s, side, qty, tag): self._add(tag, side, qty, "COMPLETE")
    def stop(self, s, side, qty, trigger, tag): self._add(tag, side, qty, "TRIGGER PENDING", trigger)
    def cancel(self, oid): next(o for o in self.book if o["order_id"] == oid)["status"] = "CANCELLED"
    def position(self, s): return self.held
    def ltp(self, syms): return dict.fromkeys(syms, self.price)
    def bars(self, syms, now): return {s: self.day for s in syms}
    def tags(self): return [o["tag"][3:] for o in self.book]


class Rig:
    def __init__(self):
        self.b = Fake(day([FLAT] * 3 + [BREAK]))  # breakout bar closes at 09:35
        self.now, self.stop, self.said, self.db = datetime(2026, 12, 1, 9, 35, 2, tzinfo=IST), False, [], []
        self.new_runner()

    def new_runner(self):
        """What a restart does: same database rows, same broker, nothing else."""
        self.r = Runner(self.b, CFG, ["X"], {}, [dict(t) for t in self.db], self.save, lambda: self.stop, self.said.append)

    def save(self, t):
        t.setdefault("id", len(self.db) + 1)
        self.db = [x for x in self.db if x["id"] != t["id"]] + [dict(t)]
        return t

    def go(self, ticks=1, seconds=3):
        for _ in range(ticks):
            self.over = self.r.tick(self.now)
            self.now += timedelta(seconds=seconds)
        return self.r.trades[0] if self.r.trades else None


@pytest.fixture
def rig(monkeypatch):
    monkeypatch.setattr(live, "MAX_ORDER_VALUE", 25_000)
    return Rig()


def test_buys_protects_and_takes_the_target(rig):
    t = rig.go(2)
    assert t["state"] == "open" and rig.b.tags() == ["e1", "s1"]
    assert t["qty"] == 247 and t["stop"] == 99.5 and t["target"] == 104  # 25,000 order cap beats the risk size of 333
    assert rig.b.book[1]["trigger"] == 99.5 and rig.b.book[1]["side"] == -1
    rig.b.price = 104.2
    rig.go(1)
    assert rig.b.book[1]["status"] == "CANCELLED" and rig.b.tags() == ["e1", "s1"]  # stop gone first
    t = rig.go(2)
    assert rig.b.tags() == ["e1", "s1", "x1"] and rig.b.held == 0
    assert (t["state"], t["reason"], t["exit"]) == ("closed", "target", 104.2) and t["net"] > 700
    rig.go(5)
    assert rig.b.tags() == ["e1", "s1", "x1"]  # the same bar never trades twice


def test_stop_fills_at_the_exchange(rig):
    rig.go(2)
    rig.b.fill(rig.b.book[1], 99.4)
    t = rig.go(1)
    assert (t["state"], t["reason"], t["exit"]) == ("closed", "stop", 99.4) and t["net"] < 0


def test_lost_reply_never_doubles_an_order(rig):
    rig.b.lose, rig.b.hide = {"e1", "s1", "x1"}, {"e1"}
    rig.go(3)
    assert rig.b.tags() == ["e1"]          # filled at the broker, but neither confirmed nor listed yet
    rig.b.hide = set()
    t = rig.go(3)
    assert t["state"] == "open" and rig.b.tags() == ["e1", "s1"]
    rig.b.price = 105
    t = rig.go(6)
    assert rig.b.tags() == ["e1", "s1", "x1"] and rig.b.held == 0 and t["state"] == "closed"


def test_order_that_surfaces_after_being_given_up_still_gets_a_stop(rig):
    rig.b.hide = {"e1"}
    assert rig.go(8)["state"] == "failed"
    rig.b.hide = set()
    assert rig.go(2)["state"] == "open" and rig.b.tags() == ["e1", "s1"]


def test_restart_picks_up_where_the_broker_is(rig):
    rig.go(1)                               # bought, then crashed before placing the stop
    rig.new_runner()
    rig.r.last_bar = rig.now.replace(second=0, microsecond=0)
    assert rig.go(2)["state"] == "open" and rig.b.tags() == ["e1", "s1"]
    rig.new_runner()
    rig.go(3)
    assert rig.b.tags() == ["e1", "s1"]


def test_crash_before_the_first_order_was_sent(rig):
    rig.save({"symbol": "X", "side": 1, "qty": 5, "stop": 99.5, "state": "entering", "at": rig.now.isoformat()})
    rig.now = rig.now.replace(hour=15, minute=10)
    rig.new_runner()
    rig.go(8)
    assert rig.over and rig.b.book == [] and rig.r.trades[0]["state"] == "failed"


def test_refused_stop_means_get_out(rig):
    rig.b.refuse = {"s1", "s2"}
    t = rig.go(6)
    assert rig.b.tags() == ["e1", "s1", "s2", "x1"] and rig.b.held == 0
    assert (t["state"], t["reason"]) == ("closed", "stop order refused")


def test_refused_entry_is_not_retried(rig):
    rig.b.refuse = {"e1"}
    t = rig.go(6)
    assert (t["state"], t["note"]) == ("failed", "margin") and rig.b.tags() == ["e1"]


def test_stop_button_loss_limit_and_square_off_all_flatten(rig):
    for how in ("button", "loss", "clock"):
        rig.__init__()
        rig.go(2)
        if how == "button":
            rig.stop = True
        elif how == "loss":
            rig.b.price = 96.9                # 247 x 4.1 is past 1% of 1 lakh
        else:
            rig.now = rig.now.replace(hour=15, minute=10)
        t = rig.go(4)
        assert t["state"] == "closed" and rig.b.held == 0, how
        assert t["reason"] == {"button": "you pressed stop", "loss": "daily loss limit", "clock": "square-off"}[how]
        assert rig.over is (how == "clock")


def test_refused_exit_alerts_and_backs_off(rig):
    rig.go(2)
    rig.b.refuse, rig.stop = {f"x{i}" for i in range(1, 9)}, True
    rig.go(20)
    assert sum(x.startswith("x") for x in rig.b.tags()) <= 4
    assert any("EXIT REFUSED" in m for m in rig.said)


def test_position_closed_by_hand_is_left_alone(rig):
    rig.go(2)
    rig.b.held, rig.b.price = 0, 104.5        # sold in the Kite app
    t = rig.go(5)
    assert t["state"] == "closed" and "x1" not in rig.b.tags() and rig.b.held == 0


def test_nothing_runs_unless_all_three_switches_are_on(monkeypatch):
    monkeypatch.setattr(live.state, "init", lambda: None)
    monkeypatch.setattr(live, "session", lambda: object())
    monkeypatch.setattr(live, "KiteBroker", lambda k: pytest.fail("connected to the broker"))
    today = live.state.today().isoformat()
    for env, armed in (("0", today), ("1", "2020-01-01"), ("1", None)):
        monkeypatch.setenv("ALGO_LIVE", env)
        monkeypatch.setattr(live.state, "get", lambda k, d=None: {"day": armed} if k == "armed" else None)
        live.main()


def test_slow_stop_and_exit_are_not_sent_twice(rig):
    rig.b.hide = {"s1"}
    rig.go(4)                                 # stop accepted but not listed for 12 seconds
    assert rig.b.tags() == ["e1", "s1"]
    rig.b.hide, rig.b.price = {"x1"}, 104.5
    rig.go(5)
    assert rig.b.tags() == ["e1", "s1", "x1"] and rig.b.held == 0
    rig.b.hide = set()
    assert rig.go(1)["state"] == "closed"

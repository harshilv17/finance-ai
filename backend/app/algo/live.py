"""Live intraday trading through Zerodha's Kite Connect. This places real orders with real money.

    python -m app.algo.live      # started by the scheduler at 09:10 IST on days you armed

Three things must all be true or nothing is sent: ALGO_LIVE=1 on the server, a Kite login from today, and
trading armed for today on the Algo page. Zerodha accepts API orders only from the static IP registered
in your Kite developer account.

How it stays safe across crashes and lost replies: every order carries a tag made from our trade id and
leg ("fa12e1" entry, "fa12s1" stop, "fa12x1" exit). Each tick reads the broker's order book and works out
from those tags what is open and what is missing. Nothing is remembered that the broker could contradict.
"""
from __future__ import annotations

import logging
import os
import time as clock
from datetime import datetime, timedelta

import pandas as pd

from app.algo import feed, state
from app.algo.strategy import BAR, Config, charges, signals, size
from app.screener.markets import MARKETS

log = logging.getLogger("algo")

IST = MARKETS["IN"].tz
TICK = 3                 # seconds between looks at the order book
UNSEEN = 15              # seconds to wait for an order to show up before believing it was never placed
DONE = ("COMPLETE", "REJECTED", "CANCELLED")
MAX_ORDER_VALUE = float(os.getenv("ALGO_MAX_ORDER_VALUE", "25000"))  # hard cap per order, whatever the settings say


class KiteBroker:
    """The few Kite calls the runner needs. Equity intraday (MIS) on NSE only."""

    def __init__(self, kite):
        self.kite = kite
        self.info = {i["tradingsymbol"]: (i["instrument_token"], i["tick_size"] or 0.05)
                     for i in kite.instruments("NSE") if i["segment"] == "NSE"}

    def orders(self) -> list[dict]:
        return self.kite.orders()

    def position(self, symbol: str) -> int:
        """Net intraday quantity: positive long, negative short."""
        return sum(p["quantity"] for p in self.kite.positions()["net"]
                   if p["tradingsymbol"] == symbol and p["product"] == "MIS" and p["exchange"] == "NSE")

    def ltp(self, symbols: list[str]) -> dict[str, float]:
        got = self.kite.ltp([f"NSE:{s}" for s in symbols]) if symbols else {}
        return {k.removeprefix("NSE:"): v["last_price"] for k, v in got.items()}

    def _place(self, symbol: str, side: int, qty: int, tag: str, **kw) -> None:
        # market_protection is required on API market orders; -1 lets the exchange's own band apply.
        self.kite.place_order(variety="regular", exchange="NSE", tradingsymbol=symbol, quantity=qty, product="MIS",
                              transaction_type="BUY" if side > 0 else "SELL", validity="DAY", tag=tag, market_protection=-1, **kw)

    def market(self, symbol: str, side: int, qty: int, tag: str) -> None:
        self._place(symbol, side, qty, tag, order_type="MARKET")

    def stop(self, symbol: str, side: int, qty: int, trigger: float, tag: str) -> None:
        tick = self.info[symbol][1]
        self._place(symbol, side, qty, tag, order_type="SL-M", trigger_price=round(round(trigger / tick) * tick, 2))

    def cancel(self, order_id: str) -> None:
        self.kite.cancel_order("regular", order_id)

    def bars(self, symbols: list[str], now: datetime) -> dict[str, pd.DataFrame]:
        # ponytail: one request per stock at Kite's 3 a second, so 25 stocks take about 8 seconds after
        # each bar closes. Build bars from the websocket feed if that delay ever matters.
        out = {}
        for s in symbols:
            if s not in self.info:
                continue
            rows = self.kite.historical_data(self.info[s][0], now.replace(hour=9, minute=15, second=0, microsecond=0), now, "5minute")
            if rows:
                out[s] = pd.DataFrame(rows).set_index("date")[["open", "high", "low", "close", "volume"]]
            clock.sleep(0.35)
        return out


class Runner:
    def __init__(self, broker, cfg: Config, symbols: list[str], prev: dict, trades: list[dict], save, killed, notify=lambda text: None):
        self.b, self.cfg, self.symbols, self.prev = broker, cfg, symbols, prev
        self.trades, self.save, self.killed, self.notify = trades, save, killed, notify
        self.halted = ""          # why no new trades, once set
        self.last_bar: datetime | None = None

    # ---------- reading the order book ----------

    def _legs(self, t: dict, leg: str) -> list[dict]:
        return [o for tag, o in self.book.items() if tag.startswith(f"fa{t['id']}{leg}")]

    def _may_place(self, t: dict, leg: str, now: datetime) -> bool:
        """False while an earlier attempt at this leg might still be on its way to the order book."""
        n, at = t.get(f"sent_{leg}", 0), t.get(f"sent_{leg}_at")
        return n <= len(self._legs(t, leg)) or (now - datetime.fromisoformat(at)).total_seconds() > UNSEEN

    def _send(self, t: dict, leg: str, now: datetime, order) -> None:
        """Record the attempt before sending it, so a crash in between is noticed rather than repeated."""
        n = max(t.get(f"sent_{leg}", 0), len(self._legs(t, leg))) + 1
        t[f"sent_{leg}"], t[f"sent_{leg}_at"] = n, now.isoformat()
        self.save(t)
        try:
            order(f"fa{t['id']}{leg}{n}")
        except Exception as e:  # refused, or the reply was lost: the next look at the order book settles it
            log.warning("%s %s: %s", t["symbol"], leg, e)
            t["note"] = f"{type(e).__name__}: {e}"[:200]
            self.save(t)

    # ---------- one trade ----------

    def _manage(self, t: dict, price: float | None, now: datetime, square_off: bool) -> None:
        entry = next(iter(self._legs(t, "e")), None)
        if entry is None:
            # Kept under review even after it is marked failed: if the order surfaces late, it gets its stop.
            if t["state"] == "entering" and (now - datetime.fromisoformat(t.get("sent_e_at", t["at"]))).total_seconds() > UNSEEN:
                t["state"] = "failed"
                self.save(t)
            return
        filled = int(entry.get("filled_quantity") or 0)
        if entry["status"] in DONE and not filled:
            if t["state"] != "failed":
                t.update(state="failed", note=entry.get("status_message") or entry["status"])
                self.save(t)
            return
        if entry["status"] not in DONE:
            if (now - datetime.fromisoformat(t["sent_e_at"])).total_seconds() > UNSEEN:
                self.b.cancel(entry["order_id"])  # not filled in 15 seconds: the price has moved on
            return

        exits = [o for leg in "sx" for o in self._legs(t, leg)]
        out = sum(int(o.get("filled_quantity") or 0) for o in exits)
        t["entry"], t["filled"] = float(entry["average_price"]), filled
        if t["state"] in ("entering", "failed"):
            t["state"] = "open"
            t["target"] = round(t["entry"] + t["side"] * self.cfg.target_r * abs(t["entry"] - t["stop"]), 2)
            self.save(t)
            self.notify(f"{'Bought' if t['side'] > 0 else 'Sold short'} {filled} {t['symbol']} at {t['entry']}, stop {t['stop']}, target {t['target']}")
        if out >= filled:
            if t["state"] != "closed":
                t["exit"] = round(sum(float(o["average_price"]) * int(o["filled_quantity"]) for o in exits if o.get("filled_quantity")) / out, 2)
                buy, sell = (t["entry"], t["exit"]) if t["side"] > 0 else (t["exit"], t["entry"])
                t["net"] = round(t["side"] * (t["exit"] - t["entry"]) * filled - charges(buy * filled, sell * filled), 2)
                t["state"], t["reason"] = "closed", t.get("leaving") or "stop"
                self.save(t)
                self.notify(f"Closed {t['symbol']} at {t['exit']} ({t['reason']}): {t['net']:+,.0f} after charges")
            if out > filled:
                self._halt(f"{t['symbol']}: exited more than we held. Check your positions in Kite now.")
            return

        left, live = filled - out, [o for o in exits if o["status"] not in DONE]
        failed_stops = sum(o["status"] in ("REJECTED", "CANCELLED") for o in self._legs(t, "s"))
        why = (self.halted if self.halted else "square-off" if square_off else
               "target" if price and t["side"] * (price - t["target"]) >= 0 else
               "stop order refused" if failed_stops >= 2 else t.get("leaving"))
        if why:
            t["leaving"] = t.get("leaving") or why
            if stops := [o for o in live if o in self._legs(t, "s")]:
                self.b.cancel(stops[0]["order_id"])      # confirm it is gone before selling, or both could fill
            elif not live and self._may_place(t, "x", now) and self._may_place(t, "s", now) and not self._exit_refused(t, now):
                held = self.b.position(t["symbol"]) * t["side"]
                if (qty := min(left, held)) > 0:         # never sell more than the broker says we hold
                    self._send(t, "x", now, lambda tag: self.b.market(t["symbol"], -t["side"], qty, tag))
                elif t.get("note") != "position closed outside the algo":
                    t.update(state="closed", reason="closed outside the algo", note="position closed outside the algo")
                    self.save(t)
        elif not live and self._may_place(t, "s", now):
            self._send(t, "s", now, lambda tag: self.b.stop(t["symbol"], -t["side"], left, t["stop"], tag))

    def _exit_refused(self, t: dict, now: datetime) -> bool:
        """After 3 refused exits, tell the owner and try once a minute instead of every tick."""
        if sum(o["status"] == "REJECTED" for o in self._legs(t, "x")) < 3:
            return False
        if not t.get("exit_alert"):
            t["exit_alert"] = True
            self.save(t)
            self.notify(f"EXIT REFUSED for {t['symbol']}. Close it yourself in the Kite app now.")
        return (now - datetime.fromisoformat(t["sent_x_at"])).total_seconds() < 60

    def _halt(self, why: str) -> None:
        if not self.halted:
            self.halted = why
            log.warning("halted: %s", why)
            self.notify(f"Algo stopped for today: {why}")

    def pnl(self, prices: dict[str, float]) -> float:
        total = 0.0
        for t in self.trades:
            if t["state"] == "closed":
                total += t.get("net", 0)
            elif t["state"] == "open" and t["symbol"] in prices:
                total += t["side"] * (prices[t["symbol"]] - t["entry"]) * t["filled"]
        return total

    # ---------- the loop body ----------

    def tick(self, now: datetime) -> bool:
        """One look at everything. Returns True when the day is over and nothing is left open."""
        self.book = {o["tag"]: o for o in self.b.orders() if (o.get("tag") or "").startswith("fa")}
        active = [t for t in self.trades if t["state"] != "closed"]
        prices = self.b.ltp(sorted({t["symbol"] for t in active if t["state"] == "open"}))
        if self.killed():
            self._halt("you pressed stop")
        elif self.pnl(prices) <= -self.cfg.capital * self.cfg.max_loss_pct / 100:
            self._halt("daily loss limit")
        square_off = now.time() >= self.cfg.square_off
        for t in active:
            try:
                self._manage(t, prices.get(t["symbol"]), now, square_off)
            except Exception:  # one stock's trouble must not leave the others unwatched
                log.exception("managing %s", t["symbol"])
        if square_off:
            return not any(t["state"] in ("entering", "open") for t in self.trades)
        self._look_for_entries(now)
        return False

    def _look_for_entries(self, now: datetime) -> None:
        bar = now.replace(second=0, microsecond=0) - timedelta(minutes=now.minute % 5)  # the bar forming now
        if self.halted or bar == self.last_bar or bar.time() < self.cfg.entry_from() or now.time() >= self.cfg.entry_until:
            return
        self.last_bar = bar
        for s, day in self.b.bars(self.symbols, now).items():
            day = day[day.index < bar]
            if not len(day) or day.index[-1] != bar - BAR:
                continue
            for sig in signals(day, self.prev.get(s), self.cfg):
                if sig.i == len(day) - 1:
                    self._enter(s, sig, now)

    def _enter(self, symbol: str, sig, now: datetime) -> None:
        busy = [t for t in self.trades if t["state"] in ("entering", "open")]
        used = [t for t in self.trades if t["state"] != "failed"]
        if len(busy) >= self.cfg.max_positions or len(used) >= self.cfg.max_trades or any(t["symbol"] == symbol for t in busy):
            return
        price = self.b.ltp([symbol]).get(symbol)
        if not price or sig.side * (price - sig.stop) <= 0:
            return
        qty = min(size(price, sig.stop, self.cfg), int(MAX_ORDER_VALUE / price))
        if qty < 1:
            return
        t = self.save({"symbol": symbol, "side": sig.side, "qty": qty, "stop": sig.stop, "state": "entering", "at": now.isoformat()})
        self.trades.append(t)
        self._send(t, "e", now, lambda tag: self.b.market(symbol, sig.side, qty, tag))


def session():
    """Today's logged-in Kite client, or None. Tokens expire early each morning, so yesterday's never counts."""
    from kiteconnect import KiteConnect
    key, tok = os.getenv("KITE_API_KEY"), state.get("kite_token")
    if not key or not tok or tok["day"] != state.today().isoformat():
        return None
    return KiteConnect(api_key=key, access_token=tok["token"])


def ready() -> dict[str, bool]:
    armed = state.get("armed") or {}
    return {"enabled": os.getenv("ALGO_LIVE") == "1", "login": session() is not None,
            "armed": armed.get("day") == state.today().isoformat()}


def notify(text: str) -> None:
    from app import alerts
    if (chat := os.getenv("ALGO_CHAT_ID")) and alerts.token():
        try:
            alerts.send(int(chat), text)
        except Exception as e:
            log.warning("telegram: %s", e)


def main() -> None:
    state.init()
    if not all((r := ready()).values()):
        log.info("not trading today: %s", ", ".join(k for k, v in r.items() if not v) + " missing")
        return
    day, cfg = state.today(), Config(**state.get("armed")["config"])
    if (state.get("finished") or {}).get("day") == day.isoformat():
        return
    symbols = cfg.symbols or feed.default_symbols()
    runner = Runner(KiteBroker(session()), cfg, symbols, feed.prev_day(symbols, day), state.trades(day),
                    lambda t: state.save_trade(t, day), lambda: (state.get("stop") or {}).get("day") == day.isoformat(), notify)
    log.info("trading %s on %d stocks", cfg.strategy, len(symbols))
    notify(f"Algo started: {cfg.strategy}, {len(symbols)} stocks, risk {cfg.risk_pct}% a trade, stops for the day at -{cfg.max_loss_pct}%")
    failures = 0
    while True:
        now = datetime.now(IST)
        try:
            if now.hour >= 9 and runner.tick(now):
                break
            failures = 0
        except Exception as e:  # stops already sit at the exchange, so keep trying rather than exit
            failures += 1
            log.exception("tick")
            if failures == 10:
                notify(f"Algo cannot reach Kite ({type(e).__name__}). Your stop orders are at the exchange. Check the Kite app.")
        if now.hour >= 16:
            break
        clock.sleep(TICK)
    state.put("finished", {"day": day.isoformat()})
    notify(f"Algo finished: {len([t for t in runner.trades if t['state'] == 'closed'])} trades, {runner.pnl({}):+,.0f} after charges")


if __name__ == "__main__":
    logging.basicConfig(level=logging.INFO)
    main()

"""Runs each market's scan once per trading day, soon after its close.

    python -m app.scheduler             # always-on server: checks every minute, forever
    python -m app.scheduler --once IN   # GitHub Actions: scan this market now if it is due, else exit

The clock is only a trigger. Whether a scan is due comes from the last snapshot in the database, so a
restart, a late start or two schedulers at once never scan a day twice or skip it.
"""
from __future__ import annotations

import logging
import subprocess
import sys
import time
from datetime import datetime, time as clock, timezone

from app.algo import live, state
from app.screener import store
from app.screener.markets import MARKETS

log = logging.getLogger("scheduler")
RETRY = 1800  # wait this long after a failed scan
SCAN_LIMIT = 3 * 3600  # the first scan of a market downloads 5 years and can take over an hour
AFTER_LIMIT = 900


def step(module: str, *args: str, limit: int) -> bool:
    """Run one job in its own process, so the memory it needs is returned when it ends. One that hangs is stopped:
    it would hold up every later scan, and the algo."""
    try:
        return subprocess.run([sys.executable, "-m", module, *args], timeout=limit).returncode == 0
    except subprocess.TimeoutExpired:
        log.error("%s %s stopped after %d minutes", module, " ".join(args), limit // 60)
        return False


def due(market: str) -> bool:
    return MARKETS[market].scan_due(datetime.now(timezone.utc), store.last_scan(market))


def scan(market: str) -> bool:
    log.info("scanning %s", market)
    ok = step("app.screener.job", market, limit=SCAN_LIMIT)
    if ok:
        step("app.alerts", market, limit=AFTER_LIMIT)
        if market == "IN":
            step("app.algo.api", limit=AFTER_LIMIT)  # keep today's paper-trading result
    return ok


def algo_time(now: datetime) -> bool:
    now = now.astimezone(MARKETS["IN"].tz)
    return now.weekday() < 5 and clock(9, 10) <= now.time() < clock(15, 20)


def main() -> None:
    store.init()
    state.init()
    if "--once" in sys.argv:
        market = sys.argv[-1]
        if not due(market):
            log.info("%s is up to date", market)
        elif not scan(market):
            sys.exit(1)
        return
    wait_until = dict.fromkeys(MARKETS, 0.0)
    algo: subprocess.Popen | None = None
    while True:
        try:
            # Restarted if it dies: it rebuilds its view from the broker's order book. It exits at once unless
            # live trading is enabled, logged in and armed for today.
            if (algo is None or algo.poll() is not None) and algo_time(datetime.now(timezone.utc)) and all(live.ready().values()):
                algo = subprocess.Popen([sys.executable, "-m", "app.algo.live"])
        except Exception:
            log.exception("algo")
        for m in MARKETS:
            try:
                if time.monotonic() >= wait_until[m] and due(m) and not scan(m):
                    wait_until[m] = time.monotonic() + RETRY
            except Exception:  # database restarting, for example
                log.exception("scheduler")
        time.sleep(60)


if __name__ == "__main__":
    logging.basicConfig(level=logging.INFO)
    main()

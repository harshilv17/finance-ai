"""How we know something is wrong before a visitor tells us: JSON logs that carry a request id, the speed and
error rate of each route, and one health report."""
from __future__ import annotations

import json
import logging
import os
import re
import sys
import time
import uuid
from collections import defaultdict, deque
from contextvars import ContextVar
from datetime import datetime, timedelta, timezone
from pathlib import Path

from app.screener import store
from app.screener.markets import MARKETS

request_id: ContextVar[str | None] = ContextVar("request_id", default=None)
log = logging.getLogger("api")


# ---------- logs ----------

class Json(logging.Formatter):
    def format(self, r: logging.LogRecord) -> str:
        out = {"at": datetime.fromtimestamp(r.created, timezone.utc).isoformat(timespec="milliseconds"),
               "level": r.levelname.lower(), "logger": r.name, "msg": r.getMessage(), **getattr(r, "fields", {})}
        if rid := request_id.get():
            out["requestId"] = rid
        if r.exc_info:
            out["error"] = self.formatException(r.exc_info)
        return json.dumps(out, default=str, ensure_ascii=False)


def setup_logs() -> None:
    """One JSON object per line for everything, libraries included."""
    h = logging.StreamHandler(sys.stdout)
    h.setFormatter(Json())
    logging.basicConfig(level=logging.INFO, handlers=[h], force=True)
    for name in ("uvicorn", "uvicorn.error"):
        logging.getLogger(name).handlers.clear()
        logging.getLogger(name).propagate = True
    # Both write full addresses, and those can hold a one-time login token or the Telegram bot token.
    logging.getLogger("uvicorn.access").disabled = True
    logging.getLogger("httpx").setLevel(logging.WARNING)


# ---------- requests ----------

WINDOW = 600    # seconds of traffic the numbers describe
ENOUGH = 20     # fewer requests than this in the window say nothing about a route
MAX_ERRORS = 0.05
TARGET_MS = {   # p95 until the reply starts, for routes a visitor waits on
    "/api/scanner/snapshot": 500, "/api/scanner/summary": 500, "/api/scanner/stock/{symbol}": 500,
    "/api/scanner/chart/{symbol}": 800, "/api/ideas/shortlist": 500, "/api/sync": 500,
}
# ponytail: exact numbers from this one process. With several API processes, export histograms and add them up instead.
_seen: dict[str, deque] = defaultdict(lambda: deque(maxlen=2000))  # route -> (when, ms, failed)


class Requests:
    """Gives each request an id, logs it once when it ends, and turns a crash into an answer that names that id."""

    def __init__(self, app):
        self.app = app

    async def __call__(self, scope, receive, send):
        if scope["type"] != "http":
            return await self.app(scope, receive, send)
        given = dict(scope["headers"]).get(b"x-request-id", b"").decode("latin-1")
        rid = given if re.fullmatch(r"[\w-]{8,64}", given) else uuid.uuid4().hex[:12]
        reset, t0, status, first = request_id.set(rid), time.monotonic(), 0, None

        async def tagged(message):
            nonlocal status, first
            if message["type"] == "http.response.start":
                status, first = message["status"], time.monotonic()
                message = {**message, "headers": [*message.get("headers", []), (b"x-request-id", rid.encode())]}
            await send(message)

        try:
            await self.app(scope, receive, tagged)
        except Exception:
            log.exception("request crashed")
            if not status:
                body = json.dumps({"detail": f"Something went wrong on our side. Reference: {rid}"}).encode()
                await tagged({"type": "http.response.start", "status": 500, "headers": [(b"content-type", b"application/json")]})
                await send({"type": "http.response.body", "body": body})
            status = 500
        finally:
            # The pattern, never the real address: that can hold a login token.
            route = getattr(scope.get("route"), "path", "unmatched")
            now = time.monotonic()
            wait = ((first or now) - t0) * 1000
            if route != "/api/health":  # its own 503s would keep it unhealthy forever
                _seen[route].append((now, wait, status >= 500 or not status))
            log.info("request", extra={"fields": {"method": scope["method"], "route": route, "status": status,
                                                  "waitMs": round(wait), "totalMs": round((now - t0) * 1000)}})
            request_id.reset(reset)


def traffic() -> dict[str, dict]:
    """{route: requests, p95Ms, errorRate} over the last ten minutes."""
    out, since = {}, time.monotonic() - WINDOW
    for route, seen in list(_seen.items()):
        got = [x for x in list(seen) if x[0] >= since]
        if got:
            ms = sorted(x[1] for x in got)
            out[route] = {"requests": len(got), "p95Ms": round(ms[-(-len(ms) * 95 // 100) - 1]),
                          "errorRate": round(sum(x[2] for x in got) / len(got), 3)}
    return out


# ---------- health ----------

LATE = timedelta(hours=3)  # a scan takes under an hour; later than this and something is stuck


BACKUPS = Path(os.getenv("BACKUP_DIR", "/backups"))  # exists on the server only; written by deploy/backup.sh


def backup_problems(now: datetime) -> list[str]:
    """A backup job that stopped running reports nothing, so its absence is what we look for."""
    if not BACKUPS.is_dir():
        return []
    age = lambda f: now.timestamp() - f.stat().st_mtime  # noqa: E731
    newest, drill = min(map(age, BACKUPS.glob("*.dump")), default=None), BACKUPS / "last-drill"
    out = []
    if newest is None or newest > 27 * 3600:
        out.append("Backup is missing" if newest is None else f"Backup is late: the last one is {newest / 3600:.0f} hours old")
    if not drill.exists() or age(drill) > 9 * 86400:
        out.append("No backup has been proven to restore in the last 9 days")
    return out


def health(now: datetime | None = None) -> dict:
    """{ok, problems, traffic}. Every problem says what is wrong in words, because it ends up in an email."""
    now, problems = now or datetime.now(timezone.utc), []
    try:
        for m in MARKETS.values():
            last = store.last_scan(m.id)
            if m.scan_due(now - LATE, last):
                problems.append(f"{m.id} scan is late: the last one was {last.isoformat(timespec='minutes') if last else 'never'}")
    except Exception as e:
        log.warning("health check could not read the database", exc_info=True)
        problems.append(f"Database is not answering ({type(e).__name__})")
    try:
        store.R.ping()
    except Exception as e:
        problems.append(f"Redis is not answering ({type(e).__name__})")
    problems += backup_problems(now)
    seen = traffic()
    for route, t in seen.items():
        if t["requests"] < ENOUGH:
            continue
        if t["errorRate"] > MAX_ERRORS:
            problems.append(f"{route}: {t['errorRate']:.0%} of requests fail")
        if t["p95Ms"] > TARGET_MS.get(route, float("inf")):
            problems.append(f"{route}: slowest 5% wait over {t['p95Ms']} ms, target {TARGET_MS[route]}")
    return {"ok": not problems, "problems": problems, "traffic": seen}

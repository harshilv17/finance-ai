"""Telegram watchlist alerts.

The bot's webhook (on the API) manages each chat's watchlist. After every scan, `python -m app.alerts`
compares the newest snapshot with the one before it and sends each chat one digest message.
"""
from __future__ import annotations

import hashlib
import json
import logging
import os
import sys
from datetime import date, timedelta

import httpx

from app.screener import store
from app.screener.markets import MARKETS, market_of

log = logging.getLogger("alerts")

SCHEMA = """
create table if not exists tg_watch (
    chat_id bigint not null, symbol text not null, added_at timestamptz not null default now(),
    primary key (chat_id, symbol)
);
"""
MAX_WATCH = 50
SITE = "https://finance.harshil.co"


def token() -> str | None:
    return os.getenv("TELEGRAM_BOT_TOKEN")


def webhook_secret() -> str:
    # Derived from the bot token so there is no second secret to manage.
    return hashlib.sha256(f"webhook:{token()}".encode()).hexdigest()[:48]


def send(chat_id: int, text: str) -> None:
    r = httpx.post(f"https://api.telegram.org/bot{token()}/sendMessage", timeout=15, json={
        "chat_id": chat_id, "text": text, "parse_mode": "HTML", "disable_web_page_preview": True,
    })
    if r.is_error:  # not raise_for_status(): its message contains the address, and the address contains the bot token
        raise RuntimeError(f"Telegram answered {r.status_code}")


def init() -> None:
    with store.db() as c:
        c.execute(SCHEMA)


# ---------- bot commands (called from the webhook) ----------

HELP = (
    "<b>Finance AI alerts</b>\n"
    "After each day's scan I message you about the Indian and US stocks you watch: "
    "breakouts, entering or leaving a Stage 2 uptrend, moves of 5% or more, and results due soon.\n\n"
    "/watch TCS AAPL  add stocks\n/unwatch TCS  remove one\n/list  see your list\n/stop  remove everything"
)


def _known(symbols: list[str]) -> tuple[list[str], list[str]]:
    """(stored symbols, words that matched nothing). A bare name means NSE first, then US, then BSE."""
    have = {r["symbol"] for m in MARKETS if (snap := store.latest_snapshot(m)) for r in snap["rows"]}
    found = {s: next((x for x in (s, f"{s}.US", f"{s}.BO") if x in have), None) for s in symbols}
    return [x for x in found.values() if x], [s for s, x in found.items() if not x]


def handle(update: dict) -> None:
    msg = update.get("message") or {}
    chat_id, text = (msg.get("chat") or {}).get("id"), (msg.get("text") or "").strip()
    if not chat_id or not text.startswith("/"):
        return
    cmd, *args = text.split()
    cmd = cmd.split("@")[0].lower()
    syms = [a.upper().removesuffix(".NS") for a in args][:MAX_WATCH]
    init()
    with store.db() as c:
        if cmd == "/start" and not syms or cmd == "/help":
            send(chat_id, HELP)
        elif cmd in ("/watch", "/start"):  # /start TCS comes from the website's deep link
            ok, bad = _known(syms)
            n = c.execute("select count(*) from tg_watch where chat_id=%s", (chat_id,)).fetchone()[0]
            ok = ok[: max(0, MAX_WATCH - n)]
            for s in ok:
                c.execute("insert into tg_watch (chat_id, symbol) values (%s, %s) on conflict do nothing", (chat_id, s))
            parts = []
            if ok:
                parts.append("Watching " + ", ".join(ok) + ". You'll hear from me after the next scan if something happens.")
            if bad:
                parts.append("Not in the scan: " + ", ".join(bad) + ".")
            if not syms:
                parts.append("Send symbols, e.g. /watch TCS INFY")
            send(chat_id, "\n".join(parts) or f"Your list is full ({MAX_WATCH} stocks).")
        elif cmd == "/unwatch":
            for s in _known(syms)[0]:
                c.execute("delete from tg_watch where chat_id=%s and symbol=%s", (chat_id, s))
            send(chat_id, ("Removed " + ", ".join(syms) + ".") if syms else "Send a symbol, e.g. /unwatch TCS")
        elif cmd == "/list":
            rows = [r[0] for r in c.execute("select symbol from tg_watch where chat_id=%s order by symbol", (chat_id,))]
            send(chat_id, ("Watching: " + ", ".join(rows)) if rows else "Your list is empty. Add stocks with /watch TCS")
        elif cmd == "/stop":
            c.execute("delete from tg_watch where chat_id=%s", (chat_id,))
            send(chat_id, "Removed all your stocks. Send /watch to start again.")
        else:
            send(chat_id, HELP)


# ---------- daily digest (run after each scan) ----------

def events(now: dict, prev: dict | None, today: date) -> list[str]:
    """What changed for one stock between two scans, as short lines."""
    out = []
    if now.get("breakoutPass") and now.get("breakoutDate") == now.get("candleDate"):
        out.append("broke out of its base")
    if now.get("darvasBreakout"):
        out.append("broke above its Darvas box")
    if prev is not None and now.get("stage2Pass") and not prev.get("stage2Pass"):
        out.append("entered a Stage 2 uptrend")
    if prev is not None and prev.get("stage2Pass") and not now.get("stage2Pass"):
        out.append("dropped out of Stage 2")
    if prev is not None and prev.get("aboveEma200") and not now.get("aboveEma200"):
        out.append("closed below its 200-day average")
    chg = now.get("chg1d")
    if chg is not None and abs(chg) >= 5:
        out.append(f"moved {chg:+.1f}% today")
    ne = now.get("nextEarn")
    if ne and today <= date.fromisoformat(ne) <= today + timedelta(days=3):
        out.append(f"reports results on {date.fromisoformat(ne):%d %b}")
    return out


def digest(market: str = "IN") -> int:
    if not token():
        log.info("TELEGRAM_BOT_TOKEN not set; skipping alerts")
        return 0
    init()
    with store.db() as c:
        snaps = c.execute("select rows from snapshots where market = %s order by id desc limit 2", (market,)).fetchall()
        watches = c.execute("select chat_id, symbol from tg_watch order by chat_id, symbol").fetchall()
    if not snaps:
        return 0
    now = {r["symbol"]: r for r in snaps[0][0]}
    prev = {r["symbol"]: r for r in snaps[1][0]} if len(snaps) > 1 else {}
    today = date.fromisoformat(max(r["candleDate"] for r in now.values()))
    by_chat: dict[int, list[str]] = {}
    for chat_id, sym in watches:
        if market_of(sym) == market and sym in now and (ev := events(now[sym], prev.get(sym), today)):
            by_chat.setdefault(chat_id, []).append(
                f'<a href="{SITE}/stock/{sym}"><b>{sym}</b></a> {"$" if market == "US" else "₹"}{now[sym]["currentClose"]:,} · ' + "; ".join(ev))
    for chat_id, lines in by_chat.items():
        try:
            send(chat_id, f"<b>Your watchlist after the {today:%d %b} scan</b>\n\n" + "\n".join(lines))
        except Exception as e:  # one blocked chat must not stop the rest
            log.warning("send to %s failed: %s", chat_id, e)
    return len(by_chat)


if __name__ == "__main__":
    logging.basicConfig(level=logging.INFO)
    print(json.dumps({"chatsMessaged": digest(*sys.argv[1:2])}))

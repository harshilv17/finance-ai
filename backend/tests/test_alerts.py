from datetime import date
from types import SimpleNamespace

import pytest

from app import alerts
from app.alerts import events


def test_events_reports_what_changed():
    now = {"breakoutPass": True, "breakoutDate": "2026-12-07", "candleDate": "2026-12-07", "darvasBreakout": False,
           "stage2Pass": True, "aboveEma200": True, "chg1d": 6.2, "nextEarn": "2026-12-09"}
    prev = {"stage2Pass": False, "aboveEma200": True}
    assert events(now, prev, date(2026, 12, 7)) == [
        "broke out of its base", "entered a Stage 2 uptrend", "moved +6.2% today", "reports results on 09 Dec"]
    assert events({"chg1d": 1.0, "candleDate": "2026-12-07"}, None, date(2026, 12, 7)) == []


def test_bare_names_find_the_right_market(monkeypatch):
    snaps = {"IN": ["TCS", "ACC", "3CIT.BO"], "US": ["AAPL.US", "ACC.US"]}
    monkeypatch.setattr(alerts.store, "latest_snapshot", lambda m: {"rows": [{"symbol": s} for s in snaps[m]]})
    assert alerts._known(["TCS", "AAPL", "3CIT", "ACC", "ACC.US", "NOPE"]) == (
        ["TCS", "AAPL.US", "3CIT.BO", "ACC", "ACC.US"], ["NOPE"])  # NSE wins when both markets have the name


@pytest.fixture
def bot(database, monkeypatch):
    """The bot with a real database. .sent holds (chat, text); chats in .blocked refuse messages."""
    database.init()
    monkeypatch.setenv("TELEGRAM_BOT_TOKEN", "123:secret")
    b = SimpleNamespace(sent=[], blocked=set(), store=database)

    def send(chat, text):
        if chat in b.blocked:
            raise RuntimeError("Telegram answered 403")
        b.sent.append((chat, text))

    def say(text, chat=1):
        alerts.handle({"message": {"chat": {"id": chat}, "text": text}})
        return b.sent[-1][1]

    def scan(day, market="IN", **stage2):
        rows = [{"symbol": s.replace("_", "."), "candleDate": day, "currentClose": 1234.5, "chg1d": 1.0, "stage2Pass": up} for s, up in stage2.items()]
        database.save_snapshot({"scanDate": day}, rows, [{"date": day}], market)
        database._cache.clear()
    b.say, b.scan = say, scan
    monkeypatch.setattr(alerts, "send", send)
    return b


def test_a_chat_builds_and_empties_its_own_list(bot):
    bot.scan("2026-12-24", TCS=True, INFY=True)
    bot.scan("2026-12-24", "US", AAPL_US=True)
    assert "Watching TCS, AAPL.US" in bot.say("/watch tcs AAPL") and "Not in the scan: NOPE" in bot.say("/watch NOPE")
    assert bot.say("/start INFY.NS").startswith("Watching INFY")           # the website's link
    assert bot.say("/list@finance_bot") == "Watching: AAPL.US, INFY, TCS"  # as Telegram writes it in groups
    assert bot.say("/list", chat=2).startswith("Your list is empty")       # someone else's list is their own
    bot.say("/unwatch TCS")
    assert bot.say("/list") == "Watching: AAPL.US, INFY"
    bot.say("/stop")
    assert bot.say("/list").startswith("Your list is empty")
    assert bot.say("/start") == bot.say("/help") == bot.say("/what") == alerts.HELP


def test_ordinary_talk_is_ignored_and_a_full_list_says_so(bot, monkeypatch):
    bot.scan("2026-12-24", TCS=True, INFY=True)
    for update in ({}, {"message": {}}, {"message": {"chat": {"id": 1}, "text": "hello"}}, {"message": {"chat": {"id": 1}}}):
        alerts.handle(update)
    assert not bot.sent
    monkeypatch.setattr(alerts, "MAX_WATCH", 1)
    bot.say("/watch TCS")
    assert "full" in bot.say("/watch INFY") and bot.say("/list") == "Watching: TCS"


def test_after_a_scan_each_chat_hears_only_about_its_own_news(bot):
    bot.scan("2026-12-23", TCS=False, INFY=True, QUIET=True)
    bot.scan("2026-12-24", TCS=True, INFY=False, QUIET=True)
    bot.scan("2026-12-24", "US", AAPL_US=True)
    for chat, stocks in ((1, "TCS QUIET"), (2, "INFY AAPL"), (3, "QUIET")):
        bot.say(f"/watch {stocks}", chat)
    bot.sent.clear()
    assert alerts.digest("IN") == 2 and [c for c, _ in bot.sent] == [1, 2]
    one, two = (t for _, t in bot.sent)
    assert "TCS" in one and "entered a Stage 2 uptrend" in one and "₹1,234.5" in one and "QUIET" not in one
    assert "dropped out of Stage 2" in two and "AAPL" not in two and "24 Dec" in two


def test_one_blocked_chat_does_not_stop_the_rest(bot):
    bot.scan("2026-12-23", TCS=False)
    bot.scan("2026-12-24", TCS=True)
    for chat in (1, 2, 3):
        bot.say("/watch TCS", chat)
    bot.sent.clear()
    bot.blocked = {1}
    alerts.digest("IN")
    assert [c for c, _ in bot.sent] == [2, 3]


def test_no_bot_or_no_scan_means_no_messages(bot, monkeypatch):
    assert alerts.digest("IN") == 0
    monkeypatch.delenv("TELEGRAM_BOT_TOKEN")
    assert alerts.digest("IN") == 0 and not bot.sent


def test_a_refused_message_never_shows_the_bot_token(monkeypatch):
    monkeypatch.setenv("TELEGRAM_BOT_TOKEN", "123:secret")
    monkeypatch.setattr(alerts.httpx, "post", lambda url, **_: alerts.httpx.Response(401, request=alerts.httpx.Request("POST", url)))
    with pytest.raises(RuntimeError) as e:
        alerts.send(1, "hi")
    assert "secret" not in str(e.value)

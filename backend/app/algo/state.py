"""What the algo remembers between runs, in Postgres: settings, today's arm/stop switches, live trades, paper days."""
from __future__ import annotations

import json
from datetime import date, datetime

from app.screener import store
from app.screener.markets import MARKETS

SCHEMA = """
create table if not exists algo_state (k text primary key, v jsonb not null, at timestamptz not null default now());
create table if not exists algo_trades (id serial primary key, day date not null, data jsonb not null);
create table if not exists algo_paper (day date primary key, config jsonb not null, trades jsonb not null, stats jsonb not null);
"""


def init() -> None:
    with store.db() as c:
        c.execute(SCHEMA)


def today() -> date:
    return datetime.now(MARKETS["IN"].tz).date()


def get(k: str, default=None):
    with store.db() as c:
        row = c.execute("select v from algo_state where k = %s", (k,)).fetchone()
    return row[0] if row else default


def put(k: str, v) -> None:
    with store.db() as c:
        c.execute("insert into algo_state (k, v) values (%s, %s) on conflict (k) do update set v=excluded.v, at=now()",
                  (k, json.dumps(v, default=str)))


def trades(day: date) -> list[dict]:
    with store.db() as c:
        return [{**d, "id": i} for i, d in c.execute("select id, data from algo_trades where day = %s order by id", (day,))]


def save_trade(t: dict, day: date) -> dict:
    """Insert (no id yet) or update. Returns the trade with its id."""
    data = json.dumps({k: v for k, v in t.items() if k != "id"}, default=str)
    with store.db() as c:
        if "id" in t:
            c.execute("update algo_trades set data = %s where id = %s", (data, t["id"]))
        else:
            t["id"] = c.execute("insert into algo_trades (day, data) values (%s, %s) returning id", (day, data)).fetchone()[0]
    return t


def save_paper(day: str, config: dict, trades: list, stats: dict) -> None:
    with store.db() as c:
        c.execute("""insert into algo_paper values (%s, %s, %s, %s) on conflict (day) do update
                     set config=excluded.config, trades=excluded.trades, stats=excluded.stats""",
                  (day, *(json.dumps(x, default=str) for x in (config, trades, stats))))


def paper_days(limit: int = 90) -> list[dict]:
    with store.db() as c:
        rows = c.execute("select day, config, trades, stats from algo_paper order by day desc limit %s", (limit,)).fetchall()
    return [{"date": d.isoformat(), "strategy": cfg.get("strategy"), "trades": t, "stats": s} for d, cfg, t, s in rows]

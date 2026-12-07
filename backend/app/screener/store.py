"""Persistence. Postgres = source of truth (candles, snapshots, breadth). Redis = hot copy of
the latest snapshot, job status, and a run lock so two scans never overlap."""
from __future__ import annotations

import io
import json
import os
from datetime import date

import pandas as pd
import psycopg
import psycopg.sql
import redis

DB_URL = os.getenv("DATABASE_URL", "postgresql:///finance_ai")
R = redis.Redis.from_url(os.getenv("REDIS_URL", "redis://localhost:6379/0"), decode_responses=True)

K_SNAPSHOT, K_STATUS, K_LOCK = "screener:snapshot", "screener:status", "screener:lock"
# ponytail: the nightly scan runs on GitHub Actions and writes Postgres directly, so the API's cached
# copy just expires; a new scan shows up within CACHE_TTL. Pub/sub invalidation if that ever matters.
CACHE_TTL = 600

SCHEMA = """
create table if not exists candles (
    symbol text not null, d date not null,
    open double precision, high double precision, low double precision,
    close double precision, volume bigint,
    primary key (symbol, d)
);
create table if not exists universe (
    symbol text primary key, name text, sector text, cap text
);
create table if not exists snapshots (
    id serial primary key, scan_date date not null,
    created_at timestamptz not null default now(),
    meta jsonb not null, rows jsonb not null
);
create table if not exists breadth (d date primary key, data jsonb not null);
create table if not exists earnings (
    symbol text primary key, dates jsonb not null, fetched_at timestamptz not null default now()
);
create table if not exists fundamentals (
    symbol text primary key, data jsonb not null, fetched_at timestamptz not null default now()
);
"""


def db() -> psycopg.Connection:
    return psycopg.connect(DB_URL, autocommit=True)


def init() -> None:
    with db() as c:
        c.execute(SCHEMA)


# ---------- candles ----------

def last_dates() -> dict[str, date]:
    with db() as c:
        return dict(c.execute("select symbol, max(d) from candles group by symbol").fetchall())


def upsert_candles(df: pd.DataFrame) -> int:
    """df columns: symbol, d, open, high, low, close, volume. COPY into temp, then upsert."""
    if df.empty:
        return 0
    cols = ["symbol", "d", "open", "high", "low", "close", "volume"]
    with db() as c, c.transaction(), c.cursor() as cur:
        cur.execute("create temp table tmp (like candles) on commit drop")
        with cur.copy(f"copy tmp ({','.join(cols)}) from stdin") as cp:
            for row in df[cols].itertuples(index=False):
                cp.write_row(row)
        cur.execute("""
            insert into candles select * from tmp
            on conflict (symbol, d) do update set
              open=excluded.open, high=excluded.high, low=excluded.low,
              close=excluded.close, volume=excluded.volume""")
    return len(df)


def load_candles(symbol: str | None = None) -> pd.DataFrame:
    # COPY as CSV straight into pandas: fetchall() of ~1M Decimal/date tuples needed >512 MB on the free tier.
    cols = "symbol, d, open, high, low, close, volume"
    buf = io.BytesIO()
    with db() as c, c.cursor() as cur:
        if symbol:
            q = psycopg.sql.SQL("copy (select {} from candles where symbol = {} order by d) to stdout with (format csv, header)").format(
                psycopg.sql.SQL(cols), psycopg.sql.Literal(symbol))
        else:
            q = psycopg.sql.SQL("copy (select {} from candles order by symbol, d) to stdout with (format csv, header)").format(
                psycopg.sql.SQL(cols))
        with cur.copy(q) as cp:
            for chunk in cp:
                buf.write(chunk)
    buf.seek(0)
    num = {k: "float64" for k in ("open", "high", "low", "close", "volume")}
    return pd.read_csv(buf, dtype={"symbol": "category", **num}, parse_dates=["d"])


def save_universe(u: dict[str, dict]) -> None:
    with db() as c, c.cursor() as cur:
        cur.executemany(
            """insert into universe values (%s, %s, %s, %s) on conflict (symbol) do update
               set name=excluded.name, sector=excluded.sector, cap=excluded.cap""",
            [(s, m["name"], m["sector"], m["cap"]) for s, m in u.items()])


# ---------- earnings dates ----------

def stale_earnings(symbols: list[str], days: int = 7) -> list[str]:
    with db() as c:
        fresh = {r[0] for r in c.execute(
            "select symbol from earnings where fetched_at > now() - make_interval(days => %s)", (days,))}
    return [s for s in symbols if s not in fresh]


def save_earnings(symbol: str, dates: list[str]) -> None:
    with db() as c:
        c.execute("""insert into earnings (symbol, dates) values (%s, %s) on conflict (symbol) do update
                     set dates=excluded.dates, fetched_at=now()""", (symbol, json.dumps(dates)))


def load_earnings() -> dict[str, list[str]]:
    with db() as c:
        return dict(c.execute("select symbol, dates from earnings").fetchall())


# ---------- fundamentals (refreshed weekly; they move with quarterly results) ----------

def stale_fundamentals(symbols: list[str], days: int = 7) -> list[str]:
    with db() as c:
        fresh = {r[0] for r in c.execute(
            "select symbol from fundamentals where fetched_at > now() - make_interval(days => %s)", (days,))}
    return [s for s in symbols if s not in fresh]


def save_fundamentals(symbol: str, data: dict) -> None:
    with db() as c:
        c.execute("""insert into fundamentals (symbol, data) values (%s, %s) on conflict (symbol) do update
                     set data=excluded.data, fetched_at=now()""", (symbol, json.dumps(data)))


def load_fundamentals() -> dict[str, dict]:
    with db() as c:
        return {s: d for s, d in c.execute("select symbol, data from fundamentals")}


# ---------- snapshot + breadth ----------

def save_snapshot(meta: dict, rows: list[dict], breadth: list[dict]) -> None:
    with db() as c, c.cursor() as cur, c.transaction():
        cur.execute("insert into snapshots (scan_date, meta, rows) values (%s, %s, %s) returning id",
                    (meta["scanDate"], json.dumps(meta), json.dumps(rows)))
        meta["id"] = cur.fetchone()[0]
        cur.executemany("insert into breadth values (%s, %s) on conflict (d) do update set data=excluded.data",
                        [(b["date"], json.dumps(b)) for b in breadth])
    R.set(K_SNAPSHOT, json.dumps({"meta": meta, "rows": rows}), ex=CACHE_TTL)


def latest_snapshot() -> dict | None:
    """Redis first; on a cold cache fall back to Postgres and re-warm Redis."""
    if raw := R.get(K_SNAPSHOT):
        return json.loads(raw)
    with db() as c:
        row = c.execute("select id, meta, rows from snapshots order by id desc limit 1").fetchone()
    if not row:
        return None
    snap = {"meta": {**row[1], "id": row[0]}, "rows": row[2]}
    R.set(K_SNAPSHOT, json.dumps(snap), ex=CACHE_TTL)
    return snap


def breadth_history(limit: int) -> list[dict]:
    with db() as c:
        rows = c.execute("select data from breadth order by d desc limit %s", (limit,)).fetchall()
    return [r[0] for r in reversed(rows)]


# ---------- job status + lock ----------

def set_status(**kw) -> None:
    R.hset(K_STATUS, mapping={k: json.dumps(v) for k, v in kw.items()})


def get_status() -> dict:
    return {k: json.loads(v) for k, v in R.hgetall(K_STATUS).items()} or {"status": "idle"}


def acquire_lock(ttl: int = 1800) -> bool:
    return bool(R.set(K_LOCK, "1", nx=True, ex=ttl))


def release_lock() -> None:
    R.delete(K_LOCK)

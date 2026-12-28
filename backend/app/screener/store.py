"""Persistence. Postgres = source of truth (candles, snapshots, breadth). The latest snapshot of each
market is also kept in this process. Redis = job status, and a run lock so two scans never overlap."""
from __future__ import annotations

import gzip
import io
import json
import logging
import os
import threading
import time
from collections import OrderedDict, defaultdict
from collections.abc import Callable
from datetime import date, datetime

import pandas as pd
import psycopg
import psycopg.sql
import redis

DB_URL = os.getenv("DATABASE_URL", "postgresql:///finance_ai")
R = redis.Redis.from_url(os.getenv("REDIS_URL", "redis://localhost:6379/0"), decode_responses=True,
                         socket_connect_timeout=2, socket_timeout=5)
QUERY_LIMIT_MS = 0  # longest one query may run. 0 = no limit, which the nightly scan needs; the API sets its own

K_STATUS, K_LOCK = "screener:status", "screener:lock"
CACHE_TTL = 60  # seconds between checks for a newer snapshot
_cache: dict[str, dict] = {}  # market -> the parsed latest snapshot and its compressed wire forms
_loading: dict[str, threading.Lock] = defaultdict(threading.Lock)  # market -> held while someone rebuilds the above
_failed: dict[str, float] = {}  # market -> when the last rebuild failed

FIRST_ROWS = 100  # what the table shows before anyone scrolls
LIQUID = 5  # crore rupees or million dollars traded in the day. The screener opens with this filter on
# Fields the list pages never read. The stock page gets a full row from /api/scanner/stock.
NOT_LISTED = {
    "nr4", "rs5", "rs20", "rs50", "rs5Rank", "rs20Rank", "rs50Rank", "ema150", "baseLow", "baseHigh", "avgVolume20", "candleCount",
    "aboveEma10", "aboveEma20", "aboveEma50", "aboveEma200", "emaAligned", "wEmaAligned", "emaConverge", "fractalHigh", "darvasTop",
    "darvasBottom", "breakoutDate", "breakoutGain", "monthlyPivots", "monthlyZone", "dailyPivots", "weeklyPivots", "stage2Rules",
    "accumulationDetails", "prevRules", "shape",
}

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
alter table universe add column if not exists data jsonb;
create table if not exists snapshots (
    id serial primary key, scan_date date not null,
    created_at timestamptz not null default now(),
    meta jsonb not null, rows jsonb not null
);
alter table snapshots add column if not exists market text not null default 'IN';
create index if not exists snapshots_market on snapshots (market, id desc);
create table if not exists breadth (d date not null, data jsonb not null);
alter table breadth add column if not exists market text not null default 'IN';
alter table breadth drop constraint if exists breadth_pkey;
create unique index if not exists breadth_market_d on breadth (market, d);
create table if not exists earnings (
    symbol text primary key, dates jsonb not null, fetched_at timestamptz not null default now()
);
create table if not exists fundamentals (
    symbol text primary key, data jsonb not null, fetched_at timestamptz not null default now()
);
create table if not exists sync (
    key text primary key, data jsonb not null, at timestamptz not null default now()
);
create table if not exists ai_answers (
    key text primary key, scan_id int not null, events jsonb not null, at timestamptz not null default now()
);
create table if not exists holdings (
    symbol text primary key, data jsonb not null, fetched_at timestamptz not null default now()
);
"""


def db() -> psycopg.Connection:
    return psycopg.connect(DB_URL, autocommit=True, connect_timeout=5, options=f"-c statement_timeout={QUERY_LIMIT_MS}")


def init() -> None:
    """Create or update the tables. One process at a time: on a new server the API and the scheduler start together."""
    with db() as c, c.transaction():
        c.execute("set local statement_timeout = 0")  # a new index on 11 million rows takes longer than a visitor may wait
        c.execute("select pg_advisory_xact_lock(20261224)")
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


def load_candles(symbols: str | list[str]) -> pd.DataFrame:
    # COPY as CSV straight into pandas: fetchall() of ~1M Decimal/date tuples needed >512 MB on the free tier.
    cols = "symbol, d, open, high, low, close, volume"
    buf = io.BytesIO()
    with db() as c, c.cursor() as cur:
        q = psycopg.sql.SQL("copy (select {} from candles where symbol = any({}) order by symbol, d) to stdout with (format csv, header)").format(
            psycopg.sql.SQL(cols), psycopg.sql.Literal([symbols] if isinstance(symbols, str) else symbols))
        with cur.copy(q) as cp:
            for chunk in cp:
                buf.write(chunk)
    buf.seek(0)
    num = {k: "float64" for k in ("open", "high", "low", "close", "volume")}
    return pd.read_csv(buf, dtype={"symbol": "category", **num}, parse_dates=["d"])


def first_date(symbols: list[str]) -> date:
    with db() as c:
        return c.execute("select min(d) from candles where symbol = any(%s)", (symbols,)).fetchone()[0]


def closes_since(symbols: list[str], start: date | str) -> pd.DataFrame:
    with db() as c:
        rows = c.execute("select symbol, d, close from candles where symbol = any(%s) and d >= %s order by d",
                         (symbols, start)).fetchall()
    return pd.DataFrame(rows, columns=["symbol", "d", "close"])


def closes_on(day: date, market: str = "IN") -> dict[str, float]:
    """Every stock's last close on or before `day` (looks back 10 days to skip holidays). One key lookup per stock:
    sorting ten days of both markets took twice as long."""
    with db() as c:
        return dict(c.execute("""select u.symbol, round(p.close::numeric, 2)::float8 from universe u cross join lateral (
                                   select close from candles where symbol = u.symbol and d <= %s and d > %s::date - 10
                                   order by d desc limit 1) p
                                 where (u.symbol like '%%.US') = %s""", (day, day, market == "US")).fetchall())


def save_universe(u: dict[str, dict]) -> None:
    with db() as c, c.cursor() as cur:
        cur.executemany(
            """insert into universe (symbol, name, sector, cap, data) values (%s, %s, %s, %s, %s) on conflict (symbol) do update
               set name=excluded.name, sector=excluded.sector, cap=excluded.cap, data=excluded.data""",
            [(s, m["name"], m["sector"], m["cap"], json.dumps(m)) for s, m in u.items()])


def load_universe(market: str) -> dict[str, dict]:
    """The stock list as of the last good scan."""
    with db() as c:
        return dict(c.execute("select symbol, data from universe where data is not null and (symbol like '%%.US') = %s",
                              (market == "US",)).fetchall())


# ---------- earnings dates ----------

def save_earnings(symbol: str, dates: list[str]) -> None:
    with db() as c:
        c.execute("""insert into earnings (symbol, dates) values (%s, %s) on conflict (symbol) do update
                     set dates=excluded.dates, fetched_at=now()""", (symbol, json.dumps(dates)))


def add_earnings(dates: dict[str, list[str]]) -> None:
    """Merge newly announced dates into what is stored, without counting it as a full refresh."""
    known = load_earnings()
    new = [(s, json.dumps(sorted({*known.get(s, []), *ds}))) for s, ds in dates.items() if not set(ds) <= set(known.get(s, []))]
    with db() as c, c.cursor() as cur:
        cur.executemany("""insert into earnings (symbol, dates, fetched_at) values (%s, %s, 'epoch')
                           on conflict (symbol) do update set dates=excluded.dates""", new)


def load_earnings() -> dict[str, list[str]]:
    with db() as c:
        return dict(c.execute("select symbol, dates from earnings").fetchall())


# ---------- slow-moving per-symbol data: fundamentals (weekly), fund holdings (quarterly) ----------
# `table` is always one of our own constants, never user input.

def stale(table: str, symbols: list[str], days: int) -> list[str]:
    with db() as c:
        fresh = {r[0] for r in c.execute(
            f"select symbol from {table} where fetched_at > now() - make_interval(days => %s)", (days,))}
    return [s for s in symbols if s not in fresh]


def save_json(table: str, symbol: str, data) -> None:
    with db() as c:
        c.execute(f"""insert into {table} (symbol, data) values (%s, %s) on conflict (symbol) do update
                      set data=excluded.data, fetched_at=now()""", (symbol, json.dumps(data)))


def load_json(table: str) -> dict:
    with db() as c:
        return dict(c.execute(f"select symbol, data from {table}").fetchall())


# ---------- snapshot + breadth ----------

def save_snapshot(meta: dict, rows: list[dict], breadth: list[dict], market: str = "IN") -> None:
    with db() as c, c.cursor() as cur, c.transaction():
        cur.execute("insert into snapshots (market, scan_date, meta, rows) values (%s, %s, %s, %s) returning id",
                    (market, meta["scanDate"], json.dumps(meta), json.dumps(rows)))
        meta["id"] = cur.fetchone()[0]
        # The new history replaces the old over its whole span, so a day that is no longer valid goes away.
        cur.execute("delete from breadth where market = %s and d >= %s and not d = any(%s::date[])",
                    (market, min(b["date"] for b in breadth), [b["date"] for b in breadth]))
        cur.executemany("""insert into breadth (market, d, data) values (%s, %s, %s)
                           on conflict (market, d) do update set data=excluded.data""",
                        [(market, b["date"], json.dumps(b)) for b in breadth])


def _listed(r: dict) -> dict:
    """A row for the list pages. The health check needs one number out of each nested field, so those go flat."""
    return {**{k: v for k, v in r.items() if k not in NOT_LISTED},
            "pivot": (r.get("dailyPivots") or {}).get("pp"), "wPivot": (r.get("weeklyPivots") or {}).get("pp"),
            "ema200Rising": (r.get("stage2Rules") or {}).get("ema200Rising"),
            "volUpDown": (r.get("accumulationDetails") or {}).get("volUpDownRatio")}


def opening(rows: list[dict]) -> list[dict]:
    """The rows the screener opens on: strongest first, among stocks people can actually buy and sell."""
    return sorted(rows, key=lambda r: ((r.get("turnoverCr") or 0) < LIQUID, -(r.get("rsRankScore") or -1)))[:FIRST_ROWS]


def pack(meta: dict, rows: list[dict]) -> bytes:
    """Gzipped {meta, cols, data} with one array per column. Similar values side by side compress to well under
    half the size of the same rows one after another."""
    cols = list(rows[0]) if rows else []
    return gzip.compress(json.dumps({"meta": meta, "cols": cols, "data": [[r.get(k) for r in rows] for k in cols]},
                                    separators=(",", ":")).encode(), 6)


def _latest(market: str) -> dict | None:
    hit = _cache.get(market)
    if hit and time.monotonic() - hit["checked"] < CACHE_TTL:
        return hit
    # One rebuild at a time. With a copy in memory nobody waits for it; without one, everybody waits for the same one.
    if not _loading[market].acquire(blocking=hit is None):
        return hit
    try:
        if _cache.get(market) is not hit:
            return _cache[market]
        if not hit and time.monotonic() - _failed.get(market, float("-inf")) < 3:
            raise psycopg.OperationalError("the database did not answer a moment ago")  # do not queue up for it one by one
        try:
            return _refresh(market)
        except psycopg.OperationalError:
            _failed[market] = time.monotonic()
            raise
    except psycopg.OperationalError:
        if not hit:
            raise
        # Scans change once a day, so the copy in memory is almost certainly still the newest.
        logging.getLogger("screener").warning("database unavailable; serving the scan in memory", exc_info=True)
        hit["checked"] = time.monotonic()
        return hit
    finally:
        _loading[market].release()


def _refresh(market: str) -> dict | None:
    hit = _cache.get(market)
    with db() as c:
        newest = c.execute("select max(id) from snapshots where market = %s", (market,)).fetchone()[0]
        if newest is None:
            return None
        if not hit or hit["id"] != newest:
            meta, rows = c.execute("select meta, rows from snapshots where id = %s", (newest,)).fetchone()
            meta = {**meta, "id": newest}
            listed = [_listed(r) for r in rows]
            first = opening(listed)
            hit = {"id": newest, "snap": {"meta": meta, "rows": rows}, "wire": pack(meta, listed), "first": pack(meta, first)}
            _cache[market] = hit
    hit["checked"] = time.monotonic()
    return hit


def latest_snapshot(market: str = "IN") -> dict | None:
    hit = _latest(market)
    return hit and hit["snap"]


def latest_wire(market: str, first: bool = False) -> tuple[int, bytes] | None:
    """(snapshot id, gzipped JSON), compressed once per scan rather than per visitor. `first`: only the strongest stocks."""
    hit = _latest(market)
    return hit and (hit["id"], hit["first" if first else "wire"])


ANSWERS_MAX = 64 * 2**20  # bytes
_answers: OrderedDict[tuple, bytes] = OrderedDict()  # least recently used first
_answers_lock = threading.Lock()
_working: dict[tuple, threading.Lock] = {}


def per_scan(market: str, what: tuple, build: Callable[[], dict]) -> bytes:
    """Gzipped JSON of build(), worked out once per scan however many people ask, also when they ask at the same
    moment. Only for answers that depend on nothing but `what` and the scan."""
    hit = _latest(market)
    key = (market, hit["id"] if hit else 0, *what)
    with _answers_lock:
        if key in _answers:
            _answers.move_to_end(key)
            return _answers[key]
        lock = _working.setdefault(key, threading.Lock())
    try:
        with lock:
            if (done := _answers.get(key)) is not None:
                return done
            out = gzip.compress(json.dumps(build(), separators=(",", ":")).encode(), 6)
            with _answers_lock:
                _answers[key] = out
                while sum(map(len, _answers.values())) > ANSWERS_MAX:
                    _answers.popitem(last=False)
            return out
    finally:
        with _answers_lock:
            _working.pop(key, None)


def keep_warm(markets) -> None:
    """Look for a new scan in the background, more often than CACHE_TTL, so no visitor waits for the rebuild. Updates
    the tables first: new code on an old database would otherwise fail on every request until the next scan."""
    def loop() -> None:
        ready = False
        while True:
            try:
                if not ready:
                    init()
                    ready = True
            except Exception:  # database not up yet
                logging.getLogger("screener").warning("could not update the tables", exc_info=True)
            for m in markets:
                try:
                    with _loading[m]:
                        _refresh(m)
                except Exception:  # database restarting; the next round tries again
                    logging.getLogger("screener").warning("snapshot refresh failed", exc_info=True)
            time.sleep(CACHE_TTL / 2)
    threading.Thread(target=loop, daemon=True).start()


def last_scan(market: str) -> datetime | None:
    """When the newest snapshot was taken."""
    with db() as c:
        row = c.execute("select created_at from snapshots where market = %s order by id desc limit 1", (market,)).fetchone()
    return row and row[0]


def breadth_history(limit: int, market: str = "IN") -> list[dict]:
    with db() as c:
        rows = c.execute("select data from breadth where market = %s order by d desc limit %s", (market, limit)).fetchall()
    return [r[0] for r in reversed(rows)]


# ---------- finished AI runs, see app/research/shared.py ----------

def get_answer(key: str, scan_id: int) -> list[dict] | None:
    """The saved run, unless there is a newer scan or it is over half a day old: news moves faster than scans."""
    with db() as c:
        row = c.execute("select events from ai_answers where key = %s and scan_id = %s and at > now() - interval '12 hours'",
                        (key, scan_id)).fetchone()
    return row and row[0]


def save_answer(key: str, scan_id: int, events: list[dict]) -> None:
    with db() as c:
        c.execute("""insert into ai_answers (key, scan_id, events) values (%s, %s, %s) on conflict (key) do update
                     set scan_id=excluded.scan_id, events=excluded.events, at=now()""", (key, scan_id, json.dumps(events)))


# ---------- a visitor's lists, notes and setups, shared between their devices ----------

MAX_SYNC_ROWS = 20_000  # the site is public: a ceiling on what strangers can make it store. At most 6 GB


def get_sync(key: str) -> dict | None:
    with db() as c:
        row = c.execute("select data from sync where key = %s", (key,)).fetchone()
    return row and row[0]


def put_sync(key: str, data: str) -> bool:
    """False when the table is full and this key is new."""
    with db() as c:
        return c.execute("""insert into sync (key, data)
                            select %(k)s, %(d)s where exists (select 1 from sync where key = %(k)s)
                                or (select count(*) from sync) < %(max)s
                            on conflict (key) do update set data=excluded.data, at=now()""",
                         {"k": key, "d": data, "max": MAX_SYNC_ROWS}).rowcount == 1


# ---------- job status + lock ----------

def set_status(**kw) -> None:
    R.hset(K_STATUS, mapping={k: json.dumps(v) for k, v in kw.items()})


def get_status() -> dict:
    return {k: json.loads(v) for k, v in R.hgetall(K_STATUS).items()} or {"status": "idle"}


LOCK_TTL = 1800  # a crashed scan blocks the next one for at most this long


def acquire_lock() -> bool:
    return bool(R.set(K_LOCK, "1", nx=True, ex=LOCK_TTL))


def keep_lock() -> None:
    """Called as a scan makes progress: a first scan can outlast LOCK_TTL."""
    R.expire(K_LOCK, LOCK_TTL)


def release_lock() -> None:
    R.delete(K_LOCK)

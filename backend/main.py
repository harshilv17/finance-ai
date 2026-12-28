from __future__ import annotations

import asyncio
import hashlib
import json
import logging
import os
from datetime import date, timedelta
from typing import Literal

import psycopg
import redis
from fastapi import BackgroundTasks, Depends, FastAPI, Header, HTTPException, Query, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse, Response, StreamingResponse

from app import alerts, ops
from app.algo.api import router as algo_router
from app.research.agent import research
from app.research.ideas import candidates, ideas
from app.research.shared import ask
from app.screener import engine as scr_engine
from app.screener import job as scr_job
from app.screener import store as scr_store
from app.screener import tonight as scr_tonight
from app.screener.markets import MARKETS, market_of

MarketId = Literal["IN", "US"]

ops.setup_logs()

app = FastAPI(title="Finance AI: screener + research agent", version="0.2.0")

app.add_middleware(
    CORSMiddleware,
    allow_origins=os.getenv("CORS_ORIGINS", "http://localhost:3000").split(","),
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)
app.add_middleware(ops.Requests)  # added last, so it is outermost and sees every request


app.include_router(algo_router)

scr_store.QUERY_LIMIT_MS = 10_000  # in this process a visitor is waiting


@app.exception_handler(psycopg.OperationalError)
@app.exception_handler(redis.ConnectionError)
@app.exception_handler(redis.TimeoutError)
def _storage_down(request: Request, exc: Exception) -> JSONResponse:
    """Down, restarting, or a query over its limit. "Try again" is true for all three."""
    logging.getLogger("api").error("storage unavailable: %s", exc, exc_info=exc)
    return JSONResponse({"detail": "Our data store is not answering. Try again in a minute."}, 503, {"Retry-After": "30"})


@app.on_event("startup")
def _keep_warm() -> None:
    scr_store.keep_warm(MARKETS)


# ---------- Telegram alerts ----------

_bot: dict = {}


@app.on_event("startup")
def _register_webhook() -> None:
    url = os.getenv("PUBLIC_URL") or os.getenv("RENDER_EXTERNAL_URL")  # neither is set locally, so nothing happens in dev
    if not (alerts.token() and url):
        return
    try:
        alerts.httpx.post(f"https://api.telegram.org/bot{alerts.token()}/setWebhook", timeout=15, json={
            "url": f"{url}/api/telegram/webhook", "secret_token": alerts.webhook_secret(),
            "allowed_updates": ["message"],
        })
        me = alerts.httpx.get(f"https://api.telegram.org/bot{alerts.token()}/getMe", timeout=15).json()
        _bot["username"] = me.get("result", {}).get("username")
    except Exception:
        logging.getLogger("alerts").exception("telegram webhook setup failed")


@app.post("/api/telegram/webhook")
async def telegram_webhook(request: Request, bg: BackgroundTasks,
                           x_telegram_bot_api_secret_token: str | None = Header(default=None)) -> dict:
    if not alerts.token() or x_telegram_bot_api_secret_token != alerts.webhook_secret():
        raise HTTPException(status_code=403)
    bg.add_task(alerts.handle, await request.json())
    return {"ok": True}


@app.get("/api/telegram/bot")
def telegram_bot() -> dict:
    return {"username": _bot.get("username")}


@app.get("/health")
def alive() -> dict:
    """The process answers. Docker restarts it when this stops."""
    return {"ok": True}


@app.get("/api/health")
def health(response: Response) -> dict:
    """The product works: data in place, scans on time, answers fast. 503 with the reasons when not."""
    report = ops.health()
    if not report["ok"]:
        response.status_code = 503
    return report


# ---------- sync between one person's devices ----------

def _sync_key(x_sync_code: str = Header(min_length=20, max_length=80)) -> str:
    """The code is the only credential, so only its hash is stored."""
    return hashlib.sha256(x_sync_code.encode()).hexdigest()


@app.get("/api/sync")
def sync_get(key: str = Depends(_sync_key)) -> dict:
    return {"data": scr_store.get_sync(key)}


@app.put("/api/sync")
async def sync_put(request: Request, key: str = Depends(_sync_key)) -> dict:
    body = await request.body()
    if len(body) > 300_000:
        raise HTTPException(status_code=413, detail="Too much to sync")
    try:
        ok = isinstance(json.loads(body), dict)
    except ValueError:
        ok = False
    if not ok:
        raise HTTPException(status_code=400, detail="Not a JSON object")
    if not await asyncio.to_thread(scr_store.put_sync, key, body.decode()):
        raise HTTPException(status_code=507, detail="Sync is full")
    return {"ok": True}


# ---------- research agent ----------

def _ndjson(events) -> StreamingResponse:
    async def gen():
        try:
            async for event in events:
                yield (json.dumps(event) if event else "") + "\n"  # an empty line only keeps the connection open
        except Exception:
            logging.getLogger("research").exception("stream failed")
            yield json.dumps({"type": "error", "message": "Something went wrong on our side. Try again in a minute."}) + "\n"

    return StreamingResponse(gen(), media_type="application/x-ndjson")


@app.get("/api/research/{symbol}")
async def research_stream(symbol: str) -> StreamingResponse:
    sym = _base(symbol)
    return _ndjson(ask(f"research:{sym}", market_of(sym), lambda: research(sym)))


@app.get("/api/ideas")
async def ideas_stream(n: int = Query(8, ge=3, le=12), market: MarketId = "IN") -> StreamingResponse:
    return _ndjson(ask(f"ideas:{market}:{n}", market, lambda: ideas(n, market)))


@app.get("/api/ideas/shortlist")
def ideas_shortlist(n: int = Query(8, ge=3, le=12), market: MarketId = "IN") -> Response:
    snap = scr_store.latest_snapshot(market)
    if not snap:
        raise HTTPException(status_code=404, detail="No snapshot yet")
    return _once(market, "shortlist", n, build=lambda: candidates(snap, n))


# ---------- screener (nightly scan of each market; see app/screener) ----------

log = logging.getLogger("screener")


def _base(symbol: str) -> str:
    return symbol.upper().removesuffix(".NS")


def _snapshot_row(symbol: str) -> dict | None:
    sym = _base(symbol)
    snap = scr_store.latest_snapshot(market_of(sym))
    return next((r for r in snap["rows"] if r["symbol"] == sym), None) if snap else None


@app.get("/api/scanner/snapshot")
def scanner_snapshot(market: MarketId = "IN", first: bool = False, v: int | None = None) -> Response:
    """{meta, cols, data}: `data` holds one array per column. first: only the 100 strongest stocks, to show at once.
    v: the snapshot id the caller expects. That address never changes content, so browsers may keep it."""
    found = scr_store.latest_wire(market, first)
    if not found:
        raise HTTPException(status_code=404, detail="No snapshot yet. POST /api/scanner/run")
    id_, wire = found
    keep = "public, max-age=604800, immutable" if v == id_ and not first else "no-cache"
    return Response(wire, media_type="application/json", headers={"Content-Encoding": "gzip", "Cache-Control": keep})


@app.get("/api/scanner/shapes")
def scanner_shapes(market: MarketId = "IN", v: int | None = None) -> Response:
    """{symbol: its last 90 sessions as a string}, see engine.shape. v: as for the snapshot."""
    snap = scr_store.latest_snapshot(market)
    if not snap:
        raise HTTPException(status_code=404, detail="No snapshot yet")
    r = _once(market, "shapes", build=lambda: {x["symbol"]: x["shape"] for x in snap["rows"] if x.get("shape")})
    r.headers["Cache-Control"] = "public, max-age=604800, immutable" if v == snap["meta"]["id"] else "no-cache"
    return r


@app.get("/api/tonight")
def tonight(market: MarketId = "IN") -> Response:
    """What changed in the last session: breakouts, uptrends started and lost, and news for anyone's watchlist."""
    snap = scr_store.latest_snapshot(market)
    if not snap:
        raise HTTPException(status_code=404, detail="No snapshot yet")
    return _once(market, "tonight", build=lambda: scr_tonight.tonight(snap, market))


_summaries: dict[tuple, bytes] = {}  # (scope, snapshot ids) -> response body


@app.get("/api/scanner/summary")
def scanner_summary(scope: Literal["core", "all"] = "core") -> Response:
    """A few fields per stock. core: the Nifty Total Market, for the landing page. all: both markets, for search."""
    snaps = [s for m in (MARKETS if scope == "all" else ["IN"]) if (s := scr_store.latest_snapshot(m))]
    if not snaps:
        raise HTTPException(status_code=404, detail="No snapshot yet")
    key = (scope, *(s["meta"]["id"] for s in snaps))
    if key not in _summaries:
        rows = [{"symbol": r["symbol"], "name": r.get("name"), "cap": r.get("marketCap"), "chg1d": r.get("chg1d"),
                 "stage2": bool(r.get("stage2Pass")), "rsTier": r.get("rsTier"),
                 **({} if scope == "all" else {
                     "sector": r.get("sector"), "close": r.get("currentClose"), "above200": bool(r.get("aboveEma200")),
                     "breakout": bool(r.get("breakoutPass") or r.get("darvasBreakout"))})}
                for s in snaps for r in s["rows"] if scope == "all" or r.get("marketCap") not in ("Nano", "SME")]
        meta = {"scanDate": snaps[0]["meta"]["scanDate"], "universe": snaps[0]["meta"]["universe"], "total": len(rows),
                "stage2Passed": sum(r["stage2"] for r in rows), "breadth": (scr_store.breadth_history(1) or [None])[-1]}
        for old in [k for k in _summaries if k[0] == scope]:
            del _summaries[old]
        _summaries[key] = scr_store.pack(meta, rows)
    # Shown from the browser's copy at once, and refreshed behind the scenes when it is over ten minutes old.
    return Response(_summaries[key], media_type="application/json", headers={
        "Content-Encoding": "gzip", "Cache-Control": "public, max-age=600, stale-while-revalidate=86400"})


@app.get("/api/scanner/status")
def scanner_status() -> dict:
    return scr_store.get_status()


def _run_scan(market: str) -> None:
    try:
        scr_job.run(market)
    except Exception:
        log.exception("scan failed")


@app.post("/api/scanner/run", status_code=202)
def scanner_run(bg: BackgroundTasks, market: MarketId = "IN", x_scan_token: str | None = Header(default=None)) -> dict:
    # ponytail: one shared secret; when SCAN_TOKEN is set (public deploy), only the cron can start a scan
    token = os.getenv("SCAN_TOKEN")
    if token and x_scan_token != token:
        raise HTTPException(status_code=403, detail="Scans run nightly on the public demo")
    if scr_store.R.exists(scr_store.K_LOCK):
        raise HTTPException(status_code=409, detail="Scan already running")
    bg.add_task(_run_scan, market)
    return {"accepted": True}


@app.get("/api/scanner/stock/{symbol}")
def scanner_stock(symbol: str) -> dict:
    row = _snapshot_row(symbol)
    if not row:
        raise HTTPException(status_code=404, detail=f"{_base(symbol)} not in screener universe")
    return row


def _once(market: str, *what, build) -> Response:
    return Response(scr_store.per_scan(market, what, build), media_type="application/json", headers={"Content-Encoding": "gzip"})


@app.get("/api/scanner/chart/{symbol}")
def scanner_chart(symbol: str, bars: int = Query(260, ge=20, le=1500), tf: str = Query("D", pattern="^[DW]$")) -> Response:
    sym = _base(symbol)
    return _once(market_of(sym), "chart", sym, bars, tf, build=lambda: _chart(sym, bars, tf))


def _chart(symbol: str, bars: int, tf: str) -> dict:
    df = scr_store.load_candles(symbol)
    if df.empty:
        raise HTTPException(status_code=404, detail=f"No candles for {symbol}")
    df = df.set_index("d").drop(columns="symbol")
    d = scr_engine.indicators(scr_engine.resample(df, "W-FRI") if tf == "W" else df).iloc[-bars:]
    cols = ["open", "high", "low", "close", "volume", "ema10", "ema20", "ema50", "ema200", "rsi", "rsiMa", "volAvg"]
    out = d[cols].round(2).astype(object).where(d[cols].notna(), None)
    return {"symbol": symbol, "dates": [x.date().isoformat() for x in d.index],
            **{c: out[c].tolist() for c in cols}}


@app.get("/api/scanner/closes")
def scanner_closes(on: date, market: MarketId = "IN") -> Response:
    """Every stock's close on a past date, for the "gain since" column."""
    return _once(market, "closes", on, build=lambda: {"date": on.isoformat(), "closes": scr_store.closes_on(on, market)})


@app.get("/api/scanner/indices")
def scanner_indices(days: int = Query(365, ge=30, le=1825), market: MarketId = "IN") -> Response:
    """Daily closes per index, one shared date axis, for the comparison chart."""
    return _once(market, "indices", days, build=lambda: _indices(days, market))


def _indices(days: int, market: str) -> dict:
    names = {sym: name for sym, name in MARKETS[market].indices.values()}
    df = scr_store.closes_since(list(names), date.today() - timedelta(days=days))
    wide = df.pivot(index="d", columns="symbol", values="close").ffill().round(2)
    wide = wide.astype(object).where(wide.notna(), None)
    return {"dates": [d.isoformat() for d in wide.index],
            "series": [{"symbol": s, "name": names[s], "closes": wide[s].tolist()} for s in names if s in wide]}


@app.get("/api/scanner/breadth")
def scanner_breadth(limit: int = Query(260, ge=1, le=2000), market: MarketId = "IN") -> Response:
    return _once(market, "breadth", limit, build=lambda: {"items": scr_store.breadth_history(limit, market)})

from __future__ import annotations

import json
import logging
import os

from dotenv import load_dotenv

load_dotenv()

from fastapi import BackgroundTasks, FastAPI, Header, HTTPException, Query
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import StreamingResponse

from app.research.agent import research
from app.research.ideas import ideas
from app.screener import engine as scr_engine
from app.screener import job as scr_job
from app.screener import store as scr_store

app = FastAPI(title="Finance AI: screener + research agent", version="0.2.0")

app.add_middleware(
    CORSMiddleware,
    allow_origins=os.getenv("CORS_ORIGINS", "http://localhost:3000").split(","),
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)


@app.get("/health")
def health() -> dict:
    return {"ok": True}


# ---------- research agent ----------

def _ndjson(events) -> StreamingResponse:
    async def gen():
        try:
            async for event in events:
                yield json.dumps(event) + "\n"
        except Exception as e:
            yield json.dumps({"type": "error", "message": str(e)}) + "\n"

    return StreamingResponse(gen(), media_type="application/x-ndjson")


@app.get("/api/research/{symbol}")
async def research_stream(symbol: str) -> StreamingResponse:
    return _ndjson(research(_base(symbol)))


@app.get("/api/ideas")
async def ideas_stream(n: int = Query(8, ge=3, le=12)) -> StreamingResponse:
    return _ndjson(ideas(n))


# ---------- screener (nightly Nifty Total Market scan; see app/screener) ----------

log = logging.getLogger("screener")


def _base(symbol: str) -> str:
    return symbol.upper().removesuffix(".NS").removesuffix(".BO")


def _snapshot_row(symbol: str) -> dict | None:
    try:
        snap = scr_store.latest_snapshot()
    except Exception:  # screener storage down must not break the stock page
        return None
    sym = _base(symbol)
    return next((r for r in snap["rows"] if r["symbol"] == sym), None) if snap else None


@app.get("/api/scanner/snapshot")
def scanner_snapshot() -> dict:
    snap = scr_store.latest_snapshot()
    if not snap:
        raise HTTPException(status_code=404, detail="No snapshot yet. POST /api/scanner/run")
    return snap


@app.get("/api/scanner/summary")
def scanner_summary() -> dict:
    """Compact scan for the landing page: one small array per stock instead of 71 fields."""
    snap = scr_store.latest_snapshot()
    if not snap:
        raise HTTPException(status_code=404, detail="No snapshot yet")
    cols = ["symbol", "chg1d", "sector", "cap", "close", "above200", "stage2", "rsTier", "breakout", "name"]
    rows = [[r["symbol"], r.get("chg1d"), r.get("sector"), r.get("marketCap"), r.get("currentClose"),
             bool(r.get("aboveEma200")), bool(r.get("stage2Pass")), r.get("rsTier"),
             bool(r.get("breakoutPass") or r.get("darvasBreakout")), r.get("name")] for r in snap["rows"]]
    breadth = scr_store.breadth_history(1)
    return {"meta": snap["meta"], "cols": cols, "rows": rows, "breadth": breadth[-1] if breadth else None}


@app.get("/api/scanner/status")
def scanner_status() -> dict:
    return scr_store.get_status()


def _run_scan() -> None:
    try:
        scr_job.run()
    except Exception:
        log.exception("scan failed")


@app.post("/api/scanner/run", status_code=202)
def scanner_run(bg: BackgroundTasks, x_scan_token: str | None = Header(default=None)) -> dict:
    # ponytail: one shared secret; when SCAN_TOKEN is set (public deploy), only the cron can start a scan
    token = os.getenv("SCAN_TOKEN")
    if token and x_scan_token != token:
        raise HTTPException(status_code=403, detail="Scans run nightly on the public demo")
    if scr_store.R.exists(scr_store.K_LOCK):
        raise HTTPException(status_code=409, detail="Scan already running")
    bg.add_task(_run_scan)
    return {"accepted": True}


@app.get("/api/scanner/stock/{symbol}")
def scanner_stock(symbol: str) -> dict:
    row = _snapshot_row(symbol)
    if not row:
        raise HTTPException(status_code=404, detail=f"{_base(symbol)} not in screener universe")
    return row


@app.get("/api/scanner/chart/{symbol}")
def scanner_chart(symbol: str, bars: int = Query(260, ge=20, le=1500)) -> dict:
    df = scr_store.load_candles(_base(symbol))
    if df.empty:
        raise HTTPException(status_code=404, detail=f"No candles for {_base(symbol)}")
    d = scr_engine.indicators(df.set_index("d").drop(columns="symbol")).iloc[-bars:]
    cols = ["open", "high", "low", "close", "volume", "ema20", "ema50", "ema200", "rsi", "rsiMa", "volAvg"]
    out = d[cols].round(2).astype(object).where(d[cols].notna(), None)
    return {"symbol": _base(symbol), "dates": [x.date().isoformat() for x in d.index],
            **{c: out[c].tolist() for c in cols}}


@app.get("/api/scanner/breadth")
def scanner_breadth(limit: int = Query(260, ge=1, le=2000)) -> dict:
    return {"items": scr_store.breadth_history(limit)}

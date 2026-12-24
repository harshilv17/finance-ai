"""Owner-only endpoints behind the Algo page. Every one needs the ALGO_TOKEN passphrase in a header,
because the site is public and this part can lead to real orders."""
from __future__ import annotations

import hmac
import os
import secrets
from datetime import date

from fastapi import APIRouter, Depends, Header, HTTPException, Query
from fastapi.responses import RedirectResponse
from pydantic import BaseModel

from app.algo import feed, live, state
from app.algo.strategy import STRATEGIES, Config, backtest

SITE = os.getenv("SITE_URL", "http://localhost:3000")


def owner(x_algo_token: str = Header(default="")) -> None:
    want = os.getenv("ALGO_TOKEN", "")
    if len(want) < 12:
        raise HTTPException(503, "Algo trading is off. Set ALGO_TOKEN (12+ characters) on the server.")
    if not hmac.compare_digest(x_algo_token.encode(), want.encode()):
        raise HTTPException(401, "Wrong passphrase")
    state.init()


router = APIRouter(prefix="/api/algo")
own = APIRouter(dependencies=[Depends(owner)])


def saved() -> Config:
    return Config(**(state.get("config") or {}))


@own.get("/state")
def get_state() -> dict:
    day, ready = state.today(), live.ready()
    return {
        "armedConfig": state.get("armed")["config"] if ready["armed"] else None,
        "config": saved().model_dump(mode="json"), "strategies": STRATEGIES, "defaultSymbols": feed.default_symbols(),
        "live": {**ready, "stopped": (state.get("stop") or {}).get("day") == day.isoformat(),
                 "maxOrderValue": live.MAX_ORDER_VALUE, "keys": all(os.getenv(k) for k in ("KITE_API_KEY", "KITE_API_SECRET", "KITE_USER_ID"))},
        "liveTrades": state.trades(day), "paper": state.paper_days(),
    }


@own.put("/config")
def put_config(cfg: Config) -> dict:
    state.put("config", cfg.model_dump(mode="json"))
    return cfg.model_dump(mode="json")


class BacktestRequest(BaseModel):
    config: Config
    days: int = Query(30, ge=1, le=59)  # Yahoo keeps 60 days of 5-minute bars


@own.post("/backtest")
def run_backtest(req: BacktestRequest) -> dict:
    symbols = req.config.symbols or feed.default_symbols()
    if not symbols:
        raise HTTPException(409, "Run a scan first, or type the stocks to test")
    bars = feed.yahoo_bars(symbols, req.days)
    if not bars:
        raise HTTPException(404, "No 5-minute prices found for these stocks")
    return {**backtest(bars, req.config), "symbols": sorted(bars), "missing": sorted(set(symbols) - set(bars))}


@own.get("/paper/today")
def paper_today() -> dict:
    """Paper trading: today's bars so far, run through the saved settings. Needs no background process."""
    cfg = saved()
    return paper(cfg, state.today())


def paper(cfg: Config, day: date) -> dict:
    bars = feed.yahoo_bars(cfg.symbols or feed.default_symbols(), 5)  # earlier days supply yesterday's high and low
    r = backtest(bars, cfg)
    trades = [t for t in r["trades"] if t["entry_at"][:10] == day.isoformat()]
    traded = next((d for d in r["days"] if d["date"] == day.isoformat()), None)
    return {"date": day.isoformat(), "open": traded is not None, "net": traded["net"] if traded else 0, "trades": trades}


# ---------- live ----------

@own.get("/kite/login")
def kite_login() -> dict:
    """Zerodha's own login page. Password and 2FA are typed there and never pass through this site."""
    from kiteconnect import KiteConnect
    if not os.getenv("KITE_API_KEY"):
        raise HTTPException(409, "Set KITE_API_KEY, KITE_API_SECRET and KITE_USER_ID on the server")
    nonce = secrets.token_urlsafe(16)
    state.put("kite_nonce", nonce)
    return {"url": f"{KiteConnect(api_key=os.environ['KITE_API_KEY']).login_url()}&redirect_params=state%3D{nonce}"}


@router.get("/kite/callback")
def kite_callback(request_token: str, state_: str = Query("", alias="state")) -> RedirectResponse:
    """Zerodha sends the browser back here. The nonce proves the login began on our page, and the user id
    that it is the owner's account, so nobody else can attach theirs."""
    from kiteconnect import KiteConnect
    state.init()
    want = state.get("kite_nonce") or ""
    if not want or not hmac.compare_digest(want.encode(), state_.encode()):
        return RedirectResponse(f"{SITE}/algo?login=expired")
    state.put("kite_nonce", "")  # works once
    try:
        s = KiteConnect(api_key=os.environ["KITE_API_KEY"]).generate_session(request_token, api_secret=os.environ["KITE_API_SECRET"])
    except Exception:
        return RedirectResponse(f"{SITE}/algo?login=failed")
    if s["user_id"] != os.getenv("KITE_USER_ID"):
        return RedirectResponse(f"{SITE}/algo?login=wrong-account")
    state.put("kite_token", {"day": state.today().isoformat(), "token": s["access_token"]})
    return RedirectResponse(f"{SITE}/algo?login=ok")


class Arm(BaseModel):
    confirm: str


@own.post("/arm")
def arm(body: Arm) -> dict:
    """Allow real orders for the rest of today, with the settings as they are now. Tomorrow starts disarmed."""
    r = live.ready()
    if body.confirm != "TRADE LIVE":
        raise HTTPException(400, "Type TRADE LIVE to confirm")
    if not r["enabled"] or not r["login"]:
        raise HTTPException(409, "Live trading is not enabled on the server" if not r["enabled"] else "Log in to Kite first")
    state.put("armed", {"day": state.today().isoformat(), "config": saved().model_dump(mode="json")})
    return live.ready()


@own.post("/stop")
def stop() -> dict:
    """Close everything the algo opened and place nothing more today. The runner acts on it within seconds."""
    state.put("stop", {"day": state.today().isoformat()})
    return {"stopped": True}


router.include_router(own)


if __name__ == "__main__":  # after the close: keep today's paper result
    import logging

    logging.basicConfig(level=logging.INFO)
    state.init()
    cfg, day = saved(), state.today()
    p = paper(cfg, day)
    if p["open"]:
        from app.algo.strategy import Trade, stats
        trades = [Trade(**t) for t in p["trades"]]
        state.save_paper(p["date"], cfg.model_dump(mode="json"), p["trades"],
                         stats(trades, [{"date": p["date"], "net": p["net"], "trades": len(trades)}], cfg.capital))
    print({k: v for k, v in p.items() if k != "trades"}, len(p["trades"]), "trades")

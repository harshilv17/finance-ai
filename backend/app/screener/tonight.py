"""What changed in the last session, as short lists with one plain sentence a stock. Facts and the rule behind them,
never an opinion on what to do."""
from __future__ import annotations

from datetime import date, timedelta

import pandas as pd

from app.screener import store
from app.screener.markets import MARKETS, market_of

MOST = 60      # stocks in one list; the count above it is always the full one
SESSIONS = 90  # drawn beside each stock

BENCH = {"IN": "the Nifty 50", "US": "the S&P 500"}
RULES = {  # rule -> what happened when it starts to hold, and when it stops
    "priceAboveSma150": ("price rose above its 150-day average", "price fell below its 150-day average"),
    "sma150Rising": ("its 150-day average turned up", "its 150-day average turned down"),
    "ema50AboveEma200": ("its 50-day average crossed above its 200-day", "its 50-day average crossed below its 200-day"),
    "ema200Rising": ("its 200-day average turned up", "its 200-day average turned down"),
    "rsPositive": ("over 50 days it is now ahead of {bench}", "over 50 days it is now behind {bench}"),
    "weeklyHigherHighLow": ("the last 13 weeks made a higher high and a higher low", "it lost its run of higher highs and higher lows"),
    "priceAboveWeeklyEma50": ("price rose above its 50-week average", "price fell below its 50-week average"),
}


def _money(symbol: str, v: float) -> str:
    return f"{'$' if market_of(symbol) == 'US' else '₹'}{v:,.2f}".removesuffix(".00")


def _turned(r: dict, on: bool) -> str:
    now, was = r["stage2Rules"], r["prevRules"]
    said = [RULES[k][not on].format(bench=BENCH[market_of(r["symbol"])]) for k in RULES if now[k] == on and was[k] != on]
    text = ", and ".join([", ".join(said[:-1]), said[-1]] if len(said) > 1 else said)
    return f"{text[:1].upper()}{text[1:]}."


def change(r: dict) -> tuple[str, str] | None:
    """(list, sentence) for the most telling thing that happened to this stock in its latest session."""
    now, was = r["stage2Rules"], r.get("prevRules")
    if was and all(was.values()) and not all(now.values()):
        calm = " Its price still holds above its 150-day average." if now["priceAboveSma150"] and _only_strength(r) else ""
        return "down", _turned(r, False) + calm
    before = r["currentClose"] / (1 + r["chg1d"] / 100) if r.get("chg1d") is not None else None
    # A slow drift over the line earlier this week, confirmed by volume only today, is not tonight's news.
    if r["breakoutPass"] and r["breakoutDate"] == r["candleDate"] and before and before <= r["baseHigh"]:
        return "out", f"Closed above {_money(r['symbol'], r['baseHigh'])}, its ceiling for 40 sessions, on {r['volRatio']:.1f}× its usual volume."
    if was and all(now.values()) and not all(was.values()):
        return "up", _turned(r, True)
    return None


def notes(r: dict, today: date) -> list[str]:
    """Everything worth telling someone who watches this stock."""
    out = [c[1]] if (c := change(r)) else []
    if r.get("chg1d") is not None and abs(r["chg1d"]) >= 5:
        out.append(f"{'Up' if r['chg1d'] > 0 else 'Down'} {abs(r['chg1d']):.1f}% in one session.")
    if r.get("nextEarn") and today < date.fromisoformat(r["nextEarn"]) <= today + timedelta(days=3):
        out.append(f"Results on {date.fromisoformat(r['nextEarn']):%-d %B}.")
    return out


def _only_strength(r: dict) -> bool:
    """The day's change was strength against the index and nothing else, so price alone would not show it."""
    now, was = r["stage2Rules"], r.get("prevRules") or r["stage2Rules"]
    return [k for k in RULES if now[k] != was[k]] == ["rsPositive"]


def draw(closes: pd.Series, bench: pd.Series | None, level: float | None) -> dict:
    """Points for the picture beside a stock, and the line it crossed: a ceiling, its strength against the index 50
    sessions ago, or its 150-day average."""
    if level is None and bench is not None:
        both = closes.reindex(bench.index, method="ffill") / bench
        both = both.dropna() / both.dropna().iloc[0] * 100
        return {"kind": "strength", "points": [round(x, 3) for x in both.iloc[-SESSIONS:]], "level": round(both.iloc[-51], 3), "avg": []}
    if level is not None:
        return {"kind": "ceiling", "points": [round(x, 2) for x in closes.iloc[-SESSIONS:]], "level": level, "avg": []}
    avg = closes.rolling(150).mean().iloc[-SESSIONS:]
    return {"kind": "average", "points": [round(x, 2) for x in closes.iloc[-SESSIONS:]], "level": None,
            "avg": [None if pd.isna(x) else round(x, 2) for x in avg]}


def _drawings(picks: list[tuple[str, dict]], market: str, day: str) -> dict[str, dict]:
    if not picks:
        return {}
    index = MARKETS[market].benchmark
    df = store.load_candles([r["symbol"] for _, r in picks] + [index])
    closes = {s: g.set_index("d").close for s, g in df[df.d <= day].groupby("symbol", observed=True)}
    return {r["symbol"]: draw(closes[r["symbol"]], closes.get(index) if _only_strength(r) else None, r["baseHigh"] if k == "out" else None)
            for k, r in picks if r["symbol"] in closes}


def tonight(snap: dict, market: str = "IN", drawings=_drawings) -> dict:
    day = snap["meta"]["scanDate"]
    rows = [r for r in snap["rows"] if r["candleDate"] == day]  # a stock that did not trade has no news
    lists: dict[str, list] = {"out": [], "up": [], "down": []}
    for r in rows:
        # Too thin to buy or sell easily: left out here as on the screener, but still told to those who watch it.
        if (r.get("turnoverCr") or 0) >= store.LIQUID and (c := change(r)):
            lists[c[0]].append((r, c[1]))
    counts = {k: len(v) for k, v in lists.items()}
    lists = {k: sorted(v, key=lambda x: -(x[0].get("rsRankScore") or -1))[:MOST] for k, v in lists.items()}
    drawn = drawings([(k, r) for k, v in lists.items() for r, _ in v], market, day)
    return {
        "scanDate": day, "stocks": len(rows), "counts": counts,
        # False on scans from before this page existed: they do not know the day before.
        "trends": any("prevRules" in r for r in rows),
        "lists": {k: [{"symbol": r["symbol"], "name": r["name"], "sector": r["sector"], "close": r["currentClose"], "chg1d": r["chg1d"],
                       "line": line, "drawn": drawn.get(r["symbol"])}
                      for r, line in v] for k, v in lists.items()},
        "changed": {r["symbol"]: n for r in rows if (n := notes(r, date.fromisoformat(day)))},
    }

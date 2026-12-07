# Finance AI: Screener + Research Agent + Idea Engine

Four routes on one Python backend:

- **Screener** (`/`): a nightly end-of-day technical scan of the Nifty Total Market (750 stocks:
  Large, Mid, Small, Micro). Market-health breadth cards, 17 combinable filter chips, a Daily/Weekly
  toggle, a Sectors rotation tab, a watchlist and saved filter sets (browser localStorage), and a
  sortable table with earnings-reaction and RS-history columns.
- **Research agent** (`/stock/SYMBOL`): a Groq tool-calling agent. It decides which data it
  needs (company profile, financial statements, peer valuations, screener technicals, news),
  fetches it, then writes a fundamental report. The page also shows a 1-year chart with EMA
  20/50/200 and the stock's screener technicals.

Stack: FastAPI · pandas · PostgreSQL · Redis · yfinance · Groq (Llama 3.3 70B, tool calling) · Next.js 15 · Tailwind · Recharts

- **Idea engine** (`/ideas`): finds stocks. Scores every stock in the latest scan (`setup_score`
  in `app/research/ideas.py`), takes the top 8, pulls fundamentals and news for each, and has the
  LLM rank up to 5 against market breadth. Symbols the model invents are dropped.
- **Algo trading** (`/algo`): placeholder, coming soon.

## Screener

```
NSE index lists ─► universe (750 symbols, sector, cap bucket)
yfinance ───────► ingest ─► Postgres `candles`   (incremental: refetch last 5 days; first run backfills 5y)
yfinance ───────► results dates ─► Postgres `earnings` (refreshed weekly per symbol)
                          ─► engine (pandas)     per-symbol indicators, then a CROSS-SECTIONAL pass
                          ─► Postgres `snapshots`, `breadth`   (source of truth, history)
                          ─► Redis `screener:snapshot`          (hot copy the API serves)
```

Relative strength is a percentile rank across the whole universe, so every stock must be scored before
any one can be ranked. That ordering is why this runs as a batch job and not per request. Redis
also holds the job status (`screener:status`) and a `SET NX EX` run lock, so two scans can never
overlap.

**Indicator math is tested, not assumed.** `tests/test_engine.py` recomputes EMA 10/20/50/200
(seeded with an SMA), Wilder RSI-14, the RSI average and 20-day volume SMA from a reference
chart's raw candles and compares them with the reference's own precomputed arrays, both daily
and weekly. Max error: EMA 0.000000, RSI < 0.06 (reference rounds), volume 0.000000. The test
also showed the RSI average is an **EMA-14, not an SMA-14** as first assumed (SMA error 7.6,
EMA error 0.003).

What each row carries (71 fields): returns, gap, EMA 10/20/50/150/200 plus weekly EMAs, EMA
alignment and 10×20 cross age, RSI and its average (daily and weekly), volume ratio, distance
from 52-week high, classic pivots (daily, weekly, monthly) and zone, NR4/NR7/doji/marubozu,
40-bar base and breakout, a 5-signal accumulation score, the 7-rule Minervini Stage 2 template,
and RS 5/20/50 vs Nifty 50 with ranks, tier (A–D), trend and rank history (T-30/15/5/0),
Williams fractal and Darvas box breakouts, EMA convergence, pivot cross, weekly EMA alignment,
and the price reaction around the last results date (-1D, E-day, +1D) plus the next date. Thresholds the reference
didn't pin down are marked `ours:` in `app/screener/engine.py`.

Breadth (per date, for all stocks and for Large/Mid/Small): % above EMA 20 and EMA 200,
% with RSI ≥ 60, % near the 52-week high, advance/decline ratio.

## Research agent

```
user ─► /api/research/TCS ─► Groq ──tool_calls──► run tools in parallel ─► results back ─► … ─► report
                                     (≤ 8 rounds)
```

| Tool | Data |
|---|---|
| `get_company_profile` | business, sector, price, market cap, P/E, P/B, EV/EBITDA, ROE, margins, growth, holdings |
| `get_financial_statements` | income / balance / cash-flow key lines, 4 years or 5 quarters, ₹ crore |
| `get_peers` | up to 5 same-sector Nifty 500 peers (same cap bucket first) with valuation ratios |
| `get_technicals` | tonight's screener row: Stage 2 score, RS tier vs Nifty, RSI, EMAs, breakout |
| `get_news` | recent headlines |
| `get_market_breadth` | market regime: % above EMA 20/200, RSI ≥ 60, near 52w high, adv/dec |

- Events stream to the UI as NDJSON (`tool`, `result`, `report`, `error`), so you can watch the agent work.
- The agent is pinned to the requested symbol, so it can't wander to another company.
- A tool that crashes comes back to the model as an error result instead of failing the request.
- The last round forces `tool_choice="none"` so the agent always writes a report.
- The prompt requires real numbers from tool results and forbids buy/sell calls.

## Run it

```bash
# backend (Postgres + Redis running locally)
cd backend
python3 -m venv .venv && .venv/bin/pip install -r requirements.txt
echo "GROQ_API_KEY=..." > .env          # console.groq.com
createdb finance_ai
.venv/bin/python -m app.screener.job     # first scan: a few min (5y backfill + results dates), then ~1 min
.venv/bin/uvicorn main:app --port 8000
.venv/bin/python -m pytest tests         # engine parity + agent loop (fake Groq client)

# frontend
cd frontend && npm install && npm run dev   # http://localhost:3000
```

Schedule the scan after the NSE close: `30 16 * * 1-5  cd backend && .venv/bin/python -m app.screener.job`.
You can also trigger a scan from the **Run scan** button.
Config: `GROQ_API_KEY`, `GROQ_MODEL` (default `llama-3.3-70b-versatile`), `DATABASE_URL`
(default `postgresql:///finance_ai`), `REDIS_URL` (default `redis://localhost:6379/0`).

## Endpoints

| Method | Path | Purpose |
|---|---|---|
| GET | `/api/research/{symbol}` | Research agent, NDJSON event stream |
| GET | `/api/ideas?n=8` | Idea engine, NDJSON event stream |
| GET | `/api/scanner/snapshot` | Latest scan: meta + one row per stock (from Redis) |
| GET | `/api/scanner/status` | Batch job progress |
| POST | `/api/scanner/run` | Start a scan in the background (409 if one is running) |
| GET | `/api/scanner/stock/{symbol}` | One stock's screener row |
| GET | `/api/scanner/chart/{symbol}?bars=260` | OHLCV + EMA/RSI arrays from Postgres |
| GET | `/api/scanner/breadth?limit=260` | Market-breadth history |

## Notes

- yfinance data is end-of-day and unofficial. `_download` in `app/screener/job.py` is the only
  place to change to swap in NSE bhavcopy or a broker API.
- Every scan is kept in Postgres `snapshots`, so scan history / time travel is a query away.
- Education only. Not investment advice.

# Finance AI: Screener + Research Agent + Idea Engine + Intraday Algo

India (every NSE and BSE stock, about 5,400) and the US (NYSE, Nasdaq, AMEX, about 5,800) on one Python backend:

- **Screener** (`/screener`): an end-of-day scan of each market, with an India / US switch.
  - 55 filter rules with editable thresholds, daily and weekly. Common ones are one-click chips.
    Save a set as a named setup or share it as a link.
  - Table with a column picker, notes, gain since any date, CSV export. The same stocks as a grid of
    candlestick charts that exports to one image.
  - Sectors: ranking, 15 indices with a comparison chart, buying vs selling and turnover heatmaps,
    mutual-fund holdings, relative strength.
  - Three watchlists with performance since added, ticker import and share links.
  - Health check: pass/fail review of a stock, a watchlist, or holdings from a broker CSV (read in
    the browser, never uploaded).
- **Research agent** (`/stock/SYMBOL`): a Groq tool-calling agent. It decides which data it
  needs (company profile, financial statements, peer valuations, screener technicals, news),
  fetches it, then writes a fundamental report. The page also shows a daily/weekly candlestick chart
  with trend lines and price levels you can draw, and the stock's screener technicals.

Watchlists, notes, setups and column choices live in the browser. A private sync code shares them between devices.

Stack: FastAPI · pandas · PostgreSQL · Redis · yfinance · Groq (Llama 3.3 70B, tool calling) · Next.js 15 · Tailwind · Recharts · Lightweight Charts

- **Tonight** (`/`): what changed in the last session, and nothing else. Breakouts, uptrends started and lost, and news on
  your watchlists, each with the rule that turned and a drawing of the line it crossed (`app/screener/tonight.py`).
- **Idea engine** (`/ideas`): finds stocks. Scores every stock in the latest scan (`setup_score`
  in `app/research/ideas.py`), takes the top 8, pulls fundamentals and news for each, and has the
  LLM rank up to 5 against market breadth. Symbols the model invents are dropped.
- **Algo trading** (`/algo`): intraday strategies on NSE stocks in three steps: backtest, paper, live
  through Zerodha. Owner only, behind a passphrase. See [Algo trading](#algo-trading).

## Screener

```
NSE lists + Yahoo's stock screener ─► every listed stock: sector, market cap, P/E, P/B, next results
yfinance ───────► ingest ─► Postgres `candles`   (incremental; first run backfills 5 years)
yfinance ───────► margins, growth, debt, old results dates ─► 500 stocks a night, biggest first
NSE filings ────► mutual-fund stakes ─► Postgres `holdings` (quarterly data, rechecked every 20 days)
                          ─► engine (pandas)     per-symbol indicators, then a CROSS-SECTIONAL pass
                          ─► Postgres `snapshots`, `breadth`   (one per market per day)
```

Symbols say their market: `TCS` (NSE), `3CIT.BO` (listed on BSE only), `AAPL.US`. Stocks with no trade in two
weeks are left out. If Yahoo refuses its stock list, the scan keeps the last good one.

Relative strength is a percentile rank across the whole universe, so every stock must be scored before
any one can be ranked. That ordering is why this runs as a batch job and not per request. Redis
holds the job status (`screener:status`) and a `SET NX EX` run lock, so two scans can never
overlap.

**Indicator math is tested, not assumed.** `tests/test_engine.py` recomputes EMA 10/20/50/200
(seeded with an SMA), Wilder RSI-14, the RSI average and 20-day volume SMA from a reference
chart's raw candles and compares them with the reference's own precomputed arrays, both daily
and weekly. Max error: EMA 0.000000, RSI < 0.06 (reference rounds), volume 0.000000. The test
also showed the RSI average is an **EMA-14, not an SMA-14** as first assumed (SMA error 7.6,
EMA error 0.003).

**Two guards on the price data.** A scan that runs while the market is open leaves out that day's
unfinished bar. When Yahoo restates a stock's history after a split or bonus, the scan notices that
stored closes no longer match and refetches all of it.

What each row carries (131 fields): returns, gap, EMA 10/20/50/150/200 plus weekly EMAs, EMA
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
.venv/bin/python -m app.screener.job IN  # or US. First run downloads 5 years of prices
.venv/bin/uvicorn main:app --port 8000
.venv/bin/python -m pytest tests         # engine parity + agent loop (fake Groq client)

# frontend
cd frontend && bun install && bun run dev   # http://localhost:3000
bun run test                                 # types, filter rules, share links and CSV parsing
bun run check:browser                        # the running site in Chrome, 110 checks
```

`python -m app.scheduler` runs each market's scan after its close, forever. To host everything on one server see
[deploy/README.md](deploy/README.md). `UNIVERSE=core` limits India to the 750 stocks of the Nifty Total Market, which
is what fits a free database: all of both markets needs about 1.5 GB.
`DATABASE_URL=... python -m tests.market IN` fills an **empty** database with a made-up market in 20 seconds.
You can also trigger a scan from the **Run scan** button.
Config: `GROQ_API_KEY`, `GROQ_MODEL` (default `llama-3.3-70b-versatile`), `DATABASE_URL`
(default `postgresql:///finance_ai`), `REDIS_URL` (default `redis://localhost:6379/0`).

## Algo trading

Three strategies (opening range breakout, VWAP reclaim, previous-day breakout) on 5-minute bars, in `backend/app/algo`.

- **One simulator** behind backtests and paper trading: fills at the next bar's open plus slippage, Zerodha's
  charges, and the stop counts when one bar touches both stop and target. A test proves signals never see the future.
- **Risk limits** on every path: risk per trade, positions at once, trades a day, a daily loss that ends the day,
  no leverage, everything closed by 15:10.
- **Live** needs three switches: `ALGO_LIVE=1` on the server, a Kite login that day, and typing `TRADE LIVE` that day.
  Each position's stop sits at the exchange. Every order is tagged and the runner rebuilds its view from the
  broker's order book each tick, so a crash or a lost reply does not double an order. The tests drive it with a
  fake broker that loses replies, refuses orders and fills late. It has not yet placed an order on a real account.

Over the 59 sessions to 24 Dec 2026, none of the three made money after charges with the default settings.
That is the starting point, not a strategy to switch on.

Settings: `ALGO_TOKEN` (the page's passphrase), `ALGO_LIVE`, `ALGO_MAX_ORDER_VALUE`, `KITE_API_KEY`,
`KITE_API_SECRET`, `KITE_USER_ID`, `ALGO_CHAT_ID`, `SITE_URL`.

## Endpoints

The scanner and ideas endpoints take `?market=IN` (default) or `US`.

| Method | Path | Purpose |
|---|---|---|
| GET | `/api/research/{symbol}` | Research agent, NDJSON event stream |
| GET | `/api/ideas?n=8` | Idea engine, NDJSON event stream |
| GET | `/api/scanner/snapshot` | Latest scan: `{meta, cols, rows}`, each row an array in `cols` order |
| GET | `/api/scanner/status` | Batch job progress |
| POST | `/api/scanner/run` | Start a scan in the background (409 if one is running) |
| GET | `/api/scanner/stock/{symbol}` | One stock's screener row |
| GET | `/api/scanner/chart/{symbol}?bars=260&tf=D` | OHLCV + EMA/RSI arrays from Postgres, `tf=W` for weekly |
| GET | `/api/scanner/closes?on=2026-11-02` | Every stock's close on a past date |
| GET | `/api/scanner/indices?days=365` | Daily closes of the market's indices |
| GET/PUT | `/api/sync` | One person's lists and notes, keyed by the `X-Sync-Code` header |
| | `/api/algo/*` | Algo page, needs the `X-Algo-Token` header |
| GET | `/api/scanner/breadth?limit=260` | Market-breadth history |

## Notes

- yfinance data is end-of-day and unofficial. `_download` in `app/screener/job.py` is the only
  place to change to swap in NSE bhavcopy or a broker API.
- Every scan is kept in Postgres `snapshots`, so scan history / time travel is a query away.
- Fund stakes come from each company's quarterly shareholding filing and count every mutual fund,
  index funds included. Monthly fund-by-fund buying needs a paid feed or parsing each AMC's portfolio file.
- Education only. Not investment advice.

"""Fundamental research agent: a Groq tool-calling loop.

The model decides which tools to call (profile, statements, peers, technicals, news), we run
them, feed results back, and repeat until it writes the report. Every step is yielded as an
NDJSON event so the UI can show the agent's work live:
    {"type": "tool", "name": ..., "args": {...}}      model asked for data
    {"type": "result", "name": ..., "ok": bool}        tool finished
    {"type": "report", "text": ...}                    final write-up
    {"type": "error", "message": ...}
"""
from __future__ import annotations

import asyncio
import inspect
import json
import logging
import os
import time
from typing import AsyncIterator

from groq import APIError, AsyncGroq, RateLimitError

from app.research.tools import SCHEMAS, TOOLS

MODEL = "openai/gpt-oss-120b"  # unless GROQ_MODEL is set. Groq shuts models down: console.groq.com/docs/deprecations
NO_AI = "The AI writer is not switched on for this site yet."  # GROQ_API_KEY is not set
AI_LIMITS = {"timeout": 45, "max_retries": 1}  # seconds per attempt, for the Groq client
TOOL_LIMIT = 25  # seconds for one data source; the report is written without a source that is slower
MAX_STEPS = 8  # ponytail: hard cap on model round-trips; raise if reports come back thin

SYSTEM = """You are a fundamental equity research analyst for listed companies in India (NSE, BSE) and the US.
Research the company with your tools BEFORE writing. Minimum: company profile, annual income
statement, annual cash flow, and peers. Use balance sheet, quarterly data, technicals, market breadth and news when
they would change your view. Call several tools in one turn when they are independent.

Then write the report with these sections, in this order:
**Business** - what it does and how it makes money, in 2-3 lines.
**Growth** - revenue and net profit trend across the years you fetched, with CAGR where possible.
**Profitability & cash** - margins, ROE, operating cash flow vs net income, free cash flow.
**Balance sheet** - debt, cash, leverage.
**Valuation vs peers** - P/E, P/B, EV/EBITDA against named peers. Cheap, in line, or expensive, and is it justified?
**Price & momentum** - one or two lines from technicals (Stage 2 score, RS tier vs the index) and whether market breadth supports it.
**Risks** - 3 specific bullets.
**Fundamental view** - Strong / Mixed / Weak, plus the one reason that matters most.

Rules: quote actual numbers from tool results, in the unit each tool states (₹ crore for India, $ million for the US; "Cr" in a field name means that unit). Never invent a number; if data is
missing, say so. No buy/sell/target-price calls. Under 450 words. End with "Not investment advice."
"""


BUSY = "The AI service is busy. Wait a minute, then try again."


class Rest:
    """After 3 failures in a row, leave the AI alone for a minute. People get an answer at once instead of each
    waiting out the full time limit, and the service gets a chance to recover."""
    fails, until = 0, 0.0

    @classmethod
    def note(cls, ok: bool) -> None:
        cls.fails = 0 if ok else cls.fails + 1
        if cls.fails >= 3:
            cls.fails, cls.until = 0, time.monotonic() + 60
            logging.getLogger("research").error("AI failed 3 times in a row; pausing it for a minute")

    @classmethod
    def now(cls) -> bool:
        return time.monotonic() < cls.until


def ai_failed(e: APIError) -> dict:
    """The event a visitor sees. The real reason goes to the log only."""
    Rest.note(ok=False)
    logging.getLogger("research").warning("groq: %s: %s", type(e).__name__, e)
    return {"type": "error", "message": BUSY if isinstance(e, RateLimitError)
            else "The AI service did not answer. Try again in a minute."}


async def _call(name: str, args: dict) -> dict:
    fn = TOOLS.get(name)
    if not fn:
        return {"error": f"unknown tool {name}"}
    try:
        # yfinance is blocking, so it gets a thread
        work = fn(**args) if inspect.iscoroutinefunction(fn) else asyncio.to_thread(fn, **args)
        return await asyncio.wait_for(work, TOOL_LIMIT)
    except TimeoutError:
        return {"error": "this source took too long; carry on without it"}
    except TypeError as e:
        return {"error": f"bad arguments: {e}"}
    except Exception as e:
        return {"error": str(e)}


async def research(symbol: str) -> AsyncIterator[dict]:
    key = os.getenv("GROQ_API_KEY")
    if not key:
        yield {"type": "error", "message": NO_AI}
        return
    if Rest.now():
        yield {"type": "error", "message": BUSY}
        return
    client = AsyncGroq(api_key=key, **AI_LIMITS)
    model = os.getenv("GROQ_MODEL", MODEL)
    messages: list[dict] = [
        {"role": "system", "content": SYSTEM},
        {"role": "user", "content": f"Research {symbol} ({'US' if symbol.endswith('.US') else 'BSE' if symbol.endswith('.BO') else 'NSE'})."},
    ]

    for step in range(MAX_STEPS):
        last = step == MAX_STEPS - 1
        try:
            resp = await client.chat.completions.create(
                model=model, messages=messages, temperature=0.2, max_tokens=1800,
                tools=SCHEMAS, tool_choice="none" if last else "auto",
            )
        except APIError as e:
            yield ai_failed(e)
            return
        Rest.note(ok=True)
        msg = resp.choices[0].message
        if not msg.tool_calls:
            if not (msg.content or "").strip():  # it used up its words thinking. A report is saved for everyone, so never an empty one
                yield {"type": "error", "message": "The AI returned an empty report. Run it again."}
                return
            yield {"type": "report", "text": msg.content}
            return

        messages.append({"role": "assistant", "content": msg.content or "",
                         "tool_calls": [tc.model_dump(exclude_none=True) for tc in msg.tool_calls]})
        calls = []
        for tc in msg.tool_calls:
            try:
                args = json.loads(tc.function.arguments or "{}")
            except json.JSONDecodeError:
                args = {}
            args["symbol"] = symbol  # agent researches one company; don't let it wander
            if tc.function.name == "get_news":
                args = {"symbol": symbol}
            yield {"type": "tool", "name": tc.function.name, "args": args}
            calls.append((tc, args))

        results = await asyncio.gather(*(_call(tc.function.name, a) for tc, a in calls))
        for (tc, _), res in zip(calls, results):
            yield {"type": "result", "name": tc.function.name, "ok": "error" not in res}
            messages.append({"role": "tool", "tool_call_id": tc.id,
                             "content": json.dumps(res, default=str)[:12000]})

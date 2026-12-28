"""One AI run serves everyone who asks the same question. It finishes even if they all leave, and its answer is kept.

AI runs are the one thing here that costs money per visitor and has a hard limit, so they are shared, queued and saved.
ponytail: runs live in this process, so a restart ends them and people have to ask again. A job queue with its own worker
if runs ever get long, or the API needs more than one process.
"""
from __future__ import annotations

import asyncio
import logging
from collections.abc import AsyncIterator, Callable
from datetime import datetime, timezone

from app.screener import store

AT_ONCE = 3      # AI runs in progress together
MAX_RUNS = 15    # running and waiting; more than this and the wait would be too long to be worth it
BEAT = 15        # seconds between signs of life, so no proxy or browser gives up on a quiet stream
FINAL = ("report", "ideas")

log = logging.getLogger("research")


class Run:
    def __init__(self) -> None:
        self.events: list[dict] = []
        self.started = self.done = False
        self.news = asyncio.Event()

    def add(self, *events: dict) -> None:
        self.events += events
        self.news.set()
        self.news = asyncio.Event()  # the next event wakes people again


_runs: dict[str, Run] = {}
_tasks: set[asyncio.Task] = set()  # asyncio itself keeps no strong reference to a running task


async def ask(key: str, market: str, start: Callable[[], AsyncIterator[dict]]) -> AsyncIterator[dict | None]:
    """Events of the run for `key`: a saved one, the one in progress from its beginning, or a new one. None = still alive."""
    run = _runs.get(key)
    if not run:
        snap = await asyncio.to_thread(store.latest_snapshot, market)
        scan = snap["meta"]["id"] if snap else 0
        if saved := await asyncio.to_thread(store.get_answer, key, scan):
            for e in saved:
                yield e
            return
        run = _runs.get(key)  # someone else may have started it while we looked
    if not run:
        if len(_runs) >= MAX_RUNS:
            yield {"type": "error", "message": "Many people are asking the AI right now. Try again in a few minutes."}
            return
        run = _runs[key] = Run()
        task = asyncio.create_task(_work(key, scan, run, start))
        _tasks.add(task)
        task.add_done_callback(_tasks.discard)
    seen = 0
    while True:
        news = run.news
        while seen < len(run.events):
            yield run.events[seen]
            seen += 1
        if run.done:
            return
        try:
            await asyncio.wait_for(news.wait(), BEAT)
        except TimeoutError:
            yield None


async def _work(key: str, scan: int, run: Run, start: Callable[[], AsyncIterator[dict]]) -> None:
    try:
        while sum(r.started for r in _runs.values()) >= AT_ONCE or next(r for r in _runs.values() if not r.started) is not run:
            ahead = sum(not r.started for r in _runs.values() if r is not run)
            if not run.events:
                run.add({"type": "queued", "ahead": ahead})
            await asyncio.sleep(0.5)
        run.started = True
        async for e in start():
            if e["type"] in FINAL:
                e = {**e, "at": datetime.now(timezone.utc).isoformat(timespec="seconds")}
            run.add(e)
        if run.events and run.events[-1]["type"] in FINAL:
            await asyncio.to_thread(store.save_answer, key, scan, [e for e in run.events if e["type"] != "queued"])
    except Exception:
        log.exception("run failed: %s", key)
        if not run.events or run.events[-1]["type"] not in FINAL:  # the answer may be out, and only saving it failed
            run.add({"type": "error", "message": "Something went wrong on our side. Try again in a minute."})
    finally:
        _runs.pop(key, None)
        run.done = True
        run.add()

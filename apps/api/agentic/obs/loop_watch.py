"""P150g (Fitri, 29 Nov 2026: "make sure all systems load super fast, execute fast"): find what
holds the api's one event loop.

The live server's nginx log shows cheap calls (the person's own settings, the bell) taking
0.5-1 s at their 95th percentile while their database work takes milliseconds: something else
in the same process held the loop meanwhile. Each api process runs one loop, so code that
computes or blocks without awaiting stops every other request until it ends.

A small thread watches a heartbeat the loop beats every BEAT seconds. When the loop has not
beaten for BLOCKED seconds, the thread writes the loop thread's current stack (file, line and
function only: never values, so no personal data) once per stall, so the log names the code
to fix. At most one report every QUIET seconds. AGENTIC_LOOP_WATCH=0 turns it off;
AGENTIC_LOOP_WATCH_MS sets the stall threshold (default 400 ms).
"""

import asyncio
import contextlib
import logging
import os
import sys
import threading
import time
import traceback

log = logging.getLogger("agentic.obs.loop_watch")

BEAT = 0.1  # seconds between the loop's heartbeats
QUIET = 30.0  # seconds between two reports
DEPTH = 14  # innermost frames reported


def _threshold() -> float:
    try:
        return max(0.05, float(os.environ.get("AGENTIC_LOOP_WATCH_MS", "400")) / 1000)
    except ValueError:
        return 0.4


def enabled() -> bool:
    return os.environ.get("AGENTIC_LOOP_WATCH", "1").lower() not in ("0", "false", "off", "no")


class LoopWatch:
    def __init__(self, blocked: float | None = None) -> None:
        self.blocked = blocked if blocked is not None else _threshold()
        self.beat = time.monotonic()
        self.loop_thread = threading.get_ident()
        self.stop = threading.Event()
        self.reports: list[dict[str, object]] = []  # the last few, for tests and a shell
        self._last_report = 0.0
        self._task: asyncio.Task[None] | None = None
        self._thread: threading.Thread | None = None

    async def _heart(self) -> None:
        while True:
            self.beat = time.monotonic()
            await asyncio.sleep(BEAT)

    def _stack(self) -> list[str]:
        frame = sys._current_frames().get(self.loop_thread)  # noqa: SLF001 - the watchdog's whole job
        if frame is None:
            return []
        out = []
        for fs in traceback.extract_stack(frame)[-DEPTH:]:
            path = fs.filename.replace("\\", "/")
            short = path.split("/site-packages/")[-1].split("/agentic/")[-1]
            out.append(f"{short}:{fs.lineno} {fs.name}")
        return out

    def _watch(self) -> None:
        reported_for = 0.0
        while not self.stop.wait(BEAT):
            stalled = time.monotonic() - self.beat
            if stalled < self.blocked:
                reported_for = 0.0
                continue
            if reported_for or time.monotonic() - self._last_report < QUIET:
                continue  # one report per stall, and not too often
            reported_for = self.beat
            self._last_report = time.monotonic()
            stack = self._stack()
            self.reports = [*self.reports[-9:], {"stalled_s": round(stalled, 2), "stack": stack}]
            log.warning(
                "event loop held for %.2f s (still going); innermost code: %s",
                stalled,
                " <- ".join(reversed(stack[-6:])) or "unknown",
            )

    def start(self) -> None:
        self.loop_thread = threading.get_ident()
        self.beat = time.monotonic()
        self._task = asyncio.get_running_loop().create_task(self._heart())
        self._thread = threading.Thread(target=self._watch, name="loop-watch", daemon=True)
        self._thread.start()

    async def close(self) -> None:
        self.stop.set()
        if self._task is not None:
            self._task.cancel()
            with contextlib.suppress(asyncio.CancelledError):
                await self._task


_current: LoopWatch | None = None


def start() -> LoopWatch | None:
    """Watch the running loop (once per process); None when switched off."""
    global _current
    if not enabled():
        return None
    if _current is None:
        _current = LoopWatch()
        _current.start()
    return _current


async def stop() -> None:
    global _current
    if _current is not None:
        await _current.close()
        _current = None

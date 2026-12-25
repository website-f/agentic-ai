"""Activities for Document Studio (reading an upload once) and workflow runs (P11)."""

import asyncio
from collections.abc import AsyncIterator
from contextlib import asynccontextmanager

from temporalio import activity

from ..core.config import settings
from ..core.db import SessionLocal
from ..documents import service
from ..models import DocFile
from ..services import events

# P217: files are read on a queue of their own (worker.py), so a pile of long scans (152 in an
# hour on 8 Dec 2026) never takes the places of the agents' steps.
FILES_QUEUE = f"{settings.temporal_task_queue}-files"


@asynccontextmanager
async def alive() -> AsyncIterator[None]:
    """P217: a sign of life every half minute while a file is read, which may take hours."""

    async def beat() -> None:
        while True:
            activity.heartbeat()
            await asyncio.sleep(30)

    task = asyncio.create_task(beat())
    try:
        yield
    finally:
        task.cancel()


@activity.defn
async def file_extract(file_id: str) -> str:
    async with alive(), SessionLocal() as db:
        status = await service.process_file(db, file_id)
        f = await db.get(DocFile, file_id)
        if f is not None:
            await events.publish(
                f.workspace_id,
                "file.ready",
                {"file_id": f.id, "status": f.status, "name": f.name, "agent_id": f.agent_id},
            )
        return status


@activity.defn
async def workflow_run_tick(run_id: str) -> bool:
    """Move a workflow run forward (P11). True when it has finished."""
    from . import runs

    async with SessionLocal() as db:
        return await runs.tick(db, run_id)

"""P155: let work that stopped on an AI limit go on, now that the own servers are free.

Fitri (1 Dec 2026): "can check other tasks they have done make sure they able to finish it before
reach limits". Calls to the group's own AI servers no longer count (teams/allowance.charged), and
work over the allowance goes on with them only. Tasks that stopped before this change wait on a
manager's "approve more" card. This finds every such card still waiting (a person's allowance, the
office pool or an agent's daily tokens) whose limit no longer stops the work, and approves it as
the system, so the task continues. A card whose limit is still reached (the own servers are down)
stays for a manager.

    python -m agentic.teams.free_resume          # what would be released
    python -m agentic.teams.free_resume --apply  # release them
"""

import asyncio
import sys

from sqlalchemy import select

from ..core.db import SessionLocal
from ..models import Agent, Approval, Task, Workspace
from . import allowance, budget

ACTOR = "system"


async def _still_stopped(db, a: Approval) -> bool:  # noqa: ANN001
    task = await db.get(Task, a.task_id)
    ws = await db.get(Workspace, a.workspace_id)
    if task is None or ws is None:
        return True
    key = a.tool_call_id or ""
    if key.startswith("allowance:"):
        person = str((a.args or {}).get("user_id") or "")
        return bool(person) and await allowance.check(db, ws, person) is not None
    if key.startswith("office:"):
        return await allowance.office_check(db, ws) is not None
    if key.startswith("budget:"):
        agent = await db.get(Agent, task.assignee_agent_id) if task.assignee_agent_id else None
        return agent is None or (await budget.state(db, agent, ws.timezone)).over
    return True


async def run(apply: bool) -> list[tuple[str, str]]:
    from ..agents.decisions import decide

    out: list[tuple[str, str]] = []
    async with SessionLocal() as db:
        waiting = (
            await db.scalars(
                select(Approval).where(Approval.kind == "budget", Approval.status == "pending")
            )
        ).all()
        for a in waiting:
            if await _still_stopped(db, a):
                out.append((a.task_id, "still stopped"))
                continue
            if apply:
                await decide(
                    db,
                    a,
                    ACTOR,
                    "approve",
                    answer="The group's own AI server is free and does not count toward limits.",
                    via="system",
                    system=True,
                )
            out.append((a.task_id, "released" if apply else "would be released"))
    return out


def main() -> None:
    apply = "--apply" in sys.argv[1:]
    for task_id, what in asyncio.run(run(apply)):
        print(f"{task_id} {what}")


if __name__ == "__main__":
    main()

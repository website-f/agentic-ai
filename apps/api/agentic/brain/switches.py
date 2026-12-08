"""P180m: the workspace's switches for the memory core's newer parts. All on unless switched off.

Stored in workspaces.settings["memory"] = {"router": false, ...}; only False turns a part off,
so a workspace that never saw the setting has everything on.

- router: the memory router picks layers and budgets per request (off: the fixed P3 budgets)
- feedback: recalled items that are used rank higher, unused ones lower; the dream demotes
- episodes: finished tasks are kept as episodes and recalled for similar new tasks
- graph: entity pages built from facts, automatic links to them, the neighbourhood view
- scorecard: the dream measures each agent and names what to improve
- shared_episodes (P181m): an agent's recall of past tasks also includes other team agents'
  work where the memory scope allows it (brain/episodes.py), ranked below its own
- lesson_drafts (P181m): the dream drafts lessons and skill repairs from the sent-back and
  failed work behind a scorecard's weak spots, for a person to approve (brain/drafts.py)
"""

from typing import Any

PARTS: tuple[str, ...] = (
    "router",
    "feedback",
    "episodes",
    "graph",
    "scorecard",
    "shared_episodes",
    "lesson_drafts",
)


def memory_settings(ws_settings: dict[str, Any] | None) -> dict[str, bool]:
    raw = (ws_settings or {}).get("memory") or {}
    if not isinstance(raw, dict):
        raw = {}
    return {p: raw.get(p) is not False for p in PARTS}


def on(ws_settings: dict[str, Any] | None, part: str) -> bool:
    return memory_settings(ws_settings).get(part, True)


async def for_workspace(db: Any, workspace_id: str) -> dict[str, bool]:
    from ..models import Workspace

    ws = await db.get(Workspace, workspace_id)
    return memory_settings(ws.settings if ws is not None else None)

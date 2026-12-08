"""P180m: the memory core's newer parts, to inspect and to switch off.

- /api/brain/memory-settings     the workspace switches (router, feedback, episodes, graph,
                                 scorecard, P181m shared_episodes, lesson_drafts); all on
                                 unless switched off
- /api/brain/route-preview       what the memory router would choose for a text
- /api/brain/recall-log          recent recalls: route, items, what was used
- /api/brain/feedback            recall numbers per intent over the last days
- /api/brain/entities, /entity   entity pages and an entity's neighbourhood
- /api/brain/entity-graph        P181m: the memory map (entity pages and their links, capped,
                                 with search and expand-around)
- /api/brain/episodes            an agent's past task episodes
- /api/brain/scorecards          each agent's scorecard trend; /api/agents/{id}/scorecard
"""

from datetime import UTC, datetime, timedelta
from typing import Any, Literal

from fastapi import APIRouter, Depends, Query, status
from pydantic import BaseModel, Field
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm.attributes import flag_modified

from ...brain import embed, feedback, graph, route
from ...brain.scope import for_person
from ...brain.switches import PARTS, memory_settings
from ...core.db import get_db
from ...models import Agent, AgentScorecard, BrainEpisode, BrainPage, BrainRecallLog, Workspace
from ...services import audit
from ..deps import Principal, api_error, require
from .agents import get_agent
from .brain import _page_where

router = APIRouter(prefix="/api", tags=["brain"])


class MemorySettings(BaseModel):
    router: bool = True
    feedback: bool = True
    episodes: bool = True
    graph: bool = True
    scorecard: bool = True
    shared_episodes: bool = True  # P181m
    lesson_drafts: bool = True  # P181m


class MemorySettingsIn(BaseModel):
    router: bool | None = None
    feedback: bool | None = None
    episodes: bool | None = None
    graph: bool | None = None
    scorecard: bool | None = None
    shared_episodes: bool | None = None
    lesson_drafts: bool | None = None


class PreviewIn(BaseModel):
    text: str = Field(min_length=1, max_length=4000)
    mode: Literal["task", "chat"] = "chat"


async def _ws(db: AsyncSession, principal: Principal) -> Workspace:
    ws = await db.get(Workspace, principal.workspace_id)
    assert ws is not None
    return ws


async def _visible_agents(db: AsyncSession, principal: Principal) -> dict[str, Agent]:
    rows = (
        await db.scalars(select(Agent).where(Agent.workspace_id == principal.workspace_id))
    ).all()
    return {a.id: a for a in rows if principal.scope.sees_agent(a)}


# ---------------------------------------------------------------- switches


@router.get("/brain/memory-settings")
async def get_settings(
    principal: Principal = Depends(require("office.view")), db: AsyncSession = Depends(get_db)
) -> MemorySettings:
    return MemorySettings(**memory_settings((await _ws(db, principal)).settings))


@router.put("/brain/memory-settings")
async def put_settings(
    body: MemorySettingsIn,
    principal: Principal = Depends(require("brain.manage")),
    db: AsyncSession = Depends(get_db),
) -> MemorySettings:
    ws = await _ws(db, principal)
    before = memory_settings(ws.settings)
    after = {**before, **{k: v for k, v in body.model_dump().items() if v is not None}}
    ws.settings = {
        **(ws.settings or {}),
        "memory": {k: bool(after[k]) for k in PARTS},
    }
    flag_modified(ws, "settings")
    if before["graph"] and not after["graph"]:
        await graph.drop_auto_links(db, ws.id)  # written [[links]] stay
    await audit.record(
        db,
        ws.id,
        principal.actor,
        "brain.memory_settings",
        target=ws.id,
        before=before,
        after=after,
    )
    await db.commit()
    return MemorySettings(**after)


# ---------------------------------------------------------------- router and feedback


@router.post("/brain/route-preview")
async def route_preview(
    body: PreviewIn,
    principal: Principal = Depends(require("office.view")),
    db: AsyncSession = Depends(get_db),
) -> dict[str, Any]:
    """What the memory router would choose for this text (nothing is recalled or logged)."""
    ws = await _ws(db, principal)
    qvec = await embed.embed_one(body.text)
    r = await route.decide(body.text, body.mode, qvec=qvec, switches=memory_settings(ws.settings))
    return r.as_dict()


@router.get("/brain/recall-log")
async def recall_log(
    agent_id: str | None = None,
    task_id: str | None = None,
    limit: int = Query(default=50, ge=1, le=200),
    principal: Principal = Depends(require("office.view")),
    db: AsyncSession = Depends(get_db),
) -> list[dict[str, Any]]:
    """Recent automatic recalls of the agents this person sees: the route, the items and,
    once the work is done, which were used."""
    agents = await _visible_agents(db, principal)
    if agent_id is not None and agent_id not in agents:
        raise api_error(status.HTTP_404_NOT_FOUND, "agent_not_found", "That agent is not here.")
    q = select(BrainRecallLog).where(
        BrainRecallLog.workspace_id == principal.workspace_id,
        BrainRecallLog.agent_id.in_([agent_id] if agent_id else list(agents) or [""]),
    )
    if task_id:
        q = q.where(BrainRecallLog.task_id == task_id)
    rows = (await db.scalars(q.order_by(BrainRecallLog.id.desc()).limit(limit))).all()
    return [
        {
            "id": r.id,
            "agent_id": r.agent_id,
            "agent": agents[r.agent_id].name if r.agent_id in agents else None,
            "task_id": r.task_id,
            "session_id": r.session_id,
            "mode": r.mode,
            "intent": r.intent,
            "route": r.route,
            "items": [
                {k: v for k, v in it.items() if k in ("kind", "id", "text", "path")}
                for it in r.items or []
            ],
            "used": r.used,
            "took_ms": r.took_ms,
            "settled_at": r.settled_at,
            "created_at": r.created_at,
        }
        for r in rows
    ]


@router.get("/brain/feedback")
async def feedback_summary(
    days: int = Query(default=7, ge=1, le=90),
    principal: Principal = Depends(require("office.view")),
    db: AsyncSession = Depends(get_db),
) -> dict[str, Any]:
    """How much of what was recalled was used, per intent, over the last `days`."""
    since = datetime.now(UTC) - timedelta(days=days)
    return await feedback.summary(db, principal.workspace_id, since)


# ---------------------------------------------------------------- the graph


@router.get("/brain/entities")
async def list_entities(
    principal: Principal = Depends(require("read")), db: AsyncSession = Depends(get_db)
) -> list[dict[str, Any]]:
    readable = await _page_where(db, principal)
    rows = (
        await db.execute(
            select(BrainPage.name, BrainPage.title, BrainPage.path, BrainPage.updated_at)
            .where(
                BrainPage.workspace_id == principal.workspace_id,
                BrainPage.kind == "wiki",
                BrainPage.path.contains(graph.ENTITY_DIR),
                readable,
            )
            .order_by(BrainPage.title)
        )
    ).all()
    return [
        {"name": n, "title": t, "path": p, "updated_at": u}
        for n, t, p, u in rows
        if graph.is_entity_path(p)
    ]


@router.get("/brain/entity")
async def entity(
    name: str | None = Query(default=None, max_length=200),
    path: str | None = Query(default=None, max_length=400),
    principal: Principal = Depends(require("read")),
    db: AsyncSession = Depends(get_db),
) -> dict[str, Any]:
    """An entity's neighbourhood: its page, its facts over time (true now / no longer
    true, with dates), links both ways (written and automatic) and the entities named with
    it. By page path, page name, or a name that has facts but no page yet."""
    if not (name or path):
        raise api_error(
            status.HTTP_422_UNPROCESSABLE_CONTENT, "entity_missing", "Give a name or a page path."
        )
    ws = await _ws(db, principal)
    readable = await _page_where(db, principal)
    q = select(BrainPage).where(BrainPage.workspace_id == ws.id, readable)
    page = None
    if path:
        page = await db.scalar(q.where(BrainPage.path == path))
    if page is None and name:
        key = name.strip().lower()
        page = await db.scalar(
            q.where(
                BrainPage.kind == "wiki",
                (BrainPage.name == key) | (BrainPage.title.ilike(name.strip())),
            ).order_by(BrainPage.path)
        )
    if page is None and not name:
        raise api_error(
            status.HTTP_404_NOT_FOUND, "page_not_found", "There is no page at that path."
        )
    v = await for_person(db, principal.workspace_id, principal.scope)
    out = await graph.neighbourhood(db, v, page, name or "", readable, ws.timezone)
    if page is None and not out["facts_now"] and not out["facts_before"]:
        raise api_error(
            status.HTTP_404_NOT_FOUND,
            "entity_not_found",
            "Nothing in memory is about {name}.",
            name=name,
        )
    return out


@router.get("/brain/entity-graph")
async def entity_graph(
    limit: int = Query(default=graph.MAP_LIMIT, ge=5, le=300),
    q: str | None = Query(default=None, max_length=120),
    around: str | None = Query(default=None, max_length=400),
    principal: Principal = Depends(require("read")),
    db: AsyncSession = Depends(get_db),
) -> dict[str, Any]:
    """P181m: the memory map. Entity pages and the pages linked with them (nodes) and those
    links (edges), only what this person may read, at most `limit` nodes; `q` finds pages by
    title or path (and their neighbours); `around` gives one page and its neighbours, to
    expand the map from a node. Click a node: /api/brain/entity?path=... for its facts."""
    return await graph.entity_graph(
        db,
        principal.workspace_id,
        await _page_where(db, principal),
        limit=limit,
        q=q,
        around=around,
    )


# ---------------------------------------------------------------- episodes and scorecards


def _episode_out(e: BrainEpisode) -> dict[str, Any]:
    return {
        "id": e.id,
        "task_id": e.task_id,
        "agent_id": e.agent_id,
        "title": e.title,
        "goal": e.goal,
        "steps": e.steps,
        "tools": e.tools,
        "outcome": e.outcome,
        "verdict": e.verdict,
        "sent_backs": e.sent_backs,
        "tool_errors": e.tool_errors,
        "retries": e.retries,
        "tokens": e.tokens,
        "cost_usd": float(e.cost_usd) if e.cost_usd is not None else None,
        "seconds": e.seconds,
        "note": e.note,
        "created_at": e.created_at,
        "updated_at": e.updated_at,
    }


@router.get("/brain/episodes")
async def list_episodes(
    agent_id: str,
    limit: int = Query(default=50, ge=1, le=200),
    principal: Principal = Depends(require("office.view")),
    db: AsyncSession = Depends(get_db),
) -> list[dict[str, Any]]:
    agent = await get_agent(db, principal, agent_id)
    rows = (
        await db.scalars(
            select(BrainEpisode)
            .where(
                BrainEpisode.workspace_id == principal.workspace_id,
                BrainEpisode.agent_id == (agent.clone_of or agent.id),
            )
            .order_by(BrainEpisode.created_at.desc())
            .limit(limit)
        )
    ).all()
    return [_episode_out(e) for e in rows]


SERIES = (
    "tasks",
    "acceptance_rate",
    "first_time_rate",
    "send_back_rate",
    "failure_rate",
    "tool_error_rate",
    "retries_per_task",
    "cost_per_task",
    "tokens_per_task",
    "recall_use_rate",
)


def _card_out(agent: Agent, cards: list[AgentScorecard]) -> dict[str, Any]:
    cards = sorted(cards, key=lambda c: c.day)
    last = cards[-1] if cards else None
    return {
        "agent_id": agent.id,
        "agent": agent.name,
        "day": last.day.isoformat() if last else None,
        "metrics": last.metrics if last else None,
        "focus": last.focus if last else [],
        "series": [
            {"day": c.day.isoformat(), **{k: (c.metrics or {}).get(k) for k in SERIES}}
            for c in cards
        ],
    }


async def _cards(
    db: AsyncSession, workspace_id: str, agent_ids: list[str], days: int
) -> dict[str, list[AgentScorecard]]:
    since = datetime.now(UTC).date() - timedelta(days=days)
    rows = (
        await db.scalars(
            select(AgentScorecard).where(
                AgentScorecard.workspace_id == workspace_id,
                AgentScorecard.agent_id.in_(agent_ids or [""]),
                AgentScorecard.day >= since,
            )
        )
    ).all()
    out: dict[str, list[AgentScorecard]] = {}
    for c in rows:
        out.setdefault(c.agent_id, []).append(c)
    return out


@router.get("/brain/scorecards")
async def scorecards(
    days: int = Query(default=30, ge=1, le=180),
    principal: Principal = Depends(require("office.view")),
    db: AsyncSession = Depends(get_db),
) -> list[dict[str, Any]]:
    """Every visible agent's latest scorecard, what to improve, and the trend."""
    agents = await _visible_agents(db, principal)
    cards = await _cards(db, principal.workspace_id, list(agents), days)
    out = [_card_out(agents[aid], cs) for aid, cs in cards.items() if aid in agents]
    return sorted(out, key=lambda c: (-len(c["focus"]), c["agent"]))


@router.get("/agents/{agent_id}/scorecard")
async def agent_scorecard(
    agent_id: str,
    days: int = Query(default=30, ge=1, le=180),
    principal: Principal = Depends(require("read")),
    db: AsyncSession = Depends(get_db),
) -> dict[str, Any]:
    agent = await get_agent(db, principal, agent_id)
    aid = agent.clone_of or agent.id
    cards = await _cards(db, principal.workspace_id, [aid], days)
    return _card_out(agent, cards.get(aid, []))

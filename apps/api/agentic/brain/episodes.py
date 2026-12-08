"""P180m: episodic memory. Each finished task becomes a compact episode, and a new task of the
same kind starts with "last time this worked like this / failed because ...".

An episode is written in the worker when the task finishes (no model call): the goal, the tools
in the order used, the outcome, the person's verdict (accepted, sent back, failed, updated as
review happens), send-backs, tool errors, retries, tokens, cost and time. It is embedded
locally and searched by meaning and keyword among the agent's own episodes.

P181m: agents learn from each other's past tasks. With the "shared_episodes" switch on (the
default), the search also looks at other agents' episodes, by the same walls as facts
(brain/scope.py): only team agents' work is shared (never a private assistant's, a person's
own AI's or their twin's), a private assistant gets none, and an isolated company's work stays
in that company (its agents see no other company's either). A shared episode needs a clear
match by meaning (SHARED_MIN_SIMILARITY), ranks below the agent's own (its score is halved
and, in the block, it comes after them) and is labelled with the agent that did it. Episodes
are redacted when written, so the shared line is the same redacted text.

Accepted episodes that repeat the same way feed the skill reflection (skills/reflect.py): a
pattern that worked three times is worth writing down as a skill.
"""

import re
from collections import Counter
from datetime import UTC, datetime, timedelta
from decimal import Decimal
from typing import Any
from zoneinfo import ZoneInfo

from sqlalchemy import func, or_, select
from sqlalchemy.ext.asyncio import AsyncSession

from ..core.config import settings
from ..core.fence import defuse
from ..core.redact import redact
from ..models import Agent, AgentMessage, BrainEpisode, LLMCall, Task
from . import embed
from .search import RRF_K, Hit, _tsquery

FEEDBACK = "Feedback on your last answer:"  # skills/reflect.FEEDBACK (a send-back)
MAX_STEPS = 16
POOL = 20
PATTERN_SIMILARITY = 0.8
PATTERN_MIN = 2  # earlier accepted episodes done the same way (plus this one = 3)
SHARED_WEIGHT = 0.5  # P181m: another agent's episode counts half as much as the agent's own
SHARED_MAX = 2  # and at most this many of them are offered
SHARED_MIN_SIMILARITY = 0.55  # and it must be clearly the same kind of work, by meaning
_ERROR = re.compile(r"^\s*(error|blocked by policy|failed|could not)\b", re.I)


def _now() -> datetime:
    return datetime.now(UTC)


def owner(agent: Agent) -> str:
    return agent.clone_of or agent.id


def gives(agent: Agent) -> bool:
    """P181m: may this agent's past work teach other agents? Only a team agent's: never a
    private assistant's, a person's own AI's or their twin's (a person's private work)."""
    return not (agent.private or agent.owner_user_id or getattr(agent, "is_twin", False))


def takes(agent: Agent) -> bool:
    """P181m: may this agent learn from other agents' past work? Not a private assistant (its
    owner's conversations are its whole world, both ways)."""
    return not agent.private


def _steps(msgs: list[AgentMessage]) -> tuple[list[str], Counter[str]]:
    seq: list[str] = []
    count: Counter[str] = Counter()
    for m in msgs:
        if m.role != "assistant":
            continue
        for c in m.tool_calls or []:
            name = str((c.get("function") or {}).get("name") or "")
            if not name:
                continue
            count[name] += 1
            if not seq or seq[-1] != name:
                seq.append(name)
    return seq[:MAX_STEPS], count


def _verdict(task: Task) -> str | None:
    return {"done": "accepted", "failed": "failed"}.get(task.status)


async def _spend(db: AsyncSession, task_id: str) -> tuple[int, float | None]:
    tokens, cost = (
        await db.execute(
            select(
                func.coalesce(func.sum(LLMCall.prompt_tokens + LLMCall.completion_tokens), 0),
                func.sum(LLMCall.cost_usd),
            ).where(LLMCall.task_id == task_id, LLMCall.task == "agent.task")
        )
    ).one()
    return int(tokens or 0), (float(cost) if isinstance(cost, Decimal | float | int) else None)


def _short(text: str, n: int) -> str:
    t = re.sub(r"\s+", " ", text or "").strip()
    return t if len(t) <= n else t[: n - 1].rsplit(" ", 1)[0] + "…"


async def record(db: AsyncSession, task: Task) -> BrainEpisode | None:
    """Write (or rewrite, after a rerun) the episode of a finished task. Commits."""
    if task.status not in ("review", "done", "failed") or not task.assignee_agent_id:
        return None
    agent = await db.get(Agent, task.assignee_agent_id)
    if agent is None:
        return None
    msgs = list(
        (
            await db.scalars(
                select(AgentMessage)
                .where(AgentMessage.task_id == task.id)
                .order_by(AgentMessage.id)
            )
        ).all()
    )
    steps, count = _steps(msgs)
    failed_tools: Counter[str] = Counter(
        str(m.name or "?") for m in msgs if m.role == "tool" and _ERROR.match(m.content or "")
    )
    errors = sum(failed_tools.values())
    feedback = [
        (m.content or "")[len(FEEDBACK) :].strip()
        for m in msgs
        if m.role == "user" and (m.content or "").startswith(FEEDBACK)
    ]
    tokens, cost = await _spend(db, task.id)
    seconds = (
        int((task.finished_at - task.started_at).total_seconds())
        if task.finished_at and task.started_at
        else None
    )
    if task.status == "failed":
        note = f"failed: {_short(task.error or '', 300)}"
    elif feedback:
        note = f"sent back: {_short(feedback[-1], 300)}"
    else:
        note = _short(task.result or "", 240)
    goal = _short(redact(task.goal or task.brief or ""), 600)
    ep = await db.scalar(select(BrainEpisode).where(BrainEpisode.task_id == task.id))
    now = _now()
    if ep is None:
        ep = BrainEpisode(
            workspace_id=task.workspace_id,
            branch_id=task.branch_id,
            agent_id=owner(agent),
            task_id=task.id,
            created_at=now,
        )
        db.add(ep)
    ep.title = _short(redact(task.title), 200)
    ep.goal = goal
    ep.steps = steps
    ep.tools = [[k, v, failed_tools.get(k, 0)] for k, v in count.most_common()]
    ep.outcome = task.status
    ep.verdict = _verdict(task) or ep.verdict
    ep.sent_backs = max(ep.sent_backs or 0, len(feedback))
    ep.tool_errors = errors
    ep.retries = max(0, (task.run_count or 1) - 1 - len(feedback)) + (task.goal_tries or 0)
    ep.tokens = tokens
    ep.cost_usd = cost
    ep.seconds = seconds
    ep.note = redact(note)
    ep.updated_at = now
    ep.embedding = await embed.embed_one(f"{ep.title}\n{goal}"[:2000])
    await db.commit()
    return ep


async def set_verdict(db: AsyncSession, task_id: str, outcome: str) -> None:
    """A person accepted the work or sent it back (skills.store.settle). The caller commits."""
    ep = await db.scalar(select(BrainEpisode).where(BrainEpisode.task_id == task_id))
    if ep is None:
        return
    if outcome == "sent_back":
        ep.sent_backs = (ep.sent_backs or 0) + 1
    ep.verdict = outcome
    ep.updated_at = _now()


# ---------------------------------------------------------------- recall


def _minutes(seconds: int | None) -> str:
    if not seconds:
        return ""
    m = max(1, round(seconds / 60))
    return f"{m} min" if m < 120 else f"{round(m / 60)} h"


def line(ep: BrainEpisode, tz: str, by: str | None = None) -> str:
    """One past task for a prompt. `by`: the agent that did it, when it was not this one."""
    when = ep.created_at.astimezone(ZoneInfo(tz)).strftime("%d %b %Y") if ep.created_at else ""
    how = " → ".join(ep.steps[:8]) if ep.steps else "no tools"
    calls = sum(int(t[1]) for t in ep.tools or [])
    size = ", ".join(x for x in (f"{calls} tool calls" if calls else "", _minutes(ep.seconds)) if x)
    who = f", done by {by}" if by else ""
    head = f'- [{ep.id}] "{ep.title}" ({when}{who}): '
    if ep.verdict == "failed" or ep.outcome == "failed":
        body = f"FAILED. {ep.note.removeprefix('failed: ')}. Tried: {how}."
    elif ep.sent_backs:
        times = "once" if ep.sent_backs == 1 else f"{ep.sent_backs} times"
        then = (
            "then accepted"
            if ep.verdict == "accepted"
            else "still waiting"
            if ep.verdict in (None, "sent_back")
            else ep.verdict
        )
        body = f"sent back {times} ({ep.note.removeprefix('sent back: ')}), {then}. Worked: {how}."
    elif ep.verdict == "accepted":
        body = f"accepted first time. Worked like this: {how}" + (f" ({size})." if size else ".")
    else:
        body = f"handed in, not reviewed yet. Done like this: {how}."
    if ep.tool_errors:
        body += f" {ep.tool_errors} tool error(s) on the way."
    return defuse(head + body)


async def _scored(
    db: AsyncSession, base: list[Any], query: str, qvec: list[float] | None
) -> tuple[dict[str, float], list[str], dict[str, float]]:
    """Reciprocal-rank scores of the episodes matching `base`, by keyword and by meaning:
    (score per id, keyword hits, similarity per meaning hit)."""
    kw: list[str] = []
    tsq = _tsquery(query)
    if tsq is not None:
        kw = list(
            (
                await db.scalars(
                    select(BrainEpisode.id)
                    .where(*base, BrainEpisode.tsv.op("@@")(tsq))
                    .order_by(func.ts_rank_cd(BrainEpisode.tsv, tsq).desc())
                    .limit(POOL)
                )
            ).all()
        )
    sims: dict[str, float] = {}
    if qvec is not None:
        dist = BrainEpisode.embedding.cosine_distance(qvec)
        for eid, sim in (
            await db.execute(
                select(BrainEpisode.id, (1 - dist).label("sim"))
                .where(*base, BrainEpisode.embedding.is_not(None))
                .order_by(dist)
                .limit(POOL)
            )
        ).all():
            if float(sim) >= settings.recall_min_similarity:
                sims[eid] = float(sim)
    vec = sorted(sims, key=lambda k: sims[k], reverse=True)
    score: dict[str, float] = {}
    for lst in (kw, vec):
        for rank, key in enumerate(lst):
            score[key] = score.get(key, 0.0) + 1.0 / (RRF_K + rank + 1)
    return score, kw, sims


async def _shared_conds(db: AsyncSession, agent: Agent) -> list[Any] | None:
    """P181m: the other agents' episodes this agent may learn from (brain/scope.py walls), or
    None when it may learn from none."""
    from .scope import for_agent  # late: scope is light, but keep the import local

    if not takes(agent):
        return None
    v = await for_agent(db, agent)
    givers = select(Agent.id).where(
        Agent.workspace_id == agent.workspace_id,
        Agent.id != owner(agent),
        Agent.clone_of.is_(None),
        Agent.private.is_(False),
        Agent.owner_user_id.is_(None),
        Agent.is_twin.is_(False),
    )
    conds: list[Any] = [
        BrainEpisode.workspace_id == agent.workspace_id,
        BrainEpisode.agent_id != owner(agent),
    ]
    if v.branch_ids is not None:
        # Both the agent that did it and the company the work was for must be shared with
        # this agent's company: an isolated company's work never leaves it, and an agent of
        # an isolated company sees no other company's.
        givers = givers.where(Agent.branch_id.in_(sorted(v.branch_ids) or [""]))
        conds.append(
            or_(
                BrainEpisode.branch_id.is_(None),
                BrainEpisode.branch_id.in_(sorted(v.branch_ids) or [""]),
            )
        )
    conds.append(BrainEpisode.agent_id.in_(givers))
    return conds


async def search(
    db: AsyncSession,
    agent: Agent,
    query: str,
    qvec: list[float] | None,
    limit: int = 3,
    exclude_task_id: str | None = None,
    *,
    shared: bool = False,
) -> list[tuple[BrainEpisode, Hit]]:
    """The agent's own past episodes closest to this request (a few more than `limit`, so the
    usage ranking can choose). P181m `shared`: then up to SHARED_MAX of other agents' that
    the scope allows, ranked below (meta "shared", "agent_name")."""
    if limit <= 0:
        return []
    base = [BrainEpisode.workspace_id == agent.workspace_id, BrainEpisode.agent_id == owner(agent)]
    if exclude_task_id:
        base.append(BrainEpisode.task_id != exclude_task_id)
    score, kw, sims = await _scored(db, base, query, qvec)
    others: dict[str, float] = {}
    other_kw: list[str] = []
    other_sims: dict[str, float] = {}
    if shared:
        conds = await _shared_conds(db, agent)
        if conds is not None:
            if exclude_task_id:
                conds.append(BrainEpisode.task_id != exclude_task_id)
            others, other_kw, other_sims = await _scored(db, conds, query, qvec)
            # Another agent's work must match by meaning when meaning search works: a shared
            # word alone is not enough to put someone else's task in this one's prompt.
            if qvec is not None:
                others = {
                    k: v
                    for k, v in others.items()
                    if other_sims.get(k, 0.0) >= SHARED_MIN_SIMILARITY
                }
            top = sorted(others, key=lambda k: others[k], reverse=True)[:SHARED_MAX]
            others = {k: others[k] * SHARED_WEIGHT for k in top}
    if not score and not others:
        return []
    ids = list(score) + [k for k in others if k not in score]
    eps = {
        e.id: e
        for e in (await db.scalars(select(BrainEpisode).where(BrainEpisode.id.in_(ids)))).all()
    }
    names: dict[str, str] = {}
    if others:
        names = dict(
            (
                await db.execute(
                    select(Agent.id, Agent.name).where(
                        Agent.id.in_({eps[k].agent_id for k in others if k in eps} or {""})
                    )
                )
            ).all()
        )

    def hit(e: BrainEpisode, s: float, kws: list[str], sm: dict[str, float]) -> Hit:
        meta: dict[str, Any] = {
            "steps": list(e.steps or []),
            "verdict": e.verdict,
            "outcome": e.outcome,
            "task_id": e.task_id,
            "similarity": round(sm.get(e.id, 0.0), 3),
        }
        if e.agent_id != owner(agent):
            meta.update(shared=True, agent_id=e.agent_id, agent_name=names.get(e.agent_id))
        return Hit(
            "episode",
            e.id,
            e.title,
            e.note,
            round(s, 5),
            (["keyword"] if e.id in kws else []) + (["meaning"] if e.id in sm else []),
            when=e.created_at,
            meta=meta,
        )

    hits = []
    for eid, s in score.items():
        e = eps.get(eid)
        if e is None:
            continue
        # A meaning match alone with one shared word is weak; keyword-only hits need meaning
        # too when vectors exist (the same rule as facts: P56).
        if qvec is not None and eid not in sims:
            s *= 0.4
        hits.append((e, hit(e, s, kw, sims)))
    hits.sort(key=lambda t: t[1].score, reverse=True)
    own = hits[: limit + 3]
    shared_hits = sorted(
        ((eps[k], hit(eps[k], s, other_kw, other_sims)) for k, s in others.items() if k in eps),
        key=lambda t: t[1].score,
        reverse=True,
    )
    return own + shared_hits


def own_first(hits: list[Hit]) -> list[Hit]:
    """P181m: the agent's own past tasks before other agents' (stable otherwise)."""
    return sorted(hits, key=lambda h: bool(h.meta.get("shared")))


def by_of(h: Hit) -> str | None:
    """The agent that did a shared episode (for its line), or None for the agent's own."""
    if not h.meta.get("shared"):
        return None
    return str(h.meta.get("agent_name") or "another agent")


async def pattern(db: AsyncSession, task: Task) -> str | None:
    """P180m for skills/reflect: this accepted work was done the same way as earlier accepted
    episodes of the same kind. A short reason, or None."""
    ep = await db.scalar(select(BrainEpisode).where(BrainEpisode.task_id == task.id))
    if ep is None or ep.embedding is None or len(ep.steps or []) < 2:
        return None
    if ep.verdict not in ("accepted", None) or ep.outcome == "failed":
        return None
    dist = BrainEpisode.embedding.cosine_distance(ep.embedding)
    rows = (
        await db.execute(
            select(BrainEpisode, (1 - dist).label("sim"))
            .where(
                BrainEpisode.workspace_id == ep.workspace_id,
                BrainEpisode.agent_id == ep.agent_id,
                BrainEpisode.id != ep.id,
                BrainEpisode.verdict == "accepted",
                BrainEpisode.embedding.is_not(None),
            )
            .order_by(dist)
            .limit(10)
        )
    ).all()
    mine = set(ep.steps)
    alike = [
        e
        for e, sim in rows
        if float(sim) >= PATTERN_SIMILARITY
        and e.steps
        and len(mine & set(e.steps)) / len(mine | set(e.steps)) >= 0.6
    ]
    if len(alike) < PATTERN_MIN:
        return None
    return (
        f"this kind of work was accepted {len(alike) + 1} times done the same way "
        f"({' → '.join(ep.steps[:8])})"
    )


async def backfill(db: AsyncSession, days: int = 90, limit: int = 5000) -> int:
    """Episodes for tasks finished in the last `days` that have none yet (after the deploy
    of P180m: `python -m agentic.admin memory-backfill`). No model call. Returns how many."""
    since = _now() - timedelta(days=days)
    have = select(BrainEpisode.task_id)
    ids = (
        await db.scalars(
            select(Task.id)
            .where(
                Task.status.in_(("review", "done", "failed")),
                Task.assignee_agent_id.is_not(None),
                Task.finished_at >= since,
                Task.id.not_in(have),
            )
            .order_by(Task.finished_at)
            .limit(limit)
        )
    ).all()
    made = 0
    for tid in ids:
        task = await db.get(Task, tid)
        if task is not None and await record(db, task) is not None:
            made += 1
    return made


def stats_line(eps: list[BrainEpisode]) -> dict[str, Any]:
    """Counts over a list of episodes (scorecards and the API)."""
    n = len(eps)
    judged = [e for e in eps if e.verdict in ("accepted", "sent_back", "failed")]
    accepted = sum(1 for e in judged if e.verdict == "accepted")
    first_time = sum(1 for e in judged if e.verdict == "accepted" and not e.sent_backs)
    return {
        "tasks": n,
        "judged": len(judged),
        "accepted": accepted,
        "accepted_first_time": first_time,
        "sent_back": sum(1 for e in eps if e.sent_backs),
        "failed": sum(1 for e in eps if e.verdict == "failed" or e.outcome == "failed"),
        "tool_errors": sum(e.tool_errors or 0 for e in eps),
        "tool_calls": sum(sum(int(t[1]) for t in e.tools or []) for e in eps),
        "retries": sum(e.retries or 0 for e in eps),
        "tokens": sum(e.tokens or 0 for e in eps),
        "cost_usd": round(sum(float(e.cost_usd or 0) for e in eps), 4),
        "seconds": sum(e.seconds or 0 for e in eps),
    }

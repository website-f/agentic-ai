"""P180m: measured self-improvement. The dream writes each agent's scorecard for the day and
names what to improve, and the learning machinery acts on it.

Numbers (the last WINDOW days, and the WINDOW days before them for the trend), from the
agent's task episodes (brain/episodes.py) and recall log (brain/feedback.py):
acceptance rate, accepted first time, send-back rate, failure rate, tool errors per call (and
which tools), retries per task, tokens, cost and minutes per task, and how much of the memory
recalled for it was used.

What to improve (`focus`), by fixed rules, worst first:
- send_backs: people send a lot back. The agent reflects after every REFLECT_SOON tasks
  instead of every 8 (skills/reflect.py), so their corrections reach its skills sooner.
- skill: one skill keeps ending in send-backs or failures for this agent. The nightly
  optimizer (skills/optimize.py nightly_pick) takes that skill first.
- failures, tool_errors: the most common reasons and the tools that fail, for people to see.
- memory: memory recalled for it is rarely used (the dream already demotes unused facts).
- cost: cost per task rose by half or more against the window before.
"""

from collections import Counter, defaultdict
from datetime import UTC, date, datetime, time, timedelta
from typing import Any
from zoneinfo import ZoneInfo

from sqlalchemy import select
from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.ext.asyncio import AsyncSession

from ..models import (
    Agent,
    AgentScorecard,
    BrainEpisode,
    BrainRecallLog,
    Skill,
    SkillUse,
    Workspace,
)
from .episodes import stats_line
from .switches import on

WINDOW = 7
REFLECT_SOON = 3
SEND_BACK_HIGH = 0.3
FAIL_HIGH = 0.25
TOOL_ERROR_HIGH = 0.2
MEMORY_LOW = 0.15
COST_RISE = 1.5
MIN_JUDGED = 3
MIN_CALLS = 10
MIN_ITEMS = 20


def _rate(a: float, b: float) -> float | None:
    return round(a / b, 3) if b else None


def _bounds(day: date, tz: str, days: int, back: int = 0) -> tuple[datetime, datetime]:
    z = ZoneInfo(tz)
    end = datetime.combine(day - timedelta(days=back * days) + timedelta(days=1), time(), z)
    return end - timedelta(days=days), end


def measure(eps: list[BrainEpisode], recalls: list[tuple[Any, Any]]) -> dict[str, Any]:
    s = stats_line(eps)
    n = s["tasks"]
    m: dict[str, Any] = dict(s)
    m["acceptance_rate"] = _rate(s["accepted"], s["judged"])
    m["first_time_rate"] = _rate(s["accepted_first_time"], s["judged"])
    m["send_back_rate"] = _rate(s["sent_back"], n)
    m["failure_rate"] = _rate(s["failed"], n)
    m["tool_error_rate"] = _rate(s["tool_errors"], s["tool_calls"])
    m["retries_per_task"] = _rate(s["retries"], n)
    m["tokens_per_task"] = round(s["tokens"] / n) if n else None
    m["cost_per_task"] = round(s["cost_usd"] / n, 5) if n else None
    m["minutes_per_task"] = round(s["seconds"] / 60 / n, 1) if n else None
    items = sum(len([i for i in it or [] if i.get("kind") != "lesson"]) for it, _ in recalls)
    used = sum(len(u or []) for _, u in recalls)
    m["recall"] = {"recalls": len(recalls), "items": items, "used": used}
    m["recall_use_rate"] = _rate(used, items)
    tool_err: Counter[str] = Counter()
    for e in eps:
        for t in e.tools or []:
            if len(t) >= 3 and int(t[2] or 0):
                tool_err[str(t[0])] += int(t[2])
    m["failing_tools"] = [[k, v] for k, v in tool_err.most_common(5)]
    m["failure_notes"] = [
        e.note.removeprefix("failed: ")[:160]
        for e in eps
        if (e.verdict == "failed" or e.outcome == "failed") and e.note
    ][:3]
    m["send_back_notes"] = [
        e.note.removeprefix("sent back: ")[:160]
        for e in eps
        if e.sent_backs and e.note.startswith("sent back")
    ][:3]
    return m


def trend(now: dict[str, Any], before: dict[str, Any]) -> dict[str, float]:
    out: dict[str, float] = {}
    for k in (
        "acceptance_rate",
        "first_time_rate",
        "send_back_rate",
        "failure_rate",
        "tool_error_rate",
        "cost_per_task",
        "tokens_per_task",
        "recall_use_rate",
    ):
        a, b = now.get(k), before.get(k)
        if isinstance(a, int | float) and isinstance(b, int | float):
            out[k] = round(float(a) - float(b), 4)
    return out


def focus(m: dict[str, Any], before: dict[str, Any], skill: dict[str, Any] | None) -> list[dict]:
    out: list[dict[str, Any]] = []
    judged = m.get("judged") or 0
    if (m.get("send_back_rate") or 0) >= SEND_BACK_HIGH and judged >= MIN_JUDGED:
        out.append(
            {
                "area": "send_backs",
                "score": m["send_back_rate"],
                "why": f"{m['sent_back']} of {m['tasks']} tasks were sent back",
                "action": f"reflects after every {REFLECT_SOON} tasks until this improves",
                "examples": m.get("send_back_notes") or [],
            }
        )
    if skill is not None:
        out.append(
            {
                "area": "skill",
                "score": 1 - (skill["success_rate"] or 0),
                "skill_id": skill["id"],
                "skill": skill["name"],
                "why": f"{skill['name']} ended well in {skill['good']} of {skill['uses']} uses",
                "action": "the nightly optimizer takes this skill first",
            }
        )
    if (m.get("failure_rate") or 0) >= FAIL_HIGH and (m.get("tasks") or 0) >= MIN_JUDGED:
        out.append(
            {
                "area": "failures",
                "score": m["failure_rate"],
                "why": f"{m['failed']} of {m['tasks']} tasks failed",
                "examples": m.get("failure_notes") or [],
            }
        )
    if (m.get("tool_error_rate") or 0) >= TOOL_ERROR_HIGH and m.get("tool_calls", 0) >= MIN_CALLS:
        out.append(
            {
                "area": "tool_errors",
                "score": m["tool_error_rate"],
                "why": f"{m['tool_errors']} of {m['tool_calls']} tool calls failed",
                "tools": m.get("failing_tools") or [],
            }
        )
    rec = m.get("recall") or {}
    if rec.get("items", 0) >= MIN_ITEMS and (m.get("recall_use_rate") or 0) < MEMORY_LOW:
        out.append(
            {
                "area": "memory",
                "score": 1 - (m.get("recall_use_rate") or 0),
                "why": f"only {rec.get('used', 0)} of {rec.get('items', 0)} recalled items "
                "were used",
                "action": "unused facts lose rank and confidence at night",
            }
        )
    a, b = m.get("cost_per_task"), before.get("cost_per_task")
    if a and b and a >= b * COST_RISE and (m.get("tasks") or 0) >= MIN_JUDGED:
        out.append(
            {
                "area": "cost",
                "score": round(a / b - 1, 3),
                "why": f"cost per task went from ${b:.4f} to ${a:.4f}",
            }
        )
    out.sort(key=lambda f: -float(f.get("score") or 0))
    return out


async def _weak_skill(
    db: AsyncSession, agent_ids: list[str], start: datetime, end: datetime
) -> dict[str, Any] | None:
    rows = (
        await db.execute(
            select(SkillUse.skill_id, SkillUse.outcome).where(
                SkillUse.agent_id.in_(agent_ids),
                SkillUse.created_at >= start,
                SkillUse.created_at < end,
                SkillUse.outcome.in_(("accepted", "sent_back", "failed")),
            )
        )
    ).all()
    tally: dict[str, Counter[str]] = defaultdict(Counter)
    for sid, outcome in rows:
        tally[sid][outcome] += 1
    worst: tuple[float, str, Counter[str]] | None = None
    for sid, c in tally.items():
        uses = sum(c.values())
        bad = c["sent_back"] + c["failed"]
        if uses < MIN_JUDGED or bad < 2:
            continue
        rate = c["accepted"] / uses
        if rate < 0.6 and (worst is None or rate < worst[0]):
            worst = (rate, sid, c)
    if worst is None:
        return None
    sk = await db.get(Skill, worst[1])
    if sk is None or sk.status != "active":
        return None
    return {
        "id": sk.id,
        "name": sk.name,
        "uses": sum(worst[2].values()),
        "good": worst[2]["accepted"],
        "success_rate": round(worst[0], 3),
    }


async def write(db: AsyncSession, ws: Workspace, day: date) -> list[dict[str, Any]]:
    """The dream's step: one scorecard per agent with work in the last two windows. Returns
    the diary's change records. Commits."""
    if not on(ws.settings, "scorecard"):
        return []
    start, end = _bounds(day, ws.timezone, WINDOW)
    pstart, pend = _bounds(day, ws.timezone, WINDOW, back=1)
    agents = (
        await db.scalars(select(Agent).where(Agent.workspace_id == ws.id, Agent.clone_of.is_(None)))
    ).all()
    clones: dict[str, list[str]] = defaultdict(list)
    for cid, orig in (
        await db.execute(
            select(Agent.id, Agent.clone_of).where(
                Agent.workspace_id == ws.id, Agent.clone_of.is_not(None)
            )
        )
    ).all():
        clones[orig].append(cid)
    eps = (
        await db.scalars(
            select(BrainEpisode).where(
                BrainEpisode.workspace_id == ws.id,
                BrainEpisode.created_at >= pstart,
                BrainEpisode.created_at < end,
            )
        )
    ).all()
    logs = (
        await db.execute(
            select(
                BrainRecallLog.agent_id,
                BrainRecallLog.created_at,
                BrainRecallLog.items,
                BrainRecallLog.used,
            ).where(
                BrainRecallLog.workspace_id == ws.id,
                BrainRecallLog.created_at >= pstart,
                BrainRecallLog.created_at < end,
                BrainRecallLog.settled_at.is_not(None),
            )
        )
    ).all()
    changes: list[dict[str, Any]] = []
    now = datetime.now(UTC)
    for a in agents:
        ids = [a.id, *clones.get(a.id, [])]
        mine = [e for e in eps if e.agent_id == a.id]
        cur = [e for e in mine if e.created_at >= start]
        prev = [e for e in mine if e.created_at < start]
        rl = [(it, u) for aid, ts, it, u in logs if aid in ids]
        cur_rl = [(it, u) for aid, ts, it, u in logs if aid in ids and ts >= start]
        prev_rl = [(it, u) for aid, ts, it, u in logs if aid in ids and ts < start]
        if not mine and not rl:
            continue
        m_now, m_before = measure(cur, cur_rl), measure(prev, prev_rl)
        weak = await _weak_skill(db, ids, start, end)
        m_now["trend"] = trend(m_now, m_before)
        m_now["before"] = {
            k: m_before.get(k)
            for k in ("tasks", "acceptance_rate", "send_back_rate", "cost_per_task")
        }
        m_now["window_days"] = WINDOW
        f = focus(m_now, m_before, weak)
        await db.execute(
            insert(AgentScorecard)
            .values(
                workspace_id=ws.id,
                agent_id=a.id,
                day=day,
                metrics=m_now,
                focus=f,
                created_at=now,
            )
            .on_conflict_do_update(
                constraint="uq_agent_scorecards_agent_day",
                set_={"metrics": m_now, "focus": f, "created_at": now},
            )
        )
        if f:
            changes.append(
                {
                    "kind": "scorecard",
                    "agent_id": a.id,
                    "agent": a.name,
                    "focus": [x["area"] for x in f],
                    "why": f[0]["why"],
                    "undone": False,
                }
            )
    await db.commit()
    return changes


async def latest(db: AsyncSession, agent_id: str) -> AgentScorecard | None:
    return await db.scalar(
        select(AgentScorecard)
        .where(AgentScorecard.agent_id == agent_id)
        .order_by(AgentScorecard.day.desc())
        .limit(1)
    )


async def reflect_cadence(db: AsyncSession, agent: Agent, default: int) -> int:
    """How many finished tasks between reflections: sooner while people send much back."""
    ws = await db.get(Workspace, agent.workspace_id)
    if ws is None or not on(ws.settings, "scorecard"):
        return default
    card = await latest(db, agent.clone_of or agent.id)
    if card is None or (datetime.now(UTC).date() - card.day).days > WINDOW:
        return default
    if any(f.get("area") == "send_backs" for f in card.focus or []):
        return min(default, REFLECT_SOON)
    return default


async def skills_to_improve(db: AsyncSession, ws: Workspace, since_days: int = 2) -> list[str]:
    """Skill ids that recent scorecards named, worst first (for the nightly optimizer)."""
    if not on(ws.settings, "scorecard"):
        return []
    since = datetime.now(UTC).date() - timedelta(days=since_days)
    cards = (
        await db.scalars(
            select(AgentScorecard).where(
                AgentScorecard.workspace_id == ws.id, AgentScorecard.day >= since
            )
        )
    ).all()
    picks: list[tuple[float, str]] = []
    for c in cards:
        for f in c.focus or []:
            if f.get("area") == "skill" and f.get("skill_id"):
                picks.append((float(f.get("score") or 0), str(f["skill_id"])))
    picks.sort(reverse=True)
    return list(dict.fromkeys(sid for _, sid in picks))

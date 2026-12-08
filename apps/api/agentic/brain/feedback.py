"""P180m: the recall feedback loop. What was recalled, what of it was used, and ranking by both.

1. Every automatic recall is logged (brain_recall_log) with its route and items.
2. When the work is done (a task finishes, a chat reply is learned from, or at the latest the
   nightly dream), each item is checked against what the agent actually did: cited (its page
   path, [[name]] or id), opened (read_page on it), quoted (five words in a row), or acted on
   (most of its distinctive words or all of its numbers in the answer or in the tool calls).
   No model is asked; it is plain text matching.
3. brain_item_usage keeps, per item, recalls and uses that fade with a 30-day half-life.
   Ranking multiplies an item's score by 0.85 (recalled often, never used) to 1.15 (nearly
   always used); a new item sits at 1.0 (a prior of one use in two recalls).
4. The dream demotes facts recalled at least DEMOTE_RECALLS times (decayed) and used under
   DEMOTE_RATE of them: their confidence drops a step (undoable in the dream diary). Lessons
   people taught are never demoted (P92: what a person taught stands).
"""

import math
import re
from collections.abc import Iterable
from datetime import UTC, datetime, timedelta
from typing import Any

from sqlalchemy import and_, or_, select
from sqlalchemy.ext.asyncio import AsyncSession

from ..models import (
    AgentMessage,
    BrainFact,
    BrainItemUsage,
    BrainRecallLog,
    Task,
)
from .search import STOP, Hit

HALF_LIFE_DAYS = 30.0
PRIOR_USES = 1.0
PRIOR_RECALLS = 2.0
LOW, HIGH = 0.85, 1.15
DEMOTE_RECALLS = 6.0
DEMOTE_RATE = 0.1
DEMOTE_STEP = 0.1
DEMOTE_FLOOR = 0.3
QUOTE_WORDS = 5
SETTLE_AFTER = timedelta(minutes=10)  # the dream settles chat turns older than this
GIVE_UP_AFTER = timedelta(days=7)  # ... and a task's recalls once it finished (or a week on)
FINISHED = frozenset({"review", "done", "failed", "cancelled"})
EVIDENCE_CHARS = 60_000

_WORD = re.compile(r"\w+", re.UNICODE)
_NUM = re.compile(r"\d+(?:[.,]\d+)*")


def _now() -> datetime:
    return datetime.now(UTC)


def decay(value: float, since: datetime | None, now: datetime) -> float:
    if since is None or value == 0:
        return value
    days = max(0.0, (now - since).total_seconds() / 86400)
    return value * math.pow(0.5, days / HALF_LIFE_DAYS)


def rate(u: BrainItemUsage | None, now: datetime | None = None) -> float:
    """The smoothed share of recalls that were used, decayed to now."""
    if u is None:
        return PRIOR_USES / PRIOR_RECALLS
    now = now or _now()
    recalls = decay(u.recalls, u.updated_at, now)
    uses = decay(u.uses, u.updated_at, now)
    return (uses + PRIOR_USES) / (recalls + PRIOR_RECALLS)


def multiplier(u: BrainItemUsage | None, now: datetime | None = None) -> float:
    """0.85 .. 1.15; 1.0 for an item never recalled."""
    r = rate(u, now)
    return LOW + (HIGH - LOW) * min(1.0, max(0.0, r))


async def usage_of(
    db: AsyncSession, workspace_id: str, keys: Iterable[tuple[str, str]]
) -> dict[tuple[str, str], BrainItemUsage]:
    keys = list(dict.fromkeys(keys))
    if not keys:
        return {}
    by_kind: dict[str, list[str]] = {}
    for kind, item_id in keys:
        by_kind.setdefault(kind, []).append(item_id)
    conds = [
        and_(BrainItemUsage.kind == kind, BrainItemUsage.item_id.in_(ids))
        for kind, ids in by_kind.items()
    ]
    rows = (
        await db.scalars(
            select(BrainItemUsage).where(BrainItemUsage.workspace_id == workspace_id, or_(*conds))
        )
    ).all()
    return {(u.kind, u.item_id): u for u in rows}


async def rerank(db: AsyncSession, workspace_id: str, hits: list[Hit], limit: int) -> list[Hit]:
    """Hits of one kind, re-scored by their usage and cut to `limit`. Stable: equal scores
    keep the search's order."""
    if not hits:
        return hits
    usage = await usage_of(db, workspace_id, ((h.kind, h.id) for h in hits))
    now = _now()
    scored = []
    for i, h in enumerate(hits):
        m = multiplier(usage.get((h.kind, h.id)), now)
        h.meta = {**h.meta, "usage": round(m, 3)}
        scored.append((h.score * m, -i, h))
    scored.sort(key=lambda t: (t[0], t[1]), reverse=True)
    return [h for _, _, h in scored[:limit]]


def item(kind: str, h: Hit) -> dict[str, Any]:
    d: dict[str, Any] = {"kind": kind, "id": h.id, "text": (h.title or "")[:300]}
    if h.path:
        d["path"] = h.path
    if kind == "page":
        d["snippet"] = (h.snippet or "")[:400]
    if kind == "episode":
        d["steps"] = list(h.meta.get("steps") or [])[:16]
        if h.meta.get("shared"):  # P181m: another agent's past task
            d["by"] = h.meta.get("agent_id")
    return d


async def log_recall(
    db: AsyncSession,
    *,
    workspace_id: str,
    agent_id: str | None,
    task_id: str | None,
    session_id: str | None,
    route: dict[str, Any],
    items: list[dict[str, Any]],
    took_ms: int,
) -> BrainRecallLog:
    """The caller commits."""
    row = BrainRecallLog(
        workspace_id=workspace_id,
        agent_id=agent_id,
        task_id=task_id,
        session_id=session_id,
        mode=str(route.get("mode") or "chat")[:8],
        intent=str(route.get("intent") or "general")[:24],
        route=route,
        items=items,
        took_ms=took_ms,
        created_at=_now(),
    )
    db.add(row)
    return row


# ---------------------------------------------------------------- was it used?


def _words(text: str) -> list[str]:
    return [w for w in _WORD.findall(text.lower()) if len(w) > 2 and w not in STOP]


def distinctive(text: str) -> set[str]:
    """The words of an item that would show it was used: no stop words, no short words."""
    return set(_words(text))


def _quoted(text: str, evidence: str) -> bool:
    words = _WORD.findall(text.lower())
    if len(words) < QUOTE_WORDS:
        return False
    for i in range(len(words) - QUOTE_WORDS + 1):
        if " ".join(words[i : i + QUOTE_WORDS]) in evidence:
            return True
    return False


def was_used(it: dict[str, Any], ev: "Evidence") -> bool:
    kind, text = it.get("kind"), str(it.get("text") or "")
    if it.get("id") and str(it["id"]) in ev.raw:
        return True  # cited by id
    if kind == "page":
        path = str(it.get("path") or "")
        name = path.rsplit("/", 1)[-1].removesuffix(".md").lower()
        if path and (path.lower() in ev.low or any(path.lower() in o for o in ev.opened)):
            return True
        if name and f"[[{name}" in ev.low:
            return True
        text = f"{text} {it.get('snippet') or ''}"
    if kind == "episode":
        steps = [s for s in it.get("steps") or [] if s]
        if steps and ev.tools:
            same = len(set(steps) & ev.tools) / len(set(steps))
            if same >= 0.6 and len(set(steps)) >= 2:
                return True  # it did the work the way that worked before
    nums = [n for n in _NUM.findall(text) if len(n.replace(",", "").replace(".", "")) >= 2]
    if nums and kind != "episode" and all(n in ev.raw for n in nums):
        # every figure of the item made it into the answer, with its words around it
        if len(distinctive(text) & ev.words) >= 2:
            return True
    if _quoted(text, ev.flat):
        return True
    want = distinctive(text)
    if len(want) >= 3:
        share = len(want & ev.words) / len(want)
        return share >= (0.6 if kind == "fact" else 0.5)
    return False


class Evidence:
    """What the agent said and did after the recall: its answers, tool calls and arguments."""

    def __init__(self, texts: list[str], tools: set[str], opened: set[str]):
        self.raw = "\n".join(texts)[-EVIDENCE_CHARS:]
        self.low = self.raw.lower()
        self.flat = " ".join(_WORD.findall(self.low))
        self.words = set(_words(self.raw))
        self.tools = tools
        self.opened = {o.lower() for o in opened}


def evidence_of(msgs: list[AgentMessage], result: str | None = None) -> Evidence:
    texts: list[str] = []
    tools: set[str] = set()
    opened: set[str] = set()
    for m in msgs:
        if m.role == "assistant":
            if m.content:
                texts.append(m.content)
            for c in m.tool_calls or []:
                fn = c.get("function") or {}
                name = str(fn.get("name") or "")
                if name:
                    tools.add(name)
                args = fn.get("arguments")
                args = args if isinstance(args, str) else str(args or "")
                texts.append(args)
                if name == "read_page":
                    opened.add(args)
    if result:
        texts.append(result)
    return Evidence(texts, tools, opened)


async def _bump(
    db: AsyncSession, workspace_id: str, kind: str, item_id: str, used: bool, now: datetime
) -> None:
    u = await db.get(BrainItemUsage, (workspace_id, kind, item_id))
    if u is None:
        u = BrainItemUsage(
            workspace_id=workspace_id,
            kind=kind,
            item_id=item_id,
            recalls=0.0,
            uses=0.0,
            recalled_total=0,
            used_total=0,
            updated_at=now,
        )
        db.add(u)
    u.recalls = decay(u.recalls, u.updated_at, now) + 1.0
    u.uses = decay(u.uses, u.updated_at, now) + (1.0 if used else 0.0)
    u.recalled_total += 1
    u.last_recalled_at = now
    if used:
        u.used_total += 1
        u.last_used_at = now
    u.updated_at = now


async def settle_log(db: AsyncSession, row: BrainRecallLog, ev: Evidence) -> list[str]:
    """Mark which of this recall's items were used and update their scores. The caller
    commits."""
    now = _now()
    used: list[str] = []
    seen: set[str] = set()
    for it in row.items or []:
        kind, item_id = str(it.get("kind") or ""), str(it.get("id") or "")
        if kind not in ("fact", "page", "episode") or not item_id:
            continue
        key = f"{kind}:{item_id}"
        if key in seen:
            continue
        seen.add(key)
        hit = was_used(it, ev)
        if hit:
            used.append(key)
        await db.flush()
        await _bump(db, row.workspace_id, kind, item_id, hit, now)
    row.used = used
    row.settled_at = now
    return used


async def settle_task(db: AsyncSession, task: Task) -> int:
    """After a task finished: settle every recall of it not settled yet. Commits."""
    rows = (
        await db.scalars(
            select(BrainRecallLog)
            .where(BrainRecallLog.task_id == task.id, BrainRecallLog.settled_at.is_(None))
            .order_by(BrainRecallLog.id)
        )
    ).all()
    if not rows:
        return 0
    msgs = list(
        (
            await db.scalars(
                select(AgentMessage)
                .where(AgentMessage.task_id == task.id)
                .order_by(AgentMessage.id)
            )
        ).all()
    )
    ev = evidence_of(msgs, task.result)
    for row in rows:
        await settle_log(db, row, ev)
    await db.commit()
    return len(rows)


async def settle_session(db: AsyncSession, session_id: str, upto_message_id: int | None) -> int:
    """After a chat reply: settle the session's open recalls against the agent's messages
    since each recall (up to the reply). Commits."""
    rows = (
        await db.scalars(
            select(BrainRecallLog)
            .where(BrainRecallLog.session_id == session_id, BrainRecallLog.settled_at.is_(None))
            .order_by(BrainRecallLog.id)
        )
    ).all()
    if not rows:
        return 0
    q = select(AgentMessage).where(
        AgentMessage.session_id == session_id,
        AgentMessage.created_at >= rows[0].created_at - timedelta(seconds=5),
    )
    if upto_message_id is not None:
        q = q.where(AgentMessage.id <= upto_message_id)
    msgs = list((await db.scalars(q.order_by(AgentMessage.id))).all())
    for row in rows:
        after = [m for m in msgs if m.created_at >= row.created_at - timedelta(seconds=5)]
        await settle_log(db, row, evidence_of(after))
    await db.commit()
    return len(rows)


async def settle_stale(db: AsyncSession, workspace_id: str, limit: int = 2000) -> int:
    """The dream: settle what work-end hooks missed (chat turns never learned from, tasks
    stopped without learning). Commits."""
    cutoff = _now() - SETTLE_AFTER
    rows = (
        await db.scalars(
            select(BrainRecallLog)
            .where(
                BrainRecallLog.workspace_id == workspace_id,
                BrainRecallLog.settled_at.is_(None),
                BrainRecallLog.created_at < cutoff,
            )
            .order_by(BrainRecallLog.id)
            .limit(limit)
        )
    ).all()
    done = 0
    sessions: set[str] = set()
    give_up = _now() - GIVE_UP_AFTER
    for row in rows:
        if row.task_id:
            task = await db.get(Task, row.task_id)
            if task is None:
                row.settled_at, row.used = _now(), []
                continue
            if task.status not in FINISHED and row.created_at > give_up:
                continue  # still at work: settled when it finishes
            done += await settle_task(db, task)
        elif row.session_id and row.session_id not in sessions:
            sessions.add(row.session_id)
            done += await settle_session(db, row.session_id, None)
        elif not row.session_id:
            row.settled_at, row.used = _now(), []
    await db.commit()
    return done


# ---------------------------------------------------------------- the dream


async def demote(db: AsyncSession, workspace_id: str) -> list[dict[str, Any]]:
    """Facts recalled often and (nearly) never used lose a step of confidence. Returns the
    dream's change records (undoable). The caller commits."""
    now = _now()
    rows = (
        await db.scalars(
            select(BrainItemUsage).where(
                BrainItemUsage.workspace_id == workspace_id,
                BrainItemUsage.kind == "fact",
                BrainItemUsage.recalls >= DEMOTE_RECALLS,
            )
        )
    ).all()
    changes: list[dict[str, Any]] = []
    for u in rows:
        recalls = decay(u.recalls, u.updated_at, now)
        if recalls < DEMOTE_RECALLS or decay(u.uses, u.updated_at, now) / recalls >= DEMOTE_RATE:
            continue
        f = await db.get(BrainFact, u.item_id)
        if f is None or f.valid_to is not None or f.source_kind == "lesson":
            continue
        if f.confidence <= DEMOTE_FLOOR:
            continue
        before = f.confidence
        f.confidence = max(DEMOTE_FLOOR, round(f.confidence - DEMOTE_STEP, 3))
        changes.append(
            {
                "kind": "demote",
                "fact": f.id,
                "text": f.text,
                "before": before,
                "after": f.confidence,
                "recalls": round(recalls, 1),
                "used": u.used_total,
                "undone": False,
            }
        )
    return changes


async def undo_demote(db: AsyncSession, change: dict[str, Any]) -> None:
    f = await db.get(BrainFact, change.get("fact"))
    if f is not None and abs(f.confidence - float(change.get("after") or 0)) < 1e-6:
        f.confidence = float(change.get("before") or f.confidence)


async def summary(db: AsyncSession, workspace_id: str, since: datetime) -> dict[str, Any]:
    """Recall numbers since `since`: recalls settled, items recalled, items used, per intent."""
    rows = (
        await db.execute(
            select(BrainRecallLog.intent, BrainRecallLog.items, BrainRecallLog.used).where(
                BrainRecallLog.workspace_id == workspace_id,
                BrainRecallLog.created_at >= since,
                BrainRecallLog.settled_at.is_not(None),
            )
        )
    ).all()
    out: dict[str, Any] = {"recalls": len(rows), "items": 0, "used": 0, "by_intent": {}}
    for intent, items, used in rows:
        n = len([i for i in items or [] if i.get("kind") in ("fact", "page", "episode")])
        k = len(used or [])
        out["items"] += n
        out["used"] += k
        b = out["by_intent"].setdefault(intent, {"recalls": 0, "items": 0, "used": 0})
        b["recalls"] += 1
        b["items"] += n
        b["used"] += k
    out["use_rate"] = round(out["used"] / out["items"], 3) if out["items"] else None
    return out

"""P181m: a scorecard's weak spots become lesson drafts and skill repairs, from the real work.

The dream's scorecard (brain/scorecard.py) names what an agent should improve: people send a
lot back, tasks fail, tools keep erroring, or one skill keeps ending badly. Every night, after
the scorecards, this step reads the actual sent-back and failed episodes behind those areas
(brain/episodes.py: the person's last feedback, the failure, the tools that errored and their
error lines) and asks the cheap model group ("fast", then "local", like lessons.py) for at most
PER_AGENT lessons, plus, when a skill is named, a few Pitfalls lines for it. One model call per
agent, at most MAX_AGENTS agents a night; never on the hot path.

- Lessons are kept as drafts (brain_lesson_drafts) that a person approves, edits or rejects on
  the Lessons page (Learning > Lessons, "Drafts to review"). Approved, a draft becomes a normal
  lesson (brain/lessons.py), used on that kind of work every time. In the "auto" learning mode
  (skills/autopilot.py) a draft grounded in AUTO_MIN_EPISODES or more episodes is approved by
  the autopilot; in the default "auto_safe" and in "review" a person decides. P217: in
  "auto_safe" what a person told their own AI that many times is its lesson without asking them
  again (nobody had looked at a draft in two weeks); it stays theirs, and they can delete it.
- A skill repair is a patch proposal (proposed_by "scorecard") that adds the Pitfalls lines to
  the skill, through the usual skills queue: safety scan, tests old vs new, then the autopilot
  or a person (Skills > Proposals).

Dedupe: a draft that says what an active lesson the agent sees already says (same words, or
DUP_SIMILARITY by meaning), or what an earlier draft for the agent said (pending, approved or
rejected: a rejected point is not drafted again), is dropped; an episode feeds one draft at
most, so the same evidence is not drafted again the next night; a skill gets no new repair
while one waits, or from the same newest failed task as the last one.

Walls: never for a private assistant (its work is its owner's alone); a person's own AI's
lesson stays with that AI (private), like a lesson they taught it; secrets are masked before
the model sees anything and checked again before a draft is kept.
"""

import logging
import re
from datetime import UTC, date, datetime, timedelta
from typing import Any

from sqlalchemy import func, or_, select
from sqlalchemy.ext.asyncio import AsyncSession

from ..core.redact import redact
from ..engine import gateway
from ..models import (
    Agent,
    AgentMessage,
    AgentScorecard,
    BrainEpisode,
    BrainFact,
    BrainLessonDraft,
    Skill,
    SkillProposal,
    SkillUse,
    Task,
    Workspace,
)
from . import embed, lessons
from .facts import parse_json, scope_filter
from .scope import for_agent
from .switches import on

log = logging.getLogger("agentic.brain.drafts")

AREAS = ("send_backs", "failures", "tool_errors")
PER_AGENT = 2  # lesson drafts per agent per night
MAX_AGENTS = 10  # agents a night (one cheap model call each)
MAX_CASES = 6  # episodes shown to the model
MAX_PITFALLS = 3
DUP_SIMILARITY = 0.88
AUTO_MIN_EPISODES = 2
REPAIR_BY = "scorecard"  # SkillProposal.proposed_by of a skill repair
REPAIR_COOLDOWN_DAYS = 14  # a rejected repair of a skill: no new one for this long
_ERROR = re.compile(r"^\s*(error|blocked by policy|failed|could not)\b", re.I)
# P217: failures an agent can learn nothing from: the AI service was down or out of allowance,
# or a person stopped the work. Half of the first drafts were about those.
_NOT_ITS_DOING = re.compile(
    r"^failed: (?:No model in the |Stopped by |Stopped: |The worker could not )"
)

DRAFT = """An AI office agent keeps getting the same kind of work wrong. From the REAL cases
below (what the person said when they sent it back, why it failed, which tools errored),
draft lessons it should follow next time. A person reviews them before they are used.
Return JSON only:
{"lessons": [{"text": "one plain sentence: the rule for next time",
              "when": "the situation it applies to", "do": "what to do",
              "dont": "what not to do, or empty", "field": "the form field or step, or empty",
              "example": "a short example, or empty", "cases": ["ep_..."]}],
 "pitfalls": ["one short line for the skill's Pitfalls section"]}
Rules:
- At most {n} lessons, each a general rule for next time, not a story. Use the language of
  the cases. Keep names of portals, forms, fields, tools and documents exactly as written.
- Only what the cases show. "cases": the ids of the cases the lesson comes from.
- Skip anything the EXISTING lessons already say.
- "pitfalls" only when a SKILL is named below (at most 3 lines), otherwise [].
- Never copy a password, PIN, OTP or TAC, IC or card number, login ID or any code.
- Nothing clear to learn: {"lessons": [], "pitfalls": []}."""


def _now() -> datetime:
    return datetime.now(UTC)


def _bad(e: BrainEpisode) -> bool:
    return bool(
        e.sent_backs
        or e.verdict in ("sent_back", "failed")
        or e.outcome == "failed"
        or e.tool_errors
    )


def _areas_of(e: BrainEpisode) -> list[str]:
    """The weak spots this episode is evidence for, the most telling first."""
    out = []
    failed = e.verdict == "failed" or e.outcome == "failed"
    if failed and not _NOT_ITS_DOING.match(e.note or ""):
        out.append("failures")
    if e.sent_backs or e.verdict == "sent_back":
        out.append("send_backs")
    if e.tool_errors:
        out.append("tool_errors")
    return out


def _area_of(e: BrainEpisode, wanted: set[str] | None = None) -> str:
    areas = _areas_of(e)
    return next((a for a in areas if wanted is None or a in wanted), areas[0] if areas else "")


async def _errors(db: AsyncSession, task_ids: list[str]) -> dict[str, list[str]]:
    """Up to two error lines a task, from its failed tool calls (redacted, short)."""
    if not task_ids:
        return {}
    rows = (
        await db.execute(
            select(AgentMessage.task_id, AgentMessage.name, AgentMessage.content)
            .where(AgentMessage.task_id.in_(task_ids), AgentMessage.role == "tool")
            .order_by(AgentMessage.id)
            .limit(400)
        )
    ).all()
    out: dict[str, list[str]] = {}
    for tid, name, content in rows:
        if not _ERROR.match(content or "") or len(out.get(tid, [])) >= 2:
            continue
        text = re.sub(r"\s+", " ", lessons.scrub(content or "")).strip()[:200]
        out.setdefault(tid, []).append(f"{name or 'tool'}: {text}")
    return out


def _case(e: BrainEpisode, errors: list[str]) -> str:
    how = " → ".join(e.steps[:8]) if e.steps else "no tools"
    if e.verdict == "failed" or e.outcome == "failed":
        what = f"FAILED: {e.note.removeprefix('failed: ')}"
    elif e.sent_backs:
        what = f"SENT BACK {e.sent_backs}x, the person said: {e.note.removeprefix('sent back: ')}"
    else:
        what = f"{e.tool_errors} tool error(s)"
    bad_tools = [f"{t[0]} ({t[2]})" for t in e.tools or [] if len(t) >= 3 and int(t[2] or 0)]
    line = f'- {e.id}: "{lessons.scrub(e.title)}". {lessons.scrub(what)[:400]}. Tools: {how}.'
    if bad_tools:
        line += f" Tools that errored: {', '.join(bad_tools)}."
    if errors:
        line += " Errors: " + " | ".join(errors)
    return line


def _evidence(e: BrainEpisode) -> str:
    return redact(f'"{e.title}": {e.note}')[:220]


async def _used_episodes(db: AsyncSession, agent_id: str) -> set[str]:
    rows = (
        await db.scalars(
            select(BrainLessonDraft.episode_ids).where(BrainLessonDraft.agent_id == agent_id)
        )
    ).all()
    return {str(x) for ids in rows for x in ids or []}


async def _duplicate(
    db: AsyncSession, agent: Agent, text: str, vec: list[float] | None
) -> str | None:
    """Why this draft is not needed (an active lesson or an earlier draft says it), or None."""
    from .search import tune_scan  # late: search imports facts

    v = await for_agent(db, agent)
    low = text.strip().lower()
    lesson_conds = [scope_filter(v), BrainFact.source_kind == lessons.KIND]
    if await db.scalar(
        select(BrainFact.id).where(*lesson_conds, func.lower(BrainFact.text) == low).limit(1)
    ):
        return "an active lesson says the same"
    me = lessons.owner_agent(agent)
    draft_conds = [
        BrainLessonDraft.workspace_id == agent.workspace_id,
        BrainLessonDraft.agent_id == me,
    ]
    if await db.scalar(
        select(BrainLessonDraft.id)
        .where(*draft_conds, func.lower(BrainLessonDraft.text) == low)
        .limit(1)
    ):
        return "an earlier draft says the same"
    if vec is None:
        return None
    await tune_scan(db)
    dist = BrainFact.embedding.cosine_distance(vec)
    near = await db.scalar(
        select((1 - dist).label("sim"))
        .where(*lesson_conds, BrainFact.embedding.is_not(None))
        .order_by(dist)
        .limit(1)
    )
    if near is not None and float(near) >= DUP_SIMILARITY:
        return "an active lesson says nearly the same"
    ddist = BrainLessonDraft.embedding.cosine_distance(vec)
    near = await db.scalar(
        select((1 - ddist).label("sim"))
        .where(*draft_conds, BrainLessonDraft.embedding.is_not(None))
        .order_by(ddist)
        .limit(1)
    )
    if near is not None and float(near) >= DUP_SIMILARITY:
        return "an earlier draft says nearly the same"
    return None


async def _ask(db: AsyncSession, agent: Agent, user: str) -> dict[str, Any] | None:
    try:
        r = await gateway.chat_first(
            db,
            agent.workspace_id,
            ("fast", "local"),  # the cheap models, as for lessons (P122: cloud first)
            [
                {"role": "system", "content": DRAFT.replace("{n}", str(PER_AGENT))},
                {"role": "user", "content": user},
            ],
            task="brain.lesson_draft",
            max_tokens=900,
            temperature=0,
            json_mode=True,
            accept=lambda c: isinstance(parse_json(c).get("lessons"), list),
            agent_id=agent.id,
        )
    except gateway.GatewayUnavailable:
        return None
    return parse_json(r.content)


async def _repair_skill(
    db: AsyncSession,
    ws: Workspace,
    agent: Agent,
    focus: dict[str, Any],
    window: tuple[datetime, datetime],
) -> tuple[Skill, list[BrainEpisode]] | None:
    """The skill the scorecard named and its sent-back / failed episodes, when a repair may
    be drafted now (none waiting, no recent rejection, new evidence)."""
    sk = await db.get(Skill, str(focus.get("skill_id") or ""))
    if sk is None or sk.status != "active" or sk.workspace_id != ws.id:
        return None
    waiting = await db.scalar(
        select(SkillProposal.id)
        .where(
            SkillProposal.skill_id == sk.id,
            SkillProposal.proposed_by == REPAIR_BY,
            or_(
                SkillProposal.status == "pending",
                (SkillProposal.status == "rejected")
                & (SkillProposal.decided_at >= _now() - timedelta(days=REPAIR_COOLDOWN_DAYS)),
            ),
        )
        .limit(1)
    )
    if waiting:
        return None
    task_ids = (
        await db.scalars(
            select(SkillUse.task_id).where(
                SkillUse.skill_id == sk.id,
                SkillUse.task_id.is_not(None),
                SkillUse.outcome.in_(("sent_back", "failed")),
                SkillUse.created_at >= window[0],
                SkillUse.created_at < window[1],
            )
        )
    ).all()
    eps = list(
        (
            await db.scalars(
                select(BrainEpisode)
                .where(
                    BrainEpisode.agent_id == lessons.owner_agent(agent),
                    BrainEpisode.task_id.in_(list(task_ids) or [""]),
                )
                .order_by(BrainEpisode.created_at.desc())
                .limit(MAX_CASES)
            )
        ).all()
    )
    eps = [e for e in eps if _bad(e)]
    if not eps:
        return None
    last = await db.scalar(
        select(SkillProposal.source_task_id)
        .where(SkillProposal.skill_id == sk.id, SkillProposal.proposed_by == REPAIR_BY)
        .order_by(SkillProposal.created_at.desc())
        .limit(1)
    )
    if last is not None and last == eps[0].task_id:
        return None  # nothing new since the last repair
    return sk, eps


async def _propose_repair(
    db: AsyncSession,
    ws: Workspace,
    agent: Agent,
    skill: Skill,
    eps: list[BrainEpisode],
    pitfalls: list[str],
) -> dict[str, Any] | None:
    from ..skills import autopilot
    from ..skills import format as fmt
    from ..skills.reflect import evaluate
    from ..skills.store import SkillError, propose

    lines = [p for p in (lessons.safe(x, 200) for x in pitfalls[:MAX_PITFALLS]) if p]
    lines = [x for x in lines if x.lower() not in skill.body.lower()]
    if not lines:
        return None
    body = lessons.fold_body(skill.body, lines, [])
    if body.strip() == skill.body.strip():
        return None
    try:
        p = await propose(
            db,
            ws,
            kind="patch",
            skill=skill,
            name=skill.name,
            description=skill.description,
            body=body,
            proposed_by=REPAIR_BY,
            agent=agent,
            source_task_id=eps[0].task_id,
            reason=(
                f"{agent.name}'s scorecard named this skill: of its recent uses, "
                f"{len(eps)} were sent back or failed. Pitfalls drafted from that work: "
                + "; ".join(lines)
            )[:2000],
        )
    except (SkillError, fmt.SkillFormatError) as e:
        log.info("no repair of %s: %s", skill.name, e)
        return None
    try:
        await evaluate(db, p)
    except Exception:  # noqa: BLE001 - untested, it waits for a person
        log.warning("evals failed for repair %s", p.id, exc_info=True)
    live = None
    try:
        live = await autopilot.consider(db, ws, p)
    except Exception:  # noqa: BLE001
        log.warning("autopilot failed for repair %s", p.id, exc_info=True)
    return {
        "kind": "skill",
        "action": "repair",
        "name": skill.name,
        "agent": agent.name,
        "lines": len(lines),
        "live": live is not None,
        "proposal_id": p.id,
    }


async def for_agent_card(
    db: AsyncSession, ws: Workspace, agent: Agent, card: AgentScorecard, day: date
) -> list[dict[str, Any]]:
    """Draft from one agent's scorecard. Returns the diary's change records. Commits."""
    from .scorecard import WINDOW, _bounds

    if agent.private or agent.status == "retired":
        return []
    focus = list(card.focus or [])
    areas = [f for f in focus if f.get("area") in AREAS]
    skill_focus = next((f for f in focus if f.get("area") == "skill"), None)
    if not areas and skill_focus is None:
        return []
    window = _bounds(day, ws.timezone, WINDOW)
    me = lessons.owner_agent(agent)
    used = await _used_episodes(db, me)
    cases: list[BrainEpisode] = []
    if areas:
        wanted = {f["area"] for f in areas}
        rows = (
            await db.scalars(
                select(BrainEpisode)
                .where(
                    BrainEpisode.workspace_id == ws.id,
                    BrainEpisode.agent_id == me,
                    BrainEpisode.created_at >= window[0],
                    BrainEpisode.created_at < window[1],
                )
                .order_by(BrainEpisode.created_at.desc())
                .limit(60)
            )
        ).all()
        cases = [e for e in rows if e.id not in used and wanted & set(_areas_of(e))]
        cases = cases[:MAX_CASES]
    personal = bool(agent.owner_user_id) or bool(getattr(agent, "is_twin", False))
    # A person's own AI's work never goes into a shared skill (as lessons.fold_into_skills).
    repair = (
        await _repair_skill(db, ws, agent, skill_focus, window)
        if skill_focus and not personal
        else None
    )
    if not cases and repair is None:
        return []
    shown = list(cases)
    for e in repair[1] if repair else []:
        if e.id not in {c.id for c in shown}:
            shown.append(e)
    errors = await _errors(db, [e.task_id for e in shown if e.tool_errors])
    topics = ["general"]
    first_task = await db.get(Task, shown[0].task_id) if shown else None
    if first_task is not None:
        topics = await lessons.task_topics(db, first_task, agent)
    existing = await lessons.best(db, agent, topics, limit=20)
    pending = (
        await db.scalars(
            select(BrainLessonDraft.text).where(
                BrainLessonDraft.agent_id == me, BrainLessonDraft.status == "pending"
            )
        )
    ).all()
    lines = [
        f"Agent: {agent.name}, {agent.role}",
        "What its scorecard says: "
        + "; ".join(str(f.get("why") or f.get("area")) for f in focus[:4]),
    ]
    if repair is not None:
        sk = repair[0]
        lines += ["", f"SKILL: {sk.name} ({sk.description})", sk.body[:1500]]
    lines += ["", "CASES:"]
    lines += [_case(e, errors.get(e.task_id, [])) for e in shown]
    lines += ["", "EXISTING lessons:"]
    lines += [f"- {f.text}" for f in existing] + [f"- {t}" for t in pending] or ["(none)"]
    got = await _ask(db, agent, "\n".join(lines))
    if got is None:
        log.info("no cheap model for lesson drafts of %s", agent.id)
        return []
    from ..skills import autopilot  # late: the skills import the brain

    how = autopilot.mode(ws)
    changes: list[dict[str, Any]] = []
    made: list[BrainLessonDraft] = []
    sure: list[BrainLessonDraft] = []  # these need nobody's review
    by_id = {e.id: e for e in cases}
    topic = topics[0] if topics else lessons.GENERAL
    wanted_areas = {str(f["area"]) for f in areas}
    for raw in (got.get("lessons") or [])[:PER_AGENT] if cases else []:
        if not isinstance(raw, dict):
            continue
        fields = {k: lessons.safe(raw.get(k), lessons.MAX_FIELD) or "" for k in lessons.FIELDS}
        text = lessons.safe(raw.get("text")) or lessons.safe(lessons._compose(fields))
        if not text or len(text) < lessons.MIN_CHARS:
            continue
        cited = [by_id[str(x)] for x in raw.get("cases") or [] if str(x) in by_id]
        told = sum("send_backs" in _areas_of(e) for e in {e.id: e for e in cited}.values())
        cited = cited or list(cases)
        vec = await embed.embed_one(text)
        why = await _duplicate(db, agent, text, vec)
        if why is None and any(m.text.lower() == text.lower() for m in made):
            why = "drafted twice tonight"
        if why is not None:
            log.debug("lesson draft for %s dropped: %s", agent.id, why)
            continue
        d = BrainLessonDraft(
            workspace_id=ws.id,
            agent_id=me,
            branch_id=None if personal else agent.branch_id,
            private=personal,
            area=_area_of(cited[0], wanted_areas) or "send_backs",
            topic=topic,
            text=text,
            fields={k: v for k, v in fields.items() if v},
            episode_ids=[e.id for e in cited],
            task_ids=[e.task_id for e in cited],
            evidence=[_evidence(e) for e in cited[:4]],
            embedding=vec,
            status="pending",
            day=day,
            created_at=_now(),
        )
        db.add(d)
        made.append(d)
        own = how == "auto_safe" and personal and told >= AUTO_MIN_EPISODES
        if own or (how == "auto" and len(d.task_ids) >= AUTO_MIN_EPISODES):
            sure.append(d)
    if made:
        # The cases the model saw are spent even when it cited fewer: tomorrow needs new work.
        made[0].episode_ids = list(dict.fromkeys([*made[0].episode_ids, *(e.id for e in cases)]))
        await db.commit()
    for d in sure:
        await approve(db, d, autopilot.AUTOPILOT.actor)
    if made:
        changes.append(
            {
                "kind": "lesson_draft",
                "agent_id": me,
                "agent": agent.name,
                "drafts": len(made),
                "auto": len(sure),
                "texts": [d.text for d in made],
                "undone": False,
            }
        )
    if repair is not None and isinstance(got.get("pitfalls"), list):
        rec = await _propose_repair(db, ws, agent, repair[0], repair[1], got["pitfalls"])
        if rec is not None:
            changes.append(rec)
    return changes


async def run(db: AsyncSession, ws: Workspace, day: date) -> list[dict[str, Any]]:
    """The dream's step: drafts from today's scorecards, worst agents first. Best effort per
    agent. Returns the diary's change records."""
    if not (on(ws.settings, "lesson_drafts") and on(ws.settings, "scorecard")):
        return []
    cards = (
        await db.scalars(
            select(AgentScorecard).where(
                AgentScorecard.workspace_id == ws.id, AgentScorecard.day == day
            )
        )
    ).all()
    cards = [c for c in cards if c.focus]
    cards.sort(key=lambda c: -max(float(f.get("score") or 0) for f in c.focus))
    changes: list[dict[str, Any]] = []
    for card in cards[:MAX_AGENTS]:
        agent = await db.get(Agent, card.agent_id)
        if agent is None:
            continue
        try:
            changes += await for_agent_card(db, ws, agent, card, day)
        except Exception:  # noqa: BLE001 - one agent's drafts never sink the dream
            log.warning("lesson drafts failed for %s", card.agent_id, exc_info=True)
            await db.rollback()
    return changes


# ---------------------------------------------------------------- decide


class DraftError(ValueError):
    pass


async def _who(db: AsyncSession, actor: str) -> str:
    if actor == "system:autopilot":
        return "the learning autopilot"
    return await lessons._name(db, actor)


async def approve(
    db: AsyncSession,
    d: BrainLessonDraft,
    actor: str,
    changes: dict[str, Any] | None = None,
) -> BrainFact:
    """The draft becomes a lesson (with a person's edits, if any). Commits."""
    if d.status != "pending":
        raise DraftError("This draft was already decided.")
    fields = dict(d.fields or {})
    text = d.text
    for k, val in (changes or {}).items():
        if val is None:
            continue
        if k == "text":
            t = lessons.safe(val)
            if not t or len(t) < 8:
                raise DraftError(
                    "Write the lesson as one short sentence, with no passwords, codes or secrets."
                )
            text = t
        elif k in lessons.FIELDS:
            s = lessons.safe(val, lessons.MAX_FIELD) if str(val).strip() else ""
            if s is None:
                raise DraftError("Lessons never hold passwords, codes or other secrets.")
            fields[k] = s
    fields = {k: v for k, v in fields.items() if v}
    now = _now()
    scope = (None, d.agent_id) if d.private else (d.branch_id, None)
    same = await db.scalar(
        select(BrainFact).where(
            BrainFact.workspace_id == d.workspace_id,
            BrainFact.source_kind == lessons.KIND,
            BrainFact.valid_to.is_(None),
            *lessons._same_scope(*scope),
            func.lower(BrainFact.text) == text.lower(),
        )
    )
    if same is not None:
        same.meta = {
            **(same.meta or {}),
            "taught": int((same.meta or {}).get("taught") or 1) + 1,
            "last_taught_at": now.isoformat(),
        }
        fact = same
    else:
        meta: dict[str, Any] = {
            "topic": d.topic or lessons.GENERAL,
            **fields,
            "agent_id": d.agent_id,
            "via": "scorecard",
            "taught": 1,
            "last_taught_at": now.isoformat(),
            "draft_id": d.id,
            "episodes": list(d.episode_ids or [])[:10],
        }
        if d.task_ids:
            meta["task_id"] = d.task_ids[0]
        n = len(d.task_ids or [])
        fact = BrainFact(
            workspace_id=d.workspace_id,
            branch_id=scope[0],
            agent_id=scope[1],
            text=text,
            embedding=await embed.embed_one(text),
            source_kind=lessons.KIND,
            source_id=d.id,
            source_label=(
                f"lesson drafted from {n} task{'s' if n != 1 else ''} that went wrong, "
                f"approved by {await _who(db, actor)}"
            )[:200],
            created_by=actor,
            confidence=lessons.CONFIDENCE if actor.startswith("user:") else 0.85,
            valid_from=now,
            created_at=now,
            meta=meta,
        )
        db.add(fact)
        await db.flush()
    d.text, d.fields = text, fields
    d.status, d.fact_id, d.decided_by, d.decided_at = "approved", fact.id, actor, now
    await db.commit()
    return fact


async def reject(
    db: AsyncSession, d: BrainLessonDraft, actor: str, note: str | None = None
) -> BrainLessonDraft:
    """Not a lesson. Kept (rejected), so the same point is not drafted again. Commits."""
    if d.status != "pending":
        raise DraftError("This draft was already decided.")
    d.status, d.decided_by, d.decided_at = "rejected", actor, _now()
    d.decision_note = (note or "").strip()[:500] or None
    await db.commit()
    return d

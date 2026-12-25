"""After work: pull durable facts out of a finished task or a chat turn, and log it.

Runs in the worker (Temporal activities), never in the request path.
"""

import logging
import re
from collections.abc import Iterable
from typing import Any

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from ..agents import proof
from ..models import Agent, AgentMessage, ChatSession, Task, Workspace
from . import facts, store
from .scope import for_agent

log = logging.getLogger("agentic.brain.learn")

MIN_CHAT_CHARS = 25
TOOL_RESULT_CHARS = 600
READ = "(read, and kept where it was read)"


# What the office itself put into a message: known already (brain/recall.py, brain/lessons.py).
_OURS = re.compile(
    r"<(memory|lessons)\b.*?</\1>|^\(Memory for this run, not from the person\.\)", re.DOTALL
)


def _said(m: AgentMessage) -> str:
    """What a message says without the office's own notes (P217): recalled memory, and "do the
    work you promised", which no person wrote."""
    if m.role == "user" and {"fix", "nudge"} & (m.meta or {}).keys():
        return ""
    return _OURS.sub("", m.content or "").strip()


def _after_opening(msgs: list[AgentMessage]) -> list[AgentMessage]:
    """Without the opening message of a job: the task again, with the guides and pages the office
    gave it."""
    first = msgs[0] if msgs else None
    opens = first is not None and first.role == "user" and "recall_run" in (first.meta or {})
    return msgs[1:] if opens else msgs


def _transcript(task: Task | None, msgs: list[AgentMessage]) -> str:
    out = []
    if task is not None:
        out.append(f"TASK: {task.title}\n{task.brief}".strip())
        msgs = _after_opening(msgs)
    for m in msgs:
        if not m.content:
            continue
        if m.role == "tool":
            # P217: one leave request filled the memory with seven lines of the handbook it had
            # read past. What mattered of a page, a file or Prima is in the agent's own words;
            # that it was read, and where, is said, so that Prima's figures are not kept either.
            what = READ if proof.only_read(m.name) else m.content[:TOOL_RESULT_CHARS]
            if (line := f"TOOL {m.name}: {what}") not in out:
                out.append(line)
        elif said := _said(m):
            out.append(f"{m.role.upper()}: {said}")
    return "\n\n".join(out)


# How the work is done, not what was found: the procedure, the guide, the plan, the memory itself.
_HOW = frozenset(
    "open_tools use_skill prima_guide find_sop search_library who_handles recall update_plan "
    "report_progress calc time_now expand_result tool_search tool_describe".split()
)


def _found(tools: Iterable[str | None]) -> set[str]:
    return {str(t) for t in tools if t} - _HOW


def _in_prima(used: set[str]) -> bool:
    """Nothing but Prima was read. Kept, it would be yesterday's licences and balances tomorrow:
    Prima is read again each time."""
    return all(t.startswith("prima_") and proof.only_read(t) for t in used)


# "Siapa pengurus Goodwill?" tells nothing; a made-up "the Chief of Staff manages Goodwill" was
# kept from it (live, 25 Dec 2026).
_ASKS = re.compile(
    r"(?:what|which|who|whom|whose|when|where|why|how|show|list|find|search|translate|"
    r"apa(?:kah)?|siapa(?:kah)?|bila(?:kah)?|(?:di|yang)\s*mana|kenapa|mengapa|macam\s*mana|"
    r"bagaimana|berapa|cari(?:kan)?|tunjuk(?:kan)?|senarai(?:kan)?|terjemah(?:kan)?)\b",
    re.IGNORECASE,
)
_TELLS = re.compile(
    r"\b(?:remember|note|from\s+now|always|never|ingat|catat|mulai|selalu|setiap\s+kali|jangan)\b",
    re.IGNORECASE,
)


def _only_asks(said: str) -> bool:
    parts = [x for x in re.split(r"(?<=[.!?])\s+|\n+", said.strip()) if x.strip()]
    return not _TELLS.search(said) and all(x.endswith("?") or _ASKS.match(x) for x in parts)


RESEARCH_TOOLS = frozenset({"research_gather", "web_search", "web_fetch", "browser_read"})
MIN_FINDINGS = 200
MAX_SOURCES = 15
_URL = re.compile(r"https?://[^\s<>\"')\]]+")


async def save_research(
    db: AsyncSession, task: Task, agent: Agent, ws: Workspace, msgs: list[AgentMessage]
) -> str | None:
    """P39: what an agent found on the web becomes a wiki page in the office's shared brain
    (wiki/research/...): the question, the findings and the sources. Every later task and
    chat recalls it (brain/recall.py), so the office does not research the same thing twice.
    P51: a person's own AI (their twin or private assistant) also keeps the report in that
    person's workspace ("My workspace/Research") with a memory of where it is, so they can
    open it and their AI builds on it next time. A private assistant's research stays there
    only (never the shared wiki).
    Returns the page path (or the file's folder for a private one), or None when the task did
    no web research."""
    if task.status not in ("review", "done"):
        return None
    findings = (task.result or "").strip()
    used = [m for m in msgs if m.role == "tool" and m.name in RESEARCH_TOOLS and m.content]
    if len(findings) < MIN_FINDINGS or not used:
        return None
    sources: list[str] = []
    for m in used:
        for url in _URL.findall(m.content or ""):
            url = url.rstrip(".,;:")
            if url not in sources and "duckduckgo.com" not in url:
                sources.append(url)
    if not sources:
        return None
    from datetime import UTC, datetime

    from ..core.redact import redact
    from ..models import Branch
    from ..services.text import slugify

    now = datetime.now(UTC)
    kept: str | None = None
    if agent.owner_user_id:
        try:
            kept = await _keep_for_owner(db, task, agent, findings, sources, now)
        except Exception:  # noqa: BLE001 - the wiki page and the facts still happen
            await db.rollback()
            log.warning("could not keep research of %s in the workspace", task.id, exc_info=True)
    if agent.private:
        return kept
    path = f"wiki/research/{now:%Y-%m}-{slugify(task.title, 'research')[:60]}.md"
    own = await db.get(Branch, agent.branch_id) if agent.branch_id else None
    if own is not None and own.isolated:  # an isolated company keeps its research
        path = f"branches/{own.slug}/{path}"
    body = (
        f"# {task.title.strip()}\n\n"
        f"_Researched by {agent.name} on {now:%Y-%m-%d} (task {task.id})._\n\n"
        f"## Question\n\n{(task.brief or task.title).strip()[:2000]}\n\n"
        f"## Findings\n\n{findings[:8000]}\n\n"
        "## Sources\n\n" + "\n".join(f"- {u}" for u in sources[:MAX_SOURCES]) + "\n"
    )
    await store.save_page(
        db,
        ws,
        path,
        redact(body),
        store.Author(f"agent:{agent.id}", agent.name),
        f"Research: {task.title[:150]}",
    )
    return path


RESEARCH_FOLDER = {"ms": "Meja kerja saya/Penyelidikan", "en": "My workspace/Research"}


async def _keep_for_owner(
    db: AsyncSession, task: Task, agent: Agent, findings: str, sources: list[str], now: Any
) -> str:
    """The report as a file in the owner's workspace, and a private memory of the agent that
    points to it (what was found, where the full report is)."""
    from ..core.redact import redact
    from ..documents import provenance
    from ..documents import service as doc_service
    from ..services.text import slugify
    from . import facts
    from .scope import for_agent as viewer_of

    lang = await provenance.folder_lang(db, task.workspace_id, agent.branch_id)
    folder = RESEARCH_FOLDER.get(lang, RESEARCH_FOLDER["en"])
    body = redact(
        f"# {task.title.strip()}\n\n"
        f"_Researched by {agent.name} on {now:%Y-%m-%d}._\n\n"
        f"## Question\n\n{(task.brief or task.title).strip()[:2000]}\n\n"
        f"## Findings\n\n{findings[:12000]}\n\n"
        "## Sources\n\n" + "\n".join(f"- {u}" for u in sources[:MAX_SOURCES]) + "\n"
    )
    name = f"{now:%Y-%m-%d} {slugify(task.title, 'research')[:70]}.md"
    f = await doc_service.create_file(
        db,
        workspace_id=task.workspace_id,
        name=name,
        data=body.encode(),
        mime="text/markdown",
        created_by=f"agent:{agent.id}",
        branch_id=agent.branch_id,
        task_id=task.id,
        agent_id=agent.id,
        source="generated",
        status="ready",
        folder=folder,
        owner_user_id=agent.owner_user_id,
    )
    f.text = body
    f.summary = f"Research: {task.title[:180]}"
    first = " ".join(findings.split())[:280]
    await facts.add(
        db,
        await viewer_of(db, agent),
        f'I researched "{task.title[:120]}" on {now:%Y-%m-%d}: {first}. '
        f"The full report with sources is in my owner's workspace: {folder}/{f.name} "
        f"(file {f.id}); read it before researching this again.",
        branch_id=agent.branch_id,
        agent_id=agent.clone_of or agent.id,
        source_kind="task",
        created_by=f"agent:{agent.id}",
        source_id=task.id,
        source_label=f'research "{task.title[:120]}"',
    )
    await db.commit()
    return folder


async def learn_from_task(db: AsyncSession, task_id: str) -> facts.Learned | None:
    task = await db.get(Task, task_id)
    if (
        task is None
        or task.assignee_agent_id is None
        or task.status not in ("review", "done", "failed")
        or proof.is_not_done(task.error)  # P217: what it said it did never happened
    ):
        return None
    agent = await db.get(Agent, task.assignee_agent_id)
    ws = await db.get(Workspace, task.workspace_id)
    if agent is None or ws is None:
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
    try:
        await save_research(db, task, agent, ws, msgs)
    except Exception:  # noqa: BLE001 - the page is extra; facts are learned regardless
        await db.rollback()
        log.warning("could not save research of %s", task.id, exc_info=True)
    used = _found(m.name for m in msgs if m.role == "tool")
    if (
        used
        and _in_prima(used)
        and not any(m.role == "user" and _said(m) for m in _after_opening(msgs))
    ):
        learned = facts.Learned()  # P217: and nobody said a word more: nothing to keep
    else:
        learned = await facts.learn(
            db,
            agent,
            await for_agent(db, agent),
            _transcript(task, msgs),
            source_kind="task",
            source_id=task.id,
            source_label=f'task "{task.title[:120]}"',
        )
    await store.append_log(
        db,
        ws,
        f'{agent.name} finished "{task.title[:100]}" ({task.status}); memory: {learned.summary()}',
        store.Author(f"agent:{agent.id}", agent.name),
    )
    return learned


async def learn_from_chat(db: AsyncSession, message_id: int) -> facts.Learned | None:
    """`message_id` is the agent's reply; the person's message before it is the input."""
    reply = await db.get(AgentMessage, message_id)
    if reply is None or reply.session_id is None or reply.role != "assistant":
        return None
    asked = await db.scalar(
        select(AgentMessage)
        .where(
            AgentMessage.session_id == reply.session_id,
            AgentMessage.role == "user",
            AgentMessage.id < reply.id,
        )
        .order_by(AgentMessage.id.desc())
        .limit(1)
    )
    if asked is None or len(asked.content or "") < MIN_CHAT_CHARS:
        return None
    agent = await db.get(Agent, reply.agent_id)
    session = await db.get(ChatSession, reply.session_id)
    if agent is None or session is None:
        return None
    tools = await db.scalars(
        select(AgentMessage.name).where(
            AgentMessage.session_id == reply.session_id,
            AgentMessage.role == "tool",
            AgentMessage.id > asked.id,
            AgentMessage.id < reply.id,
        )
    )
    # P217/P218: the person's words. The answer teaches nothing when it was read in Prima or in
    # the office's own guides, or is the model talking ("I can help you with reports" was kept).
    used = _found(tools.all())
    said = [asked] if _in_prima(used) else [asked, reply]
    if _only_asks(_said(asked)):  # a paper read beside Prima: "has 14 days left for 2026" was kept
        in_prima = any(t.startswith("prima_") for t in used) and not used & RESEARCH_TOOLS
        if in_prima or said == [asked]:
            return facts.Learned()
    return await facts.learn(
        db,
        agent,
        await for_agent(db, agent),
        _transcript(None, said),
        source_kind="chat",
        source_id=session.id,
        source_label=f'chat "{session.title[:120]}"',
    )

"""P159: tools for report work that small models do as well as large ones.

- find_relevant_files: before writing anything about a subject, the files worth reading,
  ranked by the office's hybrid search (title and name, keywords, labels, kind and key facts,
  full text page by page, and search by meaning), one line of "why" each and the pages to
  open. Only files the agent may read (documents.service.agent_files: company, department,
  Library grants, never another person's private work); in a chat, also only files the
  person talking may see. Files given to this task or attached to this chat come first.
- make_report: the model fills a strict JSON shape (report_spec); the server mends what has
  one meaning, asks the model once to fix only what it could not, then draws the report the
  same way every time (report_render): a designed PDF (and Word) on the letterhead through
  the "report" document kind, a web page (HTML: key figure tiles, charts, A4 print), and an
  AI report (Prima's AI reports screen, the Library) with the tables to sort and download.
"""

import html
import json
import re
from datetime import UTC, date, datetime, timedelta
from typing import Any

from sqlalchemy import String, cast, func, or_, select

from ..core.fence import fence
from ..models import AgentMessage, Branch, DocFile, Document
from . import report_render, report_spec
from .tools import Tool, ToolContext

DEFAULT_FILES = 8
MAX_FILES = 15
FIND_BUDGET = 8  # find_relevant_files calls per task: past this, work with what was found
REPORT_FORMATS = {"pdf": ("pdf",), "docx": ("docx",), "word": ("docx",), "both": ("pdf", "docx")}
WHY = {
    "title": "title or name",
    "and": "all the words in its text",
    "or": "some of the words in its text",
    "text": "the exact phrase",
    "meaning": "similar meaning",
    "meta": "keywords, labels, kind or key facts",
    "given": "given to this work",
}


# ---------------------------------------------------------------- find_relevant_files


async def _person_principal(ctx: ToolContext, uid: str) -> Any:
    """The person talking (chat), as the API sees them: role, company, department, Library
    grants. None when they are not a member here."""
    from ..api.deps import Principal
    from ..knowledge import area, dept_scope, grants
    from ..models import Membership, User
    from ..org.member_role import role_of

    m = await ctx.db.get(Membership, (ctx.workspace.id, uid))
    u = await ctx.db.get(User, uid)
    if m is None or u is None:
        return None
    return Principal(
        user=u,
        workspace_id=ctx.workspace.id,
        role=await role_of(ctx.db, m),  # P159: with their custom role
        session_id="agent",
        branch_id=m.branch_id,
        department_id=m.department_id,
        branch_ids=tuple(m.branch_ids or ()),
        library_dept_only=dept_scope.applies(m.role, m.library_scope),
        library_grants=grants.parse(m.library_grants),
        library_area=area.of_member(m),
    )


async def visible_files(ctx: ToolContext) -> Any:
    """The condition on DocFile for what this agent (and, in chat, the person) may read."""
    from ..search.viewer import for_agent, for_person

    cond = for_agent(ctx.agent).files()
    uid = ctx.person
    if ctx.task is None and uid and uid != getattr(ctx.agent, "owner_user_id", None):
        p = await _person_principal(ctx, uid)
        if p is None:
            return None
        cond = cond & for_person(p).files()
    return cond


def parse_since(raw: str, today: date) -> date | None:
    """2026-11-01, 30d, 2w, 3m, this month, last month, this year, 'bulan ini'."""
    s = (raw or "").strip().lower()
    if not s:
        return None
    try:
        return date.fromisoformat(s[:10])
    except ValueError:
        pass
    if m := re.fullmatch(r"(\d{1,3})\s*([dwmy])", s):
        n, unit = int(m.group(1)), m.group(2)
        days = {"d": 1, "w": 7, "m": 30, "y": 365}[unit] * n
        return today - timedelta(days=days)
    if s in ("this month", "bulan ini"):
        return today.replace(day=1)
    if s in ("last month", "bulan lepas"):
        first = today.replace(day=1)
        return (first - timedelta(days=1)).replace(day=1)
    if s in ("this year", "tahun ini"):
        return today.replace(month=1, day=1)
    if s in ("this week", "minggu ini"):
        return today - timedelta(days=today.weekday())
    raise ValueError(f"since {raw!r}: give a date (2026-11-01) or 30d, 3m, this month")


async def _branch_named(ctx: ToolContext, name: str) -> Branch | str | None:
    n = (name or "").strip()
    if not n:
        return None
    rows = (
        await ctx.db.scalars(select(Branch).where(Branch.workspace_id == ctx.workspace.id))
    ).all()
    low = n.lower()
    for b in rows:
        if b.id == n or b.name.lower() == low:
            return b
    near = [b for b in rows if low in b.name.lower()]
    if len(near) == 1:
        return near[0]
    names = ", ".join(b.name for b in rows[:12])
    return f"Error: no single company matches {n!r}. Companies: {names}."


def _plain(snippet: str) -> str:
    s = re.sub(r"</?mark>", "**", snippet or "")
    return html.unescape(re.sub(r"<[^>]+>", "", s)).strip()


async def _used(ctx: ToolContext) -> int:
    if ctx.task is None:
        return 0
    return int(
        await ctx.db.scalar(
            select(func.count())
            .select_from(AgentMessage)
            .where(
                AgentMessage.task_id == ctx.task.id,
                AgentMessage.role == "tool",
                AgentMessage.name == "find_relevant_files",
            )
        )
        or 0
    )


async def _given_ids(ctx: ToolContext) -> list[str]:
    """Files given to this task, or attached to this chat."""
    if ctx.task is not None:
        return list(
            (
                await ctx.db.scalars(
                    select(DocFile.id).where(DocFile.task_id == ctx.task.id).limit(20)
                )
            ).all()
        )
    from .attachments import session_ids

    return (await session_ids(ctx.db, ctx.session_id))[:20]


async def _find_relevant_files(ctx: ToolContext, args: dict[str, Any]) -> str:  # noqa: C901
    from ..documents import service
    from ..search import engine
    from ..search import index as search_index
    from ..search import text as tx
    from ..search.viewer import for_agent

    query = str(args.get("query") or "").strip()[:300]
    if not query:
        return "Error: say what the report or answer is about (the query)."
    if await _used(ctx) >= FIND_BUDGET:
        return (
            "Stop looking: this task has searched for files enough times. Read the best files "
            "found so far, write up, and say plainly what you could not find."
        )
    limit = args.get("limit")
    k = max(1, min(MAX_FILES, int(limit) if isinstance(limit, int | float) else DEFAULT_FILES))
    today = service.today_in(ctx.workspace.timezone)
    try:
        since = parse_since(str(args.get("since") or ""), today)
    except ValueError as e:
        return f"Error: {e}"
    branch = await _branch_named(ctx, str(args.get("company") or ""))
    if isinstance(branch, str):
        return branch
    raw_kinds = args.get("kinds") or []
    if isinstance(raw_kinds, str):
        raw_kinds = [x for x in re.split(r"[,\s]+", raw_kinds) if x]
    kinds = [str(x).strip().lower() for x in raw_kinds if str(x).strip()][:8]
    cond = await visible_files(ctx)
    if cond is None:
        return "Error: the person asking is not a member here, so no files can be looked up."

    try:  # what was added since the last search is found too
        await search_index.sync(ctx.db, ctx.workspace.id)
    except Exception:  # noqa: BLE001 - a stale index still answers
        await ctx.db.rollback()

    scores: dict[str, float] = {}
    why: dict[str, set[str]] = {}
    pages: dict[str, list[int]] = {}
    snips: dict[str, str] = {}

    def bump(fid: str, s: float, reason: str) -> None:
        scores[fid] = scores.get(fid, 0.0) + s
        why.setdefault(fid, set()).add(reason)

    # 1. The office's own hybrid search (keywords, phrases, titles, meaning), files only.
    res = await engine.search(
        ctx.db,
        for_agent(ctx.agent),
        query,
        engine.Filters(type="file", branch_id=branch.id if branch else None),
        limit=60,
    )
    best: dict[str, float] = {}
    for h in res.hits:
        if h.type != "file":
            continue
        if h.id not in best:
            best[h.id] = h.score
            scores[h.id] = scores.get(h.id, 0.0) + h.score
            snips[h.id] = _plain(h.snippet)
        else:
            scores[h.id] += 0.12  # another page agrees
        for v in h.via:
            why.setdefault(h.id, set()).add(v)
        if h.page and h.page not in pages.setdefault(h.id, []):
            pages[h.id].append(h.page)

    # 2. The file's own description: keywords, labels, kind, key facts, summary.
    words = [t.parts[0] for t in tx.parse(query).loose() if len(t.parts[0]) >= 3][:8]
    if words:
        meta = func.concat_ws(
            " ",
            DocFile.kind,
            DocFile.summary,
            func.array_to_string(DocFile.keywords, " "),
            cast(DocFile.labels, String),
            cast(DocFile.fields, String),
        )
        hits = [meta.ilike(f"%{w}%") for w in words]
        q = select(DocFile.id, *[h.label(f"w{i}") for i, h in enumerate(hits)]).where(
            cond, or_(*hits)
        )
        if branch is not None:
            q = q.where(or_(DocFile.branch_id == branch.id, DocFile.branch_id.is_(None)))
        for row in (await ctx.db.execute(q.limit(80))).all():
            n = sum(1 for x in row[1:] if x)
            bump(row[0], 0.5 * n / len(words), "meta")

    # 3. What the person gave this work.
    for fid in await _given_ids(ctx):
        bump(fid, 2.0, "given")

    if not scores:
        return (
            f"No file matches {query!r}. Try other or fewer words, the Malay or English word, "
            "a company name, or a longer period; then say in the report what was not found."
        )
    # The rows themselves, with every rule applied again (and the filters asked for).
    q = select(DocFile).where(DocFile.id.in_(list(scores)))
    given = set(await _given_ids(ctx))
    q = q.where(or_(cond, DocFile.id.in_(given)) if given else cond)
    if branch is not None:
        q = q.where(or_(DocFile.branch_id == branch.id, DocFile.branch_id.is_(None)))
    if since is not None:
        q = q.where(DocFile.created_at >= datetime.combine(since, datetime.min.time(), UTC))
    if kinds:
        q = q.where(or_(*[DocFile.kind.ilike(f"%{x}%") for x in kinds]))
    rows = {f.id: f for f in (await ctx.db.scalars(q)).all()}
    held = sum(1 for f in rows.values() if f.quarantined)
    ranked = sorted(
        (f for f in rows.values() if not f.quarantined),
        key=lambda f: (-scores[f.id], f.id),
    )[:k]
    if not ranked:
        note = f" ({held} held back for review)" if held else ""
        return f"No file you may read matches {query!r} with those filters{note}."
    names = dict(
        (
            await ctx.db.execute(
                select(Branch.id, Branch.name).where(
                    Branch.id.in_({f.branch_id for f in ranked if f.branch_id})
                )
            )
        ).all()
    )
    out = [
        f"Most relevant files for {query!r} (best first). Read the top ones with read_file "
        "(pages=...) before writing; cite as [title p.N]; say what you could not find."
    ]
    for i, f in enumerate(ranked, 1):
        title = (f.title or f.name or "").strip() or f.name
        bits = [x for x in (f.kind, names.get(f.branch_id or ""), f.folder) if x]
        bits.append(f"{f.created_at:%d %b %Y}")
        if f.pages:
            bits.append(f"{f.pages} page(s)")
        reasons = [WHY.get(r, r) for r in sorted(why.get(f.id, set()))]
        pg = sorted(pages.get(f.id, []))
        line = f"{i}. [{f.id}] {title} — " + " · ".join(bits)
        line += "\n   why: " + "; ".join(reasons)
        if pg:
            line += f" (pages {', '.join(map(str, pg[:8]))})"
        if f.keywords:
            line += f"\n   keywords: {', '.join(f.keywords[:8])}"
        if snips.get(f.id):
            line += f"\n   {fence(snips[f.id][:260])}"
        elif f.summary:
            line += f"\n   {fence(f.summary[:260])}"
        if f.status != "ready":
            line += f"\n   (status: {f.status}: it may not be readable yet)"
        hint = (
            f", pages='{pg[0]}-{pg[-1]}'"
            if pg and len(pg) > 1
            else (f", pages='{pg[0]}'" if pg else "")
        )
        line += f"\n   -> read_file(file_id='{f.id}'{hint})"
        out.append(line)
    if held:
        out.append(
            f"{held} matching file(s) are held back for review (passwords or personal data)."
        )
    return "\n".join(out)


# ---------------------------------------------------------------- make_report

REPAIR_SYSTEM = (
    "You repair a report written as JSON so it fits a strict shape. Reply with ONLY the "
    "corrected JSON object: no prose, no code fence. Fix exactly the errors listed and keep "
    "every other field and value as it is. Never invent figures: if a value is unknown, drop "
    "that item instead.\nShape: " + report_spec.SHAPE
)


async def _repair(ctx: ToolContext, args: dict[str, Any], errors: list[str]) -> Any:
    """One request to the agent's own model to fix only the listed errors (None: no luck)."""
    from ..engine import gateway

    body = json.dumps(args, ensure_ascii=False, default=str)[:30_000]
    try:
        r = await gateway.chat(
            ctx.db,
            ctx.workspace.id,
            ctx.agent.model_group,
            [
                {"role": "system", "content": REPAIR_SYSTEM},
                {
                    "role": "user",
                    "content": "Errors to fix:\n- " + "\n- ".join(errors) + f"\n\nReport:\n{body}",
                },
            ],
            task="report.repair",
            max_tokens=4000,
            temperature=0,
            agent_id=ctx.agent.id,
            task_id=ctx.task.id if ctx.task else None,
        )
        return report_spec.loads(r.content or "")
    except (gateway.GatewayUnavailable, ValueError):
        return None


def _name(title: str, ext: str) -> str:
    return f"{re.sub(r'[^A-Za-z0-9]+', '-', title).strip('-')[:60] or 'report'}.{ext}"


async def _save_html(
    ctx: ToolContext, doc: Document, page: str, title: str, md: str, design: dict[str, Any]
) -> DocFile:
    from ..documents import provenance, service, storage

    data = page.encode("utf-8")
    f = await ctx.db.get(DocFile, str(design.get("html") or "")) if design.get("html") else None
    if f is None or f.workspace_id != ctx.workspace.id:
        f = await service.create_file(
            ctx.db,
            workspace_id=ctx.workspace.id,
            name=_name(title, "html"),
            data=data,
            created_by=f"agent:{ctx.agent.id}",
            mime="text/html",
            branch_id=doc.branch_id,
            task_id=doc.task_id,
            agent_id=ctx.agent.id,
            source="generated",
            status="ready",
            folder=await provenance.ai_folder(ctx.db, ctx.workspace.id, doc.branch_id, "report"),
            origin="agent",
        )
    else:
        import hashlib

        await storage.replace(ctx.db, f, data)
        f.size, f.name = len(data), _name(title, "html")
        f.sha256 = hashlib.sha256(data).hexdigest()
        f.updated_at = datetime.now(UTC)
    # The upload check calls it plain text; it is our own page (served only by report_page,
    # in a sandbox, and as a download everywhere else).
    f.mime = "text/html"
    f.kind, f.title, f.text = "report", title[:200], md
    f.summary = (doc.title or title)[:1000]
    await ctx.db.flush()
    return f


async def _make_report(ctx: ToolContext, args: dict[str, Any]) -> str:  # noqa: C901
    from ..doctemplates import FieldError, build, kind_of, to_markdown
    from ..doctemplates.store import DESIGN, brand_for, design_of, sha
    from ..documents import provenance, service
    from ..services import events
    from .doc_tools import _mark_revised
    from .make_doc_tools import _branch, _save
    from .reports import save_report

    fmt = str(args.get("format") or "pdf").lower().strip(". ")
    fmts = REPORT_FORMATS.get(fmt)
    if fmts is None:
        return "Error: format must be pdf, docx or both."
    checked = report_spec.normalize(args)
    asked_fix = False
    if checked.errors:
        asked_fix = True
        again = await _repair(ctx, args, checked.errors)
        if again is not None:
            second = report_spec.normalize(again)
            if len(second.errors) < len(checked.errors) or not second.errors:
                checked = second
    if checked.errors:
        return (
            "Error: the report needs these fixed (nothing was saved):\n- "
            + "\n- ".join(checked.errors[:15])
            + "\nCall make_report again with the whole report, changing only these. Shape: "
            + report_spec.SHAPE
        )
    spec = checked.spec
    branch_id = _branch(ctx)
    lang = spec["language"] or await provenance.folder_lang(ctx.db, ctx.workspace.id, branch_id)
    lang = "ms" if lang == "ms" else "en"
    today = service.today_in(ctx.workspace.timezone)
    brand = await brand_for(ctx.db, branch_id)
    kind = kind_of("report")
    assert kind is not None
    fields = report_render.fields(spec, lang)
    fields["date"] = today.isoformat()
    title = spec["title"]

    prior: Document | None = None
    if ctx.task is not None:  # a retried step (or a second draft) revises, never duplicates
        same = await ctx.db.scalar(
            select(Document).where(Document.task_id == ctx.task.id, Document.title == title)
        )
        if same is not None and design_of(same.values) is not None and same.status != "approved":
            prior = same
    number = prior.number if prior is not None and prior.number else ""
    if not number and kind.prefix:
        number = await service.next_number(ctx.db, ctx.workspace.id, branch_id, kind.prefix, today)
    try:
        model, _notes = build(kind, fields, lang=lang, brand=brand, today=today, number=number)
    except FieldError as e:
        return "Error: the report could not be laid out:\n- " + "\n- ".join(e.problems)
    body = to_markdown(model)
    old = (design_of(prior.values) or {}) if prior is not None else {}
    design = {
        "kind": "report",
        "lang": lang,
        "style": "",
        "sha": sha(body),
        "v": 1,
        "html": old.get("html"),
        "report_id": old.get("report_id"),
    }
    if prior is not None:
        await service.snapshot(ctx.db, prior, f"agent:{ctx.agent.id}", "revised report")
        prior.values, prior.body = {**fields, DESIGN: design}, body
        _mark_revised(prior)
        doc = prior
    else:
        doc = await service.create_document(
            ctx.db,
            workspace_id=ctx.workspace.id,
            branch_id=branch_id,
            template=None,
            title=title,
            values={**fields, DESIGN: design},
            body=body,
            created_by=f"agent:{ctx.agent.id}",
            task_id=ctx.task.id if ctx.task else None,
            agent_id=ctx.agent.id,
        )
        doc.kind = kind.folder
        doc.number = number
    doc.status = "review"
    await ctx.db.flush()
    try:
        files = await _save(ctx, doc, fmts)
    except Exception as e:  # noqa: BLE001 - a drawing problem is reported, not raised
        await ctx.db.rollback()
        return f"Error: could not draw the report ({e.__class__.__name__}: {str(e)[:200]})."

    page = report_render.html_page(spec, lang, brand, today)
    plain = report_render.markdown(spec, lang, [])
    web = await _save_html(ctx, doc, page, title, plain, design)
    links = [
        (
            ("PDF" if f.mime == "application/pdf" else "Word"),
            f"/api/files/{f.id}/download" + ("?inline=1" if f.mime == "application/pdf" else ""),
        )
        for f in files
    ]
    links.append(
        ("Web page" if lang == "en" else "Halaman web", f"/api/agents/report-page/{web.id}")
    )
    summary = " ".join(spec["summary"])
    r, created = await save_report(
        ctx.db,
        ctx.agent,
        ctx.task,
        {
            "title": title,
            "summary": summary if len(summary) <= 600 else summary[:597] + "...",
            "body": report_render.markdown(spec, lang, links),
            "tables": report_render.report_tables(spec, lang),
            "labels": spec["labels"] or ["report"],
        },
        ctx.call_id or "",
    )
    if ctx.task is None and ctx.person and r.owner_user_id is None:
        r.owner_user_id = ctx.person  # made in a person's chat: theirs to see
    doc.values = {**doc.values, DESIGN: {**design, "html": web.id, "report_id": r.id}}
    await ctx.db.commit()
    if created:
        await events.publish(
            ctx.workspace.id,
            "report.created",
            {"report_id": r.id, "agent_id": ctx.agent.id, "title": r.title},
        )
    out = [
        f"Report {'saved' if created else 'updated'}: {title!r} {doc.number or ''} "
        f"[{doc.id}], status review.".replace("  ", " "),
        *[
            f"{label}: [{f.id}] {f.folder}/{f.name} ({url})"
            for (label, url), f in zip(links, files, strict=False)
        ],
        f"Web page: [{web.id}] {web.folder}/{web.name} (/api/agents/report-page/{web.id})",
        f"AI report [{r.id}]: shows in AI reports with {len(r.tables)} table(s).",
    ]
    if checked.fixed:
        out.append("Mended on the way: " + "; ".join(checked.fixed[:6]))
    if asked_fix:
        out.append("Some fields were fixed by a second pass: check the figures still match.")
    if brand is None:
        out.append("No letterhead: the company kit has no company name yet.")
    warnings = report_spec.lint(spec)
    if warnings:
        out.append(
            "Quality check (fix with make_report again if it matters):\n- " + "\n- ".join(warnings)
        )
    out.append("Finish with 2-3 lines: the headline finding and the links (PDF, web page).")
    return "\n".join(out)


# ---------------------------------------------------------------- the tools

_TEXTS = {"type": "array", "items": {"type": "string"}}

REPORT_TOOLS: list[Tool] = [
    Tool(
        "find_relevant_files",
        "Find the files to use",
        "Before a report, summary or answer about a subject: the files most worth reading, "
        "ranked by title, keywords, labels, kind, key facts, full text page by page and "
        "meaning, with why each matched and which pages. Only files you may read. Then "
        "read_file the top ones and cite [title p.N].",
        {
            "type": "object",
            "properties": {
                "query": {"type": "string", "description": "What it is about, in a few words"},
                "company": {"type": "string", "description": "Only this company (name)"},
                "since": {
                    "type": "string",
                    "description": "Only files added since: 2026-11-01, 30d, 3m, this month",
                },
                "kinds": {**_TEXTS, "description": "Only these kinds: invoice, report, policy..."},
                "limit": {
                    "type": "integer",
                    "description": f"1-{MAX_FILES} (default {DEFAULT_FILES})",
                },
            },
            "required": ["query"],
        },
        "low",
        "allow",
        _find_relevant_files,
    ),
    Tool(
        "make_report",
        "Make a report",
        "Make a finished report from facts you found: fill the fields, the server lays it out "
        "the same way every time (PDF on the letterhead, Word, web page with key figures and "
        "charts) and files it in AI reports. summary: 2-6 points, conclusion first. Every "
        "number from your sources or calc, with its unit and period. Tables for lists. "
        "sources: the files used. not_found: what you could not confirm.",
        {
            "type": "object",
            "properties": {
                "title": {"type": "string"},
                "subtitle": {"type": "string"},
                "period": {"type": "string", "description": "e.g. November 2026"},
                "language": {"type": "string", "enum": ["en", "ms"]},
                "summary": {**_TEXTS, "description": "2-6 short points, the main conclusion first"},
                "kpis": {
                    "type": "array",
                    "items": {
                        "type": "object",
                        "properties": {
                            "label": {"type": "string"},
                            "value": {"type": "string", "description": "with its unit: RM 12,400"},
                            "change": {"type": "string", "description": "e.g. +8% vs Oct"},
                            "tone": {"type": "string", "enum": ["good", "bad", "warn", "neutral"]},
                        },
                        "required": ["label", "value"],
                    },
                },
                "sections": {
                    "type": "array",
                    "items": {
                        "type": "object",
                        "properties": {
                            "heading": {"type": "string"},
                            "paragraphs": _TEXTS,
                            "bullets": _TEXTS,
                            "table": {
                                "type": "object",
                                "properties": {
                                    "title": {"type": "string"},
                                    "columns": _TEXTS,
                                    "rows": {"type": "array", "items": {"type": "array"}},
                                },
                            },
                            "chart": {
                                "type": "object",
                                "properties": {
                                    "type": {"type": "string", "enum": ["bar", "line"]},
                                    "title": {"type": "string"},
                                    "unit": {"type": "string"},
                                    "labels": _TEXTS,
                                    "series": {
                                        "type": "array",
                                        "items": {
                                            "type": "object",
                                            "properties": {
                                                "name": {"type": "string"},
                                                "values": {
                                                    "type": "array",
                                                    "items": {"type": "number"},
                                                },
                                            },
                                        },
                                    },
                                },
                            },
                        },
                        "required": ["heading"],
                    },
                },
                "findings": {
                    "type": "array",
                    "items": {
                        "type": "object",
                        "properties": {
                            "text": {"type": "string"},
                            "severity": {"type": "string", "enum": ["high", "medium", "low"]},
                        },
                    },
                },
                "risks": {
                    "type": "array",
                    "items": {
                        "type": "object",
                        "properties": {
                            "text": {"type": "string"},
                            "severity": {"type": "string", "enum": ["high", "medium", "low"]},
                            "mitigation": {"type": "string"},
                        },
                    },
                },
                "recommendations": {
                    "type": "array",
                    "items": {
                        "type": "object",
                        "properties": {
                            "action": {"type": "string"},
                            "owner": {"type": "string"},
                            "due": {"type": "string"},
                        },
                    },
                },
                "sources": {
                    "type": "array",
                    "items": {
                        "type": "object",
                        "properties": {
                            "title": {"type": "string"},
                            "page": {"type": "integer"},
                            "file_id": {"type": "string"},
                        },
                    },
                },
                "not_found": _TEXTS,
                "prepared_for": {"type": "string"},
                "prepared_by": {"type": "string"},
                "confidential": {"type": "boolean"},
                "labels": _TEXTS,
                "format": {"type": "string", "enum": ["pdf", "docx", "both"]},
            },
            "required": ["title", "summary", "sections"],
        },
        "low",
        "allow",
        _make_report,
    ),
]

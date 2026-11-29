"""P150b: designed letters, forms and business documents (agentic/doctemplates).

make_document(kind, fields, language, format) renders a ready template (official letter,
memo, HR letters, quotation, invoice, PO, DO, minutes, report, forms, tender papers) on the
company's letterhead as a PDF and an editable Word file. The model only gives the facts; the
layout, type, tables, totals, signature blocks and page furniture are the template's. The
result is an ordinary Document Studio document (status review, versions, approval, packs),
saved like draft_document's (AI documents/<kind>, same owner, task, run and origin).

document_kinds lists the kinds one line each (cheap) or one kind's fields in full.
"""

import json
import re
from typing import Any

from sqlalchemy import select

from ..doctemplates import FieldError, build, catalogue, kind_of, to_markdown, unknown
from ..doctemplates.store import DESIGN, brand_for, design_of, fields_of, sha
from ..documents import provenance, service
from ..models import Document
from .doc_tools import _checks_text, _doc, _mark_revised
from .tools import Tool, ToolContext

FORMATS = {"pdf": ("pdf",), "docx": ("docx",), "word": ("docx",), "both": ("pdf", "docx")}
MAX_FIELDS_CHARS = 60_000


def _branch(ctx: ToolContext) -> str | None:
    return (ctx.task.branch_id if ctx.task is not None else None) or ctx.agent.branch_id


def _title(k: Any, fields: dict[str, Any], lang: str, number: str) -> str:
    what = k.title(lang)
    about = ""
    for key in ("subject", "title", "meeting", "tender_title", "position"):
        v = fields.get(key)
        if isinstance(v, str) and v.strip():
            about = v.strip()
            break
    who = fields.get("employee") or fields.get("candidate") or fields.get("client")
    if not about and isinstance(who, dict) and who.get("name"):
        about = str(who["name"])
    text = f"{what} - {about}" if about and about.lower() != what.lower() else what
    return re.sub(r"\s+", " ", text)[:180]


def _links(files: list[Any]) -> str:
    return "\n".join(
        f"Saved [{f.id}] {f.folder}/{f.name} (open: /api/files/{f.id}/download?inline=1)"
        for f in files
    )


async def _save(ctx: ToolContext, doc: Document, fmts: tuple[str, ...]) -> list[Any]:
    from ..services import events

    files = []
    for fmt in fmts:
        files.append(await provenance.save_export(ctx.db, doc, fmt, agent_id=ctx.agent.id))
    await ctx.db.commit()
    await events.publish(
        ctx.workspace.id, "document.updated", {"document_id": doc.id, "agent_id": ctx.agent.id}
    )
    return files


async def _make_document(ctx: ToolContext, args: dict[str, Any]) -> str:  # noqa: C901
    fields = args.get("fields")
    if isinstance(fields, str):
        try:
            fields = json.loads(fields)
        except ValueError:
            return "Error: fields must be an object of field name -> value."
    if fields is None:
        fields = {}
    if not isinstance(fields, dict):
        return "Error: fields must be an object of field name -> value."
    if len(json.dumps(fields, ensure_ascii=False, default=str)) > MAX_FIELDS_CHARS:
        return "Error: the fields are too long; split the document or shorten the sections."
    fmts = FORMATS.get(str(args.get("format") or "both").lower().strip(". "))
    if fmts is None:
        return "Error: format must be pdf, docx or both."
    style = str(args.get("style") or "").strip().lower()

    # Revising: the document's own kind, language and fields, with only the changes given.
    prior: Document | None = None
    if args.get("document_id"):
        prior = await _doc(ctx, str(args["document_id"]))
        if prior is None or design_of(prior.values) is None:
            return ("Error: no such designed document for you. Give the document_id that "
                    "make_document returned.")  # fmt: skip
        if prior.status == "approved":
            return f"Error: {prior.title!r} is approved and locked; people must reopen it first."
        d = design_of(prior.values) or {}
        kind = kind_of(str(d["kind"]))
        lang = str(args.get("language") or d.get("lang") or "en")
        style = style or str(d.get("style") or "")
        merged = fields_of(prior.values)
        for key, v in fields.items():
            if v is None:
                merged.pop(key, None)
            else:
                merged[key] = v
        fields = merged
    else:
        kind = kind_of(str(args.get("kind") or ""))
        if kind is None:
            return (f"Error: no document kind {str(args.get('kind') or '')[:40]!r}. "
                    + catalogue())  # fmt: skip
        branch_id = _branch(ctx)
        lang = str(args.get("language") or "").lower() or await provenance.folder_lang(
            ctx.db, ctx.workspace.id, branch_id
        )
    assert kind is not None
    lang = {"bm": "ms", "malay": "ms", "my": "ms", "english": "en"}.get(lang, lang)
    branch_id = prior.branch_id if prior is not None else _branch(ctx)
    today = service.today_in(ctx.workspace.timezone)
    fields = dict(fields)
    fields.setdefault("date", today.isoformat())  # a re-export later keeps the letter's date
    brand = await brand_for(ctx.db, branch_id)
    number = prior.number if prior is not None else ""
    if prior is None and kind.prefix and not (fields.get("ref") or fields.get("number")):
        number = await service.next_number(ctx.db, ctx.workspace.id, branch_id, kind.prefix,
                                           today)  # fmt: skip
    try:
        model, notes = build(kind, fields, lang=lang, brand=brand, today=today, number=number,
                             style=style)  # fmt: skip
    except FieldError as e:
        return (f"Error: {kind.id} needs these fixed (nothing was saved):\n- "
                + "\n- ".join(e.problems)
                + f"\ndocument_kinds(kind='{kind.id}') shows every field.")  # fmt: skip
    body = to_markdown(model)
    design = {"kind": kind.id, "lang": lang, "style": style, "sha": sha(body), "v": 1}
    values = {**fields, DESIGN: design}
    title = str(args.get("title") or "").strip()[:200] or (
        prior.title if prior is not None else _title(kind, fields, lang, number)
    )
    if prior is None and ctx.task is not None:  # a retried step revises, never duplicates
        same = await ctx.db.scalar(
            select(Document).where(Document.task_id == ctx.task.id, Document.title == title)
        )
        if same is not None and design_of(same.values) is not None and same.status != "approved":
            prior = same
            number = same.number or number
    if prior is not None:
        await service.snapshot(ctx.db, prior, f"agent:{ctx.agent.id}",
                               str(args.get("note") or "revised"))  # fmt: skip
        if not prior.number and number:
            prior.number = number
        if number != (prior.number or ""):  # the retried step keeps the first number
            model, _ = build(kind, fields, lang=lang, brand=brand, today=today,
                             number=prior.number or "", style=style)  # fmt: skip
            body = to_markdown(model)
            values[DESIGN] = {**design, "sha": sha(body)}
        prior.values, prior.body, prior.title = values, body, title
        _mark_revised(prior)
        doc = prior
        made = "Revised"
    else:
        doc = await service.create_document(
            ctx.db,
            workspace_id=ctx.workspace.id,
            branch_id=branch_id,
            template=None,
            title=title,
            values=values,
            body=body,
            created_by=f"agent:{ctx.agent.id}",
            task_id=ctx.task.id if ctx.task else None,
            agent_id=ctx.agent.id,
        )
        doc.kind = kind.folder
        doc.number = number
        made = "Made"
    doc.status = "review" if args.get("ready_for_review", True) else "draft"
    await ctx.db.flush()
    try:
        files = await _save(ctx, doc, fmts)
    except Exception as e:  # noqa: BLE001 - a rendering problem is reported, not raised
        await ctx.db.rollback()
        return f"Error: could not draw the document ({e.__class__.__name__}: {str(e)[:200]})."
    r = await service.render(ctx.db, doc)
    out = [
        f"{made} {kind.title(lang)} {doc.number or ''} {title!r} [{doc.id}] "
        f"({model.theme.name} style, {lang}), status {doc.status}.".replace("  ", " "),
        _links(files),
        _checks_text(r),
    ]
    if brand is None:
        out.append("No letterhead: the company kit has no company name yet (ask a person to "
                   "fill in Company kit; never type the company's details yourself).")  # fmt: skip
    left = unknown(kind, fields_of(values))
    if left:
        out.append(f"Not used by {kind.id} (check the names): " + ", ".join(left[:12]))
    if notes:
        out.append("Note: " + "; ".join(notes))
    out.append(f"To change it: make_document(document_id='{doc.id}', fields={{only what "
               "changes}}). A person reviews and approves it.")  # fmt: skip
    return "\n".join(x for x in out if x)


async def _document_kinds(ctx: ToolContext, args: dict[str, Any]) -> str:
    return catalogue(str(args.get("query") or ""), str(args.get("kind") or ""))


MAKE_DOC_TOOLS: list[Tool] = [
    Tool(
        "make_document",
        "Make a designed document",
        "Make a finished, designed document from a ready template on the company letterhead "
        "(PDF + editable Word): official letter / surat rasmi, memo, offer / warning / show "
        "cause / confirmation / termination letter, form, quotation, invoice, purchase order, "
        "delivery order, minutes, report, and tender papers (declaration, company profile, "
        "technical proposal, compliance matrix, price schedule, project plan: always formal "
        "black-on-white). Give only the facts as fields; never write layout. Use this for any "
        "letter or form instead of draft_document. document_kinds shows the fields. To change "
        "one, pass its document_id and only the fields that change.",
        {
            "type": "object",
            "properties": {
                "kind": {
                    "type": "string",
                    "description": "e.g. letter, quotation, "
                    "offer_letter, minutes, technical_proposal",
                },  # fmt: skip
                "fields": {
                    "type": "object",
                    "description": "The facts, by field name (document_kinds(kind=...) lists them)",
                },  # fmt: skip
                "language": {"type": "string", "enum": ["en", "ms"]},
                "format": {"type": "string", "enum": ["pdf", "docx", "both"]},
                "style": {
                    "type": "string",
                    "enum": ["corporate", "classic", "formal"],
                    "description": "Optional; tender submissions are always formal",
                },
                "title": {"type": "string"},
                "document_id": {"type": "string", "description": "Revise this one"},
                "note": {"type": "string", "description": "What changed (revisions)"},
            },
        },
        "low",
        "allow",
        _make_document,
    ),
    Tool(
        "document_kinds",
        "Document kinds",
        "The designed document kinds make_document can make, one line each with the fields "
        "it needs (* = required). Give kind='quotation' for one kind's fields and an "
        "example, or query='hr' to filter.",
        {
            "type": "object",
            "properties": {"query": {"type": "string"}, "kind": {"type": "string"}},
        },  # fmt: skip
        "low",
        "allow",
        _document_kinds,
    ),
]

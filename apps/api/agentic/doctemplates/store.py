"""The office side: a designed document is a normal Document (Document Studio), so review,
approval, versions, packs, export_document and the AI folder all work as before.

Document.values holds the fields the model gave plus "_design" {kind, lang, style, sha}.
Document.body holds the plain markdown copy (preview, search, checks). Exporting a document
with "_design" draws it with this package (service.export calls render_document); when a
person has since rewritten the text in Document Studio (the body no longer matches "sha"),
their text wins and the office's usual renderer prints it.
"""

import hashlib
from typing import Any

from sqlalchemy.ext.asyncio import AsyncSession

from . import build, kind_of, render, to_markdown
from .model import Doc
from .style import Brand

DESIGN = "_design"


def sha(text: str) -> str:
    return hashlib.sha256((text or "").encode("utf-8")).hexdigest()[:24]


def design_of(values: dict[str, Any] | None) -> dict[str, Any] | None:
    d = (values or {}).get(DESIGN)
    return d if isinstance(d, dict) and kind_of(str(d.get("kind") or "")) else None


def fields_of(values: dict[str, Any] | None) -> dict[str, Any]:
    return {k: v for k, v in (values or {}).items() if not k.startswith("_")}


async def brand_for(db: AsyncSession, branch_id: str | None) -> Brand | None:
    from ..documents import service

    kit = await service.kit_data(db, branch_id)
    if not (kit.get("legal_name") or kit.get("trading_name")):
        return None
    return Brand.from_kit(kit, await service.kit_logo(db, branch_id))


async def doc_model(db: AsyncSession, doc: Any) -> Doc | None:
    """The Doc a saved document draws, or None when it is not (or no longer) designed."""
    from ..documents import service
    from ..models import Workspace

    d = design_of(doc.values)
    if d is None:
        return None
    k = kind_of(str(d["kind"]))
    assert k is not None
    ws = await db.get(Workspace, doc.workspace_id)
    built, _ = build(
        k,
        fields_of(doc.values),
        lang=str(d.get("lang") or "en"),
        brand=await brand_for(db, doc.branch_id),
        today=service.today_in(ws.timezone if ws else None),
        number=doc.number or "",
        style=str(d.get("style") or ""),
    )
    return built


async def render_document(
    db: AsyncSession, doc: Any, fmt: str, numbered: bool = True
) -> bytes | None:
    """PDF or Word bytes for a designed document; None = print it the usual way (not
    designed, or a person rewrote its text since)."""
    d = design_of(doc.values)
    if d is None or fmt not in ("pdf", "docx") or d.get("sha") != sha(doc.body or ""):
        return None
    model = await doc_model(db, doc)
    if model is None:
        return None
    model.numbered = numbered
    model.title = doc.title or model.title
    return render(model, fmt)


async def refresh_body(db: AsyncSession, doc: Any) -> None:
    """After the fields change: the plain copy and its fingerprint follow (unless a person
    rewrote the text in Document Studio: then their text stays as it is)."""
    d = design_of(doc.values)
    if d is None or (d.get("sha") and d.get("sha") != sha(doc.body or "")):
        return
    model = await doc_model(db, doc)
    if model is None:
        return
    doc.body = to_markdown(model)
    doc.values = {**(doc.values or {}), DESIGN: {**d, "sha": sha(doc.body)}}

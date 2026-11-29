"""P150b: designed letters, forms and business documents from ready templates.

The model never lays out a document. It picks a kind (document_kinds lists them, one line
each) and gives the facts as fields (make_document); this package turns them into a
finished PDF and an editable Word file that look like a professional office made them:

- style.py: three themes (corporate, classic, formal black-on-white for tenders), the
  letterhead built from the company kit (never from code), the type scale.
- model.py: the document model both renderers draw (letterhead, cover, refs, parties,
  tables with totals, notes, signature blocks and boxes, form grids, Gantt charts...).
- pdf.py (fpdf2) and docx.py (python-docx): pure Python, already in the image. No
  LibreOffice, WeasyPrint or Typst (they need large system packages). The PDF has bookmarks
  and a contents page with real page numbers; the Word file has real styles, a first-page
  letterhead, a running header and Page X of Y fields.
- letters.py, commerce.py, office.py, tender.py: the templates (EN and BM), each with a
  short spec: when to use it, the fields (* = required) and its layout.

Design references (re-implemented, nothing copied): Malaysian surat rasmi guides (e.g. the
public-sector and university letter guides: Arial 11-12, justified, refs top right, bold
capital PERKARA, numbering from the second paragraph, s.k.), the office's own tender build
kit (tender-fulfillment: black text, grey header cells, bordered cover, the tender ref on
every page), and open-source document templates (Typst invoice-maker and letter templates,
docxtpl/HTML print invoices) for the corporate item tables and totals.
"""

import json
from datetime import date
from typing import Any

from . import commerce, letters, office, tender
from .common import Ctx, FieldError, to_markdown
from .model import Doc
from .spec import Kind
from .style import THEMES, Brand, theme_for

KINDS: dict[str, Kind] = {
    k.id: k for k in (*letters.KINDS, *commerce.KINDS, *office.KINDS, *tender.KINDS)
}
GROUPS = ("letters", "hr", "commerce", "office", "tender")
ALIASES = {
    "surat": "letter", "surat_rasmi": "letter", "official_letter": "letter",
    "offer": "offer_letter", "surat_tawaran": "offer_letter",
    "warning": "warning_letter", "surat_amaran": "warning_letter",
    "show_cause": "show_cause_letter", "surat_tunjuk_sebab": "show_cause_letter",
    "confirmation": "confirmation_letter", "termination": "termination_letter",
    "resignation": "termination_letter", "form": "hr_form", "borang": "hr_form",
    "quote": "quotation", "sebut_harga": "quotation", "invois": "invoice",
    "po": "purchase_order", "do": "delivery_order", "minit": "minutes", "mom": "minutes",
    "laporan": "report", "declaration": "tender_declaration", "surat_akuan": "tender_declaration",
    "profile": "company_profile", "proposal": "technical_proposal",
    "kertas_cadangan": "technical_proposal", "compliance": "compliance_matrix",
    "bq": "price_schedule", "jadual_harga": "price_schedule", "plan": "project_plan",
    "gantt": "project_plan",
}  # fmt: skip


def kind_of(name: str) -> Kind | None:
    key = str(name or "").strip().lower().replace("-", "_").replace(" ", "_")
    return KINDS.get(key) or KINDS.get(ALIASES.get(key, ""))


def _empty(v: Any) -> bool:
    return v is None or (isinstance(v, str | list | dict) and not v)


def validate(k: Kind, fields: dict[str, Any], lang: str) -> list[str]:
    """Every problem at once, short, so the model fixes them in one call."""
    problems: list[str] = []
    if lang not in ("en", "ms"):
        problems.append("language must be en or ms")
    for f in k.fields:
        v = fields.get(f.key)
        if f.required and _empty(v):
            problems.append(f"{f.key} is required ({f.type}{': ' + f.hint if f.hint else ''})")
            continue
        if _empty(v):
            continue
        if f.type == "items":
            if not isinstance(v, list) or not all(isinstance(x, dict) for x in v):
                problems.append(f"{f.key} must be a list of objects {{description, qty, unit, "
                                "unit_price}")  # fmt: skip
            elif not any(str(x.get("description") or "").strip() for x in v):
                problems.append(f"{f.key}: every line needs a description")
        elif f.type in ("rows", "sections") and (
            not isinstance(v, list) or not all(isinstance(x, dict) for x in v)
        ):
            problems.append(f"{f.key} must be a list of objects ({f.hint or f.type})")
        elif f.type == "date" and isinstance(v, str):
            try:
                date.fromisoformat(v.strip()[:10])
            except ValueError:
                problems.append(f"{f.key} must be a date YYYY-MM-DD (got {v[:20]!r})")
        elif f.type == "list" and not isinstance(v, list | str):
            problems.append(f"{f.key} must be a list of strings")
    if k.id == "project_plan":
        for i, p in enumerate(fields.get("phases") or [], 1):
            if isinstance(p, dict):
                for key in ("start", "end"):
                    try:
                        date.fromisoformat(str(p.get(key) or "")[:10])
                    except ValueError:
                        problems.append(f"phases[{i}].{key} must be a date YYYY-MM-DD")
    return problems


def unknown(k: Kind, fields: dict[str, Any]) -> list[str]:
    known = {f.key for f in k.fields} | {"date", "ref", "signatory", "number"}
    return [x for x in fields if x not in known and not x.startswith("_")]


def theme_name(k: Kind, style: str = "") -> str:
    """Tender submissions are always formal; the others take the style asked for."""
    if k.locked or k.group == "tender" and style not in THEMES:
        return "formal"
    return style if style in THEMES else k.theme


def build(
    k: Kind,
    fields: dict[str, Any],
    *,
    lang: str = "en",
    brand: Brand | None = None,
    today: date | None = None,
    number: str = "",
    style: str = "",
) -> tuple[Doc, list[str]]:
    problems = validate(k, fields, lang)
    if problems:
        raise FieldError(problems)
    th = theme_for(theme_name(k, style), brand.accent if brand else None)
    c = Ctx(k.id, dict(fields), lang, th, brand, today or date.today(), number)
    return k.build(c), c.notes


def render(doc: Doc, fmt: str) -> bytes:
    if fmt == "pdf":
        from .pdf import render as pdf

        return pdf(doc)
    if fmt == "docx":
        from .docx import render as word

        return word(doc)
    raise ValueError("format must be pdf or docx")


# ---------------------------------------------------------------- the catalogue


def _req(k: Kind) -> str:
    return ", ".join(f.key + "*" for f in k.fields if f.required)


def catalogue(query: str = "", kind: str = "") -> str:
    """One line per kind (cheap), or one kind in full with an example."""
    if kind:
        k = kind_of(kind)
        if k is None:
            return f"No kind {kind!r}. Kinds: " + ", ".join(KINDS)
        lines = [f"{k.id}: {k.title_en} / {k.title_ms} ({theme_name(k)} style"
                 + (", always formal" if k.locked else "") + f"). {k.use}"]  # fmt: skip
        if k.sections:
            lines.append(f"Layout: {k.sections}.")
        lines.append("Fields (* required):")
        for f in k.fields:
            lines.append(f"- {f.key}{'*' if f.required else ''} ({f.type})"
                         + (f": {f.hint}" if f.hint else ""))  # fmt: skip
        lines.append(
            "Company name, registration no., address, logo, bank and signatory come "
            "from the company kit; do not type them. Missing facts: write [[What is "
            "needed]]."
        )
        if k.example:
            lines.append("Example fields: " + json.dumps(k.example, ensure_ascii=False))
        return "\n".join(lines)
    q = query.strip().lower()
    out = []
    for g in GROUPS:
        rows = [k for k in KINDS.values() if k.group == g]
        if q:
            rows = [k for k in rows if q in f"{k.id} {k.title_en} {k.title_ms} {k.use}".lower()]
        for k in rows:
            out.append(f"- {k.id} [{g}]: {k.title_en} / {k.title_ms}. {k.use} Needs: {_req(k)}")
    if not out:
        return f"No kind matches {query!r}. Call document_kinds with no query for all."
    return (
        "Document kinds (make_document(kind, fields, language en|ms, format pdf|docx|both); "
        "document_kinds(kind=...) shows every field):\n" + "\n".join(out)
    )


__all__ = [
    "GROUPS",
    "KINDS",
    "Brand",
    "Doc",
    "FieldError",
    "Kind",
    "build",
    "catalogue",
    "kind_of",
    "render",
    "to_markdown",
    "unknown",
    "validate",
]

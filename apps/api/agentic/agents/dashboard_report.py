"""P169: make_dashboard_report: any report with figures in the ZON BATU PAHAT layout (Fitri, 2 Dec
2026: "enhance the reporting skills ... like the dashboard report and any kind of report").

The model supplies the figures (from its tools: never estimated) as a small spec; this draws it the
same way every time: a dark header band, key figure tiles, tables with a total row and red cells
where something is short, sections of text or points, the remarks box and the data checks. So a
small model gives the same report as a large one, in English or Malay.
"""

from __future__ import annotations

import asyncio
from typing import Any

from ..documents import provenance, service
from .guard_report_pdf import (
    DARK,
    INK,
    MUTED,
    ORANGE,
    RED,
    TEAL,
    WHITE,
    _Doc,
    _remark,
    _section,
    _table,
    _tiles,
)
from .tools import Tool, ToolContext

TONES = {"good": TEAL, "ok": TEAL, "warn": ORANGE, "bad": RED, "neutral": DARK, "info": DARK}
MAX_TILES = 12
MAX_SECTIONS = 10
MAX_ROWS = 300
MAX_COLS = 12
MAX_CELL = 300


class SpecError(ValueError):
    pass


def _s(v: Any, cap: int = MAX_CELL) -> str:
    return " ".join(str("" if v is None else v).split())[:cap]


def check(spec: dict[str, Any]) -> dict[str, Any]:
    """The spec cleaned and bounded, or SpecError saying what to fix."""
    if not isinstance(spec, dict):
        raise SpecError("spec must be an object")
    title = _s(spec.get("title"), 160)
    if not title:
        raise SpecError("spec.title is required")
    tiles = []
    for t in (spec.get("tiles") or [])[:MAX_TILES]:
        if not isinstance(t, dict) or not _s(t.get("value")) or not _s(t.get("label")):
            raise SpecError("each tile needs value and label")
        tone = str(t.get("tone") or "neutral").lower()
        tiles.append(
            {
                "value": _s(t["value"], 24),
                "label": _s(t["label"], 60),
                "tone": tone if tone in TONES else "neutral",
            }
        )
    sections = []
    for n, sec in enumerate((spec.get("sections") or [])[:MAX_SECTIONS], 1):
        if not isinstance(sec, dict):
            raise SpecError(f"section {n} must be an object")
        cols = [_s(c, 60) for c in (sec.get("columns") or [])][:MAX_COLS]
        rows = []
        for r in (sec.get("rows") or [])[:MAX_ROWS]:
            if not isinstance(r, list):
                raise SpecError(f"section {n}: each row is a list of cells")
            cells = [_s(c) for c in r][: len(cols) or MAX_COLS]
            if cols and len(cells) < len(cols):
                cells += [""] * (len(cols) - len(cells))
            rows.append(cells)
        if rows and not cols:
            raise SpecError(f"section {n}: rows need columns")
        total = [_s(c) for c in (sec.get("total") or [])][: len(cols)]
        if total and len(total) < len(cols):
            total += [""] * (len(cols) - len(total))
        warn = set()
        for h in sec.get("highlight") or []:
            if isinstance(h, list) and len(h) == 2 and all(isinstance(x, int) for x in h):
                warn.add((h[0], h[1]))
        sections.append(
            {
                "title": _s(sec.get("title"), 120),
                "text": _s(sec.get("text"), 3000),
                "bullets": [_s(b, 600) for b in (sec.get("bullets") or [])][:40],
                "columns": cols,
                "rows": rows,
                "total": total,
                "warn": warn,
            }
        )
    remarks = [
        {"title": _s(r.get("title"), 120), "body": _s(r.get("body"), 3000)}
        for r in (spec.get("remarks") or [])[:12]
        if isinstance(r, dict) and _s(r.get("body"))
    ]
    return {
        "org": _s(spec.get("org"), 120),
        "title": title,
        "subtitle": _s(spec.get("subtitle"), 200),
        "tiles": tiles,
        "sections": sections,
        "remarks_title": _s(spec.get("remarks_title"), 120),
        "remarks": remarks,
        "checks": [_s(c, 500) for c in (spec.get("checks") or [])][:20],
        "footer": _s(spec.get("footer"), 200),
        "lang": "ms" if str(spec.get("lang") or "").lower().startswith("ms") else "en",
    }


def _widths(cols: list[str], rows: list[list[str]]) -> list[float]:
    """Column widths in mm that fill the page, by how long each column's longest text is."""
    longest = []
    for i, c in enumerate(cols):
        vals = [len(c)] + [len(r[i]) for r in rows[:80] if i < len(r)]
        longest.append(min(max(vals), 40))
    weights = [max(6, n) for n in longest]
    weights[0] = max(weights[0], 14)
    total = sum(weights)
    return [186 * w / total for w in weights]


def _numeric(rows: list[list[str]], i: int) -> bool:
    vals = [r[i] for r in rows if i < len(r) and r[i]]
    num = sum(
        1
        for v in vals
        if v.replace(",", "")
        .replace(".", "")
        .replace("%", "")
        .replace("-", "")
        .replace("+", "")
        .replace("RM", "")
        .strip()
        .isdigit()
    )
    return bool(vals) and num >= len(vals) * 0.7


def render(spec: dict[str, Any]) -> bytes:
    lab = {
        "en": {
            "remarks": "ADDITIONAL REMARKS",
            "checks": "DATA CHECKS (TO CONFIRM)",
            "auto": "Generated automatically",
        },
        "ms": {
            "remarks": "CATATAN TAMBAHAN",
            "checks": "SEMAKAN DATA (PERLU DISAHKAN)",
            "auto": "Dokumen dijana secara automatik",
        },
    }[spec["lang"]]
    pdf = _Doc(spec["footer"] or f"{lab['auto']} • {spec['org'] or spec['title']}")
    pdf.alias_nb_pages()
    pdf.set_title(spec["title"])
    pdf.add_page()
    # header band
    pdf.set_fill_color(*DARK)
    h = 27 if spec["org"] else 21
    pdf.rect(12, 12, 186, h, style="F", round_corners=True, corner_radius=2.5)
    y = 15
    if spec["org"]:
        pdf.set_xy(12, y)
        pdf.font(16, "B", WHITE)
        pdf.cell(186, 8, pdf.t(spec["org"]), align="C")
        y += 8.5
    pdf.set_xy(12, y)
    pdf.font(
        10 if spec["org"] else 14,
        "" if spec["org"] else "B",
        (214, 234, 238) if spec["org"] else WHITE,
    )
    pdf.cell(186, 5 if spec["org"] else 7, pdf.t(spec["title"]), align="C")
    if spec["subtitle"]:
        pdf.set_xy(12, y + 6)
        pdf.font(9, "B", (214, 234, 238))
        pdf.cell(186, 5, pdf.t(spec["subtitle"]), align="C")
    pdf.set_y(12 + h + 4)
    if spec["tiles"]:
        _tiles(pdf, [(t["value"], t["label"], TONES[t["tone"]]) for t in spec["tiles"]])
    for n, sec in enumerate(spec["sections"], 1):
        if sec["title"]:
            _section(pdf, f"{n:02d} | {sec['title']}")
        if sec["text"]:
            pdf.set_x(16)
            pdf.font(8.5, "", INK)
            pdf.multi_cell(178, 4.4, pdf.t(sec["text"]), markdown=True)
            pdf.ln(1.5)
        for b in sec["bullets"]:
            pdf.set_x(18)
            pdf.font(8.5, "", INK)
            pdf.multi_cell(176, 4.4, pdf.t(f"• {b}"), markdown=True)
        if sec["rows"]:
            cols = sec["columns"]
            align = ["L"] + ["C" if _numeric(sec["rows"], i) else "L" for i in range(1, len(cols))]
            _table(
                pdf,
                cols,
                sec["rows"],
                _widths(cols, sec["rows"]),
                align=align,
                total=sec["total"] or None,
                warn=sec["warn"],
                size=8 if len(cols) <= 8 else 7.2,
            )
    if spec["remarks"]:
        pdf.ln(3)
        if pdf.get_y() > 240:
            pdf.add_page()
        pdf.set_x(12)
        pdf.font(11, "B", DARK)
        pdf.cell(186, 7, pdf.t(spec["remarks_title"] or lab["remarks"]), align="C")
        pdf.ln(9)
        for r in spec["remarks"]:
            _remark(pdf, r["title"].upper() if r["title"] else "", r["body"])
    if spec["checks"]:
        _remark(pdf, lab["checks"], " ".join(f"({i}) {c}" for i, c in enumerate(spec["checks"], 1)))
    pdf.set_text_color(*MUTED)
    return bytes(pdf.output())


async def _make(ctx: ToolContext, args: dict[str, Any]) -> str:
    try:
        spec = check(args.get("spec") or args)
    except SpecError as e:
        return f"Error: {e}. Fix the spec and call make_dashboard_report again."
    pdf = await asyncio.to_thread(render, spec)
    name = _s(args.get("name"), 150) or f"{spec['title'][:120]}.pdf"
    if not name.lower().endswith(".pdf"):
        name += ".pdf"
    folder = await provenance.ai_folder(ctx.db, ctx.workspace.id, ctx.agent.branch_id, "file")
    f = await service.create_file(
        ctx.db,
        workspace_id=ctx.workspace.id,
        name=name,
        data=pdf,
        created_by=f"agent:{ctx.agent.id}",
        branch_id=ctx.agent.branch_id,
        task_id=ctx.task.id if ctx.task else None,
        agent_id=ctx.agent.id,
        source="generated",
        status="ready",
        folder=folder,
    )
    f.title = spec["title"]
    f.summary = " | ".join(f"{t['label']}: {t['value']}" for t in spec["tiles"])[:1000]
    await ctx.db.commit()
    return (
        f"Saved [{f.id}] {f.name} (folder {f.folder}). Link it for the person as "
        f"[{f.name}](/api/files/{f.id}/download?inline=1)."
    )


SPEC_SCHEMA = {
    "type": "object",
    "properties": {
        "org": {"type": "string", "description": "company or zone shown big in the header"},
        "title": {"type": "string", "description": "report title, e.g. LAPORAN KEHADIRAN ..."},
        "subtitle": {
            "type": "string",
            "description": "period | scope, e.g. 01 - 30 NOVEMBER 2026 | 10 LOKASI",
        },
        "lang": {"type": "string", "enum": ["en", "ms"]},
        "tiles": {
            "type": "array",
            "description": "6-12 key figures, each from your tools (never estimated)",
            "items": {
                "type": "object",
                "properties": {
                    "value": {"type": "string"},
                    "label": {"type": "string"},
                    "tone": {"type": "string", "enum": ["good", "warn", "bad", "neutral"]},
                },
                "required": ["value", "label"],
            },
        },
        "sections": {
            "type": "array",
            "description": "the table by entity first (with total), then exceptions and causes",
            "items": {
                "type": "object",
                "properties": {
                    "title": {"type": "string"},
                    "text": {"type": "string", "description": "a paragraph; **bold** allowed"},
                    "bullets": {"type": "array", "items": {"type": "string"}},
                    "columns": {"type": "array", "items": {"type": "string"}},
                    "rows": {
                        "type": "array",
                        "items": {"type": "array", "items": {"type": "string"}},
                    },
                    "total": {"type": "array", "items": {"type": "string"}},
                    "highlight": {
                        "type": "array",
                        "description": "[row, column] cells shown red (short, late, over), counted "
                        "from 0",
                        "items": {"type": "array", "items": {"type": "integer"}},
                    },
                },
            },
        },
        "remarks_title": {"type": "string"},
        "remarks": {
            "type": "array",
            "items": {
                "type": "object",
                "properties": {"title": {"type": "string"}, "body": {"type": "string"}},
                "required": ["body"],
            },
        },
        "checks": {
            "type": "array",
            "items": {"type": "string"},
            "description": "figures that do not add up, to confirm",
        },
        "footer": {"type": "string"},
    },
    "required": ["title"],
}

DASHBOARD_TOOLS = [
    Tool(
        "make_dashboard_report",
        "Dashboard report (one page)",
        "Draw a report with figures as a designed PDF dashboard, the ZON BATU PAHAT layout: dark "
        "header (org, title, period), key figure tiles (green good, orange watch, red bad), "
        "tables with a total row and red cells, sections of text or points (findings, shortfalls "
        "and their exact causes), the remarks box and data checks. Use it for attendance, sales, "
        "claims, stock, tenders, KPIs: any report people read at a glance. Get every figure from "
        "your tools first (files, Prima, calc); write the labels in the person's language. For "
        "JA attendance listings use guard_attendance_report instead.",
        {
            "type": "object",
            "properties": {
                "spec": SPEC_SCHEMA,
                "name": {"type": "string", "description": "file name (optional)"},
            },
            "required": ["spec"],
        },
        "low",
        "allow",
        _make,
    ),
]

"""P167: guard_attendance_report: JA's attendance listing (and the clocking deductions) turned into
the ZON BATU PAHAT style report by code, in one call.

Fitri, 2 Dec 2026: another AI wrote the Padang Terap report as a long Word file, guessed the cause
of the shortfall and mixed up deductions. Here the counting, the shortfall and its cause come from
agents/guard_listing (read by position, checked against the printed totals) and the PDF from
agents/guard_report_pdf, so a small model gives the same report as a large one. The model only
explains the figures it is handed.
"""

from __future__ import annotations

import asyncio
from typing import Any

from ..documents import provenance, service
from ..models import DocFile
from . import guard_listing as gl
from .doc_tools import HELD_BACK, _file
from .guard_report_pdf import render, summary_text
from .tools import Tool, ToolContext

MAX_BYTES = 20 * 1024 * 1024
MAX_FILES = 8


async def _bytes(ctx: ToolContext, file_id: str) -> tuple[DocFile, bytes] | str:
    from ..documents import storage

    f = await _file(ctx, file_id)
    if f is None:
        return f"Error: no such file {file_id[:60]!r} for you (use the ids of the attached files)."
    if f.quarantined:
        return HELD_BACK.format(name=f.name)
    if not f.name.lower().endswith(".pdf"):
        return (
            f"Error: {f.name} is not a PDF (JA's attendance listing and the deductions are PDFs)."
        )
    if (f.size or 0) > MAX_BYTES:
        return f"Error: {f.name} is larger than {MAX_BYTES // (1024 * 1024)} MB."
    try:
        return f, await storage.read(ctx.db, f)
    except storage.StorageError as e:
        return f"Error: {f.name}: {e}"


def _read(data: bytes) -> tuple[str, Any]:
    """("listing", Listing) | ("deductions", (rows, totals)) | ("none", reason)."""
    try:
        return "listing", gl.parse_listing(data)
    except gl.ListingError as e:
        why = str(e)
    rows, totals = gl.parse_deduction_file(data)
    if rows:
        return "deductions", (rows, totals)
    return "none", why


async def _report(ctx: ToolContext, args: dict[str, Any]) -> str:
    ids = [str(x) for x in (args.get("file_ids") or []) if str(x).strip()][:MAX_FILES]
    if not ids:
        return (
            "Error: give file_ids: the JA 'Attendance Listing Type 2' PDF and, if there is one, "
            "the clocking deductions PDF (Tolakan bagi pelanggaran rondaan dan clocking)."
        )
    listing: gl.Listing | None = None
    first: DocFile | None = None
    deductions: list[gl.Deduction] = []
    totals: list[gl.DeductionTotal] = []
    skipped: list[str] = []
    for fid in ids:
        got = await _bytes(ctx, fid)
        if isinstance(got, str):
            return got
        f, data = got
        kind, val = await asyncio.to_thread(_read, data)
        if kind == "listing":
            if listing is None:
                listing, first = val, f
            else:  # a second listing of the same zone and month: its sites are added
                listing.sites.extend(val.sites)
        elif kind == "deductions":
            deductions.extend(val[0])
            totals.extend(val[1])
        else:
            skipped.append(f"{f.name}: {val}")
    if listing is None or first is None:
        return (
            "Error: none of these files is a JA attendance listing (Attendance Listing Type 2). "
            + (" ".join(skipped))
        )
    analysis = await asyncio.to_thread(gl.analyse, listing, deductions, totals)
    pdf = await asyncio.to_thread(render, analysis)
    zone = listing.zone or "Zon"
    month = listing.month.replace("/", "-") or "bulan"
    name = str(args.get("name") or "").strip() or f"Laporan Kehadiran {zone} {month}.pdf"
    if not name.lower().endswith(".pdf"):
        name += ".pdf"
    folder = first.folder or await provenance.ai_folder(
        ctx.db, ctx.workspace.id, first.branch_id or ctx.agent.branch_id, "file"
    )
    out = await service.create_file(
        ctx.db,
        workspace_id=ctx.workspace.id,
        name=name[:200],
        data=pdf,
        created_by=f"agent:{ctx.agent.id}",
        branch_id=first.branch_id or ctx.agent.branch_id,
        task_id=ctx.task.id if ctx.task else None,
        agent_id=ctx.agent.id,
        source="generated",
        status="ready",
        folder=folder,
        department_id=first.department_id,
        owner_user_id=first.owner_user_id,
    )
    out.restricted = first.restricted
    out.title = name.rsplit(".", 1)[0]
    out.summary = summary_text(analysis)[:1000]
    out.fields = {"Made from": ", ".join(ids)}
    await ctx.db.commit()
    note = f"\nNot read: {'; '.join(skipped)}" if skipped else ""
    return (
        f"Saved [{out.id}] {out.name} (folder {out.folder}). Link it for the person as "
        f"[{out.name}](/api/files/{out.id}/download?inline=1).\n"
        "Figures, shortfalls and causes below come from the files themselves; report them as "
        "they are, do not add causes or totals of your own.\n\n"
        f"{summary_text(analysis)}{note}"
    )


GUARD_REPORT_TOOLS = [
    Tool(
        "guard_attendance_report",
        "Guard attendance report from JA files",
        "Make the monthly guard attendance report (the ZON BATU PAHAT layout: key figures, table "
        "by "
        "location, every shortfall with its exact day, shift and cause, leave and absence by "
        "guard, "
        "relief guards, clocking deductions, billing remark and data checks) from JA's 'Attendance "
        "Listing Type 2' PDF, plus the clocking deductions PDF when given. Everything is counted "
        "by code, not estimated. Use this whenever such files are attached or named, instead of "
        "reading and counting them yourself. Saves a PDF and returns its link and the findings.",
        {
            "type": "object",
            "properties": {
                "file_ids": {
                    "type": "array",
                    "items": {"type": "string"},
                    "description": "the attendance listing PDF(s) and any clocking deductions PDF",
                },
                "name": {"type": "string", "description": "file name (optional)"},
            },
            "required": ["file_ids"],
        },
        "low",
        "allow",
        _report,
    ),
]

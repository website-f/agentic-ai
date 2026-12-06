"""P177a: file conversions, smaller files and new spreadsheets, straight from chat.

Fitri (7 Dec 2026): "some of the work is blocked due to non scope but actually it is within
scope like convert some files, generate some report and so on, so wire this up". Until now
converting a file meant run_python, which needs a code sandbox and a person's approval (so it
never ran in chat) and is off for staff twins. These tools need neither: the conversions are
done here with the libraries the office already uses (PDFium, pypdf, python-docx, openpyxl,
fpdf2, Pillow), and every result is a NEW file (the original stays):

- convert_file: PDF to Word, Excel, text or pictures; Word, PowerPoint, Excel, CSV and text
  to PDF; Excel to CSV and back; Word or Excel tables to Excel or Word; pictures to PDF (one
  or several into one PDF) or to PNG/JPG. A converted document keeps its text and tables,
  not its exact layout (the result says so).
- compress_file: the same file, smaller (documents/compress: same format, checked).
- make_spreadsheet: a new Excel (or CSV) file from columns and rows the agent fills, numbers
  stored as numbers, simple formulas (SUM, AVERAGE...) kept as formulas.

The same rule as the file editors (office_edit_tools._source): only a file the agent may read
(its company's, its task's, one attached in this chat), never one held back for review or a
locked salary sheet, up to 10 MB.
"""

import asyncio
import csv
import io
import re
from typing import Any

from ..documents import provenance, render_docx, render_pdf, render_xlsx, service
from ..documents.extract import _PDFIUM, extract
from ..models import DocFile
from .office_edit_tools import _source, _text_of, out_name
from .tools import Tool, ToolContext

DOC_EXTS = ("pdf", "docx", "xlsx", "xlsm", "csv", "pptx", "txt", "md")
IMAGE_EXTS = ("png", "jpg", "jpeg", "webp", "tif", "tiff", "bmp", "gif")
SOURCE_EXTS = DOC_EXTS + IMAGE_EXTS
TARGETS = ("pdf", "docx", "xlsx", "csv", "txt", "md", "png", "jpg")
TARGET_ALIASES = {
    "word": "docx",
    "doc": "docx",
    "excel": "xlsx",
    "xls": "xlsx",
    "spreadsheet": "xlsx",
    "text": "txt",
    "markdown": "md",
    "jpeg": "jpg",
    "image": "png",
    "picture": "png",
}
MAX_PAGE_IMAGES = 20  # pages drawn as pictures in one call
MAX_PICTURES = 30  # pictures put into one PDF
RENDER_DPI = 150
MAX_SHEETS = 10
MAX_ROWS = 5000
MAX_COLS = 50
_PAGE_MARK = re.compile(r"^\[page (\d+)\]\s*$", re.MULTILINE)
_SPLIT = re.compile(r"\t+| {2,}")
_TABLE_LINE = re.compile(r"^\s*\|.*\|\s*$")
# A figure in a line of a PDF: 3, 1,250.50, RM300, (45.00), 12%, 07/12/2026, -5.
_FIGURE = re.compile(
    r"^\(?-?(RM|USD|\$)?\d[\d,]*(\.\d+)?\)?%?$|^\d{1,2}[/.-]\d{1,2}[/.-]\d{2,4}$", re.I
)
# A formula kept as a formula: plain arithmetic on cells with a few common functions.
_SAFE_FORMULA = re.compile(r"^=[A-Z0-9$:+\-*/(),. ]{1,200}$")
_FUNCTION = re.compile(r"([A-Z][A-Z0-9.]*)\(")
SAFE_FUNCTIONS = frozenset(
    "SUM AVERAGE MIN MAX COUNT COUNTA COUNTIF SUMIF AVERAGEIF ROUND ROUNDUP ROUNDDOWN IF ABS "
    "SUMPRODUCT".split()
)


class ConvertError(ValueError):
    """A conversion that cannot be done; the message goes back to the agent."""


def target_of(raw: Any) -> str | None:
    t = str(raw or "").strip().lower().lstrip(".")
    t = TARGET_ALIASES.get(t, t)
    return t if t in TARGETS else None


def _ext(name: str) -> str:
    return name.rsplit(".", 1)[-1].lower() if "." in name else ""


def _stem(name: str) -> str:
    return name.rsplit(".", 1)[0] if "." in name else name


# ---------------------------------------------------------------- pure conversions


def _pages_wanted(spec: Any, total: int) -> list[int]:
    """'2-4,7', 'all', 'last', '3-' -> 0-based page numbers (in order, no repeats)."""
    raw = str(spec or "all").strip().lower()
    if raw in ("", "all"):
        return list(range(total))
    out: list[int] = []
    for part in raw.replace(" ", "").split(","):
        if not part:
            continue
        if part == "last":
            out.append(total - 1)
            continue
        a, _, b = part.partition("-")
        try:
            lo = int(a) if a else 1
            hi = (int(b) if b else total) if "-" in part else lo
        except ValueError as e:
            raise ConvertError(f"pages {spec!r}: use numbers like '1-3,5'.") from e
        out += [i - 1 for i in range(lo, hi + 1) if 1 <= i <= total]
    if not out:
        raise ConvertError(f"pages {spec!r} are not in this {total}-page file.")
    return list(dict.fromkeys(out))


def _markdown_of(text: str) -> str:
    """Extracted text as the markdown the renderers read: "[page N]" marks become page
    breaks, Windows line ends are dropped."""
    text = (text or "").replace("\r\n", "\n").replace("\r", "\n")
    first = True

    def mark(_: re.Match[str]) -> str:
        nonlocal first
        if first:
            first = False
            return ""
        return "\\pagebreak"

    return _PAGE_MARK.sub(mark, text).strip()


def _has_table(markdown: str) -> bool:
    return sum(1 for ln in markdown.splitlines() if _TABLE_LINE.match(ln)) >= 2


def _cells(line: str, width: int = 0) -> list[str]:
    """One line of a PDF's text as cells: where it has a tab or two spaces, else the words
    before its figures as the first cell and each figure a cell ("Blue pen 3 1.50" -> "Blue
    pen", "3", "1.50"); a line of words alone (a header) is split into its words when that
    gives exactly `width` cells (the usual row's)."""
    line = line.strip()
    parts = _SPLIT.split(line)
    if len(parts) > 1:
        return parts
    words = line.split()
    k = len(words)
    while k > 0 and _FIGURE.match(words[k - 1]):
        k -= 1
    if 0 < k < len(words):
        return [" ".join(words[:k]), *words[k:]]
    if (k == 0 and words) or (width and len(words) == width):
        return words
    return [line]


def _lines_as_table(text: str) -> str:
    """Text with no tables (a PDF's lines): each line a row, cut into cells by _cells."""
    lines = [
        ln
        for ln in (text or "").replace("\r\n", "\n").split("\n")
        if ln.strip() and not _PAGE_MARK.match(ln)
    ][:MAX_ROWS]
    if not lines:
        return ""
    widths = [n for n in (len(_cells(ln)) for ln in lines) if n > 1]
    common = max(set(widths), key=widths.count) if widths else 0
    rows = [[c.strip().replace("|", "/") for c in _cells(ln, common)][:MAX_COLS] for ln in lines]
    width = max(len(r) for r in rows)
    rows = [r + [""] * (width - len(r)) for r in rows]
    head = [f"Column {i + 1}" for i in range(width)]
    out = ["| " + " | ".join(head) + " |", "|" + "---|" * width]
    out += ["| " + " | ".join(r) + " |" for r in rows]
    return "\n".join(out)


def _pdf_images(data: bytes, fmt: str, pages: Any) -> list[tuple[int, bytes]]:
    import pypdfium2 as pdfium

    out: list[tuple[int, bytes]] = []
    with _PDFIUM:
        doc = pdfium.PdfDocument(data)
        try:
            wanted = _pages_wanted(pages, len(doc))
            if len(wanted) > MAX_PAGE_IMAGES:
                raise ConvertError(
                    f"at most {MAX_PAGE_IMAGES} pages as pictures in one go: give pages, "
                    "e.g. '1-10'."
                )
            for i in wanted:
                page = doc[i]
                img = page.render(scale=RENDER_DPI / 72).to_pil()
                page.close()
                buf = io.BytesIO()
                if fmt == "jpg":
                    img.convert("RGB").save(buf, "JPEG", quality=88, optimize=True)
                else:
                    img.save(buf, "PNG", optimize=True)
                img.close()
                out.append((i + 1, buf.getvalue()))
        finally:
            doc.close()
    return out


def _open_image(data: bytes) -> Any:
    from PIL import ImageOps

    from ..documents.extract import IMAGE_MAX_PIXELS, _pil

    img = _pil().open(io.BytesIO(data))
    if img.width * img.height > IMAGE_MAX_PIXELS:  # P29: never decode a picture bomb
        raise ConvertError("the picture is too large")
    return ImageOps.exif_transpose(img)


def images_to_pdf(pictures: list[bytes]) -> bytes:
    """Pictures as the pages of one PDF, each page the picture's own size (at 150 dpi)."""
    if not pictures:
        raise ConvertError("no pictures to put in the PDF.")
    pages = [_open_image(p).convert("RGB") for p in pictures[:MAX_PICTURES]]
    for p in pages:
        p.thumbnail((5000, 5000))
    buf = io.BytesIO()
    pages[0].save(buf, "PDF", save_all=True, append_images=pages[1:], resolution=RENDER_DPI)
    return buf.getvalue()


def _image_to(data: bytes, fmt: str) -> bytes:
    img = _open_image(data)
    buf = io.BytesIO()
    if fmt == "jpg":
        img.convert("RGB").save(buf, "JPEG", quality=90, optimize=True)
    else:
        img.save(buf, "PNG", optimize=True)
    return buf.getvalue()


def _xlsx_to_csv(data: bytes, sheet: Any = None) -> bytes:
    from openpyxl import load_workbook

    wb = load_workbook(io.BytesIO(data), read_only=True, data_only=True)
    try:
        names = wb.sheetnames
        name = str(sheet) if sheet and str(sheet) in names else names[0]
        out = io.StringIO()
        w = csv.writer(out)
        for n, row in enumerate(wb[name].iter_rows(values_only=True)):
            if n >= MAX_ROWS * 4:
                break
            w.writerow(["" if v is None else v for v in row])
    finally:
        wb.close()
    return out.getvalue().encode("utf-8-sig")  # Excel opens UTF-8 with the mark correctly


def _csv_to_xlsx(data: bytes, title: str) -> bytes:
    text = data.decode("utf-8-sig", errors="replace")
    rows = list(csv.reader(io.StringIO(text)))
    if not rows:
        raise ConvertError("the CSV file is empty.")
    return spreadsheet_bytes([{"name": title, "columns": rows[0], "rows": rows[1:]}], header=True)


def convert_bytes(
    data: bytes, name: str, to: str, *, text: str = "", pages: Any = None, sheet: Any = None
) -> list[tuple[str, bytes]]:
    """`data` (a file called `name`) as `to`: a list of (name, bytes), one file, or one per
    page for a PDF drawn as pictures. `text` is the file's read text when the office already
    has it (a scan's OCR), else it is read here. Raises ConvertError."""
    src = _ext(name)
    stem = _stem(name)
    if src == to or (src in ("jpg", "jpeg") and to == "jpg"):
        raise ConvertError(f"{name} is already a .{to} file.")
    if src in IMAGE_EXTS:
        if to == "pdf":
            return [(f"{stem}.pdf", images_to_pdf([data]))]
        if to in ("png", "jpg"):
            return [(f"{stem}.{to}", _image_to(data, to))]
        if to not in ("txt", "md", "docx"):
            raise ConvertError("a picture converts to PDF, PNG, JPG, or its text (txt, docx).")
    if src == "pdf" and to in ("png", "jpg"):
        drawn = _pdf_images(data, to, pages)
        if len(drawn) == 1:
            return [(f"{stem}.{to}", drawn[0][1])]
        return [(f"{stem} - page {n}.{to}", b) for n, b in drawn]
    if to in ("png", "jpg"):
        raise ConvertError("only a PDF or a picture becomes a picture.")
    if src in ("xlsx", "xlsm") and to == "csv":
        return [(f"{stem}.csv", _xlsx_to_csv(data, sheet))]
    if src == "csv" and to == "xlsx":
        return [(f"{stem}.xlsx", _csv_to_xlsx(data, stem))]

    # Everything else goes through the file's text (tables as markdown tables).
    if not text.strip():
        got = extract(data, name)
        text = got.text
        if not text.strip():
            raise ConvertError(got.note or f"no text could be read from {name}.")
    md = _markdown_of(text)
    if pages is not None and src == "pdf":
        chunks = re.split(r"\\pagebreak", md)
        keep = _pages_wanted(pages, len(chunks))
        md = "\n\n\\pagebreak\n\n".join(chunks[i].strip() for i in keep)
    if to == "txt":
        return [(f"{stem}.txt", md.replace("\\pagebreak", "\f").encode("utf-8"))]
    if to == "md":
        return [(f"{stem}.md", md.replace("\\pagebreak", "\n---\n").encode("utf-8"))]
    if to == "pdf":
        return [(f"{stem}.pdf", render_pdf.render(md, stem, None, numbered=False))]
    if to == "docx":
        return [(f"{stem}.docx", render_docx.render(md, "", None))]
    if to == "xlsx":
        table_md = md if _has_table(md) else _lines_as_table(md)
        if not table_md:
            raise ConvertError(f"no table or lines to put in a spreadsheet in {name}.")
        return [(f"{stem}.xlsx", render_xlsx.render(table_md, [("Source", name)], stem))]
    if to == "csv":
        rows = _rows_of_first_table(md) or _rows_of_first_table(_lines_as_table(md))
        out = io.StringIO()
        csv.writer(out).writerows(rows)
        return [(f"{stem}.csv", out.getvalue().encode("utf-8-sig"))]
    raise ConvertError(f"cannot convert .{src} to .{to}.")


def _rows_of_first_table(md: str) -> list[list[str]]:
    from ..documents.blocks import parse, plain

    for b in parse(md):
        if b.kind == "table" and b.header:
            return [[plain(c) for c in b.header]] + [[plain(c) for c in r] for r in b.rows]
    return []


def _cell_value(v: Any) -> Any:
    """A number stays a number ("1,250.50", "RM 300" too); a simple formula stays a formula;
    any other text that starts like a formula is stored as text (P29)."""
    if v is None or isinstance(v, bool):
        return v
    if isinstance(v, int | float):
        return v
    s = str(v).strip()
    if s.startswith("="):
        return s  # a formula only when safe_formula says so; else written as text
    return render_xlsx._value(s)  # noqa: SLF001 - the export's own number reading


def safe_formula(s: str) -> bool:
    return bool(_SAFE_FORMULA.match(s)) and set(_FUNCTION.findall(s)) <= SAFE_FUNCTIONS


def spreadsheet_bytes(sheets: list[dict[str, Any]], *, header: bool = True) -> bytes:
    """A workbook from [{name, columns, rows}]: a bold, frozen header row, numbers as numbers,
    columns as wide as their text (up to 60)."""
    from openpyxl import Workbook
    from openpyxl.styles import Font, PatternFill
    from openpyxl.utils import get_column_letter

    if not sheets:
        raise ConvertError("give at least one sheet with columns and rows.")
    wb = Workbook()
    first = wb.active
    assert first is not None
    wb.remove(first)
    used: set[str] = set()
    fill = PatternFill("solid", fgColor="E8F3EE")
    for raw in sheets[:MAX_SHEETS]:
        if not isinstance(raw, dict):
            raise ConvertError("each sheet is {name, columns, rows}.")
        cols = [str(c) for c in (raw.get("columns") or [])][:MAX_COLS]
        rows = raw.get("rows") or []
        if not isinstance(rows, list):
            raise ConvertError("rows must be a list of lists.")
        if len(rows) > MAX_ROWS:
            raise ConvertError(f"at most {MAX_ROWS} rows a sheet.")
        ws = wb.create_sheet(render_xlsx._sheet_name(str(raw.get("name") or "Sheet"), used))  # noqa: SLF001
        widths: list[int] = [len(c) for c in cols]
        r0 = 1
        if cols and header:
            for c, h in enumerate(cols, 1):
                cell = ws.cell(1, c, h)
                if h.startswith(("=", "+", "-", "@")):
                    cell.data_type = "s"
                cell.font = Font(bold=True)
                cell.fill = fill
            ws.freeze_panes = "A2"
            r0 = 2
        for r, row in enumerate(rows, r0):
            vals = row if isinstance(row, list) else [row]
            for c, v in enumerate(vals[:MAX_COLS], 1):
                val = _cell_value(v)
                cell = ws.cell(r, c, val)
                if isinstance(val, str) and val.startswith(("=", "+", "-", "@")):
                    if not (val.startswith("=") and safe_formula(val)):
                        cell.data_type = "s"  # P29: never a formula from text it read
                if isinstance(val, float):
                    cell.number_format = "#,##0.00"
                while len(widths) < c:
                    widths.append(0)
                widths[c - 1] = max(widths[c - 1], len(str(v)) if v is not None else 0)
        for c, w in enumerate(widths, 1):
            ws.column_dimensions[get_column_letter(c)].width = min(max(w + 2, 8), 60)
    out = io.BytesIO()
    wb.save(out)
    return out.getvalue()


# ---------------------------------------------------------------- saving


async def _save(
    ctx: ToolContext,
    name: str,
    data: bytes,
    *,
    src: DocFile | None,
    summary: str,
    folder_kind: str = "custom",
) -> DocFile:
    """A new file next to its source (same folder, company, department, restriction), or in
    AI documents; the person asking in chat can open it (their desk when nobody else's)."""
    ext = _ext(name)
    folder = (src.folder if src is not None else "") or await provenance.ai_folder(
        ctx.db,
        ctx.workspace.id,
        (src.branch_id if src is not None else None) or ctx.agent.branch_id,
        folder_kind,
    )
    if ext in IMAGE_EXTS:
        text, pages = "", 1  # no OCR of a picture we drew ourselves
    else:
        text, pages = await asyncio.to_thread(_text_of, data, name, ext)
    owner = (src.owner_user_id if src is not None else None) or ctx.person
    f = await service.create_file(
        ctx.db,
        workspace_id=ctx.workspace.id,
        name=name,
        data=data,
        created_by=f"agent:{ctx.agent.id}",
        branch_id=(src.branch_id if src is not None else None) or ctx.agent.branch_id,
        task_id=ctx.task.id if ctx.task else None,
        agent_id=ctx.agent.id,
        source="generated",
        status="ready",
        folder=folder,
        department_id=src.department_id if src is not None else None,
        owner_user_id=owner,
    )
    if src is not None:
        f.restricted = src.restricted  # a restricted contract's copy stays restricted
        f.fields = {"Made from": f"{src.name} [{src.id}]"}
    f.title = _stem(name)
    f.text, f.pages = text, pages
    f.summary = summary[:1000]
    return f


def _link(f: DocFile) -> str:
    return f"[{f.name}](/api/files/{f.id}/download?inline=1)"


def _saved_line(f: DocFile) -> str:
    return f"Saved [{f.id}] {f.folder}/{f.name} (open: /api/files/{f.id}/download?inline=1)"


# ---------------------------------------------------------------- the tools


async def _convert_file(ctx: ToolContext, args: dict[str, Any]) -> str:
    from ..services import audit

    to = target_of(args.get("to"))
    if to is None:
        return f"Error: 'to' must be one of {', '.join(TARGETS)} (or word, excel)."
    ids = [str(x) for x in (args.get("file_ids") or []) if x]
    if args.get("file_id"):
        ids.insert(0, str(args["file_id"]))
    ids = list(dict.fromkeys(ids))
    if not ids:
        return "Error: give file_id (or file_ids for several pictures into one PDF)."
    sources: list[tuple[DocFile, bytes]] = []
    for fid in ids[:MAX_PICTURES]:
        got = await _source(ctx, fid, SOURCE_EXTS)
        if isinstance(got, str):
            return got
        sources.append(got)
    try:
        if len(sources) > 1:
            if to != "pdf" or any(_ext(f.name) not in IMAGE_EXTS for f, _ in sources):
                return (
                    "Error: several files at once only for pictures into one PDF. For PDFs and "
                    "documents use compile_documents (or pdf_edit merge_with)."
                )
            first = sources[0][0]
            name = out_name(first.name, args.get("file_name") or _stem(first.name), "pdf")
            made = [(name, await asyncio.to_thread(images_to_pdf, [d for _, d in sources]))]
        else:
            f, data = sources[0]
            text = ""
            if _ext(f.name) in ("pdf", *IMAGE_EXTS) and to not in ("png", "jpg"):
                from sqlalchemy import select

                # The office already read it (OCR for a scan): use that text, not a second read.
                text = await ctx.db.scalar(select(DocFile.text).where(DocFile.id == f.id)) or ""
            made = await asyncio.to_thread(
                convert_bytes,
                data,
                f.name,
                to,
                text=text,
                pages=args.get("pages"),
                sheet=args.get("sheet"),
            )
            if len(made) == 1 and args.get("file_name"):
                made = [(out_name(f.name, args["file_name"], to), made[0][1])]
    except ConvertError as e:
        return f"Error: {e}"
    except Exception as e:  # noqa: BLE001 - a damaged file is reported, not raised
        return f"Error: could not convert it ({e.__class__.__name__}: {str(e)[:200]})."
    src = sources[0][0]
    what = ", ".join(f.name for f, _ in sources)
    saved = []
    for name, blob in made:
        saved.append(
            await _save(
                ctx, name, blob, src=src, summary=f"{what} converted to .{to} by {ctx.agent.name}."
            )
        )
    await audit.record(
        ctx.db,
        ctx.workspace.id,
        f"agent:{ctx.agent.id}",
        "file.converted",
        target=saved[0].id,
        before={"sources": [f.id for f, _ in sources]},
        after={
            "to": to,
            "files": [f.id for f in saved],
            "task_id": ctx.task.id if ctx.task else None,
        },
    )
    await ctx.db.commit()
    layout = (
        "\nThe text and tables are kept; the exact page layout is not (say so in one line)."
        if to in ("pdf", "docx", "xlsx", "csv")
        and _ext(src.name) not in IMAGE_EXTS
        and not (_ext(src.name) in ("xlsx", "xlsm", "csv") and to in ("xlsx", "csv"))
        else ""
    )
    return (
        "\n".join(_saved_line(f) for f in saved)
        + f"\nThe original{'s are' if len(sources) > 1 else ' is'} unchanged. Link "
        + ("them" if len(saved) > 1 else "it")
        + " for the person: "
        + ", ".join(_link(f) for f in saved)
        + layout
    )


async def _compress_file(ctx: ToolContext, args: dict[str, Any]) -> str:
    from ..documents import compress

    got = await _source(ctx, args.get("file_id"), SOURCE_EXTS)
    if isinstance(got, str):
        return got
    src, data = got
    try:
        res = await asyncio.to_thread(compress.compress_bytes, data, src.name, time_limit=60.0)
    except compress.Skip as e:
        why = {
            "small": f"{src.name} is already small ({compress.human(len(data))}).",
            "format": f"{src.name} is a kind of file that cannot be made smaller here.",
        }.get(str(e), f"{src.name} cannot be made smaller ({e}).")
        return f"Nothing to do: {why} Tell the person; it can be sent as it is."
    except Exception as e:  # noqa: BLE001 - a damaged or locked file is reported
        return f"Error: could not make it smaller ({e.__class__.__name__}: {str(e)[:200]})."
    if res is None:
        return (
            f"Nothing to do: {src.name} ({compress.human(len(data))}) is already as small as it "
            "can be without losing quality. Tell the person; it can be sent as it is."
        )
    ext = _ext(src.name)
    name = out_name(src.name, args.get("file_name") or f"{_stem(src.name)} (smaller)", ext)
    before, after = compress.human(len(data)), compress.human(len(res.data))
    f = await _save(
        ctx, name, res.data, src=src, summary=f"{src.name} made smaller: {before} to {after}."
    )
    await ctx.db.commit()
    return (
        f"{_saved_line(f)}\n{src.name} {before} -> {f.name} {after}, same format; the original "
        f"is unchanged. Link it for the person: {_link(f)}"
    )


async def _make_spreadsheet(ctx: ToolContext, args: dict[str, Any]) -> str:
    title = str(args.get("title") or "").strip()[:150]
    if not title:
        return "Error: give the spreadsheet a title."
    sheets = args.get("sheets")
    if isinstance(sheets, dict):
        sheets = [sheets]
    if not isinstance(sheets, list) or not sheets:
        return "Error: give sheets: [{name, columns: [...], rows: [[...], ...]}]."
    fmt = "csv" if str(args.get("format") or "").lower() == "csv" else "xlsx"
    try:
        if fmt == "csv":
            first = sheets[0] if isinstance(sheets[0], dict) else {}
            out = io.StringIO()
            w = csv.writer(out)
            if first.get("columns"):
                w.writerow(first["columns"])
            w.writerows(r if isinstance(r, list) else [r] for r in first.get("rows") or [])
            data = out.getvalue().encode("utf-8-sig")
        else:
            data = await asyncio.to_thread(spreadsheet_bytes, sheets)
    except ConvertError as e:
        return f"Error: {e}"
    name = out_name("", args.get("file_name") or title, fmt)
    rows = sum(len(s.get("rows") or []) for s in sheets if isinstance(s, dict))
    f = await _save(
        ctx, name, data, src=None, summary=f"{title}: {rows} row(s), made by {ctx.agent.name}."
    )
    f.kind = "spreadsheet"
    await ctx.db.commit()
    return f"{_saved_line(f)}\n{rows} row(s). Link it for the person: {_link(f)}"


_ID = {"type": "string", "description": "A file id from list_files or an attached file"}

CONVERT_TOOLS = (
    Tool(
        "convert_file",
        "Convert a file",
        "Convert a file into another format and save the result as a new file (the original "
        "stays): PDF to Word (docx), Excel (xlsx), CSV, text or pictures (png/jpg, one per "
        "page); Word, PowerPoint, Excel, CSV or text to PDF; Excel to CSV and CSV to Excel; "
        "Word tables to Excel; a picture to PDF, PNG or JPG; several pictures (file_ids) "
        "into one PDF. Scans use the text the office already read (OCR). Use it whenever "
        "someone asks to convert, change or save a file as another type.",
        {
            "type": "object",
            "properties": {
                "file_id": _ID,
                "file_ids": {
                    "type": "array",
                    "items": {"type": "string"},
                    "description": "Several pictures, in order, into one PDF",
                },
                "to": {"type": "string", "enum": list(TARGETS)},
                "pages": {"type": "string", "description": "Only these PDF pages: '1-3,5'"},
                "sheet": {"type": "string", "description": "Excel to CSV: which sheet"},
                "file_name": {"type": "string", "description": "Optional name for the result"},
            },
            "required": ["to"],
        },
        "low",
        "allow",
        _convert_file,
    ),
    Tool(
        "compress_file",
        "Make a file smaller",
        "Make a PDF, picture or Office file smaller (to email or upload it) in the same "
        "format, keeping its quality and pages; saved as a new file next to it (the original "
        "stays). Says so when it is already as small as it can be.",
        {
            "type": "object",
            "properties": {"file_id": _ID, "file_name": {"type": "string"}},
            "required": ["file_id"],
        },
        "low",
        "allow",
        _compress_file,
    ),
    Tool(
        "make_spreadsheet",
        "Make a spreadsheet",
        "Make a new Excel file (.xlsx, or format 'csv') from the figures you found: one or "
        "more sheets, each with columns and rows. Numbers are stored as numbers; simple "
        "formulas like '=SUM(B2:B9)' stay formulas. Use it whenever someone asks for Excel, "
        "a spreadsheet, a sheet or a CSV, then link the file.",
        {
            "type": "object",
            "properties": {
                "title": {"type": "string"},
                "sheets": {
                    "type": "array",
                    "items": {
                        "type": "object",
                        "properties": {
                            "name": {"type": "string"},
                            "columns": {"type": "array", "items": {"type": "string"}},
                            "rows": {
                                "type": "array",
                                "items": {
                                    "type": "array",
                                    "items": {"type": ["string", "number", "null"]},
                                },
                            },
                        },
                        "required": ["columns", "rows"],
                    },
                },
                "format": {"type": "string", "enum": ["xlsx", "csv"]},
                "file_name": {"type": "string"},
            },
            "required": ["title", "sheets"],
        },
        "low",
        "allow",
        _make_spreadsheet,
    ),
)

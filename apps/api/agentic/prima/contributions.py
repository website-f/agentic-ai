"""P150e: EPF, SOCSO, EIS and PCB from a salary file, worked by Prima (Fitri, 30 Nov 2026:
"since Agentic and Prima are one, whatever task like asking to calculate SOCSO, EPF and so on,
and they attached a salary file, make sure our AI agents can do that, and then they will inform
and give a link on where the results are, like our previous one where we can see the done one,
then to submit to EPF and so on").

"Our previous one" is Prima's Staff payroll > Contribution files (P128/P129). By hand, a person
uploads the salary sheet there; the screen reads it on their device (packages/core
contribution-files.ts: the heading row in English or Malay, the column meanings, the people),
works out SOCSO, EIS, SKBBK and EPF with Prima's statutory engine, and on "Process and lock"
(P170; was the first download) keeps the file, locked, with the employer (POST
api/staff-pay/contribution-files, which counts every share again on the server) under Saved
files, from where the PERKESO ASSIST text file, the converter workbook, the check sheet and the
EPF list are downloaded and submitted by the person.

The AI does the same through Prima, as the person (prima/client.call: their link, their Prima
role, its record rules):
1. GET api/staff-pay/contribution-files: whether they make contribution files at all (HR, the
   Chief of Staff, the COO, Finance, the owner) and for which employers;
2. POST api/staff-pay/contribution-files/read (P150e, Prima's own reading on its server,
   packages/core contrib-read.ts): column meanings, wage month, employer, every share with the
   statutory settings in force and the PCB estimate (staff pay's pcbEstimate);
3. POST api/staff-pay/contribution-files: the file processed into Saved files ("AI: <file>"),
   counted again by Prima, and locked (P170: viewed, downloaded and submitted only).
Every figure is Prima's: the office copies them into a results workbook and adds none of its own.
The model sees counts, totals, warnings and the links, never a name, an IC or a person's pay.
The person checks in Prima, downloads the files and submits them: the AI never submits to KWSP
or PERKESO, pays, approves or signs.

This module: the salary-sheet check for uploads (the cheap model's summary is skipped for one)
and the results workbook.
"""

import io
import re
from typing import Any

from openpyxl import Workbook
from openpyxl.styles import Alignment, Font, PatternFill
from openpyxl.utils import get_column_letter

# The kind given to an uploaded salary sheet (no model summary, read_file shows no rows) and to
# the results workbook made from one.
PAY_SHEET_KIND = "Salary sheet"
RESULT_KIND = "Payroll contributions (Prima)"
PRIVATE_KINDS = frozenset({PAY_SHEET_KIND, RESULT_KIND})
# Prima's page with the processed (locked) files (Contribution files > Saved files).
PRIMA_PAGE = "/prima/#contribfiles/records"
WHO_CAN = "HR, the Chief of Staff, the COO, Finance or the owner"
# P170: a processed file is locked, no longer a draft (was "AI draft: ").
DRAFT_PREFIX = "AI: "

# Heading words of a salary sheet, by what they name (English and Malay, Prima's own words).
_GROUPS = (
    re.compile(r"\b(kwsp|epf)\b", re.I),
    re.compile(r"\b(perkeso|socso|sip|eis|skbbk|lindung)\b", re.I),
    re.compile(r"\b(gaji|salary|wages?|basic|pokok|upah)\b", re.I),
    re.compile(r"\b(nama|name|k/?p|ic|nric|mykad|no\.? pekerja|staff no)\b", re.I),
    re.compile(
        r"\b(pcb|mtd|elaun|allowance|bersih|net pay|kasar|gross|potongan|deduction)\b", re.I
    ),
)
_AMOUNT = re.compile(r"\b\d{1,3}(?:,\d{3})*\.\d{2}\b|\b\d{3,6}\.\d{2}\b")


def looks_like_pay_sheet(name: str, text: str) -> bool:
    """Whether an upload reads as a salary sheet (a heading naming EPF or SOCSO, pay and
    people, with amounts under it). Checked on the text the reader took out, before any model
    sees it: such a file gets a fixed summary and its rows stay out of the AI."""
    head = f"{name}\n{text[:6000]}"
    hits = sum(1 for g in _GROUPS if g.search(head))
    statutory = bool(_GROUPS[0].search(head) or _GROUPS[1].search(head))
    return statutory and hits >= 4 and len(_AMOUNT.findall(text[:20000])) >= 3


def pay_sheet_understanding(name: str) -> dict[str, Any]:
    """What a salary sheet's summary says instead of the model's reading."""
    title = re.sub(r"\.[A-Za-z0-9]{2,5}$", "", name)[:200] or "Salary sheet"
    return {
        "kind": PAY_SHEET_KIND,
        "title": title,
        "summary": (
            "A salary sheet. Its pay rows are not read by the AI. To work out EPF, SOCSO, EIS "
            "and PCB, use prima_contributions_check, then prima_contributions (Prima counts "
            "every figure, then processes and locks the file in Contribution files)."
        ),
        "fields": {},
        "expires_on": None,
    }


# ---------------------------------------------------------------- the results workbook

_HEAD_FILL = PatternFill("solid", fgColor="1F2937")
_HEAD_FONT = Font(bold=True, color="FFFFFF")
_BOLD = Font(bold=True)
_MONEY = "#,##0.00"

PERSON_COLUMNS: tuple[tuple[str, str], ...] = (
    ("epfWage", "Wages for EPF"),
    ("socsoWage", "Wages for SOCSO / EIS"),
    ("epfEe", "EPF employee"),
    ("epfEr", "EPF employer"),
    ("socsoEe", "SOCSO employee"),
    ("socsoEr", "SOCSO employer"),
    ("eisEe", "EIS employee"),
    ("eisEr", "EIS employer"),
    ("skbbk", "SKBBK (LINDUNG 24 Jam) employee"),
)
FIGURE_LABEL = {
    "socsoEr": "SOCSO employer",
    "socsoEe": "SOCSO employee",
    "eisEr": "EIS employer",
    "eisEe": "EIS employee",
    "skbbk": "SKBBK",
    "epfEr": "EPF employer",
    "epfEe": "EPF employee",
    "gross": "Gross pay",
}


def _no_formulas(wb: Any) -> None:
    """P29: text from the salary file that starts like a formula is stored as text, so
    opening the workbook never runs it."""
    for ws in wb.worksheets:
        for row in ws.iter_rows():
            for cell in row:
                if isinstance(cell.value, str) and cell.value.startswith("="):
                    cell.data_type = "s"


def warnings_of(row: dict[str, Any]) -> list[str]:
    """One person's warnings, as Prima gave them (its problems and differences) plus the cases
    the person checks: 60 and over, a foreign worker, an age not known, left out."""
    out = [str(p) for p in row.get("problems") or []]
    if row.get("include") is False:
        out.append("Left out of the files (no wages)")
        return out
    age = row.get("age")
    if age is None:
        out.append("Age not known: under 60 taken (check the IC or date of birth)")
    elif isinstance(age, int) and age >= 60:
        out.append("Age 60 or over: SOCSO Second Category, no EIS, EPF employer 4%")
    if row.get("nationality") == "FOREIGN":
        out.append("Foreign worker: PERKESO needs the SSFW number, EPF Part F")
    for d in row.get("diffs") or []:
        label = FIGURE_LABEL.get(str(d.get("key")), str(d.get("key")))
        out.append(f"{label}: the file has {d.get('file'):,.2f}, Prima {d.get('prima'):,.2f}")
    return out


def _header(ws: Any, row: int, labels: list[str]) -> None:
    for i, label in enumerate(labels, 1):
        c = ws.cell(row=row, column=i, value=label)
        c.fill, c.font = _HEAD_FILL, _HEAD_FONT
        c.alignment = Alignment(wrap_text=True, vertical="top")


def workbook(
    *,
    company: str,
    period: str,
    file_name: str,
    prepared_for: str,
    agent: str,
    read: dict[str, Any],
    saved: dict[str, Any],
    link: str,
) -> bytes:
    """Per person: wages, EPF, SOCSO, EIS, SKBBK and PCB as Prima gave them (the kept record's
    rows; the PCB estimate from Prima's reading), Prima's own totals, the warnings, and the
    columns as read. Nothing is worked out here."""
    rows: list[dict[str, Any]] = list(saved.get("rows") or [])
    preview = (read.get("preview") or {}).get("rows") or []
    ptotals = (read.get("preview") or {}).get("totals") or {}
    totals = saved.get("totals") or {}
    has_pcb_file = any(isinstance(p, dict) and p.get("pcbFile") is not None for p in preview)

    wb = Workbook()
    ws = wb.active
    ws.title = "Contributions"
    labels = ["No", "Row in file", "Name", "IC / passport", "Staff no", "Nationality", "Age"]
    labels += ["SOCSO category"] + [lbl for _, lbl in PERSON_COLUMNS] + ["PCB (Prima estimate)"]
    if has_pcb_file:
        labels.append("PCB in the file")
    labels += ["In the PERKESO file", "Warnings"]
    _header(ws, 1, labels)
    money_cols = range(9, 9 + len(PERSON_COLUMNS) + 1 + (1 if has_pcb_file else 0))
    for n, r in enumerate(rows, 1):
        p = preview[n - 1] if n - 1 < len(preview) and isinstance(preview[n - 1], dict) else {}
        line: list[Any] = [
            n,
            r.get("row"),
            (r.get("name") or ""),
            (r.get("id") or ""),
            (r.get("staffNo") or ""),
            "Malaysian" if r.get("nationality") == "MY" else "Foreign",
            r.get("age"),
            r.get("category"),
        ]
        line += [r.get(k) for k, _ in PERSON_COLUMNS]
        line.append(p.get("pcb"))
        if has_pcb_file:
            line.append(p.get("pcbFile"))
        line += ["Yes" if r.get("inPerkeso") else "No", ("; ".join(warnings_of(r)))]
        ws.append(line)
    total_line: list[Any] = ["", "", "Total (Prima)", "", "", "", "", ""]
    total_line += [totals.get(k) for k, _ in PERSON_COLUMNS] + [ptotals.get("pcb")]
    if has_pcb_file:
        total_line.append(ptotals.get("pcbFile"))
    total_line += [f"{totals.get('inPerkeso', 0)} of {totals.get('people', 0)}", ""]
    ws.append(total_line)
    last = ws.max_row
    for c in ws[last]:
        c.font = _BOLD
    for col in money_cols:
        for r_ in range(2, last + 1):
            ws.cell(row=r_, column=col).number_format = _MONEY
    widths = [5, 8, 30, 16, 10, 11, 6, 9] + [12] * (len(labels) - 10) + [10, 60]
    for i, w in enumerate(widths[: len(labels)], 1):
        ws.column_dimensions[get_column_letter(i)].width = w
    ws.freeze_panes = "D2"

    s = wb.create_sheet("Summary", 0)
    s.column_dimensions["A"].width = 34
    s.column_dimensions["B"].width = 70
    info: list[tuple[str, Any]] = [
        ("Employer", company),
        ("Wage month", period),
        ("Salary file", file_name),
        ("Prepared for", prepared_for),
        ("Prepared by", f"{agent} (AI), through Prima"),
        ("Prima record", saved.get("id", "")),
        (
            "Status",
            "Processed and LOCKED in Prima Contribution files: view, download and submit only. "
            "NOT submitted to KWSP or PERKESO.",
        ),
        ("Open in Prima", link),
        ("People", totals.get("people")),
        ("In the PERKESO file", totals.get("inPerkeso")),
        ("People with something to fix", totals.get("problems")),
        ("People whose file figures differ from Prima", totals.get("differences")),
        ("Wages for EPF", totals.get("epfWage")),
        ("Wages for SOCSO / EIS", totals.get("socsoWage")),
        ("EPF employee", totals.get("epfEe")),
        ("EPF employer", totals.get("epfEr")),
        ("SOCSO employee", totals.get("socsoEe")),
        ("SOCSO employer", totals.get("socsoEr")),
        ("EIS employee", totals.get("eisEe")),
        ("EIS employer", totals.get("eisEr")),
        ("SKBBK (LINDUNG 24 Jam) employee", totals.get("skbbk")),
        ("PCB (Prima estimate)", ptotals.get("pcb")),
    ]
    if ptotals.get("pcbFile") is not None:
        info.append(("PCB in the file", ptotals.get("pcbFile")))
    s.append(["Payroll contributions", ""])
    s["A1"].font = Font(bold=True, size=14)
    for k, v in info:
        s.append([k, (v)])
        if isinstance(v, int | float) and not isinstance(v, bool) and k not in ("People",):
            s.cell(row=s.max_row, column=2).number_format = _MONEY
    s.append([])
    notes = [
        "Every amount comes from Prima's own statutory engine (the settings in force for the "
        "month); this workbook adds none of its own.",
        "PCB is Prima's rough estimate (single, no children, as staff pay estimates it). The "
        "real PCB comes from LHDN e-PCB with the TP1/TP3 forms.",
        "Next: open the Prima link, view the locked file, then download the PERKESO file for "
        "ASSIST (SOCSO, EIS and SKBBK) and the EPF list from Saved files, submit them yourself "
        "and mark it submitted there.",
        "P170: this workbook is a read-only copy. Changing it changes nothing in Prima, and a "
        "changed copy is not the processed file; the AI does not edit it. To correct the file, "
        "the Finance Director, the Chief of Staff or the CEO withdraws it in Prima with a "
        "reason, then the salary sheet is uploaded again.",
        "Pay data: keep this file to the people who run payroll.",
    ]
    for note in notes:
        s.append(["Note", note])
        s.cell(row=s.max_row, column=2).alignment = Alignment(wrap_text=True, vertical="top")

    c = wb.create_sheet("Columns")
    _header(c, 1, ["Heading in the file", "Read as", "EPF wages", "SOCSO wages", "Sure"])
    for col in read.get("columns") or []:
        c.append([
            (col.get("header") or f"Column {int(col.get('index', 0)) + 1}"),
            col.get("label") or "Not used",
            "Yes" if col.get("epf") else "",
            "Yes" if col.get("socso") else "",
            "" if not col.get("key") else ("Yes" if (col.get("score") or 0) >= 0.85 else "Check"),
        ])  # fmt: skip
    for i, w in enumerate((32, 34, 10, 12, 8), 1):
        c.column_dimensions[get_column_letter(i)].width = w

    _no_formulas(wb)
    out = io.BytesIO()
    wb.save(out)
    return out.getvalue()

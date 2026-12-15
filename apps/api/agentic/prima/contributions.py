"""P150e: salary sheets stay out of the AI.

An upload that reads as a salary sheet (EPF or SOCSO headings, pay, people and amounts) gets a
fixed summary instead of the model's reading, and its rows never reach a model (read_file,
run_python and the office file editors refuse it). Results workbooks the AI made through Prima's
Contribution files before P200 are kept the same way.

P200: Prima is upstream's own again, without the Contribution files reader the office called, so
the AI tools that worked EPF, SOCSO, EIS and PCB through Prima (agents/contribution_tools.py) and
the results workbook are gone.
"""

import re
from typing import Any

# The kind given to an uploaded salary sheet (no model summary, read_file shows no rows) and to
# the results workbook the AI made from one before P200.
PAY_SHEET_KIND = "Salary sheet"
RESULT_KIND = "Payroll contributions (Prima)"
PRIVATE_KINDS = frozenset({PAY_SHEET_KIND, RESULT_KIND})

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
        "summary": "A salary sheet. Its pay rows are not read by the AI.",
        "fields": {},
        "expires_on": None,
    }

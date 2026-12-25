"""P177a: the answer is what was asked for. Ask for Excel and you get an .xlsx; ask for a PDF
and you get a PDF; ask for a table and you get a table; at the length asked.

Fitri (7 Dec 2026): "the output must be as what they want". No model call here: the request
is read for the form it asks the result in (wanted), and the final answer, with what the
tools of this turn made, is checked for it (check):

- the file is linked in the answer: delivered;
- a tool made it but the answer does not link it: the link is added (attach);
- nothing made it: the agent is sent back ONCE with a plain note (nudge) to make it now
  with its tools instead of describing it or asking first.

A table counts when the answer has a Markdown table (or a spreadsheet was made). Slides are
delivered as a .pptx or a PDF (there is no slide maker; prompt.py says so). The length the
person asked for ("500 words", "2 pages", "in detail") sets the answer's token room
(answer_tokens), so a long piece is not cut at the chat's usual limit.
"""

import re
from dataclasses import dataclass, field

# The form a result is wanted in -> the file extensions that deliver it.
EXTS: dict[str, frozenset[str]] = {
    "xlsx": frozenset({"xlsx", "xlsm"}),
    "csv": frozenset({"csv"}),
    "docx": frozenset({"docx"}),
    "pdf": frozenset({"pdf"}),
    "pptx": frozenset({"pptx", "pdf"}),
    "image": frozenset({"png", "jpg", "jpeg", "webp"}),
}
WORDS = {
    "xlsx": r"excel|xlsx|xls|spreadsheet|workbook|hamparan(?:\s+elektronik)?",
    "csv": r"csv",
    "docx": r"docx|ms\s*word|microsoft\s+word|word\s+(?:file|document|doc|format|version)",
    "pdf": r"pdf",
    "pptx": r"powerpoint|pptx|ppt|slides?|slaid|deck|pembentangan",
    "image": r"png|jpe?g",
}
NAMES = {
    "xlsx": "an Excel file (.xlsx)",
    "csv": "a CSV file (.csv)",
    "docx": "a Word file (.docx)",
    "pdf": "a PDF file (.pdf)",
    "pptx": "slides (.pptx, or a PDF of the slides)",
    "image": "a picture file (PNG or JPG)",
    "table": "a table",
}
TOOLS_FOR = {
    "xlsx": "make_spreadsheet, or convert_file to xlsx",
    "csv": "make_spreadsheet with format csv, or convert_file to csv",
    "docx": "make_document or make_report with format docx, or convert_file to docx",
    "pdf": "make_report, make_document, export_document or convert_file to pdf",
    "pptx": "pptx_edit on a given deck, else make_report as a PDF",
    "image": "convert_file to png or jpg, or design_poster",
}
_INTO = r"(?:(?:in|as|into|to|onto|dalam|ke|kepada|sebagai|bentuk|format|versi)\s+){1,3}"
_MAKE = (
    r"(?:make|create|generate|prepare|produce|export|save|give\s+me|send\s+me|"
    r"buat(?:kan)?|sediakan|hasilkan|jana|eksport|simpan)"
)
_NEED = r"(?:need|want|require|nak|mahu|perlukan|perlu)"
# The file named is the input, not the result: "the attached PDF", "this Excel", "pdf ini".
_INPUT_BEFORE = re.compile(
    r"\b(this|the|that|these|those|attached|uploaded|enclosed|your|my|lampiran)\s+"
    r"(attached\s+|uploaded\s+)?$",
    re.IGNORECASE,
)
_INPUT_AFTER = re.compile(r"^\s+(ini|itu|tersebut|yang\s+dilampirkan|attached)\b", re.I)
# P218: "jangan buat fail", "no need for a PDF", "don't make a file": the text itself is wanted.
_NOT = (
    r"\b(?:do\s+not|don'?t|no\s+need\s+(?:to|for)|without|jangan|usah|tanpa|"
    r"(?:tak|tidak)\s*(?:perlu|payah|nak|mahu))\s+(?!lupa|forget)"
)
_NOT_BEFORE = re.compile(rf"(?:{_NOT}|\b(?:not|bukan)\s+)(?:[\w-]+\s+){{0,3}}$", re.IGNORECASE)
_NO_FILE = re.compile(
    rf"{_NOT}(?:(?:mak|creat|generat|produc|sav)(?:e|ing)\s+|"
    r"(?:buat|hasil|jana|sedia|simpan)(?:kan)?\s+)?"
    r"(?:(?:an?|any|another|separate|apa-apa|sebarang)\s+)*"
    r"(?:files?|fail|documents?|dokumen|attachments?|lampiran)\b(?!\s+(?:number|name|no)\b)"
    r"|\bno\s+(?:files?|attachments?)\b(?=\s*(?:please|needed|[.,;!)]|$))",
    re.IGNORECASE,
)
_LINK = re.compile(r"/api/files/([A-Za-z0-9_-]+)/download")
_FILE_NAME = re.compile(r"([^\s\[\]()/|:*?\"<>]+(?:[ ][^\s\[\]()/|:*?\"<>]+)*\.([A-Za-z0-9]{2,5}))")
_MD_LINK = re.compile(r"\[([^\]\n]+)\]\((/api/files/[A-Za-z0-9_-]+/download[^)\s]*)\)")
_TABLE_ROW = re.compile(r"^\s*\|.+\|\s*$", re.MULTILINE)
_TABLE_ASK = re.compile(
    r"\b(in\s+a\s+table|as\s+a\s+table|in\s+table|table\s+form|tabular|tabulate|"
    r"(make|create|give\s+me|show)\s+(me\s+)?a\s+table|"
    r"dalam\s+(bentuk\s+)?jadual|jadualkan|buat(kan)?\s+jadual|bentuk\s+jadual)\b",
    re.IGNORECASE,
)


# P217: a host the model made up in front of our own link: https://api/files/fl_1/download.
_HOST = re.compile(
    r"\b(?:https?|sandbox):/{0,3}(?:[^\s()/\"'<>]+/)?"
    r"(?=api/(?:files/fl_\w+/download|agents/report-page/fl_\w+))"
)


def own_links(text: str) -> str:
    """The answer with its links to our own files as the tools gave them, so they open."""
    return _HOST.sub("/", text or "")


def _patterns(kind: str) -> list[re.Pattern[str]]:
    w = WORDS[kind]
    pats = [
        # "to Excel", "as a PDF", "dalam bentuk PDF", "convert it into a Word document"
        re.compile(rf"\b{_INTO}(?:an?\s+|the\s+)?(?P<f>{w})\b", re.IGNORECASE),
        # "make an Excel of ...", "export the list as ...", "buat excel ..."
        re.compile(rf"\b{_MAKE}\b[^.?!\n]{{0,40}}?\b(?P<f>{w})\b", re.IGNORECASE),
        # "I need an Excel file", "nak pdf"
        re.compile(rf"\b{_NEED}\s+(?:an?\s+|the\s+)?(?P<f>{w})\b", re.IGNORECASE),
    ]
    if kind == "docx":  # "to Word", "dalam bentuk word" (never "in a word", "word count")
        pats.append(re.compile(rf"\b{_INTO}(?P<f>word)\b(?!\s+count)", re.IGNORECASE))
    return pats


_COMPILED = {k: _patterns(k) for k in WORDS}


def _is_input(text: str, m: re.Match[str]) -> bool:
    return bool(
        _INPUT_BEFORE.search(text[max(0, m.start("f") - 30) : m.start("f")])
        or _INPUT_AFTER.match(text[m.end("f") : m.end("f") + 25])
        or _NOT_BEFORE.search(text[max(0, m.start("f") - 50) : m.start("f")])
    )


def wanted(text: str) -> list[str]:
    """The forms the request asks its result in: xlsx, csv, docx, pdf, pptx, image, table.
    A file only mentioned as the input ("summarise the attached PDF", "convert this PDF to
    Excel": the PDF) is not one."""
    text = text or ""
    found: list[tuple[int, str]] = []
    for kind, pats in _COMPILED.items():
        hits = [m.start() for p in pats for m in p.finditer(text) if not _is_input(text, m)]
        if hits:
            found.append((min(hits), kind))
    kinds = [k for _, k in sorted(found)]
    if _TABLE_ASK.search(text) and not {"xlsx", "csv"} & set(kinds):
        kinds.append("table")
    return kinds


def no_file(text: str) -> bool:
    """The request says to write it in the answer and make no file (and asks for none)."""
    return bool(_NO_FILE.search(text or "")) and not set(wanted(text)) - {"table"}


@dataclass
class Check:
    ok: bool
    attach: str = ""  # links to add to the answer (made by a tool, not linked)
    missing: list[str] = field(default_factory=list)


def files_in(text: str) -> list[tuple[str, str, str]]:
    """(name, extension, link) of each office file linked in `text` (an answer, or a tool's
    result: "Saved [id] folder/name.xlsx (open: /api/files/id/download?inline=1)")."""
    out: list[tuple[str, str, str]] = []
    seen: set[str] = set()
    for m in _MD_LINK.finditer(text or ""):
        name, link = m.group(1).strip(), m.group(2)
        fid = _LINK.search(link)
        ext = name.rsplit(".", 1)[-1].lower() if "." in name else ""
        if fid and fid.group(1) not in seen:
            seen.add(fid.group(1))
            out.append((name, ext, link))
    for line in (text or "").splitlines():
        for fid in _LINK.finditer(line):
            if fid.group(1) in seen:
                continue
            names = [n for n in _FILE_NAME.findall(line[: fid.start()]) if n]
            if not names:
                continue
            name, ext = names[-1]
            name = name.rsplit("/", 1)[-1].strip()
            seen.add(fid.group(1))
            out.append((name, ext.lower(), f"/api/files/{fid.group(1)}/download?inline=1"))
    return out


def check(kinds: list[str], answer: str, made: list[str]) -> Check:
    """Does `answer` deliver every form in `kinds`? `made`: this turn's tool results."""
    if not kinds:
        return Check(True)
    linked = files_in(answer)
    produced = [f for r in made for f in files_in(r)]
    attach: list[str] = []
    missing: list[str] = []
    for kind in kinds:
        if kind == "table":
            if len(_TABLE_ROW.findall(answer or "")) >= 2:
                continue
            if any(ext in ("xlsx", "csv") for _, ext, _ in linked + produced):
                continue
            missing.append(kind)
            continue
        exts = EXTS[kind]
        if any(ext in exts for _, ext, _ in linked):
            continue
        ready = [(n, link) for n, ext, link in produced if ext in exts]
        if ready:
            attach += [f"[{n}]({link})" for n, link in ready if link not in (answer or "")]
            continue
        missing.append(kind)
    add = ("\n\n" + "\n".join(f"- {a}" for a in dict.fromkeys(attach))) if attach else ""
    return Check(not missing, add, missing)


def nudge(missing: list[str]) -> str:
    """The note that sends the agent back once (never shown to the person)."""
    what = "; ".join(NAMES[k] for k in missing)
    how = "; ".join(f"{NAMES[k]}: {TOOLS_FOR[k]}" for k in missing if k in TOOLS_FOR)
    if missing == ["table"]:
        return (
            "(System note, not from the person: they asked for the result as a table. Give "
            "your answer again with the figures in a Markdown table. Do not ask them anything.)"
        )
    return (
        f"(System note, not from the person: they asked for {what}, and your answer does not "
        f"include it. Make it now with your tools ({how}) and link the file in your answer. "
        "Do not describe it instead, and do not ask them anything first: use what you have "
        "and say in one line what you assumed.)"
    )


_WORDS_ASKED = re.compile(r"\b(\d{2,5})\s*(?:-\s*)?(words?|perkataan|patah\s+perkataan)\b", re.I)
_PAGES_ASKED = re.compile(r"\b(\d{1,2})\s*(?:-\s*)?(pages?|muka\s+surat|halaman|mukasurat)\b", re.I)
_LONG_ASKED = re.compile(
    r"\b(in\s+detail|detailed|comprehensive|thorough|full\s+(report|details|version)|long|"
    r"terperinci|lengkap|panjang|secara\s+terperinci)\b",
    re.IGNORECASE,
)
_SHORT_ASKED = re.compile(
    r"\b(brief(ly)?|short|in\s+one\s+line|one\s+sentence|tl;?dr|ringkas(nya)?|pendek|"
    r"satu\s+ayat)\b",
    re.IGNORECASE,
)
MAX_ANSWER_TOKENS = 6000


def answer_tokens(text: str, usual: int) -> int:
    """Room for the answer: the usual, or more when the person asked for a long piece."""
    text = text or ""
    room = usual
    if m := _WORDS_ASKED.search(text):
        room = max(room, int(int(m.group(1)) * 1.6) + 400)
    if m := _PAGES_ASKED.search(text):
        room = max(room, int(m.group(1)) * 700 + 400)
    if _LONG_ASKED.search(text) and not _SHORT_ASKED.search(text):
        room = max(room, 2400)
    return min(room, MAX_ANSWER_TOKENS)

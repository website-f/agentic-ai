"""Office documents: minutes of meeting, reports (cover, contents, numbered sections) and
forms (leave application, expense claim, staff particulars, or any form by sections)."""

from typing import Any

from . import model as M
from .common import Ctx, md_blocks, party, sections
from .spec import F, Kind

# ---------------------------------------------------------------- minutes


def _people(c: Ctx, key: str) -> list[str]:
    v = c.f.get(key)
    if isinstance(v, list):
        out = []
        for p in v:
            if isinstance(p, dict):
                name = str(p.get("name") or "").strip()
                role = str(p.get("role") or p.get("title") or "").strip()
                out.append(f"{name} ({role})" if role else name)
            elif str(p).strip():
                out.append(str(p).strip())
        return out
    return c.items(key)


def build_minutes(c: Ctx) -> M.Doc:
    meeting = c.s("meeting")
    no = c.s("meeting_no")
    title = c.L("Minutes of Meeting", "Minit Mesyuarat")
    d = M.Doc(title=f"{title}: {meeting}", theme=c.theme, lang=c.lang, brand=c.brand,
              running=f"{title}: {meeting}", ref=c.s("ref") or c.number)  # fmt: skip
    head = f"{title} {meeting}" + (f" {c.L('No.', 'Bil.')} {no}" if no else "")
    d.add(M.Para(f"**{head.upper()}**", align="center", size=12.5, space=4))
    rows = [(c.L("Date", "Tarikh"), c.date("date", True))]
    for key, en, ms in (("time", "Time", "Masa"), ("venue", "Venue", "Tempat"),
                        ("chair", "Chair", "Pengerusi")):  # fmt: skip
        if c.s(key):
            rows.append((c.L(en, ms), c.s(key)))
    d.add(M.Fields(rows, label_mm=26, space=2, ruled=True))
    d.add(M.Heading(c.L("Attendance", "Kehadiran"), 2))
    for key, en, ms in (("attendees", "Present", "Hadir"),
                        ("absent", "Absent with apologies", "Tidak hadir dengan maaf"),
                        ("in_attendance", "In attendance", "Turut hadir")):  # fmt: skip
        ppl = _people(c, key)
        if ppl:
            d.add(M.Para(f"**{c.L(en, ms)}**", align="left", space=1))
            d.add(M.Bullets(ppl, True))
    actions: list[list[str]] = []
    for n, item in enumerate(c.rows("agenda"), 1):
        d.add(M.Heading(str(item.get("title") or item.get("heading") or "—"), 1, f"{n}.", True))
        disc = item.get("discussion") or item.get("body") or ""
        paras = disc if isinstance(disc, list) else [p for p in str(disc).split("\n\n") if p]
        k = 0
        for p in paras:
            k += 1
            d.add(M.Para(str(p).strip(), label=f"{n}.{k}"))
        decisions = item.get("decisions") or item.get("decision") or []
        if isinstance(decisions, str):
            decisions = [decisions]
        for dec in decisions:
            k += 1
            d.add(M.Para(f"**{c.L('Decision', 'Keputusan')}:** {dec}", label=f"{n}.{k}"))
        for a in item.get("actions") or []:
            if isinstance(a, dict):
                actions.append([f"{n}", str(a.get("action") or ""), str(a.get("by") or ""),
                                str(a.get("due") or "")])  # fmt: skip
            elif str(a).strip():
                actions.append([f"{n}", str(a), "", ""])
    if actions:
        d.add(M.Heading(c.L("Action summary", "Ringkasan tindakan"), 2),
              M.Table([c.L("Agenda", "Agenda"), c.L("Action", "Tindakan"),
                       c.L("By", "Oleh"), c.L("Due", "Tarikh")], actions, [11, 51, 21, 17],
                      ["C", "L", "L", "L"]))  # fmt: skip
    nxt = c.s("next_meeting")
    if nxt:
        d.add(M.Para(c.L(f"The next meeting will be held on {nxt}.",
                         f"Mesyuarat seterusnya akan diadakan pada {nxt}.")))  # fmt: skip
    if c.s("adjourned"):
        d.add(M.Para(c.L(f"The meeting adjourned at {c.s('adjourned')}.",
                         f"Mesyuarat ditangguhkan pada jam {c.s('adjourned')}.")))  # fmt: skip
    boxes = [
        c.L("Prepared by", "Disediakan oleh"),
        c.L("Confirmed by (Chair)", "Disahkan oleh (Pengerusi)"),
    ]
    d.add(M.Spacer(3), M.SignBoxes(boxes))
    return d


# ---------------------------------------------------------------- report


def build_report(c: Ctx) -> M.Doc:
    title = c.s("title")
    rows = []
    for key, en, ms in (("prepared_for", "Prepared for", "Disediakan untuk"),
                        ("prepared_by", "Prepared by", "Disediakan oleh")):  # fmt: skip
        v = "\n".join(party(c.f.get(key))) if isinstance(c.f.get(key), dict) else c.s(key)
        if v:  # "the board" stands on the cover as a name
            rows.append((c.L(en, ms), v[0].upper() + v[1:]))
    rows.append((c.L("Date", "Tarikh"), c.date("date", True)))
    if c.s("ref") or c.number:
        rows.append((c.L("Reference", "Rujukan"), c.s("ref") or c.number))
    conf = c.L("Confidential", "Sulit") if c.f.get("confidential") else ""
    d = M.Doc(title=title, theme=c.theme, lang=c.lang, brand=c.brand, running=title,
              ref=conf or (c.s("ref") or c.number),
              cover=M.Cover(title, c.s("subtitle"), c.s("kicker") or c.L("Report", "Laporan"),
                            rows, conf))  # fmt: skip
    secs = c.rows("sections")
    toc = c.f.get("toc")
    if toc or (toc is None and len(secs) >= 4):
        d.add(M.Contents())
    start = 1
    if c.s("summary"):
        d.add(M.Heading(c.L("Executive summary", "Ringkasan eksekutif"), 1))
        d.add(*md_blocks(c.s("summary")))
    d.add(*sections(c, "sections", start))
    apps = c.rows("appendices")
    for i, a in enumerate(apps):
        letter = "ABCDEFGHIJ"[i % 10]
        d.add(M.PageBreak(), M.Heading(
            f"{c.L('Appendix', 'Lampiran')} {letter}: {a.get('heading') or a.get('title') or ''}",
            1))  # fmt: skip
        d.add(*md_blocks(str(a.get("body") or "")))
    return d


# ---------------------------------------------------------------- forms


def _preset(c: Ctx, form: str) -> tuple[str, list[dict[str, Any]], str, list[str]]:
    """(title, sections, declaration, approval boxes) for the common forms."""
    L = c.L
    if form == "leave_application":
        return (
            L("Leave Application Form", "Borang Permohonan Cuti"),
            [
                {"title": L("Applicant", "Pemohon"), "cols": 2, "fields": [
                    L("Name", "Nama"), L("Staff No.", "No. Pekerja"),
                    L("Position", "Jawatan"), L("Department", "Jabatan")]},
                {"title": L("Leave details", "Butiran cuti"), "cols": 2, "fields": [
                    L("From", "Dari"), L("To", "Hingga"), L("No. of days", "Bilangan hari"),
                    L("Balance before", "Baki sebelum"), L("Reason", "Sebab"),
                    L("Contact during leave", "Hubungan semasa cuti"),
                    L("Work handed over to", "Tugas diserahkan kepada"), L("Signature",
                    "Tandatangan")],
                 "checks": {"label": L("Type:", "Jenis:"), "options": [
                     L("Annual", "Tahunan"), L("Medical", "Sakit"), L("Emergency", "Kecemasan"),
                     L("Unpaid", "Tanpa gaji"), L("Other", "Lain-lain")]}},
            ],
            L("I declare that the information above is true.",
              "Saya mengaku bahawa maklumat di atas adalah benar."),
            [L("Recommended by (Head of Department)", "Disokong oleh (Ketua Jabatan)"),
             L("Approved by", "Diluluskan oleh")],
        )  # fmt: skip
    if form == "expense_claim":
        return (
            L("Expense Claim Form", "Borang Tuntutan Perbelanjaan"),
            [
                {"title": L("Claimant", "Penuntut"), "cols": 2, "fields": [
                    L("Name", "Nama"), L("Staff No.", "No. Pekerja"),
                    L("Department", "Jabatan"), L("Month", "Bulan")]},
                {"title": L("Claims", "Tuntutan"), "table": {
                    "header": [L("No.", "Bil."), L("Date", "Tarikh"),
                               L("Description", "Perihal"), L("Receipt No.", "No. Resit"),
                               L("Amount (RM)", "Amaun (RM)")],
                    "rows": [[str(i), "", "", "", ""] for i in range(1, 9)]
                    + [["", "", "**" + L("TOTAL", "JUMLAH") + "**", "", ""]]}},
            ],
            L("I certify that the expenses above were incurred on official business and the "
              "receipts are attached.",
              "Saya mengesahkan bahawa perbelanjaan di atas adalah untuk urusan rasmi dan resit "
              "dilampirkan."),
            [L("Claimant", "Penuntut"), L("Verified by", "Disemak oleh"),
             L("Approved by", "Diluluskan oleh")],
        )  # fmt: skip
    if form == "staff_particulars":
        return (
            L("Staff Particulars Form", "Borang Maklumat Pekerja"),
            [
                {"title": L("Personal details", "Maklumat peribadi"), "cols": 2, "fields": [
                    L("Full name", "Nama penuh"), L("IC / Passport No.", "No. K/P / Pasport"),
                    L("Date of birth", "Tarikh lahir"), L("Nationality", "Warganegara"),
                    L("Phone", "Telefon"), L("Email", "E-mel"),
                    L("Address", "Alamat"), L("Marital status", "Status perkahwinan")],
                 "tall": [L("Address", "Alamat")]},
                {"title": L("Employment", "Pekerjaan"), "cols": 2, "fields": [
                    L("Position", "Jawatan"), L("Department", "Jabatan"),
                    L("Start date", "Tarikh mula"), L("Staff No.", "No. Pekerja")]},
                {"title": L("Statutory & bank", "Berkanun & bank"), "cols": 2, "fields": [
                    L("EPF No.", "No. KWSP"), L("SOCSO No.", "No. PERKESO"),
                    L("Income tax No.", "No. cukai pendapatan"), L("Bank & account No.",
                    "Bank & no. akaun")]},
                {"title": L("Emergency contact", "Hubungan kecemasan"), "cols": 2, "fields": [
                    L("Name", "Nama"), L("Relationship", "Hubungan"), L("Phone", "Telefon"),
                    L("Address", "Alamat")]},
            ],
            L("I declare that the information above is true and consent to the company keeping "
              "it for employment purposes under the Personal Data Protection Act 2010.",
              "Saya mengaku maklumat di atas adalah benar dan bersetuju syarikat menyimpannya "
              "bagi tujuan pekerjaan di bawah Akta Perlindungan Data Peribadi 2010."),
            [L("Employee", "Pekerja"), L("Received by (HR)", "Diterima oleh (HR)")],
        )  # fmt: skip
    return (c.s("title"), c.rows("sections"), c.s("declaration"), c.items("approvals"))


FORMS = ("leave_application", "expense_claim", "staff_particulars")


def build_form(c: Ctx) -> M.Doc:
    form = c.s("form")
    title, secs, decl, boxes = _preset(c, form if form in FORMS else "")
    if c.s("title"):
        title = c.s("title")
    if form not in FORMS:
        secs, decl = c.rows("sections") or secs, c.s("declaration") or decl
        boxes = c.items("approvals") or boxes
    values: dict[str, Any] = c.f.get("values") if isinstance(c.f.get("values"), dict) else {}
    no = c.s("form_no")
    d = M.Doc(title=title, theme=c.theme, lang=c.lang, brand=c.brand, running=title,
              ref=no)  # fmt: skip
    d.add(M.Para(f"**{title.upper()}**", align="center", size=13, space=1.5))
    if no:
        d.add(M.Para(no, align="center", size=8.5, muted=True, space=3))
    if c.s("intro"):
        d.add(M.Para(c.s("intro"), size=9.2, muted=True))
    d.add(M.Spacer(2))
    for s in secs:
        t = s.get("table")
        if isinstance(t, dict):
            if s.get("title"):
                d.add(M.FormGrid([], str(s["title"])))
            d.add(M.Table([str(x) for x in t.get("header") or []],
                          [[str(x) for x in r] for r in t.get("rows") or []],
                          [6, 16, 46, 16, 16], ["C", "L", "L", "L", "R"]))  # fmt: skip
            continue
        rows = []
        for fld in s.get("fields") or []:
            label, _, val = str(fld).partition("=")
            label = label.strip()
            rows.append((label, val.strip() or str(values.get(label) or "")))
        d.add(M.FormGrid(rows, str(s.get("title") or ""), int(s.get("cols") or 1),
                         [str(x) for x in s.get("tall") or []]))  # fmt: skip
        ch = s.get("checks")
        if isinstance(ch, dict):
            chosen = values.get(str(ch.get("label") or "")) or []
            d.add(M.Checks(str(ch.get("label") or ""), [str(o) for o in ch.get("options") or []],
                           chosen if isinstance(chosen, list) else [str(chosen)]))  # fmt: skip
    if decl:
        d.add(M.Note(decl, c.L("Declaration", "Akuan")))
    if boxes:
        d.add(M.SignBoxes(boxes))
    return d


_SECTIONS = "[{heading, body}] body = markdown (paragraphs, - bullets, | tables |, ## sub)"

KINDS = [
    Kind(
        "minutes",
        "office",
        "Minutes of meeting",
        "Minit mesyuarat",
        "Record a meeting: attendance, numbered agenda items, decisions, action table.",
        "classic",
        "minutes",
        "MOM",
        (
            F("meeting", "text", True, "e.g. Monthly Management Meeting"),
            F("date", "date", True),
            F("attendees", "list", True, "names or {name, role}"),
            F(
                "agenda",
                "rows",
                True,
                "[{title, discussion (text or list), decisions[], actions[{action, by, due}]}]",
            ),
            F("meeting_no", hint="e.g. 3/2026"),
            F("time"),
            F("venue"),
            F("chair"),
            F("absent", "list"),
            F("in_attendance", "list"),
            F("next_meeting"),
            F("adjourned", hint="time"),
        ),
        build_minutes,
        sections="title, date/venue/chair, attendance, 1. AGENDA (1.1, 1.2, "
        "decisions), action summary table, prepared/confirmed boxes",
    ),  # fmt: skip
    Kind(
        "report",
        "office",
        "Report",
        "Laporan",
        "A designed report: cover, contents, executive summary, numbered sections, appendices.",
        "corporate",
        "report",
        "RPT",
        (
            F("title", "text", True),
            F("sections", "sections", True, _SECTIONS),
            F("subtitle"),
            F("summary", hint="executive summary (markdown)"),
            F("prepared_for"),
            F("prepared_by"),
            F("date", "date"),
            F("kicker"),
            F("toc", "bool"),
            F("confidential", "bool"),
            F("appendices", "sections"),
            F("ref"),
        ),
        build_report,
    ),  # fmt: skip
    Kind(
        "hr_form",
        "hr",
        "Form",
        "Borang",
        "A printable form: leave_application, expense_claim, staff_particulars, or your own "
        "sections of fields.",
        "classic",
        "form",
        "",
        (
            F("form", hint="leave_application | expense_claim | staff_particulars | custom"),
            F("title", hint="custom forms"),
            F(
                "sections",
                "rows",
                hint="custom: [{title, cols "
                "(1|2), fields ['Label' or 'Label=value'], tall[], checks{label, options[]}}]",
            ),
            F("values", "object", hint="label -> answer, to pre-fill"),
            F("form_no"),
            F("intro"),
            F("declaration"),
            F("approvals", "list", hint="signature box labels"),
        ),
        build_form,
    ),  # fmt: skip
]

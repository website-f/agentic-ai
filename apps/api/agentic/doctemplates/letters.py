"""Letters: the official letter (surat rasmi), the memo, and the HR letters (offer,
warning, show cause, confirmation, termination), in English and Malay.

Layout follows Malaysian practice (e.g. the public-sector and university guides on surat
rasmi): references and date at the top right (Ruj. Kami, Ruj. Tuan, Tarikh), the
recipient on the left with "(u.p.: ...)", "Tuan/Puan,", the subject (PERKARA) in bold
capitals without a full stop, the first paragraph unnumbered and the next ones numbered from
2, "Sekian, terima kasih.", an optional slogan ("BERKHIDMAT UNTUK NEGARA" for letters to and
from government), "Yang benar," (or "Saya yang menjalankan amanah,"), the name in capitals in
brackets, then s.k. (copies) and Lampiran (enclosures).
"""

from typing import Any

from . import model as M
from .common import Ctx, attention, party
from .spec import F, Kind


def _doc(c: Ctx, title: str, ref: str = "") -> M.Doc:
    return M.Doc(title=title, theme=c.theme, lang=c.lang, brand=c.brand, letter=True,
                 running=title, ref=ref)  # fmt: skip


def _para_items(c: Ctx, key: str = "paragraphs") -> list[Any]:
    v = c.f.get(key)
    if isinstance(v, list):
        return [x for x in v if (isinstance(x, dict) and (x.get("text") or x.get("points")))
                or (isinstance(x, str) and x.strip())]  # fmt: skip
    if isinstance(v, str) and v.strip():
        return [p.strip() for p in v.split("\n\n") if p.strip()]
    body = c.s("body")
    return [p.strip() for p in body.split("\n\n") if p.strip()] if body else []


def numbered(c: Ctx, paras: list[Any], mode: str = "", start: int = 1) -> list[M.Block]:
    """Paragraphs of a letter. mode official: the first unnumbered, then 2, 3...; all: 1,
    2, 3...; none. A paragraph may be {text, points}: the points become (a), (b)..."""
    mode = mode or c.s("numbering") or ("official" if c.lang == "ms" else
                                        ("all" if len(paras) >= 3 else "none"))  # fmt: skip
    out: list[M.Block] = []
    n = start - 1
    for i, p in enumerate(paras):
        text = str(p.get("text") or "") if isinstance(p, dict) else str(p)
        points = list(p.get("points") or []) if isinstance(p, dict) else []
        lines = text.split("\n")
        if (
            not points
            and len(lines) > 1
            and all(ln.strip().startswith(("- ", "* ", "• ")) for ln in lines[1:])
        ):
            text, points = lines[0], [ln.strip()[2:] for ln in lines[1:]]
        n += 1
        label = ""
        if mode == "all" or (mode == "official" and i > 0):
            label = f"{n}."
        out.append(M.Para(text, label=label, space=1.8 if points else 3.2))
        if points:
            out.append(M.Bullets([str(x) for x in points], True, 1, "alpha",
                                 indent=10 if label else 0))  # fmt: skip
    return out


def refs(c: Ctx, ref: str) -> M.Fields:
    rows = [(c.L("Our Ref.", "Ruj. Kami"), ref)]
    if c.s("their_ref"):
        rows.append((c.L("Your Ref.", "Ruj. Tuan"), c.s("their_ref")))
    rows.append((c.L("Date", "Tarikh"), c.date("date", True)))
    return M.Fields(rows, align="right", space=6)


def recipient(c: Ctx, key: str = "recipient") -> list[M.Block]:
    v = c.f.get(key)
    lines = party(v)
    if not lines:
        return []
    out: list[M.Block] = [M.Lines(lines, bold_first=True, space=2 if attention(v) else 5)]
    att = attention(v) or c.s("attention")
    if att:
        out.append(M.Para(c.L(f"**Attn: {att}**", f"**(u.p.: {att})**"), align="left", space=5))
    return out


def salutation(c: Ctx, default_en: str = "Dear Sir/Madam,") -> M.Para:
    return M.Para(c.s("salutation") or c.L(default_en, "Tuan/Puan,"), align="left", space=4)


def closing(c: Ctx, thanks: bool = True, named: bool | None = None) -> M.Signature:
    lead: list[str] = []
    if thanks:
        lead.append(c.s("closing") or c.L("Thank you.", "Sekian, terima kasih."))
    for s in (
        c.items("slogan")
        if isinstance(c.f.get("slogan"), list)
        else ([c.s("slogan")] if c.s("slogan") else [])
    ):
        lead += ["", f'**"{s.upper().strip(chr(34))}"**']
    gov = bool(c.f.get("government"))
    sal = c.s("salutation")
    if named is None:
        named = bool(sal) and sal.lower() not in ("dear sir/madam,", "dear sir,", "dear madam,")
    lead += ["", c.s("sign_off") or c.L("Yours sincerely," if named else "Yours faithfully,",
                                        "Saya yang menjalankan amanah," if gov
                                        else "Yang benar,")]  # fmt: skip
    name, title = c.signatory()
    org = c.brand.name if c.brand and c.brand.name else ""
    return M.Signature(lead, name, title, org, brackets=c.lang == "ms")


def tail(c: Ctx) -> list[M.Block]:
    out: list[M.Block] = []
    enc = c.items("enclosures")
    if enc:
        out.append(M.Fields([(c.L("Encl.", "Lampiran"), "\n".join(enc))], label_mm=18,
                            space=2))  # fmt: skip
    cc = c.items("cc")
    if cc:
        out.append(M.Fields([(c.L("c.c.", "s.k."), "\n".join(cc))], label_mm=18, space=2))
    return out


def letter_frame(c: Ctx, title: str, subject: str, body: list[M.Block],
                 after: list[M.Block] | None = None) -> M.Doc:  # fmt: skip
    ref = c.s("ref") or c.number or c.L("[[Our reference]]", "[[Rujukan kami]]")
    d = _doc(c, title, ref)
    d.add(refs(c, ref), *recipient(c), salutation(c), M.Subject(subject), *body,
          closing(c), *tail(c), *(after or []))  # fmt: skip
    return d


# ---------------------------------------------------------------- official letter


def build_letter(c: Ctx) -> M.Doc:
    paras = _para_items(c)
    opening = c.f.get("opening")
    if opening is None and c.lang == "ms" and (c.s("numbering") or "official") == "official":
        opening = "Dengan hormatnya perkara di atas adalah dirujuk."
    if opening:
        paras = [str(opening), *paras]
    subject = c.s("subject")
    return letter_frame(c, subject.title() if subject else c.L("Letter", "Surat"), subject,
                        numbered(c, paras))  # fmt: skip


# ---------------------------------------------------------------- memo


def build_memo(c: Ctx) -> M.Doc:
    ref = c.s("ref") or c.number
    d = M.Doc(title=c.L("Memo", "Memo") + (f": {c.s('subject')}" if c.s("subject") else ""),
              theme=c.theme, lang=c.lang, brand=c.brand, letter=True, ref=ref,
              big_title="MEMO", running="MEMO")  # fmt: skip
    to = "\n".join(party(c.f.get("to"))) or c.s("to")
    frm = "\n".join(party(c.f.get("from"))) or c.s("from")
    rows = [(c.L("To", "Kepada"), to), (c.L("From", "Daripada"), frm)]
    cc = c.items("cc")
    if cc:
        rows.append((c.L("CC", "s.k."), "\n".join(cc)))
    rows += [(c.L("Date", "Tarikh"), c.date("date", True))]
    if ref:
        rows.append((c.L("Ref.", "Ruj."), ref))
    d.add(M.Spacer(1), M.Fields(rows, label_mm=24, bold_values=False, space=1, ruled=True),
          M.Fields([(c.L("Subject", "Perkara"), f"**{c.s('subject').upper()}**")], label_mm=24,
                   space=2, ruled=True))  # fmt: skip
    d.add(M.Spacer(2), *numbered(c, _para_items(c), c.s("numbering") or "all"))
    name, title = c.signatory()
    paras = _para_items(c)
    last = str(paras[-1].get("text") if isinstance(paras[-1], dict) else paras[-1]) if paras else ""
    thanked = last.lower().startswith(("thank", "terima kasih", "sekian"))
    lead = [c.s("closing") or ("" if thanked else c.L("Thank you.", "Sekian, terima kasih."))]
    d.add(M.Signature([x for x in lead if x], name, title, "", brackets=c.lang == "ms",
                      space=12))  # fmt: skip
    return d


# ---------------------------------------------------------------- HR letters


def _employee(c: Ctx) -> list[str]:
    v = c.f.get("employee") or c.f.get("candidate")
    lines = party(v)
    if isinstance(v, dict) and v.get("staff_no"):
        lines.insert(1, c.L(f"Staff No.: {v['staff_no']}", f"No. Pekerja: {v['staff_no']}"))
    return lines


def _hr_frame(c: Ctx, title: str, subject: str, body: list[M.Block], ack: bool = True,
              ack_text: str = "", ack_title: str = "", thanks: bool = True) -> M.Doc:  # fmt: skip
    ref = c.s("ref") or c.number or c.L("[[Our reference]]", "[[Rujukan kami]]")
    d = _doc(c, title, ref)
    who = c.f.get("employee") or c.f.get("candidate") or {}
    d.add(refs(c, ref), M.Lines(_employee(c), bold_first=True, space=2))
    conf = c.L("**PRIVATE & CONFIDENTIAL**", "**SULIT & PERSENDIRIAN**")
    d.add(M.Para(conf, align="left", space=4))
    first = party(who)[0].split()[0] if party(who) else ""
    d.add(M.Para(c.s("salutation") or c.L(f"Dear {first}," if first else "Dear Sir/Madam,",
                                          "Tuan/Puan,"), align="left", space=4))  # fmt: skip
    sal = c.s("salutation")
    named = c.lang == "en" and (bool(first) or bool(sal)) and "sir/madam" not in sal.lower()
    d.add(M.Subject(subject), *body, closing(c, thanks, named), *tail(c))
    if ack:
        d.add(M.Spacer(0, keep=80), M.Rule(),
              M.Heading(ack_title or c.L("Acknowledgement of receipt", "Akuan penerimaan"), 3),
              M.Para(ack_text or c.L(
                  "I acknowledge that I have received and read this letter.",
                  "Saya mengaku telah menerima dan membaca surat ini."), align="left",
                  keep=True),
              M.SignBoxes([c.L("Employee", "Pekerja")],
                          [c.L("Name", "Nama"), c.L("IC No.", "No. K/P"),
                           c.L("Date", "Tarikh")]))  # fmt: skip
    return d


def _terms_table(c: Ctx, rows: list[tuple[str, str]]) -> M.Table:
    rows = [(k, v) for k, v in rows if v]
    return M.Table([], [[k, v] for k, v in rows], [34, 66], label_col=True, plain_header=True,
                   size=9.8)  # fmt: skip


def _money(c: Ctx, key: str, per: str = "") -> str:
    from ..documents.fill import money, number

    v = number(c.f.get(key))
    if v is None:
        return c.s(key)
    return f"{c.currency} {money(v)}" + (f" {per}" if per else "")


def build_offer(c: Ctx) -> M.Doc:
    pos = c.s("position")
    org = c.company()
    body: list[M.Block] = [M.Para(c.L(
        f"We are pleased to offer you employment with **{org}** as **{pos}** on the terms and "
        "conditions below.",
        f"Dengan sukacitanya dimaklumkan bahawa **{org}** bersetuju menawarkan jawatan **{pos}** "
        "kepada tuan/puan tertakluk kepada terma dan syarat berikut:"))]  # fmt: skip
    months = c.s("probation_months")
    body.append(_terms_table(c, [
        (c.L("Position", "Jawatan"), pos),
        (c.L("Department", "Jabatan"), c.s("department")),
        (c.L("Reporting to", "Melapor kepada"), c.s("reporting_to")),
        (c.L("Commencement date", "Tarikh mula bertugas"), c.date("start_date")),
        (c.L("Place of work", "Tempat bertugas"), c.s("work_location")),
        (c.L("Basic salary", "Gaji pokok"), _money(c, "salary", c.L("per month", "sebulan"))),
        (c.L("Probation", "Tempoh percubaan"),
         c.L(f"{months} months", f"{months} bulan") if months.isdigit() else months),
        (c.L("Working hours", "Waktu bekerja"), c.s("working_hours")),
        (c.L("Annual leave", "Cuti tahunan"), c.s("annual_leave")),
        (c.L("Notice period", "Tempoh notis"), c.s("notice_period")),
    ]))  # fmt: skip
    allow = c.items("allowances")
    if allow:
        body += [M.Heading(c.L("Allowances", "Elaun"), 3), M.Bullets(allow)]
    ben = c.items("benefits")
    body += [M.Heading(c.L("Benefits", "Faedah"), 3), M.Bullets(ben + [c.L(
        "Contributions to EPF (KWSP), SOCSO (PERKESO) and EIS (SIP) as required by law.",
        "Caruman KWSP, PERKESO dan SIP mengikut peruntukan undang-undang.")])]  # fmt: skip
    cond = c.items("conditions")
    if cond:
        body += [M.Heading(c.L("Other conditions", "Syarat-syarat lain"), 3), M.Bullets(cond)]
    by = c.date("accept_by")
    body.append(
        M.Para(
            c.L(
                "Please sign the acceptance below and return a copy of this letter"
                + (f" by **{by}**" if by else "")
                + " to confirm that you accept this offer.",
                "Sila tandatangani akuan penerimaan di bawah dan kembalikan salinan surat ini"
                + (f" selewat-lewatnya pada **{by}**" if by else "")
                + " sebagai tanda persetujuan.",
            )
        )
    )
    body.append(M.Para(c.L("We look forward to welcoming you to the team.",
                           "Kami amat berbesar hati untuk menyambut tuan/puan menyertai pasukan "
                           "kami.")))  # fmt: skip
    return _hr_frame(c, c.L("Offer of Employment", "Tawaran Pekerjaan"),
                     c.L(f"Offer of employment: {pos}", f"Tawaran jawatan {pos}"), body,
                     ack_text=c.L(
                         "I accept the offer of employment above on the terms and conditions "
                         "stated in this letter.",
                         "Saya menerima tawaran pekerjaan di atas mengikut terma dan syarat yang "
                         "dinyatakan dalam surat ini."),
                     ack_title=c.L("Acceptance of offer", "Penerimaan tawaran"),
                     thanks=False)  # fmt: skip


_LEVEL = {
    "first": ("First Warning Letter", "Surat Amaran Pertama"),
    "second": ("Second Warning Letter", "Surat Amaran Kedua"),
    "final": ("Final Warning Letter", "Surat Amaran Terakhir"),
}


def build_warning(c: Ctx) -> M.Doc:
    lvl = c.s("level", "first").lower()
    en, ms = _LEVEL.get(lvl, _LEVEL["first"])
    title = c.L(en, ms)
    about = c.s("subject")
    body: list[M.Block] = [M.Para(c.L(
        "Our records show the following:",
        "Rekod pihak syarikat menunjukkan perkara-perkara berikut:"), align="left", space=1.5),
        M.Bullets(c.items("incidents"), True, 1, "alpha")]  # fmt: skip
    if c.s("rule_breached"):
        body.append(M.Para(c.L(
            f"This is a breach of {c.s('rule_breached')}.",
            f"Perbuatan ini melanggar {c.s('rule_breached')}.")))  # fmt: skip
    prev = c.items("previous")
    if prev:
        body += [M.Para(c.L("Previous counselling or warnings:",
                            "Kaunseling atau amaran terdahulu:"), align="left", space=1.5),
                 M.Bullets(prev)]  # fmt: skip
    body.append(M.Para(c.L(
        f"You are hereby given this **{en.lower().replace(' letter', '')}**. You are expected to:",
        f"Dengan ini tuan/puan diberikan **{ms.lower().replace('surat ', '')}**. Tuan/puan "
        "dikehendaki:"), align="left", space=1.5))  # fmt: skip
    body.append(M.Bullets(c.items("expected") or [c.L(
        "observe the company's rules and procedures at all times.",
        "mematuhi peraturan dan prosedur syarikat pada setiap masa.")]))  # fmt: skip
    body.append(M.Para(c.s("consequence") or c.L(
        "Any repetition of this or any other misconduct may lead to further disciplinary action, "
        "which may include dismissal.",
        "Sebarang pengulangan salah laku ini atau salah laku lain boleh mengakibatkan tindakan "
        "tatatertib yang lebih berat, termasuk pembuangan kerja.")))  # fmt: skip
    body.append(M.Para(c.L(
        "A copy of this letter will be kept in your personal file.",
        "Satu salinan surat ini akan disimpan dalam fail peribadi tuan/puan.")))  # fmt: skip
    return _hr_frame(c, title, f"{title}" + (f": {about}" if about else ""), body)


def build_show_cause(c: Ctx) -> M.Doc:
    about = c.s("subject")
    title = c.L("Show Cause Letter", "Surat Tunjuk Sebab")
    body: list[M.Block] = [M.Para(c.L(
        "The company has received information that you are alleged to have committed the "
        "following:",
        "Pihak syarikat telah menerima maklumat bahawa tuan/puan didakwa telah melakukan "
        "perkara-perkara berikut:"), align="left", space=2)]  # fmt: skip
    for i, a in enumerate(c.items("allegations"), 1):
        body.append(M.Para(f"**{c.L('Allegation', 'Pertuduhan')} {i}**", align="left", space=1))
        body.append(M.Para(a, indent=0, space=3))
    to = c.s("reply_to") or c.L("the Human Resources Department",
                                "Jabatan Sumber Manusia")  # fmt: skip
    by = c.date("reply_by")
    body.append(M.Para(c.L(
        f"You are required to explain in writing why disciplinary action should not be taken "
        f"against you. Your written explanation must reach {to} by **{by}**.",
        f"Tuan/puan dikehendaki memberikan penjelasan secara bertulis mengapa tindakan "
        f"tatatertib tidak boleh diambil terhadap tuan/puan. Penjelasan bertulis hendaklah "
        f"sampai kepada {to} selewat-lewatnya pada **{by}**.")))  # fmt: skip
    body.append(M.Para(c.L(
        "If no explanation is received by that date, the company will take it that you have no "
        "explanation to give and will decide on the matter on the information it has.",
        "Sekiranya tiada penjelasan diterima pada tarikh tersebut, pihak syarikat akan "
        "menganggap tuan/puan tiada penjelasan untuk diberikan dan akan membuat keputusan "
        "berdasarkan maklumat yang ada.")))  # fmt: skip
    if c.s("suspension"):
        body.append(M.Para(c.s("suspension")))
    body.append(M.Para(c.L(
        "This letter is not a finding that the allegations are true.",
        "Surat ini bukan suatu dapatan bahawa pertuduhan tersebut adalah benar.")))  # fmt: skip
    return _hr_frame(c, title, title + (f": {about}" if about else ""), body)


def build_confirmation(c: Ctx) -> M.Doc:
    pos = c.s("position")
    eff = c.date("effective_date")
    body: list[M.Block] = [
        M.Para(
            c.L(
                "We are pleased to inform you that, following a review of your performance "
                f"during your probation, you are confirmed as **{pos}** with effect from "
                f"**{eff}**.",
                "Dengan sukacitanya dimaklumkan bahawa berdasarkan penilaian prestasi sepanjang "
                f"tempoh percubaan, tuan/puan disahkan dalam jawatan **{pos}** berkuat kuasa "
                f"mulai **{eff}**.",
            )
        )
    ]
    if c.f.get("new_salary") not in (None, ""):
        body.append(M.Para(c.L(
            f"Your basic salary is revised to **{_money(c, 'new_salary')}** per month from the "
            "same date.",
            f"Gaji pokok tuan/puan diselaraskan kepada **{_money(c, 'new_salary')}** sebulan "
            "mulai tarikh yang sama.")))  # fmt: skip
    for p in c.items("notes"):
        body.append(M.Para(p))
    body.append(M.Para(c.L(
        "All other terms and conditions of your employment remain unchanged. Congratulations, "
        "and thank you for your contribution.",
        "Terma dan syarat perkhidmatan yang lain kekal tidak berubah. Tahniah dan terima kasih "
        "atas sumbangan tuan/puan.")))  # fmt: skip
    title = c.L("Confirmation of Employment", "Pengesahan Dalam Jawatan")
    return _hr_frame(c, title, title, body, ack=False)


_TERM = {
    "resignation": ("Acceptance of Resignation", "Penerimaan Peletakan Jawatan"),
    "termination": ("Termination of Employment", "Penamatan Perkhidmatan"),
    "end_of_contract": ("End of Contract of Employment", "Tamat Kontrak Perkhidmatan"),
}


def build_termination(c: Ctx) -> M.Doc:
    typ = c.s("type", "termination").lower().replace(" ", "_")
    en, ms = _TERM.get(typ, _TERM["termination"])
    title = c.L(en, ms)
    last = c.date("last_day")
    body: list[M.Block] = []
    if typ == "resignation":
        body.append(M.Para(c.L(
            f"We acknowledge your letter of resignation and accept it. Your last working day "
            f"will be **{last}**.",
            f"Surat peletakan jawatan tuan/puan telah diterima. Hari terakhir tuan/puan bertugas "
            f"ialah pada **{last}**.")))  # fmt: skip
    elif typ == "end_of_contract":
        body.append(M.Para(c.L(
            f"Your contract of employment ends on **{last}** and will not be renewed.",
            f"Kontrak perkhidmatan tuan/puan akan tamat pada **{last}** dan tidak akan "
            "diperbaharui.")))  # fmt: skip
    else:
        body.append(M.Para(c.L(
            f"We regret to inform you that your employment with the company is terminated with "
            f"effect from **{last}**.",
            f"Dukacita dimaklumkan bahawa perkhidmatan tuan/puan dengan syarikat ditamatkan "
            f"berkuat kuasa mulai **{last}**.")))  # fmt: skip
        if c.s("reason"):
            body.append(M.Para(c.s("reason")))
    if c.s("notice"):
        body.append(M.Para(c.s("notice")))
    pay = c.items("final_pay")
    if pay:
        body += [M.Para(c.L("Your final payment will include:", "Bayaran akhir tuan/puan "
                            "merangkumi:"), align="left", space=1.5), M.Bullets(pay)]  # fmt: skip
    ret = c.items("return_items")
    if ret:
        body += [M.Para(c.L("Please return the following company property on or before your "
                            "last day:", "Sila pulangkan harta syarikat berikut sebelum atau "
                            "pada hari terakhir tuan/puan:"), align="left", space=1.5),
                 M.Bullets(ret)]  # fmt: skip
    body.append(M.Para(c.L("We thank you for your service and wish you well.",
                           "Kami mengucapkan terima kasih atas perkhidmatan tuan/puan dan "
                           "semoga berjaya.")))  # fmt: skip
    return _hr_frame(c, title, title, body)


# ---------------------------------------------------------------- registry

_PARTY = "recipient: {name, title, org, address, attention} or lines of text"
_PARAS = "list of paragraphs (a paragraph may be {text, points[]})"
_EMP = "{name, staff_no, position, department, address}"

KINDS = [
    Kind(
        "letter",
        "letters",
        "Official letter",
        "Surat rasmi",
        "Any formal letter on the letterhead (to a client, supplier, agency, government).",
        "classic",
        "letter",
        "REF",
        (
            F("recipient", "party", True, _PARTY),
            F("subject", "text", True),
            F("paragraphs", "list", True, _PARAS),
            F("date", "date"),
            F("ref", "text", hint="our ref (default: next number)"),
            F("their_ref"),
            F("salutation"),
            F("opening", hint="ms default: 'Dengan hormatnya perkara di atas adalah dirujuk.'"),
            F("numbering", hint="official | all | none"),
            F("slogan", hint="e.g. BERKHIDMAT UNTUK NEGARA (only for letters with government)"),
            F("government", "bool", hint="close 'Saya yang menjalankan amanah,'"),
            F("signatory", "object", hint="{name, title}; default company kit"),
            F("cc", "list"),
            F("enclosures", "list"),
        ),
        build_letter,
        sections="refs+date right, recipient, Tuan/Puan, bold PERKARA, numbered paragraphs, "
        "Sekian terima kasih, Yang benar, signature, s.k.",
        example={
            "recipient": {
                "name": "Pengarah",
                "org": "Jabatan Contoh",
                "address": "Aras 3, Jalan Contoh\n62000 Putrajaya",
                "attention": "Encik Ali",
            },
            "subject": "Permohonan lanjutan tempoh projek",
            "paragraphs": [
                "Syarikat memohon lanjutan tempoh selama 30 hari.",
                "Bersama-sama ini dilampirkan jadual baharu.",
            ],
        },
    ),  # fmt: skip
    Kind(
        "memo",
        "letters",
        "Internal memo",
        "Memo dalaman",
        "A short internal note between departments or to staff.",
        "classic",
        "memo",
        "MEMO",
        (
            F("to", "party", True),
            F("from", "party", True),
            F("subject", "text", True),
            F("paragraphs", "list", True, _PARAS),
            F("cc", "list"),
            F("date", "date"),
            F("ref"),
            F("signatory", "object"),
        ),
        build_memo,
        sections="MEMO title, To/From/CC/Date/Ref, Subject bar, numbered points",
    ),  # fmt: skip
    Kind(
        "offer_letter",
        "hr",
        "Offer of employment",
        "Surat tawaran pekerjaan",
        "Offer a job to a candidate (with terms table and acceptance slip).",
        "classic",
        "hr",
        "HR",
        (
            F("candidate", "party", True, _EMP),
            F("position", "text", True),
            F("start_date", "date", True),
            F("salary", "number", True, "monthly basic"),
            F("department"),
            F("reporting_to"),
            F("work_location"),
            F("probation_months"),
            F("working_hours"),
            F("annual_leave"),
            F("notice_period"),
            F("allowances", "list"),
            F("benefits", "list"),
            F("conditions", "list"),
            F("accept_by", "date"),
            F("date", "date"),
            F("ref"),
            F("signatory", "object"),
        ),
        build_offer,
        sections="terms table, allowances, benefits (EPF/SOCSO/EIS), acceptance box",
    ),  # fmt: skip
    Kind(
        "warning_letter",
        "hr",
        "Warning letter",
        "Surat amaran",
        "Warn an employee about misconduct (first, second or final warning), facts only.",
        "classic",
        "hr",
        "HR",
        (
            F("employee", "party", True, _EMP),
            F("incidents", "list", True, "dated facts, one per item"),
            F("level", hint="first | second | final"),
            F("subject", hint="e.g. Lateness"),
            F("rule_breached"),
            F("previous", "list"),
            F("expected", "list"),
            F("consequence"),
            F("date", "date"),
            F("ref"),
            F("signatory", "object"),
            F("cc", "list"),
        ),
        build_warning,
        sections="confidential, incidents (a)(b), rule, expectations, "
        "consequence, acknowledgement box",
    ),  # fmt: skip
    Kind(
        "show_cause_letter",
        "hr",
        "Show cause letter",
        "Surat tunjuk sebab",
        "Ask an employee to explain alleged misconduct in writing before any decision.",
        "classic",
        "hr",
        "HR",
        (
            F("employee", "party", True, _EMP),
            F("allegations", "list", True),
            F("reply_by", "date", True),
            F("reply_to"),
            F("subject"),
            F("suspension"),
            F("date", "date"),
            F("ref"),
            F("signatory", "object"),
            F("cc", "list"),
        ),
        build_show_cause,
        sections="allegations numbered, reply deadline, fairness line, acknowledgement",
    ),  # fmt: skip
    Kind(
        "confirmation_letter",
        "hr",
        "Confirmation of employment",
        "Surat pengesahan jawatan",
        "Confirm an employee after probation (optionally with a revised salary).",
        "classic",
        "hr",
        "HR",
        (
            F("employee", "party", True, _EMP),
            F("position", "text", True),
            F("effective_date", "date", True),
            F("new_salary", "number"),
            F("notes", "list"),
            F("date", "date"),
            F("ref"),
            F("signatory", "object"),
            F("cc", "list"),
        ),
        build_confirmation,
    ),  # fmt: skip
    Kind(
        "termination_letter",
        "hr",
        "Termination / resignation letter",
        "Surat penamatan / penerimaan peletakan jawatan",
        "End employment: accept a resignation, end a contract, or terminate (facts only).",
        "classic",
        "hr",
        "HR",
        (
            F("employee", "party", True, _EMP),
            F("last_day", "date", True),
            F("type", hint="resignation | end_of_contract | termination"),
            F("reason"),
            F("notice"),
            F("final_pay", "list"),
            F("return_items", "list"),
            F("date", "date"),
            F("ref"),
            F("signatory", "object"),
            F("cc", "list"),
        ),
        build_termination,
    ),  # fmt: skip
]

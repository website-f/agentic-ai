"""Tender papers (Malaysian public procurement): formal black-on-white only.

Follows the office's tender build kit (tender-fulfillment: lamp_build.py and
seksyen-a-b-guide.md): Arial, black text, ruled tables with grey header cells, a plain
bordered cover, the tender reference on every page, page numbers, nothing under 7 pt.
`anonymous` (a technical envelope that forbids naming the bidder) leaves out the
letterhead, the company's name and the PDF author, and calls the bidder "Penyebut Harga" /
"the Bidder".

These are the bidder's OWN papers. Never retype the agency's forms: an agency's Borang,
Surat Akuan or Jadual Harga printed in the tender document is filled on the agency's PDF.
Use tender_declaration only when the tender asks the bidder for its own declaration letter.
"""

from datetime import date
from typing import Any

from ..documents.fill import money
from . import model as M
from .common import Ctx, compute, md_blocks, party, qty, sections, words
from .spec import F, Kind

# The usual outline of a technical proposal (Kertas Cadangan Teknikal). The model writes
# the sections the tender scores; any of these it leaves out are named back to it.
OUTLINE = {
    "en": ["Introduction", "Understanding of requirements", "Proposed solution",
           "Implementation methodology", "Implementation schedule", "Project organisation",
           "Training and knowledge transfer", "Warranty, maintenance and support",
           "Compliance with specifications"],
    "ms": ["Pengenalan", "Pemahaman skop dan keperluan", "Cadangan penyelesaian",
           "Metodologi pelaksanaan", "Jadual pelaksanaan", "Organisasi projek",
           "Latihan dan pemindahan teknologi", "Jaminan, penyelenggaraan dan sokongan",
           "Pematuhan spesifikasi"],
}  # fmt: skip


def _bidder(c: Ctx) -> str:
    if c.f.get("anonymous"):
        return c.L("The Bidder", "Penyebut Harga")
    return c.company()


def _agency(c: Ctx) -> str:
    return " ".join(party(c.f.get("agency"))[:2]) or c.s("agency")


def _ref_title(c: Ctx) -> str:
    return c.s("tender_ref")


def _doc(c: Ctx, title: str, cover: M.Cover | None = None) -> M.Doc:
    anon = bool(c.f.get("anonymous"))
    ref = c.s("tender_ref")
    return M.Doc(title=title, theme=c.theme, lang=c.lang, brand=None if anon else c.brand,
                 running=title, ref=(c.L("Ref. ", "No. Rujukan ") + ref) if ref else "",
                 cover=cover)  # fmt: skip


def _cover(c: Ctx, kicker: str, title: str) -> M.Cover:
    rows = []
    if c.s("tender_ref"):
        rows.append((c.L("Tender / quotation no.", "No. tender / sebut harga"), c.s("tender_ref")))
    if c.s("tender_title"):
        rows.append((c.L("Title", "Tajuk"), c.s("tender_title")))
    if _agency(c):
        rows.append((c.L("Agency", "Agensi"), _agency(c)))
    rows.append((c.L("Submitted by", "Dikemukakan oleh"), _bidder(c)))
    rows.append((c.L("Date", "Tarikh"), c.date("date", True)))
    note = c.L("This document contains no information identifying the bidder.",
               "Dokumen ini tidak mengandungi maklumat yang mengenal pasti penyebut harga.") \
        if c.f.get("anonymous") else ""  # fmt: skip
    return M.Cover(title, c.s("tender_title"), kicker, rows, note)


# ---------------------------------------------------------------- declaration


_STATEMENTS = {
    "en": [
        "all information and documents submitted with this offer are true and correct;",
        "the company has not offered, given or agreed to give any bribe or gratification to any "
        "person to obtain this contract, and will not do so;",
        "the company has not colluded with any other bidder on prices or on any part of this "
        "offer (no bid rigging);",
        "the company is not bankrupt, under receivership or being wound up, and has no director "
        "convicted of an offence involving fraud or corruption;",
        "the company accepts that the offer may be rejected, or the contract terminated, if any "
        "of the above is found untrue.",
    ],
    "ms": [
        "semua maklumat dan dokumen yang dikemukakan bersama tawaran ini adalah benar dan betul;",
        "syarikat tidak menawarkan, memberi atau bersetuju untuk memberi apa-apa sogokan atau "
        "suapan kepada mana-mana pihak bagi mendapatkan kontrak ini, dan tidak akan berbuat "
        "demikian;",
        "syarikat tidak berpakat dengan mana-mana penyebut harga lain berkenaan harga atau "
        "mana-mana bahagian tawaran ini (tiada pakatan tender);",
        "syarikat tidak bankrap, di bawah penerimaan atau dalam proses penggulungan, dan tiada "
        "pengarah yang pernah disabitkan dengan kesalahan penipuan atau rasuah;",
        "syarikat menerima bahawa tawaran ini boleh ditolak atau kontrak ditamatkan sekiranya "
        "mana-mana perkara di atas didapati tidak benar.",
    ],
}


def build_declaration(c: Ctx) -> M.Doc:
    title = c.L("Bidder's Declaration", "Surat Akuan Penyebut Harga")
    d = _doc(c, title)
    who: Any = c.f.get("declarant") if isinstance(c.f.get("declarant"), dict) else {}
    name = str(who.get("name") or "").strip() or c.signatory()[0]
    ic = str(who.get("ic_no") or "").strip() or c.L("[[IC No.]]", "[[No. K/P]]")
    pos = (
        str(who.get("position") or "").strip()
        or c.signatory()[1]
        or c.L("[[Position]]", "[[Jawatan]]")
    )
    org = c.company()
    reg = (
        c.brand.reg_no if c.brand and c.brand.reg_no else c.L("[[Reg. No.]]", "[[No. Pendaftaran]]")
    )
    to = party(c.f.get("agency"))
    if to:
        d.add(M.Lines(to, bold_first=True, space=5))
        d.add(M.Para(c.L("Sir/Madam,", "Tuan/Puan,"), align="left", space=4))
    d.add(M.Para(f"**{title.upper()}**", align="center", size=12, space=1.5))
    tl = c.s("tender_title")
    d.add(M.Para(f"**{c.L('Tender / quotation no.', 'No. Tender / Sebut Harga')}: "
                 f"{c.s('tender_ref')}**" + (f"\n**{tl.upper()}**" if tl else ""),
                 align="center", space=5))  # fmt: skip
    d.add(M.Para(c.L(
        f"I, **{name.upper()}** (IC No. {ic}), {pos} of **{org}** (Company Registration No. "
        f"{reg}), duly authorised to make this declaration on behalf of the company, hereby "
        "declare that:",
        f"Saya, **{name.upper()}** (No. K/P: {ic}), {pos} **{org}** (No. Pendaftaran Syarikat: "
        f"{reg}), yang diberi kuasa untuk membuat akuan ini bagi pihak syarikat, dengan ini "
        "mengaku bahawa:")))  # fmt: skip
    stmts = c.items("statements") or _STATEMENTS["ms" if c.lang == "ms" else "en"]
    d.add(M.Bullets(stmts, True, 1, "alpha"))
    place = c.s("place")
    d.add(M.Para(c.L(
        "I make this declaration knowing that it is true."
        + (f" Declared at {place} on {c.date('date', True)}." if place else ""),
        "Saya membuat akuan ini dengan penuh kesedaran bahawa ia adalah benar."
        + (f" Diakui di {place} pada {c.date('date', True)}." if place else ""))))  # fmt: skip
    boxes = [c.L("Declarant", "Pengaku")]
    if c.f.get("witness", True):
        boxes.append(c.L("Witness", "Saksi"))
    d.add(
        M.Spacer(2),
        M.SignBoxes(
            boxes,
            [
                c.L("Name", "Nama"),
                c.L("IC No.", "No. K/P"),
                c.L("Position", "Jawatan"),
                c.L("Date", "Tarikh"),
            ],
        ),
    )
    return d


# ---------------------------------------------------------------- company profile


def _table_rows(c: Ctx, key: str, cols: list[tuple[str, str, str]]) -> M.Table | None:
    rows = c.rows(key)
    if not rows:
        return None
    head = [c.L("No.", "Bil.")] + [c.L(en, ms) for _, en, ms in cols]
    body = [[str(i)] + [str(r.get(k) or "") for k, _, _ in cols] for i, r in enumerate(rows, 1)]
    return M.Table(head, body, [6] + [94 / len(cols)] * len(cols), ["C"] + ["L"] * len(cols))


def build_profile(c: Ctx) -> M.Doc:
    title = c.L("Company Profile", "Profil Syarikat")
    org = c.company()
    d = _doc(
        c,
        f"{title}: {org}",
        M.Cover(org, c.s("tagline"), title, [(c.L("Date", "Tarikh"), c.date("date", True))]),
    )
    d.ref = ""
    b = c.brand
    info = [
        (c.L("Company name", "Nama syarikat"), org),
        (c.L("Registration No.", "No. pendaftaran"), b.reg_no if b else ""),
        (c.L("Date of incorporation", "Tarikh diperbadankan"), c.date("incorporated_on")),
        (c.L("MOF registration", "Pendaftaran MOF"), c.s("mof_no")),
        (c.L("CIDB registration", "Pendaftaran CIDB"), c.s("cidb")),
        (c.L("Bumiputera status", "Status Bumiputera"), c.s("bumiputera")),
        (c.L("Paid-up capital", "Modal berbayar"), c.s("paid_up_capital")),
        (c.L("Employees", "Bilangan pekerja"), c.s("employees")),
        (c.L("Address", "Alamat"), b.address_line() if b else ""),
        (c.L("Contact", "Hubungi"), b.contact_line() if b else ""),
    ]
    if b:
        info += [(k, v) for k, v in b.extra.items()]
    n = 0

    def head(en: str, ms: str) -> M.Heading:
        nonlocal n
        n += 1
        return M.Heading(c.L(en, ms), 1, f"{n}.", True)

    d.add(head("Company information", "Maklumat syarikat"),
          M.Table([], [[k, v] for k, v in info if v], [34, 66], label_col=True,
                  plain_header=True))  # fmt: skip
    if c.s("about"):
        d.add(head("About us", "Latar belakang"), *md_blocks(c.s("about")))
    if c.s("vision") or c.s("mission"):
        d.add(head("Vision and mission", "Visi dan misi"))
        if c.s("vision"):
            d.add(M.Para(f"**{c.L('Vision', 'Visi')}:** {c.s('vision')}"))
        if c.s("mission"):
            d.add(M.Para(f"**{c.L('Mission', 'Misi')}:** {c.s('mission')}"))
    if c.items("services"):
        d.add(head("Core business and services", "Bidang perniagaan dan perkhidmatan"),
              M.Bullets(c.items("services")))  # fmt: skip
    t = _table_rows(c, "management", [("name", "Name", "Nama"), ("position", "Position",
                    "Jawatan"), ("qualification", "Qualification", "Kelayakan")])  # fmt: skip
    if t:
        d.add(head("Management", "Pengurusan"), t)
    t = _table_rows(
        c,
        "certifications",
        [
            ("name", "Certificate", "Sijil"),
            ("number", "No.", "No."),
            ("valid_until", "Valid until", "Sah sehingga"),
        ],
    )
    if t:
        d.add(head("Registrations and certifications", "Pendaftaran dan pensijilan"), t)
    t = _table_rows(c, "experience", [("project", "Project", "Projek"), ("client", "Client",
                    "Pelanggan"), ("value", "Value", "Nilai"), ("year", "Year", "Tahun"),
                    ("status", "Status", "Status")])  # fmt: skip
    if t:
        d.add(head("Project experience", "Pengalaman projek"), t)
    d.add(*sections(c, "sections", n + 1, upper=True))
    if b and b.bank_name:
        d.add(
            M.Heading(c.L("Banker", "Bank"), 2),
            M.Para(f"{b.bank_name}" + (f" — {b.bank_holder}" if b.bank_holder else "")),
        )
    return d


# ---------------------------------------------------------------- technical proposal


def build_proposal(c: Ctx) -> M.Doc:
    title = c.s("title") or c.L("Technical Proposal", "Cadangan Teknikal")
    kicker = c.s("kicker") or c.L("Section A: Technical offer", "Seksyen A: Tawaran Teknikal")
    d = _doc(c, title, _cover(c, kicker, title.upper()))
    if c.f.get("toc", True):
        d.add(M.Contents())
    d.add(*sections(c, "sections", upper=True))
    have = " ".join(str(s.get("heading") or "").lower() for s in c.rows("sections"))
    missing = [h for h in OUTLINE["ms" if c.lang == "ms" else "en"]
               if h.split()[0].lower().rstrip(",") not in have]  # fmt: skip
    if missing:
        c.notes.append(
            "usual proposal sections not written yet (add them if the tender asks): "
            + ", ".join(missing)
        )
    return d


# ---------------------------------------------------------------- compliance matrix


def build_compliance(c: Ctx) -> M.Doc:
    title = c.s("title") or c.L("Technical Compliance Schedule", "Jadual Pematuhan Teknikal")
    d = _doc(c, title)
    d.add(M.Para(f"**{title.upper()}**", align="center", size=12.5, space=1.5))
    if c.s("tender_ref") or c.s("tender_title"):
        d.add(M.Para(" — ".join(x for x in (c.s("tender_ref"), c.s("tender_title")) if x),
                     align="center", space=4))  # fmt: skip
    yes = {"ya", "yes", "y", "comply", "patuh", "✓"}
    rows = []
    ok = 0
    for i, r in enumerate(c.rows("rows"), 1):
        comply = str(r.get("comply") or "").strip()
        if comply.lower() in yes:
            ok += 1
        rows.append([str(r.get("item") or i), str(r.get("requirement") or ""),
                     comply.upper() if comply else "", str(r.get("response") or ""),
                     str(r.get("reference") or "")])  # fmt: skip
    d.add(M.Table([c.L("No.", "Bil."), c.L("Specification required", "Spesifikasi dikehendaki"),
                   c.L("Comply (Yes/No)", "Patuh (Ya/Tidak)"),
                   c.L("Offered / response", "Tawaran / maklum balas"),
                   c.L("Reference (page)", "Rujukan (m/s)")], rows, [7, 38, 11, 32, 12],
                  ["C", "L", "C", "L", "C"], size=8.6))  # fmt: skip
    d.add(M.Para(c.L(f"Summary: {ok} of {len(rows)} requirements complied.",
                     f"Ringkasan: {ok} daripada {len(rows)} keperluan dipatuhi."),
                 align="left", bold=True))  # fmt: skip
    if c.s("notes"):
        d.add(M.Note(c.s("notes")))
    return d


# ---------------------------------------------------------------- schedule of prices


def build_prices(c: Ctx) -> M.Doc:
    title = c.s("title") or c.L("Schedule of Prices", "Jadual Harga")
    d = _doc(c, title)
    d.add(M.Para(f"**{title.upper()}**", align="center", size=12.5, space=1.5))
    if c.s("tender_ref") or c.s("tender_title"):
        d.add(M.Para(" — ".join(x for x in (c.s("tender_ref"), c.s("tender_title")) if x),
                     align="center", space=4))  # fmt: skip
    m = compute(c)
    cur = c.currency
    rows = [
        [
            str(i),
            it["description"],
            it["unit"] or "-",
            qty(it["qty"]),
            money(it["unit_price"]),
            money(it["amount"]),
        ]
        for i, it in enumerate(m.items, 1)
    ]
    totals = [(c.L("Total", "Jumlah"), money(m.subtotal), False)]
    if m.discount:
        totals.append((c.L("Discount", "Diskaun"), f"-{money(m.discount)}", False))
    if m.tax:
        totals.append((f"{m.tax_label} {m.rate:g}%", money(m.tax), False))
    totals.append((c.L(f"GRAND TOTAL ({cur})", f"JUMLAH BESAR ({cur})"), money(m.total), True))
    d.add(M.Table([c.L("No.", "Bil."), c.L("Item / description", "Butiran"), c.L("Unit", "Unit"),
                   c.L("Qty", "Kuantiti"), c.L(f"Unit rate ({cur})", f"Harga seunit ({cur})"),
                   c.L(f"Total ({cur})", f"Jumlah ({cur})")], rows, [6, 42, 9, 12, 15, 16],
                  ["C", "L", "C", "C", "R", "R"], totals))  # fmt: skip
    d.add(M.Para(f"**{c.L('Amount in words', 'Jumlah dalam perkataan')}:** {words(c, m.total)}",
                 align="left"))  # fmt: skip
    rows2 = []
    for key, en, ms in (("validity", "Offer validity", "Tempoh sah tawaran"),
                        ("delivery", "Delivery period", "Tempoh penghantaran"),
                        ("warranty", "Warranty", "Jaminan")):  # fmt: skip
        if c.s(key):
            rows2.append((c.L(en, ms), c.s(key)))
    if rows2:
        d.add(M.Table([], [[k, v] for k, v in rows2], [30, 70], label_col=True,
                      plain_header=True))  # fmt: skip
    if c.s("notes"):
        d.add(M.Note(c.s("notes")))
    d.add(M.Spacer(2), M.SignBoxes([c.L("Signature of bidder", "Tandatangan penyebut harga")],
                                   [c.L("Name", "Nama"), c.L("Position", "Jawatan"),
                                    c.L("Date", "Tarikh")]))  # fmt: skip
    return d


# ---------------------------------------------------------------- project plan


def build_plan(c: Ctx) -> M.Doc:
    title = c.s("title") or c.L("Project Implementation Plan", "Pelan Pelaksanaan Projek")
    d = _doc(c, title)
    d.add(M.Para(f"**{title.upper()}**", align="center", size=12.5, space=1.5))
    if c.s("tender_ref") or c.s("tender_title"):
        d.add(M.Para(" — ".join(x for x in (c.s("tender_ref"), c.s("tender_title")) if x),
                     align="center", space=4))  # fmt: skip
    if c.s("intro"):
        d.add(*md_blocks(c.s("intro")))
    rows, bars = [], []
    for i, p in enumerate(c.rows("phases"), 1):
        s, e = _d(p.get("start")), _d(p.get("end"))
        days = f"{(e - s).days + 1}" if s and e and e >= s else ""
        rows.append([str(i), str(p.get("name") or ""), _show(c, s), _show(c, e), days,
                     str(p.get("deliverable") or ""), str(p.get("owner") or "")])  # fmt: skip
        if s and e and e >= s:
            bars.append((f"{i}. {p.get('name') or ''}", s, e))
    d.add(M.Heading(c.L("Phases and deliverables", "Fasa dan serahan"), 1, "1."))
    d.add(M.Table([c.L("No.", "Bil."), c.L("Phase / activity", "Fasa / aktiviti"),
                   c.L("Start", "Mula"), c.L("End", "Tamat"), c.L("Days", "Hari"),
                   c.L("Deliverable", "Serahan"), c.L("Owner", "Tanggungjawab")], rows,
                  [6, 29, 13, 13, 7, 20, 12], ["C", "L", "C", "C", "C", "L", "L"],
                  size=8.4))  # fmt: skip
    if bars:
        span = (max(b[2] for b in bars) - min(b[1] for b in bars)).days
        d.add(M.Heading(c.L("Schedule (Gantt chart)", "Jadual (carta Gantt)"), 1, "2."),
              M.Gantt(bars, c.s("unit") or ("week" if span <= 112 else "month")))  # fmt: skip
    ms_rows = c.rows("milestones")
    if ms_rows:
        d.add(M.Heading(c.L("Milestones", "Pencapaian utama"), 1, "3."),
              M.Table([c.L("Milestone", "Pencapaian"), c.L("Date", "Tarikh"),
                       c.L("Payment / remark", "Bayaran / catatan")],
                      [[str(m.get("name") or ""), _show(c, _d(m.get("date"))) or
                        str(m.get("date") or ""), str(m.get("remark") or "")] for m in ms_rows],
                      [50, 20, 30], ["L", "C", "L"]))  # fmt: skip
    d.add(*sections(c, "sections", 4 if ms_rows else 3))
    return d


def _d(v: Any) -> date | None:
    try:
        return date.fromisoformat(str(v).strip()[:10]) if v else None
    except ValueError:
        return None


def _show(c: Ctx, d: date | None) -> str:
    if d is None:
        return ""
    months = ("Jan Feb Mar Apr May Jun Jul Aug Sep Oct Nov Dec" if c.lang != "ms"
              else "Jan Feb Mac Apr Mei Jun Jul Ogos Sep Okt Nov Dis").split()  # fmt: skip
    return f"{d.day} {months[d.month - 1]} {d.year}"


_TREF = "e.g. QT250000012345 / SH 0011/2026"
_AGENCY = "{name, org, address} or text"

KINDS = [
    Kind(
        "tender_declaration",
        "tender",
        "Bidder's declaration",
        "Surat akuan penyebut harga",
        "The bidder's own integrity/anti-bid-rigging declaration letter (only when the tender "
        "asks for the bidder's own letter; the agency's own form is filled on its PDF).",
        "formal",
        "tender",
        "",
        (
            F("tender_ref", "text", True, _TREF),
            F("tender_title", "text", True),
            F("agency", "party", hint=_AGENCY),
            F("declarant", "object", hint="{name, ic_no, position}; default the kit signatory"),
            F(
                "statements",
                "list",
                hint="default: true information, no bribery, no bid rigging, not bankrupt, accepts "
                "rejection",
            ),
            F("place"),
            F("date", "date"),
            F("witness", "bool"),
        ),
        build_declaration,
        locked=True,
        sections="title, tender no. + title, 'I, NAME (IC) ... declare that' (a)(b)(c), "
        "declarant + witness boxes",
    ),  # fmt: skip
    Kind(
        "company_profile",
        "tender",
        "Company profile",
        "Profil syarikat",
        "The company profile for a tender or client: information table, services, "
        "management, certifications, experience. Formal by default (style corporate for "
        "marketing).",
        "formal",
        "profile",
        "",
        (
            F("about", hint="markdown"),
            F("services", "list"),
            F("vision"),
            F("mission"),
            F("tagline"),
            F("incorporated_on", "date"),
            F("mof_no"),
            F("cidb"),
            F("bumiputera"),
            F("paid_up_capital"),
            F("employees"),
            F("management", "rows", hint="[{name, position, qualification}]"),
            F("certifications", "rows", hint="[{name, number, valid_until}]"),
            F("experience", "rows", hint="[{project, client, value, year, status}]"),
            F("sections", "sections"),
            F("date", "date"),
        ),
        build_profile,
    ),  # fmt: skip
    Kind(
        "technical_proposal",
        "tender",
        "Technical proposal",
        "Kertas cadangan teknikal",
        "The technical proposal (Lampiran / Kertas Cadangan) with cover, contents and "
        "numbered sections answering each scored criterion.",
        "formal",
        "tender",
        "",
        (
            F("tender_ref", "text", True, _TREF),
            F("tender_title", "text", True),
            F(
                "sections",
                "sections",
                True,
                "one per scored criterion, the agency's own words "
                "as heading; " + "; ".join(OUTLINE["en"][:4]) + "...",
            ),
            F("agency", "party"),
            F("title"),
            F("kicker", hint="e.g. SEKSYEN A: TAWARAN TEKNIKAL"),
            F(
                "anonymous",
                "bool",
                hint="true when the tender forbids naming the bidder in technical documents",
            ),
            F("toc", "bool"),
            F("date", "date"),
        ),
        build_proposal,
        locked=True,
        sections="bordered cover (ref, title, agency), contents with page numbers, 1. SECTION "
        "(1.1 sub)...; running header with the tender ref",
    ),  # fmt: skip
    Kind(
        "compliance_matrix",
        "tender",
        "Compliance matrix",
        "Jadual pematuhan",
        "Line-by-line compliance with the specification (Yes/No, response, page reference).",
        "formal",
        "tender",
        "",
        (
            F(
                "rows",
                "rows",
                True,
                "[{item, requirement, comply (Ya/Tidak), response, reference}]",
            ),
            F("tender_ref", "text", True, _TREF),
            F("tender_title"),
            F("title"),
            F("notes"),
            F("anonymous", "bool"),
        ),
        build_compliance,
        locked=True,
    ),  # fmt: skip
    Kind(
        "price_schedule",
        "tender",
        "Schedule of prices",
        "Jadual harga",
        "The bidder's price schedule / BQ with totals, SST and amount in words.",
        "formal",
        "tender",
        "",
        (
            F("items", "items", True, "[{description, qty, unit, unit_price}]"),
            F("tender_ref", "text", True, _TREF),
            F("tender_title"),
            F("tax_rate", "number"),
            F("discount", "number"),
            F("validity", hint="e.g. 90 days from closing"),
            F("delivery"),
            F("warranty"),
            F("notes"),
            F("title"),
        ),
        build_prices,
        locked=True,
    ),  # fmt: skip
    Kind(
        "project_plan",
        "tender",
        "Project plan",
        "Pelan pelaksanaan projek",
        "Phases, dates, deliverables and a Gantt chart (tender or client project).",
        "formal",
        "tender",
        "",
        (
            F("phases", "rows", True, "[{name, start, end (YYYY-MM-DD), deliverable, owner}]"),
            F("title"),
            F("tender_ref"),
            F("tender_title"),
            F("intro"),
            F("milestones", "rows", hint="[{name, date, remark}]"),
            F("unit", hint="week | month"),
            F("sections", "sections"),
            F("anonymous", "bool"),
        ),
        build_plan,
    ),  # fmt: skip
]

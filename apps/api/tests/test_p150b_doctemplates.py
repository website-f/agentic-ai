"""P150b: designed letters, forms, business and tender documents (agentic/doctemplates).

Every kind renders to a valid PDF and Word file in English and Malay with the letterhead
filled from the company kit; Malay letters follow surat rasmi practice; tender papers are
black-on-white (even with a coloured brand and logo) and anonymous ones carry no company;
fields are validated with every problem listed; make_document saves a reviewable document
with the right owner, company, task and folder, revises in place, and export_document draws
it again; a person's own rewrite wins over the template."""

import io
import re
from datetime import date

import pytest
from docx import Document as Docx
from PIL import Image, ImageDraw
from pypdf import PdfReader
from sqlalchemy import select

from agentic import doctemplates as DT
from agentic.agents.tools import FOLLOWS, TOOLS, ToolContext
from agentic.core.db import SessionLocal
from agentic.doctemplates.style import Brand
from agentic.documents import provenance, service, storage
from agentic.models import Agent, CompanyKit, DocFile, Document, Task, Workspace
from agentic.skills import routines

from .test_agents import llm, new_agent, new_task, office, temporal  # noqa: F401

TODAY = date(2026, 11, 29)


def _logo() -> bytes:
    im = Image.new("RGBA", (240, 120), (0, 0, 0, 0))
    d = ImageDraw.Draw(im)
    d.rounded_rectangle((0, 0, 118, 118), 20, fill=(220, 38, 38))
    d.ellipse((130, 10, 230, 110), fill=(37, 99, 235))
    buf = io.BytesIO()
    im.save(buf, "PNG")
    return buf.getvalue()


KIT = {
    "legal_name": "Syarikat Ujian Reka Sdn. Bhd.", "reg_no": "202301099999 (1500000-X)",
    "address": "No. 9, Jalan Ujian 1\n50000 Kuala Lumpur", "phone": "03-0000 0000",
    "email": "admin@ujian.example", "signatory_name": "Nadia binti Hassan",
    "signatory_title": "Pengarah", "bank_name": "Bank Ujian Berhad",
    "bank_account": "0000 1111 2222", "tax_rate": "8", "accent": "#C2410C",
}  # fmt: skip
BRAND = Brand.from_kit(KIT, _logo())
ITEMS = [{"description": "Komputer riba 14 inci", "qty": 2, "unit": "unit", "unit_price": 3000}]
PARTY = {"name": "Encik Contoh", "org": "Pelanggan Contoh Sdn. Bhd.", "address": "Jalan A\n47000 B"}
EMP = {"name": "Amir bin Contoh", "staff_no": "C-001", "position": "Eksekutif"}

# The required fields of every kind, synthetic.
MINIMAL: dict[str, dict] = {
    "letter": {"recipient": PARTY, "subject": "Pengesahan mesyuarat",
               "paragraphs": ["Perenggan satu.", "Perenggan dua.", "Perenggan tiga."]},
    "memo": {"to": "Semua staf", "from": "HR", "subject": "Cuti umum",
             "paragraphs": ["Pejabat ditutup."]},
    "offer_letter": {"candidate": EMP, "position": "Eksekutif", "start_date": "2027-01-04",
                     "salary": 4000},
    "warning_letter": {"employee": EMP, "incidents": ["Lewat pada 3 November 2026."]},
    "show_cause_letter": {"employee": EMP, "allegations": ["Tidak hadir tanpa cuti."],
                          "reply_by": "2026-12-07"},
    "confirmation_letter": {"employee": EMP, "position": "Eksekutif",
                            "effective_date": "2026-12-01"},
    "termination_letter": {"employee": EMP, "last_day": "2026-12-31", "type": "resignation"},
    "hr_form": {"form": "expense_claim"},
    "quotation": {"client": PARTY, "items": ITEMS},
    "invoice": {"client": PARTY, "items": ITEMS, "due_date": "2026-12-29"},
    "purchase_order": {"supplier": PARTY, "items": ITEMS},
    "delivery_order": {"customer": PARTY, "items": ITEMS},
    "minutes": {"meeting": "Mesyuarat Bulanan", "date": "2026-11-26", "attendees": ["A", "B"],
                "agenda": [{"title": "Kewangan", "discussion": "Baik.",
                            "actions": [{"action": "Semak", "by": "A", "due": "1 Dis"}]}]},
    "report": {"title": "Laporan Suku Tahun", "sections": [
        {"heading": "Ringkasan", "body": "Teks.\n\n| A | B |\n|---|---|\n| 1 | 2 |"}]},
    "tender_declaration": {"tender_ref": "QT250000099999", "tender_title": "Perolehan ICT"},
    "company_profile": {"services": ["Pembangunan sistem"]},
    "technical_proposal": {"tender_ref": "SH 0099/2026", "tender_title": "Sistem Ujian",
                           "sections": [{"heading": "Pengenalan", "body": "Teks cadangan."}]},
    "compliance_matrix": {"tender_ref": "QT250000099999", "rows": [
        {"requirement": "RAM 16 GB", "comply": "Ya", "response": "16 GB", "reference": "m/s 2"}]},
    "price_schedule": {"tender_ref": "QT250000099999", "items": ITEMS},
    "project_plan": {"phases": [{"name": "Reka bentuk", "start": "2027-01-04",
                                 "end": "2027-02-26"},
                                {"name": "Pembangunan", "start": "2027-03-01",
                                 "end": "2027-05-28"}]},
}  # fmt: skip


def _pdf_text(data: bytes) -> str:
    return "\n".join(p.extract_text() or "" for p in PdfReader(io.BytesIO(data)).pages)


def _docx_text(data: bytes) -> tuple[str, str]:
    """(body text with tables, first-page header text)."""
    d = Docx(io.BytesIO(data))
    parts = [p.text for p in d.paragraphs]
    for t in d.tables:
        for row in t.rows:
            parts += [c.text for c in row.cells]
    s = d.sections[0]
    head = [p.text for p in s.first_page_header.paragraphs]
    for t in s.first_page_header.tables:
        for row in t.rows:
            head += [c.text for c in row.cells]
    return "\n".join(parts), "\n".join(head)


def test_every_kind_has_a_spec_and_a_minimal_sample():
    assert set(MINIMAL) == set(DT.KINDS)
    assert len(DT.KINDS) >= 20
    for k in DT.KINDS.values():
        assert k.group in DT.GROUPS and k.theme in ("corporate", "classic", "formal")
        assert k.title_en and k.title_ms and k.use
        assert DT.validate(k, MINIMAL[k.id], "ms") == [], k.id
        if k.group == "tender" and k.id != "company_profile":
            assert DT.theme_name(k) == "formal"


@pytest.mark.parametrize("lang", ["en", "ms"])
@pytest.mark.parametrize("kid", sorted(MINIMAL))
def test_every_kind_renders_pdf_and_word_with_the_letterhead(kid, lang):
    k = DT.KINDS[kid]
    doc, _ = DT.build(k, MINIMAL[kid], lang=lang, brand=BRAND, today=TODAY,
                      number=f"{k.prefix}-2026-0001" if k.prefix else "")  # fmt: skip
    pdf = DT.render(doc, "pdf")
    assert pdf.startswith(b"%PDF")
    reader = PdfReader(io.BytesIO(pdf))
    assert len(reader.pages) >= 1
    text = _pdf_text(pdf)
    assert "Syarikat Ujian Reka Sdn. Bhd." in text, kid
    word = DT.render(doc, "docx")
    body, head = _docx_text(word)
    assert body.strip()
    if doc.cover is None:  # the letterhead sits in the first page's header
        assert "Syarikat Ujian Reka Sdn. Bhd." in head and "202301099999" in head, kid
    md = DT.to_markdown(doc)
    assert md.strip() and "{{" not in md


def test_malay_and_english_letters_follow_the_house_style():
    k = DT.KINDS["letter"]
    ms, _ = DT.build(k, {**MINIMAL["letter"], "slogan": "Berkhidmat untuk negara",
                         "cc": ["Fail"], "their_ref": "ABC/1"}, lang="ms", brand=BRAND,
                     today=TODAY, number="REF-2026-0009")  # fmt: skip
    t = _pdf_text(DT.render(ms, "pdf"))
    for bit in ("Ruj. Kami", "REF-2026-0009", "Ruj. Tuan", "Tarikh", "29 November 2026",
                "Tuan/Puan,", "PENGESAHAN MESYUARAT", "Dengan hormatnya perkara di atas",
                "2.", "Sekian, terima kasih.", '"BERKHIDMAT UNTUK NEGARA"', "Yang benar,",
                "( NADIA BINTI HASSAN )", "s.k.", "Muka surat 1 / 1"):  # fmt: skip
        assert bit in t, bit
    # The first paragraph (the opening) is not numbered; the letter's own start at 2.
    labels = [b.label for b in ms.blocks if isinstance(b, DT.model.Para) and b.label]
    assert labels[:3] == ["2.", "3.", "4."]
    en, _ = DT.build(k, MINIMAL["letter"], lang="en", brand=BRAND, today=TODAY, number="R-1")
    t = _pdf_text(DT.render(en, "pdf"))
    for bit in ("Our Ref.", "Date", "Dear Sir/Madam,", "Thank you.", "Yours faithfully,",
                "NADIA BINTI HASSAN", "Page 1 of 1"):  # fmt: skip
        assert bit in t, bit
    assert "Dengan hormatnya" not in t


def test_money_documents_add_up_and_say_the_amount_in_words():
    k = DT.KINDS["quotation"]
    doc, _ = DT.build(k, {**MINIMAL["quotation"], "discount": 100}, lang="en", brand=BRAND,
                      today=TODAY, number="QT-2026-0001")  # fmt: skip
    t = _pdf_text(DT.render(doc, "pdf"))
    # 2 x 3000 = 6000; less 100 = 5900; SST 8 % = 472; total 6372.
    for bit in ("QUOTATION", "QT-2026-0001", "6,000.00", "-100.00", "SST 8%", "472.00",
                "6,372.00", "Six Thousand Three Hundred Seventy-Two", "Accepted by"):  # fmt: skip
        assert bit in t, bit
    inv, _ = DT.build(DT.KINDS["invoice"], MINIMAL["invoice"], lang="ms", brand=BRAND,
                      today=TODAY, number="INV-1")  # fmt: skip
    t = _pdf_text(DT.render(inv, "pdf"))
    assert "INVOIS" in t and "0000 1111 2222" in t and "Sahaja" in t and "Tarikh akhir" in t


def _colours(pdf: bytes) -> int:
    """How many pixels of the rendered pages carry colour (not grey)."""
    import pypdfium2 as pdfium

    n = 0
    for page in pdfium.PdfDocument(pdf):
        im = page.render(scale=0.8).to_pil().convert("RGB")
        px = im.tobytes()
        n += sum(
            1 for i in range(0, len(px), 3) if max(px[i : i + 3]) - min(px[i : i + 3]) > 24
        )
    return n


def test_tender_papers_are_black_on_white_and_can_be_anonymous():
    # A coloured brand colour and logo, and a model asking for the corporate style.
    k = DT.KINDS["technical_proposal"]
    doc, notes = DT.build(k, MINIMAL["technical_proposal"], lang="ms", brand=BRAND,
                          today=TODAY, style="corporate")  # fmt: skip
    assert doc.theme.name == "formal" and doc.theme.formal
    pdf = DT.render(doc, "pdf")
    assert _colours(pdf) == 0
    t = _pdf_text(pdf)
    assert "SH 0099/2026" in t and "Kandungan" in t and "1. PENGENALAN" in t
    assert any("Metodologi pelaksanaan" in n for n in notes)  # the usual sections it lacks
    for kid in ("price_schedule", "compliance_matrix", "tender_declaration", "project_plan"):
        d, _ = DT.build(DT.KINDS[kid], MINIMAL[kid], lang="ms", brand=BRAND, today=TODAY,
                        style="corporate")  # fmt: skip
        assert d.theme.name == "formal" or kid == "project_plan"
        if kid != "project_plan":
            assert _colours(DT.render(d, "pdf")) == 0, kid
    # Anonymous: no letterhead, no company name anywhere, no author in the metadata.
    anon, _ = DT.build(k, {**MINIMAL["technical_proposal"], "anonymous": True}, lang="ms",
                       brand=BRAND, today=TODAY)  # fmt: skip
    pdf = DT.render(anon, "pdf")
    assert "Syarikat Ujian" not in _pdf_text(pdf) and "Penyebut Harga" in _pdf_text(pdf)
    assert not (PdfReader(io.BytesIO(pdf)).metadata or {}).get("/Author")
    word = DT.render(anon, "docx")
    assert "Syarikat Ujian" not in "\n".join(_docx_text(word))
    assert not Docx(io.BytesIO(word)).core_properties.author
    # A letter in colour, for comparison: the classic theme does use the company colour.
    letter, _ = DT.build(DT.KINDS["letter"], MINIMAL["letter"], lang="ms", brand=BRAND,
                         today=TODAY)  # fmt: skip
    assert _colours(DT.render(letter, "pdf")) > 0


def test_fields_are_checked_all_at_once_and_the_catalogue_is_short():
    k = DT.KINDS["quotation"]
    with pytest.raises(DT.FieldError) as e:
        DT.build(k, {"items": [{"qty": 2}], "date": "next week"}, lang="xx")
    p = "\n".join(e.value.problems)
    for bit in ("language must be en or ms", "client is required", "every line needs a "
                "description", "date must be a date YYYY-MM-DD"):  # fmt: skip
        assert bit in p, bit
    with pytest.raises(DT.FieldError) as e:
        DT.build(DT.KINDS["project_plan"], {"phases": [{"name": "x", "start": "soon"}]})
    assert "phases[1].start must be a date" in "\n".join(e.value.problems)
    cat = DT.catalogue()
    assert all(f"- {kid} [" in cat for kid in DT.KINDS)
    assert len(cat) < 6500  # one cheap call lists everything
    one = DT.catalogue(kind="sebut_harga")
    assert one.startswith("quotation:") and "items* (items)" in one and "Example fields" in one
    assert "warning_letter" in DT.catalogue("amaran") and "invoice" not in DT.catalogue("amaran")
    assert DT.unknown(k, {"client": 1, "colour": "red"}) == ["colour"]


# ---------------------------------------------------------------- the tools


async def _tool(agent_id: str, name: str, args: dict, task_id: str | None = None) -> str:
    async with SessionLocal() as db:
        agent = await db.get(Agent, agent_id)
        ws = await db.get(Workspace, agent.workspace_id)
        task = await db.get(Task, task_id) if task_id else None
        ctx = ToolContext(db=db, agent=agent, workspace=ws, task=task)
        return await TOOLS[name].handler(ctx, args)


SAVED = re.compile(r"Saved \[(fl_[0-9a-z]+)\] (\S.*?\.(pdf|docx))")


async def test_make_document_saves_revises_and_exports(client, llm, temporal):
    from .conftest import csrf

    o = await office(client)
    agent = await new_agent(client, o, "Hana", "Operations")
    branch = o["branch"]["id"]
    async with SessionLocal() as db:
        ws = (await db.get(Agent, agent["id"])).workspace_id
        logo = await service.create_file(db, workspace_id=ws, name="logo.png", data=_logo(),
                                         created_by="system:test", branch_id=branch,
                                         source="upload", status="ready")  # fmt: skip
        db.add(CompanyKit(branch_id=branch, workspace_id=ws, logo_file_id=logo.id,
                          data=dict(KIT)))  # fmt: skip
        await db.commit()

    listing = await _tool(agent["id"], "document_kinds", {})
    assert "offer_letter" in listing and "technical_proposal" in listing
    assert "client* (party)" in await _tool(agent["id"], "document_kinds", {"kind": "invoice"})

    t = await new_task(client, agent, "Surat kepada pelanggan", "Tulis surat pengesahan")
    out = await _tool(agent["id"], "make_document", {
        "kind": "surat", "language": "ms", "fields": MINIMAL["letter"],
    }, task_id=t["id"])  # fmt: skip
    files = SAVED.findall(out)
    assert [f[2] for f in files] == ["pdf", "docx"], out
    assert "status review" in out and "classic style, ms" in out
    assert routines.made_file("make_document", out) == files[0][0]
    async with SessionLocal() as db:
        doc = (await db.scalars(select(Document).where(Document.task_id == t["id"]))).one()
        assert doc.agent_id == agent["id"] and doc.branch_id == branch
        assert doc.origin == "agent" and doc.status == "review" and doc.kind == "letter"
        assert doc.number.startswith("REF-") and doc.values["_design"]["kind"] == "letter"
        assert re.fullmatch(r"\d{4}-\d{2}-\d{2}", doc.values["date"])  # the date is kept
        assert "PENGESAHAN MESYUARAT" in doc.body
        pdf = await db.get(DocFile, files[0][0])
        word = await db.get(DocFile, files[1][0])
        for f in (pdf, word):
            assert f.document_id == doc.id and f.branch_id == branch and f.task_id == t["id"]
            assert f.agent_id == agent["id"] and f.source == "generated"
            assert f.origin == "agent" and f.folder.endswith(("/Surat", "/Letters"))
        data = await storage.read(db, pdf)
        assert "Syarikat Ujian Reka Sdn. Bhd." in _pdf_text(data)
        assert doc.number in _pdf_text(data)
        number, doc_id = doc.number, doc.id

    # Revise one field: same document, same number, same files (replaced), new version.
    out = await _tool(agent["id"], "make_document", {
        "document_id": doc_id, "fields": {"subject": "Pembatalan mesyuarat"},
    }, task_id=t["id"])  # fmt: skip
    assert out.startswith("Revised"), out
    assert [f[0] for f in SAVED.findall(out)] == [f[0] for f in files]
    async with SessionLocal() as db:
        doc = await db.get(Document, doc_id)
        assert doc.number == number and doc.version == 2
        assert "PEMBATALAN MESYUARAT" in doc.body and doc.values["paragraphs"]
        data = await storage.read(db, await db.get(DocFile, files[0][0]))
        assert "PEMBATALAN MESYUARAT" in _pdf_text(data)

    # revise_document with values goes through the template too; export_document draws it.
    out = await _tool(agent["id"], "revise_document", {
        "document_id": doc_id, "values": {"cc": ["Ketua Jabatan"]},
    })  # fmt: skip
    assert "Revised" in out
    async with SessionLocal() as db:
        doc = await db.get(Document, doc_id)
        assert "Ketua Jabatan" in doc.body
        data, name, mime = await service.export(db, doc, "pdf")
        assert "Ketua Jabatan" in _pdf_text(data) and "s.k." in _pdf_text(data)
        assert name.endswith(".pdf") and mime == "application/pdf"
        # A person rewrites the text in Document Studio: their text wins from now on.
        doc.body = "# Surat\n\nTeks baharu oleh manusia."
        await db.commit()
        data, _, _ = await service.export(db, doc, "pdf")
        assert "Teks baharu oleh manusia." in _pdf_text(data)
        assert "PEMBATALAN MESYUARAT" not in _pdf_text(data)

    # Field problems: nothing saved, every problem named.
    async with SessionLocal() as db:
        before = await db.scalar(select(Document.id).order_by(Document.created_at.desc()))
    out = await _tool(agent["id"], "make_document", {"kind": "invoice", "fields": {}})
    assert out.startswith("Error: invoice needs these fixed") and "client is required" in out
    out = await _tool(agent["id"], "make_document", {"kind": "poem", "fields": {}})
    assert out.startswith("Error: no document kind") and "quotation" in out
    async with SessionLocal() as db:
        assert await db.scalar(select(Document.id).order_by(Document.created_at.desc())) == before

    # A tender paper: formal whatever is asked, filed under Tender documents.
    out = await _tool(agent["id"], "make_document", {
        "kind": "compliance_matrix", "language": "ms", "format": "pdf", "style": "corporate",
        "fields": MINIMAL["compliance_matrix"],
    })  # fmt: skip
    (fid, _, ext), = SAVED.findall(out)
    assert ext == "pdf" and "formal style" in out
    async with SessionLocal() as db:
        f = await db.get(DocFile, fid)
        assert f.folder.endswith(("/Dokumen tender", "/Tender documents"))
        assert _colours(await storage.read(db, f)) == 0

    # Another company's document: refused (no such designed document for this agent).
    b2 = await client.post("/api/branches", json={"name": "Lain Bhd"}, headers=csrf(client))
    other = await new_agent(client, o, "Lain", "Operations")
    async with SessionLocal() as db:
        (await db.get(Agent, other["id"])).branch_id = b2.json()["id"]
        await db.commit()
    out = await _tool(other["id"], "make_document", {"document_id": doc_id,
                                                     "fields": {"subject": "x"}})  # fmt: skip
    assert out.startswith("Error: no such designed document")


def test_tools_are_wired_into_policy_routines_skills_and_labels():
    from agentic.i18n import MS
    from agentic.skills.office_pack import OFFICE_SKILLS
    from agentic.skills.store import BUILTIN

    for name in ("make_document", "document_kinds"):
        assert TOOLS[name].label in MS
    assert FOLLOWS["make_document"] == "draft_document"
    assert FOLLOWS["document_kinds"] == "list_templates"
    assert "make_document" in routines.PRODUCERS and "document_kinds" in routines.DOCUMENT_TOOLS
    skill = next(b for b in BUILTIN if b[0] == "designed-documents")
    assert "make_document" in skill[2] and "black-on-white" in skill[2] and len(skill[1]) <= 300
    letter = next(b for n, _, b in OFFICE_SKILLS if n == "write-business-letter")
    assert "make_document" in letter
    assert "make_document" in TOOLS["draft_document"].description
    for k in ("memo", "hr", "form", "purchase", "tender"):
        assert k in provenance.KIND_FOLDERS
    assert {k.folder for k in DT.KINDS.values()} <= set(provenance.KIND_FOLDERS)

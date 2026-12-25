"""P217: scans and phone photos are read by PP-OCRv6 (documents/reader.py), with Tesseract as the
fallback. Made-up papers only."""

import asyncio

import pytest
from PIL import Image, ImageDraw, ImageFont

from agentic.documents import extract, reader
from agentic.documents.reader import Line


def test_rows_keep_their_cells_apart_and_paragraphs_their_gap():
    lines = [
        Line(400, 101, 80, 20, "08:11", 0.99),
        Line(50, 100, 200, 20, "Siti Contoh", 0.98),
        Line(255, 102, 60, 20, "binti Omar", 0.98),
        Line(50, 130, 100, 20, "Kedua", 0.9),
        Line(50, 200, 100, 20, "Perenggan baru", 0.9),
    ]
    assert reader.layout(lines) == "Siti Contoh binti Omar | 08:11\nKedua\n\nPerenggan baru"
    assert reader.layout([]) == ""


def test_without_the_models_tesseract_reads(monkeypatch, tmp_path):
    monkeypatch.setenv("AGENTIC_OCR_MODELS", str(tmp_path))
    img = Image.new("RGB", (400, 120), "white")
    assert not reader.available() and reader.read_image(img) is None
    asked = []
    monkeypatch.setattr(extract.shutil, "which", lambda name: asked.append(name))
    assert extract.ocr_image(img) == "" and asked == ["tesseract"]


def test_what_it_reads_is_used_and_an_error_falls_back(monkeypatch):
    img = Image.new("RGB", (400, 120), "white")
    monkeypatch.setattr(reader, "available", lambda: True)
    monkeypatch.setattr(reader, "_read", lambda *_: ([Line(1, 1, 50, 20, "Resit", 0.9)], 0.9, 0.0))
    assert extract.ocr_image(img) == "Resit"

    def broken(*_):
        raise RuntimeError("odd picture")

    monkeypatch.setattr(reader, "_read", broken)
    monkeypatch.setattr(extract.shutil, "which", lambda name: None)
    assert extract.ocr_image(img) == ""  # no Tesseract here either: no text, no error
    # An absurd strip never reaches either reader.
    monkeypatch.setattr(reader, "read_image", lambda _: pytest.fail("not a page"))
    assert extract.ocr_image(Image.new("L", (20, 5000), 255)) == ""


def test_a_nearly_empty_page_is_looked_at_twice(monkeypatch):
    """A lone short line is only found on a smaller copy of the page."""
    monkeypatch.setattr(reader, "available", lambda: True)
    sides = []

    def look(page, side=reader.FIND_SIDE):
        sides.append(side)
        found = [Line(1, 40, 50, 20, "Page 2 of 2", 0.9)]
        if side == reader.FEW_SIDE:
            found.insert(0, Line(1, 1, 50, 20, "Paid", 0.9))
        return found, 0.9, 0.0

    monkeypatch.setattr(reader, "_read", look)
    assert reader.read_image(Image.new("RGB", (1310, 1853), "white")) == "Paid\nPage 2 of 2"
    assert sides == [reader.FIND_SIDE, reader.FEW_SIDE]
    full = [Line(1, n * 30, 50, 20, f"Line {n}", 0.9) for n in range(reader.FEW)]
    monkeypatch.setattr(reader, "_read", lambda *a: (sides.append(a), (full, 0.9, 0.0))[1])
    sides.clear()
    assert reader.read_image(Image.new("RGB", (1310, 1853), "white")).count("Line") == reader.FEW
    assert len(sides) == 1, "a full page is read once"


async def test_reading_a_file_says_it_is_alive(client, monkeypatch):
    """150 long scans at once take hours: only a worker that died is given up on."""
    from temporalio.testing import ActivityEnvironment

    from agentic.intake import pipeline
    from agentic.workflows.document_activities import file_extract
    from agentic.workflows.intake_activities import intake_read

    env, beats = ActivityEnvironment(), []
    env.on_heartbeat = lambda *_: beats.append(1)
    assert await env.run(file_extract, "f_none") == "missing" and len(beats) == 1

    async def read_one(batch, file):  # the upload dialog's way in
        await asyncio.sleep(0)
        return f"{batch} {file}"

    monkeypatch.setattr(pipeline, "read_one", read_one)
    assert await env.run(intake_read, "b1", "f1") == "b1 f1" and len(beats) == 2


async def test_big_files_take_turns_and_a_small_one_never_waits_for_them(client, monkeypatch):
    """One page is read at a time, so 16 long scans side by side only filled the memory."""
    import threading

    from sqlalchemy import delete, update

    from agentic.core.db import SessionLocal
    from agentic.documents import service
    from agentic.models import Branch, DocFile

    from .test_agents import office

    o = await office(client)
    now, most, go, order, begun = 0, 0, threading.Event(), [], []
    lock = threading.Lock()

    def read(data, name, mime):
        nonlocal now, most
        if name.startswith("big"):
            with lock:
                now += 1
                most = max(most, now)
                begun.append(name)
            go.wait(20)
            with lock:
                now -= 1
        order.append(name)
        return extract.Extracted("Surat tawaran", 1, False)

    async def nothing(*a, **k):
        return {}

    monkeypatch.setattr(service, "extract", read)
    monkeypatch.setattr(service, "understand", nothing)
    async with SessionLocal() as db:
        branch = await db.get(Branch, o["branch"]["id"])
        ids = {}
        for name in (*(f"big{n}.pdf" for n in range(6)), "small.txt"):
            f = await service.create_file(
                db,
                workspace_id=branch.workspace_id,
                name=name,
                data=b"x",
                created_by="user:x",
                mime="text/plain",
                status="reading",
            )
            ids[name] = f.id
        await db.commit()
        big = [i for n, i in ids.items() if n.startswith("big")]
        await db.execute(update(DocFile).where(DocFile.id.in_(big)).values(size=9 * 1024 * 1024))
        await db.commit()

    async def one(file_id: str) -> str:
        async with SessionLocal() as db:
            return await service.process_file(db, file_id)

    waiting = [asyncio.create_task(one(i)) for i in big]
    while now < 3:  # noqa: ASYNC110 - counted in the reading threads
        await asyncio.sleep(0.02)
    assert await one(ids["small.txt"]) == "ready" and order == ["small.txt"]
    # One is deleted while it waits its turn: it is simply gone, not an error.
    late = next(i for n, i in ids.items() if n.startswith("big") and n not in begun)
    async with SessionLocal() as db:
        await db.execute(delete(DocFile).where(DocFile.id == late))
        await db.commit()
    go.set()
    assert sorted(await asyncio.gather(*waiting)) == ["missing", *["ready"] * 5]
    assert most == 3


async def test_files_are_read_on_their_own_queue(monkeypatch):
    """A pile of scans never takes the places of the agents' steps."""
    from temporalio import workflow

    from agentic.workflows import document_workflows, intake_workflows, worker
    from agentic.workflows.document_activities import FILES_QUEUE, file_extract
    from agentic.workflows.intake_activities import intake_read

    asked: dict[str, str | None] = {}

    async def execute(activity, *a, task_queue=None, **k):
        asked[activity.__name__] = task_queue
        return {"intake_pending": ["f1", "f2"], "intake_finish": "ready"}.get(activity.__name__)

    monkeypatch.setattr(workflow, "execute_activity", execute)
    await document_workflows.FileExtractWorkflow().run("f1")
    assert await intake_workflows.IntakeWorkflow().run("b1") == "ready"
    assert asked == {
        "file_extract": FILES_QUEUE,
        "intake_read": FILES_QUEUE,
        "intake_pending": None,
        "intake_finish": None,
    }
    # The agents' queue still knows them: what was started before this change ends there.
    assert {file_extract, intake_read} <= set(worker.ACTIVITIES)


async def test_a_file_is_read_again_when_only_something_else_was_away(client, monkeypatch):
    from datetime import UTC, datetime, timedelta

    from sqlalchemy import update

    from agentic.agents import dispatch
    from agentic.core.db import SessionLocal
    from agentic.documents import service
    from agentic.models import Branch, DocFile

    from .test_agents import office

    o = await office(client)
    started: list[str] = []

    async def start(file_id: str) -> None:
        started.append(file_id)

    monkeypatch.setattr(dispatch, "start_file_extract", start)
    why = {
        "server": "Grey file server could not be reached (ConnectTimeout).",
        "database": "Could not read this file (PendingRollbackError).",
        "file": "Could not read this file (BadZipFile).",
    }
    async with SessionLocal() as db:
        ids, branch = {}, await db.get(Branch, o["branch"]["id"])
        for name, error in why.items():
            f = await service.create_file(
                db,
                workspace_id=branch.workspace_id,
                name=f"{name}.pdf",
                data=b"%PDF-1.4",
                created_by="user:x",
                mime="application/pdf",
                status="failed",
            )
            f.error = error
            ids[name] = f.id
        await db.commit()

        async def later(**wait: int) -> int:
            at = datetime.now(UTC) - timedelta(**wait)
            for name, error in why.items():
                await db.execute(update(DocFile).where(DocFile.id == ids[name]).values(error=error))
            await db.execute(update(DocFile).values(updated_at=at, status="failed"))
            await db.commit()
            db.expire_all()
            return await service.read_again(db)

        assert await later(minutes=5) == 0  # it may still be away
        assert await later(minutes=15) == 2 and set(started) == {ids["server"], ids["database"]}
        assert (await db.get(DocFile, ids["server"])).status == "reading"
        assert await later(minutes=15) == 0  # the second time only after an hour
        assert [await later(hours=h) for h in (2, 7, 25, 100)] == [2, 2, 2, 0]  # then it is left


def test_a_word_file_that_lost_a_picture_is_read():
    import io
    import zipfile

    from docx import Document

    doc, out, broken = Document(), io.BytesIO(), io.BytesIO()
    doc.add_paragraph("Surat pelantikan pengawal")
    doc.save(out)
    lost = b'<Relationship Id="rId99" Type="http://x/image" Target="NULL"/></Relationships>'
    with zipfile.ZipFile(out) as z, zipfile.ZipFile(broken, "w") as new:
        for n in z.namelist():
            body = z.read(n)
            if n == "word/_rels/document.xml.rels":
                body = body.replace(b"</Relationships>", lost)
            new.writestr(n, body)
    assert "Surat pelantikan pengawal" in extract.extract(broken.getvalue(), "surat.docx").text


def test_a_zip_of_excel_files_is_not_an_excel_file():
    assert (
        extract.sniff(b"PK\x03\x04 Jan 2026.xlsx PK\x03\x04 xl/workbook.xml", "gaji.zip") == "other"
    )
    assert extract.sniff(b"PK\x03\x04 xl/workbook.xml", "gaji.xlsx") == "xlsx"


def test_every_page_of_a_long_scan_is_read_and_typed_text_stays(monkeypatch):
    from io import BytesIO

    from agentic.documents import render_pdf

    monkeypatch.setattr(extract, "ocr_available", lambda: True)
    monkeypatch.setattr(extract, "ocr_image", lambda _: "Surat tawaran, muka surat penuh")
    pages = [Image.new("L", (60, 85), 255) for _ in range(45)]
    out = BytesIO()
    pages[0].save(out, format="PDF", save_all=True, append_images=pages[1:])
    got = extract.extract(out.getvalue(), "kontrak.pdf")
    assert got.ocr and got.pages == 45 and got.text.count("Surat tawaran") == 45
    # A page with only a few typed letters: what was read never replaces more typed text.
    monkeypatch.setattr(extract, "ocr_image", lambda _: "Page 1 of 1")
    text = extract.extract(render_pdf.render("Lunas", "X", None), "nota.pdf").text
    assert "Lunas" in text and "Page 1 of 1" in text


@pytest.mark.skipif(not reader.available(), reason="the PP-OCR models are not here")
def test_a_photo_and_a_page_on_its_side_are_read():
    img = Image.new("RGB", (900, 420), (240, 236, 228))
    d = ImageDraw.Draw(img)
    try:
        f = ImageFont.truetype("LiberationSans-Regular.ttf", 30)
    except OSError:
        pytest.skip("no font here")
    said = ["Resit No: 00048213", "Jumlah RM 56.95", "Terima kasih, datang lagi"]
    for i, t in enumerate(said):
        d.text((60, 60 + i * 90), t, font=f, fill=(40, 40, 40))
    for page in (img, img.transpose(Image.Transpose.ROTATE_90)):
        text = extract.ocr_image(page)
        assert [x for x in text.splitlines() if x] == said
    empty = Image.new("RGB", (1310, 1853), "white")
    ImageDraw.Draw(empty).text((110, 110), "Page two", font=ImageFont.truetype(f.path, 24), fill=0)
    assert extract.ocr_image(empty) == "Page two"

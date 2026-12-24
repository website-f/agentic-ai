"""P217: scans and phone photos are read by PP-OCRv6 (documents/reader.py), with Tesseract as the
fallback. Made-up papers only."""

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


async def test_reading_a_file_says_it_is_alive(client):
    """150 long scans at once take hours: only a worker that died is given up on."""
    from temporalio.testing import ActivityEnvironment

    from agentic.workflows.document_activities import file_extract

    env, beats = ActivityEnvironment(), []
    env.on_heartbeat = lambda *_: beats.append(1)
    assert await env.run(file_extract, "f_none") == "missing" and beats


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

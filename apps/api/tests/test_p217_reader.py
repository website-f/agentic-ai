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
    monkeypatch.setattr(reader, "_read", lambda _: ([Line(1, 1, 50, 20, "Resit", 0.9)], 0.9, 0.0))
    assert extract.ocr_image(img) == "Resit"

    def broken(_):
        raise RuntimeError("odd picture")

    monkeypatch.setattr(reader, "_read", broken)
    monkeypatch.setattr(extract.shutil, "which", lambda name: None)
    assert extract.ocr_image(img) == ""  # no Tesseract here either: no text, no error
    # An absurd strip never reaches either reader.
    monkeypatch.setattr(reader, "read_image", lambda _: pytest.fail("not a page"))
    assert extract.ocr_image(Image.new("L", (20, 5000), 255)) == ""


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

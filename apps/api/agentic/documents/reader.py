"""P217: reads scans and phone photos with PP-OCRv6 (PaddleOCR, run by RapidOCR on the CPU).

Fitri (25 Dec 2026) asked for open-source skills and text reading that make the AI's work
better. Tested on twelve made-up office papers (Malay and English letters, an invoice, a
roster, receipts; clean scans, poor scans, phone photos, a sideways page), against Tesseract,
which stays as the fallback (extract.ocr_image):

              words right   numbers right   a page
  Tesseract        85%            79%        0.9 s
  this reader      100%           100%       1.1 s with two processors, 1.7 s with one

A roster photographed with a phone went from half the numbers to all of them. Nothing leaves
the server and nothing is downloaded: the two models (31 MB, Apache-2.0) are in the image
(deploy/api.Dockerfile, AGENTIC_OCR_MODELS). One engine per process, made at the first page:
about 450 MB while it reads a page and 200 MB between pages (a memory arena, onnxruntime's
default, kept 1.3 GB; the text is looked for on a smaller copy of the page and read from the
full one, with the same result).
"""

import logging
import os
import threading
from dataclasses import dataclass
from pathlib import Path
from typing import Any

log = logging.getLogger("agentic.documents.reader")

DET = "PP-OCRv6_det_small.onnx"
REC = "PP-OCRv6_rec_small.onnx"
DEFAULT_DIR = "/opt/models/ocr"
MAX_SIDE = 3000  # a bigger picture adds time, not letters
SURE = 0.55  # a line read with less than this is noise (a stamp, a crease)
UPRIGHT = 0.8  # below this on average, the page may be upside down
FIND_SIDE = 1280  # the copy on which the lines of text are looked for
# On a nearly empty page ("Paid", a name under a line) a short line is only seen on a smaller
# copy (of 1280 to 416, only 800 found it on all nine test pages); small print (a roster on A3)
# only on the bigger one.
FEW = 8
FEW_SIDE = 800

_lock = threading.Lock()
_engine: Any = None
_broken = False


def models() -> Path:
    return Path(os.environ.get("AGENTIC_OCR_MODELS") or DEFAULT_DIR)


def available() -> bool:
    if _broken or not ((d := models()) / DET).is_file() or not (d / REC).is_file():
        return False
    from importlib.util import find_spec

    return find_spec("rapidocr") is not None


def _processors() -> int:
    """What this container may use (docker's `cpus:`), at most two: threads beyond that only
    wait for each other."""
    try:
        quota, period = Path("/sys/fs/cgroup/cpu.max").read_text().split()
        n = int(quota) // int(period)
    except (OSError, ValueError):  # no limit, or not in a container
        n = os.cpu_count() or 1
    return max(1, min(n, 2))


def _get() -> Any:
    """The engine of this process (called under _lock)."""
    global _engine
    if _engine is None:
        import rapidocr as r

        d, onnx = models(), r.EngineType.ONNXRUNTIME
        _engine = r.RapidOCR(
            params={
                "Global.log_level": "error",
                "Global.use_cls": False,
                "Det.engine_type": onnx,
                "Det.ocr_version": r.OCRVersion.PPOCRV6,
                "Det.model_type": r.ModelType.SMALL,
                "Det.model_path": str(d / DET),
                "Det.limit_type": "max",
                "Det.limit_side_len": FIND_SIDE,
                "Rec.engine_type": onnx,
                "Rec.ocr_version": r.OCRVersion.PPOCRV6,
                "Rec.model_type": r.ModelType.SMALL,
                "Rec.model_path": str(d / REC),
                "Rec.rec_batch_num": 1,  # lines read together are all as slow as the longest
                "EngineConfig.onnxruntime.intra_op_num_threads": _processors(),
                "EngineConfig.onnxruntime.enable_cpu_mem_arena": False,
            }
        )
    return _engine


@dataclass
class Line:
    x: float  # left edge
    y: float  # middle
    w: float
    h: float
    text: str
    score: float


def _read(img: Any, side: int = FIND_SIDE) -> tuple[list[Line], float, float]:
    """(lines, how sure on average, share of the lines that stand on end)."""
    import numpy as np

    engine = _get()
    if engine.text_det is not None:  # loaded by the first page, which it reads at FIND_SIDE
        engine.text_det.limit_side_len = side
    # One plain copy in BGR order: of a reversed view the whole page is copied again for every line
    # of text that is cut out (a second a page).
    got = engine(np.ascontiguousarray(np.asarray(img)[:, :, ::-1]), use_cls=False)
    if got.txts is None or got.boxes is None:
        return [], 0.0, 0.0
    boxes = np.asarray(got.boxes, dtype="float64").reshape(-1, 4, 2)
    top = boxes[:, 1] - boxes[:, 0]  # each line's own top edge
    side = boxes[:, 3] - boxes[:, 0]
    w, h = np.hypot(top[:, 0], top[:, 1]), np.hypot(side[:, 0], side[:, 1])
    tall = float(np.mean(h > 1.5 * w))
    # A page scanned at a tilt: its rows are level again before they are put in order.
    wide = w > 4 * h
    tilt = float(np.median(np.arctan2(top[wide, 1], top[wide, 0]))) if wide.any() else 0.0
    if abs(tilt) > 0.35:  # more than 20 degrees is no tilt of the paper
        tilt = 0.0
    c, s = np.cos(-tilt), np.sin(-tilt)
    mid, left = boxes.mean(axis=1), (boxes[:, 0] + boxes[:, 3]) / 2
    lines = [
        Line(
            float(left[i, 0] * c - left[i, 1] * s),
            float(mid[i, 0] * s + mid[i, 1] * c),
            float(w[i]),
            float(h[i]),
            str(t).strip(),
            float(p),
        )
        for i, (t, p) in enumerate(zip(got.txts, got.scores, strict=True))
    ]
    lines = [x for x in lines if x.text and x.score >= SURE]
    # Long lines count for more: one sure "." says nothing about the page.
    chars = sum(len(x.text) for x in lines)
    sure = sum(x.score * len(x.text) for x in lines) / chars if chars else 0.0
    return lines, sure, tall


def layout(lines: list[Line]) -> str:
    """The lines as people read them: rows from the top, each from the left. Pieces far apart
    in one row (a table's cells) are kept apart with a bar."""
    rows: list[list[Line]] = []
    for x in sorted(lines, key=lambda v: v.y):
        near = next(
            (r for r in reversed(rows[-3:]) if abs(_mid(r) - x.y) < 0.5 * min(r[0].h, x.h)), None
        )
        if near is None:
            rows.append([x])
        else:
            near.append(x)
    out: list[str] = []
    before: float | None = None
    for r in sorted(rows, key=_mid):
        r.sort(key=lambda v: v.x)
        text = r[0].text
        for a, b in zip(r, r[1:], strict=False):
            text += (" | " if b.x - (a.x + a.w) > 1.2 * max(a.h, b.h) else " ") + b.text
        if before is not None and _mid(r) - before > 2.4 * r[0].h:
            out.append("")  # a new paragraph
        before = _mid(r)
        out.append(text)
    return "\n".join(out)


def _letters(lines: list[Line]) -> int:
    return sum(len(x.text) for x in lines)


def _mid(row: list[Line]) -> float:
    return sum(x.y for x in row) / len(row)


def read_image(img: Any) -> str | None:
    """The text in a PIL image, "" when there is none, None when this reader cannot be used
    (the caller then uses Tesseract)."""
    global _broken
    if not available():
        return None
    from PIL import Image, ImageOps

    try:
        page = ImageOps.exif_transpose(img).convert("RGB")
        big = max(page.size)
        if big > MAX_SIDE:
            f = MAX_SIDE / big
            page = page.resize(
                (max(1, int(page.width * f)), max(1, int(page.height * f))),
                Image.Resampling.LANCZOS,
            )
        with _lock:
            best = _read(page)
            if len(best[0]) < FEW and max(page.size) > FEW_SIDE:
                other = _read(page, FEW_SIDE)
                if _letters(other[0]) > _letters(best[0]):
                    best = other
            turn = Image.Transpose
            tries = []
            if best[2] > 0.5:  # most lines stand on end: the page lies on its side
                tries = [turn.ROTATE_90, turn.ROTATE_270]
            elif best[0] and best[1] < UPRIGHT:
                tries = [turn.ROTATE_180]
            for t in tries:
                other = _read(page.transpose(t))
                if other[1] > best[1] + 0.02 or best[2] > 0.5 > other[2]:
                    best = other
        return layout(best[0])
    except ImportError:
        _broken = True
        log.warning("the PP-OCR reader is not usable here; Tesseract reads instead", exc_info=True)
        return None
    except Exception:  # noqa: BLE001 - one odd picture: Tesseract still tries it
        log.warning("the PP-OCR reader failed on a picture", exc_info=True)
        return None

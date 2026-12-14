"""P196 (Fitri, 14 Dec 2026: "enhance the library analytics ... not just the file uploaded but the
page that file uploaded, the page count"): how many pages a Word file has.

The reader (extract.py) already counts a PDF's pages, a PowerPoint's slides and an Excel file's
sheets; a picture is one page. Word keeps no pages of its own (they depend on the printer), so the
count Word saved with the file is used:

- .docx / .docm / .dotx: docProps/app.xml <Pages>; a file saved without it (some exports) counts
  its page breaks (Word's own last-rendered breaks and hard breaks) plus one.
- .doc / .dot (Word 97-2003): the "page count" in the file's summary information (an OLE
  compound file, property 14 of the SummaryInformation stream), read with the small reader below.

Anything that cannot be read is 0 ("not known"), never a guess from the size.
"""

import io
import re
import struct
import zipfile

from .extract import OFFICE_MAX_UNZIPPED, check_office_zip

MAX_PAGES = 100_000  # a number past this is a broken file, not pages
_PAGES = re.compile(rb"<(?:\w+:)?Pages>\s*(\d+)\s*</(?:\w+:)?Pages>")
_BREAKS = re.compile(rb'<w:lastRenderedPageBreak\s*/>|<w:br\b[^>]*w:type="page"')


def page_count(data: bytes, name: str = "") -> int:
    """Pages of a Word file (0: not a Word file, or not known)."""
    try:
        if data[:2] == b"PK":
            return _docx_pages(data)
        if data[:8] == b"\xd0\xcf\x11\xe0\xa1\xb1\x1a\xe1":
            return _ole_pages(data)
    except Exception:  # noqa: BLE001 - a broken file has no known page count
        return 0
    return 0


def _ok(n: int) -> int:
    return n if 0 < n <= MAX_PAGES else 0


def _docx_pages(data: bytes) -> int:
    check_office_zip(data, OFFICE_MAX_UNZIPPED)
    with zipfile.ZipFile(io.BytesIO(data)) as z:
        names = set(z.namelist())
        if "word/document.xml" not in names:
            return 0
        if "docProps/app.xml" in names:
            m = _PAGES.search(z.read("docProps/app.xml"))
            if m and _ok(int(m.group(1))):
                return int(m.group(1))
        body = z.read("word/document.xml")
        return _ok(len(_BREAKS.findall(body)) + 1)


# ---------------------------------------------------------------- Word 97-2003 (OLE)

_FREE, _END = 0xFFFFFFFF, 0xFFFFFFFE


def _ole_pages(data: bytes) -> int:
    """The page count in a compound file's SummaryInformation stream (property 14)."""
    stream = _ole_stream(data, "\x05SummaryInformation")
    if not stream or len(stream) < 48:
        return 0
    # Property set header (28 bytes), one FMTID + offset (20 bytes) per section.
    (sections,) = struct.unpack_from("<I", stream, 24)
    if sections < 1:
        return 0
    (off,) = struct.unpack_from("<I", stream, 44)
    if off + 8 > len(stream):
        return 0
    _size, count = struct.unpack_from("<II", stream, off)
    for i in range(min(count, 200)):
        pid, poff = struct.unpack_from("<II", stream, off + 8 + i * 8)
        if pid == 14:
            at = off + poff
            if at + 8 > len(stream):
                return 0
            vt, value = struct.unpack_from("<Ii", stream, at)
            return _ok(value) if (vt & 0xFFFF) == 3 else 0  # VT_I4
    return 0


def _ole_stream(data: bytes, want: str) -> bytes | None:
    """One stream of an OLE compound file, by name (a small, read-only reader)."""
    if len(data) < 512:
        return None
    shift = struct.unpack_from("<H", data, 30)[0]
    mini_shift = struct.unpack_from("<H", data, 32)[0]
    if shift not in (9, 12) or mini_shift != 6:
        return None
    sec = 1 << shift
    n_fat, dir_start = struct.unpack_from("<II", data, 44)
    mini_cutoff, mini_fat_start, _n_mini, difat_start, n_difat = struct.unpack_from(
        "<IIIII", data, 56
    )

    def sector(i: int) -> bytes:
        return data[(i + 1) * sec : (i + 2) * sec]

    # The FAT's own sectors: 109 in the header, the rest in the DIFAT chain.
    fat_secs = list(struct.unpack_from("<109I", data, 76))
    d, guard = difat_start, 0
    while d not in (_FREE, _END) and guard < max(n_difat, 1) + 1 and len(fat_secs) < n_fat + 109:
        blk = sector(d)
        per = sec // 4 - 1
        fat_secs += list(struct.unpack_from(f"<{per}I", blk, 0))
        (d,) = struct.unpack_from("<I", blk, per * 4)
        guard += 1
    fat: list[int] = []
    for s in fat_secs[:n_fat]:
        if s in (_FREE, _END):
            break
        blk = sector(s)
        fat += list(struct.unpack_from(f"<{len(blk) // 4}I", blk, 0))

    def chain(start: int, table: list[int], limit: int = 1 << 20) -> list[int]:
        out: list[int] = []
        while start not in (_FREE, _END) and 0 <= start < len(table) and len(out) < limit:
            out.append(start)
            start = table[start]
        return out

    directory = b"".join(sector(s) for s in chain(dir_start, fat))
    root_start = root_size = 0
    found: tuple[int, int] | None = None
    for i in range(len(directory) // 128):
        e = directory[i * 128 : (i + 1) * 128]
        name_len = struct.unpack_from("<H", e, 64)[0]
        name = e[: max(0, name_len - 2)].decode("utf-16-le", errors="ignore")
        kind = e[66]
        start, size = struct.unpack_from("<II", e, 116)
        if kind == 5:
            root_start, root_size = start, size
        elif kind == 2 and name == want:
            found = (start, size)
    if found is None:
        return None
    start, size = found
    if size >= mini_cutoff:
        return b"".join(sector(s) for s in chain(start, fat))[:size]
    # A small stream lives in the mini stream (64-byte blocks inside the root's own chain).
    mini_fat: list[int] = []
    for s in chain(mini_fat_start, fat):
        blk = sector(s)
        mini_fat += list(struct.unpack_from(f"<{len(blk) // 4}I", blk, 0))
    mini = b"".join(sector(s) for s in chain(root_start, fat))[:root_size]
    return b"".join(mini[m * 64 : (m + 1) * 64] for m in chain(start, mini_fat))[:size]

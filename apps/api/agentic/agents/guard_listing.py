"""P167: guard attendance from JA's "Attendance Listing Type 2" PDF, and the clocking deductions
("Tolakan bagi pelanggaran rondaan dan clocking"), read and counted by code, never by a model.

Fitri, 2 Dec 2026: a staff member's own AI made the Padang Terap report and it did not match the
ZON BATU PAHAT report: it guessed the cause of a 12-hour shortfall ("berkemungkinan") and mixed up
deductions. "Make sure the reports are correct, powerful, in detail: find the shortfall, then
check where the cause is."

The listing is read by position (pypdfium2 character boxes), so every code lands on its day even
where cells are empty. Per site: the headcount (Total Head count), each shift's guards with a code
per day, the printed row totals, the site's Total and Total Man hour. Then, per site and day: the
hours worked against headcount x 12, each shift short of its usual strength, and why: the regular
guards off duty that day (UPL, ABS, MC, AL, OFF...) and whether anyone stood in. Every figure comes
from the PDF; anything that does not add up is listed as a check, never smoothed over.
"""

from __future__ import annotations

import io
import re
from collections import Counter
from dataclasses import dataclass, field
from typing import Any

SHIFT_HOURS = 12
# Codes that mean the guard worked the shift (hours when the cell is not a number).
DUTY_CODES = {"PHW": 12, "SC": 18, "CS": 12, "WK": 12}
OT_RX = re.compile(r"^OT(\d{1,2})$")
LEAVE_CODES = {
    "MC": "MC",
    "AL": "AL",
    "ABS": "ABS",
    "UPL": "UPL",
    "EL": "EL",
    "CL": "CL",
    "HL": "HL",
    "ML": "ML",
    "PL": "PL",
    "RL": "RL",
    "FOM": "FOM",
    "TNG": "TNG",
    "HD": "HD",
}
REST_CODES = {"OFF", "RD", "PR", "PHD", "N/A", "NA"}
CODE_TEXT = {
    "MC": "cuti sakit (MC)",
    "AL": "cuti tahunan (AL)",
    "ABS": "tidak hadir (ABS)",
    "UPL": "cuti tanpa gaji (UPL)",
    "EL": "cuti kecemasan (EL)",
    "CL": "cuti ihsan (CL)",
    "HL": "cuti haji (HL)",
    "ML": "cuti bersalin (ML)",
    "PL": "cuti paterniti (PL)",
    "RL": "cuti ganti (RL)",
    "FOM": "FOMEMA",
    "OFF": "hari rehat (OFF)",
    "RD": "hari rehat (RD)",
    "PR": "cuti umum/rehat berbayar (PR)",
    "PHD": "cuti umum (PHD)",
}
ID_RX = re.compile(r"^[A-Z]{1,4}\d{3,}$")


class ListingError(ValueError):
    pass


# ---------------------------------------------------------------- reading a PDF by position


@dataclass
class Word:
    text: str
    x0: float
    x1: float

    @property
    def xc(self) -> float:
        return (self.x0 + self.x1) / 2


@dataclass
class Line:
    y: float
    words: list[Word]

    @property
    def text(self) -> str:
        return " ".join(w.text for w in self.words)


def _lines(page: Any, tol: float = 4.5, gap: float = 1.9) -> list[Line]:
    """The page's text as lines (top first), each as words with their x positions."""
    tp = page.get_textpage()
    chars: list[tuple[str, float, float, float]] = []
    for i in range(tp.count_chars()):
        ch = tp.get_text_range(i, 1)
        if not ch.strip():
            continue
        left, bottom, right, top = tp.get_charbox(i)
        chars.append((ch, left, right, (bottom + top) / 2))
    tp.close()
    chars.sort(key=lambda c: -c[3])
    rows: list[list[Any]] = []
    for c in chars:
        if rows and abs(rows[-1][0] - c[3]) < tol:
            rows[-1][1].append(c)
        else:
            rows.append([c[3], [c]])
    out: list[Line] = []
    for y, cs in rows:
        cs.sort(key=lambda c: c[1])
        words: list[Word] = []
        for ch, left, right, _ in cs:
            if words and left - words[-1].x1 <= gap:
                words[-1].text += ch
                words[-1].x1 = right
            else:
                words.append(Word(ch, left, right))
        out.append(Line(y, words))
    return out


def _pages(data: bytes) -> list[list[Line]]:
    import pypdfium2 as pdfium

    try:
        pdf = pdfium.PdfDocument(io.BytesIO(data))
    except Exception as e:  # noqa: BLE001 - a damaged or non-PDF file
        raise ListingError("This file could not be opened as a PDF.") from e
    try:
        out = []
        for i in range(len(pdf)):
            page = pdf[i]
            out.append(_lines(page))
            page.close()
        return out
    finally:
        pdf.close()


def _squash(s: str) -> str:
    return re.sub(r"\s+", " ", s).strip()


def _nospace(s: str) -> str:
    return re.sub(r"\s+", "", s)


def _num(s: str) -> float | None:
    try:
        return float(_nospace(s).replace(",", ""))
    except ValueError:
        return None


# ---------------------------------------------------------------- the attendance listing


@dataclass
class GuardRow:
    shift: str  # "day" | "night"
    no: int
    name: str
    staff_id: str
    cells: dict[int, str]
    total: float | None
    pr: float | None

    def hours_on(self, day: int) -> float:
        return cell_hours(self.cells.get(day, ""))

    @property
    def computed(self) -> float:
        return sum(cell_hours(c) for c in self.cells.values())


@dataclass
class Site:
    name: str
    headcount: int
    rows: list[GuardRow] = field(default_factory=list)
    total: float | None = None  # "Total :" (hours recorded)
    target: float | None = None  # "Total Man hour :"


@dataclass
class Listing:
    company: str = ""
    zone: str = ""
    month: str = ""
    period: str = ""
    sst_pk: int | None = None
    days: int = 0
    sites: list[Site] = field(default_factory=list)


def cell_hours(code: str) -> float:
    c = code.strip().upper()
    if not c:
        return 0.0
    n = _num(c)
    if n is not None:
        return n
    if c in DUTY_CODES:
        return float(DUTY_CODES[c])
    m = OT_RX.match(c)
    if m:
        return float(SHIFT_HOURS)  # a shift worked; the OT hours are counted apart
    return 0.0


def on_duty(code: str) -> bool:
    return cell_hours(code) > 0


def _day_columns(line: Line) -> tuple[dict[int, float], float | None, float | None]:
    """Day number -> column centre, from the header line (Name ID 1 2 ... 30 Total PR). The
    digits of 10-31 can come apart ("1 1"), so neighbours closer than a column are joined."""
    digits = [w for w in line.words if w.text.isdigit()]
    nums: list[tuple[str, float, float]] = []
    for w in digits:
        if nums and w.x0 - nums[-1][2] < 6 and len(nums[-1][0]) < 2:
            t, a, _ = nums[-1]
            nums[-1] = (t + w.text, a, w.x1)
        else:
            nums.append((w.text, w.x0, w.x1))
    cols = {int(t): (a + b) / 2 for t, a, b in nums if 1 <= int(t) <= 31}
    total = next((w.xc for w in line.words if w.text.lower().startswith("total")), None)
    pr = next((w.xc for w in line.words if w.text.upper() == "PR"), None)
    return cols, total, pr


SITE_RX = re.compile(r"^(.*?)\s*-\s*\(\s*Total\s*Head\s*count\s*-\s*(\d+)\s*\)", re.I)
SHIFT_RX = re.compile(r"^(DAY|NIGHT)\s*SHIFT", re.I)


def parse_listing(data: bytes) -> Listing:
    """Read an "Attendance Listing Type 2" PDF. Raises ListingError when it is not one."""
    pages = _pages(data)
    out = Listing()
    cols: dict[int, float] = {}
    total_x: float | None = None
    pr_x: float | None = None
    site: Site | None = None
    shift = "day"
    seen_header = False
    for lines in pages:
        for ln in lines:
            text = _squash(ln.text)
            flat = _nospace(text).upper()
            if (
                not out.company
                and "/" in text
                and ("SDN" in flat or "BHD" in flat or "ZON" in flat)
            ):
                left, _, right = text.partition("/")
                out.company, out.zone = _squash(left), _squash(right)
                continue
            if flat.startswith("SALARYPAYMENTREPORT"):
                out.month = _nospace(text.split(":", 1)[-1])
                continue
            if flat.startswith("BILPKMENGIKUTSST"):
                m = re.search(r"(\d+)\s*PK", _nospace(text.split(":", 1)[-1]))
                out.sst_pk = int(m.group(1)) if m else None
                continue
            if flat.startswith("ATTENDANCELISTINGTYPE2"):
                m = re.search(r"(\d{2}-\d{2}-\d{4})-(\d{2}-\d{2}-\d{4})", flat)
                out.period = f"{m.group(1)} - {m.group(2)}" if m else ""
                continue
            if flat.startswith("NAMEID") and not cols:
                cols, total_x, pr_x = _day_columns(ln)
                seen_header = True
                continue
            if flat.startswith("NAMEID"):
                continue
            m = SITE_RX.match(text)
            if m:
                site = Site(name=_squash(m.group(1)), headcount=int(m.group(2)))
                out.sites.append(site)
                shift = "day"
                continue
            m2 = SHIFT_RX.match(text)
            if m2:
                shift = "night" if m2.group(1).upper() == "NIGHT" else "day"
                continue
            if flat.startswith("TOTALMANHOUR"):
                if site is not None:
                    site.target = _num(text.split(":", 1)[-1])
                continue
            if flat.startswith("TOTAL:"):
                if site is not None:
                    site.total = _num(text.split(":", 1)[-1])
                continue
            if site is None or not cols:
                continue
            row = _guard_row(ln, shift, cols, total_x, pr_x)
            if row is not None:
                site.rows.append(row)
    if not seen_header or not out.sites:
        raise ListingError(
            "This is not a JA attendance listing (Attendance Listing Type 2): no day columns or "
            "sites were found."
        )
    out.days = max(cols) if cols else 0
    return out


def _guard_row(
    ln: Line, shift: str, cols: dict[int, float], total_x: float | None, pr_x: float | None
) -> GuardRow | None:
    words = ln.words
    at = next((i for i, w in enumerate(words) if ID_RX.match(w.text)), None)
    if at is None:
        return None
    head = words[:at]
    no = int(head[0].text) if head and head[0].text.isdigit() else 0
    name = _squash(" ".join(w.text for w in (head[1:] if no else head)))
    first = min(cols.values())
    last = max(cols.values())
    step = (last - first) / max(1, len(cols) - 1)
    cells: dict[int, str] = {}
    total = pr = None
    for w in words[at + 1 :]:
        if total_x is not None and abs(w.xc - total_x) < step * 0.9 and w.xc > last + step / 2:
            total = _num(w.text)
            continue
        if pr_x is not None and abs(w.xc - pr_x) < step * 0.9 and w.xc > last + step / 2:
            pr = _num(w.text)
            continue
        if w.xc < first - step / 2 or w.xc > last + step / 2:
            continue
        day = min(cols, key=lambda d: abs(cols[d] - w.xc))
        cells[day] = w.text.upper()
    return GuardRow(shift, no, name, words[at].text, cells, total, pr)


# ---------------------------------------------------------------- clocking deductions


@dataclass
class Deduction:
    school: str
    guard: str
    date: str
    time: str
    points: int
    amount: float


@dataclass
class DeductionTotal:
    """A school's printed JUMLAH line (points and RM), to check against its rows."""

    school: str
    points: int
    amount: float


def parse_deductions(data: bytes) -> list[Deduction]:
    """Read a "Tolakan bagi pelanggaran rondaan dan clocking" PDF: one row per guard and date."""
    return parse_deduction_file(data)[0]


def parse_deduction_file(data: bytes) -> tuple[list[Deduction], list[DeductionTotal]]:
    """The rows, and each school's printed JUMLAH (points, RM)."""
    out: list[Deduction] = []
    totals: list[DeductionTotal] = []
    total_rx = re.compile(r"JUMLAH\s*:\s*(\d+)\s*POINT\s*RM\s*([\d.,]+)", re.I)
    school = ""
    row = re.compile(
        r"^(?:\d+\s+)?(?P<name>[A-Z@'./ ]+?)\s+(?P<date>\d{1,2}/\d{1,2}/\d{4})\s+"
        r"(?P<time>\d{3,4})\s+(?P<pts>\d{1,2})\s*\(.*?\)\s*RM\s*(?P<rm>[\d.,]+)",
        re.I,
    )
    for lines in _pages(data):
        for ln in lines:
            text = _squash(ln.text)
            if _nospace(text).upper().startswith("SEKOLAH/ISNTITUT") or _nospace(
                text
            ).upper().startswith("SEKOLAH/INSTITUT"):
                school = _squash(text.split(":", 1)[-1])
                continue
            t = total_rx.search(text)
            if t and school:
                totals.append(
                    DeductionTotal(school, int(t.group(1)), float(t.group(2).replace(",", "")))
                )
                continue
            # dates and numbers can come apart ("10/1 1/2026"): join digits around a slash first
            fixed = re.sub(r"(?<=\d)\s+(?=\d)", "", re.sub(r"\s*/\s*", "/", text))
            fixed = re.sub(r"(\d{1,2}/\d{1,2}/\d{4})(\d{3,4})", r"\1 \2", fixed)
            m = row.search(_squash(re.sub(r"(\d{3,4})(\d{1,2}\s*\()", r"\1 \2", fixed)))
            if m and school:
                out.append(
                    Deduction(
                        school=school,
                        guard=_squash(m.group("name")).title(),
                        date=m.group("date"),
                        time=m.group("time"),
                        points=int(m.group("pts")),
                        amount=float(m.group("rm").replace(",", "")),
                    )
                )
    return out, totals


def site_key(name: str) -> str:
    """A school's name for matching the two files: "SEKOLAH KEBANGSAAN BUKITTEMBAGA" and "SK BUKIT
    TEMBAGA" are both "SKBUKITTEMBAGA"."""
    s = name.upper()
    for long, short in (
        ("SEKOLAH KEBANGSAAN", "SK"),
        ("SEKOLAH MENENGAH KEBANGSAAN", "SMK"),
        ("SEKOLAH JENIS KEBANGSAAN (C)", "SJKC"),
        ("SEKOLAH JENIS KEBANGSAAN (T)", "SJKT"),
        ("SEKOLAH JENIS KEBANGSAAN", "SJK"),
    ):
        s = s.replace(long, short)
    s = re.sub(r"\bSRI\b", "SERI", s)  # "Sri Bakti" and "Seri Bakti" are one school
    return re.sub(r"[^A-Z0-9]", "", s)


# ---------------------------------------------------------------- the analysis


@dataclass
class Gap:
    day: int
    shift: str
    want: int
    got: int
    hours: float
    causes: list[str]
    on_duty: list[str] = field(default_factory=list)


@dataclass
class SiteSummary:
    name: str
    pk: int
    target: float
    actual: float
    computed: float
    shifts: int
    codes: Counter
    ot_hours: float
    gaps: list[Gap]
    usual: dict[str, int]
    reliefs: list[tuple[str, int, float]]
    deductions: list[Deduction]
    checks: list[str]

    @property
    def short(self) -> float:
        return max(0.0, self.target - self.actual)


@dataclass
class Analysis:
    listing: Listing
    sites: list[SiteSummary]
    deductions: list[Deduction]
    unmatched_deductions: list[Deduction]
    checks: list[str]

    @property
    def pk(self) -> int:
        return sum(s.pk for s in self.sites)

    @property
    def target(self) -> float:
        return sum(s.target for s in self.sites)

    @property
    def actual(self) -> float:
        return sum(s.actual for s in self.sites)

    def count(self, *codes: str) -> int:
        return sum(s.codes[c] for s in self.sites for c in codes)

    @property
    def shifts(self) -> int:
        return sum(s.shifts for s in self.sites)


def _causes(rows: list[GuardRow], d: int, missing: bool) -> list[str]:
    """Why a shift was short on day d, from that day's own codes: first anyone in the shift on
    leave or absent that day (MC, AL, UPL, ABS...) and not replaced; else the guards who worked
    this shift the day before or after but have no code (or OFF) that day; and anyone who worked
    fewer than 12 hours."""
    out: list[str] = []
    if missing:
        away = [r for r in rows if r.cells.get(d, "") in LEAVE_CODES]
        for r in away:
            c = r.cells[d]
            out.append(f"{r.name} ({r.staff_id}): {CODE_TEXT.get(c, c)}, tiada pengganti")
        if not away:
            for r in rows:
                c = r.cells.get(d, "")
                near = on_duty(r.cells.get(d - 1, "")) or on_duty(r.cells.get(d + 1, ""))
                if near and not on_duty(c):
                    why = CODE_TEXT.get(c, c) if c else "tiada kod (sel kosong dalam rekod)"
                    out.append(f"{r.name} ({r.staff_id}): {why}, tiada pengganti")
    for r in rows:
        c = r.cells.get(d, "")
        if on_duty(c) and r.hours_on(d) < SHIFT_HOURS:
            out.append(f"{r.name} ({r.staff_id}): bekerja {r.hours_on(d):g} jam sahaja")
    return out


def _mode(values: list[int]) -> int:
    return Counter(values).most_common(1)[0][0] if values else 0


def analyse(
    listing: Listing,
    deductions: list[Deduction] | None = None,
    deduction_totals: list[DeductionTotal] | None = None,
) -> Analysis:
    deductions = deductions or []
    days = list(range(1, listing.days + 1))
    sites: list[SiteSummary] = []
    checks: list[str] = []
    by_key = {site_key(s.name): s for s in listing.sites}
    matched: dict[str, list[Deduction]] = {}
    unmatched: list[Deduction] = []
    for d in deductions:
        k = site_key(d.school)
        hit = by_key.get(k) or next(
            (s for kk, s in by_key.items() if kk and (kk in k or k in kk)), None
        )
        if hit is None:
            unmatched.append(d)
        else:
            matched.setdefault(hit.name, []).append(d)
    for s in listing.sites:
        codes: Counter = Counter()
        ot = 0.0
        shifts = 0
        for r in s.rows:
            for c in r.cells.values():
                m = OT_RX.match(c)
                if m:
                    ot += float(m.group(1))
                    codes["OT"] += 1
                if on_duty(c):
                    shifts += 1
                    if c == "PHW":
                        codes["PHW"] += 1
                elif c in LEAVE_CODES or c in REST_CODES:
                    codes[c] += 1
            if r.total is not None and abs(r.total - r.computed) > 0.01:
                checks.append(
                    f"{s.name}: {r.name} ({r.staff_id}, syif "
                    f"{'siang' if r.shift == 'day' else 'malam'}) "
                    f"jumlah tercetak {r.total:g} jam, tetapi kod harian berjumlah {r.computed:g} "
                    "jam."
                )
        computed = sum(r.computed for r in s.rows)
        target = s.target if s.target is not None else float(s.headcount * SHIFT_HOURS * len(days))
        actual = s.total if s.total is not None else computed
        if s.total is not None and abs(s.total - computed) > 0.01:
            checks.append(
                f"{s.name}: 'Total' tercetak {s.total:g} jam, tetapi kod harian pengawal berjumlah "
                f"{computed:g} jam."
            )
        if s.target is None:
            checks.append(
                f"{s.name}: tiada 'Total Man hour' dicetak; sasaran dikira sebagai bilangan PK x "
                "12 x hari."
            )
        # the usual strength of each shift (the most common number on duty)
        usual = {
            sh: _mode(
                [
                    sum(1 for r in s.rows if r.shift == sh and on_duty(r.cells.get(d, "")))
                    for d in days
                ]
            )
            for sh in ("day", "night")
        }
        # regular guards: those on duty on most days in that shift; relief: the rest
        regular: dict[str, set[str]] = {"day": set(), "night": set()}
        for r in s.rows:
            if sum(1 for c in r.cells.values() if on_duty(c)) >= len(days) / 3:
                regular[r.shift].add(r.staff_id)
        anyshift = regular["day"] | regular["night"]
        reliefs: dict[str, tuple[str, int, float]] = {}
        for r in s.rows:
            if r.staff_id in anyshift:
                continue
            n = sum(1 for c in r.cells.values() if on_duty(c))
            name, k, h = reliefs.get(r.staff_id, (r.name, 0, 0.0))
            reliefs[r.staff_id] = (name, k + n, h + r.computed)
        gaps: list[Gap] = []
        for d in days:
            for sh in ("day", "night"):
                rows = [r for r in s.rows if r.shift == sh]
                got = sum(1 for r in rows if on_duty(r.cells.get(d, "")))
                want = usual[sh]
                hours = sum(min(r.hours_on(d), SHIFT_HOURS) for r in rows)
                if got >= want and hours >= want * SHIFT_HOURS - 0.01:
                    continue
                causes = _causes(rows, d, got < want)
                duty = [f"{r.name} ({r.staff_id})" for r in rows if on_duty(r.cells.get(d, ""))]
                gaps.append(
                    Gap(d, sh, want, got, max(0.0, want * SHIFT_HOURS - hours), causes, duty)
                )
        sites.append(
            SiteSummary(
                name=s.name,
                pk=s.headcount,
                target=target,
                actual=actual,
                computed=computed,
                shifts=shifts,
                codes=codes,
                ot_hours=ot,
                gaps=gaps,
                usual=usual,
                reliefs=sorted(reliefs.values(), key=lambda x: (-x[1], x[0])),
                deductions=matched.get(s.name, []),
                checks=[],
            )
        )
        short = max(0.0, target - actual)
        gap_hours = sum(g.hours for g in gaps)
        if short and abs(gap_hours - short) > 0.01:
            checks.append(
                f"{s.name}: kekurangan {short:g} jam berbanding sasaran, tetapi syif yang tidak "
                "diliputi "
                f"berjumlah {gap_hours:g} jam (sasaran mungkin bukan PK x 12 x hari)."
            )
    if listing.sst_pk is not None and listing.sst_pk != sum(s.headcount for s in listing.sites):
        checks.append(
            f"PK mengikut SST ialah {listing.sst_pk}, tetapi jumlah 'Total Head count' lokasi "
            "ialah "
            f"{sum(s.headcount for s in listing.sites)}."
        )
    for d in unmatched:
        checks.append(
            f"Potongan bagi {d.guard} di {d.school} ({d.date}): lokasi tiada dalam senarai "
            "kehadiran."
        )
    for t in deduction_totals or []:
        rows = [d for d in deductions if d.school == t.school]
        rm, pts = sum(d.amount for d in rows), sum(d.points for d in rows)
        if abs(rm - t.amount) > 0.005 or pts != t.points:
            checks.append(
                f"Potongan di {t.school}: baris-baris berjumlah {pts} point / RM{rm:.2f}, tetapi "
                f"JUMLAH tercetak {t.points} point / RM{t.amount:.2f}."
            )
    return Analysis(listing, sites, deductions, unmatched, checks)

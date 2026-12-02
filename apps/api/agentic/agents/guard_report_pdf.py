"""P167: the guard attendance report drawn the way the ZON BATU PAHAT report is (Fitri, 2 Dec
2026: "the output of the report dashboard is not like ZON BATU PAHAT.pdf"): a dark header band,
key figure tiles, the table by location, then what is short and why, the clocking deductions and
the remarks (daily deployment, public holidays, relief and leave, billing). Every number comes from
guard_listing.analyse; nothing here is written by a model."""

from __future__ import annotations

import re
from collections import Counter
from typing import Any

from fpdf import FPDF

from .guard_listing import CODE_TEXT, Analysis, SiteSummary

DARK = (19, 78, 94)
TEAL = (27, 153, 139)
ORANGE = (224, 122, 31)
RED = (200, 55, 45)
INK = (33, 37, 41)
MUTED = (108, 117, 125)
LINE = (222, 226, 230)
ZEBRA = (246, 248, 250)
WHITE = (255, 255, 255)
MONTHS = "JANUARI FEBRUARI MAC APRIL MEI JUN JULAI OGOS SEPTEMBER OKTOBER NOVEMBER DISEMBER".split()
SHIFT_MS = {"day": "Syif Siang", "night": "Syif Malam"}


def _n(v: float) -> str:
    return f"{v:,.0f}" if abs(v - round(v)) < 0.005 else f"{v:,.2f}"


def _month_label(a: Analysis) -> tuple[str, str]:
    """("01 – 30 NOVEMBER 2026", "NOVEMBER 2026") from the listing's period."""
    m = re.match(r"(\d{2})-(\d{2})-(\d{4}) - (\d{2})-(\d{2})-(\d{4})", a.listing.period or "")
    if not m:
        return a.listing.period or "", a.listing.month or ""
    mon = MONTHS[int(m.group(2)) - 1]
    return f"{m.group(1)} - {m.group(4)} {mon} {m.group(3)}", f"{mon} {m.group(3)}"


def zone_reliefs(a: Analysis) -> list[tuple[str, int, float, list[str]]]:
    """Relief guards across the zone: (name, shifts, hours, sites), most shifts first."""
    regular: set[str] = set()
    for s in a.listing.sites:
        for r in s.rows:
            if sum(1 for c in r.cells.values() if _duty(c)) >= a.listing.days / 3:
                regular.add(r.staff_id)
    out: dict[str, list[Any]] = {}
    for s in a.listing.sites:
        for r in s.rows:
            if r.staff_id in regular:
                continue
            n = sum(1 for c in r.cells.values() if _duty(c))
            if not n:
                continue
            e = out.setdefault(r.staff_id, [r.name, 0, 0.0, []])
            e[1] += n
            e[2] += r.computed
            if s.name not in e[3]:
                e[3].append(s.name)
    return sorted(((v[0], v[1], v[2], v[3]) for v in out.values()), key=lambda x: (-x[1], x[0]))


def _duty(code: str) -> bool:
    from .guard_listing import on_duty

    return on_duty(code)


def phw_days(a: Analysis) -> list[int]:
    days: Counter = Counter()
    for s in a.listing.sites:
        for r in s.rows:
            for d, c in r.cells.items():
                if c == "PHW":
                    days[d] += 1
    return sorted(days)


OTHER_LEAVE = ("ABS", "UPL", "EL", "CL", "HL", "ML", "PL", "RL", "FOM", "TNG", "HD")


def other_leave(s: SiteSummary) -> int:
    return sum(s.codes[c] for c in OTHER_LEAVE)


class _Doc(FPDF):
    def __init__(self, footer: str) -> None:
        super().__init__(orientation="P", unit="mm", format="A4")
        self.footer_text = footer
        self.set_margins(12, 12, 12)
        self.set_auto_page_break(True, margin=14)
        fonts = None
        try:
            from ..documents.render_pdf import _fonts

            fonts = _fonts()
        except Exception:  # noqa: BLE001 - fonts are optional; Helvetica is used without them
            fonts = None
        if fonts:
            for style, path in zip(("", "B", "I", "BI"), fonts, strict=True):
                self.add_font("body", style, path)
            self.fam, self.uni = "body", True
        else:
            self.fam, self.uni = "helvetica", False
        self.set_creator("")
        self.set_producer("")

    def t(self, s: str) -> str:
        s = str(s)
        if self.uni:
            return s
        return s.replace("–", "-").replace("•", "-").encode("latin-1", "replace").decode("latin-1")

    def font(self, size: float, style: str = "", color: tuple[int, int, int] = INK) -> None:
        self.set_font(self.fam, style, size)
        self.set_text_color(*color)

    def footer(self) -> None:
        self.set_y(-10)
        self.font(7, "", MUTED)
        self.cell(0, 4, self.t(f"{self.footer_text}  •  {self.page_no()}/{{nb}}"), align="R")


def _header(pdf: _Doc, a: Analysis) -> None:
    period, _ = _month_label(a)
    pdf.set_fill_color(*DARK)
    pdf.rect(12, 12, 186, 27, style="F", round_corners=True, corner_radius=2.5)
    pdf.set_xy(12, 15)
    pdf.font(16, "B", WHITE)
    pdf.cell(186, 8, pdf.t(a.listing.company or "LAPORAN KEHADIRAN"), align="C")
    pdf.set_xy(12, 23.5)
    pdf.font(9.5, "", (214, 234, 238))
    pdf.cell(186, 5, pdf.t("LAPORAN KEHADIRAN PENGAWAL KESELAMATAN"), align="C")
    pdf.set_xy(12, 29.5)
    pdf.font(9, "B", (214, 234, 238))
    where = (
        f"{len(a.sites)} LOKASI ({a.listing.zone})" if a.listing.zone else f"{len(a.sites)} LOKASI"
    )
    pdf.cell(186, 5, pdf.t(f"{period} | {where}"), align="C")
    pdf.set_y(43)


def _tiles(pdf: _Doc, tiles: list[tuple[str, str, tuple[int, int, int]]]) -> None:
    w, h, gap = 60, 16.5, 3
    x0, y = 12, pdf.get_y()
    for i, (value, label, color) in enumerate(tiles):
        col, row = i % 3, i // 3
        x, yy = x0 + col * (w + gap), y + row * (h + gap)
        pdf.set_draw_color(*LINE)
        pdf.set_fill_color(*WHITE)
        pdf.rect(x, yy, w, h, style="DF", round_corners=True, corner_radius=1.5)
        pdf.set_fill_color(*color)
        pdf.rect(x, yy, w, 1.1, style="F")
        pdf.set_xy(x, yy + 2.6)
        pdf.font(14, "B", color if color != DARK else DARK)
        pdf.cell(w, 7, pdf.t(value), align="C")
        pdf.set_xy(x, yy + 10)
        pdf.font(7.5, "", MUTED)
        pdf.cell(w, 4, pdf.t(label), align="C")
    rows = (len(tiles) + 2) // 3
    pdf.set_y(y + rows * (h + gap) + 1)


def _section(pdf: _Doc, text: str) -> None:
    if pdf.get_y() > 262:
        pdf.add_page()
    pdf.ln(2)
    y = pdf.get_y()
    pdf.set_fill_color(*TEAL)
    pdf.rect(12, y + 0.5, 1.3, 5.5, style="F")
    pdf.set_xy(15.5, y)
    pdf.font(11, "B", DARK)
    pdf.cell(0, 6.5, pdf.t(text))
    pdf.ln(8)


def _table(
    pdf: _Doc,
    head: list[str],
    rows: list[list[str]],
    widths: list[float],
    *,
    align: list[str] | None = None,
    total: list[str] | None = None,
    warn: set[tuple[int, int]] | None = None,
    size: float = 8,
) -> None:
    align = align or ["L"] + ["C"] * (len(head) - 1)
    warn = warn or set()

    def head_row() -> None:
        pdf.set_fill_color(*DARK)
        pdf.font(size, "B", WHITE)
        for h, w, al in zip(head, widths, align, strict=True):
            pdf.cell(w, 7, pdf.t(h), border=0, align=al if al != "L" else "L", fill=True)
        pdf.ln()

    head_row()
    for i, r in enumerate(rows):
        lines = max(
            1,
            max(
                len(pdf.multi_cell(w - 2, 4.2, pdf.t(v), dry_run=True, output="LINES"))
                for v, w in zip(r, widths, strict=True)
            ),
        )
        h = max(6.4, lines * 4.2 + 2.2)
        if pdf.get_y() + h > 283:
            pdf.add_page()
            head_row()
        y = pdf.get_y()
        x = 12.0
        pdf.set_fill_color(*(ZEBRA if i % 2 else WHITE))
        pdf.rect(12, y, sum(widths), h, style="F")
        for j, (v, w, al) in enumerate(zip(r, widths, align, strict=True)):
            pdf.set_xy(x + 1, y + 1.1)
            bad = (i, j) in warn
            pdf.font(size, "B" if bad else "", RED if bad else INK)
            pdf.multi_cell(w - 2, 4.2, pdf.t(v), align=al)
            x += w
        pdf.set_draw_color(*LINE)
        pdf.line(12, y + h, 12 + sum(widths), y + h)
        pdf.set_y(y + h)
    if total:
        pdf.set_fill_color(*DARK)
        pdf.font(size, "B", WHITE)
        for v, w, al in zip(total, widths, align, strict=True):
            pdf.cell(w, 7, pdf.t(v), align=al, fill=True)
        pdf.ln()


def _remark(pdf: _Doc, title: str, body: str) -> None:
    if pdf.get_y() > 268:
        pdf.add_page()
    pdf.set_x(16)
    pdf.font(8.5, "B", DARK)
    pdf.cell(0, 5, pdf.t(title))
    pdf.ln(5)
    pdf.set_x(16)
    pdf.font(8.5, "", INK)
    pdf.multi_cell(178, 4.4, pdf.t(body), markdown=True)
    pdf.ln(1.5)


def _mm(a: Analysis) -> str:
    m = re.match(r"\d{2}-(\d{2})-\d{4}", a.listing.period or "")
    return m.group(1) if m else ""


LEAVE_SHOWN = ("MC", "AL", "ABS", "UPL", "EL", "CL", "HL", "ML", "PL", "RL", "FOM")


def leave_list(a: Analysis) -> list[list[str]]:
    """Each guard's leave or absence by kind, with the days (MC, AL, ABS, UPL...)."""
    out: list[list[str]] = []
    for s in a.listing.sites:
        seen: dict[tuple[str, str], list[Any]] = {}
        for r in s.rows:
            for d, c in sorted(r.cells.items()):
                if c in LEAVE_SHOWN:
                    e = seen.setdefault((r.staff_id, c), [r.name, set()])
                    e[1].add(d)
        for (sid, code), (name, days) in sorted(seen.items(), key=lambda x: (x[1][0], x[0][1])):
            out.append(
                [
                    s.name,
                    name.title(),
                    sid,
                    code,
                    str(len(days)),
                    ", ".join(f"{d:02d}" for d in sorted(days)),
                ]
            )
    return out


def render(a: Analysis) -> bytes:
    period, month = _month_label(a)
    zone = a.listing.zone or ""
    pdf = _Doc(
        "Dokumen dijana secara automatik daripada Attendance Listing Type 2 (JA) • "
        f"{a.listing.company} ({zone})"
    )
    pdf.alias_nb_pages()
    pdf.set_title(f"Laporan kehadiran pengawal {zone} {month}".strip())
    pdf.add_page()
    _header(pdf, a)

    reliefs = zone_reliefs(a)
    short = sum(s.short for s in a.sites)
    gaps = sum(len(s.gaps) for s in a.sites)
    cover = (a.actual / a.target * 100) if a.target else 0.0
    ded = sum(d.amount for d in a.deductions)
    pk_label = f"PK Penempatan (+{len(reliefs)} Relief)" if reliefs else "PK Penempatan"
    if a.listing.sst_pk is not None and a.listing.sst_pk != a.pk:
        pk_label += f" | SST {a.listing.sst_pk}"
    other = sum(other_leave(s) for s in a.sites)
    tiles = [
        (_n(a.pk), pk_label, DARK),
        (_n(a.target), "Man Hours Sasaran", TEAL),
        (_n(a.actual), "Jam Kerja Direkod", TEAL),
        (_n(a.count("MC")), "Medical Leave (MC - Hari)", ORANGE if a.count("MC") else DARK),
        (_n(a.count("AL")), "Annual Leave (AL - Hari)", ORANGE if a.count("AL") else DARK),
        (_n(other), "ABS / UPL / Cuti Lain (Hari)", ORANGE if other else DARK),
        (_n(a.count("PHW")), "PHW (Syif Cuti Umum)", DARK),
        (_n(sum(s.codes["OT"] for s in a.sites)), "Kod OT Tambahan Direkod", DARK),
        (
            f"{cover:.2f}%".replace(".00%", "%"),
            "Pencapaian Liputan Jam",
            TEAL if short == 0 else ORANGE,
        ),
        (_n(short), "Kekurangan Jam (Shortfall)", RED if short else TEAL),
        (_n(gaps), "Syif Tidak Diliputi Penuh", RED if gaps else TEAL),
    ]
    if a.deductions:
        tiles.append((f"RM{ded:,.2f}", "Potongan Clocking", ORANGE))
    _tiles(pdf, tiles)

    # ---- 01 the table by location
    _section(pdf, "01 | Jadual Kehadiran Mengikut Lokasi")
    head = [
        "Lokasi",
        "PK",
        "Sasaran (Jam)",
        "Aktual (Jam)",
        "Beza",
        "Syif Hadir",
        "MC",
        "AL",
        "ABS/Lain",
        "PHW",
    ]
    widths = [50, 10, 21, 21, 15, 17, 10, 10, 16, 12]
    if a.deductions:
        head.append("Potongan")
        widths = [44, 9, 19, 19, 14, 15, 9, 9, 15, 11, 22]
    rows, warn = [], set()
    for i, s in enumerate(a.sites):
        diff = s.actual - s.target
        row = [
            s.name,
            _n(s.pk),
            _n(s.target),
            _n(s.actual),
            "0" if abs(diff) < 0.005 else f"{diff:+,.0f}",
            _n(s.shifts),
            _n(s.codes["MC"]),
            _n(s.codes["AL"]),
            _n(other_leave(s)),
            _n(s.codes["PHW"]),
        ]
        if a.deductions:
            row.append(f"RM{sum(d.amount for d in s.deductions):,.2f}" if s.deductions else "-")
        if diff < -0.005:
            warn |= {(i, 3), (i, 4)}
        rows.append(row)
    total = [
        "JUMLAH KESELURUHAN",
        _n(a.pk),
        _n(a.target),
        _n(a.actual),
        "0" if abs(a.actual - a.target) < 0.005 else f"{a.actual - a.target:+,.0f}",
        _n(a.shifts),
        _n(a.count("MC")),
        _n(a.count("AL")),
        _n(other),
        _n(a.count("PHW")),
    ]
    if a.deductions:
        total.append(f"RM{ded:,.2f}")
    _table(pdf, head, rows, widths, total=total, warn=warn, align=["L"] + ["C"] * (len(head) - 1))

    # ---- 02 where it is short, and why
    _section(pdf, "02 | Analisis Kekurangan Jam & Punca")
    gap_rows = []
    mm = _mm(a)
    for s in a.sites:
        for g in s.gaps:
            cause = "; ".join(g.causes) or "Pengawal tetap tidak dikenal pasti"
            who = ", ".join(g.on_duty) or "Tiada"
            gap_rows.append(
                [
                    s.name,
                    f"{g.day:02d}/{mm}",
                    SHIFT_MS[g.shift].replace("Syif ", ""),
                    f"{g.got} / {g.want}",
                    _n(g.hours),
                    cause,
                    who,
                ]
            )
    if gap_rows:
        _table(
            pdf,
            ["Lokasi", "Tarikh", "Syif", "Hadir/Perlu", "Jam", "Punca", "Yang bertugas"],
            gap_rows,
            [34, 15, 14, 18, 11, 62, 32],
            align=["L", "C", "C", "C", "C", "L", "L"],
            size=7.5,
        )
    else:
        pdf.set_x(16)
        pdf.font(8.5, "", INK)
        pdf.multi_cell(
            178,
            4.4,
            pdf.t(
                "Tiada kekurangan: setiap syif di setiap lokasi diliputi pada kekuatan biasa "
                "sepanjang bulan."
            ),
        )

    # ---- 03 clocking deductions
    if a.deductions:
        _section(pdf, "03 | Potongan Pelanggaran Rondaan & Clocking")
        drow = []
        by_school = {d.school: s.name for s in a.sites for d in s.deductions}
        for d in a.deductions:
            drow.append(
                [
                    by_school.get(d.school, d.school),
                    d.guard,
                    d.date,
                    d.time,
                    str(d.points),
                    f"RM{d.amount:,.2f}",
                ]
            )
        _table(
            pdf,
            ["Lokasi", "Nama Pengawal", "Tarikh", "Masa", "Point", "Potongan"],
            drow,
            [48, 60, 22, 14, 14, 28],
            align=["L", "L", "C", "C", "C", "R"],
            total=[
                "JUMLAH",
                f"{len({d.guard for d in a.deductions})} pengawal",
                "",
                "",
                str(sum(d.points for d in a.deductions)),
                f"RM{ded:,.2f}",
            ],
            size=7.5,
        )

    # ---- who was away, and when
    leave_rows = leave_list(a)
    if leave_rows:
        _section(pdf, f"{'04' if a.deductions else '03'} | Rekod Cuti & Ketidakhadiran Pengawal")
        _table(
            pdf,
            ["Lokasi", "Nama Pengawal", "No. Staf", "Jenis", "Hari", "Tarikh"],
            leave_rows,
            [42, 52, 22, 16, 12, 42],
            align=["L", "L", "C", "C", "C", "L"],
            size=7.5,
        )

    # ---- remarks, as the Batu Pahat report
    pdf.ln(3)
    if pdf.get_y() > 240:
        pdf.add_page()
    pdf.set_x(12)
    pdf.font(11, "B", DARK)
    pdf.cell(186, 7, pdf.t(f"CATATAN TAMBAHAN (ADDITIONAL REMARKS) – {month}"), align="C")
    pdf.ln(9)
    day = sum(s.usual["day"] for s in a.sites)
    night = sum(s.usual["night"] for s in a.sites)
    _remark(
        pdf,
        f"PENUGASAN HARIAN (ISNIN – AHAD / {a.listing.days} HARI)",
        f"**{day} Pengawal Syif Siang** (08:00 – 19:59) + **{night} Pengawal Syif Malam** (20:00 – "
        "07:59) = "
        f"**{day + night} Pengawal Keselamatan** bertugas setiap hari merangkumi {len(a.sites)} "
        "lokasi.",
    )
    ph = phw_days(a)
    _remark(
        pdf,
        "CUTI UMUM (PHW)",
        (
            f"**{a.count('PHW')} syif PHW** direkodkan pada {', '.join(f'{d:02d}' for d in ph)} "
            f"{month.title()} "
            "(pengawal bertugas pada hari cuti umum)."
            if ph
            else "Tiada syif PHW direkodkan."
        ),
    )
    leave_bits = [
        f"{a.count(c)} hari {CODE_TEXT.get(c, c)}"
        for c in ("MC", "AL", "ABS", "UPL", "EL", "CL")
        if a.count(c)
    ]
    relief_bits = [
        f"**{n.title()}** ({k} syif / {_n(h)} jam; {len(sites)} lokasi)"
        for n, k, h, sites in reliefs[:10]
    ]
    _remark(
        pdf,
        "PENGAWAL GANTIAN (RELIEF) & REKOD CUTI",
        (f"Direkodkan: {', '.join(leave_bits)}. " if leave_bits else "Tiada cuti direkodkan. ")
        + (
            f"Syif yang ditinggalkan diganti oleh {len(reliefs)} pengawal relief: "
            f"{', '.join(relief_bits)}" + (" dan lain-lain." if len(reliefs) > 10 else ".")
            if reliefs
            else "Tiada pengawal relief direkodkan."
        ),
    )
    if short or gaps:
        parts = []
        for s in a.sites:
            for g in s.gaps:
                why = "; ".join(g.causes) or "pengawal tetap tidak dikenal pasti"
                parts.append(
                    f"**{s.name}**, {g.day:02d} {month.title()} ({SHIFT_MS[g.shift].lower()}): "
                    f"{g.got} daripada "
                    f"{g.want} pengawal bertugas, {_n(g.hours)} jam tidak diliputi. Punca: {why}."
                )
        _remark(
            pdf,
            "KEKURANGAN JAM & PUNCA",
            " ".join(parts) or f"Kekurangan {_n(short)} jam berbanding sasaran.",
        )
    _remark(
        pdf,
        "CATATAN PENGEBILAN (BILLING REMARK)",
        f"Jumlah jam kerja direkod **{_n(a.actual)} jam** ({_n(a.shifts)} syif) berbanding sasaran "
        f"**{_n(a.target)} jam** "
        f"({cover:.2f}%)."
        + (f" PK mengikut SST: {a.listing.sst_pk}." if a.listing.sst_pk is not None else "")
        + (
            f" Kekurangan **{_n(short)} jam** perlu diselaraskan dalam pengebilan atau disokong "
            "dengan rekod gantian."
            if short
            else " Liputan penuh; pengebilan mengikut jam sasaran."
        ),
    )
    if a.checks:
        _remark(
            pdf,
            "SEMAKAN DATA (PERLU DISAHKAN)",
            " ".join(f"({i}) {c}" for i, c in enumerate(a.checks, 1)),
        )
    return bytes(pdf.output())


def summary_text(a: Analysis) -> str:
    """A short text for the chat: the headline figures, each shortfall with its cause, checks."""
    period, month = _month_label(a)
    short = sum(s.short for s in a.sites)
    cover = (a.actual / a.target * 100) if a.target else 0.0
    lines = [
        f"{a.listing.company} | {a.listing.zone} | {period}",
        f"Sites {len(a.sites)}, PK {a.pk} (SST {a.listing.sst_pk}), target {_n(a.target)} h, "
        "recorded "
        f"{_n(a.actual)} h, coverage {cover:.2f}%, short {_n(short)} h.",
        f"MC {a.count('MC')}, AL {a.count('AL')}, UPL {a.count('UPL')}, ABS {a.count('ABS')}, PHW "
        "shifts "
        f"{a.count('PHW')}, OT codes {sum(s.codes['OT'] for s in a.sites)}.",
    ]
    for s in a.sites:
        if s.short or s.gaps:
            lines.append(
                f"- {s.name}: target {_n(s.target)} h, recorded {_n(s.actual)} h, short "
                f"{_n(s.short)} h."
            )
            for g in s.gaps:
                lines.append(
                    f"  - {g.day:02d} {month.title()}, {g.shift} shift: {g.got} of {g.want} on "
                    "duty "
                    f"({', '.join(g.on_duty) or 'nobody'}); {_n(g.hours)} h uncovered. Cause: "
                    f"{'; '.join(g.causes) or 'not identified'}."
                )
    if a.deductions:
        lines.append(
            f"Clocking deductions: {len(a.deductions)} rows, "
            f"{len({d.guard for d in a.deductions})} guards, "
            f"RM{sum(d.amount for d in a.deductions):,.2f}."
        )
    if a.checks:
        lines.append("Checks to confirm:")
        lines.extend(f"- {c}" for c in a.checks)
    return "\n".join(lines)

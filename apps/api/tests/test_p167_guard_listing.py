"""P167 (Fitri, 2 Dec 2026): the monthly guard attendance report from JA's "Attendance Listing Type
2" PDF and the clocking deductions PDF, counted by code: each code on its day, the shortfall
traced to its day, shift and guard, printed totals checked, and the ZON BATU PAHAT style PDF.
The PDFs here are synthetic, drawn with the same layout as JA's (no real guard data)."""

from fpdf import FPDF
from sqlalchemy import select

from agentic.agents import guard_listing as gl
from agentic.agents.guard_report_pdf import render, summary_text

X0, STEP = 138.0, 21.6  # day 1's column and the column step, in points


def _listing_pdf(sites: list[dict], *, sst: int, days: int = 10) -> bytes:
    """A small 'Attendance Listing Type 2' in JA's layout (landscape A4, points)."""
    pdf = FPDF(orientation="L", unit="pt", format="A4")
    pdf.set_auto_page_break(False)
    pdf.add_page()
    pdf.set_font("helvetica", "", 8)

    def at(x: float, y: float, s: str) -> None:
        pdf.text(x, y, s)

    at(30, 20, "ARROW TEST SECURITY SDN BHD/PKK ZON UJIAN 1")
    at(30, 34, "TYPE 2 - GUARD ATTENDENCE LISTING: ALL")
    at(30, 48, "SALARY PAYMENT REPORT: 11/2026")
    at(30, 62, f"BIL PK MENGIKUT SST: {sst} PK")
    at(12, 76, f"Attendance Listing Type 2 01-11-2026 - {days:02d}-11-2026")
    y = 112.0
    at(46, y, "Name")
    at(96, y, "ID")
    for d in range(1, days + 1):
        at(X0 + 2 + STEP * (d - 1), y, str(d))
    tx = X0 + STEP * days + 20
    at(tx, y, "Total")
    at(tx + 26, y, "PR")
    y += 30
    for site in sites:
        at(12, y, f"{site['name']} - (Total Head count - {site['headcount']})")
        y += 14
        for shift in ("day", "night"):
            at(
                12,
                y,
                "DAY SHIFT 8AM-8PM (08:00 - 19:59)"
                if shift == "day"
                else "NIGHT SHIFT 8PM-8AM (20:00 - 07:59)",
            )
            y += 14
            for no, (name, sid, cells) in enumerate(site[shift], 1):
                at(10, y, str(no))
                at(19, y, name)
                at(88, y, sid)
                total = 0.0
                for d, code in cells.items():
                    at(X0 + STEP * (d - 1), y, code)
                    total += gl.cell_hours(code)
                at(tx, y, f"{total:.2f}")
                at(tx + 22, y, "0.00")
                y += 14
        at(tx - 26, y, f"Total : {site['total']:.2f}")
        y += 14
        at(tx - 60, y, f"Total Man hour : {site['target']:.2f}")
        y += 24
    return bytes(pdf.output())


def _deduction_pdf(
    rows: list[tuple[str, str, str, str, int, float]], printed: tuple[int, float]
) -> bytes:
    pdf = FPDF(unit="pt", format="A4")
    pdf.add_page()
    pdf.set_font("helvetica", "", 9)
    pdf.text(71, 70, "ZON : PADANG TERAP ZON 2")
    pdf.text(71, 82, f"SEKOLAH/ISNTITUT : {rows[0][0]}")
    pdf.text(195, 110, "TOLAKAN BAGI PELANGGARAN RONDAAN DAN CLOCKING")
    y = 150.0
    for i, (_school, name, date, time, pts, rm) in enumerate(rows, 1):
        pdf.text(59, y, f"{i} {name}")
        pdf.text(260, y, date)
        pdf.text(330, y, time)
        pdf.text(390, y, f"{pts} (1 2 3 4)")
        pdf.text(470, y, f"RM {rm:.2f}")
        y += 20
    pdf.text(196, y, f"JUMLAH : {printed[0]:02d} POINT RM {printed[1]:.2f}")
    return bytes(pdf.output())


TWELVE = {d: "12" for d in range(1, 11)}


def _sites() -> list[dict]:
    a_night = dict(TWELVE)
    a_night[7] = "MC"  # Amin is on MC on the 7th and nobody stands in: 12 hours short
    b_day = dict(TWELVE)
    b_day[3] = "AL"  # Bakar's AL on the 3rd is covered by a relief guard
    return [
        {
            "name": "SK SERI UJIAN",
            "headcount": 2,
            "total": 228.0,
            "target": 240.0,
            "day": [("BAKAR BIN ALI", "PS000101", b_day), ("RELIEF SATU", "PS000900", {3: "12"})],
            "night": [("AMIN BIN ABU", "PS000102", a_night)],
        },
        {
            "name": "SK DUA",
            "headcount": 2,
            "total": 240.0,
            "target": 240.0,
            "day": [("CHONG AH KOW", "PS000201", dict(TWELVE))],
            "night": [("DOLAH BIN DAUD", "PS000202", dict(TWELVE))],
        },
    ]


def test_the_listing_is_read_by_position_and_the_shortfall_traced():
    listing = gl.parse_listing(_listing_pdf(_sites(), sst=4))
    assert (listing.company, listing.zone, listing.month, listing.sst_pk, listing.days) == (
        "ARROW TEST SECURITY SDN BHD",
        "PKK ZON UJIAN 1",
        "11/2026",
        4,
        10,
    )
    one = listing.sites[0]
    assert (one.name, one.headcount, one.total, one.target) == ("SK SERI UJIAN", 2, 228.0, 240.0)
    relief = next(r for r in one.rows if r.staff_id == "PS000900")
    assert relief.cells == {3: "12"}  # a single code still lands on its own day
    a = gl.analyse(listing)
    s = a.sites[0]
    assert (s.short, s.codes["MC"], s.codes["AL"]) == (12.0, 1, 1)
    assert len(s.gaps) == 1
    g = s.gaps[0]
    assert (g.day, g.shift, g.got, g.want, g.hours) == (7, "night", 0, 1, 12.0)
    assert g.causes == ["AMIN BIN ABU (PS000102): cuti sakit (MC), tiada pengganti"]
    assert a.sites[1].gaps == [] and a.checks == []
    assert (a.target, a.actual) == (480.0, 468.0)


def test_deductions_match_their_school_and_a_wrong_printed_total_is_flagged():
    listing = gl.parse_listing(_listing_pdf(_sites(), sst=4))
    rows, totals = gl.parse_deduction_file(
        _deduction_pdf(
            [
                ("SEKOLAH KEBANGSAAN SRI UJIAN", "AMIN BIN ABU", "05/11/2026", "0200", 2, 10.0),
                ("SEKOLAH KEBANGSAAN SRI UJIAN", "BAKAR BIN ALI", "06/11/2026", "0200", 2, 10.0),
            ],
            printed=(8, 40.0),
        )
    )
    assert [(d.guard, d.points, d.amount) for d in rows] == [
        ("Amin Bin Abu", 2, 10.0),
        ("Bakar Bin Ali", 2, 10.0),
    ]
    a = gl.analyse(listing, rows, totals)
    assert sum(d.amount for d in a.sites[0].deductions) == 20.0  # "Sri" is "Seri"
    assert any("JUMLAH tercetak 8 point / RM40.00" in c for c in a.checks)
    pdf = render(a)
    assert pdf[:4] == b"%PDF" and len(pdf) > 5000
    text = summary_text(a)
    assert "07 November 2026, night shift: 0 of 1 on duty" in text
    assert "AMIN BIN ABU (PS000102): cuti sakit (MC), tiada pengganti" in text


def test_a_file_that_is_not_a_listing_is_refused():
    pdf = FPDF()
    pdf.add_page()
    pdf.set_font("helvetica", "", 12)
    pdf.text(20, 20, "Minutes of the meeting")
    try:
        gl.parse_listing(bytes(pdf.output()))
    except gl.ListingError:
        pass
    else:
        raise AssertionError("not a listing")


async def test_the_tool_saves_the_report_from_the_attached_files(client, monkeypatch):
    from agentic.agents import guard_report_tools as tool
    from agentic.core.db import SessionLocal
    from agentic.documents import service
    from agentic.models import DocFile

    from .test_agents import office
    from .test_microsoft import make_agent, user_id

    o = await office(client)
    _owner, ws = await user_id("owner@example.com")
    agent = await make_agent(o, ws, None)
    listing_pdf = _listing_pdf(_sites(), sst=4)
    async with SessionLocal() as db:
        f = await service.create_file(
            db,
            workspace_id=ws,
            name="AttendanceType2_UJIAN.pdf",
            data=listing_pdf,
            created_by="test",
            status="ready",
        )
        await db.commit()
        fid = f.id

    async def own_file(ctx, file_id):
        return await ctx.db.get(DocFile, file_id)

    monkeypatch.setattr(tool, "_file", own_file)

    class Ws:
        id = ws

    class Ctx:
        workspace, task = Ws(), None

    async with SessionLocal() as db:
        ctx = Ctx()
        ctx.db, ctx.agent = db, agent
        out = await tool._report(ctx, {"file_ids": [fid]})
    assert out.startswith("Saved [") and "/api/files/" in out, out
    assert "SK SERI UJIAN: target 240 h, recorded 228 h, short 12 h." in out
    async with SessionLocal() as db:
        made = (
            await db.scalars(select(DocFile).where(DocFile.name.like("Laporan Kehadiran%")))
        ).one()
        assert made.name == "Laporan Kehadiran PKK ZON UJIAN 1 11-2026.pdf"

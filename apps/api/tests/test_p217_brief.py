"""P217: a long Prima answer in short (agentic/prima/brief.py). The AI used to see the first
15,000 letters of a page: three of 291 people. Now it knows how many rows there are, and what it
asks about them is worked out over all of them."""

from types import SimpleNamespace

import pytest

from agentic.agents import compress
from agentic.agents.tools import TOOLS
from agentic.prima import client as prima
from agentic.prima.brief import ROOM, NoSuch, brief

COMPANIES = ["Maju Security Sdn Bhd", "Lain Guard Sdn Bhd", "Eagle Test Sdn Bhd"]
STATUS = ["in", "in", "in", "off", "left"]


def staff(n: int = 291) -> dict:
    """The shape of Prima's attendance sheet: a row a person, with 31 days inside it."""
    return {
        "month": "2026-12",
        "viewOnly": True,
        "rows": [
            {
                "userId": f"u-{i:03}",
                "person": {"name": f"Orang {i:03} bin Ujian", "company": COMPANIES[i % 3]},
                "status": STATUS[i % 5],
                "late": i % 7 == 0,
                "base": "HQ" if i % 2 else None,
                "since": f"2026-{1 + i % 12:02}-01",
                "days": [{"date": f"2026-12-{d:02}", "in": "08:59"} for d in range(1, 32)],
                "totals": {"absent": i % 4, "pay": 1000.5},
                "role": "guard",
                "note": None,
            }
            for i in range(1, n + 1)
        ],
    }


def test_the_first_look_says_how_many_there_really_are():
    out = brief(staff())
    assert len(out) < 4_500  # the page itself: over 300,000
    assert out.startswith('{"month":"2026-12","viewOnly":true,"rows":"<291 rows>"}')
    assert "\nrows: 291 rows\n" in out
    assert "status: in 175, off 58, left 58" in out and "late: false 250, true 41" in out
    assert "role=guard" in out and out.count("guard") == 1  # said once, not 291 times
    assert "note" not in out.split("[Short form")[0]  # empty in every row
    assert "1,u-001,Orang 001 bin Ujian,Lain Guard Sdn Bhd,in,false,HQ" in out
    assert "<31 rows>" in out  # the days are there to open, not poured out
    assert "… 266 more rows: start=26" in out
    assert "count_by" in out  # and how to ask about all of them


def test_a_short_answer_is_sent_as_it_is():
    small = {"rows": [], "rule": {"id": "L1", "days": 14}}
    assert brief(small) == '{"rows":[],"rule":{"id":"L1","days":14}}'
    # A list that fits is there to its last row, and nothing says it was shortened.
    out = brief({"rows": staff(40)["rows"]}, fields="userId,status")
    assert "40,u-040,in" in out and "more rows" not in out


def test_counting_looks_at_every_row():
    assert brief(staff(), count_by="status") == (
        "rows: 291 rows; by status, 3 different\nstatus,rows\nin,175\nleft,58\noff,58\nALL,291"
    )
    # Two fields, only some of the rows, and a number added up.
    out = brief(staff(), search="late=true", count_by="company", fields="pay, name")
    assert "41 match 'late=true'" in out
    head, *lines, last = out.split("\n")[1:]
    assert head == "person.company,rows,total totals.pay"  # a name is not added up
    assert sum(int(x.split(",")[1]) for x in lines) == 41
    assert last == "ALL,41,41020.50"
    # A field that holds a list counts each value in it.
    rows = [{"id": i, "teams": ["a", "b"] if i % 2 else ["a"]} for i in range(10)]
    assert brief(rows, count_by="teams").split("\n")[1:] == ["teams,rows", "a,10", "b,5", "ALL,10"]


@pytest.mark.parametrize(
    ("search", "found"),
    [
        ("orang 017", 1),  # words, in any order, at the start of a word
        ("017 ORANG", 1),
        ("rang 017", 0),
        ("status=off", 58),
        ("status = OFF", 58),
        ("status: off", 58),
        ("status!=in", 116),
        ("company=eagle", 97),  # no company is exactly that: the one that has it in it
        ("absent>=3", 73),
        ("totals.absent<1", 72),
        ("since<2026-03-01", 49),  # dates as text
        ("late=true and status=in", 25),
        ("late=true, status=in, eagle", 9),
        ("base=none", 145),
        ("date=2026-12-31", 0),  # `date` is inside the days, not a field of the row
    ],
)
def test_a_search_looks_at_every_row(search, found):
    page = staff()
    if search.startswith("date="):
        with pytest.raises(NoSuch, match="no field 'date'"):
            brief(page, search=search)
        return
    out = brief(page, search=search, count_by="role")
    if found:
        assert f"rows: 291 rows, {found} match" in out and out.endswith(f"ALL,{found}")
    else:
        assert out == f"rows: 291 rows, 0 match {search!r}"


def test_one_row_in_full():
    by_number = brief(staff(), part="rows.17")
    assert '"name":"Orang 017 bin Ujian"' in by_number and "2026-12-31" in by_number
    # The only one a search finds is opened too, days and all.
    found = brief(staff(), search="orang 017")
    assert found.startswith("rows: 291 rows, 1 match 'orang 017'\nrow 17: {")
    assert "rows.17.days: 31 rows" in found and "31,2026-12-31" in found
    assert brief(staff(), part="rows.17.status") == "in"
    assert brief(staff(), part="rows.17.days").endswith('{"date":"2026-12-31","in":"08:59"}]')


def test_the_rows_after_the_first():
    out = brief(staff(), start=280)
    assert "\n280,u-280," in out and "\n291,u-291," in out and "\n279," not in out
    assert "none from row 400 on" in brief(staff(), start=400)
    out = brief(staff(), search="status=off", start=200, fields="userId")
    assert "\n203,u-203" in out and "\n198," not in out


def test_the_other_lists_are_named_and_can_be_opened():
    page = {
        **staff(),
        "regions": [{"id": "n", "name": "North"}, {"id": "s", "name": "South"}],
        "choices": [{"id": f"c{i}", "label": f"Choice number {i}"} for i in range(200)],
        "rule": {"text": "x" * 5_000, "days": 14},
        "papers": {f"K{i}": ["one paper", "another paper"] * 12 for i in range(20)},
    }
    out = brief(page)
    assert "rows: 291 rows" in out and "choices: 200 rows; fields: id, label" in out
    assert "regions: 2 rows\n#,id,name\n1,n,North\n2,s,South" in out
    assert "<5000 letters>" in out and "<24 values>" in out and len(out) < ROOM
    assert brief(page, part="rule.days") == "14"
    assert brief(page, part="papers.K3").startswith('["one paper"')
    letters = brief(page, part="rule.text", start=4_991)
    assert letters == "x" * 10
    # Asked without saying which list: the one that has the field.
    assert "choices: 200 rows, 1 match" in brief(page, search="label=choice number 150")
    # Fields of the answer itself, not of a list in it.
    assert brief(page, fields="month,rule").startswith('{"month":"2026-12","rule":{')


def test_what_is_not_there_is_said():
    with pytest.raises(NoSuch, match="no field 'colour'. Fields here: userId, person.name"):
        brief(staff(), count_by="colour")
    with pytest.raises(NoSuch, match="Parts here: month, viewOnly, rows"):
        brief(staff(), part="people")
    with pytest.raises(NoSuch, match="rows 1 to 291"):
        brief(staff(), part="rows.500")
    with pytest.raises(NoSuch, match="no list in this answer"):
        brief({"ok": True}, search="siti")


def test_a_long_text_comes_in_pieces():
    out = brief("word " * 4_000)
    assert (
        out.startswith("word word") and "[letters 1 to 9000 of 20000; the rest: start=9001]" in out
    )
    assert brief("word " * 4_000, start=18_001) == "word " * 400


async def test_through_the_tool(monkeypatch):
    asked: list[dict] = []
    answers: dict[str, prima.Answer] = {}

    async def call(db, **kw):
        asked.append(kw)
        return answers[kw["path"]]

    def answer(path: str, value: object, status: int = 200) -> None:
        import json

        answers[path] = prima.Answer(status, "application/json", json.dumps(value).encode())

    monkeypatch.setattr(prima, "call", call)
    monkeypatch.setattr(prima, "enabled", lambda ws=None: True)
    ctx = SimpleNamespace(
        db=None,
        person="us_1",
        task=None,
        workspace=SimpleNamespace(id="ws_1"),
        agent=SimpleNamespace(name="Chief of Staff"),
    )
    answer("api/staff-attendance", staff())
    read = TOOLS["prima_read"].handler
    out = await read(ctx, {"path": "api/staff-attendance", "query": {"month": "2026-12"}})
    assert out.startswith("Prima GET api/staff-attendance (200):\n{") and "rows: 291 rows" in out
    assert asked[-1]["query"] == "month=2026-12"
    # Sent to the model as it is, never shortened a second time.
    assert compress.prepare(out * 5, tool="prima_read", query="who is late", message_id=1) == {}
    # What is asked about the rows stays here: Prima only ever gets its own query.
    out = await read(
        ctx, {"path": "staff-attendance", "count_by": ["status"], "search": "late=true"}
    )
    assert "41 match" in out and out.endswith("ALL,41") and asked[-1]["query"] == ""
    out = await read(ctx, {"path": "staff-attendance", "fields": "colour"})
    assert out.startswith("Error: Prima answered, but there is no field 'colour'")
    assert (await read(ctx, {"path": "staff-attendance", "start": "x"})).startswith("Error: start")
    answers["api/letter.pdf"] = prima.Answer(200, "application/pdf", b"%PDF-1.7 \xff\xfe")
    assert "a file, application/pdf" in await read(ctx, {"path": "api/letter.pdf"})
    # What Prima answers to a record: enough to see it was saved.
    answer("api/claims", {"claim": {"id": "cl-9", "status": "waiting"}, **staff()})
    record = TOOLS["prima_record"].handler
    out = await record(ctx, {"path": "api/claims", "body": {"amount": 12}, "why": "taxi"})
    assert '"id":"cl-9"' in out and len(out) < 4_500
    answer("api/leave", {"message": "Only HR runs payroll."}, 403)
    out = await read(ctx, {"path": "api/leave"})
    assert out == 'Error: Prima refused (403): {"message":"Only HR runs payroll."}'

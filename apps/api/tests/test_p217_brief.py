"""P217: a long Prima answer in short (agentic/prima/brief.py). The AI used to see the first
15,000 letters of a page: three of 291 people. Now it knows how many rows there are, and what it
asks about them is worked out over all of them."""

import json
import re
from types import SimpleNamespace

import pytest

from agentic.agents import compress
from agentic.agents.tools import TOOLS
from agentic.prima import client as prima
from agentic.prima import routes
from agentic.prima.adopt import CENTRAL_NAMES
from agentic.prima.brief import ROOM, NoSuch, brief

COMPANIES = ["Maju Security Sdn Bhd", "Lain Guard Sdn Bhd", "Eagle Test Sdn Bhd"]
STATUS = ["in", "in", "in", "off", "left"]


async def _named(ctx) -> dict[str, str]:
    """What the office calls Prima's companies."""
    return {"co-eagle-999": "Eagle 999 Sdn Bhd", "merdeka": "Merdeka Network Sdn Bhd"}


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
    assert "status: in 175, off 58, left 58" in out
    assert "late: false 250 (in 150; off 50; left 50), true 41 (in 25; left 8; off 8)" in out
    assert "role=guard" in out and out.count("guard") == 1  # said once, not 291 times
    assert out.count("note") == 1 and "\nnever filled in: note\n" in out
    assert "1,u-001,Orang 001 bin Ujian,Lain Guard Sdn Bhd,in,false,HQ" in out
    assert "<31 rows>" in out  # the days are there to open, not poured out
    assert "… 266 more rows: start=26" in out
    assert "count_by" in out  # and how to ask about all of them


def test_the_first_look_names_the_biggest_groups():
    """Live, 25 Dec 2026: "the five companies with the most office staff" was counted by eye in
    the first 25 rows of 244 (PWVSB 23; it has 53)."""
    size = [53, 51, 7, 6, 5, *[4] * 7, *[3] * 12, *[2] * 14]
    names = ["PWVSB (pwvsb)", "Goodwill (goodwill)", *(f"Firma {i} (co-f{i})" for i in range(36))]
    of = [c for c, n in zip(names, size, strict=False) for _ in range(n)]
    rows = [
        {
            "id": f"u-{i:03}",
            "name": f"Orang {i:03}",
            "companyIds": [c] if i % 40 else [],
            "since": f"2026-{1 + i % 12:02}-{1 + i % 5:02}",
            "phone": f"01{i % 30}",
        }
        for i, c in enumerate(of, 1)
    ]
    out = brief({"people": rows})
    many = next(x for x in out.split("\n") if x.startswith("how many: "))
    assert many.startswith("how many: companyIds (the most of 38): PWVSB 52, Goodwill 50, Firma 0 ")
    assert "none 5" in many  # who has no company, said too
    assert "since" not in many and "phone" not in many and "name" not in many  # dates, numbers
    assert "companyIds,rows\nPWVSB (pwvsb),52\n" in brief({"people": rows}, count_by="companyIds")


def test_what_is_never_filled_in_is_said_not_shown():
    """Live, 25 Dec 2026: 625 papers without a number, stage or date went out as 625 empty rows,
    and the answer was "no foreign worker papers need action"."""
    none = {"number": None, "stage": None, "daysLeft": None}
    rows = [{"paper": "PASSPORT", **none} for _ in range(625)]
    for asked, what in (
        ({"search": "stage!=completed", "fields": "number,daysLeft"}, "number, daysLeft"),
        ({"search": "stage=due", "count_by": "paper"}, "stage"),
        ({"search": "daysLeft<=30", "fields": "paper"}, "daysLeft"),
    ):
        with pytest.raises(NoSuch, match=rf"^{what}: not filled in for any of the 625 rows, so"):
            brief({"items": rows}, **asked)
    # Another list on the page has it: that one answers.
    page = {
        "items": rows,
        "longMc": [{"name": "Ali", "daysLeft": 3}, {"name": "Abu", "daysLeft": 90}],
    }
    assert "Ali" in brief(page, search="daysLeft<=30")
    # A flag that nobody has is a "no", not something unknown.
    flags = [{"name": f"Orang {i}", "escalatedTo": None} for i in range(20)]
    assert "0 match" in brief({"rows": flags}, search="escalatedTo=boss")
    for i in (4, 300):
        rows[i]["daysLeft"] = i
    out = brief({"items": rows}, fields="number,daysLeft", sort="daysLeft")
    assert (
        "623 of these rows have nothing in these fields; the others:\n#,daysLeft\n5,4\n301,300"
        in out
    )
    assert "\nnever filled in: number\n" in out and len(out) < 300


def test_a_field_with_the_name_of_its_list_in_front():
    page = {
        "licences": [{"type": "KDN" if i % 3 else "MOF", "status": "DUE"} for i in range(30)],
        "alignment": {"feeds": [{"state": "ok"}, {"state": "late"}]},
    }
    assert "KDN,20" in brief(page, count_by="licences.type")
    assert "KDN,20" in brief(page, count_by="licences.type", search="licences.status=due")
    assert "late,1" in brief(page, count_by="alignment.feeds.state")
    assert "late,1" in brief(page, count_by="feeds.state")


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
    # Beside how the rows divide by their status; a name is not added up.
    assert head == "person.company,rows,status,total totals.pay"
    assert sum(int(x.split(",")[1]) for x in lines) == 41
    assert last == "ALL,41,in 25; left 8; off 8,41020.50"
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
        assert f"rows: 291 rows, {found} match" in out and f"\nALL,{found}" in out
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

    monkeypatch.setattr("agentic.agents.prima_tools._companies", _named)
    monkeypatch.setattr(prima, "call", call)
    monkeypatch.setattr(prima, "enabled", lambda ws=None: True)
    ctx = SimpleNamespace(
        db=None,
        person="us_1",
        task=None,
        workspace=OFFICE,
        agent=SimpleNamespace(name="Chief of Staff"),
    )
    answer("api/staff-attendance", staff())
    read = TOOLS["prima_read"].handler
    out = await read(ctx, {"path": "api/staff-attendance", "query": {"month": "2026-12"}})
    assert out.startswith("Prima GET api/staff-attendance (200; a whole month of every office")
    assert "):\n{" in out and "rows: 291 rows" in out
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
    clinic = {"kind": "MEDICAL", "date": "2026-12-20", "amount": 12, "walletIds": ["doc-1"]}
    out = await record(ctx, {"path": "api/claims", "body": clinic, "why": "clinic"})
    assert '"id":"cl-9"' in out and len(out) < 4_500
    answer("api/leave", {"message": "Only HR runs payroll."}, 403)
    out = await read(ctx, {"path": "api/leave"})
    assert out == 'Error: Prima refused (403): {"message":"Only HR runs payroll."}'


def test_what_the_first_look_says_first():
    """Live, 25 Dec 2026: "in 1, out 1, not in 289" stood behind ten fields of ids and times."""
    rows = [
        {"userId": f"u-{i}", "name": f"Orang {i}", "company": COMPANIES[i % 3], "status": "not_in"}
        for i in range(289)
    ]
    for i, status in enumerate(("in", "out")):
        clock = {"id": f"sc-{i}", "at": f"2026-12-25T0{i}:00", "photo": "9" * 200, "mode": "login"}
        rows.append({**rows[i], "clock": clock, "status": status})
    out = brief({"date": "2026-12-25", "rows": rows})
    many = next(x for x in out.split("\n") if x.startswith("how many: "))
    assert "status: not_in 289, in 1, out 1" in many and "clock.id" not in many
    # what few have comes after, each with how those rows stand
    assert many.endswith("clock.mode: none 289 (not_in 289), login 2 (in 1; out 1)")
    head = next(x for x in out.split("\n") if x.startswith("#,"))
    assert head == "#,userId,name,company,status"
    assert "more fields: clock.id, clock.at, clock.photo, clock.mode" in out
    # A count says how the rows divide: the 291 are not all signed in.
    out = brief({"rows": rows}, count_by="company")
    assert out.split("\n")[1:3] == [
        "company,rows,status",
        "Maju Security Sdn Bhd,98,not_in 97; in 1",
    ]
    assert out.endswith("ALL,291,not_in 289; in 1; out 1")
    # Every line says it, also where all are the same: 6 people of a company, none of them in,
    # were 6 signed in to a small model.
    assert brief({"rows": rows[:6]}, count_by="company").split("\n") == [
        "rows: 6 rows; by company, 3 different",
        "company,rows,status",
        "Eagle Test Sdn Bhd,2,not_in 2",
        "Lain Guard Sdn Bhd,2,not_in 2",
        "Maju Security Sdn Bhd,2,not_in 2",
        "ALL,6,not_in 6",
    ]


def test_the_most_the_latest_and_the_nearest():
    """Live, 25 Dec 2026: "which three departments have the most overdue work" was read off a list
    of 194 people beside the departments, and licences were counted by eye, one too many."""
    rows = [
        {
            "id": f"cl-{i}",
            "amount": f"RM {1000 + i * 37 % 911}.50",
            "due": f"2027-{1 + i % 12:02}-09",
        }
        for i in range(60)
    ]
    rows[7]["due"] = None
    out = brief({"rows": rows}, sort="-amount", fields="id,amount").split("\n")
    assert out[1] == "#,id,amount" and out[2].endswith("RM 1902.50")
    assert "RM 1000.50" in brief({"rows": rows}, sort="amount", fields="amount").split("\n")[2]
    behind = [{"n": n, "why": [f"{n} tasks overdue", "low"][: 1 + n % 2]} for n in (3, 17, 9)]
    out = brief({"rows": [*behind, {"n": 0, "why": ["low"]}]}, sort="-why", fields="why")
    assert [x.split(",")[1][:2] for x in out.split("\n")[2:]] == ["17", "9 ", "3 ", "lo"]
    first = brief({"rows": rows}, sort="due", fields="id,due").split("\n")
    assert first[2].endswith("2027-01-09") and first[-1] == "8,cl-7,"  # without a date: last
    assert brief({"rows": rows}, sort="due desc", fields="due").split("\n")[2].endswith("-12-09")
    # A long list in order: no row number to go on from, the next ones by their place.
    long = brief({"rows": staff()["rows"]}, sort="-userId")
    assert "\n291,u-291," in long and "more rows: start" not in long
    assert "\n281,u-281," in brief({"rows": staff()["rows"]}, sort="-userId", start=11)
    # The list that has every field asked for, not the biggest one that has some of them.
    page = {
        "talk": [
            {"name": f"Orang {i}", "department": f"D{i % 3}", "reasons": "x" * 90}
            for i in range(90)
        ],
        "departments": [{"department": f"D{i}", "overdue": i * 10} for i in range(4)],
    }
    out = brief(page, count_by="department", fields="overdue")
    assert out.split("\n")[1:3] == ["department,rows,total overdue", "D3,1,30"]  # biggest first
    assert brief(page, fields="department,overdue", sort="-overdue").split("\n")[2] == "4,D3,30"
    # Rows shown with a few fields say how many there are of each: nobody counts by eye.
    out = brief(staff(40), fields="name,status").split("\n")
    # After the rows, where a small model reads them last and does not count for itself.
    assert out[-1] == "how many: status: in 24, off 8, left 8"
    # And how they stand, asked or not: 35 good licences in order of date were "expiring".
    assert "how many: status: in 175, off 58, left 58" in brief(staff(), fields="name")
    out = brief(staff(), search="status=off", sort="-userId", fields="userId", limit=2)
    assert out == (
        "rows: 291 rows, 58 match 'status=off', the first 2 of 58\n"
        'row 288: {"userId":"u-288"}\nrow 283: {"userId":"u-283"}'
    )


def test_a_list_of_values_is_any_of_them_and_none_says_what_there_is():
    """Live, 25 Dec 2026: {"status": "due,overdue"} was read as both at once, nothing fitted, and
    the board was to be told that no licence was due."""
    rows = [
        {"name": f"Lesen {i}", "status": ("ok", "due", "overdue")[i % 3], "type": f"KDN {i % 2}"}
        for i in range(30)
    ]
    for search in (
        "status=due,overdue",
        "status=due, overdue",
        "status=due|overdue",
        "status=due or overdue",
        "status=due atau status=overdue",
        "status!=ok",
    ):
        out = brief({"rows": rows}, search=search, count_by="status")
        assert ", 20 match " in out and "due,10" in out and "overdue,10" in out, search
    assert ", 10 match " in brief({"rows": rows}, search="status!=due,overdue", fields="name")
    # A word that is no value of the field is looked for anywhere, as before.
    assert ", 1 match " in brief({"rows": rows}, search="status=due, lesen 16")
    # Nothing fits: what the field does hold.
    assert brief({"rows": rows}, search="status=expired") == (
        "rows: 30 rows, 0 match 'status=expired'; status here: ok 10, due 10, overdue 10"
    )
    out = brief({"rows": rows}, search="status=due,expired", fields="name")
    assert out.endswith("; status here: ok 10, due 10, overdue 10")
    assert brief({"rows": rows}, search="zulu") == "rows: 30 rows, 0 match 'zulu'"
    # The list meant is there, with nothing in it (no claims yet, only the mileage rates).
    page = {"claims": [], "toCheck": [], "rates": [{"month": "2026-10", "perKm": 0.5}] * 3}
    with pytest.raises(
        NoSuch, match="Fields here: month, perKm. Lists with 0 rows here: claims, t"
    ):
        brief(page, search="status=pending")


def test_names_come_before_codes_and_counts_are_written_out():
    """Live, 25 Dec 2026: a report on the licences that are due listed "co-jw-protection" for the
    company, and its table by type added up to 24 of 22: counted by eye."""
    types = ("KDN_LICENCE", "SSM_ANNUAL_RETURN", "INSURANCE")
    rows = [
        {
            "licence": {"id": f"lic-{i:030}", "companyId": f"co-syarikat-{i}", "type": types[i % 3]}
            | {"expiresOn": f"2027-01-{1 + i:02}", "notes": "x" * 150, "reference": f"0226{i:040}"},
            "companyName": f"Syarikat Ujian Nombor {i} Sdn Bhd",
            "person": {"id": f"u-off-{i}", "name": f"Orang {i} bin Ujian"},
            "history": "y" * 300,
            "status": "due",
        }
        for i in range(22)
    ]
    out = brief({"rows": rows}, search="status=due")
    assert "how many: licence.type: KDN_LICENCE 8, SSM_ANNUAL_RETURN 7, INSURANCE 7" in out
    head = next(x for x in out.split("\n") if x.startswith("#,"))
    assert "companyName" in head and "person.name" in head and "licence.type" in head
    assert "companyId" not in head and "person.id" not in head  # still there to ask for
    more = next(x for x in out.split("\n") if x.startswith("more fields: "))
    assert "licence.companyId" in more and "person.id" in more
    assert "co-syarikat-3" in brief({"rows": rows}, fields="companyId", limit=5)
    # A few rows need no counting.
    assert "how many" not in brief({"rows": rows[:9]})


def test_a_field_named_nearly_right():
    rows = [
        {"licence": {"type": "KDN" if i % 3 else "SSM", "expiresOn": None}, "status": "DUE"}
        for i in range(40)
    ]
    assert "KDN,26" in brief({"rows": rows}, count_by="license_type")
    assert "KDN,26" in brief({"rows": rows}, count_by="Licence type")
    # A field that is not there does not stop a count.
    assert "KDN,26" in brief({"rows": rows}, count_by="license_type", fields="expiry_date")
    with pytest.raises(NoSuch):
        brief({"rows": rows}, count_by="agency")


def test_an_id_is_shown_with_its_name():
    people = [
        {"id": f"u-off-{i}", "name": f"Orang {i}", "managerId": "u-off-1" if i > 1 else None}
        | {"companyIds": ["co-eagle-999" if i < 4 else "co-maju"]}
        for i in range(1, 60)
    ]
    out = brief({"people": people}, search="company=Eagle 999 Sdn Bhd", fields="name,managerId")
    assert out.split("\n")[0] == "people: 59 rows, 3 match 'company=Eagle 999 Sdn Bhd'"
    assert "2,Orang 2,Orang 1 (u-off-1)" in out
    assert "58 match" in brief({"people": people}, search="managerId=Orang 1", count_by="name")
    assert '"id":"u-off-1"' in brief({"people": people}, part="people.1")
    # A company's name without what kind of company it is, in words too.
    assert ", 3 match" in brief({"people": people}, search="eagle 999 sdn. bhd.", count_by="name")


@pytest.fixture
def asked(monkeypatch):
    """Prima with two companies, and what it was asked for."""
    import json
    from urllib.parse import parse_qs

    seen: list[str] = []
    me = {
        "companies": [
            {"id": "co-eagle-999", "name": "Eagle 999 Sdn Bhd"},
            {"id": "co-arrow-shield-security-services", "name": "Arrow Shield Security Sdn Bhd"},
            {"id": "co-megajaya", "name": "Mega Jaya Security Sdn Bhd"},
            {"id": "co-megaforce", "name": "Mega Force Sdn Bhd"},
        ]
    }
    people = {"aina": [("pr-1", "Aina binti Ali"), ("pr-2", "Aina binti Abu")]}

    async def call(db, *, path, query, method, **kw):
        seen.append(f"{path}?{query}" if query else path)
        if not prima._PATH.match(path):
            raise prima.PrimaError(400, "That is not a Prima address.")
        value: object = {"message": f"Cannot {method} /{path}"}
        status = 404
        if path == "api/me":
            value, status = me, 200
        elif path == "api/find":
            q = parse_qs(query)["q"][0].lower()
            hits = [
                {"kind": "person", "id": i, "title": n, "detail": "Mega Jaya"}
                for i, n in people["aina"]
                if q in n.lower()
            ]
            value, status = {"q": q, "hits": hits}, 200
        elif path in ("api/companies/co-eagle-999/people", "api/people/pr-2/docs"):
            value, status = [{"name": "Siti", "status": "active"}], 200
        elif path.startswith("api/companies/"):
            value, status = {"message": "Not allowed: view for this company."}, 403
        elif path == "api/staff-clock":
            value, status = staff(), 200
        elif path == "api/staff-directory":
            value, status = {"message": "The staff directory is not switched on."}, 503
        return prima.Answer(status, "application/json", json.dumps(value).encode())

    monkeypatch.setattr("agentic.agents.prima_tools._companies", _named)
    monkeypatch.setattr(prima, "call", call)
    monkeypatch.setattr(prima, "enabled", lambda ws=None: True)
    return seen


OFFICE = SimpleNamespace(id="ws_1", timezone="Asia/Kuala_Lumpur")
CTX = SimpleNamespace(
    db=None, person="us_1", task=None, session_id=None, workspace=OFFICE,
    agent=SimpleNamespace(name="Chief of Staff"),
)  # fmt: skip


async def _read(**args) -> str:
    return await TOOLS["prima_read"].handler(CTX, args)


async def test_leave_left_stands_in_the_person_s_file(asked, monkeypatch):
    """Live, 25 Dec 2026: "how many days of leave has Melati left" read the list of requests, and
    HR was named as the one to ask. It stands in the person's file, also one's own."""
    for q in (
        "How many days of annual leave does Melati have left?",
        "How many days of leave do I have left?",
        "Berapa baki cuti saya?",
        "leave balance",
    ):
        assert routes.find(q, "GET", 3)[0]["path"] == "api/people/:id/profile", q
    for q in ("How many days of leave do I have left?", "Berapa hari cuti saya yang tinggal?"):
        assert "part leave.balances" in routes.hint(q)
    for q in ("Bila Aina mula bekerja?", "When did Aina start working here?"):  # P218
        assert "person.hiredOn" in routes.hint(q), q
    for q in (
        "Apakah jawatan Aina dan di syarikat mana?",
        "Aina jawatan apa?",
        "What position does Aina hold?",
        "Siapa pengurus Eagle 999?",
        "Who is Aina's manager?",
        "Who is the HR Director?",
    ):
        assert routes.hint(q).startswith("api/org/chart (who reports to whom. Someone's own "), q
    # Those who had gone home again were left out
    q = "How many people clocked in on 24 December 2026?"
    assert "who clocked in that day is both together" in routes.hint(q)
    for q in ("Siapa paling banyak tugasan yang belum siap?", "Who has the most open tasks?"):
        assert routes.hint(q).startswith("api/work/summary (departments: overdue is how many"), q
    for q in (
        "Who came in the latest on 24 December 2026?",
        "Siapa paling lambat hari ini?",
        "How many staff came to work on 22 December 2026?",  # it opened the page of the month
        "Berapa ramai hadir kerja semalam?",
    ):
        assert routes.hint(q).startswith("api/staff-clock (query: date; office staff"), q
    month = routes.hint("Kehadiran staf bulan ini?")
    assert month.startswith("api/staff-attendance (query: month; a whole month of every office")
    assert "one day (who came in, who was late, who did not come): api/staff-clock" in month
    for q in ("What are my tasks today?", "Apa tugasan saya hari ini?"):
        assert routes.hint(q).startswith("api/me/work (the tasks of the person asking"), q
    assert routes.find("jawatan kosong", "GET")[0]["path"] == "api/vacancies"
    assert routes.find("apply annual leave")[0]["path"] == "api/leave"
    # This sign-in has no staff record; then one that has.
    out = await _read(path="api/people/me/docs")
    assert "the person asking has no staff record in Prima" in out
    first = prima.call

    async def linked(db, *, path, **kw):
        if path == "api/me":
            user = {"id": "u-off-us_01x", "personId": "pr-2", "name": "Aina"}
            value = {"user": user, "companies": []}
            return prima.Answer(200, "application/json", json.dumps(value).encode())
        return await first(db, path=path, **kw)

    monkeypatch.setattr(prima, "call", linked)
    for name in ("me", "Saya", "u-off-us_01x", "Aina"):  # also by the sign-in's own id
        out = await _read(path=f"api/people/{name}/docs")
        assert out.startswith("Prima GET api/people/pr-2/docs (200") and " is Aina: pr-2" in out
    out = await _read(path="api/people/:id/docs", query={"id": "me"})  # the id beside it
    assert out.startswith("Prima GET api/people/pr-2/docs (200")


def test_a_count_of_a_few_rows_shows_them_too():
    """P218: "who reports to Kenanga" was asked once to count them and again to see them."""
    people = [{"name": f"Orang {i}", "boss": "Siti" if i < 3 else "Ali"} for i in range(40)]
    out = brief({"people": people}, search="boss=Siti", count_by="boss", fields="name,colour")
    assert "Siti,3" in out and "Orang 2" in out and "Orang 3" not in out
    out = brief({"people": people}, search="boss=Ali", count_by="boss", fields="name")
    assert "Ali,37" in out and "Orang 3" not in out  # too many: the count alone


def test_one_record_by_the_paths_in_it():
    """Live, 25 Dec 2026: fields='leave.balances.annual' of a person's file was "no such field"."""
    left = {"entitled": 8, "taken": 0, "left": 8}
    file = {"leave": {"balances": {"annual": left}}, "next": [], "days": [{"date": "2026-12-01"}]}
    assert brief(file, fields="leave.balances.annual") == (
        '{"leave.balances.annual":{"entitled":8,"taken":0,"left":8}}'
    )
    assert brief(file, fields="leave.balances.annual.left, next") == (
        '{"leave.balances.annual.left":8,"next":[]}'
    )
    assert "2026-12-01" in brief(file, fields="date")  # a field of the rows is still that
    # P218: asked with a name it does not have, and with the words of the question; as a search.
    both = brief(file, fields="name,leave.balances", search="annual leave balance")
    assert '"left":8' in both and both.endswith("No such field: name")
    assert '"left":8' in brief(file, search="leave.balances")
    # "how many days has she left", with a count in it; a count of rows is still one
    for count in ("leave.balances", "date"):
        assert '"left":8' in brief(file, fields="leave.balances", count_by=count)
    aina = file | {"person": {"name": "Aina"}, "courses": [{"name": "First aid"}] * 5}
    assert brief(aina, fields="name,leave.balances.annual.left", count_by="name") == (
        '{"person.name":"Aina","leave.balances.annual.left":8}'
    )
    assert "First aid,5" in brief(aina, count_by="name")
    staff = [{"person": {"name": x}, "status": "late"} for x in ("Aina", "Ali")]
    out = brief({"company": {"name": "Eagle"}, "staff": staff}, count_by="status",
                fields="person.name,company.name")  # fmt: skip
    assert "late,2" in out
    with pytest.raises(NoSuch, match="there is no field 'leave.balances.sick'"):
        brief(file, fields="leave.balances.sick")


async def test_a_part_that_is_one_record_is_shown_whole(asked, monkeypatch):
    """Live, 25 Dec 2026: part leave.balances with "annual leave" was "0 match" in the law's own
    little table inside it, and the person was told that there is no balance."""
    law = [{"underYears": n, "days": d} for n, d in ((2, 8), (5, 12), (99, 16))]
    left = {"annual": {"entitled": 8, "left": 8}, "sick": {"entitled": 14, "left": 14}}
    own = {**left, "note": "As the contract says. " * 9, "rule": {"value": {"annual": law}}}
    file = {"leave": {"balances": own}, "papers": {"items": [{"name": f"P{i}"} for i in range(30)]}}
    first = prima.call

    async def profile(db, *, path, **kw):
        if path == "api/people/pr-2/profile":
            return prima.Answer(200, "application/json", json.dumps(file).encode())
        return await first(db, path=path, **kw)

    monkeypatch.setattr(prima, "call", profile)
    page = {"path": "api/people/pr-2/profile", "part": "leave.balances"}
    for ask in (
        {"search": "annual leave"},
        {"search": "annual leave", "fields": "leave.balances"},
        {"fields": "leave.balances.annual"},  # said from the top
        {"fields": "annual,remaining"},
    ):
        out = await _read(**page, **ask)
        assert '"annual":{"entitled":8,"left":8}' in out and "match" not in out, ask
    # The whole file says where its best known parts are: only the law's table was seen in it.
    out = await _read(path=page["path"])
    assert "leave left (part leave.balances)" in out.split("\n")[0]
    # The rows inside it when they are what was asked for, and a part that is a list of rows.
    out = await _read(**page, search="underYears=5")
    assert "3 rows, 1 match" in out and '"days":12' in out
    out = await _read(path=page["path"], part="papers", search="P99")
    assert "30 rows, 0 match 'P99'" in out


def test_a_number_of_the_answer_itself_beside_its_rows():
    """Live, 25 Dec 2026: "how many tasks has Nurul Melur overdue" was asked as overdue in every
    argument, refused, then as late=true (never filled in): "0 overdue tasks", and it was 19."""
    tasks = [{"title": f"T{i}", "late": None, "state": "overdue"} for i in range(19)]
    work = {"name": "Nurul Melur", "overdue": 19, "tasks": tasks, "ready": False}
    out = brief(work, search="overdue", fields="name,overdue", count_by="overdue")
    assert out == '{"name":"Nurul Melur","overdue":19}'
    assert brief(work, fields="overdue", sort="overdue") == '{"overdue":19}'
    out = brief(work, search="late=true", fields="title,late", count_by="late")
    assert "0 match 'late=true'; late is empty in every row" in out
    assert out.endswith('\nBeside the rows: {"overdue":19}')
    out = brief(work, search="T", fields="title", count_by="late")  # "0 of 22, all open"
    assert "late is empty in every row" in out and out.endswith('{"overdue":19}')
    # Who has the most: in order, also with a count by name (two people share one name).
    late = (("Ali", 9), ("Siti", 5), ("Siti", 6), ("Jebat", 22), ("Tuah", 15), ("Hana", 3))
    talk = [{"name": x, "reasons": [f"{n} tasks overdue"]} for x, n in late]
    out = brief({"talk": talk}, sort="-reasons", count_by="name", fields="name,reasons")
    assert out.split("\n")[2] == "4,Jebat,22 tasks overdue"
    assert "Siti,2" in brief({"talk": talk}, count_by="name", fields="name")
    assert "Jebat,1" in brief({"talk": talk}, sort="-count", count_by="name")  # no such field
    few = [{"who": x % 3, "n": x} for x in range(9)]
    assert "0,3" in brief({"rows": few}, sort="-n", count_by="who")  # a count is still one
    # A name or a number that the rows have too is theirs.
    rows = {"name": "Page", "overdue": 3, "rows": [{"name": x, "overdue": 1} for x in "ABC"]}
    out = brief(rows, search="A", fields="name,overdue")
    assert "A" in out and "Page" not in out
    assert "Beside" not in brief([{"name": "A"}], search="Zulu")


def test_one_record_is_read_like_a_row():
    """P218: "when did Melati start" took five calls: the field names of a side list were offered
    in place of the person's own."""
    seen = {"items": [{"key": f"k{i}", "view": "hr", "title": f"T{i}"} for i in range(11)]}
    me = {"name": "Aina binti Abu", "hiredOn": "", "phone": "", "alertSeen": seen}
    file = {"person": me, "shifts": [], "accounts": [{"id": "u-1", "email": "a@b.my"}]}
    assert brief(file, fields="name,startDate,hireDate") == (
        '{"person.name":"Aina binti Abu","person.hiredOn":""}\nNo such field: startDate'
    )
    # A list of staff, with who is looking beside it: never the looker for the rows.
    rows = [{"name": f"Orang {i}", "jobTitle": "Guard"} for i in range(3)]
    page = {"viewer": {"name": "Dev", "role": "ceo", "team": "IT"}, "rows": rows}
    with pytest.raises(NoSuch, match="no field 'role'. Fields here: name, jobTitle"):
        brief(page, fields="role", search="Orang 1")
    out = brief(page, fields="name,role")  # a wrong name beside a good one: a whole step lost
    assert out.startswith("rows: 3 rows; no such field here: role (there are: name, jobTitle)\n")
    assert "Orang 2" in out and "Dev" not in out and "ceo" not in out
    out = brief(page, fields="name,jobTitle", search="name contains orang 1")
    assert out.endswith('row 2: {"name":"Orang 1","jobTitle":"Guard"}')
    assert "0 match 'Zaki'" in brief(page, fields="name", search="Zaki")
    assert brief(page, fields="team") == '{"viewer.team":"IT"}'


async def test_one_name_with_a_record_in_two_companies(asked, monkeypatch):
    """P218, live: Kenanga has one in each of two companies, and the AI gave up at "which
    person?". Both are read, each with its company."""
    first = prima.call

    async def twice(db, *, path, query, **kw):
        if path == "api/find":
            both = (("pr-1", "Magnus Force"), ("pr-2", "Eagle 999"))
            hits = [{"kind": "person", "id": i, "title": "Ani", "detail": d} for i, d in both]
            return prima.Answer(200, "application/json", json.dumps({"hits": hits}).encode())
        if path in ("api/people/pr-1/profile", "api/people/pr-2/profile"):
            left = {"leave": {"sick": 14 if "pr-1" in path else 9}}
            return prima.Answer(200, "application/json", json.dumps(left).encode())
        return await first(db, path=path, query=query, **kw)

    monkeypatch.setattr(prima, "call", twice)
    out = await _read(path="api/people/Ani/profile", part="leave.sick")
    assert out.startswith("Ani is Ani, with 2 staff records, one for each company they work for")
    assert "## Ani (Magnus Force)\nPrima GET api/people/pr-1/profile (200):\n14\n\n" in out
    assert out.endswith("## Ani (Eagle 999)\nPrima GET api/people/pr-2/profile (200):\n9")
    out = await _read(path="api/people/Ani/profile?year=2026")  # words Prima does not take
    assert '{"leave":{"sick":14}}' in out and '{"leave":{"sick":9}}' in out
    out = await _read(path="api/people/:id/profile", query={"id": "Ani"}, part="leave.sick")
    assert "(200):\n14\n" in out and out.endswith("(200):\n9")  # the name beside the address
    for beside in ({"query": {"person": "Ani"}}, {"search": "Ani"}, {"search": {"name": "Ani"}}):
        for blank in (":id", "<name, or me>", "{id}"):  # half of a small model's questions
            out = await _read(path=f"api/people/{blank}/profile", part="leave.sick", **beside)
            assert "(200):\n14\n" in out and out.endswith("(200):\n9"), (blank, beside, out)


def test_who_the_rows_of_a_page_are_about():
    from agentic.prima.brief import names_in

    rows = [{"name": "Aina"}, {"person": {"name": "Siti"}}, {"person": "Ali"}, {"userName": "Hana"}]
    assert names_in({"rows": rows, "name": "Page"}) == ["Aina", "Siti", "Hana"]
    assert names_in({"message": "Not allowed"}) == names_in([]) == names_in("text") == []


def test_the_person_the_request_names_among_several():
    from agentic.agents.prima_tools import _the_one
    from agentic.brain import route

    some = {
        "u-1": "Muhammad Tuah Lekir bin Contoh",
        "u-2": "Muhammad Jebat Lekiu bin Contoh (S-9 · Contoh Jaya)",
        "u-3": "Muhammad Kasturi bin Contoh",
    }
    assert list(_the_one(some, "Berapa tugasan Muhammad Jebat yang lewat?")) == ["u-2"]
    for unsure in ("Berapa tugasan Muhammad?", "Muhammad Tuah or Muhammad Jebat?", ""):
        assert _the_one(some, unsure) == some, unsure
    # "latest on 24 December" is no research on the web
    assert route.by_rules("Who came in the latest on 24 December 2026?")[0] != route.RESEARCH
    assert route.by_rules("The latest on the minimum wage")[0] == route.RESEARCH


def test_the_blank_in_an_address_takes_the_name_beside_it():
    from agentic.agents.prima_tools import _filled

    work, file = "api/work/people/<name>", "api/people/:id/profile"
    assert _filled(work, {}, "name=Siti OR name=Aina") == ("api/work/people/Siti Aina", "")
    assert _filled(file, {}, "Nor Aina") == ("api/people/Nor Aina/profile", "")
    assert _filled(file, {"personId": "pr-1"}, "sick") == ("api/people/pr-1/profile", "sick")
    for search in ("", "status=open", "name=Aina, status=open", "late>3"):  # not a name alone
        assert _filled(file, {}, search) == (file, search)


async def test_somebody_s_tasks_go_by_their_sign_in(asked, monkeypatch):
    """25 Dec 2026: "how many tasks has Nurul Melur" took the id of the staff record there, and
    Prima said "Staff member not found"."""
    first = prima.call
    team = {
        "people": [{"userId": "u-off-1", "name": "Nurul Melur binti Contoh"}],
        "staff": [
            {"id": "u-off-1", "name": "Nurul Melur binti Contoh", "title": "IT Executive"},
            {"id": "u-off-2", "name": "Nurul Mawar binti Contoh", "title": "Clerk"},
        ],
    }

    async def work(db, *, path, **kw):
        if path in ("api/work/team", "api/work/people/u-off-1"):
            value = team if path.endswith("team") else {"overdue": 17}
            return prima.Answer(200, "application/json", json.dumps(value).encode())
        return await first(db, path=path, **kw)

    monkeypatch.setattr(prima, "call", work)
    for name in ("Nurul Melur", "nurul melur binti contoh", "u-off-1"):
        out = await _read(path=f"api/work/people/{name}")
        assert out.startswith("Prima GET api/work/people/u-off-1 (200") and "17" in out, name
    out = await _read(path="api/work/people/:id", query={"id": "Nurul Melur"}, part="overdue")
    assert "17" in out and "late there: more time was asked for" in out  # said with every look
    out = await _read(path="api/work/people/Nurul")  # said as "refused: not found", it gave up
    assert out.startswith("Error: more than one goes by that name. which staff member? Nurul")
    assert "Read it again with the one that the request names" in out and "refused" not in out
    assert "there is no staff member 'Zulu' here" in await _read(path="api/work/people/Zulu")
    whole, team = team, {"people": [], "staff": []}  # somebody without a team
    out = await _read(path="api/work/people/Nurul")
    assert "only to their own manager and the leaders" in out and "no staff member" not in out
    team = whole
    # The request had the whole name: "Muhammad" was looked up for Muhammad Jebat (P218)
    job = SimpleNamespace(title="Berapa tugasan Nurul Melur yang lewat?", brief="")
    ctx = SimpleNamespace(**{**vars(CTX), "task": job})
    out = await TOOLS["prima_read"].handler(ctx, {"path": "api/work/people/Nurul"})
    assert out.startswith("Prima GET api/work/people/u-off-1 (200; Nurul is Nurul Melur")
    # The same in a list: one word of the name is looked for, and the whole name was asked about
    for search in ("Nurul", "name=Nurul"):
        look = {"path": "api/work/team", "part": "staff", "search": search}
        assert "2 match" in await _read(**look)
        out = await TOOLS["prima_read"].handler(ctx, look)
        assert "1 match" in out and "IT Executive" in out and "Clerk" not in out, search


async def test_who_clocked_in_is_added_up(asked, monkeypatch):
    """Live: the table had "out" and "in", and the model added the two up wrong."""
    first = prima.call
    states = ["out"] * 7 + ["in"] * 6 + ["not_in"] * 9
    rows = [
        {"name": f"N{i}", "status": s, "company": "AB"[i % 2], "hours": {"late": i % 3 == 0}}
        for i, s in enumerate(states)
    ]

    async def clock(db, *, path, **kw):
        if path == "api/staff-clock":
            return prima.Answer(200, "application/json", json.dumps({"rows": rows}).encode())
        return await first(db, path=path, **kw)

    monkeypatch.setattr(prima, "call", clock)
    look = {"path": "api/staff-clock", "query": {"date": "2026-12-24"}}
    out = await _read(**look, count_by="status", fields="name,status")
    assert "\nout,7\nin,6\n" in out and out.endswith("\nclocked in (in and out together),13")
    out = await _read(**look, count_by="company")
    assert "\nA,11,out 4; not_in 4; in 3; clocked in 7\n" in out
    assert out.endswith("; clocked in 13")
    assert "; clocked in 13" in await _read(**look, count_by="hours.late")
    out = await _read(**look, search="status=not_in", count_by="status")
    assert "together)," not in out and "clocked in 0" not in out
    assert "clocked in (" not in await _read(**look, search="N1", fields="name,status")


async def test_leave_without_a_start_day_is_said_to_be_the_least(asked, monkeypatch):
    """Prima counts the leave of somebody without a start day as for somebody new, and the AI told
    it as a fact ("she has worked here for less than two years")."""
    first = prima.call
    person = {"name": "Aina binti Abu", "hiredOn": ""}

    async def file(db, *, path, **kw):
        if path == "api/people/pr-2/profile":
            value = {"person": person, "leave": {"balances": {"annual": {"left": 8}}}}
            return prima.Answer(200, "application/json", json.dumps(value).encode())
        return await first(db, path=path, **kw)

    monkeypatch.setattr(prima, "call", file)
    page, said = "api/people/pr-2/profile", "the start day of this person is not filled in"
    assert said in await _read(path=page, part="leave.balances")
    assert said in await _read(path=page, fields="name,leave.balances") and said in (
        await _read(path=page)
    )
    assert said not in await _read(path=page, fields="name")
    person["hiredOn"] = "2020-01-06"
    assert said not in await _read(path=page, part="leave.balances")


async def test_the_group_office_s_own_staff_are_found_by_name(asked, monkeypatch):
    """Live, 25 Dec 2026: "there is no person 'Melati' here". Prima's search leaves out the staff
    of PWVSB, Goodwill, Sasa Team and Merdeka, half of the office. Who may open them finds them."""
    assert "there is no person 'Melati' here" in await _read(path="api/people/Melati/docs")
    assert asked[-1] == "api/companies/pwvsb/people?q=Melati"  # refused: the others are not asked
    first = prima.call
    own = {
        "pwvsb": {"id": "pr-2", "name": "Melati binti Zul", "staffNo": "S-1", "status": "active"},
        "goodwill": {"id": "pr-8", "name": "Aina binti Zul", "staffNo": "S-2", "status": "left"},
    }

    async def leader(db, *, path, query, **kw):
        company = path.removeprefix("api/companies/").removesuffix("/people")
        if company not in CENTRAL_NAMES:
            return await first(db, path=path, query=query, **kw)
        p = own.get(company)
        rows = (
            [{"person": p}] if p and query.removeprefix("q=").lower() in p["name"].lower() else []
        )
        return prima.Answer(200, "application/json", json.dumps(rows).encode())

    monkeypatch.setattr(prima, "call", leader)
    out = await _read(path="api/people/Melati/docs")
    assert out.startswith(
        "Prima GET api/people/pr-2/docs (200; Melati is Melati binti Zul (S-1 · PW Vent"
    )
    # The same first name in two places: which one is asked, never the first one taken.
    out = await _read(path="api/people/Aina/docs")
    assert "which person? Aina binti Ali (Mega Jaya) = pr-1; " in out
    assert "Aina binti Zul (S-2 · Goodwill Empire Sdn Bhd · left) = pr-8" in out


async def test_a_name_will_do_where_prima_wants_an_id(asked):
    """Live, 25 Dec 2026: "api/companies/Eagle 999 Sdn Bhd/people" ended in "that is not a Prima
    address", and the AI told the person it could not see the company."""
    right = "Prima GET api/companies/co-eagle-999/people (200"
    for name in ("Eagle 999 Sdn Bhd", "eagle-999", "Eagle%20999", "EAGLE 999 SDN. BHD."):
        out = await _read(path=f"api/companies/{name}/people")
        assert out.startswith(f"{right}; ") and " is Eagle 999 Sdn Bhd: co-eagle-999):" in out, out
    assert (await _read(path="api/companies/co-eagle-999/people")).startswith(f"{right}):")
    # More than one: which. None: said. Really refused: Prima's own words.
    out = await _read(path="api/companies/Mega/people")
    assert out.startswith("Error:") and "which company? Mega Jaya Security Sdn Bhd = co-meg" in out
    assert "there is no company 'Zulu' here" in await _read(path="api/companies/Zulu/people")
    for search in ("", "Aina"):  # a person's name is no company
        assert "put the company's id or name in place of :id" in (
            await _read(path="api/companies/:id/people", search=search)
        )
    out = await _read(path="api/companies/:id/people", query={"company": "Eagle 999"})
    assert out.startswith(f"{right}; ")
    out = await _read(path="api/companies/co-megajaya/people")
    assert out == 'Error: Prima refused (403): {"message":"Not allowed: view for this company."}'
    # People by Prima's own finder.
    out = await _read(path="api/people/Aina binti Abu/docs")
    assert out.startswith(
        "Prima GET api/people/pr-2/docs (200; Aina binti Abu is Aina binti Abu: pr-2):"
    )
    assert "which person? Aina binti Ali (Mega Jaya) = pr-1; " in (
        await _read(path="api/people/Aina/docs")
    )


async def test_a_wrong_address_names_the_right_ones(asked):
    out = await _read(path="api/licences")
    assert out.startswith("Error: Prima has no GET api/licences. Near it: ")
    assert "api/compliance" in out and "api/renewals" in out
    # One that this office has switched off names the pages beside it (live: the AI gave up).
    out = await _read(path="api/staff-directory")
    assert out.startswith("Error: Prima refused (503): ") and "not switched on" in out
    assert "(other pages: " in out and "api/staff-directory" not in out.split("other pages")[1]


async def test_filters_prima_does_not_take_are_used_on_its_answer(asked):
    """Prima leaves out a filter it does not know, and everyone came back as if they fitted it."""
    out = await _read(path="api/staff-clock", query={"date": "2026-12-25", "status": "off"})
    assert asked[-1] == "api/staff-clock?date=2026-12-25"  # Prima gets what its action takes
    assert "rows: 291 rows, 58 match 'status=off'" in out
    out = await _read(path="GET /api/staff-clock?date=2026-12-25&count_by=status")
    assert asked[-1] == "api/staff-clock?date=2026-12-25" and out.endswith("ALL,291")
    out = await _read(path="api/staff-clock", query={"totals.absent": ">2", "status": "all"})
    assert ", 73 match 'totals.absent>2'" in out
    for some in ("off,left", ["off", "left"]):
        assert ", 116 match 'status=off|left'" in (
            await _read(path="api/staff-clock", query={"status": some})
        )
    out = await _read(path="api/staff-clock", search={"status": "left", "late": True})
    assert "match 'status=left, late=True'" in out
    # No field is called that: said, never everyone as if they fitted it.
    out = await _read(path="api/staff-clock", query={"zone": "north"})
    assert ". Nothing was looked up. Other pages: api/staff-" in out  # nor "there are none"
    assert out.startswith("Error: Prima answered, but there is no field 'zone'. Fields here: ")
    # One record is not searched: it is shown.
    out = await _read(path="api/me", part="companies.1", search="status=active")
    assert "(200; one record: nothing to search or count)" in out and "Eagle 999" in out
    # What other systems call our own ways to ask, and what the short form does by itself.
    out = await _read(path="api/staff-clock", query={"groupBy": "status", "limit": 5, "top": 3})
    assert out.endswith("ALL,291") and "by status, 3 different" in out
    look = {"query": {"sortBy": "-userId", "top": 2}, "fields": "userId"}
    out = await _read(path="api/staff-clock", **look)
    two = 'row 291: {"userId":"u-291"}\nrow 290: {"userId":"u-290"}'  # one or two: value by value
    assert out.endswith(f"the first 2 of 291\n{two}")
    assert "start and limit must be numbers" in await _read(path="api/staff-clock", limit="few")
    # `start` is a row number, unless it is a day.
    out = await _read(path="api/staff-clock", query={"start": "290"}, fields="userId")
    assert out.endswith('row 290: {"userId":"u-290"}\nrow 291: {"userId":"u-291"}')
    out = await _read(path="api/staff-clock", query={"start": "2026-12-28"})
    assert "there is no field 'start'" in out
    # A day in words is a date.
    await _read(path="api/staff-clock", query={"date": "today"})
    assert re.fullmatch(r"api/staff-clock\?date=20\d\d-\d\d-\d\d", asked[-1])


async def test_nobody_is_asked_to_approve_what_prima_cannot_take(asked):
    from agentic.agents.prima_tools import wrong_record

    async def wrong(path: str, body: object = None) -> str:
        return await wrong_record(CTX, {"path": path, "body": body, "why": "x"})  # type: ignore[arg-type]

    clinic = {"kind": "MEDICAL", "date": "2026-12-20", "amount": 12, "walletIds": ["doc-1"]}
    assert await wrong("api/claims", clinic) == ""
    assert "it needs " in await wrong("api/companies/co-eagle-999/quotations")
    assert "Near it: " in await wrong("api/claims/new-one/please")
    day = {"date": "2026-12-20"}
    assert await wrong("api/companies/Eagle 999/attendance/lock", day) == (
        "Error: use the id in the path: Eagle 999 is Eagle 999 Sdn Bhd: co-eagle-999 "
        "(path api/companies/co-eagle-999/attendance/lock)."
    )
    assert "JSON object" in await wrong("api/claims", "twelve")


async def test_a_question_about_live_data_comes_with_its_pages():
    from agentic.brain import route

    q = "Lesen syarikat mana yang hampir tamat? Beri bilangan ikut jenis lesen."
    assert (await route.decide(q, "chat", prima=True)).prima_hint
    assert "For this question: api/renewals" in route.prima_hint(q)
    assert "api/compliance" in route.prima_hint(q)
    assert "api/org/chart" in route.prima_hint("Berapa staf di Eagle 999, report kepada siapa?")
    assert route.prima_hint("How many lines has this text?") == route.PRIMA_HINT
    # No word of the rules, but a page of Prima holds it.
    for q, page in (
        ("What is waiting for my approval?", "api/alerts/mine"),
        ("Prepare a report on the expiring licences", "api/renewals"),
        ("Berapa ramai staf di bawah Melati?", "api/org/chart"),
        ("How many staff do we have?", "api/org/chart"),
        ("Which three departments have the most overdue work?", "api/work/summary"),
        ("How many staff are on leave today?", "api/leave"),
    ):
        assert (await route.decide(q, "chat", prima=True)).prima_hint, q
        assert f"For this question: {page}" in route.prima_hint(q), q
        assert not (await route.decide(q, "chat", prima=False)).prima_hint
    for q in (
        "Write a poem about rain",
        "Improve this sentence please",
        "How do I apply for leave?",
    ):
        assert not (await route.decide(q, "chat", prima=True)).prima_hint, q


def test_the_day_is_told_with_every_request():
    """Nothing told the AI the date. Live, 25 Dec 2026: a small model looked for who had clocked in
    today on a day in 2027, and for the licences ending "this month" in November."""
    from datetime import datetime
    from zoneinfo import ZoneInfo

    from agentic.agents.work_fit import today_note

    now = datetime.now(ZoneInfo("Asia/Kuala_Lumpur"))
    day = f"(Today is {now:%A} {now.day} {now:%B %Y}, {now:%Y-%m-%d}"
    # The same words all day, so an answer can be used again; the time only for "now".
    assert today_note("Asia/Kuala_Lumpur", "What is our leave policy?") == f"{day}.)"
    assert re.fullmatch(
        re.escape(day) + r", \d\d:\d\d\.\)", today_note("Asia/Kuala_Lumpur", "who is in today?")
    )


@pytest.mark.parametrize(
    ("text", "report"),
    [
        ("Berapa staf di Eagle 999 dan mereka report kepada siapa?", False),
        ("Who does Aina report to?", False),
        ("Who reports to Melati?", False),
        ("Prepare the monthly report to management", True),
        ("Can I send the report to the client?", True),
        ("write a report to the board about claims", True),
    ],
)
def test_who_someone_reports_to_is_not_a_report(text, report):
    """It brought the month-end report's steps and five report and finance tools with it."""
    from agentic.agents.tool_groups import groups_for

    assert ("reports" in groups_for(text)) is report


async def test_a_question_prima_answers_comes_with_one_library_excerpt(client, monkeypatch):
    from agentic.brain import recall
    from agentic.core.db import SessionLocal
    from agentic.knowledge import search
    from agentic.models import Agent

    from .test_agents import new_agent, office

    o = await office(client)
    a = await new_agent(client, o, "Ops Analyst", dept="Finance")
    asked: list[int] = []

    async def auto(db, agent, query, qvec, used=None, passages=0):
        asked.append(passages)
        return ["From the library: a checklist"], 1

    monkeypatch.setattr(search, "auto_section", auto)
    monkeypatch.setattr(recall, "_prima_ok", lambda agent: True)

    async def block(query: str) -> str:
        async with SessionLocal() as db:
            agent = await db.get(Agent, a["id"])
            return (await recall.recall_block(db, agent, query, "Asia/Kuala_Lumpur"))[0]

    out = await block("How many staff are on leave today?")
    assert "For this question: " in out and "api/leave" in out and asked == [1]
    # How it is done, or a question no page of Prima is named for: as before.
    await block("How do I apply for leave?")
    await block("How many lines has this text?")
    assert asked == [1, 3, 3]


WORK = {
    "week": "2026-12-25",
    "departments": [
        {"name": "Finance", "people": 9, "due": 20, "overdue": 116},
        {"name": "Company offices", "people": 99, "due": 50, "overdue": 408},
        {"name": "ACT", "people": 4, "due": 1, "overdue": 0},
    ],
    "talk": [
        {"userId": f"u-{i}", "name": f"Orang {i}", "title": "Clerk", "reasons": ["late"]}
        for i in range(40)
    ],
}


def test_a_status_that_is_a_number_field_of_its_own():
    """Live, 25 Dec 2026: "which departments have the most overdue work" became status=overdue,
    count_by department; the page has a list called departments with a number called overdue."""
    out = brief(WORK, search="status=overdue", count_by="department")
    assert out.startswith("departments: 3 rows, 2 match 'status=overdue'; by name, 2 different")
    assert out.split("\n")[1:] == [
        "name,rows,total overdue",
        "Company offices,1,408",
        "Finance,1,116",
        "ALL,2,524",
    ]
    # Every row stands alone (one per department): its own numbers are the answer, not "1 each".
    out = brief(WORK, count_by="departments", part="departments")
    assert "name,rows,total people,total due,total overdue\nCompany offices,1,99,50,408" in out


def test_words_near_a_field_name_find_it():
    rows = [
        {"licence": {"id": f"l-{i}", "type": "KDN", "expiresOn": f"2026-12-{i:02}"}, "status": s}
        for i, s in enumerate(["DUE", "OK", "OVERDUE", "DUE"], 1)
    ]
    out = brief({"rows": rows}, fields="licenseType,expiryDate,status", sort="-expiryDate")
    assert "#,licence.type,licence.expiresOn,status\n4,KDN,2026-12-04,DUE" in out
    with pytest.raises(NoSuch, match="there is no field 'colour'"):
        brief({"rows": rows}, search="colour=red")


def test_the_counts_say_how_each_kind_stands():
    """Live: all 61 licences were given as "expired or expiring", because the counts by type
    stood beside 35 that were fine."""
    kinds = ["KDN", "KDN", "SSM", "MOF"]
    rows = [
        {"type": kinds[i % 4], "company": f"C{i}", "status": "DUE" if i % 4 == 0 else "OK"}
        for i in range(24)
    ]
    out = brief({"rows": rows}, fields="type,company,status")
    assert "type: KDN 12 (DUE 6; OK 6), SSM 6 (OK 6), MOF 6 (OK 6)" in out


def test_where_a_name_was_found_is_said():
    """Melati's own row was counted among the 25 people under Melati."""
    rows = [{"id": "u-boss-1", "name": "Melati Ujian", "managerId": None}]
    rows += [{"id": f"u-{i:03}", "name": f"Orang {i}", "managerId": "u-boss-1"} for i in range(25)]
    out = brief({"people": rows}, search="Melati")
    assert out.startswith("people: 26 rows; 'Melati' is in name of 1, in managerId of 25\n")
    # P218: with a few rows the person's own comes first (the post of who reports to them was
    # given for theirs), with its number in the list.
    rows = [{**r, "post": "Admin"} for r in rows[1:5]] + [{**rows[0], "post": "Manager"}]
    out = brief({"people": rows}, search="Melati", fields="name,post")
    assert (
        'the one of that name, row 5: {"name":"Melati Ujian","post":"Manager"}\n'
        "the others only have 'Melati' in managerId:\n"
        "#,name,post\n1,Orang 0,Admin\n2," in out
    )
    out = brief(
        {"people": [{**r, "since": ""} for r in rows]}, search="name=Melati", fields="name,since"
    )
    assert out.endswith('row 5: {"name":"Melati Ujian","since":null}')  # empty is said, not hidden
    out = brief({"people": rows}, search="managerId=Melati", fields="name")  # as the hint says
    assert out.startswith("people: 5 rows, 4 match 'managerId=Melati'") and "Melati U" not in out
    out = brief({"people": rows}, search="Melati", fields="name,post", sort="name")
    assert "#,name,post\n5,Melati Ujian,Manager\n1,Orang 0,Admin\n" in out  # the order asked for


async def test_companies_are_read_by_name(asked, monkeypatch):
    async def call(db, **kw):
        import json

        rows = [{"id": f"u-{i}", "companyIds": ["merdeka"], "name": f"Orang {i}"} for i in range(6)]
        return prima.Answer(200, "application/json", json.dumps({"people": rows}).encode())

    monkeypatch.setattr(prima, "call", call)
    out = await _read(path="api/org/chart", count_by="companyIds")
    assert "\nMerdeka Network Sdn Bhd,6\n" in out  # the code is not for people
    for said in ("companyIds=merdeka", "merdeka network", "companyIds=Merdeka Network Sdn Bhd"):
        assert "Orang 5" in await _read(path="api/org/chart", search=said, fields="name")


async def test_a_company_named_in_a_record_goes_as_its_id(asked, monkeypatch):
    sent = []

    async def call(db, **kw):
        sent.append(kw["body"].decode())
        return prima.Answer(200, "application/json", b"{}")

    monkeypatch.setattr(prima, "call", call)
    body = {"companyId": "merdeka network sdn bhd", "type": "ARMS", "severity": "P3"}
    body |= {"title": "Merdeka Network Sdn Bhd", "description": "x"}
    await TOOLS["prima_record"].handler(CTX, {"path": "api/cases", "body": body, "why": "x"})
    assert sent == [json.dumps(body | {"companyId": "merdeka"}, separators=(",", ":"))]


def test_what_a_page_holds_goes_with_its_address():
    from agentic.prima import routes

    said = routes.hint("Which three departments have the most overdue work?")
    first = said.split(" | ")[0]
    assert first.startswith("api/work/summary (") and "overdue is how many tasks are late" in first
    assert "; holds departments: name, people, due, " in first and "overdue, " in first
    # Over all companies: a page that opens without choosing one.
    pages = [x.split(" (")[0] for x in routes.hint("Berapa staf ikut syarikat?").split(" | ")]
    assert pages[0] == "api/org/chart" and not any("/:" in p for p in pages)
    # Names that Prima's code gives its fields, nothing else: no person, company, id or day.
    for path, text in routes._gives().items():
        assert routes.match("GET", path), path
        assert re.fullmatch(r"([A-Za-z.]+(: |, |; |$))*", text), (path, text)


async def test_the_finder_shows_what_the_first_pages_hold():
    out = await TOOLS["prima_find"].handler(None, {"query": "overdue work by department"})
    import json

    rows = json.loads(out)
    top = next(r for r in rows if r["path"] == "api/work/summary")
    assert "departments: name, people" in top["holds"]
    assert sum("holds" in r for r in rows) <= 5

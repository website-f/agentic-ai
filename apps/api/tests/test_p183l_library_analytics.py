"""P183l: Library analytics (GET /api/library/analytics).

Fitri (9 Dec 2026): uploads today, this week and this month, by who, who uploaded the most, with
filters and a name search. Checked here: the periods in the workspace's own time zone (weeks start
on Monday), the filters and the search, sorting and paging, deleted and AI-made files left out, and
the scoping: a staff member counts and sees only the files they may already open (visible_files),
never another company's, a restricted unit's or another person's own uploads.
"""

from datetime import UTC, date, datetime, time, timedelta
from zoneinfo import ZoneInfo

from sqlalchemy import select

from agentic.api.routers.library_analytics import type_of_name
from agentic.core.db import SessionLocal
from agentic.models import DocFile, Workspace

from .conftest import csrf
from .test_agents import llm, office, temporal  # noqa: F401
from .test_office_roles import as_role

KL = ZoneInfo("Asia/Kuala_Lumpur")
URL = "/api/library/analytics"


def local(d: date, hh: int, mm: int = 0) -> datetime:
    return datetime.combine(d, time(hh, mm), KL).astimezone(UTC)


async def uid(c) -> str:
    return (await c.get("/api/auth/me")).json()["user"]["id"]


async def put(ws: str, name: str, by: str, at: datetime, **kw) -> str:
    async with SessionLocal() as db:
        f = DocFile(
            workspace_id=ws,
            name=name,
            mime=kw.pop("mime", "application/octet-stream"),
            size=kw.pop("size", 1000),
            sha256="0" * 64,
            status="ready",
            text="",
            source=kw.pop("source", "upload"),
            created_by=f"user:{by}",
            origin=kw.pop("origin", "uploaded"),
            fields={},
            sensitive={},
            created_at=at,
            **kw,
        )
        db.add(f)
        await db.commit()
        return f.id


async def setup(client) -> dict:
    o = await office(client)
    ws = (await client.get("/api/auth/me")).json()["workspace"]["id"]
    async with SessionLocal() as db:
        w = await db.get(Workspace, ws)
        assert w is not None
        w.timezone = "Asia/Kuala_Lumpur"
        await db.commit()
    maju = o["branch"]["id"]
    b2 = (
        await client.post("/api/branches", json={"name": "Jaya Bhd"}, headers=csrf(client))
    ).json()
    fin = o["depts"]["Finance"]
    ops = o["depts"]["Operations"]
    staff = await as_role(client, "aina@example.com", "staff", branch_id=maju, department_id=fin)
    other = await as_role(client, "badrul@example.com", "staff", branch_id=maju, department_id=ops)
    return {
        "ws": ws,
        "maju": maju,
        "b2": b2["id"],
        "fin": fin,
        "ops": ops,
        "staff": staff,
        "other": other,
        "owner_id": await uid(client),
        "staff_id": await uid(staff),
        "other_id": await uid(other),
    }


def today_kl() -> date:
    return datetime.now(UTC).astimezone(KL).date()


async def test_periods_are_local_days_and_weeks_start_monday(client, llm, temporal):  # noqa: F811
    s = await setup(client)
    today = today_kl()
    week0 = today - timedelta(days=today.weekday())
    month0 = today.replace(day=1)
    owner = s["owner_id"]
    # 00:30 in Kuala Lumpur is 16:30 UTC the day before: still today here.
    rows = {
        "early today.pdf": local(today, 0, 30),
        "late yesterday.pdf": local(today - timedelta(days=1), 23, 30),
        "monday.pdf": local(week0, 0, 5),
        "sunday before.pdf": local(week0 - timedelta(days=1), 23, 55),
        "month start.pdf": local(month0, 0, 5),
        "last month end.pdf": local(month0 - timedelta(days=1), 23, 55),
        "long ago.pdf": local(today - timedelta(days=80), 12),
    }
    for name, at in rows.items():
        await put(s["ws"], name, owner, at, branch_id=s["maju"], library=True, size=100)

    def count(lo: datetime) -> int:
        return sum(1 for at in rows.values() if lo <= at < local(today + timedelta(days=1), 0))

    r = await client.get(URL)
    assert r.status_code == 200, r.text
    d = r.json()
    assert d["whole"] is True
    assert d["period"]["timezone"] == "Asia/Kuala_Lumpur"
    assert d["period"]["week_start"] == week0.isoformat()
    assert date.fromisoformat(d["period"]["week_start"]).weekday() == 0  # Monday
    n_today = count(local(today, 0))  # on a Monday or the 1st, more than "early today"
    assert d["cards"]["today"] == {"files": n_today, "size": 100 * n_today, "pages": 0}
    assert d["cards"]["week"]["files"] == count(local(week0, 0))
    assert d["cards"]["month"]["files"] == count(local(month0, 0))
    assert d["cards"]["period"]["files"] == d["cards"]["month"]["files"]  # default: this month
    assert d["cards"]["period"]["people"] == 1

    # Today: one file, and one day on the chart.
    d = (await client.get(URL, params={"period": "today"})).json()
    today_names = {n for n, at in rows.items() if at >= local(today, 0)}
    assert {x["name"] for x in d["uploads"]["rows"]} == today_names
    assert [x["day"] for x in d["daily"]] == [today.isoformat()]

    # A custom period: every day listed, empty ones too, counted on the local day.
    start = today - timedelta(days=1)
    d = (
        await client.get(
            URL, params={"period": "custom", "from": start.isoformat(), "to": today.isoformat()}
        )
    ).json()
    assert d["period"]["days"] == 2
    by_day = {x["day"]: x["files"] for x in d["daily"]}
    assert by_day[today.isoformat()] >= 1
    assert by_day[start.isoformat()] >= 1  # late yesterday
    assert sum(by_day.values()) == d["cards"]["period"]["files"]

    # A custom period needs both dates, in order, and at most 366 days.
    r = await client.get(URL, params={"period": "custom"})
    assert r.status_code == 422 and r.json()["code"] == "bad_period"
    r = await client.get(
        URL, params={"period": "custom", "from": today.isoformat(), "to": start.isoformat()}
    )
    assert r.status_code == 422
    r = await client.get(
        URL,
        params={"period": "custom", "from": "2024-01-01", "to": today.isoformat()},
        headers={"x-lang": "ms"},
    )
    assert r.status_code == 422 and "366" in r.json()["message"]


async def test_filters_search_sort_and_paging(client, llm, temporal):  # noqa: F811
    s = await setup(client)
    today = today_kl()
    noon = local(today, 12)
    owner, aina = s["owner_id"], s["staff_id"]
    maju, fin = s["maju"], s["fin"]
    await put(s["ws"], "Budget 2027.xlsx", owner, noon, branch_id=maju, library=True, size=5000)
    await put(
        s["ws"],
        "Policy.pdf",
        owner,
        noon + timedelta(minutes=1),
        branch_id=maju,
        department_id=fin,
        library=True,
        folder="Policies/HR",
        size=200,
    )
    await put(s["ws"], "Photo.JPG", aina, noon + timedelta(minutes=2), branch_id=maju, size=300)
    await put(s["ws"], "notes", aina, noon + timedelta(minutes=3), branch_id=maju, size=10)
    # Not uploads: what an AI made, and a saved copy a person made.
    await put(s["ws"], "AI report.pdf", owner, noon, origin="agent", source="generated")
    await put(s["ws"], "Saved copy.docx", owner, noon, origin="person", source="generated")

    d = (await client.get(URL)).json()
    names = {x["name"] for x in d["uploads"]["rows"]}
    assert names == {"Budget 2027.xlsx", "Policy.pdf", "Photo.JPG", "notes"}
    assert d["cards"]["today"] == {"files": 4, "size": 5510, "pages": 0}
    types = {t["type"]: t["files"] for t in d["types"]}
    assert types == {"sheet": 1, "pdf": 1, "image": 1, "other": 1}
    assert type_of_name("Photo.JPG") == "image" and type_of_name("notes") == "other"
    # Top uploaders: two each; the bigger total first. Names come with them.
    top = [(t["name"], t["files"], t["size"]) for t in d["top"]]
    assert top == [("Owner One", 2, 5200), ("Aina", 2, 310)]
    assert {p["user_id"] for p in d["people"]} == {owner, aina}
    places = {(p["branch_name"], p["department_name"]): p["files"] for p in d["places"]}
    assert places[("MAJU SDN BHD", None)] == 3 and places[("MAJU SDN BHD", "Finance")] == 1
    folders = {x["folder"]: x["files"] for x in d["folders"]}
    assert folders == {"": 3, "Policies": 1}

    async def names_for(**params) -> list[str]:
        r = await client.get(URL, params=params)
        assert r.status_code == 200, r.text
        return sorted(x["name"] for x in r.json()["uploads"]["rows"])

    assert await names_for(uploader=aina) == ["Photo.JPG", "notes"]
    assert await names_for(q="budget") == ["Budget 2027.xlsx"]
    assert await names_for(q="ain") == ["Photo.JPG", "notes"]  # the uploader's name
    assert await names_for(q="100%") == []  # wildcards are plain characters
    assert await names_for(type="image") == ["Photo.JPG"]
    assert await names_for(department_id=fin) == ["Policy.pdf"]
    assert await names_for(department_id="none", branch_id=maju) == [
        "Budget 2027.xlsx",
        "Photo.JPG",
        "notes",
    ]
    assert await names_for(branch_id=s["b2"]) == []
    assert await names_for(folder="Policies") == ["Policy.pdf"]
    assert (await client.get(URL, params={"type": "nope"})).status_code == 422
    # The cards follow the filters too.
    d = (await client.get(URL, params={"uploader": aina})).json()
    assert d["cards"]["today"]["files"] == 2 and d["cards"]["period"]["people"] == 1

    # Sorting and paging.
    d = (await client.get(URL, params={"sort": "size", "dir": "asc", "size": 5})).json()
    assert [x["name"] for x in d["uploads"]["rows"]] == [
        "notes",
        "Policy.pdf",
        "Photo.JPG",
        "Budget 2027.xlsx",
    ]
    for i in range(8):
        await put(s["ws"], f"Batch {i}.txt", aina, noon - timedelta(minutes=i), branch_id=maju)
    d = (await client.get(URL, params={"size": 5, "page": 3})).json()
    up = d["uploads"]
    assert up["total"] == 12 and up["page"] == 3 and len(up["rows"]) == 2
    d = (await client.get(URL, params={"size": 5, "page": 99})).json()
    assert d["uploads"]["page"] == 3  # past the end: the last page
    d = (await client.get(URL, params={"sort": "uploader", "dir": "asc", "size": 100})).json()
    who = [x["uploader_name"] for x in d["uploads"]["rows"]]
    assert who == sorted(who, key=str.casefold)
    d = (await client.get(URL, params={"sort": "name", "dir": "desc", "size": 100})).json()
    got = [x["name"].lower() for x in d["uploads"]["rows"]]
    assert got == sorted(got, reverse=True)


async def test_staff_see_only_what_they_may_open(client, llm, temporal):  # noqa: F811
    s = await setup(client)
    today = today_kl()
    noon = local(today, 12)
    owner, aina, badrul = s["owner_id"], s["staff_id"], s["other_id"]
    maju = s["maju"]
    await put(s["ws"], "Maju handbook.pdf", owner, noon, branch_id=maju, library=True)
    await put(s["ws"], "Aina own.xlsx", aina, noon, branch_id=maju)
    # Not for Aina: another company's Library, a restricted unit file, Badrul's own upload.
    await put(s["ws"], "JAYA-SECRET.pdf", owner, noon, branch_id=s["b2"], library=True)
    await put(
        s["ws"],
        "OPS-RESTRICTED.pdf",
        owner,
        noon,
        branch_id=maju,
        department_id=s["ops"],
        library=True,
        restricted=True,
    )
    await put(s["ws"], "BADRUL-OWN.docx", badrul, noon, branch_id=maju)

    staff = s["staff"]
    r = await staff.get(URL, params={"period": "today"})
    assert r.status_code == 200, r.text
    d = r.json()
    assert d["whole"] is False
    assert sorted(x["name"] for x in d["uploads"]["rows"]) == ["Aina own.xlsx", "Maju handbook.pdf"]
    assert d["cards"]["today"]["files"] == 2
    assert {t["user_id"] for t in d["top"]} == {owner, aina}
    assert {p["user_id"] for p in d["people"]} == {owner, aina}
    assert {p["branch_id"] for p in d["places"]} == {maju}
    for secret in ("JAYA-SECRET", "OPS-RESTRICTED", "BADRUL-OWN", "JAYA BHD", "Badrul", badrul):
        assert secret not in r.text, secret
    # The same files as the Library's own list for them.
    listed = {f["name"] for f in (await staff.get("/api/files")).json()}
    assert {x["name"] for x in d["uploads"]["rows"]} <= listed
    # Asking for what they cannot see gives nothing, not a hint.
    d = (await staff.get(URL, params={"uploader": badrul})).json()
    assert d["cards"]["month"]["files"] == 0 and d["uploads"]["rows"] == []
    d = (await staff.get(URL, params={"q": "secret"})).json()
    assert d["uploads"]["rows"] == [] and d["top"] == []

    # The owner sees the whole Library.
    d = (await client.get(URL, params={"period": "today"})).json()
    assert d["cards"]["today"]["files"] == 5

    # A deleted file is gone for good: no longer counted.
    own = next(x for x in d["uploads"]["rows"] if x["name"] == "Aina own.xlsx")
    r = await staff.delete(
        f"/api/files/{own['id']}", headers={**csrf(staff), "content-type": "application/json"}
    )
    assert r.status_code == 204, r.text
    d = (await staff.get(URL, params={"period": "today"})).json()
    assert [x["name"] for x in d["uploads"]["rows"]] == ["Maju handbook.pdf"]
    async with SessionLocal() as db:
        assert await db.scalar(select(DocFile.id).where(DocFile.id == own["id"])) is None

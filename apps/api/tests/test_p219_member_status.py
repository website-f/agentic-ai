"""P219: who can clock in and who has logged in, in the Members list and as two Excel files. Prima
says who clocks and when; the sign-ins are the office's own. Made-up people only."""

import io
import json
from datetime import UTC, datetime, timedelta

import pytest
from openpyxl import load_workbook
from sqlalchemy import select, update

from agentic.core.db import SessionLocal
from agentic.models import PrimaLink, User, Workspace
from agentic.prima import client as prima
from agentic.prima import routes

from .test_office_roles import as_role, member, office

NOW = datetime.now(UTC)


@pytest.fixture
async def crew(client, monkeypatch):
    """The owner, and five people: one clocks in, one never did, one never signed in, one is
    switched off, one is closed in Prima."""
    o = await office(client)
    owner = (await client.get("/api/auth/me")).json()["user"]["id"]
    names = ("melati", "kenanga", "mawar", "teratai", "cempaka")
    place = {"branch_id": o["branch"]["id"], "department_id": o["depts"]["Operations"]}
    people = {n: await member(client, f"{n}@example.com", "staff", **place) for n in names}
    ids = {n: p["member"]["user_id"] for n, p in people.items()}
    async with SessionLocal() as db:
        for n in ("melati", "kenanga"):
            await db.execute(update(User).where(User.id == ids[n]).values(last_login_at=NOW))
        for n in ("teratai", "cempaka"):
            await db.execute(update(User).where(User.id == ids[n]).values(is_active=False))
        await db.commit()

    def acc(uid: str, **kw) -> prima.ClockAccount:
        base = {"clocks": True, "closed": False}
        return prima.ClockAccount(id=prima.own_account_id(uid), **{**base, **kw})

    seen = prima.ClockStatus(
        accounts=(
            acc(owner, clocks=False),
            acc(ids["melati"], first=NOW - timedelta(days=9), last=NOW, days=5),
            acc(ids["kenanga"]),
            acc(ids["mawar"]),
            acc(ids["teratai"]),
            acc(ids["cempaka"], closed=True),
            acc("gone"),  # a Prima account whose member was taken out
        ),
        no_account=(prima.NoAccount(id="pr-1", name="Seroja", title="Clerk", company="Contoh"),),
    )
    answers = {"clock": seen}

    async def clock_status():
        if answers["clock"] is None:
            raise prima.PrimaError(503, "down")
        return answers["clock"]

    monkeypatch.setattr(prima, "enabled", lambda ws=None: True)

    async def staff():
        base = {"title": "Clerk", "role": "pwvsb_officer", "entra_oid": None, "can_sign_in": True}
        return [
            prima.StaffRecord(
                id=prima.own_account_id("gone"), name="Raflesia", company_ids=("co",), **base
            )
        ]

    async def companies():
        return [prima.Company(id="co", name="Contoh Jaya")]

    monkeypatch.setattr(prima, "staff", staff)
    monkeypatch.setattr(prima, "companies", companies)
    monkeypatch.setattr(prima, "clock_status", clock_status)
    return {"ids": ids, "owner": owner, "place": place, "answers": answers}


async def test_the_status_of_every_member(client, crew):
    r = await client.get("/api/members/status")
    assert r.status_code == 200, r.text
    assert r.json()["prima"] is True
    by = {s["user_id"]: s for s in r.json()["items"]}
    ids = crew["ids"]
    assert {n: by[i]["clock"] for n, i in ids.items()} == {
        "melati": "clocks",
        "kenanga": "ready",
        "mawar": "never_signed_in",
        "teratai": "off",
        "cempaka": "closed",
    }
    assert by[crew["owner"]]["clock"] == "not_needed"
    assert by[ids["melati"]]["clocked_today"] and by[ids["melati"]]["days_clocked"] == 5
    assert [by[ids[n]]["login"] for n in ("melati", "mawar", "teratai")] == [
        "signed_in",
        "never",
        "off",
    ]


async def test_a_person_with_two_sign_ins_counts_once(client, crew):
    """The personal email is used, the company one is old: one person, by the one in use."""
    ids = crew["ids"]
    async with SessionLocal() as db:
        ws = (await db.scalars(select(Workspace.id))).first()
        for n in ("mawar", "teratai"):  # both open Melati's Prima account
            link = {"workspace_id": ws, "user_id": ids[n], "how": "same", "linked_by": "test"}
            to = prima.own_account_id(ids["melati"])
            db.add(PrimaLink(prima_user_id=to, prima_name="Melati", **link))
        await db.commit()
    by = {s["user_id"]: s for s in (await client.get("/api/members/status")).json()["items"]}
    assert by[ids["melati"]]["clock"] == "clocks" and by[ids["mawar"]]["clock"] == "second"
    # Switched off here and their own Prima account is still open: that one needs a look.
    assert by[ids["teratai"]]["clock"] == "off"
    book = load_workbook(
        io.BytesIO((await client.get("/api/members/status/clock-in.xlsx")).content)
    )
    count = {x["Item"].strip(): x["People"] for x in _table(book, "Summary")}
    assert count["Second sign-ins of the same person (left out of this file)"] == 1
    assert "Mawar" not in {x["Name"] for x in _table(book, "All staff")}


async def test_prima_away_still_shows_the_log_ins(client, crew):
    crew["answers"]["clock"] = None
    out = (await client.get("/api/members/status")).json()
    assert out["prima"] is False and {s["clock"] for s in out["items"]} == {"unknown"}
    assert any(s["login"] == "signed_in" for s in out["items"])
    r = await client.get("/api/members/status/clock-in.xlsx")
    first = load_workbook(io.BytesIO(r.content))["Summary"]["A5"].value
    assert first.startswith("Prima did not answer")


def _table(book, name: str) -> list[dict]:
    rows = list(book[name].iter_rows(min_row=4, values_only=True))
    return [dict(zip(rows[0], x, strict=True)) for x in rows[1:]]


async def test_the_clock_in_file(client, crew):
    r = await client.get("/api/members/status/clock-in.xlsx")
    assert r.status_code == 200 and "clock-in-status-" in r.headers["content-disposition"]
    book = load_workbook(io.BytesIO(r.content))
    count = {x["Item"].strip(): x["People"] for x in _table(book, "Summary")}
    assert count["Staff who should clock in"] == 5 and count["Can clock in"] == 3
    assert count["of them: can, but never did"] == 2
    assert count["Cannot clock in: sign-in is off"] == 1
    assert count["Cannot clock in: Prima account, but no log-in here"] == 1
    assert count["Closed accounts (left out of this file)"] == 1
    everyone = {x["Name"]: x for x in _table(book, "All staff")}
    assert "Cempaka" not in everyone  # closed: only counted
    assert everyone["Melati"]["Can clock in"] == "Yes"
    assert isinstance(everyone["Melati"]["Last clock-in"], datetime)  # a real date, to sort by
    assert everyone["Teratai"]["Can clock in"] == "No" and everyone["Teratai"]["What to do"]
    assert {x["Name"] for x in _table(book, "To follow up")} == {"Kenanga", "Mawar", "Teratai"}
    assert [(x["Name"], x["Company"]) for x in _table(book, "Not in the list")] == [
        ("Raflesia", "Contoh Jaya"),
        ("Seroja", "Contoh"),
    ]
    assert not book["All staff"].protection.sheet  # it can be edited


async def test_the_log_in_file(client, crew):
    r = await client.get("/api/members/status/log-in.xlsx")
    assert r.status_code == 200 and "log-in-status-" in r.headers["content-disposition"]
    book = load_workbook(io.BytesIO(r.content))
    assert book.sheetnames == [
        "Summary",
        "All users",
        "Logged in",
        "Not logged in",
        "Refused emails",
    ]
    yes = {x["Name"] for x in _table(book, "Logged in")}
    no = {x["Name"]: x["Log-in status"] for x in _table(book, "Not logged in")}
    assert {"Melati", "Kenanga"} <= yes
    never = "Never logged in"  # the owner set this office up and never logged in either
    assert no == {"Mawar": never, "Owner One": never, "Teratai": "Sign-in switched off"}
    assert len(_table(book, "All users")) == len(yes) + len(no) == int(r.headers["x-report-rows"])


async def test_only_who_manages_members(client, crew):
    staff = await as_role(client, "seri@example.com", "staff", **crew["place"])
    try:
        for path in ("", "/clock-in.xlsx", "/log-in.xlsx"):
            assert (await staff.get(f"/api/members/status{path}")).status_code == 403
    finally:
        await staff.aclose()


def test_the_ai_never_gets_a_face():
    from agentic.agents.prima_tools import _shown

    value = {"face": {"status": "approved", "photo": "data:image/jpeg;base64,QUJD"}, "days": 3}
    out = _shown(prima.Answer(200, "application/json", json.dumps(value).encode()), {})
    assert "QUJD" not in out and "(photo)" in out and "approved" in out
    paths = [str(r["path"]) for r in routes.catalog()]
    assert "api/staff-clock-faces" not in paths and "api/staff-clock-person/:userId" in paths

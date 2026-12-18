"""P155: Sign-in and usage. Sign-in tries are kept (never a password), screen time counts one
minute a minute, the report sorts people into states and filters, exports, and only the people who
manage members read it (a Prima-only person still sends their heartbeat)."""

import csv
import io
from datetime import timedelta

from openpyxl import load_workbook
from sqlalchemy import select, update

from agentic.core.access import prima_only_allows
from agentic.core.db import SessionLocal
from agentic.core.valkey import valkey
from agentic.models import Membership, User
from agentic.usage import activity
from agentic.usage.models import SigninAttempt, UserActivityDay

from .conftest import csrf, setup_owner
from .test_office_roles import PW, as_role, member

OWNER_PW = "correct-horse-battery"
WRONG = "Wrong-Secret-99x"


async def _attempts() -> list[SigninAttempt]:
    async with SessionLocal() as db:
        return list((await db.scalars(select(SigninAttempt).order_by(SigninAttempt.id))).all())


async def _beat(c, where: str = "office"):
    return await c.post("/api/activity/beat", json={"where": where}, headers=csrf(c))


def _row(out: dict, email: str) -> dict:
    return next(r for r in out["items"] if r["email"] == email)


async def test_failed_and_good_sign_ins_are_kept_never_the_password(client):
    owner = await setup_owner(client)
    r = await client.post("/api/auth/login", json={"email": "owner@example.com", "password": WRONG})
    assert r.status_code == 401
    r = await client.post(
        "/api/auth/login", json={"email": "Nobody@Example.com", "password": WRONG}
    )
    assert r.status_code == 401
    r = await client.post(
        "/api/auth/login", json={"email": "owner@example.com", "password": OWNER_PW}
    )
    assert r.status_code == 200, r.text

    rows = await _attempts()
    assert [(a.method, a.ok, a.reason) for a in rows] == [
        ("password", False, "bad_password"),
        ("password", False, "unknown_email"),
        ("password", True, "ok"),
    ]
    bad, unknown, good = rows
    assert bad.user_id == owner["user"]["id"] and bad.workspace_id == owner["workspace"]["id"]
    assert unknown.user_id is None and unknown.email == "nobody@example.com"
    assert good.user_id == owner["user"]["id"]
    for a in rows:  # no password, good or bad, anywhere in a row
        values = " ".join(str(getattr(a, c.key)) for c in SigninAttempt.__table__.columns)
        assert WRONG not in values and OWNER_PW not in values

    # Locked after too many: kept as "locked".
    for _ in range(6):
        await client.post("/api/auth/login", json={"email": "owner@example.com", "password": WRONG})
    assert (await _attempts())[-1].reason == "locked"


async def test_a_beat_counts_at_most_one_minute_a_minute(client):
    owner = await setup_owner(client)
    uid = owner["user"]["id"]
    assert (await _beat(client)).json() == {"counted": True}
    assert (await _beat(client, "prima")).json() == {"counted": False}  # same minute, other app

    # Prima calls are counted by the office's proxy and moved into the day on the next beat.
    await activity.count_call(owner["workspace"]["id"], uid, "prima")
    await activity.count_call(owner["workspace"]["id"], uid, "prima")
    await valkey().delete(f"activity:beat:{uid}")  # a minute later
    assert (await _beat(client, "prima")).json() == {"counted": True}

    async with SessionLocal() as db:
        day = await db.scalar(select(UserActivityDay).where(UserActivityDay.user_id == uid))
        user = await db.get(User, uid)
    assert day is not None and day.active_seconds == 120 and day.beats == 2
    assert day.prima_calls == 2 and day.first_at <= day.last_at
    assert user is not None and user.last_seen_at is not None

    r = await client.post("/api/activity/beat", json={"where": "elsewhere"}, headers=csrf(client))
    assert r.status_code == 422


async def test_the_report_sorts_people_into_states_and_filters_them(client):
    owner = await setup_owner(client)
    ws = owner["workspace"]["id"]
    await member(client, "nadia@example.com", "admin")  # never signs in
    worker = await as_role(client, "amir@example.com", "admin")  # signs in and works
    idle = await as_role(client, "siti@example.com", "admin")  # signed in, then nothing
    await as_role(client, "off@example.com", "admin")  # switched off below
    try:
        assert (await _beat(worker)).json()["counted"]
        assert (await _beat(client)).json()["counted"]  # the owner (signed in at setup) works
        # Siti's sign-in was long ago; a wrong password since and nothing that worked.
        async with SessionLocal() as db:
            await db.execute(
                update(User)
                .where(User.email == "siti@example.com")
                .values(last_login_at=User.last_login_at - timedelta(days=60))
            )
            await db.execute(
                update(User).where(User.email == "off@example.com").values(is_active=False)
            )
            await db.execute(
                SigninAttempt.__table__.delete().where(SigninAttempt.email == "siti@example.com")
            )
            await db.commit()
        r = await idle.post(
            "/api/auth/login", json={"email": "siti@example.com", "password": WRONG}
        )
        assert r.status_code == 401
        r = await client.post(
            "/api/auth/login", json={"email": "ghost@example.com", "password": WRONG}
        )

        out = (await client.get("/api/members/usage", params={"period": "7d"})).json()
        states = {r["email"]: r["state"] for r in out["items"]}
        assert states["nadia@example.com"] == "never_signed_in"
        assert states["amir@example.com"] == "active"
        assert states["siti@example.com"] == "has_issues"
        assert states["off@example.com"] == "cannot_sign_in"
        siti = _row(out, "siti@example.com")
        assert siti["issues"] == ["failed_signins"] and siti["failed_attempts"] == 1
        assert siti["last_failure_reason"] == "bad_password"
        assert _row(out, "amir@example.com")["active_seconds"] == 60
        assert out["summary"]["everyone"] == 5 and out["summary"]["disabled"] == 1
        assert out["summary"]["never_signed_in"] == 1 and out["summary"]["issues"] == 1
        assert [u["email"] for u in out["unknown"]] == ["ghost@example.com"]
        assert out["reasons"]["bad_password"]

        def emails(o):
            return sorted(r["email"] for r in o["items"])

        got = (await client.get("/api/members/usage", params={"status": "never_signed_in"})).json()
        assert emails(got) == ["nadia@example.com"] and got["total"] == 1
        got = (await client.get("/api/members/usage", params={"issue": "failed_signins"})).json()
        assert emails(got) == ["siti@example.com"]
        # P159: several picks in one filter add up (never signed in OR having issues).
        got = (
            await client.get("/api/members/usage", params={"status": "never_signed_in,issues"})
        ).json()
        assert emails(got) == ["nadia@example.com", "siti@example.com"]
        got = (
            await client.get(
                "/api/members/usage",
                params={"status": "never_signed_in,issues", "issue": "failed_signins"},
            )
        ).json()
        assert emails(got) == ["siti@example.com"]  # and across filters they narrow
        got = (await client.get("/api/members/usage", params={"q": "AMIR"})).json()
        assert emails(got) == ["amir@example.com"]
        got = (await client.get("/api/members/usage", params={"seen": "never"})).json()
        assert emails(got) == ["nadia@example.com"]
        got = (
            await client.get(
                "/api/members/usage", params={"sort": "screen_time", "dir": "desc", "page_size": 2}
            )
        ).json()
        assert got["items"][0]["email"] == "amir@example.com" and got["total"] == 5
        assert len(got["items"]) == 2

        # One person's log: the tries, their sign-in audit rows and the screen time per day.
        sid = siti["user_id"]
        log = (await client.get(f"/api/members/usage/{sid}/log", params={"period": "7d"})).json()
        assert [a["reason"] for a in log["attempts"]] == ["bad_password"]
        assert log["attempts"][0]["reason_text"] == "Wrong password"
        amir = _row(out, "amir@example.com")["user_id"]
        log = (await client.get(f"/api/members/usage/{amir}/log")).json()
        assert [d["active_seconds"] for d in log["days"]] == [60]
        assert any(x["action"] == "auth.login" for x in log["audit"])
        r = await client.get("/api/members/usage/us_nobody/log")
        assert r.status_code == 404
        assert ws
    finally:
        for c in (worker, idle):
            await c.aclose()


async def test_exports_follow_the_filters(client):
    await setup_owner(client)
    await member(client, "nadia@example.com", "admin")
    assert (await _beat(client)).json()["counted"]  # the owner is active
    r = await client.get("/api/members/usage/report.xlsx", params={"period": "30d"})
    assert r.status_code == 200, r.text
    book = load_workbook(io.BytesIO(r.content))
    assert book.sheetnames == ["Summary", "People", "By email domain", "Unknown emails"]
    people = list(book["People"].iter_rows(values_only=True))
    assert people[0][0] == "Name" and len(people) == 3  # heading, owner, Nadia

    r = await client.get("/api/members/usage/report.csv", params={"status": "never_signed_in"})
    assert r.status_code == 200 and r.headers["content-type"].startswith("text/csv")
    lines = list(csv.reader(io.StringIO(r.text.lstrip("﻿"))))
    assert lines[0][0] == "Name" and [x[1] for x in lines[1:]] == ["nadia@example.com"]
    assert lines[1][lines[0].index("State")] == "Never signed in"


async def test_p208_custom_reports_hold_everyone_and_how_they_sign_in(client):
    """P208 (Fitri, 18 Dec 2026): the file holds every person (not a page of 25), a custom report
    holds the columns asked for, and "Sign-in email" says how each person signs in."""
    owner = await setup_owner(client)
    ws = owner["workspace"]["id"]
    for i in range(27):
        await member(client, f"p{i:02d}@example.com", "admin")
    async with SessionLocal() as db:
        nadia = await db.scalar(select(User.id).where(User.email == "p00@example.com"))
        for method in ("microsoft", "microsoft", "code"):
            db.add(
                SigninAttempt(
                    workspace_id=ws,
                    email="p00@example.com",
                    user_id=nadia,
                    method=method,
                    ok=True,
                    reason="ok",
                )
            )
        await db.commit()

    out = (await client.get("/api/members/usage", params={"q": "p00@"})).json()
    row = _row(out, "p00@example.com")
    assert row["ok_signins"] == 3 and row["signins_by"] == {"microsoft": 2, "code": 1}

    r = await client.get("/api/members/usage/report.csv", params={"period": "30d"})
    assert r.status_code == 200 and r.headers["x-report-rows"] == "28"  # 27 + the owner
    lines = list(csv.reader(io.StringIO(r.text.lstrip("﻿"))))
    assert len(lines) == 29
    assert "Signs in with (in the period)" in lines[0]

    r = await client.get(
        "/api/members/usage/report.xlsx",
        params={"preset": "signin_email", "title": "Sign-in email", "q": "p00@"},
    )
    assert r.status_code == 200, r.text
    assert 'filename="sign-in-email-' in r.headers["content-disposition"]
    book = load_workbook(io.BytesIO(r.content))
    people = list(book["People"].iter_rows(values_only=True))
    head = list(people[0])
    assert head[:2] == ["Name", "Email"] and "Screen time" not in head
    line = dict(zip(head, people[1], strict=True))
    assert line["Signs in with (in the period)"] == "Microsoft, Email code"
    assert line["Sign-ins with Microsoft"] == 2 and line["Sign-ins with an email code"] == 1
    summary = {k: v for k, v in book["Summary"].iter_rows(values_only=True)}
    assert summary["Report"] == "Sign-in email"
    domains = list(book["By email domain"].iter_rows(values_only=True))
    assert domains[1][0] == "example.com" and domains[1][2] == 1

    r = await client.get(
        "/api/members/usage/report.csv", params={"columns": "email,nope,name,email"}
    )
    lines = list(csv.reader(io.StringIO(r.text.lstrip("﻿"))))
    assert lines[0] == ["Email", "Name"]  # known keys, each once, in the order asked

    # P208b: the People sheet is in the order asked (name A to Z here), with filter arrows.
    r = await client.get(
        "/api/members/usage/report.xlsx", params={"sort": "name", "dir": "asc", "columns": "name"}
    )
    sheet = load_workbook(io.BytesIO(r.content))["People"]
    names = [x[0] for x in sheet.iter_rows(min_row=2, values_only=True)]
    assert names == sorted(names, key=str.lower) and len(names) == 28
    assert sheet.auto_filter.ref == "A1:A29"

    cols = (await client.get("/api/members/usage/columns")).json()
    keys = [c["key"] for c in cols["columns"]]
    assert "signs_in_with" in keys and set(cols["presets"]["signin_email"]) <= set(keys)


async def test_only_people_who_manage_members_read_it_and_prima_only_may_beat(client):
    await setup_owner(client)
    b = await client.post("/api/branches", json={"name": "Maju Sdn Bhd"}, headers=csrf(client))
    staff = await as_role(client, "staff@example.com", "staff", branch_id=b.json()["id"])
    hr = await as_role(client, "hr@example.com", "hr")
    prima = await as_role(client, "prima@example.com", "admin")
    try:
        assert (await staff.get("/api/members/usage")).status_code == 403
        assert (await staff.get("/api/members/usage/report.xlsx")).status_code == 403
        assert (await hr.get("/api/members/usage")).status_code == 200
        assert (await _beat(staff)).status_code == 200

        async with SessionLocal() as db:
            await db.execute(
                update(Membership)
                .where(
                    Membership.user_id
                    == select(User.id).where(User.email == "prima@example.com").scalar_subquery()
                )
                .values(access="prima_only")
            )
            await db.commit()
        assert prima_only_allows("POST", "/api/activity/beat")
        r = await _beat(prima, "prima")
        assert r.status_code == 200 and r.json()["counted"]
        assert (await prima.get("/api/members/usage")).status_code == 403
    finally:
        for c in (staff, hr, prima):
            await c.aclose()


async def test_a_reset_and_a_two_step_try_are_kept(client):
    await setup_owner(client)
    r = await client.post(
        "/api/auth/password-reset/confirm",
        json={"email": "owner@example.com", "code": "123456", "new_password": PW},
        headers=csrf(client),
    )
    assert r.status_code == 400
    r = await client.post(
        "/api/auth/login/2fa", json={"challenge": "nope", "code": "123456"}, headers=csrf(client)
    )
    assert r.status_code == 401
    rows = await _attempts()
    assert [(a.method, a.ok, a.reason) for a in rows] == [
        ("reset", False, "bad_reset_code"),
        ("2fa", False, "2fa_expired"),
    ]
    assert "123456" not in " ".join(str(a.reason) + str(a.email) for a in rows)


async def test_email_type_and_domain_filters_combine_with_the_rest(client):
    """P158: personal mailboxes (outlook.com, gmail.com ...) against company emails, each domain
    with its count, and both as filters that combine with the others (and the exports follow)."""
    await setup_owner(client)  # owner@example.com: a company email, active below
    b = (
        await client.post("/api/branches", json={"name": "Maju Sdn Bhd"}, headers=csrf(client))
    ).json()
    dept = b["departments"][0]["id"]
    await member(client, "ali@outlook.com", "staff", branch_id=b["id"])  # never signs in
    rina = await as_role(client, "rina@gmail.com", "admin")  # signs in and works
    await member(client, "zul@pwvsb.com", "staff", branch_id=b["id"], department_id=dept)
    try:
        assert (await _beat(rina)).json()["counted"]
        assert (await _beat(client)).json()["counted"]

        out = (await client.get("/api/members/usage")).json()
        kinds = {r["email"]: (r["email_domain"], r["email_kind"]) for r in out["items"]}
        assert kinds == {
            "owner@example.com": ("example.com", "company"),
            "ali@outlook.com": ("outlook.com", "personal"),
            "rina@gmail.com": ("gmail.com", "personal"),
            "zul@pwvsb.com": ("pwvsb.com", "company"),
        }
        assert out["summary"]["personal_email"] == 2 and out["summary"]["company_email"] == 2
        assert {(d["domain"], d["kind"], d["count"]) for d in out["domains"]} == {
            ("example.com", "company", 1),
            ("outlook.com", "personal", 1),
            ("gmail.com", "personal", 1),
            ("pwvsb.com", "company", 1),
        }
        personal = out["personal_domains"]
        assert personal == sorted(personal)
        assert {"outlook.com", "hotmail.com", "live.com", "gmail.com", "icloud.com"} <= set(
            personal
        )

        async def emails(**params) -> list[str]:
            r = await client.get("/api/members/usage", params=params)
            assert r.status_code == 200, r.text
            return sorted(x["email"] for x in r.json()["items"])

        assert await emails(email_kind="personal") == ["ali@outlook.com", "rina@gmail.com"]
        assert await emails(email_kind="company") == ["owner@example.com", "zul@pwvsb.com"]
        # Personal email + never signed in; company email + never signed in; personal + active.
        assert await emails(email_kind="personal", status="never_signed_in") == ["ali@outlook.com"]
        assert await emails(email_kind="company", status="never_signed_in") == ["zul@pwvsb.com"]
        assert await emails(email_kind="personal", state="active") == ["rina@gmail.com"]
        assert await emails(email_kind="company", seen="never") == ["zul@pwvsb.com"]
        # Domains: a comma list, any case; with a kind that rules them out, nobody.
        assert await emails(domain="outlook.com, PWVSB.com") == ["ali@outlook.com", "zul@pwvsb.com"]
        assert await emails(domain="outlook.com", email_kind="company") == []
        assert await emails(domain="nowhere.example") == []
        # Companies and departments take a list too ("none": not placed).
        assert await emails(company=b["id"]) == ["ali@outlook.com", "zul@pwvsb.com"]
        assert await emails(company="none") == ["owner@example.com", "rina@gmail.com"]
        assert len(await emails(company=f"{b['id']},none")) == 4
        assert await emails(department=dept) == ["zul@pwvsb.com"]
        assert len(await emails(department=f"{dept},none")) == 4
        assert await emails(company=b["id"], email_kind="personal") == ["ali@outlook.com"]
        assert len(await emails(email_kind="nonsense")) == 4  # an unknown kind is no filter
        got = (
            await client.get("/api/members/usage", params={"sort": "email_kind", "dir": "asc"})
        ).json()
        assert [r["email_kind"] for r in got["items"]] == [
            "personal",
            "personal",
            "company",
            "company",
        ]

        # The files follow the same filters.
        r = await client.get(
            "/api/members/usage/report.csv",
            params={"email_kind": "personal", "status": "never_signed_in"},
        )
        lines = list(csv.reader(io.StringIO(r.text.lstrip("﻿"))))
        head = lines[0]
        assert [x[1] for x in lines[1:]] == ["ali@outlook.com"]
        assert lines[1][head.index("Email domain")] == "outlook.com"
        assert lines[1][head.index("Email type")] == "Personal email"
        r = await client.get("/api/members/usage/report.xlsx", params={"domain": "gmail.com"})
        book = load_workbook(io.BytesIO(r.content))
        people = list(book["People"].iter_rows(values_only=True))
        assert [p[1] for p in people[1:]] == ["rina@gmail.com"]
        summary = dict(list(book["Summary"].iter_rows(values_only=True))[1:])
        assert summary["Personal email"] == 2 and summary["Company email"] == 2
        assert summary["Filter: Email domain"] == "gmail.com"
    finally:
        await rina.aclose()

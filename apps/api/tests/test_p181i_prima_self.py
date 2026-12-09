"""P181i (Fitri, 9 Dec 2026: "in Prima sometimes I see me as Fauzan"): everyone opens Prima as
their own record. Before, every owner, admin and the developer opened Prima as its top record
(the CEO's, Fauzan's), so they appeared and acted as him.

- Only the CEO record's own person opens Prima as it: its email (or Microsoft account) is surely
  theirs, or it is linked to them; never by name.
- Owners and admins open Prima as their own staff record (the matching every member gets) or
  their own Prima account (PWVSB central staff when they sit in no branch).
- The developer may still choose to open it as the CEO record: explicit, audited, shown in Prima
  (office.asTop, asTopKind), with the way back; the two-person check holds across it, with their
  own staff record as much as with an own account.
- The hidden auditor (P172) never opens Prima as anyone else.
- `python -m agentic.admin prima-relink` moves the people who opened as the CEO record before:
  dry run by default, then --apply, every change audited.
A fake Prima stands in (test_p106_prima_opens_as.FakePrima)."""

import pytest
from sqlalchemy import select

from agentic import admin
from agentic.core.db import SessionLocal
from agentic.models import Membership, PrimaLink, User, Workspace
from agentic.prima import client as prima

from . import test_p106_prima_opens_as as p106
from .conftest import csrf
from .test_agents import office
from .test_office_roles import member, signed_in
from .test_p106_prima_opens_as import _audits, _ids, _post, _put, fake  # noqa: F401


async def _two_branch_office(client) -> dict:
    o = await office(client)
    await client.post("/api/branches", json={"name": "Other Co"}, headers=csrf(client))
    r = await client.put(
        "/api/prima/companies", json={"companies": {o["branch"]["id"]: "co-maju"}},
        headers=csrf(client),
    )  # fmt: skip
    assert r.status_code == 200, r.text
    return o


async def _make_developer(email: str, hidden: bool = False) -> None:
    async with SessionLocal() as db:
        u = await db.scalar(select(User).where(User.email == email))
        u.is_developer = True
        u.hidden = hidden
        await db.commit()


async def test_only_the_ceo_s_own_person_opens_prima_as_the_ceo(client, fake):  # noqa: F811
    await _two_branch_office(client)
    fz = await member(client, "fauzan@example.com", "owner")  # the CEO record has this email
    look = await member(client, "fauzan@lookalike.example", "admin")  # named "Fauzan" too
    adm = await member(client, "nabilah@example.com", "admin")
    owner_id, ws = await _ids("owner@example.com")
    fz_id, _ = await _ids("fauzan@example.com")
    look_id, _ = await _ids("fauzan@lookalike.example")
    adm_id, _ = await _ids("nabilah@example.com")

    # The owner: their own account (no staff record of theirs), PWVSB central staff.
    me = (await client.get("/api/prima/api/me")).json()
    assert me["user"]["id"] == f"u-off-{owner_id}" and me["office"]["asTop"] is False
    acc = [a for a in fake.accounts() if a["officeUserId"] == owner_id][-1]
    assert acc["companyIds"] == ["pwvsb"] and acc["role"] == "pwvsb_officer"

    # Fauzan: the CEO record is his (its email is his sign-in email): linked to it, saved.
    c = await signed_in("fauzan@example.com", fz["temp_password"])
    try:
        me = (await c.get("/api/prima/api/me")).json()
        assert me["user"]["id"] == "u-ceo" and me["office"]["asTop"] is False
        r = await _post(c, "api/claims", {"amount": 5})
        assert r.json()["as"] == "u-ceo"
    finally:
        await c.aclose()
    async with SessionLocal() as db:
        lk = await db.get(PrimaLink, (ws, fz_id))
        assert lk.prima_user_id == "u-ceo" and lk.linked_by == prima.TOP_SELF_LINK
    links = await _audits("prima.link")
    assert any(a.target == fz_id and "top record" in (a.note or "") for a in links)

    # Same name as the CEO, another email: never the CEO record; nor any admin.
    for email, temp, uid in (
        ("fauzan@lookalike.example", look["temp_password"], look_id),
        ("nabilah@example.com", adm["temp_password"], adm_id),
    ):
        c = await signed_in(email, temp)
        try:
            me = (await c.get("/api/prima/api/me")).json()
            assert me["user"]["id"] == f"u-off-{uid}", (email, me["user"])
            assert me["office"]["asTop"] is False
        finally:
            await c.aclose()
    # Nothing went through a shared record, so nothing is logged as one.
    assert await _audits("prima.recorded") == []

    # The owner's Prima page: nobody opens as the CEO; owners and admins may be linked.
    d = (await client.get("/api/prima/people")).json()
    assert {p["opens_as"] for p in d["people"]} == {None}
    r = await client.post(
        "/api/prima/people/link", json={"user_id": adm_id, "prima_user_id": "u-hr"},
        headers=csrf(client),
    )  # fmt: skip
    assert r.status_code == 200, r.text


async def test_the_developer_may_choose_the_ceo_record_with_the_way_back(client, fake):  # noqa: F811
    await _two_branch_office(client)
    owner_id, ws = await _ids("owner@example.com")
    await _make_developer("owner@example.com")
    # Her own staff record (the owner linked it): her own record by default.
    r = await client.post(
        "/api/prima/people/link", json={"user_id": owner_id, "prima_user_id": "u-hr"},
        headers=csrf(client),
    )  # fmt: skip
    assert r.status_code == 200, r.text
    me = (await client.get("/api/prima/api/me")).json()
    assert me["user"]["id"] == "u-hr" and me["office"]["asTop"] is False
    assert (await client.get("/api/prima/chart-self")).json() == {"shared": False, "prima_id": None}

    # By choice, the CEO record: shown as such, and her own link kept.
    r = await _put(client, opens_as="top", department=None)
    assert r.status_code == 200 and r.json()["opens_as"] == "top", r.text
    me = (await client.get("/api/prima/api/me")).json()
    assert me["user"]["id"] == "u-ceo"
    assert me["office"]["asTop"] is True and me["office"]["asTopKind"] == "ceo"
    async with SessionLocal() as db:
        assert (await db.get(PrimaLink, (ws, owner_id))).prima_user_id == "u-hr"
        assert owner_id in prima.borrowers(await db.get(Workspace, ws))
    assert (await client.get("/api/prima/chart-self")).json()["shared"] is True
    d = (await client.get("/api/prima/people")).json()
    assert next(p for p in d["people"] if p["user_id"] == owner_id)["opens_as"] == "ceo"

    # Two people, with her own staff record too: through the CEO record she never OKs what she
    # loaded as herself (before P181i only an own account counted).
    fake.loads = [
        {"id": "oimp-1", "byId": "u-hr", "by": "Hana HR"},
        {"id": "oimp-2", "byId": "u-x", "by": "Someone"},
    ]
    r = await _post(client, "api/org/import-loads/oimp-1/ok", {"comment": "fine"})
    assert r.status_code == 403 and r.json()["code"] == "own_work"
    r = await _post(client, "api/org/import-loads/oimp-2/ok", {"comment": "fine"})
    assert r.status_code == 200 and r.json()["as"] == "u-ceo"
    rows = await _audits("prima.recorded")
    assert [(x.actor, x.target) for x in rows] == [(f"user:{owner_id}", "u-ceo")]

    # One click back (what Prima's band does): her own record again.
    r = await _put(client, opens_as="own", department=None)
    assert r.status_code == 200 and r.json()["opens_as"] == "own"
    async with SessionLocal() as db:
        assert owner_id not in prima.borrowers(await db.get(Workspace, ws))
    me = (await client.get("/api/prima/api/me")).json()
    assert me["user"]["id"] != "u-ceo" and me["office"]["asTop"] is False
    rows = await _audits("prima.opens_as")
    assert [(x.before["opens_as"], x.after["opens_as"]) for x in rows] == [
        ("own", "top"),
        ("top", "own"),
    ]


async def test_the_hidden_auditor_never_acts_as_anyone(client, fake):  # noqa: F811
    await _two_branch_office(client)
    aud = await member(client, "auditor@audit.example", "owner")
    aud_id, ws = await _ids("auditor@audit.example")
    await _make_developer("auditor@audit.example", hidden=True)
    c = await signed_in("auditor@audit.example", aud["temp_password"])
    try:
        assert (await _put(c, opens_as="top")).status_code == 403
        me = (await c.get("/api/prima/api/me")).json()
        assert me["user"]["id"] == f"u-off-{aud_id}" and me["office"]["asTop"] is False
    finally:
        await c.aclose()
    # Even if its id were in the list, and its stored choice "top", it opens as itself.
    async with SessionLocal() as db:
        w = await db.get(Workspace, ws)
        w.settings = {**(w.settings or {}), prima.BORROW_KEY: [aud_id]}
        (await db.get(Membership, (ws, aud_id))).prima_opens_as = "top"
        await db.commit()
    async with SessionLocal() as db:
        assert (await prima.link_for(db, ws, aud_id)).prima_user_id == f"u-off-{aud_id}"


async def test_relink_moves_the_people_who_opened_as_the_ceo(client, fake, monkeypatch):  # noqa: F811
    o = await _two_branch_office(client)
    await member(client, "fauzan@example.com", "owner")
    await member(client, "nabilah@example.com", "admin")
    await member(client, "siti@example.com", "staff", branch_id=o["branch"]["id"])
    owner_id, ws = await _ids("owner@example.com")
    fz_id, _ = await _ids("fauzan@example.com")
    adm_id, _ = await _ids("nabilah@example.com")
    siti_id, _ = await _ids("siti@example.com")
    # An old link to the CEO record by name, which is not surely theirs: let go.
    async with SessionLocal() as db:
        db.add(PrimaLink(workspace_id=ws, user_id=adm_id, prima_user_id="u-ceo",
                         prima_name="Fauzan", how="name", linked_by="auto:name"))  # fmt: skip
        await db.commit()

    async with SessionLocal() as db:
        rows = await admin.relink_top_people(db, ws, apply=False)
        await db.rollback()
    by = {r["name"]: r for r in rows}
    assert set(by) == {"Owner One", "Fauzan", "Nabilah"}  # owners and admins only
    assert by["Fauzan"]["top"] == "yes" and "it is theirs" in by["Fauzan"]["after"]
    assert by["Owner One"]["after"].startswith("their own Prima account")
    assert by["Nabilah"]["after"].startswith("unlinked from the top record (not surely")
    async with SessionLocal() as db:  # a dry run changes nothing
        assert await db.get(PrimaLink, (ws, fz_id)) is None
        assert (await db.get(PrimaLink, (ws, adm_id))).prima_user_id == "u-ceo"
    assert fake.accounts() == [] and await _audits("prima.relink") == []

    async with SessionLocal() as db:
        rows = await admin.relink_top_people(db, ws, apply=True)
    async with SessionLocal() as db:
        assert (await db.get(PrimaLink, (ws, fz_id))).prima_user_id == "u-ceo"
        assert (await db.get(PrimaLink, (ws, adm_id))).prima_user_id == f"u-off-{adm_id}"
        assert (await db.get(PrimaLink, (ws, owner_id))).prima_user_id == f"u-off-{owner_id}"
        assert await db.get(PrimaLink, (ws, siti_id)) is None  # staff are not touched here
    relinked = {a.target for a in await _audits("prima.relink")}
    assert relinked == {owner_id, fz_id, adm_id}
    # Running it again changes nothing new.
    async with SessionLocal() as db:
        again = await admin.relink_top_people(db, ws, apply=True)
    assert all(r["after"] == "already linked to their own record" for r in again), again
    assert {a.target for a in await _audits("prima.relink")} == relinked


async def test_relink_links_the_named_top_person(client, fake, monkeypatch):  # noqa: F811
    # The CEO record has no email the office knows: the operator names its person (--top).
    monkeypatch.setattr(p106, "CEO", {**p106.CEO, "email": None})
    await _two_branch_office(client)
    await member(client, "boss@example.com", "owner")
    boss_id, ws = await _ids("boss@example.com")
    async with SessionLocal() as db:
        rows = await admin.relink_top_people(db, ws, apply=False)
        await db.rollback()
    assert not any(r["top"] for r in rows)  # nobody is surely the CEO record
    async with SessionLocal() as db:
        rows = await admin.relink_top_people(db, ws, apply=True, top_email="boss@example.com")
    assert next(r for r in rows if r["name"] == "Boss")["top"] == "yes"
    async with SessionLocal() as db:
        assert (await db.get(PrimaLink, (ws, boss_id))).prima_user_id == "u-ceo"
    with pytest.raises(ValueError):
        async with SessionLocal() as db:
            await admin.relink_top_people(db, ws, apply=False, top_email="nobody@example.com")


async def test_full_access_accounts_are_re_asked_with_the_org_sync(client, fake):  # noqa: F811
    """P183g: the owners', admins' and developer's own accounts with the CEO's access are asked
    again on the org sync's schedule, so Prima keeps their copies of the CEO's company grants in
    step. Only those: staff, and people who have not opened Prima yet, are not asked."""
    from agentic.prima import org_sync

    o = await _two_branch_office(client)
    owner_id, ws = await _ids("owner@example.com")
    await member(client, "nabilah@example.com", "admin")  # not opened Prima yet: no account
    st = await member(client, "staff.p183@example.com", "staff", branch_id=o["branch"]["id"])
    st_id, _ = await _ids("staff.p183@example.com")
    assert (await client.get("/api/prima/api/me")).status_code == 200
    c = await signed_in("staff.p183@example.com", st["temp_password"])
    try:
        assert (await c.get("/api/prima/api/me")).json()["user"]["id"] == f"u-off-{st_id}"
    finally:
        await c.aclose()
    mine = [a for a in fake.accounts() if a["officeUserId"] == owner_id][-1]
    assert mine["fullAccess"] is True
    assert "fullAccess" not in [a for a in fake.accounts() if a["officeUserId"] == st_id][-1]

    n = len(fake.accounts())
    async with SessionLocal() as db:
        assert await prima.refresh_full_access(db, ws) == 1
    again = fake.accounts()[n:]
    assert again == [mine], "the same call as their last, only theirs"
    await org_sync.refresh_full_access_now(ws)  # the schedule's own step, never raising
    assert fake.accounts()[n + 1 :] == [mine]
    async with SessionLocal() as db:  # nothing changed in the office
        lk = await db.get(PrimaLink, (ws, owner_id))
        assert lk.linked_by == prima.account_link("pwvsb_officer", True)


# ---------------------------------------------------------------- other identity leaks


async def test_signing_out_while_trying_a_role_ends_the_kept_session(client):
    """P131: the starter's own session waits in this browser (agentic_preview_back) while they
    try a role. Signing out there (the office menu, or Prima's sign-out) instead of pressing Back
    ended only the practice session: the owner's own stayed valid, its token in the browser."""
    from agentic.api.routers.role_preview import BACK_COOKIE
    from agentic.core.security import token_hash
    from agentic.models import AuthSession

    o = await office(client)
    own = client.cookies.get("agentic_session")
    assert own
    r = await client.post(
        "/api/role-preview/start", json={"role": "staff", "branch_id": o["branch"]["id"]},
        headers=csrf(client),
    )  # fmt: skip
    assert r.status_code == 200, r.text
    assert client.cookies.get(BACK_COOKIE) == own
    r = await client.post("/api/auth/logout", json={}, headers=csrf(client))
    assert r.status_code == 204
    async with SessionLocal() as db:
        assert await db.get(AuthSession, token_hash(own)) is None
    assert not client.cookies.get(BACK_COOKIE)
    client.cookies.set("agentic_session", own)
    assert (await client.get("/api/auth/me")).status_code == 401

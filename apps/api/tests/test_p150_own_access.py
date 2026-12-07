"""P150: one person's own access on top of their role, in the office and in Prima.

Fitri (29 Nov 2026): "each people may have the same role but in each department they will get
different access, so make it I can add more to this role and remain 'all screens their prima
allows' instead of need to choose one by one ... make sure it's reflected immediately once
saved ... some users can see forms & reports in Agentic but some of them don't have access to
create a form, so make it I can give permission as well, not only for Prima, for Agentic too."

- Office: permissions given to or taken from one member (Membership.permission_overrides),
  read with the session on every request (core/security.MemberRole), so the very next request,
  /api/auth/me (the menu and buttons) and the bots follow; owners and global admins only.
- Forms & reports has its own two permissions (forms.view, forms.manage).
- Prima: all their Prima role allows, with screens added (through the Prima department their own
  account gets, by Prima's own rule) and screens hidden (Prima's menu and the office's gate).
A fake Prima stands in (test_p106_prima_opens_as.FakePrima).
"""

import copy

from sqlalchemy import select

from agentic.core.db import SessionLocal
from agentic.core.security import (
    PERMISSIONS,
    MemberRole,
    can,
    member_effective,
    member_role,
    personal_overrides,
    role_permissions,
)
from agentic.models import AuditLog, Event, Membership
from agentic.prima import modules, screen_access

from .conftest import csrf
from .test_agents import llm, office, temporal  # noqa: F401
from .test_office_roles import as_role, member, signed_in
from .test_p106_prima_opens_as import _ids
from .test_p106_prima_opens_as import fake as fake  # noqa: F401 - the fixture
from .test_p128_access_reflected import _explain, _staff_office

# ---------------------------------------------------------------- the rules


def test_a_members_role_carries_their_own_changes_and_nothing_else():
    r = MemberRole("staff", ["forms.manage", "read", "roles.manage", "nope"], ["work.write"])
    # It is the role's name everywhere a string is expected.
    assert r == "staff" and isinstance(r, str) and {r: 1}["staff"] == 1 and f"{r}" == "staff"
    # Only grantable names: never "read" (everyone has it), never an owner-only power.
    assert r.grant == {"forms.manage"} and r.revoke == {"work.write"}
    assert can(r, "forms.manage") and not can(r, "work.write") and can(r, "read")
    assert not can("staff", "forms.manage") and can("staff", "work.write")  # the role itself
    assert role_permissions(r) == (PERMISSIONS["staff"] | {"forms.manage"}) - {"work.write"}
    # Kept across a copy (a worker or a cache), and an owner never loses or gains anything.
    assert copy.deepcopy(r).grant == {"forms.manage"} and copy.copy(r).revoke == {"work.write"}
    assert member_role("owner", {"revoke": ["members.manage"]}) == "owner"
    assert type(member_role("owner", {"revoke": ["members.manage"]})) is str
    assert type(member_role("staff", None)) is str and type(member_role("staff", {})) is str
    assert member_effective("owner", None, {"revoke": ["members.manage"]}) == PERMISSIONS["owner"]
    assert "forms.manage" in member_effective("staff", None, {"grant": ["forms.manage"]})
    # Both given and taken: neither.
    assert personal_overrides({"grant": ["audit.read"], "revoke": ["audit.read"]}) == (
        frozenset(),
        frozenset(),
    )
    assert personal_overrides("junk") == (frozenset(), frozenset())


def test_forms_has_its_own_permissions_by_default():
    for role, perms in PERMISSIONS.items():
        assert "forms.view" in perms, role
    managers = {r for r, p in PERMISSIONS.items() if "forms.manage" in p}
    # The roles that could add forms before (org.manage, team.manage or agents.manage).
    before = {
        r for r, p in PERMISSIONS.items() if p & {"org.manage", "team.manage", "agents.manage"}
    }
    assert managers == before
    assert "forms.manage" not in PERMISSIONS["staff"] | PERMISSIONS["supervisor"]


def test_hidden_screens_are_refused_and_nothing_else():
    fleet = next(c for c in modules.catalog()["calls"]["fleet"] if c == "GET fleet")
    method, path = fleet.split(" ", 1)
    have = screen_access.views("pwvsb_officer", None)
    assert modules.allows_hidden(method, path, [], have)
    assert not modules.allows_hidden(method, path, ["fleet"], have)
    # P171: From the Library reads the fleet list too; hidden with it, the call is refused.
    assert not modules.allows_hidden(method, path, ["fleet", "fromlibrary"], None)
    assert modules.allows_hidden("GET", "me", ["fleet"], have)  # Prima's frame: every screen
    assert modules.allows_hidden("GET", "claims", ["fleet"], have)  # a screen they keep
    # Screens everyone keeps are never hidden, unknown ones are dropped, never both.
    assert modules.screens_of({"add": ["purchasing", "zzz"], "hide": ["clock", "fleet"]}) == (
        ["purchasing"],
        ["fleet"],
    )
    assert modules.screens_of({"add": ["fleet"], "hide": ["fleet"]}) == ([], [])
    assert modules.screens_of(None) == ([], [])


# ---------------------------------------------------------------- the office, end to end


async def _uid(email: str) -> str:
    return (await _ids(email))[0]


async def _events(user_id: str) -> int:
    async with SessionLocal() as db:
        rows = (await db.scalars(select(Event).where(Event.type == "member.access"))).all()
        return sum(1 for e in rows if (e.data or {}).get("user_id") == user_id)


async def test_create_form_given_and_taken_from_one_person_at_once(client, llm, temporal):
    o = await office(client)
    b = o["branch"]["id"]
    dept = o["depts"]["Finance"]
    siti = await as_role(client, "siti@example.com", "staff", branch_id=b, department_id=dept)
    amin = await as_role(client, "amin@example.com", "staff", branch_id=b, department_id=dept)
    try:
        uid, ws = await _ids("siti@example.com")
        # A staff member sees Forms & reports and hands forms in, but adds none.
        assert (await siti.get("/api/forms")).status_code == 200
        me = (await siti.get("/api/auth/me")).json()
        assert "forms.view" in me["permissions"] and "forms.manage" not in me["permissions"]
        add = {"key": "leave", "branch_id": b}
        r = await siti.post("/api/forms/starters", json=add, headers=csrf(siti))
        assert r.status_code == 403

        # What their role gives, as the owner reads it on their page.
        r = await client.get(f"/api/members/{uid}/permissions")
        assert r.status_code == 200, r.text
        d = r.json()
        assert d["can_edit"] and d["grant"] == [] and d["revoke"] == []
        assert "forms.view" in d["from_role"] and "forms.manage" not in d["effective"]

        # Given "create forms": her very next request can, and her menu says so.
        before = await _events(uid)
        r = await client.put(
            f"/api/members/{uid}/permissions",
            json={"grant": ["forms.manage"], "revoke": []},
            headers=csrf(client),
        )
        assert r.status_code == 200, r.text
        assert r.json()["grant"] == ["forms.manage"] and "forms.manage" in r.json()["effective"]
        assert await _events(uid) == before + 1  # her open office asks /me again
        me = (await siti.get("/api/auth/me")).json()
        assert "forms.manage" in me["permissions"]
        r = await siti.post("/api/forms/starters", json=add, headers=csrf(siti))
        assert r.status_code == 201, r.text
        assert r.json()["can_manage"] is True
        # Everyone else with the same role keeps the role's.
        r = await amin.post("/api/forms/starters", json=add, headers=csrf(amin))
        assert r.status_code == 403
        assert "forms.manage" not in (await amin.get("/api/auth/me")).json()["permissions"]

        # Taken away again, and Forms & reports too: refused on the very next request.
        r = await client.put(
            f"/api/members/{uid}/permissions",
            json={"grant": [], "revoke": ["forms.view"]},
            headers=csrf(client),
        )
        assert r.status_code == 200, r.text
        assert r.json()["revoke"] == ["forms.view"] and r.json()["grant"] == []
        r = await siti.post("/api/forms/starters", json=add, headers=csrf(siti))
        assert r.status_code == 403
        r = await siti.get("/api/forms")
        assert r.status_code == 403 and r.json()["code"] == "no_forms"
        me = (await siti.get("/api/auth/me")).json()
        assert not {"forms.view", "forms.manage"} & set(me["permissions"])
        assert (await amin.get("/api/forms")).status_code == 200

        # Back to her role; the member list shows what was changed for whom.
        rows = {m["email"]: m for m in (await client.get("/api/members")).json()}
        assert rows["siti@example.com"]["permission_revoke"] == ["forms.view"]
        assert rows["amin@example.com"]["permission_revoke"] == []
        r = await client.put(
            f"/api/members/{uid}/permissions",
            json={"grant": [], "revoke": []},
            headers=csrf(client),
        )
        assert r.status_code == 200, r.text
        async with SessionLocal() as db:
            m = await db.get(Membership, (ws, uid))
            assert m.permission_overrides is None
            logs = (
                await db.scalars(select(AuditLog).where(AuditLog.action == "member.permissions"))
            ).all()
            assert len(logs) == 3
        assert (await siti.get("/api/forms")).status_code == 200

        # A permission the role already has, or a revoke of one it lacks, changes nothing.
        r = await client.put(
            f"/api/members/{uid}/permissions",
            json={"grant": ["work.write"], "revoke": ["audit.read"]},
            headers=csrf(client),
        )
        assert r.status_code == 200 and r.json()["grant"] == [] and r.json()["revoke"] == []
    finally:
        await siti.aclose()
        await amin.aclose()


async def test_who_may_change_someones_own_permissions(client, llm, temporal):
    o = await office(client)
    b = o["branch"]["id"]
    staff = await as_role(client, "staff1@example.com", "staff", branch_id=b)
    hr = await as_role(client, "hr1@example.com", "hr")
    admin = await as_role(client, "admin1@example.com", "admin")
    await member(client, "admin2@example.com", "admin")
    try:
        (s_uid, ws), owner_uid = await _ids("staff1@example.com"), await _uid("owner@example.com")
        a_uid, a2_uid = await _uid("admin1@example.com"), await _uid("admin2@example.com")
        body = {"grant": ["forms.manage"], "revoke": []}

        # Staff: not even reading someone's permissions, nor changing their own.
        assert (await staff.get(f"/api/members/{s_uid}/permissions")).status_code == 403
        r = await staff.put(f"/api/members/{s_uid}/permissions", json=body, headers=csrf(staff))
        assert r.status_code == 403
        # HR manage members: they read, they do not change.
        r = await hr.get(f"/api/members/{s_uid}/permissions")
        assert r.status_code == 200 and r.json()["can_edit"] is False
        r = await hr.put(f"/api/members/{s_uid}/permissions", json=body, headers=csrf(hr))
        assert r.status_code == 403
        # A global admin gives what they have; never to an owner, another admin or themselves.
        r = await admin.put(
            f"/api/members/{s_uid}/permissions",
            json={"grant": ["audit.read", "forms.manage"], "revoke": ["approvals.decide"]},
            headers=csrf(admin),
        )
        assert r.status_code == 200, r.text
        assert r.json()["grant"] == ["audit.read", "forms.manage"]
        for target, code in ((owner_uid, 400), (a2_uid, 403), (a_uid, 400)):
            r = await admin.put(
                f"/api/members/{target}/permissions", json=body, headers=csrf(admin)
            )
            assert r.status_code == code, (target, r.text)
        r = await admin.get(f"/api/members/{owner_uid}/permissions")
        assert r.json()["can_edit"] is False and r.json()["owner"] is True
        # The owner: never their own; never an owner-only power, "read" or a made-up name.
        r = await client.put(
            f"/api/members/{owner_uid}/permissions", json=body, headers=csrf(client)
        )
        assert r.status_code == 400
        for bad in (
            {"grant": ["roles.manage"]},
            {"grant": ["members.assign_owner"]},
            {"revoke": ["read"]},
            {"grant": ["nope.nope"]},
            {"grant": ["audit.read"], "revoke": ["audit.read"]},
        ):
            r = await client.put(
                f"/api/members/{s_uid}/permissions", json=bad, headers=csrf(client)
            )
            assert r.status_code == 422, (bad, r.text)
        # The owner may change an admin's.
        r = await client.put(
            f"/api/members/{a2_uid}/permissions",
            json={"grant": [], "revoke": ["engine.manage"]},
            headers=csrf(client),
        )
        assert r.status_code == 200 and r.json()["revoke"] == ["engine.manage"]
        # The staff member's own changes reach the bots too (Telegram and WhatsApp).
        from agentic.channels import bot

        async with SessionLocal() as db:
            ch = type("Ch", (), {"workspace_id": ws})()
            role = await bot._role(db, ch, s_uid)  # type: ignore[arg-type]
        assert role == "staff" and not can(role, "approvals.decide") and can(role, "audit.read")
        # Made an owner: their own changes are let go (owners have everything).
        r = await client.patch(
            f"/api/members/{s_uid}", json={"role": "owner"}, headers=csrf(client)
        )
        assert r.status_code == 200, r.text
        async with SessionLocal() as db:
            m = await db.get(Membership, (ws, s_uid))
            assert m.permission_overrides is None
    finally:
        for c in (staff, hr, admin):
            await c.aclose()


# ---------------------------------------------------------------- Prima: added and hidden screens


async def test_prima_screens_added_and_hidden_on_top_of_the_role(client, fake):
    uid, ws, m, _ = await _staff_office(client, fake, email="nora@example.com")
    c = await signed_in("nora@example.com", m["temp_password"])
    try:
        assert (await c.get("/api/prima/api/me")).status_code == 200  # their own account
        d = await _explain(client, uid)
        cu = d["custom"]
        base = {s["id"] for s in d["effective"]["screens"]}
        assert cu["known"] and cu["from_role"] == len(base) and cu["added"] == []
        # Purchasing is not theirs: it needs the Procurement department, said for the picker.
        assert "purchasing" not in base
        other = next(o for o in cu["others"] if o["id"] == "purchasing")
        assert other["kind"] == "department" and "procurement" in other["departments"]
        # The form before Save: added, and what it needs; the department that opens it.
        d = await _explain(client, uid, modules="all", department="none", add="purchasing")
        assert d["custom"]["added"][0]["opens"] is False
        assert d["effective"]["suggestion"]["department"] == "procurement"
        d = await _explain(client, uid, modules="all", department="procurement", add="purchasing")
        assert d["custom"]["added"][0]["opens"] is True and d["effective"]["needs"] == []

        # Saved with the department: their own Prima account gets it on their next call.
        before = await _events(uid)
        r = await client.put(
            f"/api/members/{uid}/prima-access",
            json={"prima_add": ["purchasing"], "prima_department": "procurement"},
            headers=csrf(client),
        )
        assert r.status_code == 200, r.text
        out = r.json()
        assert out["prima_add"] == ["purchasing"] and out["prima_modules"] is None
        assert await _events(uid) == before + 1  # their open office (and Prima) ask again
        me = (await c.get("/api/prima/api/me")).json()
        assert me["user"]["department"] == "procurement"
        assert me["office"]["modules"] is None and me["office"]["hidden"] == []
        call = next(x for x in modules.catalog()["calls"]["purchasing"] if x.startswith("GET "))
        path = "api/" + call.split(" ", 1)[1].replace(":", "x")
        assert (await c.get(f"/api/prima/{path}")).status_code == 200
        e = (await _explain(client, uid))["effective"]
        assert "purchasing" in {s["id"] for s in e["screens"]}

        # Fleet hidden: off their Prima menu, and its calls refused, on the very next call.
        assert (await c.get("/api/prima/api/fleet")).status_code == 200
        r = await client.put(
            f"/api/members/{uid}/prima-access", json={"prima_hide": ["fleet"]},
            headers=csrf(client),
        )  # fmt: skip
        assert r.status_code == 200, r.text
        assert r.json()["prima_hide"] == ["fleet"] and r.json()["prima_add"] == ["purchasing"]
        me = (await c.get("/api/prima/api/me")).json()
        assert me["office"]["hidden"] == ["fleet"]
        r = await c.get("/api/prima/api/fleet")
        assert r.status_code == 403 and r.json()["code"] == "module_not_chosen"
        assert (await c.get("/api/prima/api/claims")).status_code == 200  # kept
        assert (await c.get(f"/api/prima/{path}")).status_code == 200  # added
        d = await _explain(client, uid)
        assert "fleet" not in {s["id"] for s in d["effective"]["screens"]}
        assert [h["id"] for h in d["custom"]["hidden"]] == ["fleet"]
        procurement = screen_access.views("pwvsb_officer", "procurement")
        assert d["custom"]["from_role"] == len([v for v in modules.ids() if v in procurement]) - 1

        # Never both; unknown screens refused; a screen everyone keeps is never hidden.
        for bad in ({"prima_add": ["fleet"], "prima_hide": ["fleet"]}, {"prima_add": ["zzz"]}):
            r = await client.put(f"/api/members/{uid}/prima-access", json=bad, headers=csrf(client))
            assert r.status_code == 422, (bad, r.text)
        r = await client.put(
            f"/api/members/{uid}/prima-access", json={"prima_hide": ["fleet", "clock"]},
            headers=csrf(client),
        )  # fmt: skip
        assert r.json()["prima_hide"] == ["fleet"]
        # Nobody changes this but people who manage members, and never their own.
        r = await c.put(
            f"/api/members/{uid}/prima-access", json={"prima_hide": []}, headers=csrf(c)
        )
        assert r.status_code == 403
        # "Choose screens only": the list chosen is the whole of it (no added, no hidden).
        r = await client.put(
            f"/api/members/{uid}/prima-access", json={"prima_modules": ["claims"]},
            headers=csrf(client),
        )  # fmt: skip
        assert r.status_code == 200 and r.json()["prima_add"] == [] == r.json()["prima_hide"]
        async with SessionLocal() as db:
            assert (await db.get(Membership, (ws, uid))).prima_screens is None
        me = (await c.get("/api/prima/api/me")).json()
        assert me["office"]["modules"] == ["claims"] and me["office"]["hidden"] == []
    finally:
        await c.aclose()

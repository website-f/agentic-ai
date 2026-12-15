"""P159: custom roles that people follow, in the office and in Prima.

Fitri (2 Dec 2026): "add role, custom role in Members and organization, in case in Prima they are
attached to that role, and then make it we can change the role, and then as long as [we] add the
modules they can [use them]".

- A custom role is a base office role, permissions given or taken on top, and the Prima screens it
  opens (added and hidden, or only these). Owners and global admins make and change them; people
  who manage members read them and put people in them; IT support's changes are held.
- A follower's permissions: base role, role access, the custom role's changes, then their own;
  changing the role reaches them on their very next request. Their Prima screens are the role's
  unless they chose their own (their own added and hidden screens still apply on top).
- Owners never follow a custom role. Every change is audited.
A fake Prima stands in (test_p106_prima_opens_as.FakePrima).
"""

from sqlalchemy import select

from agentic.core.db import SessionLocal
from agentic.core.security import (
    PERMISSIONS,
    MemberRole,
    can,
    member_effective,
    member_role,
    role_permissions,
)
from agentic.models import AuditLog, CustomRole, Membership
from agentic.prima import modules

from .conftest import csrf
from .test_agents import llm, office, temporal  # noqa: F401
from .test_office_roles import as_role, member, signed_in
from .test_p106_prima_opens_as import _ids
from .test_p106_prima_opens_as import fake as fake  # noqa: F401 - the fixture
from .test_p125_it_support import _approve, _it
from .test_p128_access_reflected import _staff_office

ROLES = "/api/org/custom-roles"


def _role(**kw) -> dict:
    return {"name": "Asset Executive", "base_role": "staff", **kw}


async def _make(c, **kw) -> dict:
    r = await c.post(ROLES, json=_role(**kw), headers=csrf(c))
    assert r.status_code == 201, r.text
    return r.json()["role"]


async def _follow(c, uid: str, role_id: str | None, **where):
    return await c.post(
        f"/api/members/{uid}/custom-role",
        json={"custom_role_id": role_id, **where},
        headers=csrf(c),
    )


async def _delete(c, role_id: str, **params):
    return await c.request("DELETE", f"{ROLES}/{role_id}", params=params, json={}, headers=csrf(c))


async def _audit(action: str) -> list[AuditLog]:
    async with SessionLocal() as db:
        return list((await db.scalars(select(AuditLog).where(AuditLog.action == action))).all())


# ---------------------------------------------------------------- the rules


def test_a_custom_role_sits_between_the_role_and_the_persons_own_changes():
    custom = {"grant": ["audit.read", "roles.manage"], "revoke": ["work.write"], "id": "cr_1"}
    r = member_role("staff", {"grant": ["work.write"]}, custom)
    assert isinstance(r, MemberRole) and r == "staff" and r.custom_role_id == "cr_1"
    # Never an owner-only power; the person's own grant wins over the role's revoke.
    assert r.role_grant == {"audit.read"} and r.role_revoke == {"work.write"}
    assert can(r, "audit.read") and can(r, "work.write") and not can(r, "roles.manage")
    assert role_permissions(r) == PERMISSIONS["staff"] | {"audit.read"}
    # Without the person's own grant the role's revoke holds.
    r2 = member_role("staff", None, custom)
    assert not can(r2, "work.write") and can(r2, "audit.read")
    assert member_effective("staff", None, None, custom) == role_permissions(r2)
    # A MemberRole keeps its custom role when asked again with the person's own changes.
    again = member_role(r2, {"grant": ["engine.view"]})
    assert again.custom_role_id == "cr_1" and can(again, "audit.read") and can(again, "engine.view")
    assert member_effective(r2, None, None) == role_permissions(r2)
    # Owners: never a custom role.
    assert type(member_role("owner", None, custom)) is str
    assert member_effective("owner", None, None, custom) == PERMISSIONS["owner"]


def test_a_custom_roles_screens_with_the_persons_own_on_top():
    role = {"prima_modules": None, "prima_add": ["purchasing"], "prima_hide": ["fleet", "clock"]}
    assert modules.merged(None, None, role) == (None, {"add": ["purchasing"], "hide": ["fleet"]})
    # Their own added screen un-hides it; their own hidden screen drops the role's added one.
    own = {"add": ["fleet"], "hide": ["purchasing"]}
    assert modules.merged(None, own, role) == (None, {"add": ["fleet"], "hide": ["purchasing"]})
    # "Only these": the list, plus their own added, less their own hidden.
    only = {"prima_modules": ["claims", "fleet", "home"]}
    chosen, screens = modules.merged(None, {"add": ["purchasing"], "hide": ["fleet"]}, only)
    assert screens is None and set(chosen) == {"claims", "purchasing"}
    # Their own chosen list is the whole of it; no custom role: their own as it was.
    assert modules.merged(["claims"], None, only) == (["claims"], None)
    assert modules.merged(None, own, None) == (None, own)


# ---------------------------------------------------------------- the roles


async def test_who_makes_changes_and_deletes_custom_roles(client, llm, temporal):
    o = await office(client)
    hr = await as_role(client, "hr1@example.com", "hr")
    staff = await as_role(client, "staff1@example.com", "staff", branch_id=o["branch"]["id"])
    admin = await as_role(client, "admin1@example.com", "admin")
    try:
        role = await _make(client, grant=["audit.read"], revoke=["approvals.decide"])
        assert role["base_role"] == "staff" and role["members"] == 0
        assert "audit.read" in role["effective"] and "approvals.decide" not in role["effective"]
        assert role["docs_screens"] == ["aireports", "forms", "library"]
        # The same name (any case) is refused; so are the owner role, owner-only powers,
        # unknown screens and a screen both added and hidden.
        r = await client.post(ROLES, json=_role(name="asset executive"), headers=csrf(client))
        assert r.status_code == 409
        for bad in (
            _role(name="X", base_role="owner"),
            _role(name="X", grant=["roles.manage"]),
            _role(name="X", revoke=["read"]),
            _role(name="X", prima_add=["zzz"]),
            _role(name="X", prima_add=["fleet"], prima_hide=["fleet"]),
            _role(name="  "),
        ):
            r = await client.post(ROLES, json=bad, headers=csrf(client))
            assert r.status_code == 422, (bad, r.text)
        # HR reads them (to put people in them) but does not change them; staff do not see them.
        r = await hr.get(ROLES)
        assert r.status_code == 200 and r.json()["can_edit"] is False
        assert [x["name"] for x in r.json()["roles"]] == ["Asset Executive"]
        r = await hr.post(ROLES, json=_role(name="Clerk"), headers=csrf(hr))
        assert r.status_code == 403
        assert (await staff.get(ROLES)).status_code == 403
        # A global admin makes and changes them.
        r = await admin.post(ROLES, json=_role(name="Site Clerk"), headers=csrf(admin))
        assert r.status_code == 201, r.text
        clerk = r.json()["role"]["id"]
        r = await admin.put(
            f"{ROLES}/{clerk}",
            json=_role(name="Site Clerk", description="Keys in site papers", prima_hide=["fleet"]),
            headers=csrf(admin),
        )
        assert r.status_code == 200, r.text
        assert r.json()["role"]["prima_hide"] == ["fleet"] and r.json()["affected"] == 0
        r = await _delete(hr, clerk)
        assert r.status_code == 403
        r = await _delete(admin, clerk)
        assert r.status_code == 200 and r.json()["fallback"] == "base"
        assert len(await _audit("custom_role.created")) == 2
        assert len(await _audit("custom_role.updated")) == 1
        assert len(await _audit("custom_role.deleted")) == 1
    finally:
        for c in (hr, staff, admin):
            await c.aclose()


async def test_people_follow_a_role_and_its_changes_from_their_next_click(client, llm, temporal):
    o = await office(client)
    b, dept = o["branch"]["id"], o["depts"]["Finance"]
    siti = await as_role(client, "siti@example.com", "staff", branch_id=b, department_id=dept)
    hr = await as_role(client, "hr1@example.com", "hr")
    try:
        uid, ws = await _ids("siti@example.com")
        owner_uid = (await _ids("owner@example.com"))[0]
        hr_uid = (await _ids("hr1@example.com"))[0]
        assert (await siti.get("/api/audit")).status_code == 403
        role = await _make(client, grant=["audit.read"], revoke=["approvals.decide"])

        # HR puts her in it: her very next request has what it gives, and her page says so.
        r = await _follow(hr, uid, role["id"])
        assert r.status_code == 200, r.text
        assert r.json()["custom_role_id"] == role["id"]
        assert r.json()["custom_role_name"] == "Asset Executive" and r.json()["role"] == "staff"
        me = (await siti.get("/api/auth/me")).json()
        assert "audit.read" in me["permissions"] and "approvals.decide" not in me["permissions"]
        assert (await siti.get("/api/audit")).status_code == 200
        rows = (await client.get("/api/members")).json()
        assert next(x for x in rows if x["user_id"] == uid)["custom_role_name"] == "Asset Executive"
        page = (
            await client.get("/api/members", params={"page": 1, "custom_role": role["id"]})
        ).json()
        assert [x["user_id"] for x in page["items"]] == [uid]
        r = await client.get("/api/members", params={"page": 1, "custom_role": "none"})
        assert uid not in [x["user_id"] for x in r.json()["items"]]
        assert (await client.get(ROLES)).json()["roles"][0]["members"] == 1

        # The role changes: she follows on her next request; the answer says how many it reached.
        r = await client.put(
            f"{ROLES}/{role['id']}",
            json=_role(grant=["engine.view"], revoke=[]),
            headers=csrf(client),
        )
        assert r.status_code == 200, r.text
        assert r.json()["affected"] == 1
        me = (await siti.get("/api/auth/me")).json()
        assert "audit.read" not in me["permissions"] and "engine.view" in me["permissions"]
        assert "approvals.decide" in me["permissions"]
        assert (await siti.get("/api/audit")).status_code == 403

        # A new base role moves everyone who follows it (and keeps them in it).
        r = await client.put(
            f"{ROLES}/{role['id']}", json=_role(base_role="viewer"), headers=csrf(client)
        )
        assert r.status_code == 200, r.text
        async with SessionLocal() as db:
            m = await db.get(Membership, (ws, uid))
            assert m.role == "viewer" and m.custom_role_id == role["id"]
        me = (await siti.get("/api/auth/me")).json()
        assert me["role"] == "viewer" and "org.read" in me["permissions"]

        # Never themselves, never an owner; staff do not put people in roles.
        assert (await _follow(hr, hr_uid, role["id"])).status_code == 400
        r = await _follow(hr, owner_uid, role["id"])
        assert r.status_code == 400 and r.json()["code"] == "owner_custom_role"
        assert (await _follow(siti, uid, None)).status_code == 403
        assert (await _follow(client, uid, "cr_nope")).status_code == 404

        # A built-in role picked for her leaves the custom role.
        r = await client.patch(
            f"/api/members/{uid}",
            json={"role": "staff", "branch_id": b, "department_id": dept},
            headers=csrf(client),
        )
        assert r.status_code == 200, r.text
        assert r.json()["custom_role_id"] is None and r.json()["role"] == "staff"

        # Back in it (placed where she is), then taken out by hand: she keeps the base role.
        r = await _follow(
            client, uid, role["id"], branch_id=None, branch_ids=[], department_id=None
        )
        assert r.status_code == 200 and r.json()["role"] == "viewer"
        r = await _follow(client, uid, None)
        assert r.status_code == 200 and r.json()["custom_role_id"] is None
        assert r.json()["role"] == "viewer"
        changes = await _audit("member.custom_role_changed")
        assert len(changes) == 3 and all(a.target == uid for a in changes)
    finally:
        for c in (siti, hr):
            await c.aclose()


async def test_deleting_a_role_in_use_moves_its_people(client, llm, temporal):
    o = await office(client)
    b = o["branch"]["id"]
    m1 = await member(client, "a1@example.com", "staff", branch_id=b)
    m2 = await member(client, "a2@example.com", "staff", branch_id=b)
    u1, u2 = m1["member"]["user_id"], m2["member"]["user_id"]
    one = await _make(client, name="Clerk", grant=["audit.read"])
    two = await _make(client, name="Senior clerk", base_role="viewer")
    for u in (u1, u2):
        assert (await _follow(client, u, one["id"])).status_code == 200
    # Moved to another custom role: they take its base role too.
    r = await _delete(client, one["id"], replace_with=one["id"])
    assert r.status_code == 422
    r = await _delete(client, one["id"], replace_with=two["id"])
    assert r.status_code == 200, r.text
    d = r.json()
    assert d["moved"] == 2 and d["fallback"] == "custom" and d["moved_to_name"] == "Senior clerk"
    async with SessionLocal() as db:
        rows = (await db.scalars(select(Membership).where(Membership.user_id.in_([u1, u2])))).all()
        assert {(m.role, m.custom_role_id) for m in rows} == {("viewer", two["id"])}
        assert await db.get(CustomRole, one["id"]) is None
    # Deleted with nothing named: back to their base role, no custom role.
    r = await _delete(client, two["id"])
    assert r.status_code == 200 and r.json() == {
        "deleted": two["id"],
        "moved": 2,
        "moved_to": None,
        "moved_to_name": None,
        "fallback": "base",
    }
    async with SessionLocal() as db:
        rows = (await db.scalars(select(Membership).where(Membership.user_id.in_([u1, u2])))).all()
        assert {(m.role, m.custom_role_id) for m in rows} == {("viewer", None)}


# ---------------------------------------------------------------- Prima screens


async def test_prima_screens_follow_the_custom_role(client, fake):
    uid, ws, m, _ = await _staff_office(client, fake, email="nora@example.com")
    c = await signed_in("nora@example.com", m["temp_password"])
    try:
        assert (await c.get("/api/prima/api/fleet")).status_code == 200
        role = await _make(client, name="Asset Executive", base_role="supervisor",
                           prima_hide=["fleet", "library"])  # fmt: skip
        r = await _follow(client, uid, role["id"])
        assert r.status_code == 200, r.text
        assert r.json()["docs_screens"] == ["forms", "aireports"]
        # The role hides Fleet: off their Prima menu and refused, from the very next call.
        me = (await c.get("/api/prima/api/me")).json()
        # P200: the Library is kept after Prima's own screens (modules.kept_ids).
        assert me["office"]["hidden"] == ["fleet", "library"] and me["office"]["modules"] is None
        assert me["office"]["docs"]["library"] is False
        r = await c.get("/api/prima/api/fleet")
        assert r.status_code == 403 and r.json()["code"] == "module_not_chosen"
        assert (await c.get("/api/prima/api/claims")).status_code == 200
        d = (await client.get(f"/api/members/{uid}/prima")).json()
        assert d["custom_role"]["name"] == "Asset Executive"
        assert [h["id"] for h in d["custom_role"]["hidden"]] == ["fleet", "library"]

        # Their own added screen still wins over the role's hidden one.
        r = await client.put(
            f"/api/members/{uid}/prima-access", json={"prima_add": ["fleet"]},
            headers=csrf(client),
        )  # fmt: skip
        assert r.status_code == 200, r.text
        assert (await c.get("/api/prima/api/fleet")).status_code == 200
        r = await client.put(
            f"/api/members/{uid}/prima-access", json={"prima_add": []}, headers=csrf(client)
        )
        assert (await c.get("/api/prima/api/fleet")).status_code == 403

        # "Only these screens": a screen it adds opens, everything else is refused.
        r = await client.put(
            f"{ROLES}/{role['id']}",
            json=_role(name="Asset Executive", base_role="supervisor", prima_modules=["fleet"]),
            headers=csrf(client),
        )
        assert r.status_code == 200 and r.json()["affected"] == 1
        me = (await c.get("/api/prima/api/me")).json()
        assert me["office"]["modules"] == ["fleet"] and me["office"]["hidden"] == []
        assert (await c.get("/api/prima/api/fleet")).status_code == 200
        r = await c.get("/api/prima/api/claims")
        assert r.status_code == 403 and r.json()["code"] == "module_not_chosen"
        # Library switched on for them only: their own added screen joins the role's list.
        r = await client.put(
            f"/api/members/{uid}/library", json={"screens": {"library": True}},
            headers=csrf(client),
        )  # fmt: skip
        assert r.status_code == 200, r.text
        assert r.json()["docs_screens"] == ["library"] and r.json()["prima_add"] == ["library"]
        # Their own chosen list is the whole of it.
        r = await client.put(
            f"/api/members/{uid}/prima-access", json={"prima_modules": ["claims"]},
            headers=csrf(client),
        )  # fmt: skip
        assert r.status_code == 200
        assert (await c.get("/api/prima/api/claims")).status_code == 200
        assert (await c.get("/api/prima/api/fleet")).status_code == 403
    finally:
        await c.aclose()


# ---------------------------------------------------------------- IT support


async def test_it_supports_custom_role_changes_wait_for_approval(client, llm, temporal):
    o = await office(client)
    it = await _it(client, o)
    try:
        m = await member(client, "s1@example.com", "staff", branch_id=o["branch"]["id"])
        uid = m["member"]["user_id"]
        r = await it.post(ROLES, json=_role(name="Site Clerk"), headers=csrf(it))
        assert r.status_code == 202, r.text
        held = r.json()
        assert held["held"] is True and "Site Clerk" in held["summary"]
        assert (await client.get(ROLES)).json()["roles"] == []
        assert (await it.get(ROLES)).json()["can_edit"] is True
        r = await _approve(client, held["request_id"])
        assert r.status_code == 200, r.text
        clerk = (await client.get(ROLES)).json()["roles"][0]
        # A role on a high base role is refused when asked; putting someone in one waits too.
        r = await it.post(ROLES, json=_role(name="Like admin", base_role="admin"), headers=csrf(it))
        assert r.status_code == 403
        big = await _make(client, name="Big", base_role="admin")
        assert (await _follow(it, uid, big["id"])).status_code == 403
        r = await _follow(it, uid, clerk["id"])
        assert r.status_code == 202 and r.json()["held"] is True
        async with SessionLocal() as db:
            assert (
                await db.scalar(select(Membership).where(Membership.user_id == uid))
            ).custom_role_id is None
        assert (await _approve(client, r.json()["request_id"])).status_code == 200
        async with SessionLocal() as db:
            row = await db.scalar(select(Membership).where(Membership.user_id == uid))
            assert row.custom_role_id == clerk["id"]
    finally:
        await it.aclose()

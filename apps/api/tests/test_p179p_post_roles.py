"""P179p: roles are Prima posts.

Fitri (8 Dec 2026): "All the roles in Prima are the real ones, and the members & organization
roles must follow Prima ... we can alter the permissions for each role ... and add roles. Roles
are actually posts, so make it sync across Prima and Agentic."

- prima/post_roles.py: one custom role per Prima post (and per post added on Staff posts), with a
  default office level; made once, renamed with the post, never overwriting edits.
- prima/mirror.py: a member whose Prima account holds a post follows its role (higher applied,
  lower held with the role, cleared post drops it).
- GET /api/org/post-roles; a post role is edited with PUT /api/org/custom-roles/{id} and never
  deleted. A post set or cleared through the office proxy runs the mirror within seconds.
Synthetic people only (example.com)."""

import asyncio

from sqlalchemy import func, select

from agentic.api.routers import prima as prima_router
from agentic.core.db import SessionLocal
from agentic.models import CustomRole, Membership
from agentic.org.structure_models import OrgPosition, OrgUnit
from agentic.prima import adopt, mirror, post_roles, screen_access

from .conftest import csrf, setup_owner
from .test_p132_prima_master import _office
from .test_p132_prima_master import fake_prima as fake_prima  # noqa: F401 - the fixture

# ---------------------------------------------------------------- the mapping


def test_every_prima_post_is_in_the_table_with_its_level():
    table = screen_access.table()["posts"]
    assert len(table) == 52
    assert set(post_roles.DEFAULT_BASE) <= set(table)
    for key, p in table.items():
        assert p["group"] in post_roles.GROUPS, key
        assert p["label"]["en"] and isinstance(p["views"], list), key
    assert post_roles.base_for("ceo") == "management"
    assert post_roles.base_for("cos") == "hr" and post_roles.base_for("hr") == "hr"
    assert post_roles.base_for("admin_exec") == "branch_manager"  # today's 31 branch managers
    assert post_roles.base_for("ogm") == "group_hod"
    assert post_roles.base_for("it_manager") == "hod"
    assert post_roles.base_for("ops_om") == "supervisor"
    assert post_roles.base_for("it_executive") == "staff"
    assert post_roles.base_for("patrol_officer") == "staff"
    # Prima's own menu rule gives the leaders more than a storekeeper.
    assert len(table["ceo"]["views"]) > len(table["proc_storekeeper"]["views"])


# ---------------------------------------------------------------- ensure


async def _ws(c) -> str:
    await setup_owner(c)
    async with SessionLocal() as db:
        from agentic.models import Workspace

        return await db.scalar(select(Workspace.id))


async def _roles(ws: str) -> dict[str, CustomRole]:
    async with SessionLocal() as db:
        rows = (await db.scalars(select(CustomRole).where(CustomRole.workspace_id == ws))).all()
        return {r.prima_post or f"name:{r.name}": r for r in rows}


async def test_ensure_makes_one_role_per_post_once_and_keeps_edits(client):
    ws = await _ws(client)
    # A role named by hand already has a post's name: the post's role gets " (post)".
    r = await client.post(
        "/api/org/custom-roles",
        json={"name": "IT Manager", "base_role": "staff"},
        headers=csrf(client),
    )
    assert r.status_code == 201, r.text
    async with SessionLocal() as db:
        unit = OrgUnit(workspace_id=ws, key="hq", name="HQ")
        db.add(unit)
        await db.flush()
        pos = OrgPosition(
            workspace_id=ws,
            key="payroll-exec",
            title="Payroll Executive",
            unit_id=unit.id,
            aliases=["prima:hr", "under:cos"],
        )
        db.add(pos)
        await db.commit()
        pos_id = pos.id
    async with SessionLocal() as db:
        made = await post_roles.ensure(db, ws)
        await db.commit()
    assert len(made) == 53  # 52 Prima posts and the added one
    roles = await _roles(ws)
    assert roles["it_manager"].name == "IT Manager (post)"
    assert roles["it_manager"].base_role == "hod"
    assert roles["ceo"].name == "Chief Executive Officer" and roles["ceo"].base_role == "management"
    added = roles[f"custom:{pos_id}"]
    assert added.name == "Payroll Executive" and added.base_role == "hr"  # works like HR staff
    # Edited, then ensured again: nothing new, the edits stay.
    async with SessionLocal() as db:
        ceo = await db.get(CustomRole, roles["ceo"].id)
        ceo.base_role = "hr"
        ceo.grant = ["engine.view"]
        ceo.prima_hide = ["fleet"]
        await db.commit()
    async with SessionLocal() as db:
        await post_roles.ensure(db, ws)
        await db.commit()
        n = await db.scalar(
            select(func.count()).select_from(CustomRole).where(CustomRole.workspace_id == ws)
        )
    assert n == 54  # 53 post roles and the hand-made one
    ceo = (await _roles(ws))["ceo"]
    assert (ceo.base_role, ceo.grant, ceo.prima_hide) == ("hr", ["engine.view"], ["fleet"])
    # The added post renamed on Staff posts: its role follows; deleted with nobody in it: gone.
    async with SessionLocal() as db:
        p = await db.get(OrgPosition, pos_id)
        p.title = "Payroll Officer"
        await db.commit()
        await post_roles.ensure(db, ws)
        await db.commit()
    assert (await _roles(ws))[f"custom:{pos_id}"].name == "Payroll Officer"
    async with SessionLocal() as db:
        await db.delete(await db.get(OrgPosition, pos_id))
        await db.commit()
        await post_roles.ensure(db, ws)
        await db.commit()
    assert f"custom:{pos_id}" not in await _roles(ws)


# ---------------------------------------------------------------- the mirror


async def test_the_mirror_puts_people_in_their_posts_role(client, fake_prima):
    ws, b, u = await _office(client)
    async with SessionLocal() as db:
        names = {c["id"]: c["name"] for c in fake_prima["companies"]}
        await adopt.apply(db, await adopt.build(db, names), dry=False)
    async with SessionLocal() as db:
        omar_was = (await db.get(Membership, (ws, u["omar"]))).role
    assert omar_was in ("branch_manager", "hod")
    fake_prima["staff"] += [
        # Hana (staff) is made IT Manager in Prima: raised to HOD with the post's role.
        {"id": f"u-off-{u['hana']}", "name": "Hana", "title": "IT Manager", "role": "pwvsb_officer",
         "companyIds": ["pwvsb"], "department": "it", "email": "hana@example.com",
         "post": "it_manager"},
        # Omar (a manager) is made an IT Executive: staff, lower, so held with the role.
        {"id": f"u-off-{u['omar']}", "name": "Omar", "title": "IT Executive",
         "role": "pwvsb_officer", "companyIds": ["goodwill"], "department": "it",
         "email": "omar@example.com", "post": "it_executive"},
        # Pia has no post: as before (her level stays, no role).
        {"id": f"u-off-{u['pia']}", "name": "Pia", "title": "", "role": "pwvsb_officer",
         "companyIds": ["co-safe"], "email": "pia@example.com"},
    ]  # fmt: skip
    async with SessionLocal() as db:
        rep = await mirror.run(db, ws)
    roles = await _roles(ws)
    assert "Hana: staff -> hod" in rep.raised
    assert [(h["name"], h["to"], h["custom_role_id"]) for h in rep.held] == [
        ("Omar", "staff", roles["it_executive"].id)
    ]
    async with SessionLocal() as db:
        hana = await db.get(Membership, (ws, u["hana"]))
        assert (hana.role, hana.custom_role_id) == ("hod", roles["it_manager"].id)
        omar = await db.get(Membership, (ws, u["omar"]))
        assert (omar.role, omar.custom_role_id) == (omar_was, None)  # held
        pia = await db.get(Membership, (ws, u["pia"]))
        assert (pia.role, pia.custom_role_id) == ("staff", None)
    # Again: nothing new; the owner applies what was held, the role goes with it.
    async with SessionLocal() as db:
        again = await mirror.run(db, ws)
    assert not again.raised and not again.posts and len(again.held) == 1
    async with SessionLocal() as db:
        await mirror.run(db, ws, held_too=True)
    async with SessionLocal() as db:
        omar = await db.get(Membership, (ws, u["omar"]))
        assert (omar.role, omar.custom_role_id) == ("staff", roles["it_executive"].id)
    # Hana taken out of her post in Prima: the post's role goes; her level stays (office-made).
    fake_prima["staff"][1]["post"] = None
    async with SessionLocal() as db:
        rep = await mirror.run(db, ws)
    assert "Hana: no post" in rep.posts
    async with SessionLocal() as db:
        hana = await db.get(Membership, (ws, u["hana"]))
        assert (hana.role, hana.custom_role_id) == ("hod", None)

    # ------------------------------------------------ the API
    r = await client.get("/api/org/post-roles")
    assert r.status_code == 200, r.text
    data = r.json()
    by = {p["key"]: p for p in data["posts"]}
    assert len(by) == 52 and data["can_edit"]
    assert "owner" not in data["levels"] and "admin" not in data["levels"]
    assert [h["id"] for h in by["it_executive"]["holders"]] == [u["omar"]]
    assert by["ceo"]["group"] == "leaders" and by["ceo"]["views"]
    role = by["it_executive"]["role"]
    assert role["prima_post"] == "it_executive" and role["members"] == 1
    # Edited through PUT: the name stays the post's; a level a post cannot give is refused.
    body = {
        "name": "Something else",
        "description": "",
        "base_role": "supervisor",
        "grant": [],
        "revoke": [],
        "prima_modules": None,
        "prima_add": [],
        "prima_hide": ["fleet"],
    }
    r = await client.put(f"/api/org/custom-roles/{role['id']}", json=body, headers=csrf(client))
    assert r.status_code == 200, r.text
    assert r.json()["role"]["name"] == "IT Executive" and r.json()["role"]["prima_hide"] == [
        "fleet"
    ]
    async with SessionLocal() as db:
        assert (await db.get(Membership, (ws, u["omar"]))).role == "supervisor"
    r = await client.put(
        f"/api/org/custom-roles/{role['id']}",
        json={**body, "base_role": "admin"},
        headers=csrf(client),
    )
    assert r.status_code == 422 and r.json()["code"] == "post_level"
    # Never deleted; never picked by hand for a member.
    r = await client.request(
        "DELETE", f"/api/org/custom-roles/{role['id']}", json={}, headers=csrf(client)
    )
    assert r.status_code == 422 and r.json()["code"] == "post_role"
    r = await client.post(
        f"/api/members/{u['pia']}/custom-role",
        json={"custom_role_id": role["id"]},
        headers=csrf(client),
    )
    assert r.status_code == 422 and r.json()["code"] == "post_role"
    # The member list says their post.
    r = await client.get(f"/api/members/{u['omar']}")
    assert r.json()["prima_post"] == "it_executive"


# ---------------------------------------------------------------- right after a post change


def test_only_set_and_clear_of_a_post_run_the_mirror():
    m = prima_router._POST_CHANGE.match
    assert m("api/org/posts/set") and m("/api/org/posts/clear")
    assert not m("api/org/posts/note") and not m("api/org/posts") and not m("api/org/chart")


async def test_a_burst_of_post_changes_is_one_mirror_run(monkeypatch):
    runs: list[str] = []

    async def tick(ws: str) -> None:
        runs.append(ws)

    monkeypatch.setattr(mirror, "tick_one", tick)
    monkeypatch.setattr(post_roles, "DELAY", 0.05)
    for _ in range(5):
        post_roles.sync_soon("ws-1")
    await asyncio.sleep(0.2)
    assert runs == ["ws-1"]

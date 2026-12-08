"""P181c: one added-posts system, Fauzan's (Prima's custom-posts-v1, prima.post_customs).

Fitri (9 Dec 2026): "move to Fauzan's custom posts".
- prima/post_roles.py: a Prima added post gets an office role keyed by its Prima id, based like the
  post whose access it uses; a person is in it when Prima says so (StaffRecord.custom_post). An
  office added post (P178) not moved yet still counts first, so nobody's role changes mid-move.
- The office's own added posts are retired: the office refuses to write them.
- prima/custom_posts_move.py (python -m agentic.admin custom-posts-to-prima): dry run, then
  --apply through Prima's API as the CEO record; the office role goes with the post (same role,
  re-keyed; one copy per extra company); idempotent; audited.
Synthetic people only (example.com)."""

import json

import httpx
import pytest
from sqlalchemy import select

from agentic.api.routers import prima as prima_router
from agentic.core.db import SessionLocal
from agentic.models import AuditLog, CustomRole, Membership
from agentic.org.structure_models import OrgPosition, OrgUnit
from agentic.prima import adopt, custom_posts_move, mirror, post_roles
from agentic.prima import client as prima_client

from .conftest import csrf
from .test_p132_prima_master import _office
from .test_p132_prima_master import fake_prima as fake_prima  # noqa: F401 - the fixture
from .test_p179p_post_roles import _roles, _ws

CP_HR = "cp-aaaaaaaaaaa1"
CP_AE = "cp-aaaaaaaaaaa2"


def _custom(id_: str, label: str, based_on: str, **kw) -> prima_client.PostCustom:
    return prima_client.PostCustom(id=id_, label=label, based_on=based_on, reports_to="cos", **kw)


async def _legacy(ws: str, title: str, like: str, under: str = "cos", **kw) -> str:
    async with SessionLocal() as db:
        unit = await db.scalar(select(OrgUnit).where(OrgUnit.workspace_id == ws))
        if unit is None:
            unit = OrgUnit(workspace_id=ws, key="hq", name="HQ")
            db.add(unit)
            await db.flush()
        pos = OrgPosition(
            workspace_id=ws,
            key=f"pos-{title.lower().replace(' ', '-')}",
            title=title,
            unit_id=unit.id,
            aliases=[f"prima:{like}", f"under:{under}"],
            **kw,
        )
        db.add(pos)
        await db.commit()
        return pos.id


# ---------------------------------------------------------------- roles follow Prima's added posts


async def test_a_prima_added_post_gets_its_own_role_and_keeps_it_while_prima_is_quiet(client):
    ws = await _ws(client)
    up = [_custom(CP_HR, "Payroll Executive", "hr"), _custom(CP_AE, "Assistant", "admin_exec")]
    async with SessionLocal() as db:
        made = await post_roles.ensure(db, ws, up)
        await db.commit()
    assert len(made) == 54
    roles = await _roles(ws)
    assert (roles[CP_HR].name, roles[CP_HR].base_role) == ("Payroll Executive", "hr")
    assert roles[CP_AE].base_role == "branch_manager"  # works like an admin executive
    # Prima could not say (not answering): nothing of it goes.
    async with SessionLocal() as db:
        await post_roles.ensure(db, ws, None)
        await db.commit()
    assert CP_HR in await _roles(ws)
    # Renamed in Prima: the role follows. Ended in Prima, nobody in it: the role goes.
    up = [
        _custom(CP_HR, "Payroll Officer", "hr"),
        _custom(CP_AE, "Assistant", "admin_exec", ended=True),
    ]
    async with SessionLocal() as db:
        await post_roles.ensure(db, ws, up)
        await db.commit()
    roles = await _roles(ws)
    assert roles[CP_HR].name == "Payroll Officer" and CP_AE not in roles


async def test_role_for_prefers_an_office_post_not_moved_then_the_prima_one(client):
    ws = await _ws(client)
    pos_id = await _legacy(ws, "Payroll Executive", "hr")
    up = [_custom(CP_HR, "Payroll Executive", "hr"), _custom(CP_AE, "Clerk", "hr")]
    async with SessionLocal() as db:
        roles = await post_roles.ensure(db, ws, up)
        customs = await post_roles.custom_posts(db, ws, up)
        await db.commit()
    # The Prima copy of an office post not moved yet waits (no role of its own yet).
    assert f"custom:{pos_id}" in roles and CP_HR not in roles and CP_AE in roles
    rf = post_roles.role_for
    assert rf(roles, customs, "hr", "Payroll Executive", CP_HR)[0] == f"custom:{pos_id}"
    assert rf(roles, customs, "hr", "HR staff", CP_AE)[0] == CP_AE
    assert rf(roles, customs, "hr", "HR staff", None)[0] == "hr"
    assert rf(roles, customs, None, "Payroll Executive", CP_HR) is None
    # Once moved (marked upstream:<id>), the Prima post counts and the office one no more.
    async with SessionLocal() as db:
        p = await db.get(OrgPosition, pos_id)
        p.aliases = [*p.aliases, f"upstream:{CP_HR}"]
        await db.commit()
    async with SessionLocal() as db:
        roles = await post_roles.ensure(db, ws, up)
        customs = await post_roles.custom_posts(db, ws, up)
        await db.commit()
    assert CP_HR in roles and f"custom:{pos_id}" not in roles  # nobody followed it: gone
    assert rf(roles, customs, "hr", "Payroll Executive", CP_HR)[0] == CP_HR


async def test_the_mirror_puts_people_in_the_prima_added_posts_role(client, fake_prima):
    ws, b, u = await _office(client)
    async with SessionLocal() as db:
        names = {c["id"]: c["name"] for c in fake_prima["companies"]}
        await adopt.apply(db, await adopt.build(db, names), dry=False)
    fake_prima["staff"].append(
        {"id": f"u-off-{u['hana']}", "name": "Hana", "title": "HR staff", "role": "pwvsb_officer",
         "companyIds": ["pwvsb"], "department": "hr", "email": "hana@example.com",
         "post": "hr", "customPost": CP_HR},
    )  # fmt: skip
    up = [_custom(CP_HR, "Payroll Executive", "hr")]
    now = await mirror.read_prima()
    assert now.customs is None  # the fake Prima has no feed: an older Prima
    now.customs = up
    async with SessionLocal() as db:
        await mirror.run(db, ws, prima=now)
    roles = await _roles(ws)
    async with SessionLocal() as db:
        hana = await db.get(Membership, (ws, u["hana"]))
        assert (hana.role, hana.custom_role_id) == ("hr", roles[CP_HR].id)
    # The feed is read when Prima has it.
    old = prima_client.transport.handler  # type: ignore[attr-defined]

    def handler(req: httpx.Request) -> httpx.Response:
        if req.url.raw_path.decode() == "/api/office/post-customs":
            row = {
                "id": CP_HR,
                "label": "Payroll Executive",
                "basedOn": "hr",
                "reportsTo": "cos",
                "companyId": None,
                "unit": "HR",
                "holderIds": ["x"],
                "endedAt": None,
            }
            return httpx.Response(200, json={"installed": True, "customs": [row]})
        return old(req)

    prima_client.transport = httpx.MockTransport(handler)
    got = await prima_client.post_customs()
    assert got == [
        prima_client.PostCustom(CP_HR, "Payroll Executive", "hr", "cos", None, "HR", ("x",), False)
    ]


def test_an_added_post_change_through_the_proxy_runs_the_mirror():
    m = prima_router._POST_CHANGE.match
    for a in ("set", "clear", "custom", "custom-hold", "custom-end"):
        assert m(f"api/org/posts/{a}"), a
    assert not m("api/org/posts/note") and not m("api/org/posts/customs")


# ---------------------------------------------------------------- the office's own are retired


async def test_the_office_no_longer_writes_its_own_added_posts(client):
    ws = await _ws(client)
    pos_id = await _legacy(ws, "Payroll Executive", "hr")
    async with SessionLocal() as db:
        unit_id = (await db.get(OrgPosition, pos_id)).unit_id
    r = await client.post(
        "/api/org/structure/positions",
        json={"title": "Clerk", "unit_id": unit_id, "aliases": ["prima:hr", "under:cos"]},
        headers=csrf(client),
    )
    assert r.status_code == 409 and r.json()["code"] == "custom_post_in_prima", r.text
    r = await client.patch(
        f"/api/org/structure/positions/{pos_id}", json={"title": "X"}, headers=csrf(client)
    )
    assert r.status_code == 409 and r.json()["code"] == "custom_post_in_prima"
    r = await client.request(
        "DELETE", f"/api/org/structure/positions/{pos_id}", json={}, headers=csrf(client)
    )
    assert r.status_code == 409
    async with SessionLocal() as db:
        assert (await db.get(OrgPosition, pos_id)).title == "Payroll Executive"
    # An ordinary position is as before.
    r = await client.post(
        "/api/org/structure/positions",
        json={"title": "Clerk", "unit_id": unit_id},
        headers=csrf(client),
    )
    assert r.status_code == 201, r.text


# ---------------------------------------------------------------- the move


@pytest.fixture
def prima_posts(fake_prima):
    """Fake Prima's Staff posts (as the CEO record) and added posts, on top of fake_prima."""
    state = fake_prima
    state["customs"] = []
    state["calls"] = []
    state["templates"] = [
        {"key": "hr", "label": "HR staff (HR Administrator)", "where": "central", "needs": []},
        {"key": "admin_exec", "label": "Admin executive (company office)", "where": "office",
         "needs": []},
    ]  # fmt: skip
    state["canSet"] = True
    old = prima_client.transport.handler  # type: ignore[attr-defined]

    def handler(req: httpx.Request) -> httpx.Response:
        url = req.url.raw_path.decode()
        who = req.headers["x-office-user"]
        if url == "/api/office/post-customs":
            return httpx.Response(200, json={"installed": True, "customs": state["customs"]})
        if url == "/api/office/staff":
            ins = {h: c["id"] for c in state["customs"] for h in c["holderIds"]}
            return httpx.Response(
                200, json=[{**s, "customPost": ins.get(s["id"])} for s in state["staff"]]
            )
        if url == "/api/org/posts" and req.method == "GET":
            people = [
                {"id": s["id"], "name": s["name"], "postKey": s.get("post"),
                 "companyIds": s.get("companyIds", [])}
                for s in state["staff"] if s["id"] != who and not s.get("leader")
            ]  # fmt: skip
            return httpx.Response(
                200,
                json={
                    "customs": {"installed": True, "canSet": state["canSet"] and who == "u-ceo"},
                    "templates": state["templates"],
                    "companies": [{"id": c["id"], "name": c["name"]} for c in state["companies"]],
                    "people": people,
                },
            )
        if req.method == "POST" and url.startswith("/api/org/posts/custom"):
            b = json.loads(req.content)
            state["calls"].append((url, who, b))
            if url.endswith("/custom"):
                if any(
                    c["label"].lower() == b["label"].lower() and c["companyId"] == b["companyId"]
                    for c in state["customs"]
                ):
                    return httpx.Response(400, json={"message": "already there"})
                cid = f"cp-{len(state['customs']) + 1:012x}"
                state["customs"].append(
                    {"id": cid, "label": b["label"], "basedOn": b["basedOn"],
                     "companyId": b["companyId"], "reportsTo": b["reportsTo"], "unit": "",
                     "duties": b["duties"], "holderIds": [], "endedAt": None}
                )  # fmt: skip
                return httpx.Response(201, json={"id": cid, "label": b["label"]})
            c = next(x for x in state["customs"] if x["id"] == b["id"])
            s = next(x for x in state["staff"] if x["id"] == b["userId"])
            if s.get("post") != c["basedOn"]:
                return httpx.Response(400, json={"message": f"{s['name']} must first hold it"})
            c["holderIds"].append(s["id"])
            return httpx.Response(201, json={"id": c["id"], "userId": s["id"], "hold": True})
        return old(req)

    prima_client.transport = httpx.MockTransport(handler)
    return state


def _staff(uid: str, name: str, title: str, post: str, company: str) -> dict:
    email = f"{name.lower()}@example.com"
    return {"id": f"u-off-{uid}", "name": name, "title": title, "role": "pwvsb_officer",
            "companyIds": [company], "email": email, "post": post}  # fmt: skip


async def test_the_move_dry_run_then_apply_keeps_every_role_and_runs_once(client, prima_posts):
    ws, b, u = await _office(client)
    p = prima_posts
    async with SessionLocal() as db:
        names = {c["id"]: c["name"] for c in p["companies"]}
        await adopt.apply(db, await adopt.build(db, names), dry=False)
    pay = await _legacy(ws, "Payroll Executive", "hr", duties="Runs payroll\nFiles EPF")
    await _legacy(ws, "Payroll Clerk", "hr", under=f"custom:{pay}")
    clerk = await _legacy(ws, "Office Clerk", "admin_exec", under="company_manager")
    await _legacy(ws, "Runner", "admin_exec")
    p["staff"] += [
        _staff(u["hana"], "Hana", "Payroll Executive", "hr", "pwvsb"),
        _staff(u["omar"], "Omar", "Office Clerk", "admin_exec", "goodwill"),
        _staff(u["pia"], "Pia", "office clerk", "admin_exec", "co-safe"),
    ]
    # The roles as P179p left them: Hana follows the office post's role, edited by the owner.
    async with SessionLocal() as db:
        await mirror.run(db, ws)
    async with SessionLocal() as db:
        role = await db.scalar(select(CustomRole).where(CustomRole.prima_post == f"custom:{pay}"))
        role.grant = ["engine.view"]
        role.prima_hide = ["fleet"]
        await db.commit()
        pay_role = role.id
        clerk_role = (
            await db.scalar(select(CustomRole).where(CustomRole.prima_post == f"custom:{clerk}"))
        ).id
        hana = await db.get(Membership, (ws, u["hana"]))
        assert hana.custom_role_id == pay_role
        hana_role = hana.role

    # Dry run: the table, nothing changed anywhere.
    async with SessionLocal() as db:
        res = await custom_posts_move.run(db, ws)
    by = {ln.title: ln for ln in res.lines}
    assert by["Payroll Executive"].action == "create"
    assert [h.name for h in by["Payroll Executive"].groups[0].put_in] == ["Hana"]
    assert by["Payroll Clerk"].action == "create"
    assert not [x for x in by["Payroll Clerk"].info if "above" in x]  # moved first, then this
    assert by["Office Clerk"].action == "create"
    assert sorted(g.company for g in by["Office Clerk"].groups) == [
        "Goodwill Empire Sdn Bhd",
        "Safe Zone Security Sdn Bhd",
    ]
    assert by["Runner"].action == "skip" and "nobody in it" in by["Runner"].notes[0]
    table = res.table()
    assert "Payroll Executive" in table and "DRY RUN" in res.summary()
    assert p["customs"] == [] and p["calls"] == []
    async with SessionLocal() as db:
        assert (await db.get(OrgPosition, pay)).aliases == ["prima:hr", "under:cos"]

    # Apply.
    async with SessionLocal() as db:
        res = await custom_posts_move.run(db, ws, apply=True)
    by = {ln.title: ln for ln in res.lines}
    assert all(by[t].done for t in ("Payroll Executive", "Payroll Clerk", "Office Clerk"))
    made = {(c["label"], c["companyId"]): c for c in p["customs"]}
    assert set(made) == {
        ("Payroll Executive", None),
        ("Payroll Clerk", None),
        ("Office Clerk", "goodwill"),
        ("Office Clerk", "co-safe"),
    }
    cp_pay = made[("Payroll Executive", None)]["id"]
    assert made[("Payroll Executive", None)]["duties"] == ["Runs payroll", "Files EPF"]
    assert made[("Payroll Clerk", None)]["reportsTo"] == cp_pay  # under the moved post above
    assert made[("Payroll Clerk", None)]["duties"] == ["Works like HR staff (HR Administrator)."]
    assert made[("Office Clerk", "goodwill")]["reportsTo"] == "company_manager"
    assert made[("Office Clerk", "goodwill")]["holderIds"] == [f"u-off-{u['omar']}"]
    assert made[("Office Clerk", "co-safe")]["holderIds"] == [f"u-off-{u['pia']}"]
    assert made[("Payroll Executive", None)]["holderIds"] == [f"u-off-{u['hana']}"]
    assert {who for _, who, _ in p["calls"]} == {"u-ceo"}  # as Prima's CEO record
    # The office: the same role, now Prima's post; one copy for the second company.
    async with SessionLocal() as db:
        role = await db.get(CustomRole, pay_role)
        assert role.prima_post == cp_pay
        assert (role.grant, role.prima_hide) == (["engine.view"], ["fleet"])
        assert (await db.get(OrgPosition, pay)).aliases == [
            "prima:hr",
            "under:cos",
            f"upstream:{cp_pay}",
        ]
        cr = await db.get(CustomRole, clerk_role)
        copies = (
            await db.scalars(
                select(CustomRole).where(
                    CustomRole.workspace_id == ws, CustomRole.name.like("Office Clerk%")
                )
            )
        ).all()
        assert len(copies) == 2 and {c.base_role for c in copies} == {cr.base_role}
        assert {c.prima_post for c in copies} == {
            made[("Office Clerk", "goodwill")]["id"],
            made[("Office Clerk", "co-safe")]["id"],
        }
        actions = (
            await db.scalars(
                select(AuditLog.action).where(
                    AuditLog.workspace_id == ws, AuditLog.actor == "system:admin-cli"
                )
            )
        ).all()
        assert actions.count("prima.custom_post_added") == 4
        assert actions.count("prima.custom_post_holder") == 3
        assert actions.count("org.custom_post_moved") == 3
    # The mirror after the move: Hana keeps exactly her role and level.
    async with SessionLocal() as db:
        await mirror.run(db, ws, prima=await mirror.read_prima())
    async with SessionLocal() as db:
        hana = await db.get(Membership, (ws, u["hana"]))
        assert (hana.role, hana.custom_role_id) == (hana_role, pay_role)
        pia = await db.get(Membership, (ws, u["pia"]))
        assert pia.custom_role_id in {c.id for c in copies}
    # Again: nothing more is sent; everything is "moved".
    n = len(p["calls"])
    async with SessionLocal() as db:
        res = await custom_posts_move.run(db, ws, apply=True)
    assert len(p["calls"]) == n
    assert {ln.action for ln in res.lines} == {"moved", "skip"}


async def test_the_move_leaves_a_post_as_it_is_when_someone_cannot_be_put_in(client, prima_posts):
    ws, b, u = await _office(client)
    p = prima_posts
    pos = await _legacy(ws, "Payroll Executive", "hr")
    p["staff"] += [
        {**_staff(u["hana"], "Hana", "Payroll Executive", "hr", "pwvsb"), "leader": True},
    ]
    async with SessionLocal() as db:
        res = await custom_posts_move.run(db, ws, apply=True)
    ln = res.lines[0]
    assert not ln.done and "Hana's post is not set on Staff posts" in ln.notes
    async with SessionLocal() as db:
        assert (await db.get(OrgPosition, pos)).aliases == ["prima:hr", "under:cos"]
    # Fixed in Prima, run again: it takes the post already there and finishes.
    p["staff"][-1].pop("leader")
    async with SessionLocal() as db:
        res = await custom_posts_move.run(db, ws, apply=True)
    assert res.lines[0].done and len(p["customs"]) == 1
    assert p["customs"][0]["holderIds"] == [f"u-off-{u['hana']}"]


async def test_the_move_needs_someone_who_may_add_posts(client, prima_posts):
    ws = await _ws(client)
    prima_posts["canSet"] = False
    async with SessionLocal() as db:
        with pytest.raises(custom_posts_move.MoveError, match="cannot add posts"):
            await custom_posts_move.run(db, ws)


async def test_the_admin_command_prints_the_table_and_changes_nothing(client, prima_posts, capsys):
    from agentic import admin

    ws = await _ws(client)
    await _legacy(ws, "Payroll Executive", "hr")
    await admin.custom_posts_to_prima(False, None, None)
    out = capsys.readouterr().out
    assert "Office post" in out and "Payroll Executive" in out and "create" in out
    assert "DRY RUN (nothing changed)" in out and "--apply" in out
    assert prima_posts["calls"] == []

"""P150d: the Companies view made fully flexible (the owner, 29 Nov 2026: "for companies, make
it I can add and delete departments as well ... add/delete departments, add/delete company, and
all of the things there. Make sure all is fully saved and reflected immediately once altered.
And then for the user, we can see our own org chart to see who we are reporting to").

- A department (or company) unit is deleted with everything under it, its roles moved to the
  unit picked (holders keep them) or removed (holders to Unsorted), its office members moved;
  the office department or company goes with it and is not made again on the next read.
- What Prima keeps (its company, its central departments in its companies) and a company with
  office records can only be hidden: the same moves, the unit kept off the chart, shown again.
- Staff change nothing; everyone reads their own place (/api/org/structure/me).
Synthetic people only."""

from datetime import UTC, datetime

from sqlalchemy import select

from agentic.core.db import SessionLocal
from agentic.models import BrainFact, Membership, Workspace

from .test_office_roles import as_role, member
from .test_p145_structure import actions, group, jh, read


async def company(c, name: str, depts: list[str]) -> dict:
    b = (
        await c.post("/api/branches", json={"name": name, "seed_departments": False}, headers=jh(c))
    ).json()
    out = {"branch": b, "dept": {}}
    for d in depts:
        r = await c.post(f"/api/branches/{b['id']}/departments", json={"name": d}, headers=jh(c))
        assert r.status_code == 201, r.text
        out["dept"][d] = r.json()["id"]
    return out


def unit_of(s: dict, *, branch: str | None = None, dept: str | None = None) -> dict:
    if dept:
        return next(u for u in s["units"] if u["department_id"] == dept)
    return next(u for u in s["units"] if u["branch_id"] == branch and not u["department_id"])


async def role_in(c, unit_id: str, title: str, boss: str | None = None) -> dict:
    r = await c.post(
        "/api/org/structure/positions",
        json={"title": title, "unit_id": unit_id, "reports_to_id": boss},
        headers=jh(c),
    )
    assert r.status_code == 201, r.text
    return r.json()


async def place(c, uid: str, pos: str) -> None:
    r = await c.put(f"/api/members/{uid}/position", json={"position_id": pos}, headers=jh(c))
    assert r.status_code == 200, r.text


async def membership(ws: str, uid: str) -> Membership:
    async with SessionLocal() as db:
        m = await db.get(Membership, (ws, uid))
        assert m is not None
        return m


async def test_department_added_renamed_and_deleted_into_another(client):
    o = await group(client)
    k = await company(client, "Kilat Sdn Bhd", ["Logistics", "Admin"])
    bid = k["branch"]["id"]
    s = await read(client)
    co = unit_of(s, branch=bid)
    logi = unit_of(s, dept=k["dept"]["Logistics"])
    admin = unit_of(s, dept=k["dept"]["Admin"])
    assert logi["parent_id"] == co["id"] and admin["parent_id"] == co["id"]
    # A sub-department under Logistics, a role in each, someone holding them.
    r = await client.post(
        "/api/org/structure/units",
        json={"name": "Fleet", "parent_id": logi["id"], "kind": "department"},
        headers=jh(client),
    )
    fleet = r.json()
    lead = await role_in(client, logi["id"], "Logistics Lead")
    drv = await role_in(client, fleet["id"], "Fleet Driver", lead["id"])
    ali = (
        await member(
            client, "ali@example.com", "staff", branch_id=bid, department_id=k["dept"]["Logistics"]
        )
    )["member"]["user_id"]
    await place(client, ali, drv["id"])
    # Renamed (the unit; the office department follows with its own call).
    r = await client.patch(
        f"/api/org/structure/units/{logi['id']}", json={"name": "Logistik"}, headers=jh(client)
    )
    assert r.status_code == 200 and r.json()["name"] == "Logistik"

    r = await client.get(f"/api/org/structure/units/{logi['id']}/removal")
    assert r.status_code == 200, r.text
    chk = r.json()
    assert chk["can_delete"] is True and chk["office"] == "department"
    assert (chk["units"], chk["roles"], chk["holders"], chk["members"]) == (2, 2, 1, 1)
    # Never into itself.
    r = await client.post(
        f"/api/org/structure/units/{logi['id']}/remove",
        json={"move_to": fleet["id"]},
        headers=jh(client),
    )
    assert r.status_code == 422 and r.json()["code"] == "move_inside"
    r = await client.post(
        f"/api/org/structure/units/{logi['id']}/remove",
        json={"move_to": admin["id"]},
        headers=jh(client),
    )
    assert r.status_code == 200, r.text
    assert r.json() == {
        "done": "deleted",
        "roles_moved": 2,
        "roles_removed": 0,
        "people_unsorted": 0,
        "members_moved": 1,
    }
    after = await read(client)
    ids = {u["id"] for u in after["units"]}
    assert logi["id"] not in ids and fleet["id"] not in ids
    assert {after["pos"][lead["key"]]["unit_id"], after["pos"][drv["key"]]["unit_id"]} == {
        admin["id"]
    }
    assert after["pos"][drv["key"]]["reports_to_id"] == lead["id"]  # the line kept
    assert after["member"][ali]["position_id"] == drv["id"]  # still holds it
    assert after["member"][ali]["department_id"] == k["dept"]["Admin"]
    # The office department went too, and nothing makes it again.
    branches = {b["id"]: b for b in (await client.get("/api/branches")).json()}
    assert [d["name"] for d in branches[bid]["departments"]] == ["Admin"]
    assert not any(
        u["department_id"] == k["dept"]["Logistics"] for u in (await read(client))["units"]
    )
    assert "org.unit_removed" in await actions(o["ws"])


async def test_department_to_unsorted_then_the_company_goes(client):
    o = await group(client)
    k = await company(client, "Kilat Sdn Bhd", ["Logistics"])
    bid = k["branch"]["id"]
    s = await read(client)
    logi = unit_of(s, dept=k["dept"]["Logistics"])
    boss = await role_in(client, s["unit"]["group_director_office"]["id"], "Group Logistics Head")
    lead = await role_in(client, logi["id"], "Logistics Lead", boss["id"])
    under = await role_in(client, s["unit"]["group_director_office"]["id"], "Clerk", lead["id"])
    bob = (
        await member(
            client, "bob@example.com", "staff", branch_id=bid, department_id=k["dept"]["Logistics"]
        )
    )["member"]["user_id"]
    await place(client, bob, lead["id"])
    r = await client.post(
        f"/api/org/structure/units/{logi['id']}/remove", json={}, headers=jh(client)
    )
    assert r.status_code == 200, r.text
    assert r.json()["roles_removed"] == 1 and r.json()["people_unsorted"] == 1
    after = await read(client)
    assert lead["key"] not in after["pos"]
    assert after["pos"][under["key"]]["reports_to_id"] == boss["id"]  # up to the next boss
    assert after["member"][bob]["position_id"] is None  # Unsorted, never lost
    assert after["member"][bob]["department_id"] is None

    # The company itself: no Prima link and no records of its own, so it may go.
    co = unit_of(after, branch=bid)
    chk = (await client.get(f"/api/org/structure/units/{co['id']}/removal")).json()
    assert chk["can_delete"] is True and chk["office"] == "company" and chk["members"] == 1
    r = await client.post(
        f"/api/org/structure/units/{co['id']}/remove",
        json={"move_to": s["unit"]["goodwill_empire"]["id"]},
        headers=jh(client),
    )
    assert r.status_code == 200, r.text
    assert bid not in {b["id"] for b in (await client.get("/api/branches")).json()}
    m = await membership(o["ws"], bob)
    assert m.branch_id == o["gw"]["id"] and o["gw"]["id"] in m.branch_ids  # moved, kept
    again = await read(client)
    assert not any(u["branch_id"] == bid for u in again["units"])  # not made again
    assert bob in again["member"]


async def test_prima_kept_and_records_can_only_be_hidden(client):
    o = await group(client)
    gw = o["gw"]["id"]
    async with SessionLocal() as db:
        w = await db.get(Workspace, o["ws"])
        assert w is not None
        w.settings = {**(w.settings or {}), "prima_companies": {gw: "c-prima-1"}}
        await db.commit()
    s = await read(client)
    # Never every company at once: the unit they sit under can only be hidden.
    r = await client.get(f"/api/org/structure/units/{s['unit']['pwvsb_group']['id']}/removal")
    assert r.json()["reason_code"] == "has_companies"
    co = s["unit"]["goodwill_empire"]
    chk = (await client.get(f"/api/org/structure/units/{co['id']}/removal")).json()
    assert chk["can_delete"] is False and chk["reason_code"] == "prima_company" and chk["reason"]
    r = await client.post(
        f"/api/org/structure/units/{co['id']}/remove", json={}, headers=jh(client)
    )
    assert r.status_code == 409 and r.json()["code"] == "prima_company"
    # Prima's own Finance in a Prima company: hidden only.
    fin = next(
        u
        for u in s["units"]
        if u["department_id"] and u["branch_id"] == gw and u["name"].lower() == "finance"
    )
    chk = (await client.get(f"/api/org/structure/units/{fin['id']}/removal")).json()
    assert chk["reason_code"] == "prima_department"
    sue = (await member(client, "sue@example.com", "staff", branch_id=gw))["member"]["user_id"]
    pos = await role_in(client, fin["id"], "Accounts Clerk")
    await place(client, sue, pos["id"])
    r = await client.post(
        f"/api/org/structure/units/{fin['id']}/remove",
        json={"hide": True, "move_to": co["id"]},
        headers=jh(client),
    )
    assert r.status_code == 200 and r.json()["done"] == "hidden"
    after = await read(client)
    hidden = next(u for u in after["units"] if u["id"] == fin["id"])
    assert hidden["hidden"] is True
    assert after["pos"][pos["key"]]["unit_id"] == co["id"]  # its role moved out first
    assert after["member"][sue]["position_id"] == pos["id"]
    assert len(after["units"]) == len(s["units"])  # nothing made again in its place
    r = await client.patch(
        f"/api/org/structure/units/{fin['id']}", json={"hidden": False}, headers=jh(client)
    )
    assert r.status_code == 200 and r.json()["hidden"] is False

    # A company with its own office records (here a fact of its brain): hidden only.
    k = await company(client, "Rekod Sdn Bhd", [])
    async with SessionLocal() as db:
        db.add(
            BrainFact(
                workspace_id=o["ws"],
                branch_id=k["branch"]["id"],
                text="x",
                source_kind="person",
                created_by="test",
                valid_from=datetime.now(UTC),
                created_at=datetime.now(UTC),
            )
        )
        await db.commit()
    kc = unit_of(await read(client), branch=k["branch"]["id"])
    chk = (await client.get(f"/api/org/structure/units/{kc['id']}/removal")).json()
    assert chk["reason_code"] == "company_records"
    r = await client.post(
        f"/api/org/structure/units/{kc['id']}/remove", json={"hide": True}, headers=jh(client)
    )
    assert r.status_code == 200
    assert k["branch"]["id"] in {b["id"] for b in (await client.get("/api/branches")).json()}
    assert "org.unit_hidden" in await actions(o["ws"])


async def test_staff_change_nothing_and_see_their_own_place(client):
    o = await group(client)
    s = await read(client)
    gw = o["gw"]["id"]
    made = {}
    for name, role in [("mia", "management"), ("bea", "branch_manager"), ("tom", "staff"),
                       ("kim", "staff"), ("ray", "staff")]:  # fmt: skip
        made[name] = (await member(client, f"{name}@example.com", role, branch_id=gw))["member"][
            "user_id"
        ]
    sam_c = await as_role(client, "sam@example.com", "staff", branch_id=gw)
    sam = (await sam_c.get("/api/auth/me")).json()["user"]["id"]
    for who, boss in [("bea", "mia"), ("tom", "bea"), ("kim", sam)]:
        r = await client.patch(
            f"/api/members/{made[who]}",
            json={"reports_to_user_id": made.get(boss, boss)},
            headers=jh(client),
        )
        assert r.status_code == 200, r.text
    r = await client.patch(
        f"/api/members/{sam}", json={"reports_to_user_id": made["bea"]}, headers=jh(client)
    )
    assert r.status_code == 200, r.text
    # Ray has no line: his manager comes from the roles (his role reports to Bea's).
    unit = s["unit"]["goodwill_empire"]["id"]
    head = await role_in(client, unit, "Head of Kilang")
    hand = await role_in(client, unit, "Kilang Hand", head["id"])
    await place(client, made["bea"], head["id"])
    await place(client, made["ray"], hand["id"])
    await place(client, sam, hand["id"])

    # Staff: no changes.
    r = await sam_c.get(f"/api/org/structure/units/{unit}/removal")
    assert r.status_code == 403
    r = await sam_c.post(f"/api/org/structure/units/{unit}/remove", json={}, headers=jh(sam_c))
    assert r.status_code == 403
    r = await sam_c.patch(
        f"/api/org/structure/units/{unit}", json={"name": "Mine"}, headers=jh(sam_c)
    )
    assert r.status_code == 403

    r = await sam_c.get("/api/org/structure/me")
    assert r.status_code == 200, r.text
    me = r.json()
    assert me["me"]["user_id"] == sam and me["me"]["position_title"] == "Kilang Hand"
    assert [(c["user_id"], c["via"]) for c in me["chain"]] == [
        (made["bea"], "line"),
        (made["mia"], "line"),
    ]
    # Tom by his line, Ray by his role: both under Bea.
    assert {p["user_id"] for p in me["peers"]} == {made["tom"], made["ray"]}
    assert [p["user_id"] for p in me["reports"]] == [made["kim"]]
    assert [u["id"] for u in me["units"]][0] == unit
    assert me["units"][-1]["id"] == s["unit"]["pwvsb_group"]["id"]
    assert "@" not in r.text  # no emails

    ray = await as_role(client, "ray2@example.com", "staff", branch_id=gw)
    rid = (await ray.get("/api/auth/me")).json()["user"]["id"]
    await place(client, rid, hand["id"])
    mine = (await ray.get("/api/org/structure/me")).json()
    # P176: placing Ray in the post sets his line to the holder of the post above (Bea).
    assert [(c["user_id"], c["via"]) for c in mine["chain"]][0] == (made["bea"], "line")
    async with SessionLocal() as db:
        assert (
            await db.scalar(select(Membership.position_id).where(Membership.user_id == rid))
        ) == hand["id"]

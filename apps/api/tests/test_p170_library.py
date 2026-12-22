"""P170 Library (Fitri, 2 Dec 2026):
- two people of the same company: what A uploads into a company folder, B sees in that folder
  (at once, not only after the AI has read it), restricted files and other companies aside;
- nothing is held back any more: the scan records and masks, never hides or blocks a file, and the
  files held back before are released (migration 0095);
- four more Library units (Warehouse Inventory, Asset Prisma, Logistic, AP Administrator), made
  once in the group employer;
- the Unit HOD role: given Library units, they see and manage those units' documents only, and so
  do their agents; assigned by the same people as a Group HOD;
- a member's Library entry (GET /api/members/{id}/library-entry).

All people and companies are synthetic (example.com); no model is called.
"""

import importlib.util
from pathlib import Path
from types import SimpleNamespace

import pytest
from sqlalchemy import select

from agentic.agents import dispatch
from agentic.core.db import SessionLocal, engine
from agentic.documents import service
from agentic.intake import scan, sort
from agentic.knowledge import library_units
from agentic.models import Department, DocFile

from .conftest import csrf
from .test_agents import office
from .test_office_roles import as_role, member, signed_in
from .test_p143_library_units import add_dept, group, jh, send, units_of

TEXT = {"x-file-type": "text/plain", "content-type": "application/octet-stream"}


@pytest.fixture
def unread(monkeypatch):
    """Uploads are stored but nobody reads them (a long read, or "AI reads later")."""

    async def start_intake(batch_id):
        return None

    async def start_file_extract(file_id):
        return None

    monkeypatch.setattr(dispatch, "start_intake", start_intake)
    monkeypatch.setattr(dispatch, "start_file_extract", start_file_extract)


async def upload(c, branch_id: str, name: str, folder: str = "", **extra) -> dict:
    params = {"name": name, "branch_id": branch_id, **extra}
    if folder:
        params["folder"] = folder
    r = await c.post(
        "/api/intake",
        params=params,
        content=b"Laporan bulanan syarikat.\n" * 20,
        headers={**csrf(c), **TEXT},
    )
    assert r.status_code == 201, r.text
    return r.json()


async def names_in(c, branch_id: str, folder: str) -> set[str]:
    r = await c.get("/api/files", params={"branch_id": branch_id, "folder": folder})
    assert r.status_code == 200, r.text
    return {f["name"] for f in r.json()}


async def ws_of(c) -> str:
    return (await c.get("/api/auth/me")).json()["workspace"]["id"]


# ================================================================ 3. B sees A's upload


async def test_b_sees_what_a_uploaded_into_a_company_folder(client, unread):
    o = await office(client)
    bid = o["branch"]["id"]
    ops = o["depts"]["Operations"]
    a = await as_role(client, "a@example.com", "staff", branch_id=bid, department_id=ops)
    b = await as_role(
        client, "b@example.com", "staff", branch_id=bid, department_id=o["depts"]["Finance"]
    )
    other = (
        await client.post("/api/branches", json={"name": "Jaya Bhd"}, headers=jh(client))
    ).json()
    far = await as_role(client, "far@example.com", "staff", branch_id=other["id"])

    await upload(a, bid, "Laporan Mac.txt", folder="Projek")
    assert sort.sensitive_words("", "Slip gaji Mac.txt")
    await upload(a, bid, "Slip gaji Mac.txt", folder="Projek")

    # B (another department of the same company) sees it in that folder before any reading.
    assert await names_in(b, bid, "Projek") == {"Laporan Mac.txt"}
    tree = (await b.get("/api/files/tree", params={"branch_id": bid})).json()
    assert next(f for f in tree["folders"] if f["path"] == "Projek")["files"] == 1
    f = (await b.get("/api/files", params={"branch_id": bid, "folder": "Projek"})).json()[0]
    assert (await b.get(f"/api/files/{f['id']}")).status_code == 200
    assert (await b.get(f"/api/files/{f['id']}/view")).status_code == 200
    # A sees both (the restricted one is theirs); another company sees nothing.
    assert await names_in(a, bid, "Projek") == {"Laporan Mac.txt", "Slip gaji Mac.txt"}
    assert await names_in(far, bid, "Projek") == set()
    async with SessionLocal() as db:
        rows = (await db.scalars(select(DocFile).where(DocFile.branch_id == bid))).all()
    assert all(r.library for r in rows)
    assert {r.name for r in rows if r.restricted} == {"Slip gaji Mac.txt"}


# ================================================================ 2. nothing held back


async def test_the_scan_records_and_masks_but_never_holds_back(client, unread):
    text = "Portal ePerolehan\nID log masuk: ali.k\nKata laluan: Rahsia#2026x\n"
    found = scan.scan(text)
    assert found.quarantine  # serious enough that it used to be held back
    f = SimpleNamespace(sensitive={}, quarantined=False)
    scan.apply(f, found)
    assert f.quarantined is False and "password" in f.sensitive["credentials"]
    assert "Rahsia#2026x" not in scan.mask(text)

    o = await office(client)
    bid = o["branch"]["id"]
    up = await upload(client, bid, "Panduan.txt", folder="Tender")
    fid = (await client.get("/api/files", params={"batch_id": up["id"]})).json()[0]["id"]
    r = await client.post(
        f"/api/files/{fid}/quarantine", json={"reason": "Checked by the team."}, headers=jh(client)
    )
    assert r.status_code == 400 and r.json()["code"] == "hold_back_off"
    tree = (await client.get("/api/files/tree", params={"branch_id": bid})).json()
    assert all(x["flagged"] == 0 for x in tree["folders"])


async def test_migration_releases_held_back_files(client, unread):
    o = await office(client)
    bid = o["branch"]["id"]
    ws = await ws_of(client)
    async with SessionLocal() as db:
        held = DocFile(
            workspace_id=ws,
            branch_id=bid,
            name="Kata laluan.txt",
            mime="text/plain",
            status="ready",
            created_by="user:someone",
            batch_id=None,
            quarantined=True,
            library=False,
            sensitive={"credentials": ["password"]},
        )
        db.add(held)
        await db.commit()
        hid = held.id
    path = Path(__file__).parents[1] / "alembic" / "versions" / "0095_unit_hod_release_held.py"
    spec = importlib.util.spec_from_file_location("m0095", path)
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    async with engine.begin() as conn:

        def run(sync_conn):
            mod.op = SimpleNamespace(get_bind=lambda: sync_conn)
            mod._release()

        await conn.run_sync(run)
    async with SessionLocal() as db:
        f = await db.get(DocFile, hid)
        assert f.quarantined is False
        assert f.sensitive["released"] is True and f.sensitive["credentials"] == ["password"]


# ================================================================ 4. the new units


async def test_four_more_units_are_made_once(client):
    o = await group(client)
    pw = o["pw"]["id"]
    # A Logistics department already there is the Logistic unit (not made again).
    logistics = await add_dept(pw, "Logistics", "logistics")
    ws = await ws_of(client)
    async with SessionLocal() as db:
        made = await library_units.ensure(db, ws)
        await db.commit()
    assert made[:3] == ["warehouse_inventory", "asset_prisma", "ap_administrator"]
    assert "logistic" not in made and "procurement" in made  # P212: the other central ones too
    async with SessionLocal() as db:
        assert await library_units.ensure(db, ws) == []
        names = set(
            (await db.scalars(select(Department.name).where(Department.branch_id == pw))).all()
        )
    assert {"Warehouse Inventory", "Asset Prisma", "AP Administrator"} <= names
    found = await units_of(client)
    assert list(found)[:7] == [
        "hr",
        "audit",
        "finance",
        "warehouse_inventory",
        "asset_prisma",
        "logistic",
        "ap_administrator",
    ]
    assert found["warehouse_inventory"]["label"] == "Warehouse Inventory"
    assert found["logistic"]["department_id"] == logistics
    assert {u["branch_id"] for u in found.values()} == {pw}


# ================================================================ 5. Unit HOD


async def unit_setting(client) -> dict:
    o = await group(client)
    ws = await ws_of(client)
    async with SessionLocal() as db:
        await library_units.ensure(db, ws)
        await db.commit()
    o["units"] = await units_of(client)
    o["ws"] = ws
    return o


async def test_unit_hod_sees_and_manages_their_units_only(client, unread):
    o = await unit_setting(client)
    pw, maju = o["pw"]["id"], o["branch"]["id"]
    wh = o["units"]["warehouse_inventory"]["department_id"]
    hr = o["units"]["hr"]["department_id"]

    # Given like a Group HOD: by people who manage members, not by a branch manager.
    bm = await as_role(client, "bm@example.com", "branch_manager", branch_id=maju)
    r = await bm.post(
        "/api/members",
        json={"email": "x@example.com", "name": "X", "role": "unit_hod"},
        headers=csrf(bm),
    )
    assert r.status_code == 403
    assert "unit_hod" in (await client.get("/api/auth/me")).json()["assignable_roles"]
    m = await member(client, "uh@example.com", "unit_hod", branch_id=pw)
    uid = m["member"]["user_id"]
    r = await client.put(
        f"/api/members/{uid}/library",
        json={"grants": {"units": ["warehouse_inventory"], "companies": [], "departments": []}},
        headers=jh(client),
    )
    assert r.status_code == 200, r.text
    uh = await signed_in("uh@example.com", m["temp_password"])

    for c, bid, did, name in (
        (client, pw, wh, "Stok gudang.txt"),
        (client, pw, hr, "Polisi HR.txt"),
        (client, maju, None, "Maju umum.txt"),
        (client, pw, None, "PWVSB umum.txt"),
    ):
        r = await send(c, bid, did, name) if did else None
        if r is None:
            await upload(c, bid, name)
        else:
            assert r.status_code == 201, r.text

    seen = {f["name"] for f in (await uh.get("/api/files")).json()}
    assert seen == {"Stok gudang.txt"}
    assert list(await units_of(uh)) == ["warehouse_inventory"]
    assert (await uh.get("/api/library/units/hr")).status_code == 403
    tree = (await uh.get("/api/files/tree", params={"branch_id": pw, "department_id": hr})).json()
    assert tree["total_files"] == 0

    # Restricted files of their unit too; they file into it, never into another unit.
    async with SessionLocal() as db:
        secret = DocFile(
            workspace_id=o["ws"],
            branch_id=pw,
            department_id=wh,
            name="Kontrak pembekal.txt",
            mime="text/plain",
            status="ready",
            created_by="user:someone",
            library=True,
            restricted=True,
        )
        db.add(secret)
        await db.commit()
    seen = {f["name"] for f in (await uh.get("/api/files")).json()}
    assert seen == {"Stok gudang.txt", "Kontrak pembekal.txt"}
    assert (await send(uh, pw, wh, "Terimaan.txt")).status_code == 201
    assert (await send(uh, pw, hr, "Cuba.txt")).status_code == 403

    # They manage the unit's documents someone else uploaded.
    stock = next(f for f in (await uh.get("/api/files")).json() if f["name"] == "Stok gudang.txt")
    r = await uh.patch(
        f"/api/files/{stock['id']}", json={"name": "Stok gudang Mac.txt"}, headers=jh(uh)
    )
    assert r.status_code == 200, r.text

    # Their AI reads the unit (never a restricted file) and their own files, nothing else.
    agent = SimpleNamespace(
        id="ag_unit_test",
        workspace_id=o["ws"],
        branch_id=pw,
        department_id=None,
        owner_user_id=uid,
        clone_of=None,
        is_twin=True,
    )
    async with SessionLocal() as db:
        ai = set(
            (
                await db.scalars(
                    select(DocFile.name).where(
                        DocFile.workspace_id == o["ws"], service.agent_files(agent)
                    )
                )
            ).all()
        )
    assert ai == {"Stok gudang Mac.txt", "Terimaan.txt"}


# ================================================================ 6. Library entry


async def test_library_entry_shows_and_saves_units(client, unread):
    o = await unit_setting(client)
    pw = o["pw"]["id"]
    m = await member(client, "uh@example.com", "unit_hod", branch_id=pw)
    uid = m["member"]["user_id"]
    r = await client.get(f"/api/members/{uid}/library-entry")
    assert r.status_code == 200, r.text
    e = r.json()
    assert e["unit_hod"] is True and e["can_edit"] is True and e["role_label"] == "Unit HOD"
    assert [u["key"] for u in e["units"]][3:7] == [
        "warehouse_inventory",
        "asset_prisma",
        "logistic",
        "ap_administrator",
    ]
    assert not any(u["given"] or u["by_role"] for u in e["units"])

    r = await client.put(
        f"/api/members/{uid}/library",
        json={"grants": {"units": ["logistic"], "companies": [], "departments": []}},
        headers=jh(client),
    )
    assert r.status_code == 200, r.text
    e = (await client.get(f"/api/members/{uid}/library-entry")).json()
    assert [u["key"] for u in e["units"] if u["given"]] == ["logistic"]

    # Their own entry: read only. Someone outside their line: not theirs to see.
    uh = await signed_in("uh@example.com", m["temp_password"])
    mine = await uh.get(f"/api/members/{uid}/library-entry")
    assert mine.status_code == 200 and mine.json()["can_edit"] is False
    staff = await as_role(client, "s@example.com", "staff", branch_id=pw)
    assert (await staff.get(f"/api/members/{uid}/library-entry")).status_code in (403, 404)

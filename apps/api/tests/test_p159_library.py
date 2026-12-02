"""P159 Library: deleting a folder with everything in it, uploading fast with the AI reading
later (and the catch-up that never leaves an upload unread), "sort into folders automatically"
off leaving every file where it was uploaded, and the people who review files other companies
upload for a company (who is told, who may open them, who may choose them).

All people and companies are synthetic (example.com); no model is called.
"""

from datetime import UTC, datetime, timedelta

import pytest
from sqlalchemy import select, update

from agentic.agents import dispatch
from agentic.core.db import SessionLocal
from agentic.intake import pipeline
from agentic.knowledge import indexer
from agentic.models import AuditLog, DocFile, FileHandoff, IntakeBatch, Workspace

from .conftest import csrf
from .test_agents import office
from .test_office_roles import as_role, member

TEXT = {"x-file-type": "text/plain", "content-type": "application/octet-stream"}


def jh(c) -> dict[str, str]:
    return {**csrf(c), "content-type": "application/json"}


@pytest.fixture
def started(monkeypatch):
    """The worker's starts, recorded (nothing is read unless a test runs it)."""
    calls: dict[str, list[str]] = {"intake": [], "file": []}

    async def start_intake(batch_id):
        calls["intake"].append(batch_id)

    async def start_file_extract(file_id):
        calls["file"].append(file_id)

    monkeypatch.setattr(dispatch, "start_intake", start_intake)
    monkeypatch.setattr(dispatch, "start_file_extract", start_file_extract)
    return calls


async def send(c, branch_id, name, body=b"", **params):
    q = {"name": name, "branch_id": branch_id, **params}
    r = await c.post(
        "/api/intake",
        params=q,
        content=body or b"Dokumen pejabat untuk syarikat ini.\n" * 20,
        headers={**csrf(c), **TEXT},
    )
    assert r.status_code == 201, r.text
    return r.json()


async def files_of(branch_id: str) -> dict[str, DocFile]:
    async with SessionLocal() as db:
        rows = (await db.scalars(select(DocFile).where(DocFile.branch_id == branch_id))).all()
    return {f.name: f for f in rows}


async def actions(name: str) -> list[AuditLog]:
    async with SessionLocal() as db:
        return list((await db.scalars(select(AuditLog).where(AuditLog.action == name))).all())


# ================================================================ 1. delete with everything


async def test_delete_a_folder_with_everything_in_it(client, started):
    o = await office(client)
    bid = o["branch"]["id"]
    b = await send(client, bid, "a.txt", folder="Lama")
    await send(client, bid, "Dalam/b.txt", folder="Lama", batch=b["id"])
    await send(client, bid, "c.txt", folder="Lama/Dalam", batch=b["id"])
    await send(client, bid, "keep.txt", folder="Baru", batch=b["id"])
    r = await client.post(
        "/api/files/folders", json={"path": "Lama/Kosong", "branch_id": bid}, headers=jh(client)
    )
    assert r.status_code == 201, r.text

    # As before: a folder with files is refused without `everything`.
    r = await client.post(
        "/api/files/folders/delete", json={"path": "Lama", "branch_id": bid}, headers=jh(client)
    )
    assert r.status_code == 409 and r.json()["code"] == "folder_not_empty"
    # The count the person saw must still be right.
    r = await client.post(
        "/api/files/folders/delete",
        json={"path": "Lama", "branch_id": bid, "everything": True, "files": 2},
        headers=jh(client),
    )
    assert r.status_code == 409 and r.json()["code"] == "folder_changed"
    assert "3 files" in r.json()["message"]
    tree = (await client.get("/api/files/tree", params={"branch_id": bid})).json()
    seen = next(f["files"] for f in tree["folders"] if f["path"] == "Lama")
    assert seen == 3
    r = await client.post(
        "/api/files/folders/delete",
        json={"path": "Lama", "branch_id": bid, "everything": True, "files": seen},
        headers=jh(client),
    )
    assert r.status_code == 200, r.text
    assert r.json() == {
        "deleted": 3,
        "left": 0,
        "held_back": 0,
        "not_allowed": 0,
        "folder_deleted": True,
    }
    assert set(await files_of(bid)) == {"keep.txt"}
    tree = (await client.get("/api/files/tree", params={"branch_id": bid})).json()
    assert [f["path"] for f in tree["folders"]] == ["Baru"]
    emptied = await actions("folder.emptied")
    assert len(emptied) == 1 and emptied[0].before["files"] == 3
    assert sorted(emptied[0].before["names"]) == ["a.txt", "b.txt", "c.txt"]
    assert len(await actions("file.deleted")) == 0  # one line for the whole folder

    # A desk root is never deleted this way.
    r = await client.post(
        "/api/files/folders/delete",
        json={"path": "My workspace", "branch_id": bid, "everything": True},
        headers=jh(client),
    )
    assert r.status_code == 422


async def test_delete_everything_refuses_what_is_not_theirs_and_held_back(client, started):
    o = await office(client)
    bid, fin = o["branch"]["id"], o["depts"]["Finance"]
    staff = await as_role(client, "aina@example.com", "staff", department_id=fin)
    mine = await send(staff, bid, "mine.txt", folder="Kongsi", department_id=fin)
    await send(staff, bid, "held.txt", folder="Kongsi", department_id=fin, batch=mine["id"])
    theirs = await send(client, bid, "owner.txt", folder="Kongsi", department_id=fin)
    got = await files_of(bid)
    async with SessionLocal() as db:
        await db.execute(
            update(DocFile).where(DocFile.id == got["held.txt"].id).values(quarantined=True)
        )
        await db.execute(  # the owner's file is a guideline of Finance: staff see it
            update(DocFile)
            .where(DocFile.id == got["owner.txt"].id)
            .values(library=True, status="ready")
        )
        await db.commit()
    assert theirs["id"]
    tree = (await staff.get("/api/files/tree", params={"branch_id": bid})).json()
    seen = next(f["files"] for f in tree["folders"] if f["path"] == "Kongsi")
    r = await staff.post(
        "/api/files/folders/delete",
        json={"path": "Kongsi", "branch_id": bid, "everything": True, "files": seen},
        headers=jh(staff),
    )
    # P171 (Fitri, 2 Dec 2026): all or nothing. A file that is not theirs (or held back) stops
    # the whole delete, and the answer names it; their own file stays too.
    assert r.status_code == 409, r.text
    out = r.json()
    assert out["code"] == "folder_not_all_yours" and "owner.txt" in out["message"]
    assert set(await files_of(bid)) == {"mine.txt", "held.txt", "owner.txt"}
    tree = (await client.get("/api/files/tree", params={"branch_id": bid})).json()
    assert "Kongsi" in [f["path"] for f in tree["folders"]]
    await staff.aclose()


# ================================================================ 2. AI reads later


async def test_upload_fast_then_read_when_every_file_is_up(client, started):
    o = await office(client)
    bid = o["branch"]["id"]
    b = await send(client, bid, "satu.txt", read="later")
    await send(client, bid, "dua.txt", read="later", batch=b["id"])
    assert started["intake"] == []  # nothing is read while uploading
    async with SessionLocal() as db:
        batch = await db.get(IntakeBatch, b["id"])
        assert pipeline.waiting(batch)
    assert {f.status for f in (await files_of(bid)).values()} == {"reading"}
    r = await client.get(f"/api/intake/{b['id']}")
    assert r.json()["report"]["read_later"]["waiting"] is True
    assert {f["status"] for f in r.json()["files"]} == {"reading"}

    r = await client.post(f"/api/intake/{b['id']}/read", headers=jh(client))
    assert r.status_code == 200, r.text
    assert r.json()["report"]["read_later"]["waiting"] is False
    assert started["intake"] == [b["id"]]
    audit = await actions("intake.uploaded")
    assert all(a.after.get("read") == "later" for a in audit)

    # The plain upload answers before reading; the reading starts right after.
    r = await client.post(
        "/api/files",
        params={"name": "x.txt", "branch_id": bid, "read": "later"},
        content=b"Satu fail.",
        headers={**csrf(client), **TEXT},
    )
    assert r.status_code == 201 and r.json()["status"] == "reading"
    assert started["file"] == [r.json()["id"]]


async def test_read_later_is_read_and_sorted_on_the_worker(client):
    """No worker in tests: the start reads inline, the same way the worker would."""
    o = await office(client)
    bid = o["branch"]["id"]
    b = await send(client, bid, "Slip Gaji Nov 2026.txt", read="later", auto_sort="true")
    assert (await files_of(bid))["Slip Gaji Nov 2026.txt"].status == "reading"
    r = await client.post(f"/api/intake/{b['id']}/read", headers=jh(client))
    assert r.status_code == 200
    f = (await files_of(bid))["Slip Gaji Nov 2026.txt"]
    assert f.status == "ready" and f.folder == "Payroll/2026/11" and f.folder_by == "auto"
    assert (await client.get(f"/api/intake/{b['id']}")).json()["status"] == "ready"


async def test_the_catch_up_starts_forgotten_uploads_and_pokes_stuck_files(client, started):
    o = await office(client)
    bid = o["branch"]["id"]
    old = await send(client, bid, "lama.txt", read="later")
    fresh = await send(client, bid, "baru.txt", read="later")
    r = await client.post(
        "/api/files",
        params={"name": "stuck.txt", "branch_id": bid, "read": "later"},
        content=b"Satu fail.",
        headers={**csrf(client), **TEXT},
    )
    stuck = r.json()["id"]
    started["file"].clear()
    hour_ago = datetime.now(UTC) - timedelta(hours=1)
    async with SessionLocal() as db:
        b = await db.get(IntakeBatch, old["id"])
        report = dict(b.report)
        report["read_later"] = {"waiting": True, "since": hour_ago.isoformat()}
        b.report = report
        await db.execute(update(DocFile).where(DocFile.id == stuck).values(created_at=hour_ago))
        await db.commit()

    out = await indexer.catch_up()
    assert out["uploads_started"] == 1 and out["uploads_poked"] == 1
    assert started["intake"] == [old["id"]]  # the fresh one still waits for its browser
    assert started["file"] == [stuck]
    async with SessionLocal() as db:
        assert not pipeline.waiting(await db.get(IntakeBatch, old["id"]))
        assert pipeline.waiting(await db.get(IntakeBatch, fresh["id"]))


# ================================================================ 3. sorting off


async def test_files_stay_where_uploaded_when_sorting_is_off(client):
    o = await office(client)
    bid = o["branch"]["id"]
    payslip = b"SLIP GAJI PEKERJA\nBulan: November 2026\nNama: Ali\n" * 5
    b = await send(client, bid, "Slip Gaji Nov 2026.txt", payslip)  # read now, inline
    await send(client, bid, "Invois Dis 2026.txt", read="later", batch=b["id"])
    await send(client, bid, "Ali/Slip Gaji Okt 2026.txt", payslip, batch=b["id"])
    await send(client, bid, "Cuti 2026-11.txt", folder="Simpan", auto_sort="true")
    await send(client, bid, "Dalam/Slip Gaji Sep 2026.txt", auto_sort="true")  # a folder upload
    r = await client.post(f"/api/intake/{b['id']}/read", headers=jh(client))
    assert r.status_code == 200
    got = await files_of(bid)
    assert {n: (f.status, f.folder, f.folder_by) for n, f in got.items()} == {
        "Slip Gaji Nov 2026.txt": ("ready", "", ""),
        "Invois Dis 2026.txt": ("ready", "", ""),
        "Slip Gaji Okt 2026.txt": ("ready", "Ali", ""),
        "Cuti 2026-11.txt": ("ready", "Simpan", ""),
        "Slip Gaji Sep 2026.txt": ("ready", "Dalam", ""),
    }


# ================================================================ 4. handoff reviewers


async def two_companies(client) -> dict:
    o = await office(client)
    b2 = (await client.post("/api/branches", json={"name": "Jaya Bhd"}, headers=jh(client))).json()
    o["b2"] = b2
    o["b2_depts"] = {d["name"]: d["id"] for d in b2["departments"]}
    return o


async def handoff(c, branch_id: str, name: str):
    r = await c.post(
        "/api/handoffs",
        params={"name": name, "companies": branch_id},
        content=b"Sijil pendaftaran syarikat 2026.",
        headers={**csrf(c), "content-type": "application/octet-stream"},
    )
    assert r.status_code == 201, r.text
    return r.json()[0]


async def test_company_reviewers_are_told_and_may_open_what_came_in(client, started):
    o = await two_companies(client)
    jaya, maju = o["b2"]["id"], o["branch"]["id"]
    far_fin = o["b2_depts"]["Finance"]
    hod = await as_role(client, "jaya.hod@example.com", "hod", department_id=far_fin)
    hod_id = (await hod.get("/api/auth/me")).json()["user"]["id"]
    r = await client.patch(
        f"/api/members/{hod_id}", json={"head_of": [far_fin]}, headers=jh(client)
    )
    assert r.status_code == 200, r.text
    rev = await as_role(client, "jaya.rev@example.com", "staff", department_id=far_fin)
    rev_id = (await rev.get("/api/auth/me")).json()["user"]["id"]
    out = await as_role(
        client, "maju.staff@example.com", "staff", department_id=o["depts"]["Finance"]
    )
    out_id = (await out.get("/api/auth/me")).json()["user"]["id"]

    # Jaya's head sees who is told and picks a reviewer from Jaya's people only.
    r = await hod.get(f"/api/handoffs/reviewers/{jaya}")
    assert r.status_code == 200, r.text
    assert r.json()["reviewers"] == [] and [p["user_id"] for p in r.json()["told"]] == [hod_id]
    assert rev_id in {p["user_id"] for p in r.json()["members"]}
    assert out_id not in {p["user_id"] for p in r.json()["members"]}
    r = await hod.put(
        f"/api/handoffs/reviewers/{jaya}", json={"user_ids": [out_id]}, headers=jh(hod)
    )
    assert r.status_code == 422 and r.json()["code"] == "not_in_company"
    r = await hod.put(
        f"/api/handoffs/reviewers/{jaya}", json={"user_ids": [rev_id]}, headers=jh(hod)
    )
    assert r.status_code == 200, r.text
    assert [p["user_id"] for p in r.json()["reviewers"]] == [rev_id]
    assert len(await actions("handoff.reviewers_changed")) == 1
    # Not their company; not a head.
    assert (await hod.get(f"/api/handoffs/reviewers/{maju}")).status_code == 403
    assert (await rev.get(f"/api/handoffs/reviewers/{jaya}")).status_code == 403
    r = await rev.put(f"/api/handoffs/reviewers/{jaya}", json={"user_ids": []}, headers=jh(rev))
    assert r.status_code == 403

    # A file uploaded for Jaya: its head and its reviewer are told; the reviewer opens it.
    h = await handoff(client, jaya, "ssm.txt")
    async with SessionLocal() as db:
        row = await db.get(FileHandoff, h["id"])
        assert set(row.notified) == {hod_id, rev_id}
    incoming = (await rev.get("/api/handoffs/incoming")).json()
    assert [x["id"] for x in incoming] == [h["id"]] and incoming[0]["new"] is True
    assert (await rev.get("/api/handoffs/incoming")).json()[0]["new"] is False  # opened
    assert (await rev.get(f"/api/handoffs/{h['id']}/file")).status_code == 200
    assert (await out.get("/api/handoffs/incoming")).json() == []
    assert (await out.get(f"/api/handoffs/{h['id']}/file")).status_code == 404

    # The member page: an owner sees and changes the companies a member reviews for.
    r = await client.get(f"/api/members/{rev_id}/handoff-review")
    assert r.status_code == 200, r.text
    assert r.json()["branch_ids"] == [jaya] and [c["id"] for c in r.json()["companies"]] == [jaya]
    r = await client.put(
        f"/api/members/{rev_id}/handoff-review", json={"branch_ids": [maju]}, headers=jh(client)
    )
    assert r.status_code == 422
    r = await client.put(
        f"/api/members/{rev_id}/handoff-review", json={"branch_ids": []}, headers=jh(client)
    )
    assert r.status_code == 200 and r.json()["branch_ids"] == []
    assert (await rev.get("/api/members/x/handoff-review")).status_code == 403  # staff
    h2 = await handoff(client, jaya, "bank.txt")
    async with SessionLocal() as db:
        assert (await db.get(FileHandoff, h2["id"])).notified == [hod_id]
    seen = {x["id"] for x in (await rev.get("/api/handoffs/incoming")).json()}
    assert seen == {h["id"]}  # what they were told stays; the new one is not theirs
    r = await client.put(
        f"/api/members/{rev_id}/handoff-review", json={"branch_ids": [jaya]}, headers=jh(client)
    )
    assert r.json()["branch_ids"] == [jaya]
    seen = {x["id"] for x in (await rev.get("/api/handoffs/incoming")).json()}
    assert seen == {h["id"], h2["id"]}
    async with SessionLocal() as db:
        ws = await db.scalar(select(Workspace))
        assert ws.settings["handoff_reviewers"] == {jaya: [rev_id]}
    for c in (hod, rev, out):
        await c.aclose()


async def test_managers_and_owners_choose_and_it_support_asks(client, started):
    o = await two_companies(client)
    jaya = o["b2"]["id"]
    bm = await as_role(client, "bm.jaya@example.com", "branch_manager", branch_id=jaya)
    rev = (
        await member(client, "rev2@example.com", "staff", department_id=o["b2_depts"]["Finance"])
    )["member"]
    r = await bm.put(
        f"/api/handoffs/reviewers/{jaya}", json={"user_ids": [rev["user_id"]]}, headers=jh(bm)
    )
    assert r.status_code == 200, r.text
    r = await bm.get(f"/api/handoffs/reviewers/{o['branch']['id']}")
    assert r.status_code == 403  # another company
    r = await client.get(f"/api/handoffs/reviewers/{o['branch']['id']}")
    assert r.status_code == 200  # an owner: any company

    it = await as_role(client, "it.one@example.com", "it_support")
    r = await it.put(f"/api/handoffs/reviewers/{jaya}", json={"user_ids": []}, headers=jh(it))
    assert r.status_code == 202 and r.json()["held"] is True, r.text
    r = await it.put(
        f"/api/members/{rev['user_id']}/handoff-review", json={"branch_ids": []}, headers=jh(it)
    )
    assert r.status_code == 202 and r.json()["held"] is True, r.text
    async with SessionLocal() as db:  # nothing changed until an owner or admin approves
        ws = await db.scalar(select(Workspace))
        assert ws.settings["handoff_reviewers"] == {jaya: [rev["user_id"]]}
    for c in (bm, it):
        await c.aclose()

"""P170: each member's pay on their own page, typed in or read from a file.

Fitri (2 Dec 2026): "add a file uploader button: upload a file, or ask AI to search the Library;
the file must be fully flexible (any format, any sheet/tab is read); its purpose is to add more
tabs/sections in each user's profile page for their salary (can be manually edited), their
bonuses and all."

- Only the person and people who manage members (owners, admins, management, HR) see someone's
  pay; never a peer or a team head by that alone. Nobody changes their own pay.
- A file (every sheet) is read and the person's lines are PROPOSED; nothing is saved until the
  lines are confirmed. Every change is in the audit log.
Synthetic people and amounts only.
"""

import io

import httpx
from openpyxl import Workbook
from sqlalchemy import select

from agentic.core.db import SessionLocal
from agentic.models import AuditLog, DocFile, MemberPayItem
from agentic.pay import importer

from .conftest import csrf, setup_owner
from .test_office_roles import signed_in


async def _person(owner: httpx.AsyncClient, email: str, name: str, role: str, **where):
    r = await owner.post(
        "/api/members",
        json={"email": email, "name": name, "role": role, **where},
        headers=csrf(owner),
    )
    assert r.status_code == 201, r.text
    m = r.json()
    return m, await signed_in(email, m["temp_password"])


async def _place(owner: httpx.AsyncClient) -> dict:
    b = (
        await owner.post("/api/branches", json={"name": "Contoh Sdn Bhd"}, headers=csrf(owner))
    ).json()
    return {"branch_id": b["id"], "department_id": b["departments"][0]["id"]}


def _uid(m: dict) -> str:
    return m.get("user_id") or m["member"]["user_id"]


async def _audit(action: str) -> list[AuditLog]:
    async with SessionLocal() as db:
        return list((await db.scalars(select(AuditLog).where(AuditLog.action == action))).all())


async def _pay_rows(user_id: str) -> list[MemberPayItem]:
    async with SessionLocal() as db:
        return list(
            (await db.scalars(select(MemberPayItem).where(MemberPayItem.user_id == user_id))).all()
        )


PREVIEW = "/api/members/pay/import/preview"
LINE = {"kind": "basic", "label": "Basic salary", "amount": "3500.00", "effective_on": "2026-01-01"}


# ---------------------------------------------------------------- the rules


def test_headers_amounts_months_and_names_are_read_by_rules():
    assert importer.classify("Gaji Pokok") == "basic"
    assert importer.classify("Elaun Perumahan") == "allowance"
    assert importer.classify("KWSP (Pekerja)") == "deduction"
    assert importer.classify("EPF Employer") == "other"
    assert importer.classify("Year-end bonus") == "bonus"
    assert importer.classify("Gaji Bersih") == "skip"  # a total
    assert importer.classify("OT Hours") == "skip"  # a count, not pay
    assert importer.classify("Bulan") == "date"
    assert importer.classify("Zzz code 7") is None  # the AI is asked
    assert str(importer.amount_of("RM 3,500.00")) == "3500.00"
    assert str(importer.amount_of("(120.5)")) == "120.50"
    assert importer.amount_of("Siti") is None
    assert str(importer.month_of("Salary Jan 2026")) == "2026-01-01"
    assert str(importer.month_of("Mac 2026")) == "2026-03-01"
    assert str(importer.month_of("2026-02-15")) == "2026-02-15"
    p = importer.Person("Siti Aminah binti Ahmad", ("siti@example.com",))
    assert importer.match_name("SITI AMINAH AHMAD", p) == "name"
    assert importer.match_name("Puan Siti Aminah", p) == "name (close)"
    assert importer.match_name("Siti Hajar", p) is None
    q = importer.Person("Mohd Faiz bin Ali", ())
    assert importer.match_name("Muhammad Faiz Ali", q) == "name"


# ---------------------------------------------------------------- who sees and changes pay


async def test_a_peer_never_sees_pay_hr_and_admins_do_and_nobody_changes_their_own(client):
    await setup_owner(client)
    where = await _place(client)
    siti, siti_c = await _person(client, "siti@example.com", "Siti Aminah", "staff", **where)
    _, peer = await _person(client, "peer@example.com", "Peer Satu", "staff", **where)
    _, hod = await _person(client, "hod@example.com", "Ketua Jabatan", "hod", **where)
    _, hr = await _person(client, "hr@example.com", "Hana Omar", "hr")
    _, admin = await _person(client, "admin@example.com", "Adam Admin", "admin")
    uid = _uid(siti)
    pay = f"/api/members/{uid}/pay"

    r = await hr.post(f"{pay}/items", json=LINE, headers=csrf(hr))
    assert r.status_code == 201, r.text
    item = r.json()
    assert item["amount"] == 3500.0 and item["source"] == "manual"
    assert item["created_by_name"] == "Hana Omar"

    # A peer and a team head: never, neither reading nor changing.
    for c in (peer, hod):
        assert (await c.get(pay)).status_code in (403, 404)
        r = await c.post(f"{pay}/items", json=LINE, headers=csrf(c))
        assert r.status_code in (403, 404)

    # HR and a global admin read and change it.
    for c in (hr, admin):
        r = await c.get(pay)
        assert r.status_code == 200, r.text
        assert r.json()["can_edit"] is True and len(r.json()["items"]) == 1
    r = await admin.patch(
        f"{pay}/items/{item['id']}",
        json={"amount": "3800.00", "note": "Increment"},
        headers=csrf(admin),
    )
    assert r.status_code == 200, r.text
    assert r.json()["amount"] == 3800.0 and r.json()["updated_by_name"] == "Adam Admin"

    # The person reads their own pay, and cannot change it.
    r = await siti_c.get(pay)
    assert r.status_code == 200 and r.json()["can_edit"] is False
    assert r.json()["items"][0]["amount"] == 3800.0
    assert (await siti_c.post(f"{pay}/items", json=LINE, headers=csrf(siti_c))).status_code == 403
    r = await siti_c.request("DELETE", f"{pay}/items/{item['id']}", json={}, headers=csrf(siti_c))
    assert r.status_code == 403
    # HR cannot change their own pay either.
    hr_id = (await hr.get("/api/auth/me")).json()["user"]["id"]
    r = await hr.post(f"/api/members/{hr_id}/pay/items", json=LINE, headers=csrf(hr))
    assert r.status_code == 403

    # Every change is audited, and the page shows the history.
    assert len(await _audit("member.pay.add")) == 1
    edits = await _audit("member.pay.edit")
    assert edits[0].before["amount"] == "3500.00" and edits[0].after["amount"] == "3800.00"
    r = await hr.request("DELETE", f"{pay}/items/{item['id']}", json={}, headers=csrf(hr))
    assert r.status_code == 204
    assert await _pay_rows(uid) == [] and len(await _audit("member.pay.delete")) == 1
    hist = (await hr.get(pay)).json()["history"]
    assert [h["action"] for h in hist] == ["delete", "edit", "add"]


# ---------------------------------------------------------------- from a file


def _workbook() -> bytes:
    wb = Workbook()
    a = wb.active
    a.title = "Salary Jan 2026"
    a.append(["PAYROLL JANUARY 2026"])
    a.append(["No", "Staff No", "Nama", "Email", "Gaji Pokok", "Elaun Perumahan", "OT Hours",
              "KWSP", "Gaji Bersih"])  # fmt: skip
    a.append([1, "E001", "Ali bin Abu", "ali@example.com", 2800, 300, 10, 341, 2759])
    a.append([2, "E002", "Siti Aminah binti Ahmad", "siti@example.com", 3500, 500, 4, 440, 3560])
    b = wb.create_sheet("Bonus 2025")
    b.append(["Name", "Bonus", "Incentive", "Remarks"])
    b.append(["ALI ABU", 1000, 0, "ok"])
    b.append(["SITI AMINAH AHMAD", 2000, 300, "good year"])
    out = io.BytesIO()
    wb.save(out)
    return out.getvalue()


async def test_a_two_sheet_workbook_finds_the_right_person_and_saves_only_on_confirm(client):
    await setup_owner(client)
    where = await _place(client)
    siti, siti_c = await _person(
        client, "siti@example.com", "Siti Aminah binti Ahmad", "staff", **where
    )
    await _person(client, "ali@example.com", "Ali bin Abu", "staff", **where)
    _, hr = await _person(client, "hr@example.com", "Hana Omar", "hr")
    uid = _uid(siti)
    pay = f"/api/members/{uid}/pay"

    r = await hr.post(
        PREVIEW,
        params={"user_id": uid, "name": "payroll.xlsx"},
        content=_workbook(),
        headers={**csrf(hr), "content-type": "application/octet-stream"},
    )
    assert r.status_code == 200, r.text
    p = r.json()
    assert p["sheets"] == ["Salary Jan 2026", "Bonus 2025"]
    got = {(x["sheet"], x["label"]): (x["kind"], x["amount"], x["selected"]) for x in p["items"]}
    assert got == {
        ("Salary Jan 2026", "Gaji Pokok"): ("basic", 3500.0, True),
        ("Salary Jan 2026", "Elaun Perumahan"): ("allowance", 500.0, True),
        ("Salary Jan 2026", "KWSP"): ("deduction", 440.0, True),
        ("Bonus 2025", "Bonus"): ("bonus", 2000.0, True),
        ("Bonus 2025", "Incentive"): ("bonus", 300.0, True),
    }  # Ali's amounts, the net pay and the OT hours are left out
    basic = next(x for x in p["items"] if x["label"] == "Gaji Pokok")
    assert basic["effective_on"] == "2026-01-01" and basic["matched_by"] == "email"
    assert next(x for x in p["items"] if x["label"] == "Bonus")["period"] == "once"
    assert p["others"] == 2  # Ali on both sheets
    # Nothing saved by the preview.
    assert await _pay_rows(uid) == []
    assert (await hr.get(pay)).json()["items"] == []

    keep = [
        {k: x[k] for k in ("kind", "label", "amount", "effective_on", "period")}
        for x in p["items"]
        if x["selected"]
    ]
    r = await hr.post(
        f"{pay}/items/bulk",
        json={"items": keep, "source": "file", "source_name": "payroll.xlsx"},
        headers=csrf(hr),
    )
    assert r.status_code == 201, r.text
    items = r.json()["items"]
    assert len(items) == 5 and {x["source"] for x in items} == {"file"}
    assert {x["source_name"] for x in items} == {"payroll.xlsx"}
    assert len(await _pay_rows(uid)) == 5
    (imp,) = await _audit("member.pay.import")
    assert imp.target == uid and len(imp.after["items"]) == 5

    # The person themself cannot read a file into their own pay.
    r = await siti_c.post(
        PREVIEW,
        params={"user_id": uid, "name": "payroll.xlsx"},
        content=_workbook(),
        headers={**csrf(siti_c), "content-type": "application/octet-stream"},
    )
    assert r.status_code == 403


async def test_a_library_file_that_names_them_is_offered_and_read(client):
    await setup_owner(client)
    where = await _place(client)
    siti, _ = await _person(client, "siti@example.com", "Siti Aminah", "staff", **where)
    _, hr = await _person(client, "hr@example.com", "Hana Omar", "hr")
    uid = _uid(siti)
    ws = (await hr.get("/api/auth/me")).json()["workspace"]["id"]
    csv_bytes = (
        b"Name;Basic Salary;Travel Allowance;Zakat\nSiti Aminah;4100;250;90\nAli Abu;2800;0;0\n"
    )
    async with SessionLocal() as db:
        f = DocFile(
            workspace_id=ws,
            name="Gaji Mac 2026.csv",
            mime="text/csv",
            size=len(csv_bytes),
            data=csv_bytes,
            text="Name Basic Salary Siti Aminah 4100 Ali Abu 2800",
            status="ready",
            created_by="test",
            library=True,
        )
        other = DocFile(
            workspace_id=ws,
            name="Menu.csv",
            mime="text/csv",
            data=b"a,b\n",
            text="lunch menu",
            status="ready",
            created_by="test",
            library=True,
        )
        db.add_all([f, other])
        await db.commit()
        fid = f.id

    r = await hr.get(f"/api/members/{uid}/pay/library")
    assert r.status_code == 200, r.text
    files = r.json()["files"]
    assert files[0]["id"] == fid and files[0]["mentions"] is True
    assert "Menu.csv" not in [x["name"] for x in files]

    # A Library file: a JSON call (the office reads the file itself).
    r = await hr.post(PREVIEW, params={"user_id": uid, "file_id": fid}, json={}, headers=csrf(hr))
    assert r.status_code == 200, r.text
    p = r.json()
    assert p["source"] == "library" and p["source_file_id"] == fid
    got = {x["label"]: (x["kind"], x["amount"], x["effective_on"]) for x in p["items"]}
    assert got == {
        "Basic Salary": ("basic", 4100.0, "2026-03-01"),
        "Travel Allowance": ("allowance", 250.0, "2026-03-01"),
        "Zakat": ("deduction", 90.0, "2026-03-01"),
    }
    r = await hr.post(
        f"/api/members/{uid}/pay/items/bulk",
        json={
            "items": [{k: x[k] for k in ("kind", "label", "amount")} for x in p["items"]],
            "source": "library",
            "source_name": "Gaji Mac 2026.csv",
            "source_file_id": fid,
        },
        headers=csrf(hr),
    )
    assert r.status_code == 201, r.text
    assert {x["source_file_id"] for x in r.json()["items"]} == {fid}

"""P156: upload size limits (a default of 100 MB, a workspace default and a person's own, the
settings' access rules, refusing an upload above the limit before it is read) and sorting files
by the person's own instructions with the AI (a plan the person previews, then confirms).

All people and companies are synthetic (example.com); the model is scripted.
"""

import json

import pytest
from sqlalchemy import select, update

from agentic.agents import dispatch
from agentic.api import upload_limit
from agentic.core.db import SessionLocal
from agentic.documents import limits, service
from agentic.intake import unpack
from agentic.knowledge import ai_sort
from agentic.models import AuditLog, DocFile, Workspace

from .conftest import csrf
from .test_agents import llm, office, temporal  # noqa: F401
from .test_office_roles import as_role

TEXT = {"x-file-type": "text/plain", "content-type": "application/octet-stream"}
MB = 1024 * 1024


def jh(c) -> dict[str, str]:
    return {**csrf(c), "content-type": "application/json"}


@pytest.fixture
def no_sorting(monkeypatch):
    """Uploads wait unread (the worker's reading is not under test here)."""

    async def start_intake(batch_id):
        return None

    async def start_file_extract(file_id):
        return None

    monkeypatch.setattr(dispatch, "start_intake", start_intake)
    monkeypatch.setattr(dispatch, "start_file_extract", start_file_extract)


async def send(c, branch_id, name, body=b"", dept=None, **params):
    q = {"name": name, "branch_id": branch_id, **params}
    if dept:
        q["department_id"] = dept
    return await c.post(
        "/api/intake",
        params=q,
        content=body or b"Dokumen pejabat.\n" * 20,
        headers={**csrf(c), **TEXT},
    )


async def audits(action: str) -> list[AuditLog]:
    async with SessionLocal() as db:
        return list((await db.scalars(select(AuditLog).where(AuditLog.action == action))).all())


# ---------------------------------------------------------------- limits


def test_limits_parse_and_clamp():
    assert service.MAX_FILE_BYTES == 100 * MB
    assert limits.parse({}) == (100, {})
    assert limits.parse(
        {"upload_limits": {"default_mb": 5000, "people": {"u1": 0, "u2": "x"}}}
    ) == (
        1024,
        {"u1": 1},
    )
    s = {"upload_limits": {"default_mb": 50, "people": {"u1": 300}}}
    assert limits.limit_mb(s, "u1") == 300
    assert limits.limit_mb(s, "u2") == 50
    assert limits.limit_mb(None, "u2") == 100


async def test_default_and_own_limits_refuse_bigger_uploads(client, no_sorting):
    o = await office(client)
    bid = o["branch"]["id"]
    me = (await client.get("/api/auth/me")).json()
    assert me["upload_limit_mb"] == 100

    r = await client.get("/api/settings/upload-limits")
    assert r.status_code == 200, r.text
    assert r.json()["default_mb"] == 100 and r.json()["people"] == []

    # The owner lowers the default to 1 MB: a 1.5 MB file is refused, on every upload route.
    r = await client.put("/api/settings/upload-limits", json={"default_mb": 1}, headers=jh(client))
    assert r.status_code == 200, r.text
    assert r.json()["default_mb"] == 1
    big = b"x" * (MB + MB // 2)
    for path, params in (
        ("/api/files", {"name": "big.txt", "branch_id": bid}),
        ("/api/intake", {"name": "big.txt", "branch_id": bid}),
        ("/api/desk/files", {"name": "big.txt", "branch_id": bid}),
    ):
        r = await client.post(path, params=params, content=big, headers={**csrf(client), **TEXT})
        assert r.status_code == 413, (path, r.text)
        assert r.json()["code"] == "file_too_large"
        assert "1 MB" in r.json()["message"]
        assert "Ask an owner or admin to raise your upload limit" in r.json()["message"]
    r = await client.post(
        "/api/handoffs",
        params={"name": "big.txt", "companies": bid},
        content=big,
        headers={**csrf(client), **TEXT},
    )
    assert r.status_code in (403, 413), r.text  # handoffs may be off; never stored
    small = await send(client, bid, "small.txt")
    assert small.status_code == 201, small.text

    # A person's own limit wins over the default; null takes them back to it.
    staff = await as_role(
        client, "staff@example.com", "staff", branch_id=bid, department_id=o["depts"]["Finance"]
    )
    sid = (await staff.get("/api/auth/me")).json()["user"]["id"]
    r = await send(staff, bid, "big.txt", big, dept=o["depts"]["Finance"])
    assert r.status_code == 413
    r = await client.put(f"/api/members/{sid}/upload-limit", json={"mb": 2}, headers=jh(client))
    assert r.status_code == 200, r.text
    assert r.json() == {"user_id": sid, "mb": 2, "effective_mb": 2, "default_mb": 1}
    assert (await staff.get("/api/auth/me")).json()["upload_limit_mb"] == 2
    r = await send(staff, bid, "big.txt", big, dept=o["depts"]["Finance"])
    assert r.status_code == 201, r.text
    listed = (await client.get("/api/settings/upload-limits")).json()["people"]
    assert [(p["user_id"], p["mb"]) for p in listed] == [(sid, 2)]
    r = await client.put(f"/api/members/{sid}/upload-limit", json={"mb": None}, headers=jh(client))
    assert r.json()["mb"] is None and r.json()["effective_mb"] == 1
    assert (await client.get("/api/settings/upload-limits")).json()["people"] == []

    # Limits stay within 1 to 1024 MB.
    r = await client.put(f"/api/members/{sid}/upload-limit", json={"mb": 5000}, headers=jh(client))
    assert r.status_code == 422
    r = await client.put("/api/settings/upload-limits", json={"default_mb": 0}, headers=jh(client))
    assert r.status_code == 422

    # Audited.
    assert len(await audits("settings.upload_limit")) == 1
    assert [a.after for a in await audits("member.upload_limit")] == [{"mb": 2}, {"mb": None}]
    await staff.aclose()


async def test_a_body_announced_too_big_is_refused_before_reading():
    class Req:
        headers = {"content-length": str(2 * MB)}

        async def stream(self):  # never read
            raise AssertionError("read")
            yield b""

    with pytest.raises(Exception) as e:
        await upload_limit.read_capped(Req(), MB)  # type: ignore[arg-type]
    assert e.value.status_code == 413  # type: ignore[attr-defined]


def test_zip_entries_follow_the_uploaders_limit():
    import io
    import zipfile

    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w", zipfile.ZIP_STORED) as z:
        z.writestr("A/small.txt", b"a" * 100)
        z.writestr("A/big.txt", b"b" * (2 * MB))
    items = list(unpack.entries(buf.getvalue(), "u.zip", file_limit=MB))
    report = items[-1]
    assert [e.name for e in items[:-1]] == ["small.txt"]
    assert report.skipped[0]["code"] == "too_large" and "1 MB" in report.skipped[0]["reason"]
    items = list(unpack.entries(buf.getvalue(), "u.zip", file_limit=3 * MB))
    assert sorted(e.name for e in items[:-1]) == ["big.txt", "small.txt"]


async def test_who_may_see_and_change_the_limits(client):
    o = await office(client)
    bid = o["branch"]["id"]
    admin = await as_role(client, "admin@example.com", "admin")
    hr = await as_role(client, "hr@example.com", "hr")
    staff = await as_role(
        client, "s@example.com", "staff", branch_id=bid, department_id=o["depts"]["Finance"]
    )
    owner_id = (await client.get("/api/auth/me")).json()["user"]["id"]
    admin_id = (await admin.get("/api/auth/me")).json()["user"]["id"]
    staff_id = (await staff.get("/api/auth/me")).json()["user"]["id"]

    # Staff: neither read nor change.
    assert (await staff.get("/api/settings/upload-limits")).status_code == 403
    r = await staff.put("/api/settings/upload-limits", json={"default_mb": 200}, headers=jh(staff))
    assert r.status_code == 403
    r = await staff.put(
        f"/api/members/{staff_id}/upload-limit", json={"mb": 900}, headers=jh(staff)
    )
    assert r.status_code == 403
    # HR (members.manage, no storage.manage): reads, sets a person's, not the default.
    assert (await hr.get("/api/settings/upload-limits")).status_code == 200
    r = await hr.put("/api/settings/upload-limits", json={"default_mb": 200}, headers=jh(hr))
    assert r.status_code == 403
    r = await hr.put(f"/api/members/{staff_id}/upload-limit", json={"mb": 300}, headers=jh(hr))
    assert r.status_code == 200, r.text
    # A global admin sets the default, never their own limit nor an owner's.
    r = await admin.put("/api/settings/upload-limits", json={"default_mb": 200}, headers=jh(admin))
    assert r.status_code == 200 and r.json()["default_mb"] == 200
    r = await admin.put(
        f"/api/members/{admin_id}/upload-limit", json={"mb": 900}, headers=jh(admin)
    )
    assert r.status_code == 403 and r.json()["code"] == "self_upload_limit"
    r = await admin.put(
        f"/api/members/{owner_id}/upload-limit", json={"mb": 900}, headers=jh(admin)
    )
    assert r.status_code == 403
    # The owner may set their own.
    r = await client.put(
        f"/api/members/{owner_id}/upload-limit", json={"mb": 1024}, headers=jh(client)
    )
    assert r.status_code == 200 and r.json()["effective_mb"] == 1024
    r = await client.put("/api/members/nobody/upload-limit", json={"mb": 5}, headers=jh(client))
    assert r.status_code == 404
    async with SessionLocal() as db:
        ws = await db.scalar(select(Workspace))
        assert ws.settings["upload_limits"] == {
            "default_mb": 200,
            "people": {staff_id: 300, owner_id: 1024},
        }
    for c in (admin, hr, staff):
        await c.aclose()


# ---------------------------------------------------------------- AI sorting


async def _read(names_facts: dict[str, dict]) -> dict[str, DocFile]:
    """Give uploaded files what the reading would have found."""
    async with SessionLocal() as db:
        for name, facts in names_facts.items():
            await db.execute(
                update(DocFile).where(DocFile.name == name).values(status="ready", **facts)
            )
        await db.commit()
        rows = (await db.scalars(select(DocFile))).all()
    return {f.name: f for f in rows}


async def test_plan_with_instructions_preview_then_apply(client, llm, no_sorting):  # noqa: F811
    o = await office(client)
    bid = o["branch"]["id"]
    b = (await send(client, bid, "scan1.txt", folder="Inbox")).json()
    for n in ("scan2.txt", "scan3.txt", "scan4.txt", "secret.txt"):
        r = await send(client, bid, n, folder="Inbox", batch=b["id"])
        assert r.status_code == 201, r.text
    # An existing folder the AI should follow ("Ali Bin Ahmad" spelled as people have it).
    r = await client.post(
        "/api/files/folders",
        json={"path": "Inbox/Ali Bin Ahmad", "branch_id": bid},
        headers=jh(client),
    )
    assert r.status_code == 201, r.text
    files = await _read(
        {
            "scan1.txt": {
                "title": "Surat tawaran Ali bin Ahmad",
                "kind": "letter",
                "summary": "Offer letter for Ali bin Ahmad. " + "x" * 600,
                "fields": {
                    "Name": "Ali bin Ahmad",
                    "IC number": "900101-01-1234",
                    "Bank account": "1234567890",
                    "Date": "3 Nov 2026",
                },
            },
            "scan2.txt": {"title": "Payslip Siti", "fields": {"Employee name": "Siti Aminah"}},
            "scan3.txt": {"title": "Payslip Ali", "fields": {"Employee": "ALI BIN AHMAD"}},
            "scan4.txt": {"title": "Random notes"},
            "secret.txt": {"title": "Passwords", "quarantined": True},
        }
    )
    ids = {n: f.id for n, f in files.items()}
    llm.say(
        json.dumps(
            {
                "files": [
                    {"id": ids["scan1.txt"], "folder": "ali bin ahmad", "why": "Named in title"},
                    {"id": ids["scan2.txt"], "folder": "Siti Aminah/../../etc", "why": "bad"},
                    {"id": ids["scan3.txt"], "folder": "Inbox/Ali bin Ahmad/2026", "why": "Ali"},
                    {"id": "fl_not_in_this_lot", "folder": "X", "why": "?"},
                    {"id": ids["scan2.txt"], "folder": "Siti: Aminah", "why": "second try"},
                ],
                "note": "One file had no name in it.",
            }
        )
    )
    r = await client.post(
        "/api/library/organize/plan",
        json={
            "instructions": "A folder for each person named in the files",
            "batch_id": b["id"],
            "folder": "Inbox",
        },
        headers=jh(client),
    )
    assert r.status_code == 200, r.text
    p = r.json()
    got = {i["name"]: (i["from"], i["to"], i["new_folder"]) for i in p["items"]}
    assert got == {
        "scan1.txt": ("Inbox", "Inbox/Ali Bin Ahmad", False),  # the existing spelling
        "scan2.txt": ("Inbox", "Inbox/Siti Aminah", True),  # ".." refused, then cleaned
        "scan3.txt": ("Inbox", "Inbox/Ali Bin Ahmad/2026", True),  # base repeated: dropped
    }
    left = {x["name"]: x["why"] for x in p["left"]}
    assert left["secret.txt"] == "Held back for review."
    assert set(left) == {"secret.txt", "scan4.txt"}  # left out by the AI: stays
    assert {f["path"]: (f["count"], f["new"]) for f in p["folders"]} == {
        "Inbox/Ali Bin Ahmad": (1, False),
        "Inbox/Ali Bin Ahmad/2026": (1, True),
        "Inbox/Siti Aminah": (1, True),
    }
    assert p["note"] == "One file had no name in it." and p["base"] == "Inbox"
    assert "Ali Bin Ahmad" in p["existing"]

    # What the model was sent: short facts, never the text, identity or bank details, nor the
    # held-back file.
    sent = llm.requests[-1]["messages"][1]["content"]
    assert "A folder for each person named in the files" in sent
    # (People's names reach a cloud model masked, P33; the reply comes back with them.)
    assert '"Name"' in sent and '"Date"' in sent and "Surat tawaran" in sent
    assert "900101" not in sent and "1234567890" not in sent
    assert "Passwords" not in sent and ids["secret.txt"] not in sent
    assert "Dokumen pejabat" not in sent  # the file's text
    assert "x" * 301 not in sent  # the summary is cut to ~300 characters

    # Confirm (one row changed by the person, one bad folder, one file not theirs).
    r = await client.post(
        "/api/library/organize/apply",
        json={
            "moves": [
                {"file_id": ids["scan1.txt"], "folder": "Inbox/Ali Bin Ahmad"},
                {"file_id": ids["scan3.txt"], "folder": "Inbox/People/Ali"},
                {"file_id": ids["scan4.txt"], "folder": "../x"},
                {"file_id": "fl_nobody", "folder": "Inbox/X"},
            ]
        },
        headers=jh(client),
    )
    assert r.status_code == 200, r.text
    out = r.json()
    assert out["moved"] == 2 and out["folders"] == 2
    assert {s["file_id"] for s in out["skipped"]} == {ids["scan4.txt"], "fl_nobody"}
    async with SessionLocal() as db:
        rows = {f.name: f for f in (await db.scalars(select(DocFile))).all()}
    assert rows["scan1.txt"].folder == "Inbox/Ali Bin Ahmad"
    assert (
        rows["scan3.txt"].folder == "Inbox/People/Ali" and rows["scan3.txt"].folder_by == "person"
    )
    assert rows["scan4.txt"].folder == "Inbox"
    moved = [a for a in await audits("file.moved") if (a.after or {}).get("by") == "ai_sort"]
    assert len(moved) == 1 and moved[0].after["count"] == 2
    assert len(await audits("library.ai_sort_planned")) == 1


async def test_plan_only_files_the_person_may_move(client, llm, no_sorting):  # noqa: F811
    o = await office(client)
    bid = o["branch"]["id"]
    fin = o["depts"]["Finance"]
    staff = await as_role(client, "s@example.com", "staff", branch_id=bid, department_id=fin)
    mine = (await send(staff, bid, "mine.txt", dept=fin)).json()
    theirs = (await send(client, bid, "owners.txt", dept=fin)).json()
    files = await _read({"mine.txt": {"title": "Mine"}, "owners.txt": {"title": "Owner's"}})
    llm.say(
        json.dumps(
            {
                "files": [
                    {"id": files["mine.txt"].id, "folder": "Mine", "why": "x"},
                    {"id": files["owners.txt"].id, "folder": "Theirs", "why": "x"},
                ]
            }
        )
    )
    r = await staff.post(
        "/api/library/organize/plan",
        json={
            "instructions": "by title",
            "file_ids": [files["mine.txt"].id, files["owners.txt"].id],
        },
        headers=jh(staff),
    )
    assert r.status_code == 200, r.text
    assert [i["name"] for i in r.json()["items"]] == ["mine.txt"]
    assert files["owners.txt"].id not in llm.requests[-1]["messages"][1]["content"]
    # Someone else's upload: not theirs to plan; nor to apply.
    r = await staff.post(
        "/api/library/organize/plan",
        json={"instructions": "by title", "batch_id": theirs["id"]},
        headers=jh(staff),
    )
    assert r.status_code == 404
    r = await staff.post(
        "/api/library/organize/apply",
        json={"moves": [{"file_id": files["owners.txt"].id, "folder": "Theirs"}]},
        headers=jh(staff),
    )
    assert r.json()["moved"] == 0 and len(r.json()["skipped"]) == 1
    assert mine["id"]
    # No instructions, no files.
    r = await staff.post(
        "/api/library/organize/plan",
        json={"instructions": "   ", "file_ids": ["x"]},
        headers=jh(staff),
    )
    assert r.status_code == 422
    await staff.aclose()


def test_folder_names_are_cleaned_and_reused():
    assert ai_sort.clean_rel("A/../B", "") is None
    assert ai_sort.clean_rel("  ", "") is None
    assert ai_sort.clean_rel("a/b/c/d/e/f", "") == "a/b/c/d"
    assert ai_sort.clean_rel("Base/X: Y", "Base") == "X Y"
    assert ai_sort.clean_rel("\\Ali\\2026", "") == "Ali/2026"
    known: dict[str, str] = {}
    ai_sort.remember("Maju Sdn Bhd/2026", known)
    assert ai_sort.canonical("MAJU SDN BHD/2026/11", known) == "Maju Sdn Bhd/2026/11"
    assert ai_sort.key_fields(
        {"Company": "Maju", "NRIC": "1", "Bank account": "2", "Phone": "3", "Ref no": "R1"}
    ) == {"Company": "Maju", "Ref no": "R1"}

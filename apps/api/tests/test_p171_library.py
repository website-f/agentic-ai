"""P171 (Fitri, 2 Dec 2026: "deleting a folder that has items fails ... they must open it and
delete everything first"): "Delete the folder and everything in it" removes every file under it
(sub-folders too) with its passages, search rows and stored bytes on the storage target, audited;
and it is all or nothing: when any file inside is not the person's to delete, nothing is deleted
and the answer names it.

All people and companies are synthetic (example.com); no model is called.
"""

from datetime import UTC, datetime

from sqlalchemy import func, select, update

from agentic.core.db import SessionLocal
from agentic.documents import storage
from agentic.models import AuditLog, DocFile, KnowledgeChunk, StorageTarget

from .test_agents import office
from .test_office_roles import as_role
from .test_p159_library import files_of, jh, send, started  # noqa: F401


async def _stored_on_s3(ws_id: str, ids: list[str]) -> str:
    """The files' bytes live on an S3 target (the Grey file server), each with a passage."""
    async with SessionLocal() as db:
        t = StorageTarget(workspace_id=ws_id, name="Grey", kind="s3", config={}, created_by="t")
        db.add(t)
        await db.flush()
        for i in ids:
            await db.execute(
                update(DocFile)
                .where(DocFile.id == i)
                .values(storage_id=t.id, storage_key=f"agentic/{ws_id}/files/{i}.txt", data=None)
            )
            db.add(
                KnowledgeChunk(
                    workspace_id=ws_id,
                    source_kind="file",
                    source_id=i,
                    idx=0,
                    text="Dokumen pejabat untuk syarikat ini.",
                    created_at=datetime.now(UTC),
                )
            )
        await db.commit()
        return t.id


async def _chunks(ids: list[str]) -> int:
    async with SessionLocal() as db:
        return int(
            await db.scalar(
                select(func.count())
                .select_from(KnowledgeChunk)
                .where(KnowledgeChunk.source_kind == "file", KnowledgeChunk.source_id.in_(ids))
            )
            or 0
        )


async def test_a_folder_with_nested_files_goes_with_its_bytes_and_passages(
    client,
    started,  # noqa: F811
    monkeypatch,
):
    o = await office(client)
    bid = o["branch"]["id"]
    b = await send(client, bid, "a.txt", folder="Arkib")
    await send(client, bid, "b.txt", folder="Arkib/2025", batch=b["id"])
    await send(client, bid, "c.txt", folder="Arkib/2025/Disember", batch=b["id"])
    await send(client, bid, "keep.txt", folder="Semasa", batch=b["id"])
    got = await files_of(bid)
    doomed = [got[n].id for n in ("a.txt", "b.txt", "c.txt")]
    ws_id = got["a.txt"].workspace_id
    target = await _stored_on_s3(ws_id, [*doomed, got["keep.txt"].id])
    gone: list[tuple[str, str]] = []

    async def delete(t, key):
        gone.append((t.id, key))

    monkeypatch.setattr(storage, "delete", delete)
    tree = (await client.get("/api/files/tree", params={"branch_id": bid})).json()
    seen = next(f["files"] for f in tree["folders"] if f["path"] == "Arkib")
    assert seen == 3
    r = await client.post(
        "/api/files/folders/delete",
        json={"path": "Arkib", "branch_id": bid, "everything": True, "files": seen},
        headers=jh(client),
    )
    assert r.status_code == 200, r.text
    assert r.json()["deleted"] == 3 and r.json()["folder_deleted"] is True
    assert set(await files_of(bid)) == {"keep.txt"}
    # The stored bytes on the S3 target went (only the deleted files'), and their passages.
    assert sorted(gone) == sorted((target, f"agentic/{ws_id}/files/{i}.txt") for i in doomed)
    assert await _chunks(doomed) == 0 and await _chunks([got["keep.txt"].id]) == 1
    tree = (await client.get("/api/files/tree", params={"branch_id": bid})).json()
    assert [f["path"] for f in tree["folders"]] == ["Semasa"]
    async with SessionLocal() as db:
        line = await db.scalar(select(AuditLog).where(AuditLog.action == "folder.emptied"))
    assert line is not None and line.before["files"] == 3


async def test_a_file_they_may_not_delete_blocks_the_whole_folder(
    client,
    started,  # noqa: F811
    monkeypatch,
):
    o = await office(client)
    bid, fin = o["branch"]["id"], o["depts"]["Finance"]
    staff = await as_role(client, "aina@example.com", "staff", department_id=fin)
    mine = await send(staff, bid, "mine.txt", folder="Kongsi", department_id=fin)
    await send(staff, bid, "deep.txt", folder="Kongsi/Dalam", department_id=fin, batch=mine["id"])
    await send(client, bid, "Polisi cuti.txt", folder="Kongsi/Dalam", department_id=fin)
    got = await files_of(bid)
    async with SessionLocal() as db:  # the owner's file is a guideline of Finance: staff see it
        await db.execute(
            update(DocFile)
            .where(DocFile.id == got["Polisi cuti.txt"].id)
            .values(library=True, status="ready")
        )
        await db.commit()
    gone: list[str] = []

    async def delete(t, key):
        gone.append(key)

    monkeypatch.setattr(storage, "delete", delete)
    tree = (await staff.get("/api/files/tree", params={"branch_id": bid})).json()
    seen = next(f["files"] for f in tree["folders"] if f["path"] == "Kongsi")
    r = await staff.post(
        "/api/files/folders/delete",
        json={"path": "Kongsi", "branch_id": bid, "everything": True, "files": seen},
        headers=jh(staff),
    )
    assert r.status_code == 409, r.text
    out = r.json()
    assert out["code"] == "folder_not_all_yours"
    assert "Nothing was deleted" in out["message"] and "Polisi cuti.txt" in out["message"]
    # Nothing went: their own files stay too, and no bytes were touched.
    assert set(await files_of(bid)) == {"mine.txt", "deep.txt", "Polisi cuti.txt"}
    assert gone == []
    async with SessionLocal() as db:
        refused = await db.scalar(
            select(AuditLog).where(AuditLog.action == "folder.delete_refused")
        )
        emptied = await db.scalar(select(AuditLog).where(AuditLog.action == "folder.emptied"))
    assert refused is not None and refused.after["names"] == ["Polisi cuti.txt"]
    assert emptied is None

    # The owner may delete them all: the folder goes with everything in it.
    tree = (await client.get("/api/files/tree", params={"branch_id": bid})).json()
    seen = next(f["files"] for f in tree["folders"] if f["path"] == "Kongsi")
    r = await client.post(
        "/api/files/folders/delete",
        json={"path": "Kongsi", "branch_id": bid, "everything": True, "files": seen},
        headers=jh(client),
    )
    assert r.status_code == 200, r.text
    assert r.json()["deleted"] == 3 and r.json()["folder_deleted"] is True
    assert set(await files_of(bid)) == set()
    await staff.aclose()

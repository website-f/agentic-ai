"""P170 (Fitri, 2 Dec 2026): "In the Contribution files page, to prevent fraud: once they upload
the staff salary (gaji) file and it is processed, none of it can be edited anymore, even when
they export and download via Excel: they can only submit and view."

The lock itself is Prima's (packages/core service.ts saveContributionFile and the P170 actions,
tested in packages/core/test/contribution-files.test.ts and apps/api/test/
contribution-files-pg.test.ts). Here: the office's AI keeps to it. It never processes a second
file for a month Prima already processed (and passes Prima's own refusal on), never processes
one without the PERKESO employer code (it could not be added afterwards), never makes an edited
copy of the salary sheet or of Prima's results workbook (office file editors and run_python),
and never withdraws a locked file. Synthetic people only (the P150e fixture).
"""

from sqlalchemy import select

from agentic.agents.tools import TOOLS
from agentic.core.config import settings
from agentic.core.db import SessionLocal
from agentic.documents import service
from agentic.models import DocFile, Task
from agentic.prima import contributions, modules, routes

from .test_p66_prima import _ctx
from .test_p150e_prima_contributions import READ, SAVED, _setup, fake_prima  # noqa: F401


def _held(status: str = "checked") -> dict:
    return {
        "id": SAVED["id"],
        "companyId": "pwvsb",
        "period": "2026-11",
        "fileName": "gaji.xlsx",
        "by": "PWVSB HR",
        "status": status,
        "locked": True,
    }


def _board(fake_prima: dict, records: list[dict]) -> None:
    """The Prima board the fake answers with: these records kept (and locked)."""
    fake_prima["records"] = records


async def _ctx_for(agent, t):
    db = SessionLocal()
    return db, await _ctx(db, agent["id"], None, await db.get(Task, t["id"]))


async def test_a_month_already_processed_is_never_processed_again(client, fake_prima, monkeypatch):
    agent, t, *_ = await _setup(client, fake_prima)
    # The fake Prima's board, with a locked file for PWVSB, 2026-11.
    import httpx

    from agentic.prima import client as prima

    inner = prima.transport

    def with_records(req: httpx.Request) -> httpx.Response:
        url = req.url.raw_path.decode()
        if url == "/api/staff-pay/contribution-files" and req.method == "GET":
            return httpx.Response(
                200,
                json={
                    "employers": READ["employers"],
                    "records": fake_prima.get("records", []),
                    "period": "2026-11",
                    "rule": {},
                },
            )
        return inner.handle_request(req)

    monkeypatch.setattr(prima, "transport", httpx.MockTransport(with_records))
    args = {"company": "pwvsb", "employer_code": "E12345678901"}

    _board(fake_prima, [_held()])
    db, ctx = await _ctx_for(agent, t)
    async with db:
        out = await TOOLS["prima_contributions"].handler(ctx, args)
    assert out.startswith("Nothing kept: Prima already processed the 2026-11"), out
    assert "locked after processing" in out and contributions.PRIMA_PAGE in out
    assert "Do not try again with another file" in out
    assert fake_prima["saved_bodies"] == []  # nothing went to Prima to keep
    async with SessionLocal() as db:
        made = (
            await db.scalars(select(DocFile).where(DocFile.kind == contributions.RESULT_KIND))
        ).all()
        assert made == []  # and no results workbook

    # Submitted counts as processed too; only a withdrawn one makes way for a new upload.
    _board(fake_prima, [_held("submitted")])
    db, ctx = await _ctx_for(agent, t)
    async with db:
        out = await TOOLS["prima_contributions"].handler(ctx, args)
    assert out.startswith("Nothing kept") and fake_prima["saved_bodies"] == []

    _board(fake_prima, [_held("withdrawn")])
    db, ctx = await _ctx_for(agent, t)
    async with db:
        out = await TOOLS["prima_contributions"].handler(ctx, args)
    assert out.startswith("Done. Prima processed and locked"), out
    assert "locked after processing" in out
    assert len(fake_prima["saved_bodies"]) == 1
    assert fake_prima["saved_bodies"][0]["fileName"] == "AI: gaji.csv"


async def test_prima_s_own_refusal_reaches_the_person(client, fake_prima, monkeypatch):
    """Two requests at once, or a board read before the other was kept: Prima refuses the
    second, and the AI says so instead of trying another way."""
    agent, t, *_ = await _setup(client, fake_prima)
    import httpx

    from agentic.prima import client as prima

    inner = prima.transport
    msg = (
        "The 2026-11 contribution file for this employer was processed on 2026-11-24 by PWVSB HR "
        "and is locked: it can only be viewed, downloaded and submitted (Saved files)."
    )

    def locked(req: httpx.Request) -> httpx.Response:
        url = req.url.raw_path.decode()
        if url == "/api/staff-pay/contribution-files" and req.method == "POST":
            return httpx.Response(400, json={"message": msg})
        return inner.handle_request(req)

    monkeypatch.setattr(prima, "transport", httpx.MockTransport(locked))
    db, ctx = await _ctx_for(agent, t)
    async with db:
        out = await TOOLS["prima_contributions"].handler(
            ctx, {"company": "pwvsb", "employer_code": "E12345678901"}
        )
    assert out.startswith("Error: Prima could not do it (400)") and "is locked" in out, out
    async with SessionLocal() as db:
        made = (
            await db.scalars(select(DocFile).where(DocFile.kind == contributions.RESULT_KIND))
        ).all()
        assert made == []


async def test_no_file_is_processed_without_the_perkeso_code(client, fake_prima):
    agent, t, *_ = await _setup(client, fake_prima)
    db, ctx = await _ctx_for(agent, t)
    async with db:
        out = await TOOLS["prima_contributions"].handler(ctx, {"company": "pwvsb"})
    assert "QUESTION" in out and "employer_code" in out and "locked" in out, out
    assert out.startswith("Nothing kept yet.")
    assert fake_prima["saved_bodies"] == []


async def test_the_exported_workbook_and_the_salary_sheet_are_never_edited(
    client, fake_prima, monkeypatch
):
    agent, t, owner_id, ws, fid = await _setup(client, fake_prima)
    db, ctx = await _ctx_for(agent, t)
    async with db:
        out = await TOOLS["prima_contributions"].handler(
            ctx, {"company": "pwvsb", "employer_code": "E12345678901"}
        )
        assert out.startswith("Done."), out
        wb_id = out.split("/api/files/")[1].split("/")[0]
        wf = await db.get(DocFile, wb_id)
        assert wf.kind == contributions.RESULT_KIND
        assert "locked" in wf.summary and "cannot be edited" in wf.summary
        sheet = await db.get(DocFile, fid)
        sheet.kind = contributions.PAY_SHEET_KIND
        await db.commit()

        # The office file editors refuse both, and no "(edited)" copy appears.
        before = len((await db.scalars(select(DocFile.id))).all())
        ops = [{"op": "set_cells", "sheet": "Contributions", "cells": {"J2": 1}}]
        out = await TOOLS["xlsx_edit"].handler(ctx, {"file_id": wb_id, "operations": ops})
        assert out.startswith("Error:") and "locked after processing" in out, out
        assert "Prima's results workbook" in out
        assert len((await db.scalars(select(DocFile.id))).all()) == before

    # run_python never takes pay data in (to change it, or to show its rows to the model).
    monkeypatch.setattr(settings, "sandbox_url", "http://sandbox.invalid")
    db, ctx = await _ctx_for(agent, t)
    async with db:
        for f in (wb_id, fid):
            out = await TOOLS["run_python"].handler(ctx, {"code": "print(1)", "file_ids": [f]})
            assert out.startswith("Error:") and "locked after processing" in out, out

    # The workbook itself says it is a read-only copy of a locked file.
    from io import BytesIO

    from openpyxl import load_workbook

    from agentic.documents import storage

    async with SessionLocal() as db:
        data = await storage.read(db, await db.get(DocFile, wb_id))
    summary = {
        r[0]: r[1] for r in load_workbook(BytesIO(data))["Summary"].iter_rows(values_only=True)
    }
    assert "LOCKED" in summary["Status"] and "NOT submitted" in summary["Status"]
    notes = [
        r[1]
        for r in load_workbook(BytesIO(data))["Summary"].iter_rows(values_only=True)
        if r[0] == "Note"
    ]
    assert any("read-only copy" in n and "withdraws it in Prima" in n for n in notes)


async def test_the_ai_never_withdraws_a_locked_file(client, fake_prima):
    agent, t, *_ = await _setup(client, fake_prima)
    n = len(fake_prima["seen"])
    db, ctx = await _ctx_for(agent, t)
    async with db:
        for path in (
            f"api/staff-pay/contribution-files/pwvsb/{SAVED['id']}/withdraw",
            f"/staff-pay/contribution-files/pwvsb/{SAVED['id']}/withdraw/",
        ):
            out = await TOOLS["prima_record"].handler(
                ctx, {"path": path, "body": {"reason": "the wages were wrong"}}
            )
            assert out.startswith("Error: a processed contribution file is locked"), out
    assert len(fake_prima["seen"]) == n  # nothing reached Prima


def test_the_new_prima_actions_are_known_and_belong_to_the_screen():
    paths = {(r["method"], r["path"]): r["name"] for r in routes.catalog()}
    sub = "api/staff-pay/contribution-files/:companyId/:id/"
    assert paths[("POST", sub + "submitted")] == "contributionFileSubmitted"
    assert paths[("POST", sub + "withdraw")] == "withdrawContributionFile"
    for action in ("submitted", "withdraw"):
        path = f"api/staff-pay/contribution-files/pwvsb/{SAVED['id']}/{action}"
        assert modules.screens_for("POST", path) == {"contribfiles"}


async def test_a_plain_spreadsheet_is_still_edited(client, fake_prima):
    """The lock is for pay data only: an ordinary workbook is edited as before (P140)."""
    agent, t, owner_id, ws, _fid = await _setup(client, fake_prima)
    from io import BytesIO

    from openpyxl import Workbook

    wb = Workbook()
    wb.active["A1"] = "x"
    buf = BytesIO()
    wb.save(buf)
    async with SessionLocal() as db:
        f = await service.create_file(
            db, workspace_id=ws, name="list.xlsx", data=buf.getvalue(),
            created_by=f"user:{owner_id}", task_id=t["id"],
        )  # fmt: skip
        await db.commit()
        plain = f.id
    db, ctx = await _ctx_for(agent, t)
    async with db:
        ops = [{"op": "set_cells", "sheet": "Sheet", "cells": {"A2": "y"}}]
        out = await TOOLS["xlsx_edit"].handler(ctx, {"file_id": plain, "operations": ops})
    assert "locked after processing" not in out

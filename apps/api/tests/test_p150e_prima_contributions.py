"""P150e: EPF, SOCSO, EIS and PCB from a salary file, worked by Prima. A person gives the AI a
salary sheet; Prima reads it as them (its own reader and statutory engine), processes and locks
it in Contribution files (P170), and a results workbook is saved with the task; the AI answers
with totals, warnings and two links. Synthetic people only. Prima's answers here are Prima's own:
the fixture is checked against Prima's counting by
apps/prima/packages/core/test/contrib-read.test.ts.
"""

import base64
import hashlib
import hmac
import io
import json
from pathlib import Path

import httpx
import pytest
from openpyxl import load_workbook
from sqlalchemy import select

from agentic.agents import policy
from agentic.agents.runtime import offered_tools
from agentic.agents.tools import TOOLS
from agentic.core.config import settings
from agentic.core.db import SessionLocal
from agentic.documents import service, storage
from agentic.models import Agent, AuditLog, DocFile, Task
from agentic.prima import autolink, contributions, modules, org_link
from agentic.prima import client as prima
from agentic.skills import store as skill_store

from .test_agents import new_agent, new_task, office
from .test_p66_prima import _ctx, _ids

SECRET = "o" * 40
FIXTURE = json.loads(
    (
        Path(__file__).resolve().parents[2]
        / "prima/packages/core/test/fixtures/contrib-read-office.json"
    ).read_text(encoding="utf-8")
)
CSV = FIXTURE["csv"]
READ = FIXTURE["read"]
SAVED = FIXTURE["saved"]
NAMES = [p["name"] for p in READ["people"]]
IDS = [p["id"] for p in READ["people"] if p["id"]]
STAFF = [
    {"id": "u-owner", "name": "Owner One", "title": "CEO", "role": "director",
     "entraOid": None, "canSignIn": True},
]  # fmt: skip


@pytest.fixture
def fake_prima(monkeypatch):
    monkeypatch.setattr(settings, "prima_url", "http://prima.test:3000")
    monkeypatch.setattr(settings, "prima_secret", SECRET)
    monkeypatch.setattr(settings, "prima_workspace", "")
    state: dict = {"refuse": False, "seen": [], "read_bodies": [], "saved_bodies": []}

    def handler(req: httpx.Request) -> httpx.Response:
        h = req.headers
        url = req.url.raw_path.decode()
        head = (
            f"{h['x-office-ts']}\n{req.method}\n{url}\n{h['x-office-user']}\n{h['x-office-via']}\n"
        ).encode()
        want = hmac.new(SECRET.encode(), head + req.content, hashlib.sha256).hexdigest()
        if h["x-office-signature"] != want:
            return httpx.Response(401, json={"message": "bad signature"})
        state["seen"].append((req.method, url, h["x-office-user"], h["x-office-via"]))
        if url == "/api/office/staff":
            return httpx.Response(200, json=STAFF)
        if url == "/api/office/companies":
            return httpx.Response(200, json=[{"id": "pwvsb", "name": "PWVSB"}])
        if url == "/api/me":
            return httpx.Response(200, json={"user": STAFF[0], "companies": []})
        if url.startswith("/api/staff-pay/contribution-files") and state["refuse"]:
            return httpx.Response(
                403,
                json={"message": "Not allowed: hr.pay for company (HR, the Chief of Staff, the "
                      "COO or Finance make contribution files)."},
            )  # fmt: skip
        if url == "/api/staff-pay/contribution-files" and req.method == "GET":
            return httpx.Response(200, json={"employers": READ["employers"], "records": [],
                                             "period": "2026-11", "rule": {}})  # fmt: skip
        if url == "/api/staff-pay/contribution-files/read":
            body = json.loads(req.content)
            state["read_bodies"].append(body)
            if base64.b64decode(body["data"]).decode() != CSV:
                return httpx.Response(400, json={"message": "not the file"})
            got = dict(READ)
            if body.get("period") is None and state.get("no_period"):
                got = {**READ, "period": None, "periodFrom": None, "preview": None}
            if body.get("companyId"):
                got["companyId"] = body["companyId"]
            elif state.get("no_company"):
                got["companyId"] = None
            return httpx.Response(200, json=got)
        if url == "/api/staff-pay/contribution-files" and req.method == "POST":
            body = json.loads(req.content)
            state["saved_bodies"].append(body)
            return httpx.Response(200, json={**SAVED, "fileName": body["fileName"],
                                             "employerCode": body["employerCode"]})  # fmt: skip
        return httpx.Response(404, json={"message": "no such action"})

    monkeypatch.setattr(prima, "transport", httpx.MockTransport(handler))
    monkeypatch.setattr(prima, "_TOP", {})
    monkeypatch.setattr(autolink, "on", False)
    monkeypatch.setattr(org_link, "on", False)
    return state


async def _setup(client, fake_prima):
    o = await office(client)
    agent = await new_agent(client, o, "Payroll Officer", dept="Finance")
    s = (await client.get("/api/prima/status")).json()  # the owner opens Prima: linked
    assert s["linked"], s
    t = await new_task(
        client, agent, "Kira KWSP dan PERKESO", "Untuk fail gaji November ni, tolong kira."
    )
    owner_id, ws = await _ids("owner@example.com")
    async with SessionLocal() as db:
        f = await service.create_file(
            db, workspace_id=ws, name="gaji.csv", data=CSV.encode(), created_by=f"user:{owner_id}",
            task_id=t["id"], mime="text/csv",
        )  # fmt: skip
        await db.commit()
        fid = f.id
    return agent, t, owner_id, ws, fid


def _leaks(text: str) -> list[str]:
    """Names or IC numbers of the people in a text the model sees."""
    digits = text.replace("-", "")
    return [n for n in NAMES if n in text] + [i for i in IDS if i in digits]


async def test_a_salary_upload_is_never_read_by_a_model(client, fake_prima, monkeypatch):
    _agent, t, _owner, _ws, fid = await _setup(client, fake_prima)

    async def no_model(*a, **k):
        raise AssertionError("a salary sheet went to the model")

    monkeypatch.setattr(service, "understand", no_model)
    async with SessionLocal() as db:
        assert await service.process_file(db, fid) == "ready"
        f = await db.get(DocFile, fid)
        assert f.kind == contributions.PAY_SHEET_KIND and "prima_contributions" in f.summary
        assert not _leaks(f.summary + f.title)
    # A plain document is still summarised by the model as before.
    assert not contributions.looks_like_pay_sheet("minutes.txt", "Meeting minutes\nWe agreed.")
    assert contributions.looks_like_pay_sheet("x.csv", CSV)
    en = (
        "Employee Name,IC No,Basic Salary,EPF Employee,SOCSO Employee\nA B,1,4200.00,495.00,22.25\n"
    )
    assert contributions.looks_like_pay_sheet(
        "p.csv", en + "C D,2,2800.00,308.00,14.25\nx,3,1.00,2.00,3.00"
    )


async def test_the_ai_prepares_a_draft_in_prima_and_gives_the_links(client, fake_prima):
    agent, t, owner_id, ws, fid = await _setup(client, fake_prima)
    async with SessionLocal() as db:
        f = await db.get(DocFile, fid)
        f.kind = contributions.PAY_SHEET_KIND
        await db.commit()
        task = await db.get(Task, t["id"])
        ctx = await _ctx(db, agent["id"], None, task)

        # The agent cannot read the rows itself.
        seen = await TOOLS["read_file"].handler(ctx, {"file_id": fid})
        assert "not shown to the AI" in seen and not _leaks(seen)

        # Check: Prima reads the file as the person who gave the task; nothing is kept.
        out = await TOOLS["prima_contributions_check"].handler(ctx, {})
        assert "nothing kept yet" in out and "CATATAN" in out and "NOT used" in out
        assert "2026-11" in out and "PWVSB (central staff)" in out
        assert "EPF: employee RM1,213.00, employer RM1,452.00." in out
        assert not _leaks(out), _leaks(out)
        assert fake_prima["saved_bodies"] == []
        assert ("POST", "/api/staff-pay/contribution-files/read", "u-owner",
                "agent:Payroll Officer") in fake_prima["seen"]  # fmt: skip

        # Prepare: the draft is kept in Prima with Prima's reading, a workbook with the task.
        out = await TOOLS["prima_contributions"].handler(
            ctx, {"company": "pwvsb", "employer_code": "E12345678901"}
        )
        assert out.startswith("Done.") and not _leaks(out), out
        assert contributions.PRIMA_PAGE in out and "NOT" not in out.split("\n")[1]
        sent = fake_prima["saved_bodies"][-1]
        assert sent["rows"] == READ["people"]  # Prima's own reading, untouched
        assert sent["companyId"] == "pwvsb" and sent["period"] == "2026-11"
        assert sent["fileName"] == "AI: gaji.csv" and sent["employerCode"] == "E12345678901"
        assert "submit" in out and "Do not list names" in out
        wb_id = out.split("/api/files/")[1].split("/")[0]

    async with SessionLocal() as db:
        wf = await db.get(DocFile, wb_id)
        assert wf.task_id == t["id"] and wf.owner_user_id == owner_id and wf.restricted
        text = await db.scalar(select(DocFile.text).where(DocFile.id == wb_id))
        assert wf.kind == contributions.RESULT_KIND and not _leaks(wf.summary + text)
        data = await storage.read(db, wf)
        log = (
            await db.scalars(
                select(AuditLog).where(AuditLog.action == "prima.contributions.prepared")
            )
        ).all()
        assert len(log) == 1 and log[0].target == SAVED["id"]
        # The person (or the developer) downloads the workbook from the link given.
    r = await client.get(f"/api/files/{wb_id}/download")
    assert r.status_code == 200 and r.content == data

    # Every figure in the workbook is Prima's: the kept record's rows and totals, the PCB estimate.
    wb = load_workbook(io.BytesIO(data))
    ws_ = wb["Contributions"]
    head = [c.value for c in ws_[1]]
    col = {name: head.index(name) for name in head}
    body = list(ws_.iter_rows(min_row=2, values_only=True))
    assert len(body) == len(SAVED["rows"]) + 1
    pairs = [
        ("EPF employee", "epfEe"),
        ("EPF employer", "epfEr"),
        ("SOCSO employee", "socsoEe"),
        ("SOCSO employer", "socsoEr"),
        ("EIS employee", "eisEe"),
        ("EIS employer", "eisEr"),
        ("SKBBK (LINDUNG 24 Jam) employee", "skbbk"),
        ("Wages for EPF", "epfWage"),
    ]
    for i, r in enumerate(SAVED["rows"]):
        assert body[i][col["Name"]] == r["name"]
        for label, key in pairs:
            assert body[i][col[label]] == r[key], (label, i)
        assert body[i][col["PCB (Prima estimate)"]] == READ["preview"]["rows"][i]["pcb"]
        assert body[i][col["PCB in the file"]] == READ["preview"]["rows"][i]["pcbFile"]
    total = body[-1]
    for label, key in pairs:
        assert total[col[label]] == SAVED["totals"][key]
    assert total[col["PCB (Prima estimate)"]] == READ["preview"]["totals"]["pcb"]
    warn = {r[col["Name"]]: r[col["Warnings"]] or "" for r in body[:-1]}
    assert "60 or over" in warn["SITI BINTI AHMAD"]
    assert "Foreign worker" in warn["RAJ KUMAR A/L MUTHU"]
    assert "No IC" in warn["TAN MEI LING"]
    assert SAVED["id"] in [c.value for c in wb["Summary"]["B"]]
    cols = {r[0]: r[1] for r in wb["Columns"].iter_rows(min_row=2, values_only=True)}
    assert cols["CATATAN"] == "Not used" and cols["KWSP (PEKERJA)"] == "EPF employee (in the file)"


async def test_unclear_month_or_employer_is_asked_and_nothing_is_kept(client, fake_prima):
    agent, t, *_ = await _setup(client, fake_prima)
    fake_prima["no_period"] = True
    async with SessionLocal() as db:
        ctx = await _ctx(db, agent["id"], None, await db.get(Task, t["id"]))
        out = await TOOLS["prima_contributions"].handler(ctx, {})
        assert "QUESTION" in out and "month" in out and "ask_human" in out
        out = await TOOLS["prima_contributions"].handler(ctx, {"company": "Nowhere Bhd"})
        assert "QUESTION" in out and "PWVSB (central staff)" in out
        fake_prima["no_period"] = False
        fake_prima["no_company"] = True
        out = await TOOLS["prima_contributions"].handler(ctx, {})
        assert "QUESTION" in out and "employer" in out
        out = await TOOLS["prima_contributions"].handler(ctx, {"period": "11/2026"})
        assert out.startswith("Error: give the wage month as YYYY-MM")
    assert fake_prima["saved_bodies"] == []
    # The period given goes to Prima's reader.
    fake_prima["no_company"] = False
    async with SessionLocal() as db:
        ctx = await _ctx(db, agent["id"], None, await db.get(Task, t["id"]))
        await TOOLS["prima_contributions_check"].handler(ctx, {"period": "2026-10"})
    assert fake_prima["read_bodies"][-1]["period"] == "2026-10"


async def test_only_people_prima_lets_make_contribution_files(client, fake_prima):
    agent, t, *_ = await _setup(client, fake_prima)
    fake_prima["refuse"] = True
    async with SessionLocal() as db:
        ctx = await _ctx(db, agent["id"], None, await db.get(Task, t["id"]))
        for name in ("prima_contributions_check", "prima_contributions"):
            out = await TOOLS[name].handler(ctx, {})
            assert out.startswith("Refused by Prima") and contributions.WHO_CAN in out
            assert "Do not work the figures out another way" in out
        # Nobody asked (the office's own work): never as anyone.
        n = len(fake_prima["seen"])
        out = await TOOLS["prima_contributions"].handler(await _ctx(db, agent["id"], None), {})
        assert out.startswith("Error:") and len(fake_prima["seen"]) == n
    # The file never left the office for someone Prima refuses.
    assert fake_prima["read_bodies"] == [] and fake_prima["saved_bodies"] == []


async def test_the_agents_know_it_and_the_person_oks_the_draft(client, fake_prima):
    o = await office(client)
    agent = await new_agent(client, o, "HR Officer", dept="Finance")
    async with SessionLocal() as db:
        a = await db.get(Agent, agent["id"])
        names = {t["function"]["name"] for t in offered_tools(a)}
        assert {"prima_contributions_check", "prima_contributions"} <= names
        args = {"company": "pwvsb", "period": "2026-11"}
        assert (await policy.evaluate(a, "prima_contributions_check", {})).effect == "allow"
        # Keeping the draft waits for the person: their own request in chat is the OK.
        assert (await policy.evaluate(a, "prima_contributions", args)).effect == "ask"
        a.autonomy = "auto"
        assert (await policy.evaluate(a, "prima_contributions", args)).effect == "ask"
        owner_id, _ = await _ids("owner@example.com")
        asked = await policy.evaluate(a, "prima_contributions", args, asked_by=owner_id)
        assert asked.effect == "allow"
    assert "prima_contributions" in prima.PROMPT_NOTE
    skill = next(b for b in skill_store.BUILTIN if b[0] == "payroll-contributions")
    assert "prima_contributions_check" in skill[2] and "Never work out EPF" in skill[2]
    # Prima's read action belongs to the payroll screens (a member's chosen screens apply).
    assert "contribfiles" in modules.screens_for("POST", "api/staff-pay/contribution-files/read")


async def test_no_contribution_tools_without_prima(client, monkeypatch):
    monkeypatch.setattr(settings, "prima_secret", "")
    o = await office(client)
    agent = await new_agent(client, o, "HR Officer", dept="Finance")
    async with SessionLocal() as db:
        a = await db.get(Agent, agent["id"])
        names = {t["function"]["name"] for t in offered_tools(a)}
        assert not names & {"prima_contributions_check", "prima_contributions"}

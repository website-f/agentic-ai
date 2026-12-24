"""P159: a smarter AI. Files attached to a chat reach the agent; find_relevant_files ranks the
files an agent may read (and never others); make_report mends and repairs a report's JSON,
draws it (PDF, Word, web page) and files it as an AI report; the new skills are built in."""

import json

import httpx
from sqlalchemy import select

from agentic.agents import report_render, report_spec
from agentic.agents.prompt import WORKSPACE_RULES
from agentic.agents.tools import TOOLS, ToolContext, mode_of
from agentic.core.db import SessionLocal
from agentic.models import Agent, AgentMessage, DocFile, Document, Report, Workspace
from agentic.skills import store

from .conftest import csrf
from .test_agents import llm, new_agent, office, temporal  # noqa: F401 - fixtures
from .test_search import add_file, office_docs


async def upload(c: httpx.AsyncClient, name: str, data: bytes, mime: str = "text/plain") -> dict:
    r = await c.post(
        "/api/desk/files",
        params={"name": name},
        content=data,
        headers={**csrf(c), "content-type": "application/octet-stream", "x-file-type": mime},
    )
    assert r.status_code == 201, r.text
    return r.json()


# ---------------------------------------------------------------- chat attachments


async def test_chat_attachment_reaches_the_agent_and_stays_on_the_message(
    client: httpx.AsyncClient, llm, temporal
):
    o = await office(client)
    agent = await new_agent(client, o, "Aina")
    f = await upload(client, "petty-cash.txt", b"Petty cash November: RM 1,250.00 spent on fuel.")
    llm.call("read_file", file_id=f["id"]).say("You spent RM 1,250.00 on fuel.")
    r = await client.post(
        f"/api/agents/{agent['id']}/chat",
        json={"message": "What does this say?", "file_ids": [f["id"]]},
        headers=csrf(client),
    )
    assert r.status_code == 200, r.text
    body = r.json()
    assert body["tools_used"] == ["read_file"]
    # The model saw the attachment named, with its id.
    first = llm.requests[0]["messages"]
    asked = [m for m in first if m["role"] == "user"][-1]["content"]
    assert "Attached by the person" in asked and f["id"] in asked and "petty-cash.txt" in asked
    # A company agent may not read a person's own desk file, except the one given in this chat.
    async with SessionLocal() as db:
        tool = (
            await db.scalars(
                select(AgentMessage).where(
                    AgentMessage.session_id == body["session_id"], AgentMessage.role == "tool"
                )
            )
        ).one()
        assert "RM 1,250.00" in (tool.content or ""), tool.content
    # The conversation shows it as a chip; the words stay the person's own.
    msgs = (await client.get(f"/api/chat/sessions/{body['session_id']}/messages")).json()
    mine = msgs[0]
    assert mine["role"] == "user" and mine["content"] == "What does this say?"
    assert mine["meta"]["attachments"][0]["id"] == f["id"]
    assert mine["meta"]["attachments"][0]["name"] == "petty-cash.txt"

    # Another conversation: the same file is not readable there unless attached again.
    from agentic.agents.doc_tools import _file

    async with SessionLocal() as db:
        a = await db.get(Agent, agent["id"])
        ws = await db.get(Workspace, a.workspace_id)
        other = ToolContext(db=db, agent=a, workspace=ws, task=None, session_id="cs_other")
        assert await _file(other, f["id"]) is None
        same = ToolContext(db=db, agent=a, workspace=ws, task=None, session_id=body["session_id"])
        assert await _file(same, f["id"]) is not None


async def test_chat_refuses_files_the_person_cannot_see(client: httpx.AsyncClient, llm, temporal):
    o = await office(client)
    agent = await new_agent(client, o, "Aina")
    r = await client.post(
        f"/api/agents/{agent['id']}/chat",
        json={"message": "Read this", "file_ids": ["fl_nothere"]},
        headers=csrf(client),
    )
    assert r.status_code == 400 and r.json()["code"] == "bad_file"
    # Nothing was started: no conversation was made for the refused message.
    sessions = (await client.get(f"/api/agents/{agent['id']}/sessions")).json()
    assert sessions == []
    too_many = await client.post(
        f"/api/agents/{agent['id']}/chat",
        json={"message": "x", "file_ids": [f"fl_{i}" for i in range(11)]},
        headers=csrf(client),
    )
    assert too_many.status_code == 422


# ---------------------------------------------------------------- find_relevant_files


async def test_find_relevant_files_ranks_and_respects_permissions(client: httpx.AsyncClient):
    from agentic.agents.report_tools import _find_relevant_files
    from agentic.search import index

    o = await office_docs(client)
    assert mode_of({"search_library": "deny"}, "find_relevant_files") == "deny"
    hidden_hr = await add_file(
        o["ws"],
        o["owner"],
        title="Tuntutan Perjalanan Gaji Rahsia",
        branch_id=o["a"],
        restricted=True,
        department_id=o["depts"]["Finance"],
        body="[page 1]\nTUNTUTAN PERJALANAN\nRahsia kewangan.",
    )
    personal = await add_file(
        o["ws"],
        o["owner"],
        title="Tuntutan perjalanan saya",
        branch_id=o["a"],
        folder="My workspace/Owner One",
        body="[page 1]\nTuntutan perjalanan peribadi.",
    )
    async with SessionLocal() as db:
        f = await db.get(DocFile, personal)
        f.owner_user_id = o["owner"]
        f.keywords = ["tuntutan", "perjalanan"]
        await db.commit()
        await index.reindex_workspace(db, o["ws"])
    async with SessionLocal() as db:
        a = Agent(workspace_id=o["ws"], branch_id=o["a"], slug="aina", name="Aina", role="Clerk")
        db.add(a)
        await db.commit()
        ws = await db.get(Workspace, o["ws"])
        ctx = ToolContext(db=db, agent=a, workspace=ws, task=None)  # type: ignore[arg-type]
        out = await _find_relevant_files(ctx, {"query": "tuntutan perjalanan"})
        assert out.startswith("Most relevant files"), out
        assert f"1. [{o['form']}] Borang Tuntutan Perjalanan" in out, out
        assert "why:" in out and f"read_file(file_id='{o['form']}'" in out
        assert hidden_hr not in out and personal not in out  # restricted HR, someone's own
        assert o["held"] not in out and "Kata Laluan" not in out
        # Another company's files stay out, even when asked for by name.
        other = await _find_relevant_files(ctx, {"query": "advance", "company": "Lain Jaya"})
        assert o["guide_b"] not in other and other.startswith("No file"), other
        # Filters: kinds and since.
        forms = await _find_relevant_files(
            ctx, {"query": "tuntutan perjalanan", "kinds": ["form"], "since": "30d"}
        )
        assert o["form"] in forms and o["handbook"] not in forms
        later = await _find_relevant_files(ctx, {"query": "tuntutan", "since": "2999-01-01"})
        assert later.startswith("No file")
        bad = await _find_relevant_files(ctx, {"query": "tuntutan", "since": "someday"})
        assert bad.startswith("Error:")
        # In chat, the person talking must be able to see the files too: a stranger sees none.
        chat = ToolContext(db=db, agent=a, workspace=ws, task=None, person="us_stranger")  # type: ignore[arg-type]
        assert (await _find_relevant_files(chat, {"query": "tuntutan"})).startswith("Error:")


# ---------------------------------------------------------------- make_report


REPORT = {
    "title": "Claims summary <October>",
    "period": "October 2026",
    "language": "en",
    "summary": "- Claims rose to RM 48,200, 12% above September.\n- Travel is 61% of it.",
    "kpis": {"Total claims": "RM 48,200"},
    "sections": [
        {
            "heading": "By type",
            "table": {"columns": ["Type", "Amount (RM)"], "rows": [["Travel", "29,402"]]},
        },
        {
            "heading": "Trend",
            "chart": {
                "type": "line",
                "title": "Claims per month",
                "labels": ["Aug", "Sep", "Oct"],
                "series": [{"name": "Claims", "values": ["40,100", 43000, 48200]}],
            },
        },
    ],
    "recommendations": [{"action": "Set a monthly travel cap", "owner": "Finance manager"}],
    "sources": ["Claims register Oct 2026 p.2"],
    "not_found": ["September receipts for two staff"],
}


def test_report_spec_mends_and_names_what_it_cannot():
    got = report_spec.normalize(json.loads(json.dumps(REPORT)))
    assert not got.errors, got.errors
    s = got.spec
    assert s["summary"][0].startswith("Claims rose") and len(s["summary"]) == 2
    assert s["kpis"] == [
        {"label": "Total claims", "value": "RM 48,200", "change": "", "tone": "neutral", "note": ""}
    ]
    assert s["sections"][1]["chart"]["series"][0]["values"] == [40100.0, 43000.0, 48200.0]
    assert s["sources"] == [{"title": "Claims register Oct 2026", "page": 2, "file_id": ""}]
    assert s["recommendations"][0]["due"] == ""  # never guessed
    assert any("split the text" in x for x in got.fixed)
    bad = report_spec.normalize(
        {
            "summary": [],
            "sections": [
                {"heading": "", "paragraphs": ["x"]},
                {"heading": "C", "chart": {"labels": ["a", "b"], "series": [{"values": [1]}]}},
            ],
        }
    )
    assert "title is missing" in bad.errors
    assert any(e.startswith("summary is missing") for e in bad.errors)
    assert "sections[0].heading is missing" in bad.errors
    assert any("1 values for 2 labels" in e for e in bad.errors)
    # Small models' JSON: fenced, trailing commas, cut off at the token limit.
    assert report_spec.loads('```json\n{"a": [1, 2,],}\n```') == {"a": [1, 2]}
    assert report_spec.loads('{"a": [1, {"b": "c"}, ') == {"a": [1, {"b": "c"}]}
    assert report_spec.lint(s) == [  # sources and period are there; the due date is not
        "Some actions have no owner or due date: they show as 'to decide'."
    ]
    html = report_render.html_page(s, "en", None, __import__("datetime").date(2026, 12, 2))
    assert "&lt;October&gt;" in html and "<October>" not in html
    assert "<svg" in html and "<script" not in html and "to decide" in html


async def _agent_ctx(agent_id: str, db, person: str | None = None) -> ToolContext:
    a = await db.get(Agent, agent_id)
    ws = await db.get(Workspace, a.workspace_id)
    return ToolContext(db=db, agent=a, workspace=ws, task=None, person=person)


async def test_make_report_draws_files_and_an_ai_report(client: httpx.AsyncClient, llm, temporal):
    o = await office(client)
    agent = await new_agent(client, o, "Aina")
    async with SessionLocal() as db:
        ctx = await _agent_ctx(agent["id"], db)
        out = await TOOLS["make_report"].handler(ctx, dict(REPORT, format="both"))
    assert out.startswith("Report saved"), out
    assert llm.requests == []  # nothing to repair: no model call
    async with SessionLocal() as db:
        r = (await db.scalars(select(Report))).one()
        assert r.title == "Claims summary <October>"
        assert r.summary.startswith("Claims rose to RM 48,200")
        assert [t["title"] for t in r.tables] == ["Key figures", "By type", "Claims per month"]
        assert "/api/agents/report-page/" in r.body and "## Recommendations" in r.body
        doc = (await db.scalars(select(Document))).one()
        assert doc.status == "review" and doc.number
        files = (await db.scalars(select(DocFile).where(DocFile.kind == "report"))).all()
        mimes = sorted(f.mime for f in files)
        assert "application/pdf" in mimes and "text/html" in mimes
        assert any("wordprocessingml" in m for m in mimes)
        page = next(f for f in files if f.mime == "text/html")
    got = await client.get(f"/api/agents/report-page/{page.id}")
    assert got.status_code == 200, got.text
    assert got.headers["content-security-policy"].startswith("sandbox")
    assert "Claims per month" in got.text and "<svg" in got.text
    pdf = next(f for f in files if f.mime == "application/pdf")
    assert (await client.get(f"/api/agents/report-page/{pdf.id}")).status_code == 404
    shown = (await client.get(f"/api/reports/{r.id}")).json()
    assert shown["table_count"] == 3


async def test_make_report_asks_the_model_once_to_fix_only_the_errors(
    client: httpx.AsyncClient, llm, temporal
):
    o = await office(client)
    agent = await new_agent(client, o, "Aina")
    broken = json.loads(json.dumps(REPORT))
    broken["sections"][1]["chart"]["series"][0]["values"] = ["40,100", "forty-three", 48200]
    fixed = json.loads(json.dumps(REPORT))
    llm.say("```json\n" + json.dumps(fixed) + "\n```")
    async with SessionLocal() as db:
        out = await TOOLS["make_report"].handler(await _agent_ctx(agent["id"], db), broken)
    assert out.startswith("Report saved"), out
    assert "second pass" in out
    assert len(llm.requests) == 1
    asked = llm.requests[0]["messages"][-1]["content"]
    assert "sections[1].chart.series[0].values must all be numbers" in asked

    # When the fix fails too: nothing is saved and the agent is told exactly what to fix.
    llm.say("Sorry, I cannot.")
    async with SessionLocal() as db:
        out = await TOOLS["make_report"].handler(
            await _agent_ctx(agent["id"], db), {"title": "Empty", "summary": ["x"]}
        )
    assert out.startswith("Error: the report needs these fixed"), out
    assert "sections is missing" in out
    async with SessionLocal() as db:
        assert len((await db.scalars(select(Report))).all()) == 1


async def test_make_report_in_chat_is_the_persons_own(client: httpx.AsyncClient, llm, temporal):
    o = await office(client)
    agent = await new_agent(client, o, "Aina")
    llm.call("make_report", **REPORT).say("Done: the report is in AI reports.")
    r = await client.post(
        f"/api/agents/{agent['id']}/chat",
        json={"message": "Make the claims report for October"},
        headers=csrf(client),
    )
    assert r.status_code == 200, r.text
    assert r.json()["tools_used"] == ["make_report"]
    async with SessionLocal() as db:
        rep = (await db.scalars(select(Report))).one()
        assert rep.owner_user_id is not None  # only the person who asked sees it


# ---------------------------------------------------------------- skills and prompt


def test_report_skills_are_built_in_and_the_prompt_points_to_them():
    names = {b[0] for b in store.BUILTIN}
    new = {
        "report-writing",
        "draft-document",
        "data-summary",
        "meeting-minutes",
        "weekly-performance-report",
        "report-quality-check",
    }
    assert new <= names
    assert len(names) == len(store.BUILTIN)  # no duplicate names
    # P217: in the prompt a built-in one is only its name; past the limit too (P212).
    assert len(store.BUILTIN) <= 60
    for name in new - {"report-quality-check"}:
        cases = store.BUILTIN_CASES[name]
        for c in cases:
            assert set(c.get("must_call", [])) <= set(TOOLS), (name, c["must_call"])
    for _, desc, body in store.BUILTIN:
        assert len(desc) < 260 and "## " in body
    assert "find_relevant_files" in WORKSPACE_RULES and "make_report" in WORKSPACE_RULES
    for name in ("find_relevant_files", "make_report"):
        assert TOOLS[name].default_mode == "allow" and TOOLS[name].risk == "low"


async def test_new_skills_reach_a_workspace(client: httpx.AsyncClient, llm, temporal):
    o = await office(client)
    agent = await new_agent(client, o, "Aina")
    from agentic.models import Skill

    async with SessionLocal() as db:
        a = await db.get(Agent, agent["id"])
        idx = await store.index_for(db, a)
        # P217: built-in ones by name; the one that fits a request comes with it.
        assert "report-writing" in idx and "draft-document" in idx
        seeded = set((await db.scalars(select(Skill.name))).all())
        assert {"report-writing", "weekly-performance-report", "report-quality-check"} <= seeded

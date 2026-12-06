"""P177a in a real chat turn (database): a file converted from chat with no approval and its
link always in the answer, and an answer that only talks about the Excel file asked for sent
back once to make it."""

from sqlalchemy import select

from agentic.core.db import SessionLocal
from agentic.documents import render_pdf
from agentic.models import Agent, DocFile

from .conftest import csrf
from .test_agents import llm, new_agent, office, temporal  # noqa: F401


async def _chat(c, agent_id: str, text: str) -> dict:
    r = await c.post(f"/api/agents/{agent_id}/chat", json={"message": text}, headers=csrf(c))
    assert r.status_code == 200, r.text
    return r.json()


async def _company_pdf(agent: dict, o: dict) -> str:
    data = render_pdf.render("# Quotation\n\nItem Qty Price\nGuard 4 3500.00", "Quotation", None)
    async with SessionLocal() as db:
        ws = (await db.get(Agent, agent["id"])).workspace_id
        f = DocFile(
            workspace_id=ws,
            branch_id=o["branch"]["id"],
            department_id=o["depts"]["Finance"],
            name="Quotation QT-1.pdf",
            mime="application/pdf",
            data=data,
            text="[page 1]\nQuotation\nItem Qty Price\nGuard 4 3500.00",
            status="ready",
            created_by="user:x",
            library=True,
        )
        db.add(f)
        await db.commit()
        return f.id


async def test_a_file_is_converted_in_chat_and_linked(client, llm, temporal):
    o = await office(client)
    agent = await new_agent(client, o, "Aina")
    fid = await _company_pdf(agent, o)
    # The model converts it but forgets to link the result: the link is added.
    llm.call("convert_file", file_id=fid, to="docx").say("Done, it is now a Word file.")
    body = await _chat(client, agent["id"], f"Convert {fid} to Word please")
    assert body["tools_used"] == ["convert_file"]
    async with SessionLocal() as db:
        made = await db.scalar(select(DocFile).where(DocFile.name == "Quotation QT-1.docx"))
        assert made is not None and made.fields == {"Made from": f"Quotation QT-1.pdf [{fid}]"}
    assert f"[Quotation QT-1.docx](/api/files/{made.id}/download?inline=1)" in body["reply"]


async def test_an_answer_without_the_excel_asked_for_is_sent_back_once(client, llm, temporal):
    o = await office(client)
    agent = await new_agent(client, o, "Aina")
    llm.say("Sure, I can make an Excel of that for you. Shall I?")
    llm.call(
        "make_spreadsheet",
        title="Overdue invoices",
        sheets=[{"name": "Overdue", "columns": ["Customer", "Amount"], "rows": [["Ali", 120]]}],
    )
    llm.say("Here is the Excel file.")
    body = await _chat(client, agent["id"], "Make an Excel of the overdue invoices by customer")
    # The second request carried the note; the person never saw the first answer.
    assert "System note" in llm.requests[1]["messages"][-1]["content"]
    assert "Shall I" not in body["reply"]
    assert body["tools_used"] == ["make_spreadsheet"]
    assert ".xlsx](/api/files/" in body["reply"]

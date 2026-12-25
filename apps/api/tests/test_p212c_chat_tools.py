"""P212c: a chat carries the tools its request needs (agents/tool_groups.py), the good model gets
the time it needs to read the request, a personal request waits for its verdict, and whose work
it is comes with the request. Synthetic people only (example.com)."""

import asyncio
import json

import pytest
from sqlalchemy import select

from agentic.agents import deliverable, scope_guard, tool_groups, work_fit
from agentic.agents.tools import TOOLS
from agentic.core.db import SessionLocal
from agentic.engine import client as client_mod
from agentic.engine import gateway, store
from agentic.models import Agent, AIProvider, ModelGroup, Workspace

from .conftest import csrf
from .test_agents import llm, new_agent, office, temporal  # noqa: F401
from .test_office_roles import as_role
from .test_p177a_scope_speed_output import judge_env  # noqa: F401
from .test_p212_work_fit import _give_post

FULL = [t.schema() for t in TOOLS.values()]


def names(schemas) -> list[str]:
    return [t["function"]["name"] for t in schemas]


def size(schemas) -> int:
    return len(json.dumps(schemas, ensure_ascii=False))


def test_every_name_is_a_real_tool_and_each_group_says_what_it_is_for():
    assert set(tool_groups.CORE) <= set(TOOLS)
    for g in tool_groups.GROUPS.values():
        assert g.about and set(g.tools) <= set(TOOLS)
    # Every tool is an everyday one, in a group, or on purpose always shown.
    left = set(TOOLS) - set(tool_groups.CORE) - set(tool_groups._HOME)  # noqa: SLF001
    assert left <= {
        *tool_groups.TASK_ONLY,
        "consult",
        "ask_colleague",
        "split_work",
        "tool_search",
        "tool_describe",
        "tool_call",
    }


def test_a_plain_question_carries_a_small_list():
    k = tool_groups.kit(FULL, "what stock is low in the store?")
    got = names(k.shown())
    assert "who_handles" in got and "prima_read" in got and got.count("open_tools") == 1
    assert "browser_open" not in got and "design_poster" not in got and "ask_human" not in got
    assert size(k.shown()) < size(FULL) / 4


@pytest.mark.parametrize(
    ("text", "tool"),
    [
        ("Buatkan senarai semak terima barang", "make_document"),
        ("Convert this to Excel", "convert_file"),
        ("Make the attendance report for Site A", "guard_attendance_report"),
        ("What is the interest on a loan of RM50,000 over 5 years?", "finance_calc"),
        ("Reply to the supplier's email", "outlook_draft_reply"),
        ("send this to ali@example.com", "outlook_draft"),
        ("Ada mesyuarat esok?", "outlook_calendar_agenda"),
        ("ingatkan saya setiap Isnin", "schedule_task"),
        ("buat poster hari sukan", "design_poster"),
        ("isi borang ini", "fill_form"),
        ("Log in to the ePerolehan portal", "browser_open"),
        ("Tidy my folders in the Library", "suggest_organization"),
        ("Who in my team is slacking?", "slacking_report"),
        ("Find the file on my computer", "pc_find_files"),
    ],
)
def test_the_request_brings_its_tools(text, tool):
    assert tool in names(tool_groups.kit(FULL, text).shown())


def test_an_email_address_is_not_a_website():
    assert "website" not in tool_groups.groups_for("write to siti@supplier.com.my please")
    assert "website" in tool_groups.groups_for("check supplier.com.my for the price")


def test_the_list_starts_the_same_and_grows_at_the_end():
    a = tool_groups.kit(FULL, "hi there").shown()
    k = tool_groups.kit(FULL, "make a letter")
    b = k.shown()
    assert json.dumps(b[: len(a)]) == json.dumps(a)  # what the server has read stays read
    said = k.open({"groups": ["design", "nothing"]})
    assert "design_poster" in said and "no such tools" in said
    c = k.shown()
    assert json.dumps(c[: len(b)]) == json.dumps(b) and "design_poster" in names(c)
    assert len(names(c)) == len(set(names(c)))
    # Opened again, or by a tool's own name.
    assert k.add("design") == [] and "finance_calc" in k.open({"groups": "money"})
    assert k.open({}).startswith("Error")


def test_the_conversation_the_skill_and_the_form_asked_for_count():
    k = tool_groups.kit(FULL, "yes, the second one", used=["outlook_read"])
    assert k.opened == ["mail"]
    k = tool_groups.kit(FULL, "ok", notes="2. Call make_dashboard_report with the figures.")
    assert "make_dashboard_report" in names(k.shown())
    k = tool_groups.kit(FULL, "give me the names", forms=["xlsx"])
    assert "make_spreadsheet" in names(k.shown())
    k = tool_groups.kit(FULL, "tengok ni", attached=True)
    assert "pdf_edit" in names(k.shown())


@pytest.mark.parametrize(
    "text",
    [
        "Tulis memo kepada semua staf. Tulis terus dalam jawapan, jangan buat fail.",
        "Write a memo to all staff, no need for a file.",
        "Draft the notice here please, don't make a PDF or a document. No file please.",
        "Buat surat ringkas, tak payah buat fail",
    ],
)
def test_asked_for_no_file_the_text_is_the_answer(text):
    """P218: "jangan buat fail" was answered with two files."""
    assert deliverable.no_file(text) and deliverable.wanted(text) == []
    for k in (tool_groups.kit(FULL, text), tool_groups.for_task(FULL, text)):
        assert not tool_groups.MAKERS & set(names(k.shown())) and "docx_edit" in names(k.all)


@pytest.mark.parametrize(
    ("text", "forms"),
    [
        ("Write a memo to all staff.", []),
        ("Don't make a PDF, make it in Word", ["docx"]),
        ("Jangan bagi dalam PDF, nak Excel", ["xlsx"]),
        ("Jangan lupa buat PDF", ["pdf"]),
        ("Jangan ubah fail asal, buat salinan dalam Word", ["docx"]),
        ("Make a letter in Word without a file number", ["docx"]),
        ("There is no file in the folder. Make the memo.", []),
    ],
)
def test_other_words_about_files_still_get_one(text, forms):
    assert deliverable.wanted(text) == forms and not deliverable.no_file(text)
    assert "make_document" in names(tool_groups.kit(FULL, text).shown())


def test_an_agent_with_few_tools_sees_them_all():
    few = FULL[:12]
    k = tool_groups.kit(few, "hello")
    assert k.shown() == few


async def test_a_chat_opens_more_tools_when_it_needs_them(client, llm, temporal):
    o = await office(client)
    a = await new_agent(client, o, "Helper", "Operations")
    llm.call("open_tools", groups=["money"]).call("calc", expression="2*21").say("It is 42.")
    r = await client.post(
        f"/api/agents/{a['id']}/chat",
        json={"message": "Please work out the total of these boxes"},
        headers=csrf(client),
    )
    assert r.status_code == 200, r.text
    assert "42" in r.json()["reply"]
    asked = [names(q["tools"]) for q in llm.requests if q.get("tools")]
    assert "open_tools" in asked[0] and "finance_calc" not in asked[0]
    assert asked[1][: len(asked[0])] == asked[0] and "finance_calc" in asked[1]
    assert "browser_open" not in asked[-1]
    # The tools of the message before stay for a short follow-up.
    llm.say("Yes.")
    await client.post(
        f"/api/agents/{a['id']}/chat",
        json={"message": "and is that right?", "session_id": r.json()["session_id"]},
        headers=csrf(client),
    )


async def test_a_person_waits_on_the_own_server_only_when_it_is_quick(client, monkeypatch):
    await office(client)
    asked: list[str] = []
    speed = {"s": 0.0}

    async def fake(base_url, key, model, messages, **kw):
        asked.append(f"{model}:{kw['max_tokens']}")
        if kw["max_tokens"] == 1:
            await asyncio.sleep(speed["s"])
        return client_mod.ChatResult(
            call=client_mod.CallResult(ok=True, latency_ms=1),
            content="ok",
            usage=client_mod.Usage(prompt=2000, completion=1),
        )

    monkeypatch.setattr(gateway.client, "chat", fake)
    async with SessionLocal() as db:
        ws = await db.scalar(select(Workspace.id))
        ps: dict[str, str] = {}
        for i, (name, tier) in enumerate([("Own server", "local"), ("Cloud", "paid")]):
            p = AIProvider(
                workspace_id=ws, name=name, tier=tier, base_url=f"https://p{i}.example.com/v1"
            )
            db.add(p)
            await db.flush()
            store.set_provider_key(p, "test-key-123")
            ps[name] = p.id
        await db.commit()
        await store.ensure_default_groups(db, ws)
        g = await db.scalar(
            select(ModelGroup).where(ModelGroup.workspace_id == ws, ModelGroup.name == "smart")
        )
        g.members = [
            {"provider_id": ps["Own server"], "model_id": "big"},
            {"provider_id": ps["Cloud"], "model_id": "cloud"},
        ]
        await db.commit()

        async def ask(words: int, task: str = "agent.chat") -> str:
            asked.clear()
            msgs = [{"role": "user", "content": "word " * words}]
            r = await gateway.chat(db, ws, "smart", msgs, task=task, max_tokens=50)
            await asyncio.gather(*gateway._PROBES)  # noqa: SLF001
            return r.model

        # Never measured: the next model answers at once, the server is measured beside it.
        assert await ask(9000) == "cloud"
        assert "big:1" in asked and "big:50" not in asked
        # Quick: the next person gets it. A small request never needed the measure.
        assert await ask(9000) == "big"
        # Slow now: the next model again, with no second measure inside five minutes.
        await store.note_reads(ps["Own server"], "big", 280)
        assert await ask(9000) == "cloud" and asked == ["cloud:50"]
        assert await ask(100) == "big"
        # Nobody is waiting on a task: the own server does it, however long it reads.
        assert await ask(9000, "agent.task") == "big"
        # The only one that can answer is always asked.
        g.members = g.members[:1]
        await db.commit()
        assert await ask(9000) == "big"


async def test_a_model_that_stays_slow_is_passed_over_longer(client):
    from agentic.core.valkey import valkey

    async def left() -> int:
        return await valkey().ttl("ai_slow:pr_x:m")

    await store.clear_slow("pr_x", "m")
    rests = []
    for _ in range(5):
        await store.mark_slow("pr_x", "m", 90)
        rests.append(await left())
    assert rests[0] <= 90 < rests[1] <= 360 < rests[2] <= 1440 < rests[3] <= 3600
    assert rests[4] <= 3600
    await store.clear_slow("pr_x", "m")  # a good answer: it starts from the short rest again
    await store.mark_slow("pr_x", "m", 90)
    assert await left() <= 90


@pytest.mark.parametrize(
    "text",
    [
        "Plan my holiday in Bali with hotel prices.",
        "Cadangkan tempat percutian keluarga di Langkawi",
        "Give me a nasi lemak recipe for tonight",
    ],
)
async def test_a_personal_request_waits_for_its_verdict(judge_env, monkeypatch, text):  # noqa: F811
    monkeypatch.setattr(scope_guard, "JUDGE_BUDGET", 0.05)
    monkeypatch.setattr(scope_guard, "PERSONAL_BUDGET", 2.0)
    judge_env["delay"]["s"] = 0.3
    v = await scope_guard.judge(None, judge_env["ws"], judge_env["m"], text)
    assert not v.ok and not v.doubt


async def test_no_verdict_on_a_personal_request_is_said_to_the_agent(judge_env, monkeypatch):  # noqa: F811
    monkeypatch.setattr(scope_guard, "JUDGE_BUDGET", 0.05)
    monkeypatch.setattr(scope_guard, "PERSONAL_BUDGET", 0.05)
    judge_env["delay"]["s"] = 0.3
    v = await scope_guard.judge(
        None, judge_env["ws"], judge_env["m"], "Plan my holiday in Bali with hotel prices."
    )
    assert v.ok and v.doubt
    v = await scope_guard.judge(
        None, judge_env["ws"], judge_env["m"], "What do you think of the new parking spots?"
    )
    assert v.ok and not v.doubt


async def test_whose_work_and_what_is_missing_come_with_the_request(client, llm, temporal):
    o = await office(client)
    st = await as_role(client, "store2@example.com", "staff", branch_id=o["branch"]["id"])
    await st.aclose()
    uid = await _give_post("store2@example.com", "proc_storekeeper")
    a = await new_agent(client, o, "Helper", "Operations")
    async with SessionLocal() as db:
        agent = await db.get(Agent, a["id"])

        async def note(text: str) -> str:
            return await work_fit.note(db, agent, uid, [], text)

        who = await note("Who approves a purchase order for 200 uniforms?")
        assert "On record in Prima" in who and "Procurement" in who.split("On record")[1]
        # Another unit's work is said without being asked; their own is not.
        assert "On record in Prima" in await note("Show me the salary list of all staff")
        assert "On record in Prima" not in await note("Count the store stock for me")
        mail = await note("Email the supplier from my Outlook about the 20 missing boxes")
        assert "first line says so" in mail and "their Outlook now" in mail
        assert "first line says so" not in await note("Count the store stock for me")
        # With a mailbox linked there is nothing to say.
        linked = await work_fit.note(
            db, agent, uid, [TOOLS["outlook_draft"].schema()], "Email the supplier"
        )
        assert "first line says so" not in linked


async def test_the_day_reaches_a_chat_a_task_and_the_api(client, llm, temporal):
    """P217: nothing told the AI the date. It rides on the request and is not stored, so a task
    that goes on tomorrow is told tomorrow's."""
    from agentic.agents import runtime
    from agentic.models import AgentMessage, ChatSession

    from .test_agents import messages, new_task

    o = await office(client)
    a = await new_agent(client, o, "Aina")
    t = await new_task(client, a, "Add the invoices", "Invoices: 1250.50 and 300")
    llm.call("calc", expression="1250.50 + 300").say("RM 1550.50.")
    assert (await runtime.run_task_step(t["id"])).state == "done"
    for sent in llm.requests:
        assert sent["messages"][1]["content"].count("(Today is ") == 1
        assert "Today is" not in sent["messages"][0]["content"]  # the part the model keeps
    assert not any("(Today is " in (m.content or "") for m in await messages(t["id"]))

    me = (await client.get("/api/auth/me")).json()["user"]["id"]
    async with SessionLocal() as db:
        agent = await db.get(Agent, a["id"])
        s = ChatSession(workspace_id=agent.workspace_id, agent_id=agent.id, user_id=me, title="x")
        db.add(s)
        await db.commit()
        llm.requests.clear()
        llm.say("Seven.")
        await runtime.chat_turn(db, agent, s, "How many invoices came in this week?")
        assert llm.requests[-1]["messages"][-1]["content"].count("(Today is ") == 1
        rows = await db.scalars(select(AgentMessage).where(AgentMessage.session_id == s.id))
        assert not any("(Today is " in (m.content or "") for m in rows)
        llm.say("Eight.")
        await runtime.chat_once(db, agent, [{"role": "user", "content": "And last week?"}])
        assert llm.requests[-1]["messages"][-1]["content"].count("(Today is ") == 1

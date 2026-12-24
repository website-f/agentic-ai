"""P181m: agents learn from each other's past tasks (inside the memory walls), scorecard weak
spots become lesson drafts and skill repairs, and the memory map."""

import json
from datetime import UTC, datetime, timedelta

import httpx
from sqlalchemy import select, update

from agentic.brain import drafts, dream, embed, episodes, route, scorecard
from agentic.brain.recall import recall_block
from agentic.core.db import SessionLocal
from agentic.models import (
    Agent,
    AgentMessage,
    AgentScorecard,
    BrainEpisode,
    BrainFact,
    BrainLessonDraft,
    Branch,
    Skill,
    SkillProposal,
    SkillUse,
    Task,
    User,
    Workspace,
)

from .conftest import csrf
from .test_agents import llm, new_agent, office, temporal  # noqa: F401
from .test_brain import put_page

TITLE = "Prepare the monthly payroll summary for Maju"


async def _ws() -> Workspace:
    async with SessionLocal() as db:
        ws = await db.scalar(select(Workspace))
        assert ws is not None
        return ws


async def _branch(name: str, isolated: bool) -> str:
    ws = await _ws()
    async with SessionLocal() as db:
        b = Branch(workspace_id=ws.id, name=name, slug=name.lower().replace(" ", "-"))
        b.isolated = isolated
        db.add(b)
        await db.commit()
        return b.id


async def _task(agent_id: str, title: str, branch_id: str | None) -> str:
    ws = await _ws()
    async with SessionLocal() as db:
        t = Task(
            workspace_id=ws.id,
            branch_id=branch_id,
            title=title,
            created_by="system",
            assignee_agent_id=agent_id,
            status="done",
        )
        db.add(t)
        await db.commit()
        return t.id


async def _episode(agent_id: str, branch_id: str | None, title: str = TITLE, **kw) -> BrainEpisode:
    ws = await _ws()
    task_id = await _task(agent_id, title, branch_id)
    now = kw.pop("created_at", datetime.now(UTC) - timedelta(hours=1))
    async with SessionLocal() as db:
        ep = BrainEpisode(
            workspace_id=ws.id,
            branch_id=branch_id,
            agent_id=agent_id,
            task_id=task_id,
            title=title,
            goal="",
            steps=kw.pop("steps", ["read_file", "calc"]),
            tools=kw.pop("tools", [["read_file", 1, 0], ["calc", 1, 0]]),
            outcome=kw.pop("outcome", "done"),
            verdict=kw.pop("verdict", "accepted"),
            embedding=await embed.embed_one(title),
            created_at=now,
            updated_at=now,
            **kw,
        )
        db.add(ep)
        await db.commit()
        return ep


async def _set(agent_id: str, **values) -> None:
    async with SessionLocal() as db:
        await db.execute(update(Agent).where(Agent.id == agent_id).values(**values))
        await db.commit()


async def _search(agent_id: str, query: str = TITLE) -> list[tuple[BrainEpisode, object]]:
    async with SessionLocal() as db:
        a = await db.get(Agent, agent_id)
        return await episodes.search(db, a, query, await embed.embed_one(query), 3, shared=True)


# ---------------------------------------------------------------- shared past tasks


async def test_agents_learn_from_each_others_past_tasks_inside_the_walls(
    client: httpx.AsyncClient, llm
):
    o = await office(client)
    home = o["branch"]["id"]
    other = await _branch("Klang Sdn Bhd", isolated=False)
    walled = await _branch("Rahsia Sdn Bhd", isolated=True)
    names = ["Aina", "Badrul", "Chen", "Dina", "Dian", "Eli", "Faiz", "Gina"]
    ag = {n: (await new_agent(client, o, n))["id"] for n in names}
    async with SessionLocal() as db:
        owner = await db.scalar(select(User))
        assert owner is not None
    await _set(ag["Chen"], branch_id=other)
    await _set(ag["Dina"], branch_id=walled)
    await _set(ag["Dian"], branch_id=walled)
    await _set(ag["Eli"], private=True, owner_user_id=owner.id)  # a private assistant
    await _set(ag["Faiz"], owner_user_id=owner.id)  # a person's own AI
    await _set(ag["Gina"], owner_user_id=owner.id, is_twin=True)  # a person's twin

    mine = await _episode(ag["Aina"], home)
    badrul = await _episode(ag["Badrul"], home, sent_backs=1, note="sent back: use the new rates")
    chen = await _episode(ag["Chen"], other)
    badrul_walled = await _episode(ag["Badrul"], walled)  # work for the isolated company
    dian = await _episode(ag["Dian"], walled)
    private = [
        await _episode(ag["Eli"], home),
        await _episode(ag["Faiz"], home),
        await _episode(ag["Gina"], home),
    ]
    never = {badrul_walled.id, dian.id, *(e.id for e in private)}

    got = await _search(ag["Aina"])
    ids = [e.id for e, _ in got]
    assert ids[0] == mine.id  # its own first
    shared = [(e, h) for e, h in got if h.meta.get("shared")]
    assert {e.id for e, _ in shared} == {badrul.id, chen.id}
    assert not never & set(ids)
    own_score = got[0][1].score
    assert all(h.score < own_score for _, h in shared)  # ranked below its own
    assert {h.meta["agent_name"] for _, h in shared} == {"Badrul", "Chen"}
    line = episodes.line(badrul, "Asia/Kuala_Lumpur", episodes.by_of(shared[0][1]))
    assert "done by" in line

    # An isolated company's agent learns only from its own company, and gives nothing out.
    walled_got = await _search(ag["Dina"])
    assert {e.id for e, h in walled_got if h.meta.get("shared")} == {dian.id}

    # A private assistant gets nobody's past tasks.
    assert not [h for _, h in await _search(ag["Eli"]) if h.meta.get("shared")]
    # A person's own AI may learn from team agents' work, never from another person's.
    faiz = {e.agent_id for e, h in await _search(ag["Faiz"]) if h.meta.get("shared")}
    assert faiz and faiz <= {ag["Aina"], ag["Badrul"], ag["Chen"]}

    # In the prompt: the agent's own past task first, then a colleague's, labelled.
    async with SessionLocal() as db:
        a = await db.get(Agent, ag["Aina"])
        block, _, _ = await recall_block(db, a, TITLE, "Asia/Kuala_Lumpur", mode="task")
    assert "Past tasks like this one" in block
    assert block.index(f"[{mine.id}]") < block.index("done by")

    # Switched off: only its own.
    r = await client.put(
        "/api/brain/memory-settings", json={"shared_episodes": False}, headers=csrf(client)
    )
    assert r.json()["shared_episodes"] is False and r.json()["episodes"] is True
    async with SessionLocal() as db:
        a = await db.get(Agent, ag["Aina"])
        block, _, _ = await recall_block(db, a, TITLE, "Asia/Kuala_Lumpur", mode="task")
    assert f"[{mine.id}]" in block and "done by" not in block


async def test_shared_episode_needs_a_match_by_meaning(client: httpx.AsyncClient, llm):
    o = await office(client)
    a = (await new_agent(client, o, "Aina"))["id"]
    b = (await new_agent(client, o, "Badrul"))["id"]
    await _episode(b, o["branch"]["id"], title="Renew the fire extinguisher contract")
    got = await _search(a, "Prepare the payroll for the contract staff")
    assert not [h for _, h in got if h.meta.get("shared")]


def test_router_sends_like_last_month_to_past_tasks():
    for q in (
        "Prepare the sales report like last month",
        "Do the stock count as usual",
        "Sediakan laporan jualan macam bulan lepas",
        "Buat macam biasa",
    ):
        assert route.by_rules(q)[0] == route.PAST, q
    assert route.by_rules("Draft a letter to Maju")[0] == route.WRITE


# ---------------------------------------------------------------- lesson drafts


async def with_fast(client: httpx.AsyncClient) -> dict:
    o = await office(client)
    r = await client.put(
        "/api/ai/groups/fast",
        json={"members": [{"provider_id": o["provider"]["id"], "model_id": "m1"}]},
        headers=csrf(client),
    )
    assert r.status_code == 200, r.text
    return o


async def _weak_agent(client: httpx.AsyncClient, o: dict, name: str = "Aina") -> dict:
    """An agent whose last week went badly: quotations sent back for the wrong price list,
    one failed, a skill that keeps ending badly and a tool that errors."""
    agent = await new_agent(client, o, name)
    ws = await _ws()
    eps = []
    for i in range(5):
        eps.append(
            await _episode(
                agent["id"],
                o["branch"]["id"],
                title=f"Quotation {i} for Maju",
                steps=["calc", "make_xlsx"],
                tools=[["calc", 3, 1 if i < 2 else 0], ["make_xlsx", 1, 0]],
                outcome="failed" if i == 4 else "done",
                verdict="failed" if i == 4 else "accepted",
                sent_backs=1 if i < 3 else 0,
                tool_errors=1 if i < 2 else 0,
                note="sent back: use the 2026 price list" if i < 3 else "failed: no prices",
            )
        )
    async with SessionLocal() as db:
        skill = Skill(
            workspace_id=ws.id,
            name=f"make-quotation-{name.lower()}",
            description="Make a quotation",
            body="## Steps\n1. Price it.",
            created_by="system",
        )
        db.add(skill)
        await db.flush()
        now = datetime.now(UTC) - timedelta(hours=1)
        outcomes = ("sent_back", "sent_back", "sent_back", "accepted", "failed")
        for e, outcome in zip(eps, outcomes, strict=True):
            db.add(
                SkillUse(
                    workspace_id=ws.id,
                    skill_id=skill.id,
                    version=1,
                    agent_id=agent["id"],
                    task_id=e.task_id,
                    outcome=outcome,
                    created_at=now,
                )
            )
        db.add(
            AgentMessage(
                workspace_id=ws.id,
                agent_id=agent["id"],
                task_id=eps[0].task_id,
                role="tool",
                name="calc",
                content="Error: division by zero in the discount column",
                created_at=now,
            )
        )
        await db.commit()
        ws_row = await db.get(Workspace, ws.id)
        await scorecard.write(db, ws_row, dream.local_day(ws_row))
    return {**agent, "skill_id": skill.id, "episodes": [e.id for e in eps]}


def draft_reply(*texts: str, pitfalls: list[str] | None = None) -> str:
    return json.dumps(
        {
            "lessons": [{"text": t, "when": "", "do": t, "cases": []} for t in texts],
            "pitfalls": pitfalls or [],
        }
    )


async def _run_drafts() -> list[dict]:
    async with SessionLocal() as db:
        ws = await db.scalar(select(Workspace))
        return await drafts.run(db, ws, dream.local_day(ws))


async def test_scorecard_weak_spots_become_lesson_drafts_and_a_skill_repair(
    client: httpx.AsyncClient, llm
):
    o = await with_fast(client)
    agent = await _weak_agent(client, o)
    async with SessionLocal() as db:
        db.add(
            BrainFact(
                workspace_id=(await _ws()).id,
                text="Always use the 2026 price list for quotations.",
                source_kind="lesson",
                source_label="lesson taught by Fitri",
                created_by="system",
                confidence=0.95,
                valid_from=datetime.now(UTC),
                created_at=datetime.now(UTC),
                meta={"topic": "general", "agent_id": agent["id"]},
            )
        )
        await db.commit()
    llm.say(
        draft_reply(
            "Always use the 2026 price list for quotations.",  # already a lesson: dropped
            "Check the customer's discount tier before pricing a quotation.",
            pitfalls=["Price from the 2026 list, never the 2025 one."],
        )
    )
    changes = await _run_drafts()
    kinds = {c["kind"] for c in changes}
    assert kinds == {"lesson_draft", "skill"}
    asked = llm.requests[-1]["messages"][1]["content"]
    assert "use the 2026 price list" in asked  # the person's real feedback
    assert "division by zero" in asked  # the real tool error
    assert "SKILL: make-quotation-aina" in asked
    async with SessionLocal() as db:
        rows = (await db.scalars(select(BrainLessonDraft))).all()
        assert [d.text for d in rows] == [
            "Check the customer's discount tier before pricing a quotation."
        ]
        d = rows[0]
        assert d.status == "pending" and d.agent_id == agent["id"] and not d.private
        assert d.branch_id == o["branch"]["id"] and len(d.task_ids) >= 3
        assert set(agent["episodes"][:3]) <= set(d.episode_ids)
        assert any("2026 price list" in x for x in d.evidence)
        p = await db.scalar(select(SkillProposal).where(SkillProposal.proposed_by == "scorecard"))
        assert p is not None and p.status == "pending" and p.kind == "patch"
        assert "## Pitfalls" in p.body and "Price from the 2026 list" in p.body

    # The next night: the same evidence is spent and the repair waits, so nothing is asked.
    asked_before = len(llm.requests)
    assert await _run_drafts() == []
    assert len(llm.requests) == asked_before

    # People review the drafts on the Lessons page.
    listed = (await client.get("/api/lessons/drafts")).json()
    assert listed["pending"] == 1 and listed["can_decide"] is True
    item = listed["items"][0]
    assert item["agent_name"] == "Aina" and item["tasks"] >= 3 and item["evidence"]
    r = await client.post(
        f"/api/lessons/drafts/{item['id']}/approve",
        json={"text": "Check the customer's discount tier before you price a quotation."},
        headers=csrf(client),
    )
    assert r.status_code == 200, r.text
    lesson = r.json()["lesson"]
    assert lesson["via"] == "scorecard" and lesson["text"].endswith("price a quotation.")
    assert r.json()["draft"]["status"] == "approved"
    texts = [x["text"] for x in (await client.get("/api/lessons")).json()["items"]]
    assert "Check the customer's discount tier before you price a quotation." in texts
    again = await client.post(
        f"/api/lessons/drafts/{item['id']}/approve", json={}, headers=csrf(client)
    )
    assert again.status_code == 409

    # A rejected point is kept so it is not drafted again.
    async with SessionLocal() as db:
        extra = BrainLessonDraft(
            workspace_id=(await _ws()).id,
            agent_id=agent["id"],
            branch_id=o["branch"]["id"],
            area="send_backs",
            topic="general",
            text="Send every quotation to the director first.",
            fields={},
            embedding=await embed.embed_one("Send every quotation to the director first."),
            day=datetime.now(UTC).date(),
            created_at=datetime.now(UTC),
        )
        db.add(extra)
        await db.commit()
    r = await client.post(
        f"/api/lessons/drafts/{extra.id}/reject",
        json={"note": "Not our rule"},
        headers=csrf(client),
    )
    assert r.status_code == 200 and r.json()["status"] == "rejected"
    async with SessionLocal() as db:
        a = await db.get(Agent, agent["id"])
        text = "Send every quotation to the director first."
        assert await drafts._duplicate(db, a, text, await embed.embed_one(text)) is not None
    assert (await client.get("/api/lessons/drafts")).json()["pending"] == 0


async def test_lesson_drafts_switch_walls_and_autopilot(client: httpx.AsyncClient, llm):
    o = await with_fast(client)
    await _weak_agent(client, o, "Aina")
    # Switched off: nothing drafted, nothing asked.
    await client.put(
        "/api/brain/memory-settings", json={"lesson_drafts": False}, headers=csrf(client)
    )
    asked = len(llm.requests)
    assert await _run_drafts() == []
    assert len(llm.requests) == asked
    await client.put(
        "/api/brain/memory-settings", json={"lesson_drafts": True}, headers=csrf(client)
    )

    # A private assistant's work is never drafted into lessons (nor shown for review).
    async with SessionLocal() as db:
        await db.execute(update(Agent).values(private=True))
        await db.commit()
    assert await _run_drafts() == []
    assert len(llm.requests) == asked
    async with SessionLocal() as db:
        await db.execute(update(Agent).values(private=False))
        ws = await db.scalar(select(Workspace))
        ws.settings = {**(ws.settings or {}), "skill_learning": {"mode": "auto"}}
        await db.commit()

    # In the "auto" learning mode a draft grounded in several tasks goes live by itself.
    llm.say(draft_reply("Confirm the delivery address before sending a quotation."))
    changes = await _run_drafts()
    drafted = next(c for c in changes if c["kind"] == "lesson_draft")
    assert drafted["auto"] == 1
    async with SessionLocal() as db:
        d = await db.scalar(select(BrainLessonDraft))
        assert d.status == "approved" and d.decided_by == "system:autopilot"
        f = await db.get(BrainFact, d.fact_id)
        assert f is not None and f.source_kind == "lesson" and f.valid_to is None
        assert "learning autopilot" in f.source_label

    diary = dream.diary(await _ws(), datetime.now(UTC).date(), changes, {})
    assert "Lessons drafted from work that went wrong" in diary


async def test_a_persons_own_ai_keeps_its_drafted_lessons(client: httpx.AsyncClient, llm):
    o = await with_fast(client)
    agent = await _weak_agent(client, o, "Aina")
    async with SessionLocal() as db:
        owner = await db.scalar(select(User))
    await _set(agent["id"], owner_user_id=owner.id)
    llm.say(draft_reply("Ask which branch the quotation is for before pricing it."))
    await _run_drafts()
    async with SessionLocal() as db:
        d = await db.scalar(select(BrainLessonDraft))
        assert d.private and d.branch_id is None
        f = await drafts.approve(db, d, f"user:{owner.id}")
        assert f.agent_id == agent["id"] and f.branch_id is None  # stays with that AI


async def test_what_a_person_told_their_own_ai_twice_is_its_lesson(client: httpx.AsyncClient, llm):
    o = await with_fast(client)
    agent = await _weak_agent(client, o, "Aina")
    async with SessionLocal() as db:
        owner = await db.scalar(select(User))
    await _set(agent["id"], owner_user_id=owner.id)
    told, once = "Use the 2026 price list for every quotation.", "Ask for the delivery date first."
    reply = json.loads(draft_reply(told, once))
    reply["lessons"][0]["cases"] = agent["episodes"][:2]
    reply["lessons"][1]["cases"] = agent["episodes"][:1]
    llm.say(json.dumps(reply))
    changes = await _run_drafts()
    assert next(c for c in changes if c["kind"] == "lesson_draft")["auto"] == 1
    async with SessionLocal() as db:
        got = {d.text: d for d in (await db.scalars(select(BrainLessonDraft))).all()}
        assert got[told].status == "approved" and got[once].status == "pending"
        f = await db.get(BrainFact, got[told].fact_id)
        assert f.agent_id == agent["id"] and f.branch_id is None  # nobody else's


async def test_the_ai_service_being_down_teaches_an_agent_nothing(client: httpx.AsyncClient, llm):
    o = await with_fast(client)
    agent = await new_agent(client, o, "Aina")
    for why in (
        "No model in the Smart group could answer. (busy)",
        "Stopped: Your AI allowance for today is used up.",
        "Stopped by Fitri.",
    ):
        await _episode(
            agent["id"],
            o["branch"]["id"],
            title="Quotation",
            outcome="failed",
            verdict="failed",
            note=f"failed: {why}",
        )
    async with SessionLocal() as db:
        ws = await db.scalar(select(Workspace))
        await scorecard.write(db, ws, dream.local_day(ws))
        card = await db.scalar(select(AgentScorecard))
        assert [f["area"] for f in card.focus] == ["failures"]  # people still see it
    asked = len(llm.requests)
    assert await _run_drafts() == [] and len(llm.requests) == asked


# ---------------------------------------------------------------- the memory map


async def test_memory_map_nodes_edges_search_and_expand(client: httpx.AsyncClient, llm):
    await office(client)
    await put_page(client, "wiki/entities/maju-trading.md", "# Maju Trading\nPackaging supplier.")
    await put_page(client, "wiki/entities/klang-logistics.md", "# Klang Logistics\nCourier.")
    await put_page(
        client, "wiki/topics/delivery.md", "# Delivery\nMaju Trading delivers Thursdays."
    )
    await put_page(client, "wiki/topics/claims.md", "# Claims\nKlang Logistics collects forms.")
    await put_page(
        client,
        "wiki/topics/returns.md",
        "# Returns\nMaju Trading takes returns through Klang Logistics. See [[delivery]].",
    )
    await put_page(client, "wiki/topics/lunch.md", "# Lunch\nNo entity here. See [[claims]].")
    await put_page(client, "wiki/topics/pricing.md", "# Pricing\nMaju Trading quotes in RM.")

    full = (await client.get("/api/brain/entity-graph")).json()
    by = {n["path"]: n for n in full["nodes"]}
    assert by["wiki/entities/maju-trading.md"]["kind"] == "entity"
    assert by["wiki/topics/delivery.md"]["kind"] == "wiki"
    assert "wiki/topics/lunch.md" not in by  # its only link is between two non-entities
    pairs = {(e["source"], e["target"]) for e in full["edges"]}
    assert ("wiki/topics/delivery.md", "wiki/entities/maju-trading.md") in pairs
    assert ("wiki/topics/returns.md", "wiki/topics/delivery.md") not in pairs
    assert all(e["auto"] for e in full["edges"])  # named, not written as [[links]]
    assert full["total"] == len(full["nodes"]) and not full["truncated"]

    small = (await client.get("/api/brain/entity-graph", params={"limit": 5})).json()
    assert len(small["nodes"]) == 5 and small["truncated"]
    assert [n["kind"] for n in small["nodes"][:2]] == ["entity", "entity"]  # entities first

    found = (await client.get("/api/brain/entity-graph", params={"q": "klang"})).json()
    paths = [n["path"] for n in found["nodes"]]
    assert paths[0] == "wiki/entities/klang-logistics.md"
    assert {"wiki/topics/claims.md", "wiki/topics/returns.md"} <= set(paths)
    assert "wiki/topics/delivery.md" not in paths

    around = (
        await client.get(
            "/api/brain/entity-graph", params={"around": "wiki/entities/maju-trading.md"}
        )
    ).json()
    assert {n["path"] for n in around["nodes"]} == {
        "wiki/entities/maju-trading.md",
        "wiki/topics/delivery.md",
        "wiki/topics/returns.md",
        "wiki/topics/pricing.md",
    }
    assert any(n["more"] for n in around["nodes"])  # returns also links Klang, not shown
    none = await client.get("/api/brain/entity-graph", params={"around": "wiki/nowhere.md"})
    assert none.json()["nodes"] == []

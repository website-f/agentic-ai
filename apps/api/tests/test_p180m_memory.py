"""P180m: memory router, recall feedback, episodes, knowledge graph, agent scorecards."""

import time
from datetime import UTC, datetime, timedelta

import httpx
from sqlalchemy import select, update

from agentic.agents import runtime
from agentic.brain import dream, embed, episodes, feedback, graph, route, scorecard
from agentic.brain.recall import recall_block
from agentic.core.db import SessionLocal
from agentic.models import (
    Agent,
    AgentMessage,
    AgentScorecard,
    BrainEpisode,
    BrainFact,
    BrainItemUsage,
    BrainLink,
    BrainPage,
    BrainRecallLog,
    Skill,
    SkillUse,
    Task,
    Workspace,
)
from agentic.skills import optimize, reflect
from agentic.workflows.brain_activities import _p180m_after_task, brain_learn_chat

from .conftest import csrf
from .test_agents import llm, new_agent, new_task, office, temporal  # noqa: F401
from .test_brain import put_page, tool


async def _ws() -> Workspace:
    async with SessionLocal() as db:
        ws = await db.scalar(select(Workspace))
        assert ws is not None
        return ws


async def add_fact(c: httpx.AsyncClient, text: str, **extra) -> dict:
    r = await c.post("/api/brain/facts", json={"text": text, **extra}, headers=csrf(c))
    assert r.status_code == 201, r.text
    return r.json()


# ---------------------------------------------------------------- the router


async def test_router_picks_layers_from_intent():
    r = await route.decide("hi", "chat")
    assert r.intent == route.SMALLTALK and r.empty and not r.lessons
    assert (await route.decide("hi", "task")).intent == route.GENERAL  # a task is work

    lookup = await route.decide("Who is the contact person at Maju Trading?", "chat")
    assert lookup.intent == route.LOOKUP and lookup.facts == 8 and lookup.episodes == 0

    howto = await route.decide("Macam mana nak buat tuntutan perjalanan?", "chat")
    assert howto.intent == route.HOWTO and howto.pages == 4 and howto.episodes == 2

    data = await route.decide("How many staff were absent this week?", "chat", prima=True)
    assert data.intent == route.DATA and data.prima_hint
    assert not (await route.decide("How many staff were absent?", "chat")).prima_hint

    past = await route.decide("Do it the same as last time for the audit pack", "task")
    assert past.intent == route.PAST and past.history == 3 and past.episodes == 4
    assert "rule:past" in past.why

    # Switched off: the fixed P3 budgets, and episodes follow their own switch.
    off = await route.decide("Who is the contact?", "task", switches={"router": False})
    assert (off.intent, off.facts, off.pages, off.episodes, off.max_chars) == (
        route.GENERAL,
        6,
        3,
        3,
        0,
    )
    assert off.why == ("router off",)
    no_eps = await route.decide("Prepare the payroll", "task", switches={"episodes": False})
    assert no_eps.episodes == 0


async def test_router_is_deterministic_and_cheap():
    q = "Draft a reply to Maju Trading about the late delivery"
    vec = await embed.embed_one(q)
    first = await route.decide(q, "chat", qvec=vec)
    t0 = time.perf_counter()
    for _ in range(200):
        assert await route.decide(q, "chat", qvec=vec) == first
    assert (time.perf_counter() - t0) / 200 < 0.05  # well under 50 ms a decision
    assert first.intent == route.WRITE

    trimmed = route.fit([("A:", ["x" * 50, "y" * 50]), ("B:", ["z" * 20])], 90)
    assert trimmed == [("A:", ["x" * 50]), ("B:", ["z" * 20])]
    assert route.fit([("A:", ["x"])], 0) == [("A:", ["x"])]


# ---------------------------------------------------------------- was it used?


def test_usage_rules():
    ev = feedback.Evidence(
        ["Maju Trading pays on net-30 terms; the invoice of 3 Oct is due on 2 Nov."],
        {"calc", "read_file"},
        {'{"path": "wiki/topics/payment-terms.md"}'},
    )
    fact = {"kind": "fact", "id": "fa_1", "text": "Maju Trading invoices are paid on net-30 terms."}
    other = {"kind": "fact", "id": "fa_2", "text": "The office closes at 6pm on Fridays."}
    page = {
        "kind": "page",
        "id": "pg_1",
        "text": "Payment terms",
        "path": "wiki/topics/payment-terms.md",
    }
    ep_same = {"kind": "episode", "id": "ep_1", "text": "x", "steps": ["read_file", "calc"]}
    ep_other = {"kind": "episode", "id": "ep_2", "text": "x", "steps": ["web_search", "web_fetch"]}
    assert feedback.was_used(fact, ev) and not feedback.was_used(other, ev)
    assert feedback.was_used(page, ev)  # opened with read_page
    assert feedback.was_used(ep_same, ev) and not feedback.was_used(ep_other, ev)
    assert feedback.was_used(
        {"kind": "fact", "id": "fa_9", "text": "zz"},
        feedback.Evidence(["As fa_9 says"], set(), set()),
    )

    now = datetime.now(UTC)
    used = BrainItemUsage(recalls=10.0, uses=9.0, updated_at=now)
    ignored = BrainItemUsage(recalls=10.0, uses=0.0, updated_at=now)
    assert feedback.multiplier(None) == 1.0
    assert 1.05 < feedback.multiplier(used) <= feedback.HIGH
    assert feedback.LOW <= feedback.multiplier(ignored) < 0.9
    # Old evidence fades: the same record two half-lives ago moves back toward neutral.
    old = BrainItemUsage(recalls=10.0, uses=0.0, updated_at=now - timedelta(days=60))
    assert feedback.multiplier(ignored) < feedback.multiplier(old) < 1.0


# ---------------------------------------------------------------- task: route, log, feedback


async def test_task_recall_is_logged_and_feedback_settles(client: httpx.AsyncClient, llm, temporal):
    o = await office(client)
    agent = await new_agent(client, o, "Aina")
    paid = await add_fact(client, "Maju Trading invoices are paid on net-30 terms.")
    addr = await add_fact(client, "Maju Trading invoices go to the Klang finance office.")
    task = await new_task(client, agent, "When is the Maju Trading invoice paid?", "Dated 3 Oct.")
    llm.say("Maju Trading invoices are paid on net-30 terms, so by 2 Nov.")
    r = await runtime.run_task_step(task["id"])
    assert r.state == "done"
    await runtime.finish(task["id"], "done", "Paid by 2 Nov (net-30).")

    async with SessionLocal() as db:
        log = await db.scalar(select(BrainRecallLog).where(BrainRecallLog.task_id == task["id"]))
        assert log is not None and log.mode == "task" and log.settled_at is None
        assert {i["id"] for i in log.items if i["kind"] == "fact"} >= {paid["id"], addr["id"]}
        log_id = log.id
    detail = (await client.get(f"/api/tasks/{task['id']}")).json()
    mem = next(e for e in detail["events"] if e["kind"] == "memory")
    assert mem["data"]["intent"] and mem["data"]["recall_log"] == log_id

    await _p180m_after_task(task["id"])
    async with SessionLocal() as db:
        log = await db.get(BrainRecallLog, log_id)
        assert log is not None and log.settled_at is not None
        assert f"fact:{paid['id']}" in log.used and f"fact:{addr['id']}" not in log.used
        u_paid = await db.get(BrainItemUsage, (log.workspace_id, "fact", paid["id"]))
        u_addr = await db.get(BrainItemUsage, (log.workspace_id, "fact", addr["id"]))
        assert u_paid.used_total == 1 and u_addr.used_total == 0
        assert feedback.multiplier(u_paid) > feedback.multiplier(u_addr)
        ep = await db.scalar(select(BrainEpisode).where(BrainEpisode.task_id == task["id"]))
        assert ep is not None and ep.outcome == "review" and ep.verdict is None
        assert ep.agent_id == agent["id"] and ep.embedding is not None

    # The person accepts: the episode hears it.
    await client.post(f"/api/tasks/{task['id']}/accept", json={}, headers=csrf(client))
    async with SessionLocal() as db:
        ep = await db.scalar(select(BrainEpisode).where(BrainEpisode.task_id == task["id"]))
        assert ep.verdict == "accepted"

    logs = (await client.get("/api/brain/recall-log", params={"task_id": task["id"]})).json()
    assert logs[0]["used"] == [f"fact:{paid['id']}"] and logs[0]["route"]["mode"] == "task"
    summary = (await client.get("/api/brain/feedback")).json()
    assert summary["used"] >= 1 and summary["items"] >= 2


async def test_feedback_reranks_recall(client: httpx.AsyncClient, llm):
    o = await office(client)
    agent = await new_agent(client, o, "Aina")
    a = await add_fact(client, "Payroll for Maju staff closes on the 20th.")
    b = await add_fact(client, "Payroll for Maju staff is paid by bank transfer.")
    async with SessionLocal() as db:
        ag = await db.get(Agent, agent["id"])
        ws = await db.get(Workspace, ag.workspace_id)
        base = (await recall_block(db, ag, "Maju staff payroll", ws.timezone))[0]
        now = datetime.now(UTC)
        first, second = (a, b) if base.index(a["text"]) < base.index(b["text"]) else (b, a)
        # The one shown first was never used in 10 recalls; the other nearly always.
        db.add_all(
            [
                BrainItemUsage(
                    workspace_id=ws.id,
                    kind="fact",
                    item_id=first["id"],
                    recalls=10.0,
                    uses=0.0,
                    recalled_total=10,
                    used_total=0,
                    updated_at=now,
                ),
                BrainItemUsage(
                    workspace_id=ws.id,
                    kind="fact",
                    item_id=second["id"],
                    recalls=10.0,
                    uses=10.0,
                    recalled_total=10,
                    used_total=10,
                    updated_at=now,
                ),
            ]
        )
        await db.commit()
        again = (await recall_block(db, ag, "Maju staff payroll", ws.timezone))[0]
    assert again.index(second["text"]) < again.index(first["text"])


async def test_recall_block_is_deterministic_for_answer_reuse(client: httpx.AsyncClient, llm):
    o = await office(client)
    agent = await new_agent(client, o, "Aina")
    await add_fact(client, "Payroll is processed on the 25th of every month.")
    async with SessionLocal() as db:
        ag = await db.get(Agent, agent["id"])
        ws = await db.get(Workspace, ag.workspace_id)
        one = await recall_block(db, ag, "When do we run payroll?", ws.timezone)
        two = await recall_block(db, ag, "When do we run payroll?", ws.timezone)
    assert one == two and "25th" in one[0]
    preview = await client.post(
        "/api/brain/route-preview",
        json={"text": "When do we run payroll?", "mode": "chat"},
        headers=csrf(client),
    )
    assert preview.status_code == 200 and preview.json()["facts"] >= 4


async def test_chat_turn_feedback_settles_in_the_learning_activity(
    client: httpx.AsyncClient, llm, temporal
):
    o = await office(client)
    agent = await new_agent(client, o, "Aina")
    fact = await add_fact(client, "Payroll is processed on the 25th of every month.")
    llm.say("Payroll is processed on the 25th of every month.")
    r = (
        await client.post(
            f"/api/agents/{agent['id']}/chat",
            json={"message": "When is payroll?"},
            headers=csrf(client),
        )
    ).json()
    async with SessionLocal() as db:
        reply_id = await db.scalar(
            select(AgentMessage.id)
            .where(AgentMessage.session_id == r["session_id"], AgentMessage.role == "assistant")
            .order_by(AgentMessage.id.desc())
        )
    await brain_learn_chat(reply_id)
    async with SessionLocal() as db:
        log = await db.scalar(
            select(BrainRecallLog).where(BrainRecallLog.session_id == r["session_id"])
        )
        assert log is not None and log.mode == "chat" and log.settled_at is not None
        assert log.used == [f"fact:{fact['id']}"]


# ---------------------------------------------------------------- episodes


def kickoff_of(llm, title: str) -> str:
    """The first message of the task with this title, as the model was sent it."""
    for req in llm.requests:
        msgs = req["messages"]
        if len(msgs) > 1 and str(msgs[1].get("content") or "").startswith(f"Task: {title}"):
            return msgs[1]["content"]
    raise AssertionError(f"no request for {title}")


async def test_episode_recalled_for_a_similar_task(client: httpx.AsyncClient, llm, temporal):
    o = await office(client)
    agent = await new_agent(client, o, "Aina")
    first = await new_task(client, agent, "Prepare the monthly payroll summary for Maju")
    llm.call("calc", expression="2 + 2").say("Payroll summary done.")
    assert (await runtime.run_task_step(first["id"])).state == "done"
    await runtime.finish(first["id"], "done", "Payroll summary done.")
    await _p180m_after_task(first["id"])
    await client.post(f"/api/tasks/{first['id']}/accept", json={}, headers=csrf(client))

    second = await new_task(client, agent, "Prepare the monthly payroll summary for Klang")
    llm.say("Done.")
    assert (await runtime.run_task_step(second["id"])).state == "done"
    kickoff = kickoff_of(llm, "Prepare the monthly payroll summary for Klang")
    assert "Past tasks like this one" in kickoff
    assert "Prepare the monthly payroll summary for Maju" in kickoff
    assert "accepted first time" in kickoff and "calc" in kickoff
    detail = (await client.get(f"/api/tasks/{second['id']}")).json()
    mem = next(e for e in detail["events"] if e["kind"] == "memory")
    assert mem["data"]["episodes"] == 1 and "1 past task" in mem["text"]

    found = await tool(
        agent["id"], "recall", query="monthly payroll summary", include_past_conversations=True
    )
    assert "Past tasks:" in found and "Prepare the monthly payroll summary for Maju" in found

    listed = (await client.get("/api/brain/episodes", params={"agent_id": agent["id"]})).json()
    assert listed[0]["title"] == "Prepare the monthly payroll summary for Maju"
    assert listed[0]["steps"] == ["calc"] and listed[0]["tools"] == [["calc", 1, 0]]

    # Switched off: no episodes recalled, none written.
    await client.put("/api/brain/memory-settings", json={"episodes": False}, headers=csrf(client))
    third = await new_task(client, agent, "Prepare the monthly payroll summary for Ipoh")
    llm.say("Done.")
    await runtime.run_task_step(third["id"])
    assert "Past tasks like this one" not in kickoff_of(
        llm, "Prepare the monthly payroll summary for Ipoh"
    )
    await runtime.finish(third["id"], "done", "Done.")
    await _p180m_after_task(third["id"])
    async with SessionLocal() as db:
        assert (
            await db.scalar(select(BrainEpisode).where(BrainEpisode.task_id == third["id"])) is None
        )


async def test_repeated_success_is_a_pattern_for_reflection(client: httpx.AsyncClient, llm):
    o = await office(client)
    agent = await new_agent(client, o, "Aina")
    tasks = [
        await new_task(client, agent, "Send the weekly stock report to Maju") for _ in range(3)
    ]
    async with SessionLocal() as db:
        vec = await embed.embed_one("Send the weekly stock report to Maju")
        now = datetime.now(UTC)
        for i, t in enumerate(tasks):
            db.add(
                BrainEpisode(
                    workspace_id=(await _ws()).id,
                    agent_id=agent["id"],
                    task_id=t["id"],
                    title="Send the weekly stock report to Maju",
                    goal="",
                    steps=["read_file", "make_xlsx", "send_mail"],
                    tools=[["read_file", 1, 0], ["make_xlsx", 1, 0], ["send_mail", 1, 0]],
                    outcome="done",
                    verdict="accepted",
                    embedding=vec,
                    created_at=now + timedelta(minutes=i),
                    updated_at=now,
                )
            )
        await db.commit()
        task = await db.get(Task, tasks[-1]["id"])
        why = await episodes.pattern(db, task)
    assert why is not None and "accepted 3 times" in why
    assert reflect._trigger(task, [], 0, pattern=why) == why
    assert reflect._trigger(task, [], 0) is None


# ---------------------------------------------------------------- the dream demotes


async def test_dream_demotes_recalled_but_unused_fact(client: httpx.AsyncClient, llm):
    await office(client)
    noise = await add_fact(client, "The pantry kettle was replaced in March.")
    taught = await add_fact(client, "Always copy finance on supplier emails.")
    async with SessionLocal() as db:
        ws = await db.scalar(select(Workspace))
        await db.execute(
            update(BrainFact).where(BrainFact.id == taught["id"]).values(source_kind="lesson")
        )
        now = datetime.now(UTC)
        for fid in (noise["id"], taught["id"]):
            db.add(
                BrainItemUsage(
                    workspace_id=ws.id,
                    kind="fact",
                    item_id=fid,
                    recalls=9.0,
                    uses=0.0,
                    recalled_total=9,
                    used_total=0,
                    updated_at=now,
                )
            )
        await db.commit()
        d = await dream.run_dream(db, ws)
    assert d.status == "done", d.error
    demoted = [c for c in d.changes if c["kind"] == "demote"]
    assert [c["fact"] for c in demoted] == [noise["id"]]  # a lesson people taught stays
    async with SessionLocal() as db:
        f = await db.get(BrainFact, noise["id"])
        assert abs(f.confidence - (demoted[0]["before"] - feedback.DEMOTE_STEP)) < 1e-6
    detail = (await client.get(f"/api/brain/dreams/{d.id}")).json()
    assert "Recalled but never used (1)" in detail["diary"]
    idx = d.changes.index(demoted[0])
    r = await client.post(f"/api/brain/dreams/{d.id}/undo/{idx}", json={}, headers=csrf(client))
    assert r.status_code == 200
    async with SessionLocal() as db:
        f = await db.get(BrainFact, noise["id"])
        assert abs(f.confidence - demoted[0]["before"]) < 1e-6


# ---------------------------------------------------------------- the graph


async def test_auto_links_both_ways_and_switch_off(client: httpx.AsyncClient, llm):
    await office(client)
    await put_page(client, "wiki/topics/claims.md", "# Claims\nKlang Logistics collects the forms.")
    await put_page(client, "wiki/entities/maju-trading.md", "# Maju Trading\nPackaging supplier.")
    await put_page(
        client, "wiki/topics/delivery.md", "# Delivery\nMaju Trading delivers Thursdays."
    )
    await put_page(client, "wiki/entities/klang-logistics.md", "# Klang Logistics\nCourier.")

    maju = (
        await client.get("/api/brain/page", params={"path": "wiki/entities/maju-trading.md"})
    ).json()
    assert [b["path"] for b in maju["backlinks"]] == ["wiki/topics/delivery.md"]
    klang = (
        await client.get("/api/brain/page", params={"path": "wiki/entities/klang-logistics.md"})
    ).json()
    assert [b["path"] for b in klang["backlinks"]] == ["wiki/topics/claims.md"]  # linked later
    delivery = (
        await client.get("/api/brain/page", params={"path": "wiki/topics/delivery.md"})
    ).json()
    assert "[[" not in delivery["body"]  # the text is never rewritten
    edges = (await client.get("/api/brain/graph")).json()["edges"]
    assert len(edges) >= 2

    off = await client.put(
        "/api/brain/memory-settings", json={"graph": False}, headers=csrf(client)
    )
    assert off.status_code == 200 and off.json()["graph"] is False
    async with SessionLocal() as db:
        assert not (await db.scalars(select(BrainLink).where(BrainLink.auto.is_(True)))).all()
    await put_page(client, "wiki/topics/returns.md", "# Returns\nMaju Trading takes returns.")
    async with SessionLocal() as db:
        assert not (await db.scalars(select(BrainLink).where(BrainLink.auto.is_(True)))).all()


async def test_entity_pages_from_facts_with_time_and_neighbourhood(client: httpx.AsyncClient, llm):
    await office(client)
    texts = [
        "Seri Murni Enterprise supplies cleaning chemicals to the Klang site.",
        "Seri Murni Enterprise invoices monthly on the 1st.",
        "Seri Murni Enterprise contact is Encik Rahman at the Shah Alam office.",
        "Seri Murni Enterprise works with Maju Trading on deliveries.",
    ]
    made = [await add_fact(client, t) for t in texts]
    old = await add_fact(client, "Seri Murni Enterprise invoices quarterly.")
    await put_page(client, "wiki/entities/maju-trading.md", "# Maju Trading\nPackaging supplier.")
    async with SessionLocal() as db:
        await db.execute(
            update(BrainFact)
            .where(BrainFact.id == old["id"])
            .values(valid_to=datetime.now(UTC), end_reason="replaced", superseded_by=made[1]["id"])
        )
        await db.commit()
        ws = await db.scalar(select(Workspace))
        changes = await graph.build(db, ws)
    paths = {c["path"] for c in changes}
    assert "wiki/entities/seri-murni-enterprise.md" in paths
    page = (
        await client.get(
            "/api/brain/page", params={"path": "wiki/entities/seri-murni-enterprise.md"}
        )
    ).json()
    assert "True now:" in page["body"] and "No longer true:" in page["body"]
    assert "~~Seri Murni Enterprise invoices quarterly.~~" in page["body"]
    assert "[[maju-trading]]" in page["body"]

    # People's notes above the brain's part stay; a second build with nothing new changes nothing.
    notes = "# Seri Murni Enterprise\nOur preferred cleaning supplier since 2024.\n\n"
    body = notes + page["body"][page["body"].index(graph.BEGIN) :]
    await put_page(client, "wiki/entities/seri-murni-enterprise.md", body)
    async with SessionLocal() as db:
        ws = await db.scalar(select(Workspace))
        assert not [c for c in await graph.build(db, ws) if "seri-murni" in c["path"]]
        p = await db.scalar(
            select(BrainPage).where(BrainPage.path == "wiki/entities/seri-murni-enterprise.md")
        )
        assert p.body.startswith(notes)

    n = (await client.get("/api/brain/entity", params={"name": "Seri Murni Enterprise"})).json()
    assert n["path"] == "wiki/entities/seri-murni-enterprise.md"
    assert len(n["facts_now"]) == 4 and len(n["facts_before"]) == 1
    assert n["facts_before"][0]["until"] is not None
    assert any(x["path"] == "wiki/entities/maju-trading.md" for x in n["named_with"])
    assert any(x["name"] == "maju-trading" for x in n["links"])
    assert any(
        e["path"] == "wiki/entities/seri-murni-enterprise.md"
        for e in (await client.get("/api/brain/entities")).json()
    )
    missing = await client.get("/api/brain/entity", params={"name": "Nobody Sdn Bhd"})
    assert missing.status_code == 404

    # Search (and so recall) never repeats the facts through the page's rebuilt part.
    found = (await client.get("/api/brain/search", params={"q": "invoices monthly"})).json()
    assert all(h["meta"].get("heading") != graph.HEADING for h in found["pages"])


def test_phrases_find_names_not_sentence_starts():
    got = graph.phrases(
        "The Payroll cut-off is 20th. Ali bin Abu runs Klang Site for Maju Trading Sdn Bhd "
        "in March."
    )
    assert {"Ali bin Abu", "Klang Site", "Maju Trading Sdn Bhd"} <= got
    assert not any(p.startswith("The ") for p in got)
    assert "March" not in " ".join(got)


# ---------------------------------------------------------------- scorecards


async def test_scorecard_focus_drives_reflection_and_optimizer(client: httpx.AsyncClient, llm):
    o = await office(client)
    agent = await new_agent(client, o, "Aina")
    tasks = [await new_task(client, agent, f"Quotation {i} for Maju") for i in range(5)]
    ws = await _ws()
    now = datetime.now(UTC) - timedelta(hours=1)
    async with SessionLocal() as db:
        for i, t in enumerate(tasks):
            db.add(
                BrainEpisode(
                    workspace_id=ws.id,
                    agent_id=agent["id"],
                    task_id=t["id"],
                    title=f"Quotation {i} for Maju",
                    goal="",
                    steps=["calc", "make_xlsx"],
                    tools=[["calc", 3, 1 if i < 2 else 0], ["make_xlsx", 1, 0]],
                    outcome="failed" if i == 4 else "done",
                    verdict="failed" if i == 4 else "accepted",
                    sent_backs=1 if i < 3 else 0,
                    tool_errors=1 if i < 2 else 0,
                    tokens=1000,
                    cost_usd=0.01,
                    seconds=120,
                    note="sent back: use the 2026 price list" if i < 3 else "failed: no prices",
                    created_at=now,
                    updated_at=now,
                )
            )
        skill = Skill(
            workspace_id=ws.id,
            name="make-quotation",
            description="Make a quotation",
            body="## Steps\n1. Price it.",
            created_by="system",
        )
        db.add(skill)
        await db.flush()
        for outcome in ("sent_back", "failed", "sent_back", "accepted"):
            db.add(
                SkillUse(
                    workspace_id=ws.id,
                    skill_id=skill.id,
                    version=1,
                    agent_id=agent["id"],
                    outcome=outcome,
                    created_at=now,
                )
            )
        await db.commit()
        ws_row = await db.get(Workspace, ws.id)
        today = dream.local_day(ws_row)
        changes = await scorecard.write(db, ws_row, today)
        card = await db.scalar(select(AgentScorecard).where(AgentScorecard.agent_id == agent["id"]))
        ag = await db.get(Agent, agent["id"])
        cadence = await scorecard.reflect_cadence(db, ag, reflect.CADENCE)
        pick = await optimize.nightly_pick(db, ws_row)
    assert changes and changes[0]["agent"] == "Aina"
    m = card.metrics
    assert m["tasks"] == 5 and m["send_back_rate"] == 0.6 and m["failure_rate"] == 0.2
    assert m["tool_errors"] == 2 and m["failing_tools"] == [["calc", 2]]
    areas = [f["area"] for f in card.focus]
    assert "send_backs" in areas and "skill" in areas
    assert cadence == scorecard.REFLECT_SOON
    assert pick is not None and pick.name == "make-quotation"

    cards = (await client.get("/api/brain/scorecards")).json()
    assert cards[0]["agent_id"] == agent["id"] and cards[0]["series"][0]["tasks"] == 5
    one = (await client.get(f"/api/agents/{agent['id']}/scorecard")).json()
    assert one["focus"] and one["metrics"]["acceptance_rate"] == 0.8

    await client.put("/api/brain/memory-settings", json={"scorecard": False}, headers=csrf(client))
    async with SessionLocal() as db:
        ws_row = await db.get(Workspace, ws.id)
        assert await scorecard.write(db, ws_row, today) == []
        ag = await db.get(Agent, agent["id"])
        assert await scorecard.reflect_cadence(db, ag, reflect.CADENCE) == reflect.CADENCE


# ---------------------------------------------------------------- the switches


async def test_memory_settings_and_router_off(client: httpx.AsyncClient, llm, temporal):
    o = await office(client)
    agent = await new_agent(client, o, "Aina")
    got = (await client.get("/api/brain/memory-settings")).json()
    assert got == dict.fromkeys(
        (
            "router",
            "feedback",
            "episodes",
            "graph",
            "scorecard",
            "shared_episodes",  # P181m
            "lesson_drafts",  # P181m
        ),
        True,
    )
    r = await client.put("/api/brain/memory-settings", json={"router": False}, headers=csrf(client))
    assert r.json()["router"] is False and r.json()["feedback"] is True
    task = await new_task(client, agent, "Who is the contact at Maju?")
    llm.say("Not known.")
    await runtime.run_task_step(task["id"])
    async with SessionLocal() as db:
        log = await db.scalar(select(BrainRecallLog).where(BrainRecallLog.task_id == task["id"]))
    assert log.route["why"] == ["router off"] and log.route["facts"] == 6


async def test_backfill_writes_missing_episodes_once(client: httpx.AsyncClient, llm, temporal):
    o = await office(client)
    agent = await new_agent(client, o, "Aina")
    task = await new_task(client, agent, "Reconcile the petty cash for November")
    llm.say("Reconciled.")
    await runtime.run_task_step(task["id"])
    await runtime.finish(task["id"], "done", "Reconciled.")
    async with SessionLocal() as db:
        assert await episodes.backfill(db, days=30) == 1
        assert await episodes.backfill(db, days=30) == 0
        ep = await db.scalar(select(BrainEpisode).where(BrainEpisode.task_id == task["id"]))
        assert ep is not None and ep.title == "Reconcile the petty cash for November"

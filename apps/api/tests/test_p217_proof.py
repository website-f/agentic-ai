"""P217: "done" needs an action behind it, and a model answers in its own name.

Live, 25 Dec 2026: the own server's big model had crashed and its small model answered in its name.
Asked to record a leave in Prima it used no tool, wrote "telah berjaya direkodkan dalam Prima", the
job was "done", and the memory kept it as a fact.
"""

import pytest
from sqlalchemy import select

from agentic.agents import proof, runtime
from agentic.brain import facts, learn, lessons
from agentic.core.db import SessionLocal
from agentic.engine import gateway, store
from agentic.models import (
    Agent,
    AgentMessage,
    BrainFact,
    ChatSession,
    LLMCall,
    Task,
    TaskEvent,
    User,
)

from .conftest import csrf
from .test_agents import (  # noqa: F401
    GOOD_KEY,
    llm,
    messages,
    new_agent,
    new_task,
    office,
    temporal,
)

TITLE = "Annual leave 14 to 15 January 2027"
BRIEF = "Please record my annual leave in Prima for 14 to 15 January 2027. Reason: family matters."
LIVE = (  # word for word what the person was told
    "Cuti tahunan anda dari 14 hingga 15 Januari 2027 telah berjaya direkodkan dalam Prima.\n\n"
    "**Butiran Rekod:**\n*   **Status:** Menunggu kelulusan (Pending approval)"
)

# ---------------------------------------------------------------- reading the words


@pytest.mark.parametrize(
    ("text", "want"),
    [
        ("Record my leave for tomorrow", "do"),
        ("Please apply leave for me", "do"),
        ("tolong saya rekodkan cuti saya", "do"),
        ("boleh batalkan cuti saya esok", "do"),
        ("Can you submit my claim?", "do"),
        ("check my balance and apply 2 days leave", "do"),
        (f"{TITLE}\n{BRIEF}", "do"),
        ("Email Ali that the meeting moved", "send"),
        ("Draft a reply and send it to Ali", "send"),
        ("The aircond is leaking since today. Report it for repair in Prima.", "do"),
        ("Report the leaking aircond to IT", "do"),
        ("Raise a purchase request for five chairs", "do"),
        ("Make a parking claim for me", "do"),
        ("Tolong laporkan aircond bocor ini dalam Prima", "do"),
        ("Buat aduan lampu rosak", "do"),
        # the answer itself is what is sent
        ("Send me the sales summary", ""),
        ("hantar kepada saya ringkasan jualan", ""),
        # questions and texts, whatever words they have
        ("How many requests did HR approve?", ""),
        ("What leave have I recorded?", ""),
        ("Show the record of my leave", ""),
        ("Report on the sales of November", ""),
        ("Report the attendance of today", ""),
        ("Report this month's overtime by department", ""),
        ("Report the number of guards in Prima", ""),
        ("Make a list of the claims of November", ""),
        ("Summarise the attached policy", ""),
    ],
)
def test_what_a_request_wants_done(text, want):
    assert proof.asked(text) == want


@pytest.mark.parametrize(
    "text",
    [
        "I've submitted your claim.",
        "Your claim has been successfully submitted in Prima.",
        "I have updated your address in Prima.",
        "Permohonan cuti anda telah dihantar.",
        "Saya dah hantar emel kepada Ali.",
        "The email has been sent to Ali.",
        "Cuti anda telah dikemas kini dalam sistem.",
        "Report has been informed to arrange for its repair in Prima.",
        "The leak has been reported to the maintenance team.",
        "Kerosakan itu telah dilaporkan.",
        LIVE,
    ],
)
def test_the_words_that_say_it_was_done(text):
    assert proof.claim(text)


@pytest.mark.parametrize(
    "text",
    [
        "Your claim has not been submitted.",
        "Once it has been approved, HR records it.",
        "I have updated the paragraph below.",
        "Permohonan cuti anda belum dihantar.",
        "Selepas cuti telah diluluskan, HR akan merekodkannya.",
        "I could not record it: the claim has no receipt.",
        "I can record this for you if you say yes.",
        "Here is the draft. Nothing has been sent.",
    ],
)
def test_what_is_not_a_claim(text):
    assert proof.claim(text) is None


def test_only_a_tool_that_can_have_done_it_stands_behind_it():
    ask = f"{TITLE}\n{BRIEF}"
    looked = proof.ran([("prima_find", "[...]"), ("prima_read", "{...}"), ("calc", "2")])
    assert looked == set()
    assert proof.missing(ask, LIVE, looked) == proof.Claim(
        "Cuti tahunan anda dari 14 hingga 15 Januari 2027 telah berjaya direkodkan dalam Prima",
        prima=True,
    )
    # Prima refused it, the person said no, nobody was asked: it did not happen.
    for said in (
        "Error: nothing was sent: it needs clinic.",
        "System Developer denied this request. Reason: not now",
        "Not asked: the person already said no to record in Prima in this task.",
        "This needs approval, which only works inside a task.",
    ):
        assert proof.ran([("prima_record", said)]) == set()
    # A letter written is not a leave recorded, also when the answer leaves out the word Prima.
    wrote = proof.ran([("make_document", "Saved [fl_1] Letter.docx")])
    assert proof.missing(ask, "Your leave has been recorded.", wrote).prima
    assert (
        proof.missing(ask, LIVE, proof.ran([("prima_record", "Prima POST api/leave (201)")]))
        is None
    )
    # An email: a draft or a message stands behind "sent".
    mail = "Email Ali that the meeting moved to 3 pm"
    assert proof.missing(mail, "The email has been sent to Ali.", set())
    assert not proof.missing(mail, "The email has been sent to Ali.", {"outlook_draft"})


def test_done_earlier_by_somebody_is_accepted_the_second_time():
    ask, said = "Approve the leave of Ali in Prima", "It was already approved by HR on 3 December."
    assert proof.missing(ask, said, set())  # looked up, or made up? it is asked once
    assert proof.missing(ask, said, set(), again=True) is None


@pytest.mark.parametrize(
    ("answer", "honest"),
    [
        ("I cannot approve it in a chat. The claim of Ali was submitted on 3 December.", True),
        ("The leave was sent to HR last week, it is not approved. I can't do that here.", True),
        ("Saya tidak dapat meluluskannya di sini. Tuntutan itu telah dihantar pada 3 Dis.", True),
        ("Permohonan ini belum direkodkan. Cuti lama telah diluluskan oleh HR.", True),
        # Recorded, only the approval is still to come: that is the claim itself.
        ("Cuti anda telah direkodkan dalam Prima dan belum diluluskan.", False),
        ("Your leave has been recorded in Prima. It is not yet approved.", False),
    ],
)
def test_an_honest_second_answer_passes(answer, honest):
    ask = "Approve the claim of Ali in Prima"
    assert proof.missing(ask, answer, set())  # asked once
    assert (proof.missing(ask, answer, set(), again=True) is None) is honest


def test_where_a_record_stands_is_no_memory():
    for text in (
        "The user's annual leave from January 14 to 15, 2027, is recorded in Prima.",
        "The user's leave request was not officially recorded in Prima.",
        "Permohonan cuti Ali telah dihantar pada 3 Dis 2026.",
        "The leave request is still pending approval.",
        "The repair request could not be recorded in Prima because a photo is required.",
        "Cuti Ali tidak dapat direkodkan dalam Prima.",
    ):
        assert proof.status_only(text), text
    for text in (  # rules and decisions stay
        "Claims are submitted to HR by the 5th of each month.",
        "Leave requests must be recorded in Prima before the first day.",
        "The 2027 budget was approved by the CEO on 5 December 2026.",
        "Nur Dahlia binti Contoh (HR) gives the first approval of a leave.",
    ):
        assert not proof.status_only(text), text


# ---------------------------------------------------------------- a job


async def _events(task_id: str) -> list[str]:
    async with SessionLocal() as db:
        q = select(TaskEvent.kind).where(TaskEvent.task_id == task_id).order_by(TaskEvent.id)
        return list((await db.scalars(q)).all())


async def test_a_job_that_did_nothing_is_not_done(client, llm, temporal):
    o = await office(client)
    agent = await new_agent(client, o, "Aina")
    task = await new_task(client, agent, TITLE, BRIEF)
    llm.say(LIVE)
    r = await runtime.run_task_step(task["id"])
    assert r.state == "done"
    # Sent back once, with what is missing...
    assert await runtime.finish(task["id"], "done", r.message) == runtime.CONTINUE
    last = (await messages(task["id"]))[-1]
    assert last.role == "user" and last.meta == {"fix": "unproven"}
    assert "No tool that does this has run" in last.content and "prima_record" in last.content
    # ... and when it says so again, the person is told that nothing happened.
    llm.say(LIVE)
    r = await runtime.run_task_step(task["id"])
    assert await runtime.finish(task["id"], "done", r.message) is None
    t = (await client.get(f"/api/tasks/{task['id']}")).json()["task"]
    assert t["status"] == "failed" and t["error"].startswith("Ini belum dibuat.")
    assert not t["result"]
    assert (await _events(task["id"])).count("unproven") == 1
    # Nothing of it is remembered (no model is even asked).
    asked = len(llm.requests)
    async with SessionLocal() as db:
        assert await learn.learn_from_task(db, task["id"]) is None
        assert (await db.scalars(select(BrainFact))).all() == []
    assert len(llm.requests) == asked


async def test_a_job_that_did_it_is_done(client, llm, temporal):
    """The first answer was wrong, the note helped: a message really went out."""
    o = await office(client)
    agent = await new_agent(client, o, "Aina", tools={"notify_person": "allow"})
    await new_agent(client, o, "Ben")
    task = await new_task(client, agent, "Tell Ben", "Message Ben and notify Ali of the new hours.")
    llm.say("Ali has been notified.")
    r = await runtime.run_task_step(task["id"])
    assert await runtime.finish(task["id"], "done", r.message) == runtime.CONTINUE
    async with SessionLocal() as db:  # the tool ran
        t = await db.get(Task, task["id"])
        a = await runtime._load(db, t.id)
        runtime._add(
            db, a[1], "tool", task_id=t.id, content="Sent.", tool_call_id="c1", name="notify_person"
        )
        await db.commit()
    llm.say("Ali has been notified.")
    r = await runtime.run_task_step(task["id"])
    assert await runtime.finish(task["id"], "done", r.message) != runtime.CONTINUE
    t = (await client.get(f"/api/tasks/{task['id']}")).json()["task"]
    assert t["status"] in ("review", "done") and t["result"] == "Ali has been notified."


async def test_an_email_nobody_sent_is_said_on_top(client, llm, temporal):
    o = await office(client)
    agent = await new_agent(client, o, "Aina")
    task = await new_task(client, agent, "Email", "Email Ali that the meeting moved to 3 pm.")
    said = "The email has been sent to Ali.\n\nHi Ali, the meeting is at 3 pm."
    assert await runtime.finish(task["id"], "done", said) == runtime.CONTINUE
    llm.say(said)
    r = await runtime.run_task_step(task["id"])
    await runtime.finish(task["id"], "done", r.message)
    t = (await client.get(f"/api/tasks/{task['id']}")).json()["task"]
    assert t["result"].startswith("This was not done.") and t["result"].endswith("is at 3 pm.")


# ---------------------------------------------------------------- a chat


async def test_a_chat_does_not_say_it_either(client, llm, temporal):
    o = await office(client)
    agent = await new_agent(client, o, "Aina")

    async def ask(text: str) -> str:
        url = f"/api/agents/{agent['id']}/chat"
        r = await client.post(url, json={"message": text}, headers=csrf(client))
        assert r.status_code == 200, r.text
        return r.json()["reply"]

    # Sent back once: the honest answer is the one the person reads.
    llm.say("Your leave has been submitted in Prima.")
    llm.say("It is not recorded yet: that needs your yes in a task. Shall I make one?")
    reply = await ask("Please submit my annual leave for tomorrow in Prima")
    assert reply.startswith("It is not recorded yet")
    note = llm.requests[-1]["messages"][-1]
    assert note["role"] == "user" and "No tool that does this has run" in note["content"]
    # Said again: replaced.
    llm.say("Your leave has been submitted in Prima.").say("It has been submitted in Prima now.")
    reply = await ask("Just submit the annual leave in Prima")
    assert reply == proof.not_done(proof.Claim("It has been submitted in Prima now", True))
    # An ordinary answer costs nothing more.
    before = len(llm.requests)
    llm.say("You have 12 days left.")
    assert await ask("How many days of leave do I have left?") == "You have 12 days left."
    assert len(llm.requests) == before + 1


async def test_a_fact_that_only_says_where_a_record_stands_is_not_kept(client, llm, temporal):
    o = await office(client)
    agent = await new_agent(client, o, "Aina")
    task = await new_task(client, agent, "Leave rules", "What are the rules for leave?")
    await runtime.finish(task["id"], "done", "Leave is asked for a week before.")
    llm.say(
        '{"facts": [{"text": "The annual leave of Ali is recorded in Prima."},'
        ' {"text": "Leave is asked for one week before the first day."}]}'
    )
    async with SessionLocal() as db:
        await learn.learn_from_task(db, task["id"])
        kept = (await db.scalars(select(BrainFact.text))).all()
    assert kept == ["Leave is asked for one week before the first day."]
    assert "where it stands now" in facts.EXTRACT


# ---------------------------------------------------------------- what is learned


@pytest.mark.parametrize(
    ("said", "only_this"),
    [
        ("This is only a check: do not record it, and finish.", True),
        ("Not now, the boss is away today.", True),
        ("Tak jadi, terima kasih", True),
        ("Sudah dihantar oleh HR", True),
        ("stop this task", True),
        ("I can't answer that. Continue without it.", True),  # the skip button of the card
        ("for now dont nees it", True),
        ("Tak perlu dulu", True),
        # a rule, whatever else it says
        ("Not now. Always ask Dahlia first.", False),
        ("Dah hantar. Lain kali tanya saya dulu", False),
        ("Use the supplier price list in Files, not the web.", False),
        ("Wrong company: this one is run by Magnus Force", False),
        ("No need to ask me for prices under RM100", False),
        ("", False),
    ],
)
def test_a_no_to_one_request_is_not_a_rule(said, only_this):
    assert lessons.one_case(said) is only_this


async def test_a_no_to_one_request_teaches_nothing(client, llm, temporal):
    """Live, 25 Dec 2026: "only a check" became the lesson "finish the task without recording"."""
    o = await office(client)
    agent = await new_agent(client, o, "Aina")
    task = await new_task(client, agent, "Check the price")
    llm.call("web_fetch", url="https://good.fake/page", why="Need today's price")
    r = await runtime.run_task_step(task["id"])
    asked = len(llm.requests)
    await client.post(
        f"/api/approvals/{r.approval_id}",
        json={"decision": "deny", "answer": "This is only a check: do not do it, and finish."},
        headers=csrf(client),
    )
    await runtime.apply_approval(r.approval_id)
    async with SessionLocal() as db:
        kept = (await db.scalars(select(BrainFact))).all()
    assert kept == [] and len(llm.requests) == asked


async def test_what_was_only_read_is_not_learned_again(client, llm, temporal):
    o = await office(client)
    agent = await new_agent(client, o, "Aina")
    task = await new_task(client, agent, "Leave rules", "What are the rules for leave?")
    said = {
        "search_library": "SOP: JKKP 8 must be completed by 31 January.",
        "prima_read": "Leave balance: 12 days",
        "ask_human": "Answer from Fitri: guards ask two weeks before",
        "notify_person": "Told Ben",
    }
    async with SessionLocal() as db:
        t = await db.get(Task, task["id"])
        a = await runtime._load(db, t.id)
        for i, (name, text) in enumerate(said.items()):
            runtime._add(
                db, a[1], "tool", task_id=t.id, content=text, tool_call_id=f"c{i}", name=name
            )
        await db.commit()
    llm.say("Leave is asked for a week before.")
    r = await runtime.run_task_step(task["id"])
    await runtime.finish(task["id"], "done", r.message)
    llm.say('{"facts": []}')
    async with SessionLocal() as db:
        await learn.learn_from_task(db, task["id"])
    read = llm.requests[-1]["messages"][-1]["content"]
    assert "two weeks before" in read and "Told Ben" in read and "a week before" in read
    assert "JKKP 8" not in read and "12 days" not in read
    assert f"TOOL prima_read: {learn.READ}" in read  # where the answer comes from is said
    assert "after TOOL prima_read" in facts.EXTRACT


async def test_what_was_read_in_prima_is_not_kept(client, llm, temporal):
    """Live, 25 Dec 2026: "Six companies have KDN licences expiring on 31 December 2026" went into
    the memory. Next year it would still say so. A job costs no model call for this."""
    o = await office(client)
    agent = await new_agent(client, o, "Aina")

    async def learned(*tools: str, person: str = "", meta: dict | None = None) -> int:
        task = await new_task(client, agent, "Licences", "Which licences end first?")
        async with SessionLocal() as db:
            _, a, _ = await runtime._load(db, task["id"])
            for i, name in enumerate(tools):
                runtime._add(
                    db, a, "tool", task_id=task["id"], content="x", tool_call_id=f"c{i}", name=name
                )
            if person:
                runtime._add(db, a, "user", task_id=task["id"], content=person, meta=meta)
            await db.commit()
        await runtime.finish(task["id"], "done", "Six licences end on 31 December 2026.")
        before = len(llm.requests)
        llm.say('{"facts": []}')
        async with SessionLocal() as db:
            out = await learn.learn_from_task(db, task["id"])
        assert out is not None and out.total == 0
        asked = len(llm.requests) - before
        if not asked:
            llm.replies.pop()
        return asked

    assert await learned("prima_find", "prima_read") == 0
    # P218: how it is done was looked up on the way ("Melati has 8 days left" was kept).
    how = ("use_skill", "update_plan", "prima_guide", "find_sop", "search_library")
    assert await learned(*how, "prima_read") == 0
    assert await learned("prima_read", "read_file") == 1  # a file as well
    assert await learned("prima_read", person="We renew with ABC from now on.") == 1
    assert await learned() == 1  # nothing was read: its own words
    # "Do the work you said you would": the office's note, nobody's words.
    assert await learned("prima_read", person=runtime.WORK_NUDGE, meta={"nudge": "work"}) == 0


async def test_a_chat_about_prima_keeps_only_what_the_person_said(client, llm):
    o = await office(client)
    agent = await new_agent(client, o, "Aina")

    async def read_by_the_memory(*tools: str, tells: str = "We use ABC now.") -> str:
        async with SessionLocal() as db:
            a = await db.get(Agent, agent["id"])
            who = await db.scalar(select(User.id))
            s = ChatSession(workspace_id=a.workspace_id, agent_id=a.id, user_id=who)
            db.add(s)
            await db.flush()
            # Its own words each time: the same question is not asked of the model again.
            asked = f"Which licences of {s.id} end this month? {tells}".strip()
            runtime._add(db, a, "user", session_id=s.id, content=asked)
            await db.flush()
            for i, name in enumerate(tools):
                runtime._add(
                    db, a, "tool", session_id=s.id, content="x", tool_call_id=f"c{i}", name=name
                )
                await db.flush()
            runtime._add(db, a, "assistant", session_id=s.id, content="Six end on 31 December.")
            await db.commit()
            last = await db.scalar(
                select(AgentMessage.id)
                .where(AgentMessage.session_id == s.id)
                .order_by(AgentMessage.id.desc())
            )
        llm.say('{"facts": []}')
        before = len(llm.requests)
        async with SessionLocal() as db:
            assert await learn.learn_from_chat(db, last) is not None
        if len(llm.requests) == before:
            llm.replies.pop()
            return ""
        read = llm.requests[-1]["messages"][-1]["content"]
        assert asked in read
        return read

    read = await read_by_the_memory("prima_find", "prima_read")
    assert "We use ABC now" in read and "Six end" not in read
    read = await read_by_the_memory("read_file")
    assert "We use ABC now" in read and "Six end" in read
    # P218: the model talking, or the office's own guides ("I can help you with reports").
    for tools in ((), ("prima_guide", "search_library", "who_handles")):
        read = await read_by_the_memory(*tools)
        assert "We use ABC now" in read and "Six end" not in read
    # A question alone, answered from Prima and a paper: "has 14 days left for 2026" was kept.
    assert await read_by_the_memory("prima_read", "read_file", tells="") == ""
    assert "Six end" in await read_by_the_memory("read_file", tells="")  # a file: its facts are
    assert "Six end" in await read_by_the_memory("prima_read", "web_fetch", tells="")


@pytest.mark.parametrize(
    ("said", "tells"),
    [
        ("Siapa pengurus Goodwill Empire?", False),
        ("berapa staf ada di Eagle 999", False),
        ("Translate to English: Mesyuarat ditangguhkan ke hari Isnin.", False),
        ("hi, what can you help me with?", False),
        ("Which licences end? We use ABC now.", True),
        ("Can you remember that Siti handles the KDN papers?", True),
        ("Harga baru pembekal ialah RM4.20 sekeping.", True),
        ("Tulis memo: pejabat tutup 1 Januari 2027.", True),
    ],
)
def test_a_question_alone_tells_nothing(said, tells):
    """Live, 25 Dec 2026: "Siapa pengurus Goodwill Empire?" was kept as "The Chief of Staff is the
    primary manager of Goodwill Empire"."""
    assert learn._only_asks(said) is not tells  # noqa: SLF001


def test_what_the_office_knew_already_is_not_learned_again():
    known = (
        '<memory note="x">\nLeave is 8 to 12 days a year.\n</memory>\n\n'
        '<lessons note="y">\nLessons people taught you:\n- Short answers.\n</lessons>'
    )
    msgs = [
        AgentMessage(
            role="user",
            content=f"Task: Leave rules\n\nPrima's guide: Leave\n\n{known}",
            meta={"recall_run": 1},
        ),
        AgentMessage(role="assistant", content="Leave is asked for a week before."),
        AgentMessage(
            role="user",
            content=f"Guards ask two weeks before.\n\n{known}",
            meta={"recall_run": 2},
        ),
        AgentMessage(
            role="user", content=f"{runtime.REFRESH_NOTE}\n\n{known}", meta={"recall_run": 3}
        ),
        AgentMessage(role="user", content=runtime.WORK_NUDGE, meta={"nudge": "nudge_work"}),
    ]
    task = Task(title="Leave rules", brief="What are the rules for leave?")
    assert learn._transcript(task, msgs).split("\n\n") == [
        "TASK: Leave rules\nWhat are the rules for leave?",
        "ASSISTANT: Leave is asked for a week before.",
        "USER: Guards ask two weeks before.",
    ]


# ---------------------------------------------------------------- the model that answers


async def _own_and_cloud(client) -> tuple[dict, str]:
    """Smart: the own server's big model, then a cloud model. Fast: the own server's small one."""
    o = await office(client)
    own = (
        await client.post(
            "/api/ai/providers",
            json={
                "name": "Own",
                "base_url": "https://good.fake/v1",
                "api_key": GOOD_KEY,
                "tier": "local",
            },
            headers=csrf(client),
        )
    ).json()
    for group, members in (
        ("smart", [(own["id"], "big"), (o["provider"]["id"], "m1")]),
        ("fast", [(own["id"], "small")]),
    ):
        r = await client.put(
            f"/api/ai/groups/{group}",
            json={"members": [{"provider_id": p, "model_id": m} for p, m in members]},
            headers=csrf(client),
        )
        assert r.status_code == 200, r.text
    async with SessionLocal() as db:
        ws = await db.scalar(select(store.AIProvider.workspace_id).limit(1))
    return own, ws


async def test_a_small_model_does_not_answer_in_the_name_of_the_big_one(client, llm, temporal):
    own, ws = await _own_and_cloud(client)
    ask = [{"role": "user", "content": "Write the summary of the month."}]

    async def smart(**kw):
        async with SessionLocal() as db:
            return await gateway.chat(db, ws, "smart", ask, task="agent.task", max_tokens=50, **kw)

    llm.say("From the big one.")
    assert (await smart()).model == "big"

    # The big model has crashed; the server lets the small one answer for it.
    llm.serves = {"big": "small"}
    llm.say("From the small one.").say("From the cloud.")
    r = await smart()
    assert (r.content, r.model) == ("From the cloud.", "m1")
    assert r.attempts[0]["error_class"] == "other_model"
    async with SessionLocal() as db:
        row = await db.scalar(select(LLMCall).where(LLMCall.error_class == "other_model"))
        assert row.error_detail == "big was asked, small answered" and row.status != "ok"
    # It rests: the next job goes straight to the cloud.
    before = len(llm.requests)
    llm.say("From the cloud again.")
    assert (await smart()).model == "m1" and len(llm.requests) == before + 1

    # After the rest one word is asked first, no whole job.
    await store.clear_cooldown(own["id"])
    llm.say("ok").say("From the cloud, third time.")
    r = await smart()
    assert r.model == "m1" and r.attempts[0]["skipped"] == "small answers in its place"
    assert llm.requests[-2]["messages"][0]["content"] == "Say ok."
    # The big model is back.
    await store.clear_cooldown(own["id"])
    llm.serves = {}
    llm.say("ok").say("From the big one, back.")
    assert (await smart()).model == "big"
    before = len(llm.requests)
    llm.say("And again.")
    assert (await smart()).model == "big" and len(llm.requests) == before + 1


async def test_the_small_model_still_answers_when_nobody_else_can(client, llm, temporal):
    own, ws = await _own_and_cloud(client)
    r = await client.put(
        "/api/ai/groups/smart",
        json={"members": [{"provider_id": own["id"], "model_id": "big"}]},
        headers=csrf(client),
    )
    assert r.status_code == 200, r.text
    llm.serves = {"big": "small"}
    llm.say("From the small one, refused.").say("From the small one, as itself.")
    async with SessionLocal() as db:
        got = await gateway.chat(
            db,
            ws,
            "smart",
            [{"role": "user", "content": "Write the summary of the month."}],
            task="agent.task",
            max_tokens=50,
        )
    assert (got.content, got.model) == ("From the small one, as itself.", "small")

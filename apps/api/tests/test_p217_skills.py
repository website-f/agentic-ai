"""P217: a request finds its office skill, in English and in Malay (skills/asks.py), the new
office skills name only tools that exist (skills/work_pack.py), and the always-sent list is
short. Synthetic text only (example.com)."""

import re
import uuid
from datetime import UTC, datetime

import pytest
from sqlalchemy import select

from agentic.agents import skill_grant
from agentic.agents.tools import TOOLS
from agentic.brain import embed
from agentic.core.db import SessionLocal
from agentic.models import Agent, Skill, SkillUse, Task
from agentic.skills import asks, store, work_pack

from .test_agents import llm, new_agent, office, temporal  # noqa: F401


def test_every_built_in_skill_says_how_people_ask_for_it():
    names = {b[0] for b in store.BUILTIN}
    assert set(asks.ASKS) == names, "a built-in skill needs its examples in skills/asks.py"
    assert set(asks.WORDS) <= names
    assert all(len(a) >= 2 for a in asks.ASKS.values())


def test_the_office_skills_name_only_real_tools():
    for name, desc, body in work_pack.WORK_SKILLS:
        named = set(re.findall(r"\b[a-z][a-z0-9]*(?:_[a-z0-9]+)+\b", body))
        assert named <= set(TOOLS), (name, named - set(TOOLS))
        assert len(desc) < 260 and "## When to use" in body and "## Steps" in body
        assert len(body) < skill_grant.FULL_CHARS, "short enough to come with the request"


@pytest.mark.parametrize(
    ("text", "skill"),
    [
        ("tolong humanize ayat ni sikit", "humanize-text"),
        ("terjemahkan surat ini ke bahasa Inggeris", "translate-bm-en"),
        ("semak kontrak sewa ini", "review-contract"),
        ("make a poster for the night shift", "design-poster"),
        ("ringkaskan dokumen ini", "summarise-document"),
        ("reconcile the bank statement", "match-two-lists"),
        ("buat HIRARC untuk tapak baharu", "site-risk-assessment"),
    ],
)
def test_the_words_that_belong_to_a_skill(text, skill):
    assert skill in asks.pointed(text)


def test_ordinary_talk_points_to_no_skill():
    for text in (
        "thank you so much",
        "good morning, how are you today",
        "okay boleh, terima kasih",
    ):
        assert asks.pointed(text) == set(), text


async def _closest(db, workspace_id: str, text: str) -> list[str]:
    got = await asks.closeness(db, workspace_id, await embed.embed_one(text), text)
    return sorted(got, key=lambda k: -got[k])


async def test_a_malay_request_finds_its_skill_and_brings_it(client, llm, temporal):
    o = await office(client)
    a = await new_agent(client, o, "Helper", "Operations")
    async with SessionLocal() as db:
        agent = await db.get(Agent, a["id"])
        assert (await _closest(db, agent.workspace_id, "mohon cuti tahunan"))[0] == "do-it-in-prima"
        assert await _closest(db, agent.workspace_id, "selamat pagi semua") == []

        text = "tolong terjemah dokumen ini ke Bahasa Melayu"
        found = await skill_grant.match(db, agent, text)
        assert found and found[0].name == "translate-bm-en"
        note = (await skill_grant.chat_notes(db, agent, None, text))[1]
        assert '<skill name="translate-bm-en">' in note


async def test_without_embeddings_the_words_still_find_it(client, llm, temporal, monkeypatch):
    o = await office(client)
    a = await new_agent(client, o, "Helper", "Operations")

    async def off(_text):
        return None

    monkeypatch.setattr(embed, "embed_one", off)
    async with SessionLocal() as db:
        agent = await db.get(Agent, a["id"])
        found = await skill_grant.match(db, agent, "semak perjanjian dengan pelanggan ini")
        assert "review-contract" in [s.name for s in found]


async def test_an_accepted_task_teaches_how_people_ask(client, llm, temporal):
    o = await office(client)
    a = await new_agent(client, o, "Helper", "Operations")
    title = "Senarai semak bulanan genset blok utara"
    async with SessionLocal() as db:
        agent = await db.get(Agent, a["id"])
        ws = agent.workspace_id
        await store.index_for(db, agent)  # the built-in skills are in place
        assert "clean-spreadsheet" not in await _closest(db, ws, title)
        skill = await db.scalar(select(Skill).where(Skill.name == "clean-spreadsheet"))
        now = datetime.now(UTC)
        task = Task(
            id=f"tk_{uuid.uuid4().hex[:20]}",
            workspace_id=ws,
            title=title,
            assignee_agent_id=agent.id,
            created_by="user:x",
            status="review",
            created_at=now,
            updated_at=now,
        )
        db.add(task)
        await db.flush()
        db.add(
            SkillUse(
                workspace_id=ws,
                skill_id=skill.id,
                version=1,
                agent_id=agent.id,
                task_id=task.id,
                created_at=now,
            )
        )
        await db.commit()
        # Only work a person accepted counts, and it counts at once.
        asks.forget(ws)
        assert "clean-spreadsheet" not in await _closest(db, ws, title)
        await store.settle(db, task.id, "accepted")
        assert (await _closest(db, ws, title))[0] == "clean-spreadsheet"


async def test_the_always_sent_list_is_short(client, llm, temporal):
    o = await office(client)
    a = await new_agent(client, o, "Helper", "Operations")
    async with SessionLocal() as db:
        agent = await db.get(Agent, a["id"])
        text = await store.index_for(db, agent)
        names = [s.name for s in await store.visible(db, agent)]
    assert all(n in text for n in names) and "use_skill" in text
    assert "summarise-document:" not in text, "a built-in one by name: it comes with the request"
    assert len(text) < 60 * len(names)

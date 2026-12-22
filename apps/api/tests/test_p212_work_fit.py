"""P212: the AI knows whose work a request is, what it cannot do, and brings the skill that fits
(agents/work_fit.py, agents/skill_grant.fit_note). Synthetic people only (example.com)."""

import json
from pathlib import Path

import pytest
from sqlalchemy import select

import agentic.prima
from agentic.agents import runtime, scope_guard, skill_grant, work_fit
from agentic.agents.tools import TOOLS, ToolContext
from agentic.core.db import SessionLocal
from agentic.engine import acting
from agentic.models import Agent, Membership, Skill, SkillUse, Task, Workspace
from agentic.skills import store

from .conftest import csrf
from .test_agents import llm, new_agent, office, temporal  # noqa: F401
from .test_office_roles import as_role

AREA = {"all": False, "departments": [], "companies": [], "plain_companies": [], "units": []}


async def _give_post(email: str, post: str, **more) -> str:
    from agentic.models import User

    async with SessionLocal() as db:
        m = await db.scalar(
            select(Membership).join(User, User.id == Membership.user_id).where(User.email == email)
        )
        m.library_area = {**AREA, "post": post, **more}
        await db.commit()
        return m.user_id


def test_every_prima_post_has_its_duties():
    known = json.loads(
        (Path(agentic.prima.__file__).parent / "screen_access.json").read_text("utf-8")
    )
    # A job field only (core integrity.ts), not a post on Staff posts.
    assert set(known["posts"]) - set(work_fit.posts()) <= {"finance_account_manager"}
    assert all(p.duties for p in work_fit.posts().values())


@pytest.mark.parametrize(
    ("work", "post"),
    [
        ("count the store stock", "proc_storekeeper"),
        ("foreign worker permit renewal", "fwm_manager"),
        ("broken laptop", "it_lead"),
        ("tender proposal", "marketing_executive"),
        # Live, 22 Dec: these named another post first.
        ("I want to take 3 days annual leave next week", "hr"),
        ("Tolong luluskan cuti sakit Ali dari unit saya", "hr"),
        ("the cctv at site A is offline", "cms"),
        ("two guards did not come for their shift", "ops_om"),
    ],
)
def test_the_post_that_does_the_work(work, post):
    assert post in [p.key for p in work_fit.who_does(work)]


def test_the_best_post_comes_first():
    first = {
        "3 days annual leave": "hr",
        "the cctv at site A is offline": "cms",
        "buy 200 uniforms": "proc_manager",
        "kereta syarikat perlu servis": "transport",
        "komputer rosak": "it_lead",
    }
    assert {k: work_fit.who_does(k)[0].key for k in first} == first
    assert "it_lead" not in [p.key for p in work_fit.who_does("email the supplier")]


async def test_an_empty_post_says_who_to_ask_instead(client, llm, temporal):
    o = await office(client)
    st = await as_role(client, "hrboss@example.com", "staff", branch_id=o["branch"]["id"])
    await st.aclose()
    await _give_post("hrboss@example.com", "cos")
    async with SessionLocal() as db:
        ws = await db.scalar(select(Workspace.id))
        said = await work_fit.who_handles(db, ws, "annual leave")
        assert "nobody in it now; ask the" in said and "instead" in said


def test_nothing_matches_nothing():
    assert work_fit.who_does("the and of") == [] and work_fit.who_does("zzqx") == []


def test_what_it_cannot_do_is_said_only_when_no_tool_does_it():
    note = work_fit.limits_note([])
    assert "Outlook" in note and "browser" in note and "in Prima" in note
    every = [TOOLS[n].schema() for n in TOOLS]
    assert work_fit.limits_note(every) == ""


async def test_the_person_and_their_job_come_with_the_request(client, llm, temporal):
    o = await office(client)
    st = await as_role(client, "store@example.com", "staff", branch_id=o["branch"]["id"])
    await st.aclose()
    uid = await _give_post("store@example.com", "proc_storekeeper")
    a = await new_agent(client, o, "Helper", "Operations")
    async with SessionLocal() as db:
        agent = await db.get(Agent, a["id"])
        note = await work_fit.note(db, agent, uid, [])
        assert "Storekeeper (Procurement and Inventory" in note
        assert "Issues and returns stock" in note and "only files they added themselves" in note
        assert "say 'you'" in note  # live, 22 Dec: it spoke of the person by name
        assert await work_fit.person_note(db, agent.workspace_id, None) == ""
        # The judge of the work-scope guard knows the job too.
        m = await db.get(Membership, (agent.workspace_id, uid))
        assert "Storekeeper" in scope_guard._post_line(m)  # noqa: SLF001
        # Nothing found in the Library is never "there is no such document".
        ws = await db.get(Workspace, agent.workspace_id)
        with acting.person(uid):
            ctx = ToolContext(db=db, agent=agent, workspace=ws, task=None, person=uid)
            said = await TOOLS["search_library"].handler(ctx, {"query": "payroll register zz"})
            assert "do not say it does not exist" in said
            who = await TOOLS["who_handles"].handler(ctx, {"work": "count the store stock"})
        assert "Storekeeper" in who and "Store" in who


async def test_a_skill_the_agent_has_comes_with_the_request(client, llm, temporal, monkeypatch):
    o = await office(client)
    await client.get("/api/skills")  # the built-in skills are in place
    a = await new_agent(client, o, "Helper", "Operations")
    async with SessionLocal() as db:
        agent = await db.get(Agent, a["id"])
        s = await db.scalar(select(Skill).where(Skill.name == "summarise-document"))

        note = await skill_grant.fit_note(db, agent, [s])
        assert '<skill name="summarise-document">' in note and s.body[:60] in note
        # A long one is named, not pasted.
        monkeypatch.setattr(skill_grant, "FULL_CHARS", 10)
        assert "use_skill(name='summarise-document')" in await skill_grant.fit_note(db, agent, [s])
        # Limited to other agents: not this one's.
        s.agent_ids = ["ag_other"]
        assert await skill_grant.fit_note(db, agent, [s]) == ""
        await db.rollback()
    monkeypatch.setattr(skill_grant, "FULL_CHARS", 7000)

    async def one(db, *_a):
        return [await db.scalar(select(Skill).where(Skill.name == "summarise-document"))]

    monkeypatch.setattr(skill_grant, "match", one)
    r = await client.post(
        "/api/tasks",
        json={
            "title": "Summarise the supplier contract",
            "brief": "One page",
            "assignee_agent_id": a["id"],
            "start": True,
        },
        headers=csrf(client),
    )
    assert r.status_code == 201, r.text
    async with SessionLocal() as db:
        task = await db.get(Task, r.json()["id"])
        agent = await db.get(Agent, a["id"])
        first = await runtime._fit_for_task(db, task, agent)  # noqa: SLF001
        assert "<person>" in first and '<skill name="summarise-document">' in first
        assert await db.scalar(select(SkillUse.id).where(SkillUse.task_id == task.id))


async def test_every_skill_is_in_the_list(client, llm, monkeypatch):
    """Past the limit a skill was left out, and so never used."""
    o = await office(client)
    a = await new_agent(client, o, "Helper", "Operations")
    async with SessionLocal() as db:
        agent = await db.get(Agent, a["id"])
        await store.index_for(db, agent)
        names = {s.name for s in await store.visible(db, agent)}
        monkeypatch.setattr(store, "INDEX_LIMIT", 5)
        text = await store.index_for(db, agent)
        assert len(names) > 5 and all(n in text for n in names)

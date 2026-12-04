"""P155: the group's own AI servers were free: never counted, and work went on with them only.
P175 (Fitri, 4 Dec 2026: "make it count into the token as well. not free anymore"): Grey AI counts
again (allowance.GREY_FREE = False); the tests below check both the new rule and that the P155
behaviour comes back when GREY_FREE is switched on.

Fitri (1 Dec 2026): "the AI shouldn't have limits from just making reports, if used Grey AI it's
totally free cause it's self hosted, only use other than GREY AI considered as quota ... do smart
AI router where when use grey if too much using it make it auto change models or change
providers".
"""

from datetime import UTC, datetime

from sqlalchemy import select

from agentic.core.db import SessionLocal
from agentic.engine import acting, gateway
from agentic.models import LLMCall, Membership
from agentic.teams import allowance

from .conftest import csrf
from .test_agents import GOOD_KEY, llm, office, temporal  # noqa: F401
from .test_p36 import chat, twin_of
from .test_twins import staff_in


async def _own_server(client, o) -> dict:
    """A second provider on the group's own server (tier local), after the paid one."""
    p = (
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
    r = await client.put(
        "/api/ai/groups/smart",
        json={
            "members": [
                {"provider_id": o["provider"]["id"], "model_id": "m1"},
                {"provider_id": p["id"], "model_id": "m2"},
            ]
        },
        headers=csrf(client),
    )
    assert r.status_code == 200, r.text
    allowance._FREE_READY.clear()
    return p


async def test_over_the_allowance_the_work_goes_on_with_the_own_server(
    client, llm, temporal, monkeypatch
):
    monkeypatch.setattr(allowance, "GREY_FREE", True)
    o = await office(client)
    staff = await staff_in(client, o)
    try:
        twin = await twin_of(staff)
        await client.put(
            "/api/allowances/policy",
            json={"daily_tokens": 200, "roles": ["staff"]},
            headers=csrf(client),
        )
        llm.say("Three invoices are overdue.").say("The oldest is from August.")
        await chat(staff, twin["id"], "Which invoices are overdue this month?")
        await chat(staff, twin["id"], "Which one is the oldest of those invoices?")
        mine = (await staff.get("/api/me/allowance")).json()
        assert mine["over"] is True and mine["used"] == 240
        # With no own server yet: the allowance stops the chat, as before.
        reply = await chat(staff, twin["id"], "And the customer of the oldest invoice?")
        assert "allowance for today is used up" in reply
        # With the own server: the chat goes on, on it only, and it is not counted.
        await _own_server(client, o)
        llm.say("Kedai Ali.")
        reply = await chat(staff, twin["id"], "And the customer of the oldest invoice?")
        assert reply == "Kedai Ali."
        async with SessionLocal() as db:
            last = (await db.scalars(select(LLMCall).order_by(LLMCall.id.desc()).limit(1))).first()
        assert last.provider_name == "Own"
        mine = (await staff.get("/api/me/allowance")).json()
        assert mine["used"] == 240  # the own server's tokens are free
    finally:
        await staff.aclose()


async def test_p175_grey_calls_count_and_the_allowance_stops_the_chat(client, llm, temporal):
    assert allowance.GREY_FREE is False
    o = await office(client)
    p = await _own_server(client, o)
    staff = await staff_in(client, o)
    try:
        me = (await staff.get("/api/auth/me")).json()["user"]["id"]
        async with SessionLocal() as db:
            m = await db.scalar(select(Membership).where(Membership.user_id == me))
            db.add(
                LLMCall(
                    workspace_id=m.workspace_id,
                    ts=datetime.now(UTC),
                    task="agent.chat",
                    provider_id=p["id"],
                    provider_name="Own",
                    model="m2",
                    prompt_tokens=150,
                    completion_tokens=0,
                    status="ok",
                    user_id=me,
                )
            )
            await db.commit()
        # The Grey call counts now.
        assert (await staff.get("/api/me/allowance")).json()["used"] == 150
        twin = await twin_of(staff)
        await client.put(
            "/api/allowances/policy",
            json={"daily_tokens": 200, "roles": ["staff"]},
            headers=csrf(client),
        )
        llm.say("Three invoices are overdue.").say("The oldest is from August.")
        await chat(staff, twin["id"], "Which invoices are overdue this month?")
        await chat(staff, twin["id"], "Which one is the oldest of those invoices?")
        assert (await staff.get("/api/me/allowance")).json()["over"] is True
        # Grey is up, but over the allowance the chat stops all the same.
        reply = await chat(staff, twin["id"], "And the customer of the oldest invoice?")
        assert "allowance for today is used up" in reply
    finally:
        await staff.aclose()


async def test_own_server_calls_never_count(client, llm, temporal, monkeypatch):
    monkeypatch.setattr(allowance, "GREY_FREE", True)
    o = await office(client)
    p = await _own_server(client, o)
    staff = await staff_in(client, o)
    try:
        me = (await staff.get("/api/auth/me")).json()["user"]["id"]
        async with SessionLocal() as db:
            m = await db.scalar(select(Membership).where(Membership.user_id == me))
            db.add(
                LLMCall(
                    workspace_id=m.workspace_id,
                    ts=datetime.now(UTC),
                    task="agent.chat",
                    provider_id=p["id"],
                    provider_name="Own",
                    model="m2",
                    prompt_tokens=900_000,
                    completion_tokens=0,
                    status="ok",
                    user_id=me,
                )
            )
            await db.commit()
        assert (await staff.get("/api/me/allowance")).json()["used"] == 0
    finally:
        await staff.aclose()


def test_free_only_is_for_the_person_it_was_set_for():
    with acting.person("u1"):
        acting.set_free_only("u1")
        assert acting.free_only()
        with acting.person("u2"):
            assert not acting.free_only()  # someone else's work in the same context
        acting.set_free_only(None)
        assert not acting.free_only()
    acting.set_free_only(acting.POOL)
    assert acting.free_only()  # the office pool: work nobody asked for
    acting.set_free_only(None)


class _P:
    def __init__(self, pid: str, tier: str, name: str = "x"):
        self.id, self.tier, self.name = pid, tier, name


class _G:
    def __init__(self, name: str, members: list[dict]):
        self.name, self.members = name, members


def test_a_busy_own_model_hands_over_to_another_free_model_first_when_only_free_ai():
    providers = {"grey": _P("grey", "local", "Grey"), "paid": _P("paid", "paid")}
    smart = [{"provider_id": "grey", "model_id": "big"}, {"provider_id": "paid", "model_id": "p1"}]
    rows = [
        _G("smart", smart),
        _G("fast", [{"provider_id": "grey", "model_id": "small"}]),
        _G(
            "bulk",
            [
                {"provider_id": "grey", "model_id": "small"},
                {"provider_id": "grey", "model_id": "mid"},
            ],
        ),
        _G("vision", [{"provider_id": "grey", "model_id": "eye"}]),  # a media group: never spilled
    ]
    order = gateway.spill_order("smart", smart, rows, providers, free_only=True)
    assert [m["model_id"] for m in order] == ["big", "small", "mid", "p1"]
    # Normally the other free models come last, after the paid ones.
    order = gateway.spill_order("smart", smart, rows, providers, free_only=False)
    assert [m["model_id"] for m in order] == ["big", "p1", "small", "mid"]


async def test_tasks_stopped_on_the_allowance_go_on_once_the_own_server_is_up(
    client, llm, temporal, monkeypatch
):
    monkeypatch.setattr(allowance, "GREY_FREE", True)
    from agentic.agents import runtime
    from agentic.models import Approval
    from agentic.teams import free_resume

    o = await office(client)
    staff = await staff_in(client, o)
    try:
        twin = await twin_of(staff)
        me = (await staff.get("/api/auth/me")).json()["user"]["id"]
        await client.put(
            "/api/allowances/policy",
            json={"daily_tokens": 100, "roles": ["staff"]},
            headers=csrf(client),
        )
        r = await staff.post(
            "/api/tasks",
            json={
                "title": "Attendance summary",
                "brief": "Zon A, November.",
                "assignee_agent_id": twin["id"],
            },
            headers=csrf(staff),
        )
        task_id = r.json()["id"]
        async with SessionLocal() as db:
            m = await db.scalar(select(Membership).where(Membership.user_id == me))
            db.add(
                LLMCall(
                    workspace_id=m.workspace_id,
                    ts=datetime.now(UTC),
                    task="agent.chat",
                    provider_name="Good",
                    model="m1",
                    prompt_tokens=150,
                    completion_tokens=0,
                    status="ok",
                    user_id=me,
                )
            )
            await db.commit()
        step = await runtime.run_task_step(task_id)
        assert step.state == "needs_approval"
        # Nothing to release while the own server is not there.
        assert await free_resume.run(apply=True) == [(task_id, "still stopped")]
        await _own_server(client, o)
        assert await free_resume.run(apply=True) == [(task_id, "released")]
        async with SessionLocal() as db:
            a = await db.get(Approval, step.approval_id)
        assert a.status == "approved" and a.decided_by == "system"
    finally:
        await staff.aclose()


def test_the_attendance_summary_finds_the_sites_of_a_zone():
    from agentic.agents.attendance_tools import _match

    sites = [
        {
            "site": {
                "id": "s1",
                "name": "Pos Bahau",
                "code": "NS-01",
                "client": "Felda",
                "address": "Jempol",
            },
            "branchName": "Zon Jempol 4",
        },
        {
            "site": {
                "id": "s2",
                "name": "Pos Rompin",
                "code": "NS-02",
                "client": "Felda",
                "address": "Jempol",
            },
            "branchName": "Zon Jempol 4",
        },
        {
            "site": {
                "id": "s3",
                "name": "Pos Seremban",
                "code": "NS-09",
                "client": "Bank",
                "address": "Seremban",
            },
            "branchName": "Zon Seremban 1",
        },
    ]
    assert [s["site"]["id"] for s in _match(sites, "ZON JEMPOL 4")] == ["s1", "s2"]
    # A zone named without the word "zon", or written another way, still finds them.
    assert [s["site"]["id"] for s in _match(sites, "Jempol 4")] == ["s1", "s2"]
    assert [s["site"]["id"] for s in _match(sites, "kawasan seremban")] == ["s3"]
    assert _match(sites, "Kuantan") == []

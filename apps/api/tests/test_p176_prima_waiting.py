"""P176 (Fitri, 5 Dec 2026): "if approve does the approver got the notifications via email or
what so all of these need to be wired up". What waits for a person on their own Prima Home reaches
them through the office's channels (prima/waiting.py). A fake Prima answers GET /api/home per
person. Synthetic people only."""

import json

import httpx
import pytest
from sqlalchemy import select

from agentic.channels import deliver
from agentic.core.config import settings
from agentic.core.db import SessionLocal
from agentic.core.valkey import valkey
from agentic.models import PrimaLink, Workspace
from agentic.prima import autolink, org_link, org_sync, waiting
from agentic.prima import client as prima

from .conftest import csrf, setup_owner
from .test_office_roles import member

SECRET = "w" * 40


@pytest.fixture
def fake_home(monkeypatch):
    monkeypatch.setattr(settings, "prima_url", "http://prima.test:3000")
    monkeypatch.setattr(settings, "prima_secret", SECRET)
    monkeypatch.setattr(settings, "prima_workspace", "")
    monkeypatch.setattr(prima, "_TOP", {})
    monkeypatch.setattr(autolink, "on", False)
    monkeypatch.setattr(org_link, "on", False)
    monkeypatch.setattr(org_sync, "on", False)
    state: dict = {"todo": {"p-a": [], "p-b": []}, "down": set(), "asked": []}

    def handler(req: httpx.Request) -> httpx.Response:
        who = req.headers["x-office-user"]
        state["asked"].append((req.url.raw_path.decode(), who, req.headers["x-office-via"]))
        if who in state["down"]:
            return httpx.Response(503, json={"message": "busy"})
        if req.url.raw_path.decode() == "/api/alerts/mine":
            items = [
                {"key": i["title"], "tone": i["tone"], "tag": i.get("tag", ""), "title": i["title"],
                 "detail": i.get("detail", ""), "view": (i.get("go") or {}).get("view", "home")}
                for i in state["todo"].get(who, [])
            ]  # fmt: skip
            return httpx.Response(200, json={"items": items, "email": False, "teamsChannel": False})
        return httpx.Response(404, json={"message": "not here"})

    monkeypatch.setattr(prima, "transport", httpx.MockTransport(handler))
    told: list[dict] = []

    async def notify_user(db, ws, uid, title, body, url, **kw):
        told.append({"uid": uid, "title": title, "body": body, "url": url, **kw})
        return []

    async def start(ids):
        return None

    monkeypatch.setattr(deliver, "notify_user", notify_user)
    monkeypatch.setattr(deliver, "start", start)
    state["told"] = told
    return state


async def _office(client) -> tuple[str, dict[str, str]]:
    await setup_owner(client)
    bid = (await client.post("/api/branches", json={"name": "Maju"}, headers=csrf(client))).json()[
        "id"
    ]
    ids = {}
    for name in ("alice", "bob"):
        ids[name] = (await member(client, f"{name}@example.com", "staff", branch_id=bid))["member"][
            "user_id"
        ]
    async with SessionLocal() as db:
        ws = await db.scalar(select(Workspace.id))
        for name, pid in (("alice", "p-a"), ("bob", "p-b")):
            db.add(
                PrimaLink(
                    workspace_id=ws, user_id=ids[name], prima_user_id=pid, prima_name=name,
                    how="owner", linked_by="test",
                )
            )  # fmt: skip
        await db.commit()
    v = valkey()
    for uid in ids.values():
        await v.delete(f"prima:alerts-seen:{ws}:{uid}")
    return ws, ids


def _item(title: str, view: str, tab: str | None = None, tone: str = "warn") -> dict:
    go = {"view": view, **({"tab": tab} if tab else {})}
    return {"tag": "approval", "title": title, "detail": "From a guard.", "tone": tone, "go": go}


async def _round() -> dict:
    async with SessionLocal() as db:
        return await waiting.run(db)


async def test_new_waiting_work_is_told_once(client, fake_home):
    ws, ids = await _office(client)
    fake_home["todo"]["p-a"] = [_item("Leave from Ali waits for you", "hr", "leave")]

    # First round: remembers what already waits, tells nobody.
    out = await _round()
    assert out == {"prima_waiting_people": 2, "prima_waiting_told": 0}
    assert fake_home["told"] == []
    assert all(a == ("/api/alerts/mine", a[1], "person") for a in fake_home["asked"])
    assert {a[1] for a in fake_home["asked"]} == {"p-a", "p-b"}

    # A new approval for Alice: told once, on her own Prima screen; Bob hears nothing.
    fake_home["todo"]["p-a"].append(_item("Claim RM 84.20 waits for you", "money", "claims"))
    fake_home["todo"]["p-a"].append({"title": "Done already", "tone": "ok"})  # not waiting
    out = await _round()
    assert out["prima_waiting_told"] == 1
    [t] = fake_home["told"]
    assert t["uid"] == ids["alice"] and t["event"] == "approvals"
    assert t["title"] == "Prima: Claim RM 84.20 waits for you"
    assert t["url"] == "/prima#money"
    assert t["dedupe"].startswith("prima-wait:") and "Waiting for you in Prima" in t["body"]

    # Nothing new: nothing told again.
    await _round()
    assert len(fake_home["told"]) == 1


async def test_many_at_once_is_a_summary_and_prima_down_is_skipped(client, fake_home):
    ws, ids = await _office(client)
    await _round()
    fake_home["todo"]["p-b"] = [
        _item(f"Order from site {chr(65 + n)} waits", "items") for n in range(8)
    ]
    fake_home["down"].add("p-a")
    out = await _round()
    assert out["prima_waiting_people"] == 1  # Alice's Prima did not answer: skipped
    assert out["prima_waiting_told"] == waiting.MAX_EACH
    assert len(fake_home["told"]) == waiting.MAX_EACH + 1
    assert fake_home["told"][-1]["title"] == "Prima: 3 more items wait for you"
    assert fake_home["told"][-1]["url"] == "/prima#home"
    # Alice's remembered list was left alone while Prima was down.
    assert await valkey().get(f"prima:alerts-seen:{ws}:{ids['alice']}") is not None


async def test_the_switch_turns_it_off(client, fake_home):
    ws, _ = await _office(client)
    async with SessionLocal() as db:
        w = await db.get(Workspace, ws)
        w.settings = {**(w.settings or {}), waiting.SWITCH: False}
        await db.commit()
    out = await _round()
    assert out == {"prima_waiting_people": 0, "prima_waiting_told": 0}
    assert fake_home["asked"] == []


def test_screen_path_is_safe():
    # P200: upstream Prima opens '#<view>' only, so no tab part.
    assert waiting.screen_path({"go": {"view": "hr", "tab": "leave"}}) == "/prima#hr"
    assert waiting.screen_path({"go": {"view": "x/../y"}}) == "/prima#home"
    assert waiting.screen_path({}) == "/prima#home"
    assert json.dumps(waiting.waiting_items({"items": [None, {"tone": "warn"}]})) == "[]"
    [one] = waiting.waiting_items(
        {"items": [{"tone": "crit", "title": "Pay run", "view": "staffpay"}]}
    )
    assert waiting.screen_path(one) == "/prima#staffpay"


async def test_a_count_line_is_told_again_only_when_it_goes_up(client, fake_home):
    await _office(client)
    fake_home["todo"]["p-a"] = [_item("3 claims to approve", "money", "claims")]
    await _round()
    fake_home["todo"]["p-a"] = [_item("2 claims to approve", "money", "claims")]
    await _round()
    fake_home["todo"]["p-a"] = [_item("1 claim to approve", "money", "claims")]
    await _round()
    assert fake_home["told"] == []  # going down: nothing
    fake_home["todo"]["p-a"] = [_item("2 claims to approve", "money", "claims")]
    await _round()
    assert [t["title"] for t in fake_home["told"]] == ["Prima: 2 claims to approve"]

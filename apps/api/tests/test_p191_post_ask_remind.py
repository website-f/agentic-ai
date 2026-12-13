"""P191 (Fitri, 13 Dec 2026: "if any IT doings need approval put button reminds to send an email
to this user which is Zuhana for the approvals of IT"): the office emails the first approver
Prima names, only for the presser's own waiting IT ask, once every 30 minutes. Prima's answer
is faked; emails are recorded, never sent."""

import json

import pytest
from sqlalchemy import select

from agentic.api.routers import prima_post_asks as remind
from agentic.core.db import SessionLocal
from agentic.core.workspace_settings import SystemMail
from agentic.models import PrimaLink
from agentic.prima.client import Answer

from .conftest import csrf
from .test_agents import office
from .test_office_roles import member
from .test_p106_prima_opens_as import _ids


@pytest.fixture
def sent(monkeypatch):
    out: list[dict] = []

    async def send(db, workspace_id, **kw):
        out.append(kw)

    monkeypatch.setattr(remind.sendmail, "send", send)
    monkeypatch.setattr(
        remind,
        "system_mail",
        lambda settings: SystemMail(
            enabled=True, address="noreply@example.com", from_name="No Reply"
        ),
    )
    return out


def _posts(asks: list[dict]):
    body = {
        "asks": asks,
        "approvers": [
            {"id": "u-off-p191cos", "name": "Zuhana Synthetic", "post": "Chief of Staff"}
        ],
    }

    async def call(db, **kw):
        assert kw["path"] == "api/org/posts" and kw["method"] == "GET"
        return Answer(status=200, content_type="application/json", body=json.dumps(body).encode())

    return call


ASK = {
    "id": "ipa-p191-1",
    "userId": "u-x",
    "userName": "Siti Synthetic",
    "postLabel": "IT Lead",
    "reason": "Synthetic",
    "mine": True,
    "itAsk": True,
}


async def test_reminds_the_chief_of_staff_once_per_half_hour(client, sent, monkeypatch):
    await office(client)
    await member(client, "cos.p191@example.com", "admin")
    cos_id, ws = await _ids("cos.p191@example.com")
    async with SessionLocal() as db:
        db.add(
            PrimaLink(
                workspace_id=ws,
                user_id=cos_id,
                prima_user_id="u-off-p191cos",
                prima_name="Zuhana Synthetic",
                how="auto",
                linked_by="system:test",
            )
        )
        await db.commit()
    await remind.valkey().delete(remind._key(ws, ASK["id"]))
    monkeypatch.setattr(remind.client, "call", _posts([ASK]))
    r = await client.post(
        "/api/prima/post-asks/remind", json={"ask_id": ASK["id"]}, headers=csrf(client)
    )
    assert r.status_code == 200, r.text
    assert sent and sent[0]["to"] == "cos.p191@example.com" and "IT Lead" in sent[0]["html"]
    again = await client.post(
        "/api/prima/post-asks/remind", json={"ask_id": ASK["id"]}, headers=csrf(client)
    )
    assert again.status_code == 429 and len(sent) == 1
    async with SessionLocal() as db:
        assert await db.scalar(select(PrimaLink).where(PrimaLink.prima_user_id == "u-off-p191cos"))


async def test_only_your_own_waiting_it_ask(client, sent, monkeypatch):
    await office(client)
    for other in ({**ASK, "mine": False}, {**ASK, "itAsk": False}):
        monkeypatch.setattr(remind.client, "call", _posts([other]))
        r = await client.post(
            "/api/prima/post-asks/remind", json={"ask_id": ASK["id"]}, headers=csrf(client)
        )
        assert r.status_code == 404, r.text
    r = await client.post(
        "/api/prima/post-asks/remind", json={"ask_id": "bad id!"}, headers=csrf(client)
    )
    assert r.status_code in (400, 422)
    assert not sent

"""P172: a hidden internal account (an auditor). It signs in with its password and has an owner's
access, but it never shows in any people directory or usage report (Members, the org chart,
Sign-in and usage, AI usage). The server's audit log still records it."""

import httpx

from agentic import admin

from .conftest import setup_owner


async def _emails(items):
    return {i["email"] for i in items}


async def test_hidden_auditor_signs_in_but_is_not_listed(client: httpx.AsyncClient):
    await setup_owner(client)  # owner@example.com, workspace "Acme Group"

    await admin.make_auditor(
        "auditor@audit.com", password="Agentic@2026!", name="Auditor", workspace=None
    )

    # It signs in with its password alone (no Microsoft, no forced 2FA, no password change).
    r = await client.post(
        "/api/auth/login",
        json={"email": "auditor@audit.com", "password": "Agentic@2026!"},
    )
    assert r.status_code == 200, r.text
    me = r.json()
    assert "challenge" not in me  # 2FA was not demanded
    assert me["user"]["must_change_password"] is False
    assert me["role"] == "owner"

    # Back to the owner, who should never see the auditor anywhere.
    owner = await client.post(
        "/api/auth/login",
        json={"email": "owner@example.com", "password": "correct-horse-battery"},
    )
    assert owner.status_code == 200

    members = (await client.get("/api/members", params={"page": 1})).json()
    assert "auditor@audit.com" not in await _emails(members["items"])
    assert "owner@example.com" in await _emails(members["items"])
    assert members["summary"]["members"] == 1  # only the owner is counted

    chart = (await client.get("/api/members/hierarchy")).json()
    assert all(p.get("email") != "auditor@audit.com" for p in chart["people"])

    usage = (await client.get("/api/members/usage", params={"period": "30d"})).json()
    assert "auditor@audit.com" not in await _emails(usage["items"])

    ai = (await client.get("/api/ai/people-usage")).json()
    assert all(p.get("email") != "auditor@audit.com" for p in ai.get("people", []))

    # The server's own audit log still records the account was made.
    from sqlalchemy import select

    from agentic.core.db import SessionLocal
    from agentic.models import AuditLog

    async with SessionLocal() as db:
        actions = (await db.scalars(select(AuditLog.action))).all()
    assert "member.auditor_on" in actions

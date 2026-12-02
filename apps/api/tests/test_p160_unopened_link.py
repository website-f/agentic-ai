"""P160 (Fitri, 2 Dec 2026): some people's Microsoft 365 is blocked, so they could not put their
SharePoint folder link in the Library. They now send it unopened; whoever approves opens it with
their own Microsoft 365 sign-in, and the folder is synced in the approver's name."""

import pytest
from sqlalchemy import select

from agentic.agents import dispatch
from agentic.api.deps import api_error
from agentic.api.routers import linked_sources
from agentic.core.db import SessionLocal
from agentic.microsoft import access, graph
from agentic.sharepoint import library as linked
from agentic.sharepoint import links
from agentic.sharepoint.models import LinkedSource

from .conftest import csrf
from .test_agents import llm, office, temporal  # noqa: F401
from .test_office_roles import member, signed_in

LINK = "https://maju.sharepoint.com/sites/HQ/Shared%20Documents/HR%20Policies"


@pytest.fixture
def blocked(monkeypatch):
    """The asker's Microsoft 365 is not usable; the approver's opens the link once allowed."""
    state = {"approver_ok": False, "synced": []}

    async def no_ms(db, principal):
        raise api_error(409, "microsoft_not_connected", "Connect your Microsoft 365 account first.")

    async def account(db, ws, user_id):
        return None

    async def for_account(db, acct):
        return None

    async def resolve(g, url):
        return links.Item("drive-9", "item-9", "HR Policies", url, True)

    async def start(source_id):
        state["synced"].append(source_id)

    monkeypatch.setattr(linked_sources, "_my_files_graph", no_ms)
    monkeypatch.setattr(access, "personal_account_of", account)
    monkeypatch.setattr(linked, "files_ok", lambda acct: state["approver_ok"])
    monkeypatch.setattr(graph, "for_account", for_account)
    monkeypatch.setattr(links, "resolve", resolve)
    monkeypatch.setattr(dispatch, "start_linked_sync", start)
    return state


async def test_a_blocked_person_sends_the_link_and_the_approver_opens_it(
    client,
    llm,  # noqa: F811
    temporal,  # noqa: F811
    blocked,
):
    o = await office(client)
    bid = o["branch"]["id"]
    made = {
        n: await member(client, f"{n}@example.com", "staff", branch_id=bid) for n in ("sam", "mia")
    }
    ids = {k: v["member"]["user_id"] for k, v in made.items()}
    r = await client.put(
        f"/api/members/{ids['mia']}/team", json={"user_ids": [ids["sam"]]}, headers=csrf(client)
    )
    assert r.status_code == 200, r.text
    sam, mia = [
        await signed_in(f"{n}@example.com", made[n]["temp_password"]) for n in ("sam", "mia")
    ]
    try:
        r = await sam.post(
            "/api/library/linked/requests",
            json={"url": LINK, "note": "HR forms"},
            headers=csrf(sam),
        )
        assert r.status_code == 201, r.text
        req = r.json()
        assert req["status"] == "pending" and req["title"] == "HR Policies"
        assert req["approver_name"] == "Mia"
        again = await sam.post(
            "/api/library/linked/requests", json={"url": LINK}, headers=csrf(sam)
        )
        assert again.status_code == 409 and again.json()["code"] == "already_asked"

        # Mia has no Microsoft 365 with SharePoint yet: she is told to connect, nothing is linked.
        decide = {"decision": "approve", "reason": "Needed by HR"}
        r = await mia.post(f"/api/requests/{req['id']}/decide", json=decide, headers=csrf(mia))
        assert r.status_code == 409 and r.json()["code"] == "approver_needs_microsoft"
        async with SessionLocal() as db:
            assert (await db.scalars(select(LinkedSource))).all() == []

        blocked["approver_ok"] = True
        r = await mia.post(f"/api/requests/{req['id']}/decide", json=decide, headers=csrf(mia))
        assert r.status_code == 200, r.text
        async with SessionLocal() as db:
            s = (await db.scalars(select(LinkedSource))).one()
        assert s.connected_by == ids["mia"] and s.branch_id == bid
        assert (s.drive_id, s.item_id, s.name) == ("drive-9", "item-9", "HR Policies")
        assert r.json()["result_id"] == s.id and blocked["synced"] == [s.id]
    finally:
        for c in (sam, mia):
            await c.aclose()


def test_a_title_for_an_unopened_link():
    assert links.name_guess(LINK) == "HR Policies"
    assert links.name_guess("https://maju.sharepoint.com/:f:/s/HQ/EabcDEF") == "SharePoint link"
    assert (
        links.name_guess("https://maju-my.sharepoint.com/:f:/g/personal/x/Eab") == "OneDrive link"
    )

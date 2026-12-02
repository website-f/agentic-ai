"""P163 (Fitri, 2 Dec 2026: "I have a shared mailbox under my account ... add a button to add the
shared mailbox, enter the email and it is connected, like system.dev with shared mailbox
systemdeveloper"): a shared mailbox the person was given in Exchange is added under their own
Microsoft 365 account and read with their own sign-in (/users/{address}), after "Allow shared
mailboxes" once. Only one they added; it is checked with Microsoft before it is kept."""

from urllib.parse import parse_qs, urlparse

from agentic.i18n import Msg
from agentic.microsoft import graph
from agentic.microsoft.errors import GraphError

from .conftest import csrf
from .test_agents import llm, office, temporal  # noqa: F401
from .test_microsoft import connect, ms_query
from .test_p63_microsoft_signin import GRANTED, configure, sso  # noqa: F401

BOX = "systemdeveloper@pwvsb.com"


class FakeGraph:
    """Records which mailbox each call is for; `deny` mailboxes answer 403."""

    def __init__(self, root: str = "/me", log: list | None = None, deny: set | None = None):
        self.root, self.log, self.deny = root, log if log is not None else [], deny or set()

    def at(self, address: str) -> "FakeGraph":
        return FakeGraph(f"/users/{address}", self.log, self.deny)

    async def request(self, method, path, **_k):
        self.log.append(("request", self.root))
        if self.root.removeprefix("/users/") in self.deny:
            raise GraphError(Msg("Access is denied."), 403)
        return {"displayName": "Inbox", "unreadItemCount": 3}

    async def folder_messages(self, *_a, **_k):
        self.log.append(("list", self.root))
        return []

    async def create_draft(self, *_a, **_k):
        self.log.append(("draft", self.root))
        if self.root.removeprefix("/users/") in self.deny:
            raise GraphError(Msg("Access is denied."), 403)
        return {"id": "d1"}

    async def send_draft(self, *_a, **_k):
        return None


async def test_add_a_shared_mailbox_and_read_it_with_my_own_sign_in(
    client,
    llm,  # noqa: F811
    temporal,  # noqa: F811
    sso,  # noqa: F811
    monkeypatch,
):
    await office(client)
    await configure(client)
    assert ms_query(await connect(client))["ms"] == "connected"
    log: list = []
    deny: set = {"nobody@pwvsb.com"}

    async def for_account(_db, _acct):
        return FakeGraph(log=log, deny=deny)

    monkeypatch.setattr(graph, "for_account", for_account)
    h = csrf(client)

    # Not allowed yet: the page offers "Allow shared mailboxes".
    got = (await client.get("/api/m365/shared-mailboxes")).json()
    assert got["allowed"] is False and got["items"] == []
    r = await client.post("/api/m365/shared-mailboxes", json={"address": BOX}, headers=h)
    assert r.status_code == 409 and r.json()["code"] == "shared_mail_not_allowed"

    # "Allow shared mailboxes" asks Microsoft for the shared scopes and comes back to the page.
    r = await client.post(
        "/api/integrations/microsoft/connect", json={"with_shared_mail": True}, headers=h
    )
    q = parse_qs(urlparse(r.json()["url"]).query)
    assert "Mail.ReadWrite.Shared" in q["scope"][0] and "Mail.Send.Shared" in q["scope"][0]
    sso.scope = GRANTED + " Mail.ReadWrite.Shared Mail.Send.Shared"
    back = ms_query(
        await client.get(
            "/api/integrations/microsoft/callback",
            params={"state": q["state"][0], "code": "good-code"},
        )
    )
    assert (back["path"], back["app"], back["shared"], back["ms"]) == (
        "/mail",
        "mail",
        "1",
        "connected",
    )
    status = (await client.get("/api/integrations/microsoft/account")).json()
    assert status["shared_mail_ok"] is True

    # A mailbox they were not given is refused and not kept; the right one is checked and kept.
    r = await client.post(
        "/api/m365/shared-mailboxes", json={"address": "nobody@pwvsb.com"}, headers=h
    )
    assert r.status_code == 400 and r.json()["code"] == "no_access"
    r = await client.post(
        "/api/m365/shared-mailboxes", json={"address": "SystemDeveloper@pwvsb.com"}, headers=h
    )
    assert r.status_code == 201, r.text
    assert [(b["address"], b["unread"]) for b in r.json()["items"]] == [(BOX, 3)]
    r = await client.post(
        "/api/m365/shared-mailboxes", json={"address": "owner@example.com"}, headers=h
    )
    assert r.status_code == 400 and r.json()["code"] == "own_mailbox"

    # Saving the mail rules keeps the list.
    r = await client.put("/api/integrations/microsoft/account/prefs", json={}, headers=h)
    assert r.status_code == 200, r.text
    assert len((await client.get("/api/m365/shared-mailboxes")).json()["items"]) == 1

    # Its mail is read through the same sign-in, at /users/{address}; any other is refused.
    log.clear()
    assert (await client.get("/api/m365/mail")).status_code == 200
    r = await client.get("/api/m365/mail", headers={"X-M365-Mailbox": BOX})
    assert r.status_code == 200, r.text
    assert log == [("list", "/me"), ("list", f"/users/{BOX}")]
    r = await client.get("/api/m365/mail", headers={"X-M365-Mailbox": "ceo@pwvsb.com"})
    assert r.status_code == 404 and r.json()["code"] == "mailbox_not_found"

    # Sending from it without Send As says so plainly.
    deny.add(BOX)
    r = await client.post(
        "/api/m365/mail/send",
        json={"to": ["a@example.com"], "subject": "Hi", "body": "x"},
        headers={**h, "X-M365-Mailbox": BOX},
    )
    assert r.status_code == 409 and r.json()["code"] == "send_as_needed"

    # Removing it stops it showing here (nothing changes in Exchange).
    r = await client.delete(
        f"/api/m365/shared-mailboxes/{BOX}", headers={"content-type": "application/json", **h}
    )
    assert r.status_code == 200 and r.json()["items"] == []
    r = await client.get("/api/m365/mail", headers={"X-M365-Mailbox": BOX})
    assert r.status_code == 404

"""P179c (Fitri, 8 Dec 2026: "Copilot can't be used, the error says personal account, but people
already use their work account; some with a personal account get Copilot basic"):

- a person who signs in to the office with an Outlook.com address but whose Microsoft account is
  a work one is not "personal": Allow Copilot asks their work account (live: 47 such people were
  refused with "personal Microsoft accounts cannot use it");
- Copilot uses the person's WORK account (main or extra; one not known to lack the licence first);
- the state names the exact scopes still missing (live: 112 of 113 work accounts lacked only
  Mail.Read; Mail.ReadWrite does not stand in for it);
- a 403 about permissions is no_scope, a 403 about the licence is no_licence with Microsoft's
  reason; either way the engine answers the chat;
- a licence check Microsoft does not answer is not asked again on every chat.

Microsoft is faked; synthetic people only."""

from urllib.parse import parse_qs, unquote, urlparse

import httpx

from agentic.agents.tools import TOOLS, ToolContext
from agentic.core.db import SessionLocal
from agentic.core.valkey import valkey
from agentic.microsoft import app as ms_app
from agentic.microsoft import auth, copilot
from agentic.microsoft.domains import CONSUMER_TENANT
from agentic.models import MicrosoftAccount, User, Workspace

from .conftest import csrf
from .test_agents import llm, office, temporal  # noqa: F401
from .test_microsoft import GRANTED, PUBLIC, TENANT, ms, user_id  # noqa: F401
from .test_p63_microsoft_signin import sso  # noqa: F401
from .test_p147_copilot import FakeCopilot, _calls, _chat, _setup
from .test_p168_ms_personal import _open

CONNECT = "/api/integrations/microsoft/connect"
STATUS = "/api/integrations/microsoft/copilot"


async def _sign_in_email(uid: str, email: str) -> None:
    async with SessionLocal() as db:
        u = await db.get(User, uid)
        u.email = email
        await db.commit()


def _all_but_mail_read() -> str:
    """What live work accounts hold: every Copilot scope but Mail.Read (Mail.ReadWrite is there)."""
    return ms_app.with_scopes(GRANTED, tuple(s for s in ms_app.COPILOT_SCOPES if s != "Mail.Read"))


# ---------------------------------------------------------------- the "personal account" refusal


async def test_outlook_com_sign_in_with_a_work_account_may_allow_copilot(
    client,
    llm,  # noqa: F811
    temporal,  # noqa: F811
    sso,  # noqa: F811
):
    await office(client)
    ws = await _open(client)  # any organisation, personal accounts allowed, as on live
    owner, _ = await user_id("owner@example.com")
    async with SessionLocal() as db:
        db.add(
            MicrosoftAccount(
                workspace_id=ws, user_id=owner, ms_user_id="oid-work", tenant_id=TENANT,
                email="boss@maju.example.com", scopes=_all_but_mail_read(),
                status="connected", is_primary=True,
            )
        )  # fmt: skip
        await db.commit()
    await _sign_in_email(owner, "boss.home@outlook.com")
    async with SessionLocal() as db:
        # The account's own tenant decides, not the sign-in email.
        assert await auth._personal_main(db, ws, owner) is False
    h = {**csrf(client), **PUBLIC}
    r = await client.post(CONNECT, json={"with_copilot": True}, headers=h)
    assert r.status_code == 200, r.text  # was 409 "personal Microsoft accounts cannot use it"
    u = urlparse(r.json()["url"])
    q = parse_qs(u.query)
    assert u.path.split("/")[1] != "common"
    assert set(ms_app.COPILOT_SCOPES) <= set(q["scope"][0].split())
    assert q["login_hint"] == ["boss@maju.example.com"]  # the work account, not the browser's
    # A plain reconnect of that work account stays on the company's page with Teams too.
    r = await client.post(CONNECT, json={}, headers=h)
    authority, scope = (
        urlparse(r.json()["url"]).path.split("/")[1],
        parse_qs(urlparse(r.json()["url"]).query)["scope"][0],
    )
    assert authority != "common" and "Chat.Read" in scope
    # Their Copilot state names the one permission still missing.
    st = (await client.get(STATUS)).json()
    assert st["state"] == "no_scope" and st["missing"] == ["Mail.Read"]
    assert st["email"] == "boss@maju.example.com" and st["personal_only"] is False


async def test_a_personal_only_account_is_told_why(
    client,
    llm,  # noqa: F811
    temporal,  # noqa: F811
    sso,  # noqa: F811
):
    await office(client)
    ws = await _open(client)
    owner, _ = await user_id("owner@example.com")
    async with SessionLocal() as db:
        db.add(
            MicrosoftAccount(
                workspace_id=ws, user_id=owner, ms_user_id="oid-p", tenant_id=CONSUMER_TENANT,
                email="me@outlook.com", scopes=ms_app.EXTRA_SCOPES, status="connected",
                is_primary=True,
            )
        )  # fmt: skip
        await db.commit()
    st = (await client.get(STATUS)).json()
    assert st["state"] == "no_microsoft" and st["personal_only"] is True
    r = await client.post(CONNECT, json={"with_copilot": True}, headers=csrf(client))
    assert r.status_code == 409
    assert "Add another Microsoft account" in r.json()["message"]


# ---------------------------------------------------------------- which account


async def test_copilot_picks_a_work_account_not_known_to_lack_the_licence(
    client,
    llm,  # noqa: F811
    temporal,  # noqa: F811
    sso,  # noqa: F811
):
    await office(client)
    ws = await _open(client)
    owner, _ = await user_id("owner@example.com")
    full = ms_app.with_copilot(GRANTED)
    async with SessionLocal() as db:
        main = MicrosoftAccount(
            workspace_id=ws, user_id=owner, ms_user_id="oid-a", tenant_id="other-company-tid",
            email="me@other.example.com", scopes=full, status="connected", is_primary=True,
            copilot={"licensed": False, "checked_at": "2026-12-08T00:00:00+00:00", "skus": []},
        )  # fmt: skip
        personal = MicrosoftAccount(
            workspace_id=ws, user_id=owner, ms_user_id="oid-p", tenant_id=CONSUMER_TENANT,
            email="me@outlook.com", scopes=ms_app.EXTRA_SCOPES, status="connected",
            is_primary=False,
        )  # fmt: skip
        work = MicrosoftAccount(
            workspace_id=ws, user_id=owner, ms_user_id="oid-w", tenant_id=TENANT,
            email="me@maju.example.com", scopes=full, status="connected", is_primary=False,
        )  # fmt: skip
        db.add_all([main, personal])
        await db.flush()
        db.add(work)
        await db.commit()
        picked = await copilot.account_of(db, ws, owner)
        assert picked is not None and picked.id == work.id
        # Every work account known to lack it: the main one still (its state says no_licence).
        w = await db.get(MicrosoftAccount, work.id)
        w.copilot = {"licensed": False, "checked_at": "2026-12-08T00:00:00+00:00", "skus": []}
        await db.commit()
        picked = await copilot.account_of(db, ws, owner)
        assert picked is not None and picked.id == main.id


# ---------------------------------------------------------------- what Microsoft said


class Refusing(FakeCopilot):
    """Copilot's chat answers 403 with `message`."""

    def __init__(self, ms_fake, message: str) -> None:
        super().__init__(ms_fake)
        self.message = message

    def handler(self, r: httpx.Request) -> httpx.Response:
        if r.url.host == "graph.microsoft.com" and r.url.path.endswith("/chat"):
            self.chats.append(r.content)
            return httpx.Response(
                403, json={"error": {"code": "Forbidden", "message": self.message}}
            )
        return super().handler(r)


async def test_a_403_about_permissions_is_no_scope_and_the_engine_answers(
    client,
    llm,  # noqa: F811
    temporal,  # noqa: F811
    ms,  # noqa: F811
):
    s = await _setup(client, ms)
    fake = Refusing(ms, "Missing scope permissions on the request. API requires 'Mail.Read'.")
    llm.say("Engine answer.")
    body = await _chat(client, s["twin"].id, "Translate to Malay: good morning")
    assert body["reply"] == "Engine answer." and len(fake.chats) == 1
    [row] = await _calls("copilot")
    assert row.status == "error" and row.error_class == "auth"
    st = (await client.get(STATUS)).json()
    assert st["state"] == "no_scope" and "Mail.Read" in (st["reason"] or "")
    async with SessionLocal() as db:
        a = await db.get(MicrosoftAccount, s["acct"])
        assert (a.copilot or {}).get("licensed") is not False  # not mistaken for the licence


async def test_a_403_about_the_licence_is_no_licence_with_the_reason(
    client,
    llm,  # noqa: F811
    temporal,  # noqa: F811
    ms,  # noqa: F811
):
    s = await _setup(client, ms)
    fake = Refusing(ms, "The user does not have a valid Microsoft 365 Copilot license.")
    llm.say("Engine answer.")
    body = await _chat(client, s["twin"].id, "Explain what a quorum is")
    assert body["reply"] == "Engine answer." and len(fake.chats) == 1
    st = (await client.get(STATUS)).json()
    assert st["state"] == "no_licence" and st["licensed"] is False
    assert "license" in st["reason"]


def test_forbidden_kind():
    assert copilot.forbidden_kind("Forbidden: user has no Microsoft 365 Copilot licence") == (
        "licence"
    )
    assert copilot.forbidden_kind("Insufficient privileges: missing scope Mail.Read") == "scope"
    assert copilot.forbidden_kind("Admin consent is required") == "scope"
    assert copilot.forbidden_kind("Forbidden") == "licence"
    assert copilot.missing_scopes(_all_but_mail_read()) == ["Mail.Read"]
    assert copilot.missing_scopes(ms_app.with_copilot(GRANTED)) == []


# ---------------------------------------------------------------- the licence check


class NoLicenceAnswer(FakeCopilot):
    def __init__(self, ms_fake) -> None:
        super().__init__(ms_fake)
        self.asked = 0

    def handler(self, r: httpx.Request) -> httpx.Response:
        if r.url.host == "graph.microsoft.com" and r.url.path == "/v1.0/me/licenseDetails":
            self.asked += 1
            return httpx.Response(503, json={"error": {"code": "busy", "message": "later"}})
        return super().handler(r)


async def test_an_unanswered_licence_check_is_not_asked_on_every_chat(
    client,
    llm,  # noqa: F811
    temporal,  # noqa: F811
    ms,  # noqa: F811
):
    s = await _setup(client, ms)
    fake = NoLicenceAnswer(ms)
    llm.say("One.").say("Two.")
    await _chat(client, s["twin"].id, "Explain what a quorum is")
    await _chat(client, s["twin"].id, "Explain what a motion is")
    assert fake.asked == 1 and fake.chats == []
    st = (await client.get(STATUS)).json()
    assert st["state"] == "no_licence" and st["licensed"] is None
    # "Check again" asks Microsoft now.
    await client.get(STATUS, params={"fresh": True})
    assert fake.asked == 2


# ---------------------------------------------------------------- m365_search, consent message


async def test_m365_search_uses_the_work_account_beside_a_personal_main_one(
    client,
    llm,  # noqa: F811
    temporal,  # noqa: F811
    ms,  # noqa: F811
):
    s = await _setup(client, ms)
    fake = FakeCopilot(ms)
    async with SessionLocal() as db:
        main = await db.get(MicrosoftAccount, s["acct"])
        main.tenant_id, main.email, main.scopes = CONSUMER_TENANT, "boss@outlook.com", GRANTED
        work = MicrosoftAccount(
            workspace_id=s["ws"], user_id=s["uid"], ms_user_id="oid-w", tenant_id=TENANT,
            email="boss@maju.example.com", scopes=ms_app.with_copilot(GRANTED),
            status="connected", is_primary=False, token_enc=main.token_enc,
        )  # fmt: skip
        db.add(work)
        await db.commit()
    await valkey().set(f"mstok:{work.id}", "at-work", ex=600)  # its own token, cached
    async with SessionLocal() as db:
        ws = await db.get(Workspace, s["ws"])
        agent = await db.get(type(s["twin"]), s["twin"].id)
        ctx = ToolContext(db=db, agent=agent, workspace=ws, task=None, person=s["uid"])
        out = await TOOLS["m365_search"].handler(ctx, {"query": "How do I set up the VPN?"})
    assert not out.startswith("Error"), out
    assert fake.searches and "VPN (sharePoint)" in out


async def test_the_consent_refusal_names_every_permission(
    client,
    llm,  # noqa: F811
    temporal,  # noqa: F811
    ms,  # noqa: F811
):
    await _setup(client, ms, on=False)
    asked = await client.post(
        CONNECT, json={"with_copilot": True}, headers={**csrf(client), **PUBLIC}
    )
    assert asked.status_code == 200, asked.text
    state = parse_qs(urlparse(asked.json()["url"]).query)["state"][0]
    back = await client.get(
        "/api/integrations/microsoft/callback",
        params={"state": state, "error": "consent_required", "error_description": "AADSTS65001"},
    )
    where = unquote(back.headers["location"]).replace("+", " ")
    for scope in ms_app.COPILOT_SCOPES:
        assert scope in where, scope  # nothing cut off
    assert "Grant admin consent" in where

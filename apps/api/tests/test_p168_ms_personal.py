"""P168 (Fitri, 2 Dec 2026):
- a personal Microsoft account picked on the company's own sign-in page (AADSTS500202) is sent
  straight back to Microsoft's page for any account, once;
- "Allow shared mailboxes" and "Allow Copilot" sign in again the account they are for: an extra
  work account too (people whose main account is personal), never a personal one;
- Copilot uses the work account beside a personal main one;
- an extra or personal account refreshes with only what it was asked for.
Microsoft is faked; synthetic people only."""

from urllib.parse import parse_qs, urlparse

from agentic.core.db import SessionLocal
from agentic.microsoft import app as ms_app
from agentic.microsoft import auth, copilot
from agentic.microsoft.domains import CONSUMER_TENANT
from agentic.models import MicrosoftAccount

from .conftest import csrf
from .test_agents import llm, office, temporal  # noqa: F401
from .test_microsoft import TENANT, user_id
from .test_p63_microsoft_signin import anon, configure, sso  # noqa: F401

PERSONAL_REFUSED = (
    "AADSTS500202: User account '{EUII Hidden}' is a personal Microsoft account, but the client "
    "or resource applications do not have direct Microsoft account support enabled."
)


async def _open(client) -> str:
    await configure(client, tenant="organizations")  # any organisation, as on live
    _, ws_id = await user_id("owner@example.com")
    async with SessionLocal() as db:
        await ms_app.update(db, ws_id, "test", personal_accounts=True, admin_tenant=TENANT)
        await db.commit()
    return ws_id


async def test_a_personal_account_refused_on_the_company_page_goes_to_the_open_page(
    client,
    llm,  # noqa: F811
    temporal,  # noqa: F811
    sso,  # noqa: F811
):
    await office(client)
    await _open(client)
    c = anon(client)
    try:
        url = (await c.post("/api/auth/microsoft/start", json={"next": "/tasks"})).json()["url"]
        assert "/organizations/oauth2" in url  # no email typed: the work-accounts page
        state = parse_qs(urlparse(url).query)["state"][0]
        r = await c.get(
            "/api/integrations/microsoft/callback",
            params={
                "state": state,
                "error": "invalid_request",
                "error_description": PERSONAL_REFUSED,
            },
        )
        assert r.status_code == 303
        again = r.headers["location"]
        assert again.startswith("https://login.microsoftonline.com/common/oauth2/v2.0/authorize")
        q = parse_qs(urlparse(again).query)
        assert q["scope"] == ["openid profile email offline_access User.Read"]
        # Refused again on the open page: back to the sign-in page with the reason, no loop.
        r = await c.get(
            "/api/integrations/microsoft/callback",
            params={
                "state": q["state"][0],
                "error": "invalid_request",
                "error_description": PERSONAL_REFUSED,
            },
        )
        assert r.status_code == 303 and r.headers["location"].startswith("/login?")
    finally:
        await c.aclose()


async def _accounts(ws: str, owner: str) -> tuple[str, str]:
    """A personal main account and a work account connected beside it."""
    async with SessionLocal() as db:
        main = MicrosoftAccount(
            workspace_id=ws,
            user_id=owner,
            ms_user_id="oid-me-personal",
            tenant_id=CONSUMER_TENANT,
            email="me@outlook.com",
            scopes=ms_app.EXTRA_SCOPES,
            status="connected",
            is_primary=True,
        )
        work = MicrosoftAccount(
            workspace_id=ws,
            user_id=owner,
            ms_user_id="oid-me-work",
            tenant_id=TENANT,
            email="system.dev@maju.example.com",
            scopes=ms_app.EXTRA_SCOPES,
            status="connected",
            is_primary=False,
        )
        db.add_all([main, work])
        await db.commit()
        return main.id, work.id


async def test_copilot_and_shared_mailboxes_use_the_work_account_beside_a_personal_one(
    client,
    llm,  # noqa: F811
    temporal,  # noqa: F811
    sso,  # noqa: F811
):
    await office(client)
    ws = await _open(client)
    owner, _ = await user_id("owner@example.com")
    main_id, work_id = await _accounts(ws, owner)
    async with SessionLocal() as db:
        used = await copilot.account_of(db, ws, owner)
        assert used is not None and used.id == work_id
    h = csrf(client)

    # "Allow Copilot" with no account named: the work account beside the personal main one.
    r = await client.post(
        "/api/integrations/microsoft/connect", json={"with_copilot": True}, headers=h
    )
    assert r.status_code == 200, r.text
    u = urlparse(r.json()["url"])
    q = parse_qs(u.query)
    assert u.path.startswith(f"/{TENANT}/oauth2")
    assert q["login_hint"] == ["system.dev@maju.example.com"]
    assert "Mail.ReadWrite" in q["scope"][0] and "Team.ReadBasic.All" not in q["scope"][0]
    assert all(s in q["scope"][0].split() for s in ms_app.COPILOT_SCOPES)

    # "Allow shared mailboxes" for that work account.
    r = await client.post(
        "/api/integrations/microsoft/connect",
        json={"with_shared_mail": True, "account_id": work_id},
        headers=h,
    )
    q = parse_qs(urlparse(r.json()["url"]).query)
    assert "Mail.ReadWrite.Shared" in q["scope"][0] and q["login_hint"] == [
        "system.dev@maju.example.com"
    ]

    # The personal account cannot have them; nobody else's account can be named.
    r = await client.post(
        "/api/integrations/microsoft/connect",
        json={"with_shared_mail": True, "account_id": main_id},
        headers=h,
    )
    assert r.status_code == 409 and "work account" in r.json()["message"]
    r = await client.post(
        "/api/integrations/microsoft/connect",
        json={"with_shared_mail": True, "account_id": "ma_not_mine"},
        headers=h,
    )
    assert r.status_code == 404

    # The shared mailbox list says the personal one is personal.
    got = (await client.get("/api/m365/shared-mailboxes")).json()
    assert got["personal"] is True and got["account_id"] == main_id
    got = (
        await client.get("/api/m365/shared-mailboxes", headers={"X-M365-Account": work_id})
    ).json()
    assert got["personal"] is False and got["allowed"] is False


def test_an_extra_or_personal_account_refreshes_with_only_what_it_was_given():
    granted = ms_app.EXTRA_SCOPES + " Mail.ReadWrite.Shared Mail.Send.Shared"
    want = auth.refresh_scopes(ms_app.EXTRA_SCOPES, granted)
    assert "Mail.ReadWrite.Shared" in want and "Chat.Read" not in want

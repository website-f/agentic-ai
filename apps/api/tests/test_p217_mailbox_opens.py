"""P217: a company mailbox the owner gave to one person signs in as that person with Microsoft
(the Mega Jaya main mailbox opens its Company Manager's account). Only that mailbox, only that
person; their own Microsoft account stays their own. Microsoft is faked; synthetic people only."""

from sqlalchemy import select

from agentic.core import workspace_settings
from agentic.core.db import SessionLocal
from agentic.microsoft.signin import MAILBOX_OPENS
from agentic.models import Membership, MicrosoftAccount, User, Workspace

from .test_agents import llm, office, temporal  # noqa: F401
from .test_microsoft import TENANT, user_id
from .test_office_roles import member
from .test_p63_microsoft_signin import anon, configure, sign_in, sso  # noqa: F401

BOX = "hq@company.example.com"


async def _give(ws_id: str, uid: str) -> None:
    async with SessionLocal() as db:
        ws = await db.get(Workspace, ws_id)
        await workspace_settings.merge(db, ws_id, {MAILBOX_OPENS: {BOX: uid}}, ws)
        await db.commit()


def _as_box(sso) -> None:  # noqa: F811
    sso.nonce = ""
    sso.me = {"id": "oid-box", "mail": BOX, "userPrincipalName": BOX}


async def test_the_company_mailbox_opens_the_one_person_it_was_given_to(
    client, llm, temporal, sso
):
    o = await office(client)
    await member(client, "manager@example.com", "branch_manager", branch_id=o["branch"]["id"])
    await member(client, "clerk@example.com", "staff", branch_id=o["branch"]["id"])
    await configure(client)
    manager, ws_id = await user_id("manager@example.com")
    clerk, _ = await user_id("clerk@example.com")
    async with SessionLocal() as db:
        # The clerk reads the company mailbox; the manager has their own Microsoft account.
        db.add(MicrosoftAccount(workspace_id=ws_id, user_id=clerk, ms_user_id="oid-box",
                                tenant_id=TENANT, email=BOX, status="connected"))  # fmt: skip
        db.add(MicrosoftAccount(workspace_id=ws_id, user_id=manager, ms_user_id="oid-own",
                                tenant_id=TENANT, email="manager@example.com",
                                status="connected"))  # fmt: skip
        m = await db.get(Membership, (ws_id, manager))
        m.ms_oid, m.ms_tenant_id = "oid-own", TENANT
        await db.commit()

    # Not given to anyone: as before, the one who connected it.
    c = anon(client)
    try:
        _as_box(sso)
        assert (await sign_in(c, sso)).get("sso") == "done"
        assert (await c.get("/api/auth/me")).json()["user"]["email"] == "clerk@example.com"
    finally:
        await c.aclose()

    await _give(ws_id, manager)
    c = anon(client)
    try:
        _as_box(sso)
        got = await sign_in(c, sso, email=BOX)
        assert got.get("sso") == "done", got
        assert (await c.get("/api/auth/me")).json()["user"]["email"] == "manager@example.com"
        async with SessionLocal() as db:
            rows = {
                (a.user_id, a.ms_user_id): a.is_primary
                for a in (await db.scalars(select(MicrosoftAccount))).all()
            }
            # The clerk keeps their connection; the manager's own account stays the main one.
            assert rows[(clerk, "oid-box")] is True
            assert rows[(manager, "oid-own")] is True and rows[(manager, "oid-box")] is False
            m = await db.get(Membership, (ws_id, manager))
            assert (m.ms_oid, m.ms_tenant_id) == ("oid-own", TENANT)
    finally:
        await c.aclose()


async def test_a_sign_in_email_comes_first_and_a_closed_account_stays_closed(
    client, llm, temporal, sso
):
    o = await office(client)
    await member(client, "manager@example.com", "branch_manager", branch_id=o["branch"]["id"])
    await member(client, BOX, "staff", branch_id=o["branch"]["id"])
    await configure(client)
    manager, ws_id = await user_id("manager@example.com")
    await _give(ws_id, manager)
    c = anon(client)
    try:
        _as_box(sso)
        assert (await sign_in(c, sso)).get("sso") == "done"
        assert (await c.get("/api/auth/me")).json()["user"]["email"] == BOX  # its own account
    finally:
        await c.aclose()
    async with SessionLocal() as db:
        box = await db.scalar(select(User).where(User.email == BOX))
        box.email = "retired@example.invalid"
        (await db.get(User, manager)).is_active = False
        await db.commit()
    c = anon(client)
    try:
        _as_box(sso)
        assert "disabled" in (await sign_in(c, sso)).get("sso_error", "")
        assert (await c.get("/api/auth/me")).status_code == 401
    finally:
        await c.aclose()

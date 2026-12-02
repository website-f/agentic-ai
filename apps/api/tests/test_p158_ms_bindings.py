"""P158b: the Microsoft 365 a person is bound to (the sign-in link, their work email and every
account they connected) on Sign-in and usage, and the admins who manage members removing an
account or the work email (an extra account goes, the main one is disconnected; never an owner's
unless an owner does it; audited with the admin as actor and the person as target; IT support
held)."""

import csv
import io

from sqlalchemy import select, update

from agentic.core.db import SessionLocal
from agentic.microsoft.domains import CONSUMER_TENANT
from agentic.models import AuditLog, Membership, MicrosoftAccount, User

from .conftest import csrf, setup_owner
from .test_office_roles import as_role, member


async def _bind(email: str, *, oid: str | None, tenant: str | None, work: str | None, accounts):
    """The person's sign-in link, work email and Microsoft accounts, as Microsoft would leave
    them: [(email, main, status, ms_user_id, tenant)]."""
    async with SessionLocal() as db:
        u = await db.scalar(select(User).where(User.email == email))
        assert u is not None
        m = await db.scalar(select(Membership).where(Membership.user_id == u.id))
        assert m is not None
        await db.execute(
            update(Membership)
            .where(Membership.user_id == u.id)
            .values(ms_oid=oid, ms_tenant_id=tenant, work_email=work)
        )
        ids = []
        for mail, main, st, ms_uid, tid in accounts:
            a = MicrosoftAccount(
                workspace_id=m.workspace_id,
                user_id=u.id,
                ms_user_id=ms_uid,
                tenant_id=tid,
                email=mail,
                display_name=mail.split("@")[0].title(),
                status=st,
                is_primary=main,
                label="" if main else "Personal",
                last_error="Microsoft refused the refresh token." if st != "connected" else None,
            )
            db.add(a)
            await db.flush()
            ids.append(a.id)
        await db.commit()
        return u.id, ids


def _h(c) -> dict[str, str]:
    return {"content-type": "application/json", **csrf(c)}


async def _company(client) -> str:
    """A company (staff need one); the same one when asked again."""
    got = (await client.get("/api/branches")).json()
    rows = got if isinstance(got, list) else got.get("items", [])
    if rows:
        return rows[0]["id"]
    r = await client.post("/api/branches", json={"name": "Maju Sdn Bhd"}, headers=_h(client))
    return r.json()["id"]


async def _audit(action: str) -> list[AuditLog]:
    async with SessionLocal() as db:
        return list((await db.scalars(select(AuditLog).where(AuditLog.action == action))).all())


async def test_bindings_show_on_the_list_the_log_and_their_own_call(client):
    await setup_owner(client)
    await member(client, "ali@pwvsb.com", "staff", branch_id=await _company(client))
    ali, (main, extra) = await _bind(
        "ali@pwvsb.com",
        oid="oid-ali",
        tenant="tenant-pwvsb",
        work="ali.work@pwvsb.com",
        accounts=[
            ("ali@pwvsb.com", True, "connected", "oid-ali", "tenant-pwvsb"),
            ("ali.home@outlook.com", False, "reconnect_needed", "oid-home", CONSUMER_TENANT),
        ],
    )

    out = (await client.get("/api/members/usage")).json()
    row = next(r for r in out["items"] if r["email"] == "ali@pwvsb.com")
    assert (row["ms_accounts"], row["ms_trouble"], row["work_email"]) == (
        2,
        1,
        "ali.work@pwvsb.com",
    )
    owner = next(r for r in out["items"] if r["email"] == "owner@example.com")
    assert (owner["ms_accounts"], owner["work_email"]) == (0, None)

    async def emails(**params) -> list[str]:
        r = await client.get("/api/members/usage", params=params)
        assert r.status_code == 200, r.text
        return sorted(x["email"] for x in r.json()["items"])

    assert await emails(m365="has") == ["ali@pwvsb.com"]
    assert await emails(m365="trouble") == ["ali@pwvsb.com"]
    assert await emails(m365="none") == ["owner@example.com"]
    assert await emails(work_email="set") == ["ali@pwvsb.com"]
    assert await emails(work_email="none", m365="none") == ["owner@example.com"]
    r = await client.get("/api/members/usage/report.csv", params={"m365": "trouble"})
    lines = list(csv.reader(io.StringIO(r.text.lstrip("﻿"))))
    head = lines[0]
    assert [x[1] for x in lines[1:]] == ["ali@pwvsb.com"]
    assert lines[1][head.index("Work email")] == "ali.work@pwvsb.com"
    assert lines[1][head.index("Microsoft 365 accounts")] == "2"
    assert lines[1][head.index("Microsoft 365 accounts to reconnect")] == "1"

    got = (await client.get(f"/api/members/{ali}/microsoft")).json()
    assert got["signin_linked"] is True and got["signin_tenant"] == "organization"
    assert got["signin_email"] == "ali@pwvsb.com" and got["work_email"] == "ali.work@pwvsb.com"
    assert [
        (a["id"], a["main"], a["kind"], a["tenant"], a["signs_in"]) for a in got["accounts"]
    ] == [
        (main, True, "company", "organization", True),
        (extra, False, "personal", "personal", False),
    ]
    assert got["accounts"][1]["status"] == "reconnect_needed" and got["accounts"][1]["last_error"]
    log = (await client.get(f"/api/members/usage/{ali}/log")).json()
    assert log["microsoft"] == got


async def test_an_admin_removes_an_extra_account_disconnects_the_main_one_and_the_work_email(
    client,
):
    owner_id = (await setup_owner(client))["user"]["id"]
    await member(client, "ali@pwvsb.com", "staff", branch_id=await _company(client))
    ali, (main, extra) = await _bind(
        "ali@pwvsb.com",
        oid="oid-ali",
        tenant="tenant-pwvsb",
        work="ali.work@pwvsb.com",
        accounts=[
            ("ali@pwvsb.com", True, "connected", "oid-ali", "tenant-pwvsb"),
            ("ali.home@outlook.com", False, "connected", "oid-home", CONSUMER_TENANT),
        ],
    )

    r = await client.delete(f"/api/members/{ali}/microsoft-accounts/{extra}", headers=_h(client))
    assert r.status_code == 200, r.text
    assert [a["id"] for a in r.json()["accounts"]] == [main]
    async with SessionLocal() as db:
        assert await db.get(MicrosoftAccount, extra) is None
    gone = await _audit("member.microsoft_account_removed")
    assert len(gone) == 1 and gone[0].target == ali and gone[0].actor == f"user:{owner_id}"
    assert gone[0].before["email"] == "ali.home@outlook.com"

    # The main account is disconnected, not deleted (they connect it again on their page).
    r = await client.delete(f"/api/members/{ali}/microsoft-accounts/{main}", headers=_h(client))
    assert r.status_code == 200, r.text
    assert [(a["id"], a["status"]) for a in r.json()["accounts"]] == [(main, "disconnected")]
    async with SessionLocal() as db:
        acct = await db.get(MicrosoftAccount, main)
        assert acct is not None and acct.token_enc == "" and acct.status == "disconnected"
    off = await _audit("member.microsoft_account_disconnected")
    assert len(off) == 1 and off[0].target == ali
    row = next(
        x for x in (await client.get("/api/members/usage")).json()["items"] if x["user_id"] == ali
    )
    assert row["ms_accounts"] == 0  # a disconnected account is not a binding

    r = await client.delete(f"/api/members/{ali}/work-email", headers=_h(client))
    assert r.status_code == 200 and r.json()["work_email"] is None
    async with SessionLocal() as db:
        m = await db.scalar(select(Membership).where(Membership.user_id == ali))
        assert m is not None and m.work_email is None
    cleared = await _audit("member.work_email_removed")
    assert len(cleared) == 1 and cleared[0].before == {"work_email": "ali.work@pwvsb.com"}
    r = await client.delete(f"/api/members/{ali}/work-email", headers=_h(client))
    assert r.status_code == 200 and len(await _audit("member.work_email_removed")) == 1

    # Someone else's account, or one that is not there: not found.
    r = await client.delete(f"/api/members/{ali}/microsoft-accounts/ma_nope", headers=_h(client))
    assert r.status_code == 404
    r = await client.delete(f"/api/members/{owner_id}/work-email", headers=_h(client))
    assert r.status_code == 400  # their own: on their own Microsoft 365 page


async def test_who_may_see_and_remove_bindings(client):
    owner_id = (await setup_owner(client))["user"]["id"]
    staff = await as_role(client, "staff@example.com", "staff", branch_id=await _company(client))
    hr = await as_role(client, "hr@example.com", "hr")
    it = await as_role(client, "it@example.com", "it_support")
    await member(client, "ali@pwvsb.com", "staff", branch_id=await _company(client))
    try:
        ali, (extra,) = await _bind(
            "ali@pwvsb.com",
            oid=None,
            tenant=None,
            work="ali.work@pwvsb.com",
            accounts=[("ali.home@outlook.com", False, "connected", "oid-home", CONSUMER_TENANT)],
        )
        _, (owners,) = await _bind(
            "owner@example.com",
            oid="oid-owner",
            tenant="tenant-x",
            work=None,
            accounts=[("owner@example.com", True, "connected", "oid-owner", "tenant-x")],
        )
        got = (await hr.get(f"/api/members/{ali}/microsoft")).json()
        assert got["signin_linked"] is False and got["signin_email"] is None

        # Staff do not manage members.
        assert (await staff.get(f"/api/members/{ali}/microsoft")).status_code == 403
        r = await staff.delete(f"/api/members/{ali}/work-email", headers=_h(staff))
        assert r.status_code == 403
        # HR manages members, but never an owner.
        r = await hr.delete(f"/api/members/{owner_id}/microsoft-accounts/{owners}", headers=_h(hr))
        assert r.status_code == 403
        async with SessionLocal() as db:
            acct = await db.get(MicrosoftAccount, owners)
            assert acct is not None and acct.status == "connected"
        # IT support's change waits for an owner or a global admin.
        r = await it.delete(f"/api/members/{ali}/microsoft-accounts/{extra}", headers=_h(it))
        assert r.status_code == 202 and r.json()["held"] is True
        async with SessionLocal() as db:
            assert await db.get(MicrosoftAccount, extra) is not None
        # HR removes it.
        r = await hr.delete(f"/api/members/{ali}/microsoft-accounts/{extra}", headers=_h(hr))
        assert r.status_code == 200, r.text
        assert r.json()["accounts"] == []
    finally:
        for c in (staff, hr, it):
            await c.aclose()


async def test_filter_by_the_bound_account_its_domain_and_who_shares_one(client):
    """P161: who bound an account on a domain, who bound one account (and how many people did),
    and who shares an account with someone else."""
    await setup_owner(client)
    bid = await _company(client)
    for e in ("kel@gdempire.com", "sar@gdempire.com", "ali@pwvsb.com"):
        await member(client, e, "staff", branch_id=bid)
    ops = "operasi.jagroup@gdempire.com"
    await _bind(
        "kel@gdempire.com",
        oid=None,
        tenant=None,
        work=None,
        accounts=[(ops, True, "connected", "oid-ops", "tenant-gde")],
    )
    await _bind(
        "sar@gdempire.com",
        oid=None,
        tenant=None,
        work=None,
        accounts=[("Operasi.JaGroup@gdempire.com", True, "connected", "oid-ops", "tenant-gde")],
    )
    await _bind(
        "ali@pwvsb.com",
        oid=None,
        tenant=None,
        work=None,
        accounts=[
            ("ali@pwvsb.com", True, "connected", "oid-ali", "tenant-pwvsb"),
            ("old@gdempire.com", False, "disconnected", "oid-old", "tenant-gde"),
        ],
    )

    out = (await client.get("/api/members/usage")).json()
    assert [(d["domain"], d["count"]) for d in out["ms_domains"]] == [
        ("gdempire.com", 2),
        ("pwvsb.com", 1),
    ]
    assert [(a["email"], a["count"]) for a in out["ms_bound"]] == [(ops, 2), ("ali@pwvsb.com", 1)]
    kel = next(r for r in out["items"] if r["email"] == "kel@gdempire.com")
    assert kel["ms_emails"] == [ops] and kel["ms_shared"] is True

    async def emails(**params) -> list[str]:
        r = await client.get("/api/members/usage", params=params)
        assert r.status_code == 200, r.text
        return sorted(x["email"] for x in r.json()["items"])

    both = ["kel@gdempire.com", "sar@gdempire.com"]
    assert await emails(ms_domain="gdempire.com") == both  # a disconnected one does not count
    assert await emails(ms_domain="GDEMPIRE.com,pwvsb.com") == sorted([*both, "ali@pwvsb.com"])
    assert await emails(ms_account=ops) == both
    assert await emails(m365="shared") == both
    assert await emails(m365="shared", ms_domain="pwvsb.com") == []
    r = await client.get("/api/members/usage/report.csv", params={"ms_account": ops})
    lines = list(csv.reader(io.StringIO(r.text.lstrip("﻿"))))
    head = lines[0]
    assert sorted(x[1] for x in lines[1:]) == both
    assert lines[1][head.index("Microsoft 365 accounts bound")] == ops
    assert lines[1][head.index("Shares an account with others")] == "Yes"

"""P189 (Fitri, 11 Dec 2026: "syahirah is act manager but the role is global admin but in staff
posts the act is empty"): a global admin's office job title goes with their full-access Prima
account (jobTitle), so Prima puts them in the leader post it names. Plain staff never send it.
A fake Prima stands in (test_p106_prima_opens_as.FakePrima)."""

from sqlalchemy import select

from agentic.core.db import SessionLocal
from agentic.models import Membership

from .test_office_roles import member, signed_in
from .test_p106_prima_opens_as import _ids, fake  # noqa: F401
from .test_p181i_prima_self import _two_branch_office


async def _job_title(user_id: str, title: str) -> None:
    async with SessionLocal() as db:
        for m in (await db.scalars(select(Membership).where(Membership.user_id == user_id))).all():
            m.job_title = title
        await db.commit()


async def test_a_global_admin_sends_their_job_title(client, fake):  # noqa: F811
    await _two_branch_office(client)
    adm = await member(client, "act.p189@example.com", "admin")
    admin_id, _ = await _ids("act.p189@example.com")
    await _job_title(admin_id, "ACT  Director")
    c = await signed_in("act.p189@example.com", adm["temp_password"])
    try:
        assert (await c.get("/api/prima/api/me")).status_code == 200
    finally:
        await c.aclose()
    acc = [a for a in fake.accounts() if a["officeUserId"] == admin_id][-1]
    assert acc["fullAccess"] is True and acc["jobTitle"] == "ACT Director"


async def test_plain_staff_send_no_job_title(client, fake):  # noqa: F811
    o = await _two_branch_office(client)
    st = await member(client, "staff.p189@example.com", "staff", branch_id=o["branch"]["id"])
    staff_id, _ = await _ids("staff.p189@example.com")
    await _job_title(staff_id, "ACT Director")
    c = await signed_in("staff.p189@example.com", st["temp_password"])
    try:
        await c.get("/api/prima/api/me")
    finally:
        await c.aclose()
    sent = [a for a in fake.accounts() if a["officeUserId"] == staff_id]
    assert sent and all("jobTitle" not in a and "fullAccess" not in a for a in sent)

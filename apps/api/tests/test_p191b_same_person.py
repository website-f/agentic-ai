"""P191b (Fitri, 13 Dec 2026: "some of the staff posts assignment cause duplication and redundant
data"): a person with two office sign-ins is made one person in Prima: both sign-ins open one
Prima account, the other sign-in's link is "same" and is never remade. A fake Prima stands in;
Prima's merge (office-accounts.ts mergeOfficeAccounts) is faked here and tested in Prima."""

import httpx
from sqlalchemy import select

from agentic.core.db import SessionLocal
from agentic.models import PrimaLink
from agentic.prima import client as prima
from agentic.prima.same_person import names_match

from .conftest import csrf
from .test_office_roles import PW, member, signed_in
from .test_p106_prima_opens_as import _ids, fake  # noqa: F401
from .test_p181i_prima_self import _two_branch_office


def test_names_match():
    assert names_match("Najwa Fitriah", "Nur Najwa Fitriah Binti Ibrahim")
    assert names_match("NATASHA  Fazreena", "natasha fazreena")
    assert not names_match("Najwa", "Nur Najwa Fitriah")  # one word is not enough
    assert not names_match("Siti Aminah", "Siti Aishah Binti Ali")


async def _again(email: str) -> httpx.AsyncClient:
    from agentic.api.main import app

    c = httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="http://test")
    r = await c.post("/api/auth/login", json={"email": email, "password": PW})
    assert r.status_code == 200, r.text
    return c


async def _open(email: str, temp: str | None) -> None:
    c = await (signed_in(email, temp) if temp else _again(email))
    try:
        assert (await c.get("/api/prima/api/me")).status_code == 200
    finally:
        await c.aclose()


async def _link(user_id: str) -> PrimaLink:
    async with SessionLocal() as db:
        lk = await db.scalar(select(PrimaLink).where(PrimaLink.user_id == user_id))
        assert lk is not None
        return lk


async def test_two_sign_ins_become_one_prima_account(client, fake, monkeypatch):  # noqa: F811
    o = await _two_branch_office(client)
    b = {"branch_id": o["branch"]["id"]}
    a1 = await member(client, "siti.same@example.com", "staff", **b)
    a2 = await member(client, "siti.same@example.org", "staff", **b)
    id1, _ = await _ids("siti.same@example.com")
    id2, _ = await _ids("siti.same@example.org")
    await _open("siti.same@example.com", a1["temp_password"])
    await _open("siti.same@example.org", a2["temp_password"])
    assert (await _link(id1)).prima_user_id == f"u-off-{id1}"

    r = await client.get("/api/prima/same-person")
    assert r.status_code == 200, r.text
    g = next(x for x in r.json()["groups"] if {s["user_id"] for s in x["sign_ins"]} == {id1, id2})
    assert not g["done"]

    merged: list[tuple[str, str]] = []

    async def merge(from_id: str, into_id: str) -> tuple[str, str]:
        merged.append((from_id, into_id))
        return f"u-off-{id2}", f"u-off-{id1}"  # Prima kept the other sign-in's account

    monkeypatch.setattr(prima, "merge_accounts", merge)
    r = await client.post(
        "/api/prima/same-person",
        json={"main_user_id": id1, "other_user_id": id2},
        headers=csrf(client),
    )
    assert r.status_code == 200, r.text
    assert merged == [(id2, id1)]
    main, other = await _link(id1), await _link(id2)
    assert (main.prima_user_id, main.how) == (f"u-off-{id2}", "auto")
    assert (other.prima_user_id, other.how) == (f"u-off-{id2}", "same")
    g = next(
        x
        for x in (await client.get("/api/prima/same-person")).json()["groups"]
        if {s["user_id"] for s in x["sign_ins"]} == {id1, id2}
    )
    assert g["done"]

    # Opening Prima again: the main sign-in refreshes the kept account under its owner's id; the
    # other sign-in is never remade into an account of its own.
    n = len(fake.accounts())
    await _open("siti.same@example.org", None)
    assert len(fake.accounts()) == n
    assert (await _link(id2)).prima_user_id == f"u-off-{id2}"
    assert prima.account_owner_id(main) == id2


async def test_only_owner_or_admin_and_same_names(client, fake):  # noqa: F811
    o = await _two_branch_office(client)
    st = await member(client, "plain.p191b@example.com", "staff", branch_id=o["branch"]["id"])
    other = await member(client, "other.p191b@example.com", "staff", branch_id=o["branch"]["id"])
    sid, _ = await _ids("plain.p191b@example.com")
    oid, _ = await _ids("other.p191b@example.com")
    await _open("plain.p191b@example.com", st["temp_password"])
    await _open("other.p191b@example.com", other["temp_password"])
    r = await client.post(
        "/api/prima/same-person",
        json={"main_user_id": sid, "other_user_id": oid},
        headers=csrf(client),
    )
    assert r.status_code == 409 and r.json()["code"] == "names_differ"
    c = await _again("plain.p191b@example.com")
    try:
        assert (await c.get("/api/prima/same-person")).status_code == 403
    finally:
        await c.aclose()

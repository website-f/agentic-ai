"""P187 (Fitri, 11 Dec 2026: "me as a system developer should not have boundaries, i can see all,
and in all roles"): the developer's own Prima account is marked developer (Prima then lets it
prepare staff postings and View as anyone, read only). The office passes a View as choice on to
Prima only for its developer and only on reads; an admin with the CEO's access gets neither.
A fake Prima stands in (test_p106_prima_opens_as.FakePrima)."""

from .conftest import csrf
from .test_office_roles import member, signed_in
from .test_p106_prima_opens_as import _ids, fake  # noqa: F401
from .test_p181i_prima_self import _make_developer, _two_branch_office


def _view_as_calls(fake) -> list:  # noqa: F811
    return [r for r in fake.seen if "x-prima-view-as" in r.headers]


async def test_only_the_developer_views_as_and_only_reading(client, fake):  # noqa: F811
    await _two_branch_office(client)
    await _make_developer("owner@example.com")
    owner_id, _ws = await _ids("owner@example.com")
    r = await client.get("/api/prima/api/me")
    assert r.status_code == 200, r.text
    mine = [a for a in fake.accounts() if a["officeUserId"] == owner_id][-1]
    assert mine["fullAccess"] is True and mine["developer"] is True

    r = await client.get("/api/prima/api/me", headers={"x-prima-view-as": "u-fauzan"})
    assert r.status_code == 200, r.text
    sent = _view_as_calls(fake)
    assert sent and sent[-1].headers["x-prima-view-as"] == "u-fauzan"
    assert sent[-1].method == "GET"

    n = len(_view_as_calls(fake))
    r = await client.post(
        "/api/prima/api/leave", json={}, headers={**csrf(client), "x-prima-view-as": "u-fauzan"}
    )
    assert r.status_code == 403 and "read only" in r.json()["message"]
    r = await client.get("/api/prima/api/me", headers={"x-prima-view-as": "bad id!"})
    assert r.status_code == 403
    assert len(_view_as_calls(fake)) == n, "nothing refused reaches Prima"


async def test_an_admin_with_full_access_has_no_view_as(client, fake):  # noqa: F811
    await _two_branch_office(client)
    adm = await member(client, "admin.p187@example.com", "admin")
    admin_id, _ = await _ids("admin.p187@example.com")
    c = await signed_in("admin.p187@example.com", adm["temp_password"])
    try:
        assert (await c.get("/api/prima/api/me")).status_code == 200
        acc = [a for a in fake.accounts() if a["officeUserId"] == admin_id][-1]
        assert acc["fullAccess"] is True and "developer" not in acc
        r = await c.get("/api/prima/api/me", headers={"x-prima-view-as": "u-fauzan"})
        assert r.status_code == 403 and "developer" in r.json()["message"]
    finally:
        await c.aclose()
    assert not _view_as_calls(fake)

"""P187 marked the developer's own Prima account developer and passed a View as choice on to
Prima. P200: Prima is upstream's own again: its accounts service takes no developer (or CEO's
access) and Prima refuses View as through the office, so the office sends neither. An
x-prima-view-as header from the browser never reaches Prima. A fake Prima stands in
(test_p106_prima_opens_as.FakePrima)."""

from .conftest import csrf
from .test_office_roles import member, signed_in
from .test_p106_prima_opens_as import _ids, fake  # noqa: F401
from .test_p181i_prima_self import _make_developer, _two_branch_office


def _view_as_calls(fake) -> list:  # noqa: F811
    return [r for r in fake.seen if "x-prima-view-as" in r.headers]


async def test_the_developer_gets_no_extras_and_no_view_as(client, fake):  # noqa: F811
    await _two_branch_office(client)
    await _make_developer("owner@example.com")
    owner_id, _ws = await _ids("owner@example.com")
    r = await client.get("/api/prima/api/me")
    assert r.status_code == 200, r.text
    mine = [a for a in fake.accounts() if a["officeUserId"] == owner_id][-1]
    assert not {"fullAccess", "developer", "jobTitle"} & set(mine)

    r = await client.get("/api/prima/api/me", headers={"x-prima-view-as": "u-fauzan"})
    assert r.status_code == 200, r.text
    assert fake.seen[-1].headers["x-office-user"] != "u-fauzan"
    r = await client.post(
        "/api/prima/api/leave", json={}, headers={**csrf(client), "x-prima-view-as": "u-fauzan"}
    )
    assert "View as" not in r.text
    assert not _view_as_calls(fake), "View as never reaches Prima"


async def test_an_admin_sends_no_view_as_either(client, fake):  # noqa: F811
    await _two_branch_office(client)
    adm = await member(client, "admin.p187@example.com", "admin")
    admin_id, _ = await _ids("admin.p187@example.com")
    c = await signed_in("admin.p187@example.com", adm["temp_password"])
    try:
        assert (await c.get("/api/prima/api/me")).status_code == 200
        acc = [a for a in fake.accounts() if a["officeUserId"] == admin_id][-1]
        assert not {"fullAccess", "developer"} & set(acc)
        r = await c.get("/api/prima/api/me", headers={"x-prima-view-as": "u-fauzan"})
        assert r.status_code == 200, r.text
    finally:
        await c.aclose()
    assert not _view_as_calls(fake)

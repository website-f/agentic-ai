"""P200: Prima is upstream's own: its accounts service takes no developer mark (or CEO's access),
so the office sends none. P203: Prima's own View as (read only) is on, as on staging: the office
passes the choice on beside the person's own signed account, and Prima alone decides who may.
A fake Prima stands in (test_p106_prima_opens_as.FakePrima)."""

from agentic.prima.client import own_account_id

from .test_office_roles import member, signed_in
from .test_p106_prima_opens_as import _ids, fake  # noqa: F401
from .test_p181i_prima_self import _make_developer, _two_branch_office


def _view_as_calls(fake) -> list:  # noqa: F811
    return [r for r in fake.seen if "x-prima-view-as" in r.headers]


async def test_the_developer_gets_no_extras_and_prima_decides_view_as(client, fake):  # noqa: F811
    await _two_branch_office(client)
    await _make_developer("owner@example.com")
    owner_id, _ws = await _ids("owner@example.com")
    r = await client.get("/api/prima/api/me")
    assert r.status_code == 200, r.text
    mine = [a for a in fake.accounts() if a["officeUserId"] == owner_id][-1]
    assert not {"fullAccess", "developer", "jobTitle"} & set(mine)

    r = await client.get("/api/prima/api/me", headers={"x-prima-view-as": "u-fauzan"})
    assert r.status_code == 200, r.text
    sent = fake.seen[-1].headers
    assert sent["x-prima-view-as"] == "u-fauzan" and sent["x-office-user"] == own_account_id(
        owner_id
    )
    fake.seen.clear()
    r = await client.get("/api/prima/api/me", headers={"x-prima-view-as": "u x; drop"})
    assert r.status_code == 200 and not _view_as_calls(fake), "only a plain account id"


async def test_an_admin_s_choice_never_changes_who_signs(client, fake):  # noqa: F811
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
    assert [r.headers["x-office-user"] for r in _view_as_calls(fake)] == [own_account_id(admin_id)]

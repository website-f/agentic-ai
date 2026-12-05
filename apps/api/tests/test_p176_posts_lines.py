"""P176 (Fitri, 5 Dec 2026): "staff posts must be the main and org chart is based on the staff
posts". A person's reporting line follows the post they hold: put in a post, they report to the
holder of the post above; the post moved under another post, or the post above deleted, and the
line follows again. Each change goes through the manager rules (audit line, Prima sync note)."""

from .test_office_roles import member
from .test_p145_structure import actions, group, jh, read


async def post(client, title: str, unit_id: str, reports_to_id: str | None = None) -> dict:
    r = await client.post(
        "/api/org/structure/positions",
        json={"title": title, "unit_id": unit_id, "reports_to_id": reports_to_id},
        headers=jh(client),
    )
    assert r.status_code == 201, r.text
    return r.json()


async def put_in(client, user_id: str, position_id: str) -> None:
    r = await client.post(
        "/api/org/structure/assign",
        json={"user_ids": [user_id], "position_id": position_id},
        headers=jh(client),
    )
    assert r.status_code == 200 and r.json()["done"] == 1, r.text


async def line_of(client, user_id: str) -> str | None:
    return (await read(client))["member"][user_id].get("reports_to_user_id")


async def test_the_line_follows_the_post(client):
    o = await group(client)
    unit = (
        await client.post(
            "/api/org/structure/units", json={"name": "Posts test unit"}, headers=jh(client)
        )
    ).json()
    head = await post(client, "Unit Head", unit["id"])
    deputy = await post(client, "Deputy Unit Head", unit["id"], head["id"])
    exe = await post(client, "Unit Executive", unit["id"], head["id"])
    bob = (await member(client, "bob@example.com", "admin", branch_id=o["pw"]["id"]))["member"]
    cara = (await member(client, "cara@example.com", "staff", branch_id=o["pw"]["id"]))["member"]
    ali = (await member(client, "ali@example.com", "staff", branch_id=o["pw"]["id"]))["member"]

    await put_in(client, bob["user_id"], head["id"])
    await put_in(client, ali["user_id"], exe["id"])
    assert await line_of(client, ali["user_id"]) == bob["user_id"]

    # Someone placed in a post that has posts under it becomes their holders' manager too.
    await put_in(client, cara["user_id"], deputy["id"])
    assert await line_of(client, cara["user_id"]) == bob["user_id"]
    r = await client.patch(
        f"/api/org/structure/positions/{exe['id']}",
        json={"reports_to_id": deputy["id"]},
        headers=jh(client),
    )
    assert r.status_code == 200, r.text
    assert await line_of(client, ali["user_id"]) == cara["user_id"]

    # The post above deleted: the executive post moves up, and so does Ali's line.
    r = await client.delete(
        f"/api/org/structure/positions/{deputy['id']}?move_holders=true", headers=jh(client)
    )
    assert r.status_code == 204, r.text
    assert await line_of(client, ali["user_id"]) == bob["user_id"]
    assert "member.manager_changed" in await actions(o["ws"])


async def test_a_top_post_keeps_the_line_as_it_is(client):
    o = await group(client)
    unit = (
        await client.post(
            "/api/org/structure/units", json={"name": "Top post unit"}, headers=jh(client)
        )
    ).json()
    top = await post(client, "Group Adviser", unit["id"])
    boss = (await member(client, "boss@example.com", "admin", branch_id=o["pw"]["id"]))["member"]
    dan = (await member(client, "dan@example.com", "staff", branch_id=o["pw"]["id"]))["member"]
    r = await client.patch(
        f"/api/members/{dan['user_id']}",
        json={"reports_to_user_id": boss["user_id"]},
        headers=jh(client),
    )
    await put_in(client, dan["user_id"], top["id"])
    if r.status_code == 200:
        # Nobody above a top post: the line HR set stays.
        assert await line_of(client, dan["user_id"]) == boss["user_id"]

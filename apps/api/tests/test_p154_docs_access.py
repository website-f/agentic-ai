"""P154: the Library, Forms and AI reports are Prima screens; Prima access decides who has them.

Fitri (1 Dec 2026): "now library is in prima side so the user permission on this is on prima and
the permission editor must be updated for the admins to determine their access".
"""

from agentic.core.access import DOCS, docs_allows, docs_given
from agentic.prima import modules, screen_access


def test_office_people_have_all_three_unless_hidden():
    assert docs_given("agentic", "staff", None, None) == set(DOCS)
    assert docs_given("agentic", "staff", None, {"hide": ["library"]}) == {"forms", "aireports"}
    assert docs_given("agentic", "hod", None, {"add": [], "hide": ["forms", "aireports"]}) == {
        "library"
    }


def test_prima_only_people_have_none_until_added():
    assert docs_given("prima_only", "staff", None, None) == frozenset()
    assert docs_given("prima_only", "staff", None, {"hide": ["library"]}) == frozenset()
    assert docs_given("prima_only", "staff", None, {"add": ["library", "forms"]}) == {
        "library",
        "forms",
    }


def test_a_chosen_list_holds_them_like_any_screen():
    assert docs_given("agentic", "staff", ["ops", "library"], None) == {"library"}
    assert docs_given("prima_only", "staff", ["aireports"], None) == {"aireports"}
    assert docs_given("agentic", "staff", [], {"add": ["library"]}) == frozenset()


def test_owners_always_have_them():
    assert docs_given("agentic", "owner", ["ops"], {"hide": list(DOCS)}) == set(DOCS)
    # An owner is never Prima only (core/access.is_prima_only).
    assert docs_given("prima_only", "owner", None, None) == set(DOCS)


def test_prima_only_calls_follow_the_screens_given():
    lib = frozenset({"library"})
    assert docs_allows("GET", "/api/files", lib)
    assert docs_allows("GET", "/api/files/abc/download", lib)
    assert docs_allows("POST", "/api/files/move", lib)
    assert docs_allows("GET", "/api/library/search", lib)
    assert docs_allows("GET", "/api/documents/d1", lib)
    assert docs_allows("POST", "/api/desk/files", lib)
    assert not docs_allows("GET", "/api/forms", lib)
    assert not docs_allows("GET", "/api/reports", lib)
    # Never the office's other parts: agents, chat, tasks, members, settings.
    # (The agents list only, for the Documents tab's made-by-an-agent filter.)
    assert docs_allows("GET", "/api/agents", lib)
    for path in ("/api/agents/a1", "/api/tasks", "/api/members", "/api/desk/ask", "/api/settings"):
        assert not docs_allows("GET", path, frozenset(DOCS)), path
    assert docs_allows("POST", "/api/form-submissions", frozenset({"forms"}))
    assert docs_allows("GET", "/api/reports/r1", frozenset({"aireports"}))
    assert not docs_allows("GET", "/api/files", frozenset())
    # A look-alike prefix is not the Library.
    assert not docs_allows("GET", "/api/filesystem", lib)


def test_they_are_prima_screens_in_the_catalog():
    ids = modules.ids()
    for d in DOCS:
        assert d in ids
    # They make no Prima calls (they call the office), so Prima's own checks never see them.
    for d in DOCS:
        assert modules.catalog()["calls"][d] == []  # type: ignore[index]


def test_a_chosen_list_with_them_needs_nothing_from_prima():
    e = screen_access.explain("pwvsb_officer", None, ["library", "forms"])
    assert "library" in e.screens and "forms" in e.screens
    assert not [n for n in e.needs if n.screen in DOCS]


# ---------------------------------------------------------------- with a server

import pytest  # noqa: E402

from .conftest import csrf  # noqa: E402
from .test_agents import office  # noqa: E402
from .test_office_roles import member, signed_in  # noqa: E402


@pytest.mark.asyncio
async def test_an_admin_opens_the_library_to_a_prima_only_person(client):
    o = await office(client)
    bid = o["branch"]["id"]
    m = await member(client, "nadia@example.com", "staff", branch_id=bid, access="prima_only")
    uid = m["member"]["user_id"]
    assert m["member"]["docs_screens"] == []
    c = await signed_in("nadia@example.com", m["temp_password"])
    try:
        r = await c.get("/api/files")
        assert r.status_code == 403 and r.json()["code"] == "prima_only"
        # The owner switches the Library on for them (the member page's Library card).
        r = await client.put(
            f"/api/members/{uid}/library", json={"screens": {"library": True}}, headers=csrf(client)
        )
        assert r.status_code == 200, r.text
        assert r.json()["docs_screens"] == ["library"]
        # From their next call: the Library's calls answer; Forms, reports and the rest stay closed.
        assert (await c.get("/api/files")).status_code == 200
        assert (await c.get("/api/files/tree", params={"branch_id": bid})).status_code == 200
        for path in ("/api/forms", "/api/reports", "/api/tasks", "/api/members"):
            r = await c.get(path)
            assert r.status_code == 403 and r.json()["code"] == "prima_only", path
        # And off again.
        r = await client.put(
            f"/api/members/{uid}/library",
            json={"screens": {"library": False}},
            headers=csrf(client),
        )
        assert r.status_code == 200 and r.json()["docs_screens"] == []
        assert (await c.get("/api/files")).status_code == 403
    finally:
        await c.aclose()


@pytest.mark.asyncio
async def test_office_people_keep_them_unless_switched_off(client):
    o = await office(client)
    bid = o["branch"]["id"]
    m = await member(client, "farid@example.com", "staff", branch_id=bid)
    uid = m["member"]["user_id"]
    assert m["member"]["docs_screens"] == ["library", "forms", "aireports"]
    r = await client.put(
        f"/api/members/{uid}/library",
        json={"screens": {"forms": False, "aireports": False}},
        headers=csrf(client),
    )
    assert r.status_code == 200 and r.json()["docs_screens"] == ["library"]
    assert r.json()["prima_hide"] == ["forms", "aireports"]
    # Nobody switches their own; staff never switch anyone's.
    c = await signed_in("farid@example.com", m["temp_password"])
    try:
        r = await c.put(
            f"/api/members/{uid}/library", json={"screens": {"forms": True}}, headers=csrf(c)
        )
        assert r.status_code in (400, 403)
    finally:
        await c.aclose()

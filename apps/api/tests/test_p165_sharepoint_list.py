"""P165 (Fitri, 2 Dec 2026: "Share url does not point to a drive item ... but I can open the
SharePoint link"): people paste SharePoint Lists (/sites/X/Lists/Checklist/AllItems.aspx), which are
rows, not files. A list is found by its address (or a list's sharing link), and read into the
Library as one entry: its visible columns and rows as text, read again only when it changed."""

from sqlalchemy import select

from agentic.core.db import SessionLocal
from agentic.models import KnowledgeChunk
from agentic.sharepoint import library, links
from agentic.sharepoint.models import LinkedFile, LinkedSource

from .test_agents import llm, office, temporal  # noqa: F401
from .test_microsoft import user_id

LIST_URL = "https://maju.sharepoint.com/sites/HQ/Lists/Checklist%20Harian/AllItems.aspx"


class FakeGraph:
    """Answers the calls a list needs; `modified` is the list's last change."""

    def __init__(self) -> None:
        self.modified = "2026-12-02T01:00:00Z"
        self.calls: list[str] = []

    async def request(self, method, path, params=None, **_k):
        self.calls.append(path)
        if path == "/sites/maju.sharepoint.com:/sites/HQ":
            return {"id": "site-1"}
        if path == "/sites/site-1/lists":
            return {
                "value": [
                    {
                        "id": "list-0",
                        "name": "Tasks",
                        "webUrl": "https://maju.sharepoint.com/sites/HQ/Lists/Tasks",
                    },
                    {
                        "id": "list-1",
                        "name": "Checklist Harian",
                        "displayName": "Checklist Harian",
                        "webUrl": "https://maju.sharepoint.com/sites/HQ/Lists/Checklist%20Harian",
                        "lastModifiedDateTime": self.modified,
                    },
                ]
            }
        if path == "/sites/site-1/lists/list-1":
            return {
                "id": "list-1",
                "displayName": "Checklist Harian",
                "webUrl": "https://maju.sharepoint.com/sites/HQ/Lists/Checklist%20Harian",
                "lastModifiedDateTime": self.modified,
            }
        if path == "/sites/site-1/lists/list-1/columns":
            return {
                "value": [
                    {"name": "Title", "displayName": "Task"},
                    {"name": "Status", "displayName": "Status"},
                    {"name": "Done", "displayName": "Done"},
                    {"name": "ContentType", "displayName": "Content type"},
                    {"name": "Secret", "displayName": "Hidden one", "hidden": True},
                ]
            }
        if path == "/sites/site-1/lists/list-1/items":
            return {
                "value": [
                    {
                        "fields": {
                            "Title": "Check the main gate",
                            "Status": "Daily",
                            "Done": True,
                            "Secret": "x",
                        }
                    },
                    {"fields": {"Title": "Lock the armoury", "Status": "Nightly", "Done": False}},
                ]
            }
        raise AssertionError(f"unexpected call {path}")


async def test_a_list_link_is_found_by_its_address():
    assert links.list_target(LIST_URL) == ("maju.sharepoint.com", "/sites/HQ", "Checklist Harian")
    assert links.provider_of(LIST_URL) == "sharepoint_list"
    assert links.is_list_link("https://maju.sharepoint.com/:l:/s/HQ/EabcDEF")
    assert links.list_target("https://maju.sharepoint.com/sites/HQ/Shared%20Documents/SOP") is None
    g = FakeGraph()
    item = await links.resolve(g, LIST_URL)
    assert (item.drive_id, item.item_id, item.name, item.is_list) == (
        "site-1",
        "list-1",
        "Checklist Harian",
        True,
    )
    found = await links.walk(g, item)
    assert [f.item_id for f in found.files] == ["list-1"]
    text, rows, capped = await links.list_text(g, "site-1", "list-1", "Checklist Harian")
    assert rows == 2 and capped is False
    assert "1. Task: Check the main gate | Status: Daily | Done: Yes" in text
    assert "Hidden one" not in text and "Content type" not in text


async def test_a_linked_list_syncs_into_the_library(client, llm, temporal, monkeypatch):  # noqa: F811
    await office(client)
    owner, ws = await user_id("owner@example.com")
    g = FakeGraph()

    async def graph_for(_db, _src):
        return g

    monkeypatch.setattr(library, "graph_for", graph_for)
    async with SessionLocal() as db:
        src = LinkedSource(
            workspace_id=ws,
            connected_by=owner,
            connected_by_name="Owner",
            provider="sharepoint_list",
            drive_id="site-1",
            item_id="list-1",
            is_folder=False,
            name="Checklist Harian",
            web_url=LIST_URL,
        )
        db.add(src)
        await db.commit()
        sid = src.id

    async with SessionLocal() as db:
        res = await library.sync_source(db, sid)
    assert (res.status, res.read) == ("ready", 1)
    async with SessionLocal() as db:
        lf = (await db.scalars(select(LinkedFile).where(LinkedFile.source_id == sid))).one()
        assert lf.status == "indexed" and lf.passages >= 1
        body = " ".join(
            (
                await db.scalars(
                    select(KnowledgeChunk.text).where(KnowledgeChunk.source_id == lf.id)
                )
            ).all()
        )
        assert "Lock the armoury" in body
        assert (await db.get(LinkedSource, sid)).status == "ready"

    # Unchanged list: not read again.
    g.calls.clear()
    async with SessionLocal() as db:
        res = await library.sync_source(db, sid)
    assert res.unchanged == 1 and "/sites/site-1/lists/list-1/items" not in g.calls


async def test_a_list_linked_as_a_folder_before_is_read_as_a_list(
    client, llm, temporal, monkeypatch
):  # noqa: F811
    """P171: lists linked before P165 were kept as folders (provider "sharepoint"); Microsoft then
    answered "The provided drive id appears to be malformed". They are read as lists now."""
    await office(client)
    owner, ws = await user_id("owner@example.com")
    g = FakeGraph()

    async def graph_for(_db, _src):
        return g

    monkeypatch.setattr(library, "graph_for", graph_for)
    async with SessionLocal() as db:
        src = LinkedSource(
            workspace_id=ws,
            connected_by=owner,
            connected_by_name="Owner",
            provider="sharepoint",
            drive_id="site-1",
            item_id="list-1",
            is_folder=True,
            name="Checklist Harian",
            web_url=LIST_URL,
            status="error",
        )
        db.add(src)
        await db.commit()
        sid = src.id
    async with SessionLocal() as db:
        res = await library.sync_source(db, sid)
    assert (res.status, res.read) == ("ready", 1)
    async with SessionLocal() as db:
        s = await db.get(LinkedSource, sid)
        assert (s.provider, s.is_folder, s.status) == ("sharepoint_list", False, "ready")

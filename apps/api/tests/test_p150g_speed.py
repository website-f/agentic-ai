"""P150g: speed (Fitri, 29 Nov 2026: "make sure all systems from Prima to Agentic load super fast,
execute fast, queries fast").

- The Files list, the SOP list and the Approvals list make the same number of queries for 5
  rows as for 40, with the same names in each row as before (company, agent, task, scope).
- Settings > Your data counts every table in a few statements, with the same counts.
- The status card answers from its last checks while new ones are asked behind it.
- The Microsoft approvals list waits a bounded time for accounts it has not read yet; the rest
  keep reading behind and fill in the next ask.
- The event-loop watchdog names the code that holds the loop.

Synthetic people and companies only (example.com).
"""

import asyncio
import time
from datetime import UTC, datetime, timedelta
from types import SimpleNamespace

from sqlalchemy import insert, select, text

from agentic.api.routers import system
from agentic.core.db import SessionLocal
from agentic.erasure import inventory
from agentic.microsoft import org_approvals
from agentic.models import (
    SOP,
    Agent,
    Approval,
    Branch,
    Department,
    DocFile,
    Document,
    Membership,
    Task,
)
from agentic.obs import loop_watch

from .conftest import setup_owner
from .test_p148_db_speed import counting


async def _owner(client) -> tuple[str, str]:
    await setup_owner(client)
    async with SessionLocal() as db:
        m = (await db.scalars(select(Membership))).one()
        return m.workspace_id, m.user_id


async def _companies(ws: str, n: int = 4) -> None:
    async with SessionLocal() as db:
        await db.execute(
            insert(Branch),
            [
                {"id": f"br-g{i}", "workspace_id": ws, "name": f"Co {i}", "slug": f"co-g{i}"}
                for i in range(n)
            ],
        )
        await db.execute(
            insert(Department),
            [
                {
                    "id": f"dp-g{i}",
                    "workspace_id": ws,
                    "branch_id": f"br-g{i}",
                    "name": f"Ops {i}",
                    "slug": "ops",
                    "position": 1,
                }
                for i in range(n)
            ],
        )
        await db.execute(
            insert(Agent),
            [
                {
                    "id": f"ag-g{i}",
                    "workspace_id": ws,
                    "branch_id": f"br-g{i}",
                    "slug": f"helper-{i}",
                    "name": f"Helper {i}",
                    "role": "Assistant",
                    "tools": {},
                    "sop_ids": [],
                }
                for i in range(n)
            ],
        )
        await db.commit()


async def _work(ws: str, owner: str, start: int, n: int) -> None:
    """n tasks, each with a file (company, agent, task, a document for every other one) and a
    pending approval."""
    now = datetime.now(UTC)
    async with SessionLocal() as db:
        await db.execute(
            insert(Task),
            [
                {
                    "id": f"tk-g{k}",
                    "workspace_id": ws,
                    "branch_id": f"br-g{k % 4}",
                    "title": f"Task {k}",
                    "status": "review",
                    "assignee_agent_id": f"ag-g{k % 4}",
                    "created_by": f"user:{owner}",
                }
                for k in range(start, start + n)
            ],
        )
        await db.execute(
            insert(Document),
            [
                {
                    "id": f"dc-g{k}",
                    "workspace_id": ws,
                    "title": f"Letter {k}",
                    "kind": "letter",
                    "status": "review",
                    "created_by": f"user:{owner}",
                }
                for k in range(start, start + n)
                if k % 2 == 0
            ],
        )
        await db.execute(
            insert(DocFile),
            [
                {
                    "id": f"fl-g{k}",
                    "workspace_id": ws,
                    "branch_id": f"br-g{k % 4}",
                    "agent_id": f"ag-g{k % 4}",
                    "task_id": f"tk-g{k}",
                    "document_id": f"dc-g{k}" if k % 2 == 0 else None,
                    "name": f"file{k}.pdf",
                    "mime": "application/pdf",
                    "size": 100 + k,
                    "status": "ready",
                    "created_by": f"user:{owner}",
                    "created_at": now - timedelta(minutes=k),
                }
                for k in range(start, start + n)
            ],
        )
        await db.execute(
            insert(Approval),
            [
                {
                    "id": f"apv-g{k}",
                    "workspace_id": ws,
                    "task_id": f"tk-g{k}",
                    "agent_id": f"ag-g{k % 4}",
                    "tool_name": "send_email",
                    "tool_call_id": f"c{k}",
                    "status": "pending",
                    "created_at": now - timedelta(minutes=k),
                    "expires_at": now + timedelta(days=1),
                }
                for k in range(start, start + n)
            ],
        )
        await db.commit()


async def _sops(ws: str, start: int, n: int) -> None:
    scopes = ("workspace", "branch", "department", "library")
    async with SessionLocal() as db:
        await db.execute(
            insert(SOP),
            [
                {
                    "id": f"sp-g{k}",
                    "workspace_id": ws,
                    "scope": scopes[k % 4],
                    "scope_id": f"br-g{k % 4}"
                    if k % 4 == 1
                    else f"dp-g{k % 4}"
                    if k % 4 == 2
                    else None,
                    "title": f"Procedure {k:03d}",
                    "body": "Step one.",
                }
                for k in range(start, start + n)
            ],
        )
        await db.commit()


async def _queries(client, path: str) -> tuple[int, list]:
    with counting() as seen:
        r = await client.get(path)
    assert r.status_code == 200, r.text
    return len(seen), r.json()


async def test_lists_do_not_ask_per_row(client):
    ws, owner = await _owner(client)
    await _companies(ws)
    await _work(ws, owner, 0, 5)
    await _sops(ws, 0, 5)
    few = {p: await _queries(client, p) for p in ("/api/files", "/api/sops", "/api/approvals")}
    await _work(ws, owner, 5, 35)
    await _sops(ws, 5, 35)
    many = {p: await _queries(client, p) for p in few}
    for p in few:
        assert many[p][0] == few[p][0], (p, few[p][0], many[p][0])
        assert many[p][0] <= 8, (p, many[p][0])
    assert len(many["/api/files"][1]) == 40
    assert len(many["/api/approvals"][1]) == 40
    assert len(many["/api/sops"][1]) == 40

    files = {f["id"]: f for f in many["/api/files"][1]}
    f = files["fl-g6"]
    assert (f["branch_name"], f["agent_name"], f["task_title"]) == ("Co 2", "Helper 2", "Task 6")
    assert f["agent_color"]
    assert f["review_status"] is not None  # a document under review
    assert files["fl-g7"]["review_status"] is None  # no document

    aps = {a["id"]: a for a in many["/api/approvals"][1]}
    assert (aps["apv-g9"]["task_title"], aps["apv-g9"]["agent_name"]) == ("Task 9", "Helper 1")

    labels = {s["id"]: s["scope_label"] for s in many["/api/sops"][1]}
    assert labels["sp-g0"] == "Every company"
    assert labels["sp-g1"] == "Co 1"
    assert labels["sp-g2"] == "Ops 2, Co 2"
    assert labels["sp-g3"] == "Library (attach to agents)"


async def test_one_file_and_removed_places(client):
    """A single file reads its text as before; an SOP whose company or department is gone
    says so."""
    ws, owner = await _owner(client)
    await _companies(ws)
    await _work(ws, owner, 0, 2)
    async with SessionLocal() as db:
        await db.execute(text("UPDATE files SET text = 'hello world' WHERE id = 'fl-g0'"))
        await db.execute(
            insert(SOP),
            [
                {"id": "sp-x1", "workspace_id": ws, "scope": "branch", "scope_id": "br-gone",
                 "title": "Old company", "body": ""},
                {"id": "sp-x2", "workspace_id": ws, "scope": "department", "scope_id": "dp-gone",
                 "title": "Old dept", "body": ""},
            ],
        )  # fmt: skip
        await db.commit()
    r = await client.get("/api/files/fl-g0")
    assert r.status_code == 200, r.text
    assert (r.json()["text"], r.json()["text_length"], r.json()["branch_name"]) == (
        "hello world",
        11,
        "Co 0",
    )
    labels = {s["id"]: s["scope_label"] for s in (await client.get("/api/sops")).json()}
    assert (labels["sp-x1"], labels["sp-x2"]) == ("Removed branch", "Removed department")


async def test_your_data_counts_in_few_statements(client):
    ws, owner = await _owner(client)
    await _companies(ws)
    await _work(ws, owner, 0, 6)
    async with SessionLocal() as db:
        sch = await inventory.schema(db)
        naive: dict[str, int] = {}
        for name, t in sch.tables.items():
            n = int(
                await db.scalar(
                    text(f"SELECT count(*) FROM {name} WHERE {t.owned_sql}"),  # noqa: S608
                    {"ws": ws},
                )
                or 0
            )
            if n:
                naive[name] = n
        with counting() as seen:
            got = await inventory.counts(db, ws, sch)
        assert len(seen) <= -(-(len(sch.tables) + 1) // inventory.COUNTS_PER_QUERY)
        assert got.pop("workspaces") == 1
        assert got.pop("users") == 1
        assert got == naive
        assert got["files"] == 6 and got["tasks"] == 6
        cached = await inventory.schema_cached(db)
        assert await inventory.schema_cached(db) is cached  # kept while the migration stands
    with counting() as seen:
        r = await client.get("/api/workspace/data")
    assert r.status_code == 200, r.text
    assert r.json()["members"]["total"] == 1
    assert len(seen) < 25, len(seen)


async def test_status_checks_refresh_behind(monkeypatch):
    loop = asyncio.get_running_loop()
    old = [SimpleNamespace(name="Worker", ok=True)]
    started = asyncio.Event()
    release = asyncio.Event()

    async def slow_checks():
        started.set()
        await release.wait()
        system._CHECKS = (loop.time(), ["fresh"])
        return ["fresh"]

    monkeypatch.setattr(system, "_run_checks", slow_checks)
    monkeypatch.setattr(system, "_REFRESH", None)
    # Older than the TTL, younger than the stale limit: the last ones at once, fresh ones behind.
    monkeypatch.setattr(system, "_CHECKS", (loop.time() - system._CHECKS_TTL - 1, old))
    t = time.perf_counter()
    assert await system._shared_checks() is old
    assert time.perf_counter() - t < 0.5
    await asyncio.wait_for(started.wait(), 2)
    assert await system._shared_checks() is old  # one refresh at a time, still the old ones
    release.set()
    await asyncio.wait_for(asyncio.shield(system._REFRESH), 2)
    assert await system._shared_checks() == ["fresh"]
    # Far too old (or none): the card waits for fresh checks.
    release2 = asyncio.Event()
    release2.set()
    monkeypatch.setattr(system, "_CHECKS", (loop.time() - system._CHECKS_STALE_MAX - 1, old))
    assert await system._shared_checks() == ["fresh"]


async def test_microsoft_approvals_wait_is_bounded(monkeypatch):
    from agentic.core.valkey import valkey

    accts = [SimpleNamespace(id=f"ma-g{i}", user_id=f"us-g{i}") for i in range(3)]
    slow = asyncio.Event()

    async def read(account_id):
        if account_id == "ma-g2":
            await slow.wait()
        return [{"id": f"AP-{account_id}", "displayName": "x", "viewPoint": {"roles": ["owner"]}}]

    async def no_people(_db, _v):
        return None

    async def these(_db, _ws, _people):
        return accts

    async def no_oids(_db, _ws):
        return {}

    monkeypatch.setattr(org_approvals, "BACKGROUND", True)
    monkeypatch.setattr(org_approvals, "_read_account", read)
    monkeypatch.setattr(org_approvals, "people_in_view", no_people)
    monkeypatch.setattr(org_approvals, "_accounts", these)
    monkeypatch.setattr(org_approvals, "_oids", no_oids)
    await valkey().delete(*[org_approvals._key(a.id) for a in accts])
    # Open the pool's connections first (a new local connection can take a second on some
    # machines, which is not what this test measures).
    await asyncio.gather(*(valkey().ping() for _ in range(8)))
    v = SimpleNamespace(workspace_id="ws-g")
    t = time.perf_counter()
    g = await org_approvals.gather(None, v, wait=1.5)  # type: ignore[arg-type]
    assert time.perf_counter() - t < 3
    assert g.loading == 1 and g.accounts == 3 and g.failed == 0
    assert set(g.entries) == {"AP-ma-g0", "AP-ma-g1"}
    # The slow account keeps reading behind and is kept; the next ask has it.
    slow.set()
    for _ in range(50):
        if await org_approvals._cached("ma-g2"):
            break
        await asyncio.sleep(0.02)
    g = await org_approvals.gather(None, v, wait=1.5)  # type: ignore[arg-type]
    assert g.loading == 0
    assert set(g.entries) == {"AP-ma-g0", "AP-ma-g1", "AP-ma-g2"}
    # Without a wait (an approval opened), every account is waited for as before.
    monkeypatch.setattr(org_approvals, "BACKGROUND", False)
    g = await org_approvals.gather(None, v)  # type: ignore[arg-type]
    assert g.loading == 0 and len(g.entries) == 3


def _hold_the_loop(seconds: float) -> None:
    time.sleep(seconds)  # what a blocking call inside a request does to everyone else


async def test_loop_watch_names_the_blocking_code():
    w = loop_watch.LoopWatch(blocked=0.15)
    w.start()
    try:
        await asyncio.sleep(0.25)
        assert w.reports == []  # a loop that keeps awaiting is never reported
        _hold_the_loop(0.6)
        await asyncio.sleep(0.25)
        assert len(w.reports) == 1
        stack = w.reports[0]["stack"]
        assert any("_hold_the_loop" in line for line in stack), stack
        assert all("=" not in line for line in stack)  # code locations only, never values
    finally:
        await w.close()

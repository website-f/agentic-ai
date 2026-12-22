"""P212 (Fitri, 22 Dec 2026): the Library follows the Prima staff post.

- a central head reads their own unit, never another unit or company; the others of a unit read
  their own files and what was shared with them; a company post reads its company; leaders all;
- the same in the list, the folder tree, one file, the Library search, and what their own AI and
  a company's AI working for them can read;
- sharing a file or a folder with a person, a unit or a company: who may, who sees it, from whom,
  and stopping it.

All people and companies are synthetic (example.com); no model is called.
"""

from datetime import UTC, datetime
from types import SimpleNamespace

import pytest
from sqlalchemy import select

from agentic.agents import dispatch
from agentic.core.db import SessionLocal
from agentic.documents import service
from agentic.engine import acting
from agentic.knowledge import area, library_units
from agentic.knowledge import search as library
from agentic.models import (
    Department,
    DocFile,
    DocTemplate,
    Document,
    FileShare,
    KnowledgeChunk,
    Membership,
    Pack,
)
from agentic.org import handoffs
from agentic.org.models import FileHandoff

from .test_agents import llm, temporal  # noqa: F401
from .test_office_roles import member, signed_in
from .test_p143_library_units import group, jh, send, units_of


@pytest.fixture(autouse=True)
def quiet(monkeypatch):
    async def nothing(*_a, **_k):
        return None

    monkeypatch.setattr(dispatch, "start_intake", nothing)
    monkeypatch.setattr(dispatch, "start_file_extract", nothing)


# who: (office role, Prima post, companies in Prima)
PEOPLE = {
    # a Group HOD of every company in the office, as she was; Prima: the Procurement Manager
    "nora": ("group_hod", "proc_manager", ["pw"]),
    "store": ("staff", "proc_storekeeper", ["pw"]),
    "hana": ("hr", "hr", ["pw"]),
    "clerk": ("staff", "finance_data_entry", ["pw"]),
    "maya": ("branch_manager", "company_manager", ["maju"]),
    "nopost": ("staff", None, ["maju"]),
    "cos": ("staff", "cos", ["pw"]),
}


async def setting(client) -> dict:
    o = await group(client)
    pw, maju = o["pw"]["id"], o["branch"]["id"]
    ws = (await client.get("/api/auth/me")).json()["workspace"]["id"]
    place = {"pw": pw, "maju": maju}
    o |= {"ws": ws, "pwid": pw, "majuid": maju, "uid": {}, "c": {}}
    for who, (role, _post, homes) in PEOPLE.items():
        where = {} if role in ("hr",) else {"branch_id": place[homes[0]]}
        if role == "group_hod":
            where["branch_ids"] = [pw, maju]
        m = await member(client, f"{who}@example.com", role, **where)
        o["uid"][who] = m["member"]["user_id"]
        o["c"][who] = await signed_in(f"{who}@example.com", m["temp_password"])
    async with SessionLocal() as db:
        await library_units.ensure(db, ws)
        await db.commit()
        o["unit"] = {u.key: u.department.id for u in await library_units.find(db, ws)}
        places = await area.places(db, ws)
        for who, (role, post, homes) in PEOPLE.items():
            m = await db.get(Membership, (ws, o["uid"][who]))
            m.library_area = area.work_out(
                places,
                role=role,
                post=post,
                companies=[place[h] for h in homes],
                home=m.branch_id,
            ).stored()
        u = o["unit"]
        store = f"user:{o['uid']['store']}"
        other = "user:someone-else"
        rows = {
            "hr-policy": (pw, u["hr"], False, other, ""),
            "hr-secret": (pw, u["hr"], True, other, "Pay"),
            "finance-bill": (pw, u["finance"], False, other, ""),
            "proc-quote": (pw, u["procurement"], False, other, "Quotes"),
            "proc-secret": (pw, u["procurement"], True, other, ""),
            "stock-list": (pw, u["warehouse_inventory"], False, store, "Stock"),
            "stock-other": (pw, u["warehouse_inventory"], False, other, "Stock"),
            "pw-loose": (pw, None, False, other, ""),
            "maju-open": (maju, None, False, other, ""),
            "maju-secret": (maju, None, True, other, ""),
            "office-wide": (None, None, False, other, ""),
        }
        o["f"] = {}
        for name, (bid, did, restricted, by, folder) in rows.items():
            f = DocFile(
                workspace_id=ws,
                branch_id=bid,
                department_id=did,
                name=f"{name}.txt",
                mime="text/plain",
                status="ready",
                created_by=by,
                library=True,
                restricted=restricted,
                folder=folder,
            )
            db.add(f)
            await db.flush()
            o["f"][name] = f.id
            db.add(
                KnowledgeChunk(
                    workspace_id=ws,
                    source_kind="file",
                    source_id=f.id,
                    branch_id=bid,
                    department_id=did if restricted else None,
                    title=name,
                    heading="",
                    idx=0,
                    text=f"zebra laporan {name}",
                    created_at=datetime.now(UTC),
                )
            )
        await db.commit()
    return o


async def seen(c, **params) -> set[str]:
    r = await c.get("/api/files", params=params)
    assert r.status_code == 200, r.text
    return {f["name"].removesuffix(".txt") for f in r.json()}


async def found(c) -> set[str]:
    r = await c.get("/api/library/search", params={"q": "zebra laporan", "limit": 12})
    assert r.status_code == 200, r.text
    return {h["title"] for h in r.json()}


ALL = {
    "hr-policy", "hr-secret", "finance-bill", "proc-quote", "proc-secret", "stock-list",
    "stock-other", "pw-loose", "maju-open", "maju-secret", "office-wide",
}  # fmt: skip
READS = {
    "nora": {"proc-quote", "proc-secret", "stock-list", "stock-other", "office-wide"},
    "store": {"stock-list", "office-wide"},
    "hana": {"hr-policy", "hr-secret", "office-wide"},
    "clerk": {"office-wide"},
    "maya": {"maju-open", "maju-secret", "office-wide"},
    "nopost": {"maju-open", "office-wide"},
    "cos": ALL,
}
UNITS = {
    "nora": {"procurement", "warehouse_inventory"},
    "store": {"procurement", "warehouse_inventory"},
    "hana": {"hr"},
    "clerk": {"finance", "ap_administrator"},
    "maya": set(),
    "nopost": set(),
}


async def test_each_post_reads_its_own_part(client):
    o = await setting(client)
    assert await seen(client) == ALL  # the owner
    for who, want in READS.items():
        c = o["c"][who]
        assert await seen(c) == want, who
        assert await found(c) == want, who
        lib = (await c.get("/api/library")).json()["sources"]
        assert {s["name"].removesuffix(".txt") for s in lib if s["kind"] == "file"} == want, who
        for name, fid in o["f"].items():
            r = await c.get(f"/api/files/{fid}")
            assert (r.status_code == 200) == (name in want), (who, name)
        if who in UNITS:
            assert set(await units_of(c)) == UNITS[who], who
        r = await c.get("/api/search", params={"q": "stock"})
        if r.status_code == 200:
            hits = {h["title"].removesuffix(".txt") for h in r.json()["hits"]}
            assert hits <= want, who

    # The folder tree and the companies follow it too.
    store, nora = o["c"]["store"], o["c"]["nora"]
    r = await store.get("/api/files/tree", params={"branch_id": o["pwid"]})
    assert [f["path"] for f in r.json()["folders"]] == ["Stock"]
    assert r.json()["total_files"] == 1
    a = (await nora.get("/api/library/area")).json()
    assert a["everything"] is False and a["companies"] == [] and a["post"] == "proc_manager"
    assert (await o["c"]["maya"].get("/api/library/area")).json()["companies"] == [o["majuid"]]
    assert (await o["c"]["cos"].get("/api/library/area")).json()["everything"] is True
    places = (await nora.get("/api/library/places")).json()
    assert {p["id"] for p in places} == UNITS["nora"]
    r = await store.get("/api/library/units/hr")
    assert r.status_code == 403
    kinds = {u["key"]: u["reads"] for u in (await units_of(store)).values()}
    assert kinds == {"procurement": "own", "warehouse_inventory": "own"}


async def test_filing_and_changing_follow_the_post(client):
    o = await setting(client)
    pw, u, store, nora = o["pwid"], o["unit"], o["c"]["store"], o["c"]["nora"]
    # A storekeeper files into their unit, not into HR or another company.
    assert (await send(store, pw, u["warehouse_inventory"], "Kiraan.txt")).status_code == 201
    assert (await send(store, pw, u["hr"], "Salah.txt")).status_code == 403
    assert (await send(store, o["majuid"], "", "Salah.txt")).status_code == 403
    assert "Kiraan" in await seen(nora) and "Kiraan" in await seen(store)
    # Nora may change what is in her units; not HR's, though her office role is over every company.
    body = {"folder": "Lama"}
    fid = o["f"]["stock-other"]
    assert (await nora.patch(f"/api/files/{fid}", json=body, headers=jh(nora))).status_code == 200
    fid = o["f"]["hr-policy"]
    assert (await nora.patch(f"/api/files/{fid}", json=body, headers=jh(nora))).status_code == 404
    fid = o["f"]["stock-other"]
    assert (await store.patch(f"/api/files/{fid}", json=body, headers=jh(store))).status_code == 404


def an_agent(o: dict, owner: str | None, branch: str, dept: str | None, twin: bool = False):
    return SimpleNamespace(
        id="ag_test",
        workspace_id=o["ws"],
        branch_id=branch,
        department_id=dept,
        owner_user_id=o["uid"][owner] if owner else None,
        clone_of=None,
        is_twin=twin,
    )


async def agent_reads(agent) -> tuple[set[str], set[str]]:
    async with SessionLocal() as db:
        rows = await db.scalars(select(DocFile.name).where(service.agent_files(agent)))
        hits = await library.search(db, library.for_agent(agent), "zebra laporan", limit=12)
        return {n.removesuffix(".txt") for n in rows.all()}, {h.title for h in hits}


async def test_ai_reads_no_more_than_its_person(client):
    o = await setting(client)
    pw, u = o["pwid"], o["unit"]
    # Nora's own AI: her units' files (never a restricted one outside its own department).
    files, hits = await agent_reads(an_agent(o, "nora", pw, None))
    want = {"proc-quote", "stock-list", "stock-other", "office-wide"}
    assert files == want and hits == want
    # The HR head's AI sits in HR: restricted HR files too, unless it is a twin.
    files, hits = await agent_reads(an_agent(o, "hana", pw, u["hr"]))
    assert files == hits == {"hr-policy", "hr-secret", "office-wide"}
    files, _ = await agent_reads(an_agent(o, "hana", pw, u["hr"], twin=True))
    assert files == {"hr-policy", "office-wide"}
    files, hits = await agent_reads(an_agent(o, "store", pw, u["warehouse_inventory"]))
    assert files == hits == {"stock-list", "office-wide"}
    # A company's AI reads the company's; for a storekeeper only what they read themselves.
    shared = an_agent(o, None, pw, None)
    open_pw = {
        "hr-policy", "finance-bill", "proc-quote", "stock-list", "stock-other", "pw-loose",
        "office-wide",
    }  # fmt: skip
    files, _ = await agent_reads(shared)
    assert files == open_pw
    with acting.person(o["uid"]["store"]):
        files, hits = await agent_reads(shared)
        assert files == hits == {"stock-list", "office-wide"}
    with acting.person(o["uid"]["cos"]):
        files, _ = await agent_reads(shared)
        assert files == open_pw


async def share(c, to, **what):
    body = {"to": [{"kind": k, "id": i} for k, i in to], **what}
    return await c.post("/api/library/shares", json=body, headers=jh(c))


async def test_sharing_a_file(client):
    o = await setting(client)
    nora, store, clerk = o["c"]["nora"], o["c"]["store"], o["c"]["clerk"]
    quote = o["f"]["proc-quote"]
    # Not theirs to share, or not there for them.
    r = await share(store, [("person", o["uid"]["clerk"])], file_ids=[quote])
    assert r.status_code == 404
    r = await share(nora, [("person", o["uid"]["nora"])], file_ids=[quote])
    assert r.status_code == 400

    r = await share(nora, [("person", o["uid"]["clerk"])], file_ids=[quote], note="Untuk bayaran")
    assert r.status_code == 201, r.text
    (s,) = r.json()
    assert s["to_name"] == "Clerk" and s["by_name"] == "Nora" and s["can_stop"]
    # The clerk sees it, and from whom, in every place; reads it, cannot change or pass it on.
    assert await seen(clerk) == {"office-wide", "proc-quote"} == await found(clerk)
    (got,) = (await clerk.get("/api/library/shares")).json()
    assert (got["by_name"], got["note"], got["file"]["id"]) == ("Nora", "Untuk bayaran", quote)
    assert (await clerk.get("/api/library/area")).json()["shared_with_me"] == 1
    r = await clerk.patch(f"/api/files/{quote}", json={"folder": "X"}, headers=jh(clerk))
    assert r.status_code == 404
    r = await share(clerk, [("person", o["uid"]["store"])], file_ids=[quote])
    assert r.status_code == 403 and r.json()["code"] == "not_yours_to_share"
    # Their AI reads it too; the storekeeper still does not.
    files, hits = await agent_reads(an_agent(o, "clerk", o["pwid"], None))
    assert files == hits == {"office-wide", "proc-quote"}
    assert "proc-quote" not in await seen(store)
    # The same share twice stays one.
    await share(nora, [("person", o["uid"]["clerk"])], file_ids=[quote])
    mine = (await nora.get("/api/library/shares", params={"box": "by_me"})).json()
    assert len(mine) == 1
    of = (await nora.get("/api/library/shares/of", params={"file_id": quote})).json()
    assert [x["to_name"] for x in of] == ["Clerk"]
    # Stopped: gone from the clerk's Library at once.
    r = await store.delete(f"/api/library/shares/{s['id']}", headers=jh(store))
    assert r.status_code == 404
    r = await nora.delete(f"/api/library/shares/{s['id']}", headers=jh(nora))
    assert r.status_code == 204
    assert await seen(clerk) == {"office-wide"}


async def test_sharing_with_a_unit_a_company_and_a_folder(client):
    o = await setting(client)
    c, u = o["c"], o["unit"]
    # HR shares a policy with the Procurement unit: everyone who works there reads it.
    r = await share(c["hana"], [("unit", u["procurement"])], file_ids=[o["f"]["hr-policy"]])
    assert r.status_code == 201, r.text
    assert "hr-policy" in await seen(c["store"]) and "hr-policy" in await seen(c["nora"])
    assert "hr-policy" not in await seen(c["clerk"])
    # And with a company.
    r = await share(c["hana"], [("company", o["majuid"])], file_ids=[o["f"]["hr-secret"]])
    assert r.status_code == 201
    assert "hr-secret" in await seen(c["maya"]) and "hr-secret" not in await seen(c["store"])

    # Nora shares the Stock folder of her unit: the storekeeper reads all of it, later files too.
    place = {"branch_id": o["pwid"], "department_id": u["warehouse_inventory"]}
    r = await share(c["nora"], [("person", o["uid"]["store"])], folder={"path": "Stock", **place})
    assert r.status_code == 201, r.text
    assert r.json()[0]["folder_files"] == 2 and r.json()[0]["own_only"] is False
    assert "stock-other" in await seen(c["store"])
    sid = r.json()[0]["id"]
    assert await seen(c["store"], share=sid) == {"stock-list", "stock-other"}
    # Renamed: still shared.
    r = await c["nora"].post(
        "/api/files/folders/rename",
        json={"path": "Stock", "to": "Stok 2026", **place},
        headers=jh(c["nora"]),
    )
    assert r.status_code == 200, r.text
    assert "stock-other" in await seen(c["store"])
    async with SessionLocal() as db:
        assert (await db.get(FileShare, sid)).folder == "Stok 2026"

    # A storekeeper's folder share holds their own files only.
    r = await share(
        c["store"], [("person", o["uid"]["clerk"])], folder={"path": "Stok 2026", **place}
    )
    assert r.status_code == 201 and r.json()[0]["own_only"] is True
    assert await seen(c["clerk"]) == {"office-wide", "stock-list"}
    # No file of theirs in it: nothing to share.
    r = await share(
        c["clerk"], [("person", o["uid"]["store"])], folder={"path": "Stok 2026", **place}
    )
    assert r.status_code == 403


async def test_share_targets(client):
    o = await setting(client)
    c = o["c"]["store"]
    got = (await c.get("/api/library/share-targets")).json()
    assert {t["kind"] for t in got} == {"unit"} and len(got) == len(library_units.UNITS)
    got = (await c.get("/api/library/share-targets", params={"q": "nora"})).json()
    assert [(t["kind"], t["name"]) for t in got] == [("person", "Nora")]
    got = (await c.get("/api/library/share-targets", params={"q": "maju"})).json()
    assert ("company", o["majuid"]) in {(t["kind"], t["id"]) for t in got}


async def test_no_area_yet_with_prima_reads_only_their_own(client, monkeypatch):
    from agentic.prima import client as prima

    o = await setting(client)
    async with SessionLocal() as db:
        m = await db.get(Membership, (o["ws"], o["uid"]["maya"]))
        m.library_area = None
        await db.commit()
    # An office without Prima: the office role decides, as before.
    assert "maju-secret" in await seen(o["c"]["maya"])
    monkeypatch.setattr(prima, "enabled", lambda: True)
    assert await seen(o["c"]["maya"]) == {"office-wide"}
    files, _ = await agent_reads(an_agent(o, "maya", o["majuid"], None))
    assert files == {"office-wide"}


async def test_every_prima_post_has_a_rule():
    """A new post in Prima gets a place here, or its people see only their own files unnoticed."""
    import json
    from pathlib import Path

    import agentic.prima as p

    known = json.loads((Path(p.__file__).parent / "screen_access.json").read_text("utf-8"))
    posts = set(known.get("posts") or known)
    ruled = area.LEADERS | area.COMPANY_POSTS | set(area.UNITS_OF)
    assert area.HEADS <= set(area.UNITS_OF)
    assert {k for v in area.UNITS_OF.values() for k in v} <= set(library_units.UNIT_KEYS)
    missing = {x for x in posts if x not in ruled}
    assert not missing, missing


async def test_units_are_the_group_employers(client):
    o = await group(client)
    ws = (await client.get("/api/auth/me")).json()["workspace"]["id"]
    async with SessionLocal() as db:
        await library_units.ensure(db, ws)
        await db.commit()
        found_ = await library_units.find(db, ws)
        assert {u.key for u in found_} == set(library_units.UNIT_KEYS)
        assert {u.branch.id for u in found_} == {o["pw"]["id"]}
        n = len((await db.scalars(select(Department))).all())
        assert await library_units.ensure(db, ws) == []
        assert len((await db.scalars(select(Department))).all()) == n


async def test_documents_packs_kits_and_templates_follow_the_post(client):
    o = await setting(client)
    pw, maju, ws = o["pwid"], o["majuid"], o["ws"]
    async with SessionLocal() as db:
        for title, branch, by in (
            ("Surat HR", pw, "user:someone-else"),
            ("Surat Maju", maju, "user:someone-else"),
            ("Surat stor", pw, f"user:{o['uid']['store']}"),
        ):
            db.add(Document(workspace_id=ws, branch_id=branch, title=title, created_by=by))
            db.add(Pack(workspace_id=ws, branch_id=branch, title=title, created_by=by))
        for name, branch in (("Borang am", None), ("Borang Maju", maju), ("Borang PW", pw)):
            db.add(DocTemplate(workspace_id=ws, branch_id=branch, name=name, created_by="system"))
        await db.commit()

    async def titles(who: str, path: str, key: str = "title") -> set[str]:
        r = await o["c"][who].get(path)
        assert r.status_code == 200, r.text
        rows = r.json()
        return {x[key] for x in (rows if isinstance(rows, list) else rows["items"])}

    want = {
        "nora": set(),
        "store": {"Surat stor"},
        "maya": {"Surat Maju"},
        "nopost": set(),
        "cos": {"Surat HR", "Surat Maju", "Surat stor"},
    }
    for who, docs in want.items():
        assert await titles(who, "/api/documents") == docs, who
        assert await titles(who, "/api/packs") == docs, who
    # The company kit and the templates: of the companies they work in.
    kits = {
        "nora": {pw}, "store": {pw}, "maya": {maju}, "nopost": {maju},
    }  # fmt: skip
    for who, ids in kits.items():
        assert await titles(who, "/api/company-kits", "branch_id") == ids, who
        r = await o["c"][who].get(f"/api/company-kits/{maju if ids == {pw} else pw}")
        assert r.status_code == 404, who
        names = await titles(who, "/api/doc-templates", "name")
        mine, other = ("Borang PW", "Borang Maju") if ids == {pw} else ("Borang Maju", "Borang PW")
        assert {"Borang am", mine} <= names and other not in names, who
    assert {pw, maju} <= await titles("cos", "/api/company-kits", "branch_id")
    # Nora's office role is over every company; she changes no company's kit from here.
    ks = (await o["c"]["nora"].get("/api/company-kits")).json()
    assert [k["can_edit"] for k in ks] == [False]
    assert (await o["c"]["maya"].get("/api/company-kits")).json()[0]["can_edit"] is True

    # An AI working for them opens no other documents either.
    async def ai(who: str | None, branch: str) -> set[str]:
        async with SessionLocal() as db:
            q = select(Document.title).where(
                service.agent_documents(an_agent(o, who, branch, None))
            )
            return set((await db.scalars(q)).all())

    with acting.person(None):  # (the requests above ran as the last person signed in)
        assert await ai(None, pw) == {"Surat HR", "Surat stor"}
        assert await ai("store", pw) == {"Surat stor"} and await ai("nora", pw) == set()
        assert await ai("maya", maju) == {"Surat Maju"}
    with acting.person(o["uid"]["store"]):
        assert await ai(None, pw) == {"Surat stor"}


async def test_files_sent_to_a_company_reach_who_runs_it(client):
    o = await setting(client)
    async with SessionLocal() as db:
        db.add(
            FileHandoff(
                workspace_id=o["ws"],
                file_id=o["f"]["maju-open"],
                file_name="maju-open.txt",
                title="Untuk Maju",
                target_branch_id=o["majuid"],
                uploader_user_id=o["uid"]["hana"],
                status="approved",
                notified=[o["uid"]["nora"], o["uid"]["maya"]],
            )
        )
        await db.commit()
        got = await handoffs.recipients(db, o["ws"], o["majuid"])
        assert o["uid"]["maya"] in got and o["uid"]["nora"] not in got
    for who, n in {"maya": 1, "cos": 1, "nora": 0, "store": 0, "nopost": 0}.items():
        rows = (await o["c"][who].get("/api/handoffs/incoming")).json()
        assert len(rows) == n, who
        t = (await o["c"][who].get("/api/handoffs/targets")).json()
        assert t["receives"] is (n == 1), who
    # Nora cannot name herself a reviewer of another company's files.
    r = await o["c"]["nora"].put(
        f"/api/handoffs/reviewers/{o['majuid']}",
        json={"user_ids": [o["uid"]["nora"]]},
        headers=jh(o["c"]["nora"]),
    )
    assert r.status_code == 403

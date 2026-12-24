"""P217: what the AI learned is kept as open files on the file server and comes back from
there (brain/keep.py), and the office's own small model sorts routine mail, learned from the
mail the AI sorted (microsoft/sorter.py). A fake S3 server; synthetic people only."""

import json
from datetime import UTC, datetime, timedelta

from sqlalchemy import delete, func, select

from agentic.brain import keep
from agentic.core.db import SessionLocal
from agentic.core.ids import new_id
from agentic.microsoft import features, sorter
from agentic.models import (
    Agent,
    BrainChunk,
    BrainFact,
    BrainPage,
    MailItem,
    Skill,
    StorageJob,
    Workspace,
)
from agentic.skills import store as skills

from .conftest import csrf
from .test_agents import llm, new_agent, office, temporal  # noqa: F401
from .test_mail_features import ai, get, mail_item, outlook, shared_mailbox  # noqa: F401
from .test_office_roles import as_role
from .test_p149_s3_library import _bucket, _ws, s3  # noqa: F401


def _fact(ws: str, text: str, **more) -> BrainFact:
    now = datetime.now(UTC)
    return BrainFact(
        workspace_id=ws,
        text=text,
        source_kind="person",
        created_by="user:x",
        valid_from=now,
        created_at=now,
        **more,
    )


async def _page(client, path: str, body: str) -> None:
    from agentic.brain import store

    async with SessionLocal() as db:
        ws = (await db.scalars(select(Workspace))).one()
        await store.save_page(db, ws, path, body, store.SYSTEM)


async def _save(ws: str) -> dict:
    async with SessionLocal() as db:
        return await keep.save(db, ws)


def _lines(s3, ws: str, name: str) -> list[dict]:  # noqa: F811
    return [json.loads(x) for x in s3.objects[keep.key(ws, name)].decode().splitlines()]


async def test_what_was_learned_is_kept_and_comes_back(client, llm, temporal, s3):  # noqa: F811
    o = await office(client)
    await _bucket(client)
    ws = await _ws()
    a = await new_agent(client, o, "Aina")
    await _page(client, "wiki/entities/maju-trading.md", "# Maju Trading\n\nPays on the 25th.")
    async with SessionLocal() as db:
        await skills.index_for(db, await db.get(Agent, a["id"]))  # the built-in skills
        db.add_all([_fact(ws, "Maju Trading pays on the 25th.", branch_id=o["branch"]["id"])])
        db.add(_fact(ws, "Aina writes in Malay.", agent_id=a["id"]))
        await db.commit()

    sent = (await _save(ws))["sent"]
    assert {"facts", "pages", "skills", "skill_versions"} <= set(sent)
    kept = {f["text"]: f for f in _lines(s3, ws, "facts.jsonl")}
    fact = kept["Maju Trading pays on the 25th."]
    assert fact["branch_id"] == o["branch"]["id"] and "embedding" not in fact and "tsv" not in fact
    manifest = json.loads(s3.objects[keep.key(ws, "manifest.json")])
    assert manifest["files"]["facts"]["rows"] == len(kept)

    # Nothing changed, nothing sent; one more fact sends that one file (and the manifest).
    assert (await _save(ws))["sent"] == []
    async with SessionLocal() as db:
        db.add(_fact(ws, "The gate opens at 7 am."))
        await db.commit()
    assert (await _save(ws))["sent"] == ["facts"]

    # Lost in the database: counted, then back, and found again by meaning.
    async with SessionLocal() as db:
        await db.execute(delete(BrainFact))
        await db.execute(delete(BrainPage).where(BrainPage.path.like("wiki/%")))
        await db.execute(delete(Skill).where(Skill.name == "compare-quotes"))
        await db.commit()
    r = await client.post("/api/storage/jobs/knowledge/missing", json={}, headers=csrf(client))
    assert r.status_code == 200, r.text
    assert r.json()["found"]["facts"] == {"kept": 3, "missing": 3, "back": 0}
    r = await client.post("/api/storage/jobs/knowledge/bring-back", json={}, headers=csrf(client))
    found = r.json()["found"]
    assert (found["facts"]["back"], found["pages"]["back"], found["skills"]["back"]) == (3, 1, 1)
    async with SessionLocal() as db:
        f = await db.get(BrainFact, fact["id"])
        assert f.text == fact["text"] and f.embedding is not None
        assert f.branch_id == o["branch"]["id"], "whoever could see it before, and nobody else"
        page = await db.scalar(select(BrainPage).where(BrainPage.path.like("wiki/%")))
        n = await db.scalar(
            select(func.count()).select_from(BrainChunk).where(BrainChunk.page_id == page.id)
        )
        assert "25th" in page.body and n
        await skills.settle(db, "tk_none", "accepted")
        again = await keep.bring_back(db, ws, dry=True)
    assert all(v["missing"] == 0 for v in again.values()), again


async def test_a_mistake_never_wipes_the_good_copy(client, llm, temporal, s3):  # noqa: F811
    o = await office(client)
    await _bucket(client)
    ws = await _ws()
    a = await new_agent(client, o, "Aina")
    async with SessionLocal() as db:
        db.add_all([_fact(ws, f"Site {n} has {n} guards.", agent_id=a["id"]) for n in range(30)])
        await db.commit()
    await _save(ws)
    async with SessionLocal() as db:
        await db.execute(delete(BrainFact).where(BrainFact.text.like("Site 2%")))
        await db.commit()
    await _save(ws)
    older = [k for k in s3.objects if "/older/" in k]
    assert len(older) == 1 and s3.objects[older[0]].count(b"\n") == 30
    assert len(_lines(s3, ws, "facts.jsonl")) == 19

    # A file that differs on the file server is found and sent again.
    s3.objects[keep.key(ws, "facts.jsonl")] = b"broken"
    async with SessionLocal() as db:
        assert (await keep.check(db, ws))["bad"] == ["facts"]
        assert (await keep.check(db, ws))["bad"] == []
    # The agent is gone: what only it knew does not come back.
    async with SessionLocal() as db:
        await db.execute(delete(Agent).where(Agent.id == a["id"]))
        await db.commit()
        out = await keep.bring_back(db, ws, dry=True)
    assert out["facts"]["missing"] == 0


async def test_last_nights_database_gets_the_day_back(client, llm, temporal, s3):  # noqa: F811
    await office(client)
    await _bucket(client)
    ws = await _ws()

    async def learn(text: str, forget: str = "", state: dict | None = None) -> dict:
        async with SessionLocal() as db:
            await db.execute(delete(BrainFact).where(BrainFact.text == forget))
            db.add(_fact(ws, text))
            job = await db.get(StorageJob, f"knowledge:{ws}")
            if state:
                job.state = state
            await db.commit()
            return dict(job.state) if job else {}

    await learn("Yesterday's fact.")
    await _save(ws)
    backup = await learn("Today's fact.")
    await _save(ws)
    earlier = (datetime.now(UTC) - timedelta(hours=20)).isoformat(timespec="seconds")
    backup["files"] = {k: {**e, "at": earlier} for k, e in backup["files"].items()}
    # The database as it was last night; an agent learns something before anybody looked.
    await learn("Learned after that.", forget="Today's fact.", state=backup)
    await _save(ws)
    all3 = {"Yesterday's fact.", "Today's fact.", "Learned after that."}
    async with SessionLocal() as db:
        assert set((await db.scalars(select(BrainFact.text))).all()) == all3
    assert {f["text"] for f in _lines(s3, ws, "facts.jsonl")} == all3
    assert (await _save(ws))["sent"] == [], "and that was it"


async def test_only_owners_and_admins_and_only_with_a_file_server(client, llm, temporal, s3):  # noqa: F811
    o = await office(client)
    assert (await _save(await _ws()))["sent"] == []
    assert (await client.get("/api/storage/jobs")).json()["knowledge"] is None
    st = await as_role(client, "s@example.com", "staff", branch_id=o["branch"]["id"])
    try:
        r = await st.post("/api/storage/jobs/knowledge/bring-back", json={}, headers=csrf(st))
        assert r.status_code == 403
    finally:
        await st.aclose()


# ---------------------------------------------------------------- our own mail sorter


async def _sorted_mail(ws: str, box_id: str, days: int = 12, a_day: int = 60) -> None:
    """Mail the AI sorted: bank statements nobody acts on, and customers who need an answer."""
    async with SessionLocal() as db:
        for d in range(1, days + 1):
            for n in range(a_day):
                bank = n % 2 == 0
                who = "statements@bank.example.com" if bank else f"c{n % 7}@client.example.com"
                db.add(
                    MailItem(
                        id=new_id("mi"),
                        workspace_id=ws,
                        mailbox_kind="shared",
                        mailbox_ref=box_id,
                        mailbox_id=box_id,
                        graph_message_id=f"old-{d}-{n}",
                        received_at=datetime.now(UTC) - timedelta(days=d, minutes=n),
                        from_address=who,
                        from_name="Bank" if bank else "Client",
                        subject=f"Your e-statement {n}" if bank else f"Please quote {n} guards",
                        category="invoice" if bank else "customer_request",
                        summary="Read by the AI",
                        needs_person=not bank,
                        status="processed",
                        actions=[],
                    )
                )
        await db.commit()


async def test_our_own_model_sorts_the_routine_mail(
    client,
    llm,
    temporal,
    outlook,
    ai,
    s3,
    monkeypatch,  # noqa: F811
):
    o = await office(client)
    await _bucket(client)
    ws = await _ws()
    mb = await shared_mailbox(ws, o["branch"]["id"], None, create_tasks_for=[])
    await _sorted_mail(ws, mb.id)
    monkeypatch.setattr(sorter, "MIN_EMAILS", 300)
    monkeypatch.setattr(sorter, "TEST_EVERY", 10**9)
    sorter._models.clear()  # noqa: SLF001
    async with SessionLocal() as db:
        how = await sorter.learn(db, ws)
        assert how["level"] and how["right"] >= 0.985
        assert await sorter.learn(db, ws) is None, "once a day"
    assert keep.key(ws, sorter.FILE) in s3.objects, "it lives on the file server"

    async def arrives(mid: str, who: str, subject: str) -> MailItem:
        outlook.add(mb.id, mid, subject=subject, sender=who)
        i = await mail_item(mb, mid, from_address=who, subject=subject)
        assert await features.process(i.id) == "processed"
        return await get(MailItem, i.id)

    row = await arrives("m1", "statements@bank.example.com", "Your e-statement 9")
    assert (row.category, row.needs_person, row.summary) == ("invoice", False, None)
    assert ai.calls == [], "no language model was asked"
    ai.answer = {
        "category": "customer_request",
        "summary": "Wants a quote",
        "needs_person": True,
        "due_date": None,
    }
    row = await arrives("m2", "c3@client.example.com", "Please quote 4 guards")
    assert row.needs_person and len(ai.calls) == 1, "a customer always goes to the AI"
    k = (await client.get("/api/storage/jobs")).json()["knowledge"]
    assert k["mail_sorted"] == 1 and k["files"][sorter.FILE]["right"] == how["right"]

    # One in TEST_EVERY of those it is sure of still goes to the AI: that keeps it tested.
    monkeypatch.setattr(sorter, "TEST_EVERY", 1)
    await arrives("m3", "statements@bank.example.com", "Your e-statement 9")
    assert len(ai.calls) == 2
    # The file server is away and nothing is loaded yet: the AI sorts, as before.
    monkeypatch.setattr(sorter, "TEST_EVERY", 10**9)
    sorter._models.clear()  # noqa: SLF001
    s3.objects.clear()
    await arrives("m4", "statements@bank.example.com", "Your e-statement 9")
    assert len(ai.calls) == 3


async def test_a_model_that_is_not_good_enough_is_not_used(client, llm, temporal, s3, monkeypatch):  # noqa: F811
    """The same words need a person half of the time: nothing to be sure about."""
    o = await office(client)
    await _bucket(client)
    ws = await _ws()
    mb = await shared_mailbox(ws, o["branch"]["id"], None, create_tasks_for=[])
    await _sorted_mail(ws, mb.id)
    async with SessionLocal() as db:
        for i in (await db.scalars(select(MailItem))).all():
            i.from_address, i.from_name, i.subject = "a@b.example.com", "A", "Hello"
        await db.commit()
    monkeypatch.setattr(sorter, "MIN_EMAILS", 300)
    sorter._models.clear()  # noqa: SLF001
    async with SessionLocal() as db:
        assert (await sorter.learn(db, ws, now=True))["level"] is None
        item = (await db.scalars(select(MailItem).limit(1))).one()
        assert await sorter.sort(db, item) is None

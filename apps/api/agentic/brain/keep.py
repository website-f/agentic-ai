"""P217: everything the AI learned, kept as open files on the company's file server.

Fitri (25 Dec 2026): "make sure all things they learn are stored and backed up to the file
server we connect via S3, and all the knowledge stored and fetched from there".

The database stays the working copy (it sits beside the app, so a look-up takes milliseconds).
Next to it, in the workspace's primary storage (File storage), under
agentic/<workspace>/knowledge/:

- facts, pages, finished work, skills, lessons ... one .jsonl file per table, one row a line,
  every column except the search index and the embeddings (both are made again on this server);
- models/: the office's own small models (microsoft/sorter.py). Every process reads them from
  here, never from its own disk;
- manifest.json, written last: rows, size and SHA-256 of each file.

`save` runs on the worker's 10-minute round: one cheap question per table says whether anything
changed, and only changed files are sent. A file about to lose a third of its rows is copied to
older/<day>/ first, so a mistake in the database never wipes the good copy. Once a day `check`
reads every file back and compares its SHA-256; one that differs is sent again.

`bring_back` puts rows the database no longer has back from the file server and indexes them.
It never changes a row that is there, and leaves out rows whose company, agent or task is gone
(they went with it on purpose). `save` does it by itself when the database was put back from an
older copy: last night's backup (deploy/backup/s3backup.py) plus the day's learning from here.

    python -m agentic.brain.keep save | check | missing | bring-back
"""

import asyncio
import hashlib
import json
import logging
import sys
from collections.abc import Iterable
from datetime import UTC, date, datetime, timedelta
from decimal import Decimal
from typing import Any

import httpx
from sqlalchemy import ColumnElement, func, select, text
from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.ext.asyncio import AsyncSession

from ..core.db import SessionLocal
from ..documents import storage
from ..models import (
    AgentScorecard,
    BrainEpisode,
    BrainFact,
    BrainItemUsage,
    BrainLessonDraft,
    BrainPage,
    Routine,
    Skill,
    SkillEvalCase,
    SkillProposal,
    SkillUse,
    SkillVersion,
    StorageJob,
    StorageTarget,
    Workspace,
)
from . import embed

log = logging.getLogger("agentic.brain.keep")

JOB = "knowledge"
MANIFEST = "manifest.json"
# Parents first: that is the order they are brought back in.
TABLES: dict[str, Any] = {
    "pages": BrainPage,
    "facts": BrainFact,
    "finished_work": BrainEpisode,
    "skills": Skill,
    "skill_versions": SkillVersion,
    "skill_tests": SkillEvalCase,
    "skill_uses": SkillUse,
    "skill_proposals": SkillProposal,
    "lesson_drafts": BrainLessonDraft,
    "routines": Routine,
    "scorecards": AgentScorecard,
    "what_was_used": BrainItemUsage,
}
# What a row means, for its embedding (as each module makes it).
MEANING = {
    "facts": lambda r: r["text"],
    "finished_work": lambda r: f"{r['title']}\n{r['goal']}"[:2000],
    "skills": lambda r: f"{r['name']}: {r['description']}",
    "routines": lambda r: r["example"] or r["name"],
}
SHRUNK = 2 / 3  # fewer rows than this share of the last time: the old file is kept beside it
SHRUNK_FROM = 20
BIG = 300_000  # bytes: a bigger file is sent at most once an hour
BIG_EVERY = timedelta(hours=1)
CHECK_EVERY = timedelta(hours=24)
NEWER = timedelta(minutes=15)  # the file server is this far ahead: the database is an older copy
Problem = (storage.StorageError, httpx.HTTPError, OSError)


def key(workspace_id: str, name: str) -> str:
    return f"agentic/{workspace_id}/knowledge/{name}"


def _now() -> str:
    return datetime.now(UTC).isoformat(timespec="seconds")


def _columns(model: Any) -> list[Any]:
    """Every column but the search index (computed) and the embedding."""
    return [c for c in model.__table__.c if c.computed is None and c.name != "embedding"]


def _ours(model: Any, workspace_id: str) -> ColumnElement[bool]:
    if "workspace_id" in model.__table__.c:
        return model.__table__.c.workspace_id == workspace_id
    # A skill's versions hang on the skill.
    return model.__table__.c.skill_id.in_(
        select(Skill.id).where(Skill.workspace_id == workspace_id)
    )


def _plain(v: Any) -> Any:
    if isinstance(v, datetime | date):
        return v.isoformat()
    if isinstance(v, Decimal):
        return str(v)
    raise TypeError(type(v).__name__)


def _value(col: Any, v: Any) -> Any:
    """A value read back from its line, as the column wants it."""
    if v is None:
        return None
    kind = col.type.python_type
    if kind is datetime:
        return datetime.fromisoformat(v)
    if kind is date:
        return date.fromisoformat(v)
    return Decimal(v) if kind is Decimal else v


async def _mark(db: AsyncSession, model: Any, workspace_id: str) -> str:
    """Changes when any row of the table was added, changed or deleted."""
    t = model.__table__
    rows = select(text(f"{t.name}.ctid::text || {t.name}.xmin::text AS v")).select_from(t)
    sub = rows.where(_ours(model, workspace_id)).subquery()
    n, x = (
        await db.execute(
            select(func.count(), func.bit_xor(func.hashtextextended(text("v"), 0))).select_from(sub)
        )
    ).one()
    return f"{n}:{x}"


async def _lines(db: AsyncSession, model: Any, workspace_id: str) -> tuple[int, bytes]:
    cols = _columns(model)
    rows = (
        await db.execute(
            select(*cols)
            .where(_ours(model, workspace_id))
            .order_by(*model.__table__.primary_key.columns)
        )
    ).mappings()
    out = [json.dumps(dict(r), ensure_ascii=False, default=_plain) for r in rows]
    return len(out), "".join(f"{x}\n" for x in out).encode()


def _entry(data: bytes, rows: int, **more: Any) -> dict[str, Any]:
    return {
        "rows": rows,
        "bytes": len(data),
        "sha256": hashlib.sha256(data).hexdigest(),
        "at": _now(),
        **more,
    }


async def _job(db: AsyncSession, workspace_id: str) -> StorageJob:
    jid = f"{JOB}:{workspace_id}"
    j = await db.get(StorageJob, jid, populate_existing=True)
    if j is None:
        j = StorageJob(id=jid, workspace_id=workspace_id, state={})
        db.add(j)
        await db.flush()
    return j


async def state(db: AsyncSession, workspace_id: str) -> dict[str, Any]:
    """What the File storage page shows."""
    j = await db.get(StorageJob, f"{JOB}:{workspace_id}", populate_existing=True)
    st = dict(j.state or {}) if j else {}
    st.pop("marks", None)
    return st


async def _manifest(t: StorageTarget, workspace_id: str, files: dict[str, Any]) -> None:
    body = {"what": "Everything the office's AI learned (P217)", "at": _now(), "files": files}
    data = json.dumps(body, ensure_ascii=False, indent=1).encode()
    await storage.put(t, key(workspace_id, MANIFEST), data)


async def _behind(t: StorageTarget, workspace_id: str, files: dict[str, Any]) -> bool:
    """The file server was saved to well after this database's last save."""
    try:
        there = json.loads(await storage.get(t, key(workspace_id, MANIFEST)))["files"]
    except storage.Gone:
        return False  # the first time

    def at(e: dict[str, Any]) -> datetime:
        return datetime.fromisoformat(e["at"])

    return any(
        name in TABLES and (name not in files or at(e) - at(files[name]) > NEWER)
        for name, e in there.items()
    )


async def save(
    db: AsyncSession, workspace_id: str, again: Iterable[str] | None = None
) -> dict[str, Any]:
    """Send what changed since the last time (and the files named in `again`)."""
    t = await storage.primary(db, workspace_id)
    if t is None:
        return {"sent": [], "why": "no file server"}
    j = await _job(db, workspace_id)
    st = dict(j.state or {})
    files, marks, sent = dict(st.get("files") or {}), dict(st.get("marks") or {}), []
    if st.get("storage") != t.id:  # another file server: everything goes there
        files, marks = {}, {}
    again, error = set(again or ()), None
    try:
        if await _behind(t, workspace_id, st.get("files") or {}):
            log.warning("the file server knows more than the database: bringing it back")
            await bring_back(db, workspace_id)
            again = set(TABLES)
        for name, model in TABLES.items():
            mark = await _mark(db, model, workspace_id)
            old = files.get(name)
            if old and name not in again:
                young = datetime.now(UTC) - datetime.fromisoformat(old["at"]) < BIG_EVERY
                if mark == marks.get(name) or (old["bytes"] > BIG and young):
                    continue
            rows, data = await _lines(db, model, workspace_id)
            new = _entry(data, rows)
            if old is None or old["sha256"] != new["sha256"] or name in again:
                f = f"{name}.jsonl"
                if old and old["rows"] >= SHRUNK_FROM and rows < old["rows"] * SHRUNK:
                    kept = f"older/{datetime.now(UTC):%Y-%m-%d}/{f}"
                    await storage.put(
                        t, key(workspace_id, kept), await storage.get(t, key(workspace_id, f))
                    )
                    log.warning("%s went from %s to %s rows: %s kept", f, old["rows"], rows, kept)
                await storage.put(t, key(workspace_id, f), data)
                files[name] = new
                sent.append(name)
            marks[name] = mark
        if sent:
            await _manifest(t, workspace_id, files)
    except Problem as e:
        error = f"{e}"[:300] or e.__class__.__name__
        log.warning("knowledge of %s not saved: %s", workspace_id, error)
    if sent or error or st.get("error") or st.get("storage") != t.id:
        st.update(files=files, marks=marks, storage=t.id, error=error)
        if not error:
            st["saved_at"] = _now()
        j.state = st
        await db.commit()
    else:
        await db.rollback()
    return {"sent": sent, "error": error}


async def _read(t: StorageTarget, workspace_id: str, name: str, sha256: str) -> bytes | None:
    """The file's bytes, or None when they are not what was sent."""
    data = await storage.get(t, key(workspace_id, name))
    return data if hashlib.sha256(data).hexdigest() == sha256 else None


def _path(name: str) -> str:
    return f"{name}.jsonl" if name in TABLES else name


async def check(db: AsyncSession, workspace_id: str) -> dict[str, Any]:
    """Read every file back; one that is missing or differs is sent again."""
    t = await storage.primary(db, workspace_id)
    j = await _job(db, workspace_id)
    st = dict(j.state or {})
    if t is None or not st.get("files"):
        return {"checked": 0, "bad": []}
    bad = []
    for name, e in st["files"].items():
        try:
            if await _read(t, workspace_id, _path(name), e["sha256"]) is None:
                bad.append(name)
        except Problem:
            bad.append(name)
    st.update(checked_at=_now(), bad=bad)
    j.state = st
    await db.commit()
    if bad:
        log.warning("knowledge files that differ on the file server: %s", ", ".join(bad))
        await save(db, workspace_id, again=[b for b in bad if b in TABLES])
    return {"checked": len(st["files"]), "bad": bad}


async def put_file(
    db: AsyncSession, workspace_id: str, name: str, data: bytes, rows: int, **about: Any
) -> bool:
    """One more file beside the tables (a model): kept, and listed in the manifest."""
    t = await storage.primary(db, workspace_id)
    if t is None:
        return False
    await storage.put(t, key(workspace_id, name), data)
    j = await _job(db, workspace_id)
    st = dict(j.state or {})
    st["files"] = {**(st.get("files") or {}), name: _entry(data, rows, **about)}
    st.update(storage=t.id, saved_at=_now())
    await _manifest(t, workspace_id, st["files"])
    j.state = st
    await db.commit()
    return True


async def get_file(db: AsyncSession, workspace_id: str, name: str, sha256: str) -> bytes | None:
    """Fetch one from the file server; None when it is not there or not what was kept."""
    t = await storage.primary(db, workspace_id)
    if t is None:
        return None
    try:
        return await _read(t, workspace_id, name, sha256)
    except Problem as e:
        log.warning("%s not read from the file server: %s", name, e)
        return None


# ---------------------------------------------------------------- bringing it back


async def _with_parents(
    db: AsyncSession, model: Any, rows: list[dict[str, Any]]
) -> list[dict[str, Any]]:
    """Without the rows whose company, agent, task or skill is gone."""
    for c in model.__table__.c:
        for fk in c.foreign_keys:
            want = {r[c.name] for r in rows if r.get(c.name) is not None}
            if not want:
                continue
            have = set((await db.scalars(select(fk.column).where(fk.column.in_(want)))).all())
            rows = [r for r in rows if r.get(c.name) is None or r[c.name] in have]
    return rows


async def bring_back(
    db: AsyncSession, workspace_id: str, *, dry: bool = False
) -> dict[str, dict[str, int]]:
    """Rows the file server has and the database does not: put back (or only counted)."""
    from . import store

    t = await storage.primary(db, workspace_id)
    if t is None:
        raise storage.StorageError("No file server is set for new files.")
    files = json.loads(await storage.get(t, key(workspace_id, MANIFEST)))["files"]
    out: dict[str, dict[str, int]] = {}
    ws = await db.get(Workspace, workspace_id)
    for name, model in TABLES.items():
        if name not in files:
            continue
        data = await _read(t, workspace_id, f"{name}.jsonl", files[name]["sha256"])
        if data is None:
            raise storage.StorageError(f"{name}.jsonl on the file server is not what was sent.")
        table, cols = model.__table__, {c.name: c for c in _columns(model)}
        rows = [
            {k: _value(cols[k], v) for k, v in json.loads(line).items() if k in cols}
            for line in data.decode().splitlines()
        ]
        rows = [r for r in rows if r.get("workspace_id", workspace_id) == workspace_id]
        pk = [c.name for c in table.primary_key.columns]
        have = {tuple(r) for r in (await db.execute(select(*[table.c[c] for c in pk]))).all()}
        lost = [r for r in rows if tuple(r[c] for c in pk) not in have]
        lost = await _with_parents(db, model, lost)
        back = 0
        if lost and not dry:
            if name in MEANING:
                vecs = await embed.embed([MEANING[name](r) for r in lost])
                for r, v in zip(lost, vecs or [], strict=False):
                    r["embedding"] = v
            for r in lost:
                if name == "pages":
                    r["vault_hash"] = None  # written to the vault again on its next sync
                q = insert(table).values(r).on_conflict_do_nothing().returning(table.c[pk[0]])
                back += (await db.execute(q)).first() is not None
            if table.c[pk[0]].autoincrement is True:  # new rows must not reuse these numbers
                await db.execute(
                    text(
                        f"SELECT setval(pg_get_serial_sequence('{table.name}', '{pk[0]}'), "  # noqa: S608
                        f"(SELECT max({pk[0]}) FROM {table.name}))"
                    )
                )
            if name == "pages" and ws is not None:
                ids = [r["id"] for r in lost]
                q = select(BrainPage).where(BrainPage.id.in_(ids))
                for p in (await db.scalars(q)).all():
                    await store._index(db, p)  # noqa: SLF001 - its sections, links and embeddings
        out[name] = {"kept": len(rows), "missing": len(lost), "back": back}
    if dry:
        await db.rollback()
    else:
        await db.commit()
    return out


# ---------------------------------------------------------------- the round


async def tick() -> dict[str, int]:
    """The worker's 10-minute round: save what changed; once a day check, and learn."""
    from ..documents.offload import quiet_hours
    from ..microsoft import sorter

    sent = 0
    async with SessionLocal() as db:
        for ws in (await db.scalars(select(Workspace.id))).all():
            sent += len((await save(db, ws))["sent"])
            st = await state(db, ws)
            last = st.get("checked_at")
            old = not last or datetime.now(UTC) - datetime.fromisoformat(last) > CHECK_EVERY
            if st.get("files") and old and quiet_hours():
                await check(db, ws)
            if quiet_hours():
                await sorter.learn(db, ws)
    return {"knowledge_files_sent": sent}


async def _main(what: str) -> None:
    async with SessionLocal() as db:
        for ws in (await db.scalars(select(Workspace.id))).all():
            if what == "save":
                print(ws, await save(db, ws))
            elif what == "check":
                print(ws, await check(db, ws))
            else:
                print(ws, await bring_back(db, ws, dry=what != "bring-back"))


if __name__ == "__main__":
    asyncio.run(_main(sys.argv[1] if len(sys.argv) > 1 else "missing"))

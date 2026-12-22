"""Company documents (P24): the folder tree, previews, ZIP downloads, moving files between
folders, and holding back / releasing files the scan flagged.

Included before the files router, so /api/files/tree and /api/files/archive are not read
as a file id. Visibility is the files router's (documents.service.scoped); held-back
(quarantined) files are opened, previewed and downloaded only by people who manage files
(files.may_manage), and every release or hold is in the audit log.
"""

import asyncio
import io
import re
import zipfile
from collections.abc import AsyncIterator
from datetime import UTC, datetime
from typing import Any
from urllib.parse import quote

from fastapi import APIRouter, Depends, Query, Request, status
from fastapi.responses import JSONResponse, Response, StreamingResponse
from pydantic import BaseModel, Field
from sqlalchemy import delete as sa_delete
from sqlalchemy import func, or_, select
from sqlalchemy import update as sa_update
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import undefer

from ...core.db import SessionLocal, get_db
from ...documents import render_pdf
from ...documents.extract import sniff
from ...intake import scan, sort
from ...knowledge import indexer
from ...models import Branch, Department, DocFile, IntakeBatch, Workspace
from ...services import audit
from ..deps import Principal, api_error, require
from .files import (
    INLINE_SAFE,
    FileOut,
    check_branch,
    check_held_back,
    clean_folder,
    file_out,
    get_file,
    may_manage,
    place_refused,
    visible_files,
)

router = APIRouter(prefix="/api/files", tags=["company files"])

MAX_ARCHIVE = 1024 * 1024 * 1024  # 1 GB
CSP = "sandbox; default-src 'none'; img-src 'self'; style-src 'unsafe-inline'"
BANNER = (
    "HELD BACK FOR REVIEW: this file contains passwords or personal data. Agents cannot "
    "read it. Do not share it."
)
TEXT_KINDS = ("text", "csv")
# P170 (owner, 2 Dec 2026): files are never held back (the scan only records and masks).
HOLD_BACK = False
STORED = (".pdf", ".png", ".jpg", ".jpeg", ".gif", ".webp", ".zip", ".docx", ".xlsx", ".pptx")


def _visible(principal: Principal, branch_id: str | None, department_id: str | None = None) -> Any:
    """P143b: `department_id` narrows to one department (a Library unit); never widens."""
    q = select(DocFile).where(DocFile.workspace_id == principal.workspace_id)
    if branch_id:
        q = q.where(DocFile.branch_id == branch_id)
    if department_id:
        q = q.where(DocFile.department_id == department_id)
    return visible_files(q, principal)


def _changeable(
    principal: Principal, branch_id: str | None, department_id: str | None = None
) -> Any:
    """Files this person may change (get_file without the shared library guidelines)."""
    from ...documents import service

    q = select(DocFile).where(DocFile.workspace_id == principal.workspace_id)
    if branch_id:
        q = q.where(DocFile.branch_id == branch_id)
    if department_id:
        q = q.where(DocFile.department_id == department_id)
    return service.scoped(q, DocFile, principal)


def _under(folder: str) -> Any:
    like = folder.replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_")
    return or_(DocFile.folder == folder, DocFile.folder.like(f"{like}/%", escape="\\"))


# ---------------------------------------------------------------- tree


class FolderOut(BaseModel):
    path: str
    files: int  # everything under it, sub-folders included
    direct: int  # files sitting in this folder itself
    size: int
    kinds: dict[str, int]
    flagged: int  # files the scan flagged (held back or not)


class TreeOut(BaseModel):
    folders: list[FolderOut]
    total_files: int
    total_size: int
    root_files: int  # files at the top, in no folder


@router.get("/tree")
async def tree(
    branch_id: str | None = None,
    department_id: str | None = Query(default=None, max_length=40),
    principal: Principal = Depends(require("read")),
    db: AsyncSession = Depends(get_db),
) -> TreeOut:
    """Every folder path (parents included), sorted, with counts of what is under it.
    P143b: `department_id` gives one department's folders (a Library unit)."""
    q = _visible(principal, branch_id, department_id).with_only_columns(
        DocFile.folder, DocFile.kind, DocFile.size, DocFile.quarantined
    )
    folders: dict[str, dict[str, Any]] = {}
    total = size = root = 0
    for row in (await db.execute(q)).all():
        folder, kind, n = row.folder, row.kind, row.size
        held = row.quarantined
        total += 1
        size += n or 0
        # P170 (owner, 2 Dec 2026): no "N held back" marks; only a file still held back counts.
        flagged = bool(held)
        parts = [p for p in (folder or "").split("/") if p]
        if not parts:
            root += 1
        for i in range(1, len(parts) + 1):
            path = "/".join(parts[:i])
            e = folders.setdefault(
                path, {"files": 0, "direct": 0, "size": 0, "kinds": {}, "flagged": 0}
            )
            e["files"] += 1
            e["size"] += n or 0
            e["kinds"][kind or "other"] = e["kinds"].get(kind or "other", 0) + 1
            e["flagged"] += int(flagged)
            if i == len(parts):
                e["direct"] += 1
    for saved in _saved_seen(
        await _saved_folders(db, principal.workspace_id), principal, branch_id, department_id
    ):
        parts = saved["path"].split("/")
        for i in range(1, len(parts) + 1):  # P61: created folders show while still empty
            folders.setdefault(
                "/".join(parts[:i]),
                {"files": 0, "direct": 0, "size": 0, "kinds": {}, "flagged": 0},
            )
    return TreeOut(
        folders=[FolderOut(path=p, **folders[p]) for p in sorted(folders, key=str.lower)],
        total_files=total,
        total_size=size,
        root_files=root,
    )


# ---------------------------------------------------------------- moving


class MoveIn(BaseModel):
    ids: list[str] = Field(min_length=1, max_length=500)
    folder: str = Field(default="", max_length=300)


class MoveOut(BaseModel):
    moved: int
    folder: str


async def move_one(db: AsyncSession, principal: Principal, file_id: str, folder: str) -> DocFile:
    """One file into `folder` (already cleaned): a file this person may change, else 404.
    P156: shared with the Library's AI sorting (library.organize_apply)."""
    f = await get_file(db, principal, file_id)  # 404 for anything this person cannot see
    f.folder = folder
    f.folder_by = "person"  # P149c: a person placed it; the sorter leaves it there
    return f


@router.post("/move")
async def move(
    body: MoveIn,
    principal: Principal = Depends(require("work.write")),
    db: AsyncSession = Depends(get_db),
) -> MoveOut:
    folder = clean_folder(body.folder)
    ids = list(dict.fromkeys(body.ids))
    for fid in ids:
        await move_one(db, principal, fid, folder)
    await audit.record(
        db,
        principal.workspace_id,
        principal.actor,
        "file.moved",
        after={"ids": ids[:50], "count": len(ids), "folder": folder},
    )
    await db.commit()
    return MoveOut(moved=len(ids), folder=folder)


# ---------------------------------------------------------------- P61 copying


class CopyIn(BaseModel):
    ids: list[str] = Field(min_length=1, max_length=200)
    folder: str = Field(default="", max_length=300)


class CopyOut(BaseModel):
    copied: int
    ids: list[str]  # the new files, in the order asked
    skipped: list[str] = Field(default_factory=list)  # held-back files, not copied


def copy_name(name: str, taken: set[str]) -> str:
    """The name as it is when free in the folder, else "x (copy).pdf", "x (copy 2).pdf"..."""
    if name.casefold() not in taken:
        return name
    stem, dot, ext = name.rpartition(".")
    if not dot or not stem:
        stem, ext = name, ""
    n = 1
    while True:
        tag = " (copy)" if n == 1 else f" (copy {n})"
        candidate = f"{stem[: 200 - len(tag) - len(ext) - 1]}{tag}" + (f".{ext}" if ext else "")
        if candidate.casefold() not in taken:
            return candidate
        n += 1


@router.post("/copy")
async def copy_files(
    body: CopyIn,
    principal: Principal = Depends(require("work.write")),
    db: AsyncSession = Depends(get_db),
) -> CopyOut:
    """A copy of each file (its bytes, read text, summary, kind and labels) in `folder`,
    made by this person. Held-back files are left out (listed in `skipped`)."""
    from ...documents import storage
    from ...documents.provenance import desk_owner
    from .files import start_reading

    folder = clean_folder(body.folder)
    taken = {
        n.casefold()
        for n in (
            await db.scalars(
                select(DocFile.name).where(
                    DocFile.workspace_id == principal.workspace_id, DocFile.folder == folder
                )
            )
        ).all()
    }
    owner = await desk_owner(db, principal.actor, None, None)
    made: list[DocFile] = []
    sources: list[str] = []
    skipped: list[str] = []
    for fid in list(dict.fromkeys(body.ids)):
        f = await get_file(db, principal, fid, library_ok=True)  # 404 outside their scope
        if f.quarantined:
            skipped.append(f.id)
            continue
        try:
            data = await storage.read(db, f)
        except storage.StorageError as e:
            raise api_error(status.HTTP_502_BAD_GATEWAY, "storage_unavailable", str(e)) from e
        text = await db.scalar(select(DocFile.text).where(DocFile.id == f.id)) or ""
        name = copy_name(f.name, taken)
        taken.add(name.casefold())
        new = DocFile(
            workspace_id=principal.workspace_id,
            branch_id=f.branch_id,
            department_id=f.department_id,
            name=name,
            mime=f.mime,
            size=len(data),
            sha256=f.sha256,
            status=f.status,
            text=text,
            pages=f.pages,
            ocr=f.ocr,
            kind=f.kind,
            title=f.title,
            summary=f.summary,
            fields=dict(f.fields or {}),
            expires_on=f.expires_on,
            error=f.error,
            source=f.source,
            created_by=principal.actor,
            folder=folder,
            sensitive=dict(f.sensitive or {}),
            quarantined=False,
            restricted=f.restricted,
            origin="person",
            owner_user_id=owner,
            labels=list(f.labels or []),
            keywords=list(f.keywords or []),  # P149c
            folder_by="person",
            compression=dict(f.compression) if f.compression else None,  # P143c
        )
        await storage.store_new(db, new, data)  # P40: where new files go, like an upload
        db.add(new)
        await db.flush()
        made.append(new)
        sources.append(f.id)
    if made:
        await audit.record(
            db,
            principal.workspace_id,
            principal.actor,
            "file.copied",
            after={
                "from": sources[:50],
                "ids": [m.id for m in made][:50],
                "count": len(made),
                "folder": folder,
            },
        )
    await db.commit()
    for m in made:
        if m.status == "reading":  # the original was still being read: read the copy too
            await start_reading(m.id)
    return CopyOut(copied=len(made), ids=[m.id for m in made], skipped=skipped)


# ---------------------------------------------------------------- P61 folders

FOLDERS_KEY = "file_folders"


async def _saved_folders(
    db: AsyncSession, workspace_id: str, *, lock: bool = False
) -> list[dict[str, Any]]:
    """The folders people created ({path, branch_id}), empty or not."""
    q = select(Workspace.settings).where(Workspace.id == workspace_id)
    if lock:
        # P122 (speed): FOR NO KEY UPDATE. Writers of the settings still wait for each other, but
        # the workspace's new rows (tasks, files, mail, audit), whose foreign key checks share
        # the row, no longer wait behind this lock (or this lock behind them).
        q = q.with_for_update(key_share=True)
    settings = await db.scalar(q) or {}
    out: list[dict[str, Any]] = []
    for e in settings.get(FOLDERS_KEY) or []:
        if isinstance(e, dict) and isinstance(e.get("path"), str) and e["path"]:
            out.append(
                {
                    "path": e["path"],
                    "branch_id": e.get("branch_id") or None,
                    "department_id": e.get("department_id") or None,  # P143b: a unit's
                }
            )
    return out


async def _save_folders(db: AsyncSession, workspace_id: str, entries: list[dict[str, Any]]) -> None:
    """P148b: only this key, in one statement (the rest of the settings as others left them)."""
    from ...core import workspace_settings

    unique: dict[tuple[str, str | None, str | None], dict[str, Any]] = {}
    for e in entries:
        unique.setdefault((e["path"], e["branch_id"], e.get("department_id")), e)
    sync = db.sync_session  # a Workspace already loaded here is kept up to date (no query)
    ws = sync.identity_map.get(sync.identity_key(Workspace, workspace_id))
    await workspace_settings.merge(db, workspace_id, {FOLDERS_KEY: list(unique.values())}, ws)


def _company_ok(principal: Principal, branch_id: str | None) -> bool:
    from ...knowledge import area, grants

    a = area.of(principal)
    if a is not None:  # P212: of the places their Prima post opens (_place_ok)
        return a.all or branch_id is None or branch_id in a.browses
    sc = principal.scope
    if grants.units_only(principal):  # P170: a Unit HOD: their units' folders only (_granted)
        return False
    return sc.everything or branch_id is None or sc.in_branch(branch_id)


def _place_ok(principal: Principal, e: dict[str, Any]) -> bool:
    """P212: a created folder of a unit they work in, or of a company they open."""
    from ...knowledge import area

    a, dept = area.of(principal), e.get("department_id")
    if a is None or a.all or not dept:
        return _company_ok(principal, e["branch_id"])
    return a.opens(e["branch_id"], dept)


def _granted(principal: Principal, e: dict[str, Any]) -> bool:
    """P144: a created folder of a company, or of a unit / department, given to them."""
    from ...knowledge import grants

    g = grants.of(principal)
    if g is None:
        return False
    dept = e.get("department_id")
    return g.department(dept) if dept else g.company(e["branch_id"])


def _saved_seen(
    entries: list[dict[str, Any]],
    principal: Principal,
    branch_id: str | None,
    department_id: str | None = None,
) -> list[dict[str, Any]]:
    """Created folders this person sees: of their company (or the whole workspace), and of
    the company asked for when one is. P143b: with a department, only the folders made in
    that unit."""
    return [
        e
        for e in entries
        if (_place_ok(principal, e) or _granted(principal, e))
        and (branch_id is None or e["branch_id"] == branch_id)
        and (department_id is None or e.get("department_id") == department_id)
    ]


def _is_under(path: str, base: str) -> bool:
    return path == base or path.startswith(base + "/")


async def _unit_department(
    db: AsyncSession, principal: Principal, branch_id: str | None, department_id: str | None
) -> str | None:
    """P143b: a folder made, renamed or removed inside a Library unit: that department, of
    the company asked for, and one this person may file under (files.place_refused)."""
    if not department_id:
        return None
    d = await db.get(Department, department_id)
    if d is None or d.workspace_id != principal.workspace_id or d.branch_id != branch_id:
        raise api_error(
            status.HTTP_400_BAD_REQUEST, "bad_department", "Pick a department of that company."
        )
    if place_refused(principal, branch_id, department_id) is not None:
        raise api_error(
            status.HTTP_403_FORBIDDEN,
            "out_of_scope",
            "You can add documents to your department only.",
        )
    return department_id


def _named(raw: str) -> str:
    path = clean_folder(raw)
    if not path:
        raise api_error(
            status.HTTP_422_UNPROCESSABLE_CONTENT, "folder_name", "Give the folder a name."
        )
    return path


class FolderIn(BaseModel):
    path: str = Field(min_length=1, max_length=300)
    branch_id: str | None = None
    # P143b: a folder of a Library unit (one department's files).
    department_id: str | None = Field(default=None, max_length=40)


class FolderSaved(BaseModel):
    path: str
    branch_id: str | None


class FolderRenameIn(BaseModel):
    path: str = Field(min_length=1, max_length=300)
    to: str = Field(min_length=1, max_length=300)
    branch_id: str | None = None
    department_id: str | None = Field(default=None, max_length=40)


class FolderMovedOut(BaseModel):
    moved: int


@router.post("/folders", status_code=status.HTTP_201_CREATED)
async def create_folder(
    body: FolderIn,
    principal: Principal = Depends(require("work.write")),
    db: AsyncSession = Depends(get_db),
) -> FolderSaved:
    """A new, empty folder (kept in the workspace's settings until files go in it)."""
    path = _named(body.path)
    await check_branch(db, principal, body.branch_id)
    dept = await _unit_department(db, principal, body.branch_id, body.department_id)
    from ...knowledge import area

    if area.of(principal) is not None and place_refused(principal, body.branch_id, dept):  # P212
        raise api_error(
            status.HTTP_403_FORBIDDEN,
            "out_of_scope",
            "You can add documents to your company only.",
        )
    saved = await _saved_folders(db, principal.workspace_id, lock=True)
    has_files = await db.scalar(
        _visible(principal, body.branch_id, dept).where(_under(path)).with_only_columns(DocFile.id)
    )
    if has_files or any(
        e["path"] == path and e["branch_id"] == body.branch_id and e["department_id"] == dept
        for e in saved
    ):
        raise api_error(status.HTTP_409_CONFLICT, "folder_exists", "That folder already exists.")
    await _save_folders(
        db,
        principal.workspace_id,
        [*saved, {"path": path, "branch_id": body.branch_id, "department_id": dept}],
    )
    await audit.record(
        db,
        principal.workspace_id,
        principal.actor,
        "folder.created",
        after={"path": path, "branch_id": body.branch_id, "department_id": dept},
    )
    await db.commit()
    return FolderSaved(path=path, branch_id=body.branch_id)


@router.post("/folders/rename")
async def rename_folder(
    body: FolderRenameIn,
    principal: Principal = Depends(require("work.write")),
    db: AsyncSession = Depends(get_db),
) -> FolderMovedOut:
    """Rename or move a folder: every file this person sees in it or below it, and the
    created folders below it, get the new path. Moving it to a new parent is a rename
    ("A/B" -> "C/B")."""
    from ...documents.service import DESK_ROOTS

    src, dst = _named(body.path), _named(body.to)
    await check_branch(db, principal, body.branch_id)
    if _is_under(dst, src):
        raise api_error(
            status.HTTP_422_UNPROCESSABLE_CONTENT,
            "folder_into_itself",
            "A folder cannot be moved into itself.",
        )
    if src in DESK_ROOTS:
        raise api_error(
            status.HTTP_422_UNPROCESSABLE_CONTENT,
            "folder_fixed",
            "This folder cannot be renamed or moved.",
        )
    dept = await _unit_department(db, principal, body.branch_id, body.department_id)
    # P148b: the files first, the workspace row last. Locked first, it stayed locked while every
    # file of the folder was rewritten (each waiting for anyone working on that file): on the
    # live server other folder changes and settings waited up to two and a half minutes.
    saved = await _saved_folders(db, principal.workspace_id)
    files = list(
        (await db.scalars(_changeable(principal, body.branch_id, dept).where(_under(src)))).all()
    )

    def under_src(entries: list[dict[str, Any]]) -> list[dict[str, Any]]:
        seen = {id(e) for e in _saved_seen(entries, principal, body.branch_id, dept)}
        return [e for e in entries if id(e) in seen and _is_under(e["path"], src)]

    moved_saved = under_src(saved)
    if not files and not moved_saved:
        raise api_error(status.HTTP_404_NOT_FOUND, "folder_not_found", "That folder is not here.")
    new_paths = [dst + f.folder[len(src) :] for f in files] + [
        dst + e["path"][len(src) :] for e in moved_saved
    ]
    if any(len(p) > 300 for p in new_paths):
        raise api_error(
            status.HTTP_422_UNPROCESSABLE_CONTENT,
            "folder_too_long",
            "That folder path is too long.",
        )
    for f in files:
        f.folder = dst + f.folder[len(src) :]
        f.folder_by = "person"  # P149c
    if moved_saved:
        await db.flush()  # the files' rows, before the workspace row
        saved = await _saved_folders(db, principal.workspace_id, lock=True)  # as they are now
        for e in under_src(saved):
            e["path"] = dst + e["path"][len(src) :]
        await _save_folders(db, principal.workspace_id, saved)
    from ...knowledge import shares

    await shares.moved(db, principal.workspace_id, body.branch_id, dept, src, dst)  # P212
    await audit.record(
        db,
        principal.workspace_id,
        principal.actor,
        "folder.renamed",
        before={"path": src},
        after={"path": dst, "files": len(files), "branch_id": body.branch_id},
    )
    await db.commit()
    return FolderMovedOut(moved=len(files))


class FolderDeleteIn(FolderIn):
    # P159 (the owner, 2 Dec 2026: "add one more button 'confirm delete' so they won't need to
    # go in and delete one by one the files"): the folder and every file under it this person
    # may delete. `files` is how many files they saw in it (the tree's count): refused when
    # it changed meanwhile, so nobody deletes files they never saw.
    everything: bool = False
    files: int | None = Field(default=None, ge=0)


class FolderDeletedOut(BaseModel):
    deleted: int  # files deleted
    left: int  # files still under it (not theirs to delete, or held back)
    held_back: int  # of those left: held back for review (only file managers delete them)
    not_allowed: int  # of those left: not theirs to delete (or not visible to them)
    folder_deleted: bool  # nothing was left, so the folder (and its sub-folders) went too


# One "delete everything" deletes at most this many files (a bigger folder: its sub-folders
# first). Keeps the transaction (and the audit line) of one click bounded.
MAX_FOLDER_FILES = 5000


@router.post("/folders/delete", status_code=status.HTTP_204_NO_CONTENT)
async def delete_folder(
    body: FolderDeleteIn,
    principal: Principal = Depends(require("work.write")),
    db: AsyncSession = Depends(get_db),
) -> Response:
    """Remove an empty folder (and the empty folders created below it). Refused while any
    file is in it, even one this person cannot see. P159: with `everything`, the files under
    it go first (each as if deleted one by one), then the folders when nothing is left."""
    path = _named(body.path)
    await check_branch(db, principal, body.branch_id)
    dept = await _unit_department(db, principal, body.branch_id, body.department_id)
    if body.everything:
        return await _delete_everything(db, principal, body, path, dept)
    q = select(DocFile.id).where(DocFile.workspace_id == principal.workspace_id, _under(path))
    if body.branch_id:
        q = q.where(DocFile.branch_id == body.branch_id)
    if dept:
        q = q.where(DocFile.department_id == dept)
    if await db.scalar(q.limit(1)):
        raise api_error(
            status.HTTP_409_CONFLICT, "folder_not_empty", "This folder still has files."
        )
    await _drop_saved_under(db, principal, body.branch_id, dept, path, 0)
    return Response(status_code=status.HTTP_204_NO_CONTENT)


async def _drop_saved_under(
    db: AsyncSession,
    principal: Principal,
    branch_id: str | None,
    dept: str | None,
    path: str,
    files: int,
) -> int:
    """The created folders at or under `path` this person sees go, with one audit line
    (commits when anything changed). Returns how many created folders went."""
    from ...knowledge import shares

    await shares.moved(db, principal.workspace_id, branch_id, dept, path, "")  # P212
    saved = await _saved_folders(db, principal.workspace_id, lock=True)
    seen = {id(e) for e in _saved_seen(saved, principal, branch_id, dept)}
    gone = [e for e in saved if id(e) in seen and _is_under(e["path"], path)]
    if gone:
        await _save_folders(db, principal.workspace_id, [e for e in saved if e not in gone])
    if gone or files:
        await audit.record(
            db,
            principal.workspace_id,
            principal.actor,
            "folder.deleted",
            before={
                "path": path,
                "branch_id": branch_id,
                "folders": len(gone),
                **({"files": files} if files else {}),
            },
        )
    await db.commit()
    return len(gone)


async def _delete_everything(
    db: AsyncSession, principal: Principal, body: FolderDeleteIn, path: str, dept: str | None
) -> JSONResponse:
    """P159: every file under the folder this person may delete (files.delete_file's rule:
    a file they may change; held-back files only by people who manage files), then the
    folder when nothing is left. One audit line with the counts.

    P171 (Fitri, 2 Dec 2026: "deleting a folder that has items fails ... they must open it and
    delete everything first"): all or nothing. When any file under it (sub-folders too) is not
    theirs to delete, or is one they cannot see, nothing is deleted and the answer names those
    files. Otherwise every file goes with its passages, search rows and stored bytes (the
    storage target's object), then the folder and every folder under it."""
    from ...documents import filecache
    from ...documents.service import DESK_ROOTS
    from ...models import CompanyKit
    from .bulk_delete import _drop_search, _forget_bytes

    if path in DESK_ROOTS:
        raise api_error(
            status.HTTP_422_UNPROCESSABLE_CONTENT,
            "folder_fixed",
            "This folder cannot be deleted with everything in it.",
        )
    ws = principal.workspace_id
    seen_now = int(
        await db.scalar(
            _visible(principal, body.branch_id, dept)
            .where(_under(path))
            .with_only_columns(func.count(DocFile.id))
            .order_by(None)
        )
        or 0
    )
    if body.files is not None and body.files != seen_now:
        raise api_error(
            status.HTTP_409_CONFLICT,
            "folder_changed",
            "This folder changed since you looked: it now holds {n} files. Check it, then "
            "delete it again.",
            n=seen_now,
        )
    every_q = select(DocFile.id, DocFile.name).where(DocFile.workspace_id == ws, _under(path))
    if body.branch_id:
        every_q = every_q.where(DocFile.branch_id == body.branch_id)
    if dept:
        every_q = every_q.where(DocFile.department_id == dept)
    every = (await db.execute(every_q.limit(MAX_FOLDER_FILES + 1))).all()
    if len(every) > MAX_FOLDER_FILES:
        raise api_error(
            status.HTTP_422_UNPROCESSABLE_CONTENT,
            "folder_too_big",
            "This folder holds more than {n} files. Delete its sub-folders first.",
            n=MAX_FOLDER_FILES,
        )
    rows = (
        await db.execute(
            _changeable(principal, body.branch_id, dept)
            .where(_under(path))
            .with_only_columns(
                DocFile.id,
                DocFile.name,
                DocFile.quarantined,
                DocFile.storage_id,
                DocFile.storage_key,
            )
            .order_by(None)
        )
    ).all()
    manager = may_manage(principal)
    doomed = [r for r in rows if manager or not r.quarantined]
    held = len(rows) - len(doomed)
    await _refuse_unless_all(db, principal, body, dept, path, every, {r.id for r in doomed})
    ids = [r.id for r in doomed]
    forget: list[tuple[str, str]] = []
    for part in range(0, len(ids), 500):
        chunk = ids[part : part + 500]
        await db.execute(
            sa_update(CompanyKit)
            .where(CompanyKit.logo_file_id.in_(chunk))
            .values(logo_file_id=None)
            .execution_options(synchronize_session=False)
        )
        await _drop_search(db, "file", chunk)
    for r in doomed:
        await indexer.remove(db, "file", r.id)  # P18: its library passages go with it
        # P40: only what we wrote ourselves (agentic/...): a company's own files never are.
        if r.storage_id and r.storage_key and r.storage_key.startswith("agentic/"):
            forget.append((r.storage_id, r.storage_key))
    for part in range(0, len(ids), 500):
        await db.execute(
            sa_delete(DocFile)
            .where(DocFile.workspace_id == ws, DocFile.id.in_(ids[part : part + 500]))
            .execution_options(synchronize_session=False)
        )
    left_q = select(func.count(DocFile.id)).where(DocFile.workspace_id == ws, _under(path))
    if body.branch_id:
        left_q = left_q.where(DocFile.branch_id == body.branch_id)
    if dept:
        left_q = left_q.where(DocFile.department_id == dept)
    left = int(await db.scalar(left_q) or 0)
    await audit.record(
        db,
        ws,
        principal.actor,
        "folder.emptied",
        before={
            "path": path,
            "branch_id": body.branch_id,
            "department_id": dept,
            "files": len(ids),
            "names": [r.name for r in doomed[:50]],
        },
        after={"left": left, "held_back": held},
    )
    await db.commit()
    for i in ids:
        filecache.drop(i)
    if ids:
        from ...search import index as search_index

        await search_index._bump(ws)  # suggestion caches key on the index generation
    await _forget_bytes(db, forget)
    folders_gone = False
    if not left:
        await _drop_saved_under(db, principal, body.branch_id, dept, path, 0)
        folders_gone = True
    return JSONResponse(
        FolderDeletedOut(
            deleted=len(ids),
            left=left,
            held_back=held,
            not_allowed=max(0, left - held),
            folder_deleted=folders_gone,
        ).model_dump()
    )


async def _refuse_unless_all(
    db: AsyncSession,
    principal: Principal,
    body: FolderDeleteIn,
    dept: str | None,
    path: str,
    every: Any,
    allowed: set[str],
) -> None:
    """P171: refuse (nothing deleted) when any file under the folder is not this person's to
    delete: the ones they see are named, the ones they cannot see are counted."""
    blocked = [r for r in every if r.id not in allowed]
    if not blocked:
        return
    seen = set(
        (
            await db.scalars(
                _visible(principal, body.branch_id, dept)
                .where(_under(path), DocFile.id.in_([r.id for r in blocked]))
                .with_only_columns(DocFile.id)
                .order_by(None)
            )
        ).all()
    )
    named = sorted(r.name for r in blocked if r.id in seen)
    hidden = len(blocked) - len(named)
    shown = ", ".join(named[:5]) + (f" (+{len(named) - 5})" if len(named) > 5 else "")
    await audit.record(
        db,
        principal.workspace_id,
        principal.actor,
        "folder.delete_refused",
        before={"path": path, "branch_id": body.branch_id, "department_id": dept},
        after={"blocked": len(blocked), "names": named[:50], "hidden": hidden},
    )
    await db.commit()
    if named and hidden:
        raise api_error(
            status.HTTP_409_CONFLICT,
            "folder_not_all_yours",
            "Nothing was deleted. {n} files in this folder are not yours to delete: {names}, "
            "and {hidden} more you cannot see. Ask whoever manages them, or move your own "
            "files out instead.",
            n=len(blocked),
            names=shown,
            hidden=hidden,
        )
    if named:
        raise api_error(
            status.HTTP_409_CONFLICT,
            "folder_not_all_yours",
            "Nothing was deleted. {n} files in this folder are not yours to delete: {names}. "
            "Ask whoever manages them, or move your own files out instead.",
            n=len(blocked),
            names=shown,
        )
    raise api_error(
        status.HTTP_409_CONFLICT,
        "folder_not_all_yours",
        "Nothing was deleted. This folder holds {hidden} files you cannot see, so it cannot "
        "be deleted with everything in it. Ask whoever manages them.",
        hidden=hidden,
    )


# ---------------------------------------------------------------- preview


def _text_pdf(f: DocFile, text: str) -> bytes:
    body = text.strip() or (
        "This file is still being read."
        if f.status == "reading"
        else "No text could be read from this file. Download it to open it in its own program."
    )
    title = f"Text preview of {f.name}"
    body = f"*{title}*\n\n{body}"
    if f.quarantined:
        body = f"**{BANNER}**\n\n{body}"
    # Page marks from the reader become small headings, so the preview keeps its pages.
    body = re.sub(r"^\[page (\d+)\]$", r"### Page \1", body, flags=re.M)
    return render_pdf.render(body[:400_000], title, None, True)


def _image_png(data: bytes) -> bytes | None:
    """TIFF, BMP and other pictures browsers cannot show, as PNG."""
    try:
        from PIL import Image

        img = Image.open(io.BytesIO(data))
        img.seek(0)
        out = io.BytesIO()
        img.convert("RGB").save(out, format="PNG")
        return out.getvalue()
    except Exception:  # noqa: BLE001 - not a picture after all: fall back to text
        return None


@router.get("/{file_id}/preview")
async def preview(
    file_id: str,
    request: Request,
    principal: Principal = Depends(require("read")),
    db: AsyncSession = Depends(get_db),
) -> Response:
    """Something the browser can show for every file: PDFs and pictures as they are, text
    as plain text, and Word, Excel, PowerPoint (and anything else) as a PDF of its text.
    P149a: a PDF or picture the browser shows as it is streams from where it is kept (only
    its first bytes are read here to check its type)."""
    f = await get_file(db, principal, file_id, library_ok=True)
    check_held_back(principal, f)
    from ...documents import serve, storage  # P40: the bytes may live outside the database

    headers = {
        "Content-Disposition": f"inline; filename*=UTF-8''{quote(f.name)}",
        "Content-Security-Policy": CSP,
        "X-Content-Type-Options": "nosniff",
        "Cache-Control": "private, no-store",
    }
    if f.mime in INLINE_SAFE and sniff(await storage.read_head(db, f), f.name, f.mime) in (
        "pdf",
        "image",
    ):
        try:
            return await serve.file_response(db, f, request, media_type=f.mime, headers=headers)
        except storage.StorageError:
            pass  # shown from its text below
    row = await db.scalar(select(DocFile).where(DocFile.id == f.id).options(undefer(DocFile.text)))
    data = await storage.read_id(db, f.id)
    text = (row.text if row else "") or ""
    kind = sniff(data, f.name, f.mime)
    if f.mime in INLINE_SAFE and (kind in ("pdf", "image")):
        return Response(content=data, media_type=f.mime, headers=headers)
    if kind == "image" and (png := _image_png(data)):
        return Response(content=png, media_type="image/png", headers=headers)
    if kind in TEXT_KINDS or f.mime.startswith("text/") or f.name.lower().endswith(".md"):
        body = data.decode("utf-8-sig", errors="replace")
        if f.quarantined:
            body = f"{BANNER}\n\n{body}"
        return Response(content=body, media_type="text/plain; charset=utf-8", headers=headers)
    # P170: the PDF of a file's text is made once per version (off the event loop) and kept.
    key = f"filepreview:{f.id}:{f.sha256}:{f.size}:{f.status}:{len(text)}:{int(f.quarantined)}"
    pdf = await _cached_view(key)
    if pdf is None:
        pdf = await asyncio.to_thread(_text_pdf, f, text)
        await _keep_view(key, pdf)
    headers["Content-Disposition"] = (
        f"inline; filename*=UTF-8''{quote(re.sub(r'[.][^.]+$', '', f.name) + '.pdf')}"
    )
    return Response(content=pdf, media_type="application/pdf", headers=headers)


@router.get("/{file_id}/view")
async def view(
    file_id: str,
    principal: Principal = Depends(require("read")),
    db: AsyncSession = Depends(get_db),
) -> JSONResponse:
    """P61: the file as the web shows it in place: a table (Excel, CSV), safe HTML (Word,
    PowerPoint), text, or a pointer to show it from /preview or /download?inline=1 (PDF,
    pictures, audio, video). Held back like /preview."""
    from ...documents import storage, viewer

    f = await get_file(db, principal, file_id, library_ok=True)
    check_held_back(principal, f)
    headers = {"Cache-Control": "private, no-store"}
    # P170 (owner, 2 Dec 2026: "make sure file preview is fast"): a PDF, picture, audio or video
    # is shown from the file itself, so only its first bytes are read here (it used to fetch the
    # whole file, from the file server too, on every open); a Word, Excel or PowerPoint file's
    # view is made once per version of the file and kept for a day.
    try:
        head = await storage.read_head(db, f)
    except storage.StorageError:
        head = b""
    if head:
        media = viewer.media_mime(f.name, f.mime)
        kind = sniff(head, f.name, f.mime)
        if kind in ("pdf", "image"):
            return JSONResponse({"type": kind}, headers=headers)
        if media:
            return JSONResponse({"type": "media", "mime": media}, headers=headers)
    key = f"fileview:{f.id}:{f.sha256}:{f.size}"
    hit = await _cached_view(key)
    if hit is not None:
        return Response(content=hit, media_type="application/json", headers=headers)
    data = await storage.read_id(db, f.id)
    text = await db.scalar(select(DocFile.text).where(DocFile.id == f.id)) or ""
    out = await asyncio.to_thread(viewer.view, data, f.name, f.mime, text)
    resp = JSONResponse(out, headers=headers)
    if data and out.get("type") in ("table", "html"):
        await _keep_view(key, bytes(resp.body))
    return resp


VIEW_TTL = 24 * 3600
VIEW_MAX = 4 * 1024 * 1024  # a bigger view is made again each time


async def _cached_view(key: str) -> bytes | None:
    from ...core.valkey import valkey_bytes

    try:
        return await valkey_bytes().get(key)
    except Exception:  # noqa: BLE001 - no Valkey: made again
        return None


async def _keep_view(key: str, body: bytes) -> None:
    if len(body) > VIEW_MAX:
        return
    from ...core.valkey import valkey_bytes

    try:
        await valkey_bytes().set(key, body, ex=VIEW_TTL)
    except Exception:  # noqa: BLE001 - not kept: made again next time
        return


# ---------------------------------------------------------------- archive


def _safe_part(p: str) -> str:
    p = re.sub(r'[\x00-\x1f<>:"|?*]', "_", p).strip().strip(".")
    return p or "_"


def _arcname(folder: str, name: str, base: str, used: set[str]) -> str:
    parts = [p for p in folder.split("/") if p]
    if base:
        drop = len([p for p in base.split("/") if p]) - 1  # keep the chosen folder on top
        parts = parts[max(drop, 0) :]
    path = "/".join([*(_safe_part(p) for p in parts), _safe_part(name)])
    stem, dot, ext = path.rpartition(".")
    if not dot or "/" in ext:
        stem, ext = path, ""
    candidate, n = path, 2
    while candidate.lower() in used:
        candidate = f"{stem} ({n}).{ext}" if ext else f"{stem} ({n})"
        n += 1
    used.add(candidate.lower())
    return candidate


class _Sink:
    """A write-only stream zipfile can write to; chunks are handed out as they come."""

    def __init__(self) -> None:
        self.buf = bytearray()

    def write(self, b: bytes) -> int:
        self.buf.extend(b)
        return len(b)

    def flush(self) -> None:
        pass

    def take(self) -> bytes:
        out = bytes(self.buf)
        self.buf.clear()
        return out


def _ids(raw: list[str]) -> list[str]:
    return [i.strip() for chunk in raw for i in chunk.split(",") if i.strip()][:2000]


@router.get("/archive")
async def archive(
    branch_id: str | None = None,
    folder: str | None = Query(default=None, max_length=300),
    batch_id: str | None = Query(default=None, max_length=40),
    ids: list[str] = Query(default_factory=list),
    department_id: str | None = Query(default=None, max_length=40),
    principal: Principal = Depends(require("read")),
    db: AsyncSession = Depends(get_db),
) -> StreamingResponse:
    """A ZIP of the files this person may see (a company, one folder and everything under
    it, one upload, or chosen ids), folders kept. Held-back files only for people who manage
    files (X-Held-Back says how many were left out). At most 1 GB."""
    await check_branch(db, principal, branch_id)
    base = clean_folder(folder) if folder else ""
    q = _visible(principal, branch_id, department_id).with_only_columns(
        DocFile.id, DocFile.folder, DocFile.name, DocFile.size, DocFile.quarantined
    )
    if base:
        q = q.where(_under(base))
    if batch_id:
        q = q.where(DocFile.batch_id == batch_id)
    chosen = _ids(ids)
    if chosen:
        q = q.where(DocFile.id.in_(chosen))
    rows = (await db.execute(q.order_by(DocFile.folder, DocFile.name, DocFile.id))).all()
    manager = may_manage(principal)
    held = sum(1 for r in rows if r.quarantined and not manager)
    rows = [r for r in rows if manager or not r.quarantined]
    if not rows:
        raise api_error(
            status.HTTP_404_NOT_FOUND, "nothing_to_zip", "There are no files here to download."
        )
    total = sum(r.size or 0 for r in rows)
    if total > MAX_ARCHIVE:
        raise api_error(
            status.HTTP_413_REQUEST_ENTITY_TOO_LARGE,
            "archive_too_large",
            "That is {size} MB of files; one download can hold up to 1 GB. Download one "
            "folder at a time.",
            size=total // (1024 * 1024),
        )
    title = await _zip_title(db, branch_id, base, batch_id, bool(chosen))
    used: set[str] = set()
    plan = [(r.id, _arcname(r.folder or "", r.name, base, used)) for r in rows]
    await audit.record(
        db,
        principal.workspace_id,
        principal.actor,
        "file.archive",
        after={"files": len(plan), "size": total, "folder": base, "batch_id": batch_id},
    )
    await db.commit()

    async def chunks() -> AsyncIterator[bytes]:
        sink = _Sink()
        with zipfile.ZipFile(sink, "w", allowZip64=True) as zf:  # type: ignore[arg-type]
            for fid, arc in plan:
                async with SessionLocal() as s:
                    from ...documents import storage  # P40: wherever the bytes live

                    data = await storage.read_id(s, fid)
                info = zipfile.ZipInfo(arc, date_time=datetime.now(UTC).timetuple()[:6])
                info.compress_type = (
                    zipfile.ZIP_STORED if arc.lower().endswith(STORED) else zipfile.ZIP_DEFLATED
                )
                zf.writestr(info, bytes(data or b""))
                yield sink.take()
        yield sink.take()

    return StreamingResponse(
        chunks(),
        media_type="application/zip",
        headers={
            "Content-Disposition": f"attachment; filename*=UTF-8''{quote(title)}.zip",
            "X-Held-Back": str(held),
            "Cache-Control": "private, no-store",
        },
    )


async def _zip_title(
    db: AsyncSession, branch_id: str | None, base: str, batch_id: str | None, chosen: bool
) -> str:
    company = ""
    if branch_id:
        b = await db.get(Branch, branch_id)
        company = b.name if b else ""
    if batch_id:
        batch = await db.get(IntakeBatch, batch_id)
        what = batch.name if batch and batch.name else "Upload"
    elif base:
        what = base.rsplit("/", 1)[-1]
    else:
        what = "Selected files" if chosen else "All files"
    name = f"{company} - {what}" if company else what
    return re.sub(r'[\x00-\x1f\\/<>:"|?*]', "_", name).strip()[:120] or "files"


# ---------------------------------------------------------------- hold back / release


class ReviewIn(BaseModel):
    reason: str = Field(min_length=3, max_length=300)


def _now() -> str:
    return datetime.now(UTC).isoformat(timespec="seconds")


@router.post("/{file_id}/release")
async def release(
    file_id: str,
    body: ReviewIn,
    principal: Principal = Depends(require("read")),
    db: AsyncSession = Depends(get_db),
) -> FileOut:
    """A manager checked a held-back file and lets agents read it. The scan's record stays
    (with who released it and why); how-to material from an upload then joins the library."""
    from .library import start_index

    if not may_manage(principal):
        raise api_error(
            status.HTTP_403_FORBIDDEN,
            "forbidden",
            "Only people who manage files can release a held-back file.",
        )
    f = await get_file(db, principal, file_id)
    if not f.quarantined:
        raise api_error(status.HTTP_400_BAD_REQUEST, "not_held_back", "This file is not held back.")
    before = {"quarantined": True, "sensitive": scan.reasons(f.sensitive or {})}
    f.quarantined = False
    f.sensitive = {
        **(f.sensitive or {}),
        "released": True,
        "reviewed_by": principal.actor,
        "reviewed_at": _now(),
        "review_reason": body.reason.strip(),
    }
    if f.batch_id and f.status == "ready":  # P36: every company document is in the library
        f.library = True
        f.restricted = (
            f.restricted
            or f.kind in sort.RESTRICTED
            or sort.sensitive_words(f.kind, f.name, f.folder, f.title)
        )
    await audit.record(
        db,
        principal.workspace_id,
        principal.actor,
        "file.released",
        target=f.id,
        before=before,
        after={"quarantined": False, "library": f.library},
        note=body.reason.strip(),
    )
    await db.commit()
    if f.library and f.status == "ready":
        await start_index("file", f.id)
    await db.refresh(f)
    return await file_out(db, f)


@router.post("/{file_id}/quarantine")
async def quarantine(
    file_id: str,
    body: ReviewIn,
    principal: Principal = Depends(require("work.write")),
    db: AsyncSession = Depends(get_db),
) -> FileOut:
    """Hold a file back (again): agents stop seeing it and its library passages go at once.
    P170 (owner, 2 Dec 2026: "remove held back"): refused; nothing is held back any more."""
    f = await get_file(db, principal, file_id)
    if not HOLD_BACK:
        raise api_error(
            status.HTTP_400_BAD_REQUEST, "hold_back_off", "Files are no longer held back."
        )
    if f.quarantined:
        return await file_out(db, f)
    f.quarantined = True
    f.sensitive = {
        **(f.sensitive or {}),
        "released": False,
        "held_by": principal.actor,
        "held_at": _now(),
        "review_reason": body.reason.strip(),
    }
    f.indexed_at = None
    await indexer.remove(db, "file", f.id)
    await audit.record(
        db,
        principal.workspace_id,
        principal.actor,
        "file.held_back",
        target=f.id,
        after={"quarantined": True},
        note=body.reason.strip(),
    )
    await db.commit()
    await db.refresh(f)
    return await file_out(db, f)

"""Files people give the office (P10): upload, list, read, download, move, delete.

Uploads are the request body as application/octet-stream (the CSRF guard allows that type on
this one path only: like JSON, a cross-site form cannot send it). The worker then reads each
file once — text, OCR for scans, a short summary — so agents never re-read the raw bytes.
"""

import logging
import re
from datetime import date, datetime, timedelta
from typing import Any, Literal, cast
from urllib.parse import quote

from fastapi import APIRouter, BackgroundTasks, Depends, Query, Request, status
from fastapi.responses import RedirectResponse, Response
from pydantic import BaseModel, Field
from sqlalchemy import ColumnElement, Select, and_, func, or_, select
from sqlalchemy.ext.asyncio import AsyncSession

from ...agents import dispatch
from ...core.db import SessionLocal, get_db
from ...core.security import can
from ...documents import limits, service
from ...models import Agent, Branch, CompanyKit, DocFile, Document, Task, WorkflowRun
from ...services import audit
from .. import paging, upload_limit
from ..deps import Principal, api_error, require

router = APIRouter(prefix="/api/files", tags=["files"])
log = logging.getLogger("agentic.api.files")

# Shown in the browser (previews); everything else downloads. Never HTML or SVG inline.
INLINE_SAFE = {"application/pdf", "image/png", "image/jpeg", "image/webp", "image/gif"}


class FileOut(BaseModel):
    id: str
    name: str
    mime: str
    size: int
    status: str
    pages: int
    ocr: bool
    kind: str
    title: str
    summary: str
    fields: dict[str, Any]
    expires_on: date | None
    expired: bool
    error: str | None
    source: str
    branch_id: str | None
    branch_name: str | None
    task_id: str | None
    agent_id: str | None
    created_by: str
    created_at: datetime
    text: str | None = None
    text_length: int | None = None
    # P18 knowledge library: agents search and cite it; scoped to branch_id + department_id.
    library: bool = False
    department_id: str | None = None
    # P36: only its department's agents and managers read it (never a staff member's AI).
    restricted: bool = False
    indexed_at: datetime | None = None
    # P24 company documents: where it sits, the upload it came from, what the scan found.
    folder: str = ""
    source_path: str = ""
    batch_id: str | None = None
    sensitive: dict[str, Any] = Field(default_factory=dict)
    quarantined: bool = False
    # P25 provenance: uploaded | person | agent, the agent, task and workflow run it came
    # from, the document or report it is the saved copy of, and that document's review.
    origin: str = "uploaded"
    agent_name: str | None = None
    agent_color: str | None = None
    task_title: str | None = None
    workflow_run_id: str | None = None
    workflow_run_title: str | None = None
    document_id: str | None = None
    report_id: str | None = None
    review_status: str | None = None
    # P61: a person's own labels on it.
    labels: list[str] = Field(default_factory=list)
    # P143c: the size it was uploaded at when it was made smaller since (size is now).
    original_size: int | None = None
    # P149c: the uploader's keywords, and who put it in its folder (knowledge/organize.py).
    keywords: list[str] = Field(default_factory=list)
    folder_by: str = ""
    # P212: False when this person only reads it (it was shared with them). None = not asked.
    can_change: bool | None = None


def may_manage(principal: Principal) -> bool:
    """P24: who may release held-back files and open them (as with the vault and org)."""
    return can(principal.role, "org.manage") or can(principal.role, "vault.manage")


def clean_folder(raw: str | None) -> str:
    """ "/A//B/ " -> "A/B"; refuses "..". At most 300 characters."""
    from ...intake.unpack import join_folder

    parts = (raw or "").replace("\\", "/").split("/")
    if any(p.strip() == ".." for p in parts):
        raise api_error(status.HTTP_400_BAD_REQUEST, "bad_folder", "That folder name is not valid.")
    return join_folder(raw or "")


async def mark_changeable(db: AsyncSession, principal: Principal, out: list[FileOut]) -> None:
    """P212: which of these files this person may rename, move, share or delete."""
    if not out:
        return
    ids = [f.id for f in out]
    mine = set(
        await db.scalars(
            service.scoped(
                select(DocFile.id).where(
                    DocFile.id.in_(ids), DocFile.workspace_id == principal.workspace_id
                ),
                DocFile,
                principal,
            )
        )
    )
    for f in out:
        f.can_change = f.id in mine


async def file_out(db: AsyncSession, f: DocFile, *, text: bool = False) -> FileOut:
    return (await files_out(db, [f], text=text))[0]


async def files_out(db: AsyncSession, files: list[DocFile], *, text: bool = False) -> list[FileOut]:
    """P150g (speed): a page of files with their company, agent, task, run and review names in
    five queries, not five per file. (The session keeps loaded rows only while something holds
    them, so a db.get per file asked the database again for every file, and each company row
    loaded its departments too: 404 queries for the Files page's 200 files.)"""
    from ...documents.provenance import review_status

    if not files:
        return []

    def ids(attr: str) -> set[str]:
        return {v for f in files if (v := getattr(f, attr))}

    async def pairs(stmt: Any, wanted: set[str]) -> dict[str, Any]:
        return {r[0]: r[1:] for r in (await db.execute(stmt)).all()} if wanted else {}

    b_ids, a_ids, t_ids, r_ids, d_ids = (
        ids("branch_id"),
        ids("agent_id"),
        ids("task_id"),
        ids("workflow_run_id"),
        ids("document_id"),
    )
    branches = await pairs(select(Branch.id, Branch.name).where(Branch.id.in_(b_ids)), b_ids)
    agents = await pairs(
        select(Agent.id, Agent.name, Agent.color).where(Agent.id.in_(a_ids)), a_ids
    )
    tasks = await pairs(select(Task.id, Task.title).where(Task.id.in_(t_ids)), t_ids)
    runs = await pairs(
        select(WorkflowRun.id, WorkflowRun.title).where(WorkflowRun.id.in_(r_ids)), r_ids
    )
    docs = await pairs(
        select(Document.id, Document.status, Document.review).where(Document.id.in_(d_ids)), d_ids
    )
    bodies: dict[str, Any] = {}
    if text:
        f_ids = {f.id for f in files}
        bodies = await pairs(select(DocFile.id, DocFile.text).where(DocFile.id.in_(f_ids)), f_ids)
    today = date.today()
    out: list[FileOut] = []
    for f in files:
        b = branches.get(f.branch_id or "")
        a = agents.get(f.agent_id or "")
        t = tasks.get(f.task_id or "")
        run = runs.get(f.workflow_run_id or "")
        d = docs.get(f.document_id or "")
        body = ((bodies.get(f.id) or ("",))[0] or "") if text else None
        out.append(
            FileOut(
                id=f.id,
                name=f.name,
                mime=f.mime,
                size=f.size,
                status=f.status,
                pages=f.pages,
                ocr=f.ocr,
                kind=f.kind,
                title=f.title,
                summary=f.summary,
                fields=f.fields or {},
                expires_on=f.expires_on,
                expired=bool(f.expires_on and f.expires_on < today),
                error=f.error,
                source=f.source,
                branch_id=f.branch_id,
                branch_name=b[0] if b else None,
                task_id=f.task_id,
                agent_id=f.agent_id,
                created_by=f.created_by,
                created_at=f.created_at,
                text=body[:60_000] if body is not None else None,
                text_length=len(body) if body is not None else None,
                library=f.library,
                department_id=f.department_id,
                restricted=f.restricted,
                indexed_at=f.indexed_at,
                folder=f.folder or "",
                source_path=f.source_path or "",
                batch_id=f.batch_id,
                sensitive=f.sensitive or {},
                quarantined=f.quarantined,
                origin=f.origin or "uploaded",
                agent_name=a[0] if a else None,
                agent_color=a[1] if a else None,
                task_title=t[0] if t else None,
                workflow_run_id=f.workflow_run_id,
                workflow_run_title=run[0] if run else None,
                document_id=f.document_id,
                report_id=f.report_id,
                review_status=review_status(d[0], d[1]) if d else None,
                labels=list(f.labels or []),
                original_size=original_size(f),
                keywords=list(f.keywords or []),
                folder_by=f.folder_by or "",
            )
        )
    return out


def original_size(f: DocFile) -> int | None:
    """P143c: the uploaded size when the stored file was made smaller (else None)."""
    c = f.compression or {}
    n = c.get("original_size") if c.get("result") == "smaller" else None
    return int(n) if isinstance(n, int) and n > (f.size or 0) else None


async def get_file(
    db: AsyncSession, principal: Principal, file_id: str, *, library_ok: bool = False
) -> DocFile:
    """A file this person may use. With library_ok, also a library guideline shared with
    them (P18): people read the guidelines of their company and department, not edit them."""
    f = await db.scalar(
        service.scoped(
            select(DocFile).where(
                DocFile.id == file_id, DocFile.workspace_id == principal.workspace_id
            ),
            DocFile,
            principal,
        )
    )
    if f is None and library_ok:
        f = await db.scalar(
            service.visible_files(
                select(DocFile).where(
                    DocFile.id == file_id, DocFile.workspace_id == principal.workspace_id
                ),
                principal,
            )
        )
    if f is None:
        raise api_error(status.HTTP_404_NOT_FOUND, "file_not_found", "That file is not here.")
    return f


async def check_branch(db: AsyncSession, principal: Principal, branch_id: str | None) -> None:
    if branch_id is None:
        return
    b = await db.get(Branch, branch_id)
    if (
        b is None
        or b.workspace_id != principal.workspace_id
        or not service.branch_ok(principal, branch_id)
    ):
        raise api_error(status.HTTP_400_BAD_REQUEST, "bad_branch", "Pick a company you work in.")


def place_refused(principal: Principal, branch_id: str | None, department_id: str | None) -> Any:
    """None when this person may put a file in that company + department (the rule of
    library._check_scope), else "company" or "department": what they got wrong. Workspace
    roles anywhere; a branch manager inside their company; a HOD, supervisor or staff member
    of a department only that department; anyone else their company with no department."""
    sc = principal.scope
    from ...knowledge import area, grants

    a = area.of(principal)
    if area.reads_all(principal):
        return None
    if grants.may_file(principal, branch_id, department_id):  # P144: a unit / company given
        return None
    if a is not None:  # P212: the places their Prima post opens, or their own company
        if a.may_file(branch_id, department_id):
            return None
        home = branch_id is not None and branch_id == principal.branch_id
        if home and not department_id:
            return None
        return "department" if home or branch_id in a.works_in else "company"
    if sc.kind == "branch":
        return None if sc.in_branch(branch_id) else "company"
    if not sc.in_branch(branch_id):
        return "company"
    if department_id != sc.department_id:
        return "department"
    return None


async def check_task(db: AsyncSession, principal: Principal, task_id: str | None) -> Task | None:
    if task_id is None:
        return None
    from ...models import Agent
    from ...teams import task_parts

    t = await db.get(Task, task_id)
    agent = await db.get(Agent, t.assignee_agent_id) if t and t.assignee_agent_id else None
    if (
        t is None
        or t.workspace_id != principal.workspace_id
        or not (
            principal.scope.sees_task(t, agent)
            # P109: a person's task they are on (or follow down their reporting line)
            or (t.assignee_agent_id is None and await task_parts.sees_by_chain(db, principal, t))
        )
    ):
        raise api_error(status.HTTP_400_BAD_REQUEST, "bad_task", "That task is not here.")
    return t


async def start_reading(file_id: str) -> None:
    """Hand the file to the worker; if Temporal is down, read it here instead."""
    try:
        await dispatch.start_file_extract(file_id)
    except Exception:  # noqa: BLE001 - reading must not depend on the queue being up
        log.warning("worker unavailable; reading %s inline", file_id, exc_info=True)
        async with SessionLocal() as db:
            await service.process_file(db, file_id)


@router.post("", status_code=status.HTTP_201_CREATED)
async def upload(
    request: Request,
    background: BackgroundTasks,
    name: str = Query(min_length=1, max_length=200),
    branch_id: str | None = None,
    task_id: str | None = None,
    # P159: "later" answers as soon as the bytes are stored; the reading starts after the
    # answer (and the periodic catch-up, intake/pipeline.catch_up, restarts one that was lost).
    read: Literal["now", "later"] = "now",
    principal: Principal = Depends(require("work.write")),
    db: AsyncSession = Depends(get_db),
) -> FileOut:
    await check_branch(db, principal, branch_id)
    task = await check_task(db, principal, task_id)
    if task is not None and branch_id is None:
        branch_id = task.branch_id
    # P156: the person's own upload limit (documents/limits.py), refused as soon as it is passed.
    data = await upload_limit.read_capped(request, await limits.upload_limit_bytes(db, principal))
    if not data:
        raise api_error(status.HTTP_400_BAD_REQUEST, "empty_file", "That file is empty.")
    mime = request.headers.get("x-file-type", "")[:120]
    f = await service.create_file(
        db,
        workspace_id=principal.workspace_id,
        name=name,
        data=bytes(data),
        created_by=principal.actor,
        mime=mime,
        branch_id=branch_id,
        task_id=task_id,
    )
    await audit.record(
        db,
        principal.workspace_id,
        principal.actor,
        "file.uploaded",
        target=f.id,
        after={"name": f.name, "size": f.size},
    )
    await db.commit()
    await db.refresh(f)
    if read == "later":
        background.add_task(start_reading, f.id)
        return await file_out(db, f)
    await start_reading(f.id)
    await db.refresh(f)
    return await file_out(db, f)


EXPIRING_DAYS = 60


def _expiring() -> ColumnElement[bool]:
    soon = date.today() + timedelta(days=EXPIRING_DAYS)
    return and_(DocFile.expires_on.is_not(None), DocFile.expires_on < soon)


def _filtered(
    principal: Principal, branch_id: str | None, task_id: str | None, q: str
) -> Select[tuple[DocFile]]:
    """Files this person sees, narrowed by company, task and search."""
    query = select(DocFile).where(DocFile.workspace_id == principal.workspace_id)
    if branch_id:
        query = query.where(DocFile.branch_id == branch_id)
    if task_id:
        query = query.where(DocFile.task_id == task_id)
    if q.strip():
        like = f"%{q.strip()}%"
        query = query.where(
            or_(
                DocFile.name.ilike(like),
                DocFile.title.ilike(like),
                DocFile.kind.ilike(like),
                # P149c: a keyword finds its files ("payroll", "nov 2026")
                func.array_to_string(DocFile.keywords, " , ").ilike(like),
            )
        )
    return visible_files(query, principal)


def visible_files(query: Any, principal: Principal) -> Any:
    """Files a person sees (documents.service.visible_files): their own and their agents',
    plus the guidelines shared with them; never another person's private assistant's work."""
    return service.visible_files(query, principal)


@router.get("/stats")
async def file_stats(
    branch_id: str | None = None,
    q: str = Query(default="", max_length=120),
    principal: Principal = Depends(require("read")),
    db: AsyncSession = Depends(get_db),
) -> dict[str, int]:
    """Counts behind the Files page tiles and tabs, for the same company and search as the
    list (one query, so the paged list can show true totals)."""
    row = (
        await db.execute(
            _filtered(principal, branch_id, None, q).with_only_columns(
                func.count(),
                func.count().filter(DocFile.source == "upload"),
                func.count().filter(DocFile.source == "generated"),
                func.count().filter(_expiring()),
                func.count().filter(DocFile.status == "reading"),
                func.count().filter(DocFile.origin == "agent"),
                func.count().filter(DocFile.origin == "person"),
                func.count().filter(DocFile.origin == "uploaded"),
                func.count().filter(DocFile.source == "download"),
                func.count().filter(DocFile.library.is_(True)),
                func.count().filter(DocFile.task_id.is_not(None)),
            )
        )
    ).one()
    total, upload, generated, expiring, reading, agent, person, uploaded, download, lib, tasks = (
        int(n or 0) for n in row
    )
    return {
        "total": total,
        "upload": upload,
        "generated": generated,
        "expiring": expiring,
        "reading": reading,
        # P25: by who made them
        "agent": agent,
        "person": person,
        "uploaded": uploaded,
        # the file store's views: fetched from websites, in the library, from tasks
        "download": download,
        "library": lib,
        "in_tasks": tasks,
    }


class TaskFilesOut(BaseModel):
    """One piece of work and every file it produced, fetched or was given (its helpers'
    sub-tasks included), for the file store's "By task" view."""

    task_id: str
    title: str
    status: str
    agent_name: str | None
    agent_color: str | None
    branch_id: str | None
    branch_name: str | None
    latest: datetime
    count: int
    files: list[FileOut]


TASK_FILES_SCAN = 800  # newest files looked at to build the groups
TASK_FILES_SHOWN = 30  # files listed per task (the count says how many there are)


@router.get("/by-task")
async def files_by_task(
    branch_id: str | None = None,
    task_id: str | None = Query(default=None, max_length=40),
    q: str = Query(default="", max_length=120),
    limit: int = Query(default=12, ge=1, le=50),
    principal: Principal = Depends(require("read")),
    db: AsyncSession = Depends(get_db),
) -> list[TaskFilesOut]:
    """Recent work with its files, newest first: what an agent made, downloaded or was given
    for a task, together, with a sub-task's files (helpers, delegated parts) under the task
    it belongs to. `task_id` gives that one task (and its sub-tasks) with all its files."""
    query = (
        _filtered(principal, branch_id, None, q)
        .where(DocFile.task_id.is_not(None))
        .order_by(DocFile.created_at.desc(), DocFile.id.desc())
        .limit(TASK_FILES_SCAN)
    )
    rows = cast(list[DocFile], list((await db.scalars(query)).all()))
    tasks: dict[str, Task | None] = {}

    async def task(tid: str) -> Task | None:
        if tid not in tasks:
            tasks[tid] = await db.get(Task, tid)
        return tasks[tid]

    async def root_of(tid: str) -> str:
        t, hops = await task(tid), 0
        while t is not None and t.parent_task_id and hops < 8:
            parent = await task(t.parent_task_id)
            if parent is None or parent.workspace_id != principal.workspace_id:
                break
            t, hops = parent, hops + 1
        return t.id if t is not None else tid

    groups: dict[str, list[DocFile]] = {}
    for f in rows:
        groups.setdefault(await root_of(f.task_id or ""), []).append(f)
    if task_id:
        groups = {k: v for k, v in groups.items() if k == task_id}
    out: list[TaskFilesOut] = []
    for root, files in list(groups.items())[:limit]:
        t = await task(root)
        a = await db.get(Agent, t.assignee_agent_id) if t and t.assignee_agent_id else None
        b = await db.get(Branch, t.branch_id) if t and t.branch_id else None
        shown = files if task_id else files[:TASK_FILES_SHOWN]
        out.append(
            TaskFilesOut(
                task_id=root,
                title=t.title if t else "",
                status=t.status if t else "",
                agent_name=a.name if a else None,
                agent_color=a.color if a else None,
                branch_id=t.branch_id if t else None,
                branch_name=b.name if b else None,
                latest=files[0].created_at,
                count=len(files),
                files=await files_out(db, shown),
            )
        )
    return out


@router.get("")
async def list_files(
    response: Response,
    branch_id: str | None = None,
    task_id: str | None = None,
    q: str = Query(default="", max_length=120),
    source: str | None = Query(default=None, pattern="^(upload|generated|download)$"),
    expiring: bool = False,
    folder: str | None = Query(default=None, max_length=300),
    recursive: bool = False,
    batch_id: str | None = Query(default=None, max_length=40),
    kind: str | None = Query(default=None, max_length=40),
    department_id: str | None = Query(default=None, max_length=40),  # "none" = no department
    origin: str | None = Query(default=None, pattern="^(uploaded|person|agent)$"),
    agent_id: str | None = Query(default=None, max_length=40),
    workflow_run_id: str | None = Query(default=None, max_length=40),
    library: bool | None = None,
    label: str | None = Query(default=None, max_length=30),
    keyword: list[str] | None = Query(default=None, max_length=10),
    mine: bool = False,  # P212: only what this person added
    share: str | None = Query(default=None, max_length=40),  # P212: the files of one shared folder
    limit: int = Query(default=200, ge=1, le=500),
    cursor: str | None = Query(default=None, max_length=400),
    principal: Principal = Depends(require("read")),
    db: AsyncSession = Depends(get_db),
) -> list[FileOut]:
    """Newest first. Pages with `limit` + `cursor` (X-Next-Cursor, X-Total-Count). `expiring`
    keeps files that expired or expire within EXPIRING_DAYS. P24: `folder` (exact; with
    `recursive` everything under it too; "" = the top) and `batch_id` (one upload). P25:
    `origin` (uploaded, made by a person, made by an agent), `agent_id` (that agent and the
    helpers it copied itself into) and `workflow_run_id`. `source=download`: files agents
    fetched from websites; `library`: in (or not in) the knowledge library. P61: `label`.
    P149c: `keyword` (repeatable): files carrying every one of them."""
    query = _filtered(principal, branch_id, task_id, q)
    from ...knowledge import organize

    wanted = organize.clean_keywords(list(keyword or []))
    if wanted:
        query = query.where(DocFile.keywords.contains(wanted))  # the GIN index (0088)
    if label and label.strip():
        query = query.where(DocFile.labels.contains([label.strip()]))
    if source:
        query = query.where(DocFile.source == source)
    if origin:
        query = query.where(DocFile.origin == origin)
    if agent_id:
        helpers = select(Agent.id).where(
            Agent.workspace_id == principal.workspace_id, Agent.clone_of == agent_id
        )
        query = query.where(or_(DocFile.agent_id == agent_id, DocFile.agent_id.in_(helpers)))
    if workflow_run_id:
        query = query.where(DocFile.workflow_run_id == workflow_run_id)
    if library is not None:
        query = query.where(DocFile.library.is_(library))
    if mine:
        query = query.where(DocFile.created_by == principal.actor)
    if share:
        from ...knowledge import shares
        from ...knowledge.share_models import FileShare

        inside = select(FileShare.id).where(FileShare.id == share, shares.covers())
        query = query.where(
            inside.where(FileShare.workspace_id == principal.workspace_id)
            .correlate(DocFile)
            .exists()
        )
    if expiring:
        query = query.where(_expiring())
    if folder is not None:
        path = clean_folder(folder)
        if recursive and path:
            like = path.replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_")
            query = query.where(
                or_(DocFile.folder == path, DocFile.folder.like(f"{like}/%", escape="\\"))
            )
        elif not recursive:
            query = query.where(DocFile.folder == path)
    if batch_id:
        query = query.where(DocFile.batch_id == batch_id)
    if kind:
        query = query.where(DocFile.kind == kind)
    if department_id is not None:
        query = query.where(
            DocFile.department_id.is_(None)
            if department_id in ("", "none")
            else DocFile.department_id == department_id
        )
    rows = await paging.paginate(
        db,
        query,
        ((DocFile.created_at, True), (DocFile.id, True)),
        limit=limit,
        cursor=cursor,
        response=response,
    )
    out = await files_out(db, list(rows))
    await mark_changeable(db, principal, out)
    return out


# ---------------------------------------------------------------- P61 labels

MAX_LABELS = 12
MAX_LABEL_LEN = 30


def clean_labels(raw: list[str]) -> list[str]:
    """Trimmed, 1..30 characters each, duplicates (any case) dropped, the first spelling
    kept. Refuses an empty or too long label."""
    out: list[str] = []
    seen: set[str] = set()
    for item in raw:
        lab = re.sub(r"\s+", " ", str(item or "")).strip()
        if not lab or len(lab) > MAX_LABEL_LEN:
            raise api_error(
                status.HTTP_422_UNPROCESSABLE_CONTENT,
                "bad_label",
                "A label is 1 to {n} characters.",
                n=MAX_LABEL_LEN,
            )
        if lab.casefold() not in seen:
            seen.add(lab.casefold())
            out.append(lab)
    return out


def set_labels(f: DocFile, labels: list[str]) -> None:
    labels = clean_labels(labels)
    if len(labels) > MAX_LABELS:
        raise api_error(
            status.HTTP_422_UNPROCESSABLE_CONTENT,
            "too_many_labels",
            "A file can have up to {n} labels.",
            n=MAX_LABELS,
        )
    f.labels = labels


class LabelCount(BaseModel):
    label: str
    count: int


@router.get("/labels")
async def label_counts(
    branch_id: str | None = None,
    principal: Principal = Depends(require("read")),
    db: AsyncSession = Depends(get_db),
) -> list[LabelCount]:
    """Every label on the files this person sees, with how many files carry it (most used
    first). Labels that differ only in case count together under the most used spelling."""
    query = _filtered(principal, branch_id, None, "").with_only_columns(DocFile.labels)
    query = query.where(func.jsonb_array_length(DocFile.labels) > 0)
    counts: dict[str, dict[str, int]] = {}
    for (labels,) in (await db.execute(query)).all():
        for lab in labels or []:
            spellings = counts.setdefault(str(lab).casefold(), {})
            spellings[str(lab)] = spellings.get(str(lab), 0) + 1
    out = [
        LabelCount(label=max(sp, key=lambda k: (sp[k], k)), count=sum(sp.values()))
        for sp in counts.values()
    ]
    return sorted(out, key=lambda x: (-x.count, x.label.casefold()))


class LabelsIn(BaseModel):
    ids: list[str] = Field(min_length=1, max_length=500)
    add: list[str] = Field(default_factory=list, max_length=MAX_LABELS)
    remove: list[str] = Field(default_factory=list, max_length=50)


class LabelsOut(BaseModel):
    updated: int


@router.post("/labels")
async def bulk_labels(
    body: LabelsIn,
    principal: Principal = Depends(require("work.write")),
    db: AsyncSession = Depends(get_db),
) -> LabelsOut:
    """Add and remove labels on many files at once (404 when one is not this person's to
    change; nothing is saved then)."""
    add = clean_labels(body.add)
    remove = {lab.casefold() for lab in clean_labels(body.remove)}
    ids = list(dict.fromkeys(body.ids))
    changed = 0
    for fid in ids:
        f = await get_file(db, principal, fid)
        before = list(f.labels or [])
        kept = [lab for lab in before if lab.casefold() not in remove]
        set_labels(f, kept + add)
        if f.labels != before:
            changed += 1
    await audit.record(
        db,
        principal.workspace_id,
        principal.actor,
        "file.labelled",
        after={"ids": ids[:50], "count": len(ids), "add": add, "remove": sorted(remove)},
    )
    await db.commit()
    return LabelsOut(updated=changed)


# ---------------------------------------------------------------- P149c keywords


class KeywordCount(BaseModel):
    keyword: str
    count: int


@router.get("/keywords")
async def keyword_counts(
    branch_id: str | None = None,
    department_id: str | None = Query(default=None, max_length=40),
    folder: str | None = Query(default=None, max_length=300),
    limit: int = Query(default=60, ge=1, le=300),
    principal: Principal = Depends(require("read")),
    db: AsyncSession = Depends(get_db),
) -> list[KeywordCount]:
    """The keywords on the files this person sees (a company, a unit; `folder`: that folder
    and everything under it), most used first: the chips above a folder and the upload
    dialog's suggestions."""
    query = _filtered(principal, branch_id, None, "")
    if department_id:
        query = query.where(DocFile.department_id == department_id)
    if folder:
        path = clean_folder(folder)
        like = path.replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_")
        query = query.where(
            or_(DocFile.folder == path, DocFile.folder.like(f"{like}/%", escape="\\"))
        )
    kw = func.unnest(DocFile.keywords).label("kw")
    sub = query.where(func.cardinality(DocFile.keywords) > 0).with_only_columns(kw).subquery()
    rows = await db.execute(
        select(sub.c.kw, func.count())
        .group_by(sub.c.kw)
        .order_by(func.count().desc(), sub.c.kw)
        .limit(limit)
    )
    return [KeywordCount(keyword=k, count=int(n)) for k, n in rows.all()]


class KeywordsIn(BaseModel):
    ids: list[str] = Field(min_length=1, max_length=500)
    add: list[str] = Field(default_factory=list, max_length=20)
    remove: list[str] = Field(default_factory=list, max_length=50)


@router.post("/keywords")
async def bulk_keywords(
    body: KeywordsIn,
    principal: Principal = Depends(require("work.write")),
    db: AsyncSession = Depends(get_db),
) -> LabelsOut:
    """Add and remove keywords on many files at once (404 when one is not this person's to
    change; nothing is saved then)."""
    from ...knowledge import organize

    add, remove = organize.clean_keywords(body.add), organize.clean_keywords(body.remove)
    ids = list(dict.fromkeys(body.ids))
    changed: list[str] = []
    for fid in ids:
        f = await get_file(db, principal, fid)
        before = list(f.keywords or [])
        f.keywords = organize.merge_keywords(before, add, remove)
        if f.keywords != before:
            changed.append(f.id)
    await audit.record(
        db,
        principal.workspace_id,
        principal.actor,
        "file.keywords",
        after={"ids": ids[:50], "count": len(ids), "add": add, "remove": remove},
    )
    await db.commit()
    await reindex_keywords(changed)
    return LabelsOut(updated=len(changed))


REINDEX_NOW = 25  # more than this: the search index's regular sync picks them up


async def reindex_keywords(ids: list[str]) -> None:
    """P149c: document search finds a file by its keywords (search/index._file_facts)."""
    if not ids or len(ids) > REINDEX_NOW:
        return
    from ...search import index as search_index

    async with SessionLocal() as db:
        for fid in ids:
            await search_index.try_index(db, "file", fid)


@router.get("/{file_id}")
async def read_file(
    file_id: str,
    principal: Principal = Depends(require("read")),
    db: AsyncSession = Depends(get_db),
) -> FileOut:
    f = await get_file(db, principal, file_id, library_ok=True)
    # P24: a held-back file's text (passwords, IC numbers) is for the people who review it.
    out = await file_out(db, f, text=not f.quarantined or may_manage(principal))
    await mark_changeable(db, principal, [out])
    return out


def check_held_back(principal: Principal, f: DocFile) -> None:
    if f.quarantined and not may_manage(principal):
        raise api_error(
            status.HTTP_403_FORBIDDEN,
            "file_held_back",
            "This file is held back for review: it contains passwords or personal data. "
            "Ask someone who manages files to release it.",
        )


FILE_CSP = (
    "sandbox; default-src 'none'; img-src 'self'; media-src 'self'; style-src 'unsafe-inline'"
)


@router.get("/{file_id}/download")
async def download(
    file_id: str,
    request: Request,
    inline: bool = False,
    direct: bool = False,
    principal: Principal = Depends(require("read")),
    db: AsyncSession = Depends(get_db),
) -> Response:
    """The file itself. P149a: streamed in pieces from wherever it is kept (Range answered:
    video seeking, resumed downloads), never loaded whole into the API; hot files from the
    disk cache. `direct=1` (a download, not a preview) sends the browser to a 60-second link
    straight to the company's S3 file server instead, when the file is kept there."""
    f = await get_file(db, principal, file_id, library_ok=True)
    check_held_back(principal, f)
    from ...documents import serve, storage  # P40: the bytes may live outside the database

    mime, show = served_type(f, inline)
    disposition = "inline" if show else "attachment"
    if direct and not show and (link := await _presigned(db, f, mime, inline=False)):
        return RedirectResponse(link, status_code=307, headers={"Cache-Control": "no-store"})
    try:
        return await serve.file_response(
            db,
            f,
            request,
            media_type=mime,
            headers={
                "Content-Disposition": f"{disposition}; filename*=UTF-8''{quote(f.name)}",
                # A served file can never run script against this origin.
                "Content-Security-Policy": FILE_CSP,
                "X-Content-Type-Options": "nosniff",
            },
        )
    except storage.StorageError as e:
        raise api_error(status.HTTP_502_BAD_GATEWAY, "storage_unavailable", str(e)) from e


async def _presigned(db: AsyncSession, f: DocFile, mime: str, *, inline: bool) -> str | None:
    """A 60-second link to the file on the S3 file server (None when it is not kept there or
    the server cannot sign one). Only called after the access checks."""
    from ...documents import storage
    from ...models import StorageTarget

    sid, key = await storage.pointer(db, f.id)
    t = await db.get(StorageTarget, sid) if sid else None
    if t is None or not key:
        return None
    try:
        return await storage.presigned_get(
            t, key, filename=f.name, content_type=mime, inline=inline
        )
    except storage.StorageError:
        return None


class LinkOut(BaseModel):
    url: str
    expires_in: int
    direct: bool  # straight to the file server (else through the app)


@router.get("/{file_id}/link")
async def file_link(
    file_id: str,
    inline: bool = False,
    principal: Principal = Depends(require("read")),
    db: AsyncSession = Depends(get_db),
) -> LinkOut:
    """P149a: where the browser fetches the file: a 60-second presigned link to the S3 file
    server (after the same checks as /download), or the app's own download address."""
    from ...documents import storage

    f = await get_file(db, principal, file_id, library_ok=True)
    check_held_back(principal, f)
    mime, show = served_type(f, inline)
    link = await _presigned(db, f, mime, inline=show)
    if link:
        await audit.record(
            db,
            principal.workspace_id,
            principal.actor,
            "file.link",
            f.id,
            after={"inline": show, "seconds": storage.LINK_SECONDS},
        )
        await db.commit()
        return LinkOut(url=link, expires_in=storage.LINK_SECONDS, direct=True)
    url = f"/api/files/{f.id}/download" + ("?inline=1" if show else "")
    return LinkOut(url=url, expires_in=0, direct=False)


def served_type(f: DocFile, inline: bool) -> tuple[str, bool]:
    """(Content-Type, shown inline?) for a download. P61: `inline` shows PDFs, pictures and
    audio/video in the browser; anything else (HTML, SVG, XML, scripts...) is always an
    attachment, and never with a type a browser would run."""
    from ...documents.viewer import media_mime

    media = media_mime(f.name, f.mime)
    if f.mime in INLINE_SAFE:
        return f.mime, inline
    if media:  # audio/* or video/* only (from its type or its name), never markup
        return media, inline
    return "application/octet-stream", False


class FileUpdateIn(BaseModel):
    name: str | None = Field(default=None, min_length=1, max_length=200)
    branch_id: str | None = None
    task_id: str | None = None
    clear_task: bool = False
    # P24: where it sits and how it is sorted (kind is one of intake.sort.KINDS).
    folder: str | None = Field(default=None, max_length=300)
    kind: str | None = Field(default=None, max_length=40)
    department_id: str | None = None
    # P61: the file's labels, replacing what it had (None = leave them).
    labels: list[str] | None = Field(default=None, max_length=50)
    # P149c: the file's keywords, replacing what it had (None = leave them).
    keywords: list[str] | None = Field(default=None, max_length=40)


@router.patch("/{file_id}")
async def update_file(
    file_id: str,
    body: FileUpdateIn,
    principal: Principal = Depends(require("work.write")),
    db: AsyncSession = Depends(get_db),
) -> FileOut:
    from ...intake.sort import KINDS

    f = await get_file(db, principal, file_id)
    before = (f.name, f.branch_id, f.department_id)
    if body.labels is not None:
        old_labels = list(f.labels or [])
        set_labels(f, body.labels)
        if f.labels != old_labels:
            await audit.record(
                db,
                principal.workspace_id,
                principal.actor,
                "file.labelled",
                target=f.id,
                before={"labels": old_labels},
                after={"labels": f.labels},
            )
    keywords_changed = False
    if body.keywords is not None:
        from ...knowledge import organize

        old_keywords = list(f.keywords or [])
        f.keywords = organize.clean_keywords(body.keywords)
        keywords_changed = f.keywords != old_keywords
        if keywords_changed:
            await audit.record(
                db,
                principal.workspace_id,
                principal.actor,
                "file.keywords",
                target=f.id,
                before={"keywords": old_keywords},
                after={"keywords": f.keywords},
            )
    if body.name:
        f.name = body.name.strip()
    if body.folder is not None:
        folder = clean_folder(body.folder)
        if folder != (f.folder or ""):
            f.folder_by = "person"  # P149c: never sorted again by the rules
        f.folder = folder
    if body.kind is not None:
        if body.kind not in KINDS:
            raise api_error(
                status.HTTP_400_BAD_REQUEST,
                "bad_kind",
                "Pick one of: {kinds}.",
                kinds=", ".join(KINDS),
            )
        f.kind = body.kind
    from ...models import Department

    branch_id, department_id = f.branch_id, f.department_id
    if "branch_id" in body.model_fields_set:
        await check_branch(db, principal, body.branch_id)
        branch_id = body.branch_id
        if department_id and branch_id is None:
            department_id = None  # a department belongs to one company
        elif department_id:
            d = await db.get(Department, department_id)
            if d is None or d.branch_id != branch_id:
                department_id = None
    if "department_id" in body.model_fields_set:
        if body.department_id is not None:
            d = await db.get(Department, body.department_id)
            if d is None or d.workspace_id != principal.workspace_id or d.branch_id != branch_id:
                raise api_error(
                    status.HTTP_400_BAD_REQUEST,
                    "bad_department",
                    "Pick a department of this file's company.",
                )
        department_id = body.department_id
    if (branch_id, department_id) != (f.branch_id, f.department_id):
        # P29: an office role keeps files inside what it manages (as library._check_scope):
        # never to "whole workspace", no department, or another company or department.
        wrong = place_refused(principal, branch_id, department_id)
        if wrong == "company":
            raise api_error(
                status.HTTP_403_FORBIDDEN, "out_of_scope", "Pick a company you work in."
            )
        if wrong == "department":
            raise api_error(
                status.HTTP_403_FORBIDDEN, "out_of_scope", "Pick a department from here."
            )
        f.branch_id, f.department_id = branch_id, department_id
    if body.task_id:
        await check_task(db, principal, body.task_id)
        f.task_id = body.task_id
    elif body.clear_task:
        f.task_id = None
    await db.commit()
    if f.library and (f.name, f.branch_id, f.department_id) != before:
        # P18/P29: passages carry the title and the audience (company + department); rebuild
        # them whenever either changes, so search never answers with the old audience.
        from .library import start_index

        await start_index("file", f.id)
    if keywords_changed:
        await reindex_keywords([f.id])
    await db.refresh(f)
    return await file_out(db, f)


@router.post("/{file_id}/reread")
async def reread(
    file_id: str,
    principal: Principal = Depends(require("work.write")),
    db: AsyncSession = Depends(get_db),
) -> FileOut:
    f = await get_file(db, principal, file_id)
    if f.source != "upload":
        raise api_error(status.HTTP_400_BAD_REQUEST, "not_upload", "Only uploads are re-read.")
    f.status, f.error = "reading", None
    await db.commit()
    await start_reading(f.id)
    await db.refresh(f)
    return await file_out(db, f)


@router.delete("/{file_id}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_file(
    file_id: str,
    principal: Principal = Depends(require("work.write")),
    db: AsyncSession = Depends(get_db),
) -> Response:
    f = await get_file(db, principal, file_id)
    for kit in (await db.scalars(select(CompanyKit).where(CompanyKit.logo_file_id == f.id))).all():
        kit.logo_file_id = None
    await audit.record(
        db,
        principal.workspace_id,
        principal.actor,
        "file.deleted",
        target=f.id,
        before={"name": f.name},
    )
    from ...knowledge import indexer

    await indexer.remove(db, "file", f.id)  # P18: its library passages go with it
    from ...documents import storage

    await storage.forget(db, f)  # P40: its bytes in a bucket or on the disk go too
    await db.delete(f)
    await db.commit()
    return Response(status_code=status.HTTP_204_NO_CONTENT)


async def load_bytes(db: AsyncSession, file_id: str) -> bytes:
    from ...documents import storage

    return await storage.read_id(db, file_id)

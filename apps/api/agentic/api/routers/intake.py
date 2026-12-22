"""Company documents intake (P24): upload a ZIP, several files or one file into a company;
the office unpacks it (folders kept), reads, scans, sorts and reports.

POST /api/intake takes the raw bytes like POST /api/files (application/octet-stream, the
CSRF token still checked; see RAW_UPLOAD_PATHS in api/main.py). Several files at once: one
call per file with the same `batch`.

P159 (the owner, 2 Dec 2026: "upload first, fast upload, and then AI reads it after that, not
during"): `read=later` stores the files and leaves them unread; POST /api/intake/{id}/read
(sent once every file is up) starts the reading, sorting and indexing on the worker. A batch
nobody started is started by the periodic catch-up (intake/pipeline.catch_up), so a closed
browser never leaves files unread.
"""

import io
import logging
from datetime import datetime
from typing import Any, Literal

from fastapi import APIRouter, BackgroundTasks, Depends, Query, Request, status
from fastapi.responses import Response
from pydantic import BaseModel
from sqlalchemy import ColumnElement, or_, select
from sqlalchemy.ext.asyncio import AsyncSession

from ...agents import dispatch
from ...core.db import get_db
from ...documents import limits, service
from ...intake import pipeline, unpack
from ...knowledge import area, grants
from ...models import Department, DocFile, IntakeBatch
from ...services import audit
from .. import paging, upload_limit
from ..deps import Principal, api_error, require
from .files import FileOut, check_branch, clean_folder, files_out, place_refused

router = APIRouter(prefix="/api/intake", tags=["intake"])
log = logging.getLogger("agentic.api.intake")

UPLOAD_PATH = "/api/intake"


class IntakeBatchOut(BaseModel):
    id: str
    branch_id: str | None
    name: str
    status: str
    total: int
    done: int
    report: dict[str, Any]
    error: str | None
    created_at: datetime
    created_by: str


class IntakeBatchDetail(IntakeBatchOut):
    files: list[FileOut]


def batch_out(b: IntakeBatch) -> IntakeBatchOut:
    return IntakeBatchOut(
        id=b.id,
        branch_id=b.branch_id,
        name=b.name,
        status=b.status,
        total=b.total,
        done=b.done,
        report={**pipeline.empty_report(), **(b.report or {})},
        error=b.error,
        created_at=b.created_at,
        created_by=b.created_by,
    )


def _sees(principal: Principal) -> ColumnElement[bool] | None:
    """Batches a person sees: all for workspace roles; a branch manager their company's;
    everyone their own uploads."""
    sc = principal.scope
    if sc.everything:
        return None
    mine = IntakeBatch.created_by == principal.actor
    if sc.kind == "branch" and sc.branch_ids:
        return or_(mine, sc.branch_col(IntakeBatch.branch_id))
    return mine


async def get_batch(db: AsyncSession, principal: Principal, batch_id: str) -> IntakeBatch:
    q = select(IntakeBatch).where(
        IntakeBatch.id == batch_id, IntakeBatch.workspace_id == principal.workspace_id
    )
    cond = _sees(principal)
    if cond is not None:
        q = q.where(cond)
    b = await db.scalar(q)
    if b is None:
        raise api_error(status.HTTP_404_NOT_FOUND, "batch_not_found", "That upload is not here.")
    return b


async def start(batch_id: str) -> None:
    """Hand the batch to the worker; if Temporal is down, sort it here instead."""
    try:
        await dispatch.start_intake(batch_id)
    except Exception:  # noqa: BLE001 - sorting must not depend on the queue being up
        log.warning("worker unavailable; sorting batch %s inline", batch_id, exc_info=True)
        await pipeline.run_inline(batch_id)


@router.post("", status_code=status.HTTP_201_CREATED)
async def upload(
    request: Request,
    name: str = Query(min_length=1, max_length=500),  # a folder upload sends the relative path
    branch_id: str | None = None,
    department_id: str | None = None,
    batch: str | None = Query(default=None, max_length=40),
    folder: str | None = Query(default=None, max_length=300),
    # P149c: keywords for every file of the upload ("payroll, nov 2026"), and "sort into
    # folders automatically" (knowledge/organize.py) for the files that land in `folder`.
    keywords: str = Query(default="", max_length=1000),
    auto_sort: bool = False,
    # P159: "later" stores the files only; reading starts with POST /api/intake/{id}/read.
    read: Literal["now", "later"] = "now",
    principal: Principal = Depends(require("work.write")),
    db: AsyncSession = Depends(get_db),
) -> IntakeBatchOut:
    from ...knowledge import organize

    sc = principal.scope
    everywhere = area.reads_all(principal)
    existing = await get_batch(db, principal, batch) if batch else None
    if existing is not None:
        branch_id = existing.branch_id
    elif branch_id is None and not everywhere:
        branch_id = area.home(principal)  # an office role files under its own company
    await check_branch(db, principal, branch_id)
    if (
        place_refused(principal, branch_id, department_id) is not None
        if area.of(principal) is not None  # P212: by their Prima post
        else not everywhere
        and not sc.in_branch(branch_id)
        # P144: a unit or company given to them on the Members page (knowledge/grants.py)
        and not grants.may_file(principal, branch_id, department_id)
    ):
        raise api_error(
            status.HTTP_403_FORBIDDEN, "out_of_scope", "You can add documents to your company only."
        )
    if department_id is not None:
        d = await db.get(Department, department_id)
        if d is None or d.workspace_id != principal.workspace_id or d.branch_id != branch_id:
            raise api_error(
                status.HTTP_400_BAD_REQUEST, "bad_department", "Pick a department of that company."
            )
        # P143b: filing straight into a department (a Library unit) follows the rule of moving
        # a file there (files.place_refused): a HOD, supervisor or staff member their own only.
        if place_refused(principal, branch_id, department_id) is not None:
            raise api_error(
                status.HTTP_403_FORBIDDEN,
                "out_of_scope",
                "You can add documents to your department only.",
            )
    base = clean_folder(folder) if folder else ""
    # P156: the person's own upload limit (documents/limits.py) for one file and for each file
    # of a zip; a zip itself may be up to 200 MB, or their limit when that is larger.
    file_limit = await limits.upload_limit_bytes(db, principal)
    zip_limit = max(unpack.MAX_ZIP_BYTES, file_limit)

    def too_big(is_zip: bool) -> Exception:
        if not is_zip:
            return upload_limit.too_large(file_limit)
        return api_error(
            status.HTTP_413_REQUEST_ENTITY_TOO_LARGE,
            "upload_too_large",
            "One upload can be up to {mb} MB. Split the zip into smaller ones.",
            mb=zip_limit // (1024 * 1024),
        )

    announced = upload_limit.announced(request)
    if announced is not None and announced > zip_limit:
        raise too_big(name.lower().endswith(".zip"))
    # P29: one buffer for the whole upload: a zip is read straight from it, never copied into
    # a second bytes object. P156: what it is (a zip or one file) is known from its first
    # bytes, so a file over the person's limit is refused as soon as it passes it.
    buf = io.BytesIO()
    is_zip: bool | None = None
    async for chunk in request.stream():
        buf.write(chunk)
        if is_zip is None and buf.tell() >= 4096:
            with buf.getbuffer() as view:
                is_zip = unpack.is_zip(bytes(view[:4096]), name)
        limit = file_limit if is_zip is False else zip_limit
        if buf.tell() > limit:
            raise too_big(bool(is_zip))
    size = buf.tell()
    if not size:
        raise api_error(status.HTTP_400_BAD_REQUEST, "empty_file", "That file is empty.")
    if is_zip is None:
        with buf.getbuffer() as view:
            is_zip = unpack.is_zip(bytes(view[:4096]), name)
    if not is_zip and size > file_limit:
        raise too_big(False)
    b = existing
    if b is None:
        b = IntakeBatch(
            workspace_id=principal.workspace_id,
            branch_id=branch_id,
            name=(unpack.stem(name) if is_zip else name.strip())[:200],
            status="unpacking",
            total=0,
            done=0,
            report=pipeline.empty_report(),
            created_by=principal.actor,
        )
        db.add(b)
        await db.flush()
    try:
        added = await pipeline.add_upload(
            db,
            batch=b,
            name=name,
            data=buf if is_zip else buf.getvalue(),
            mime=request.headers.get("x-file-type", "")[:120],
            created_by=principal.actor,
            folder=base,
            department_id=department_id,
            keywords=organize.clean_keywords(keywords),
            # Files put into a folder someone chose stay there: sorting is for the top only.
            auto_sort=auto_sort and not base,
            file_limit=file_limit,
        )
    except unpack.UnpackError as e:
        await db.rollback()
        raise api_error(
            status.HTTP_400_BAD_REQUEST, "bad_zip", "That zip file cannot be opened."
        ) from e
    await audit.record(
        db,
        principal.workspace_id,
        principal.actor,
        "intake.uploaded",
        target=b.id,
        after={
            "name": name[:200],
            "files": added,
            "zip": is_zip,
            "branch_id": branch_id,
            **({"keywords": organize.clean_keywords(keywords)} if keywords.strip() else {}),
            **({"auto_sort": True} if auto_sort else {}),
            **({"read": "later"} if read == "later" else {}),
        },
    )
    if read == "later":
        pipeline.mark_waiting(b)
    await db.commit()
    await pipeline.publish(b)
    if read == "now":
        await start(b.id)
    await db.refresh(b)
    return batch_out(b)


@router.post("/{batch_id}/read")
async def read_now(
    batch_id: str,
    background: BackgroundTasks,
    principal: Principal = Depends(require("work.write")),
    db: AsyncSession = Depends(get_db),
) -> IntakeBatchOut:
    """P159: an upload sent with `read=later` is all up: read, scan, sort and index its files
    now, on the worker (the answer does not wait for it). Safe to send twice."""
    b = await get_batch(db, principal, batch_id)
    if pipeline.waiting(b):
        pipeline.mark_started(b)
        await db.commit()
    if b.status != "ready" or await pipeline.unread(db, b.id):
        background.add_task(start, b.id)
    await db.refresh(b)
    return batch_out(b)


@router.get("")
async def list_batches(
    response: Response,
    branch_id: str | None = None,
    limit: int = Query(default=50, ge=1, le=200),
    cursor: str | None = Query(default=None, max_length=400),
    principal: Principal = Depends(require("read")),
    db: AsyncSession = Depends(get_db),
) -> list[IntakeBatchOut]:
    """Newest first. Pages with `limit` + `cursor` (X-Next-Cursor, X-Total-Count)."""
    q = select(IntakeBatch).where(IntakeBatch.workspace_id == principal.workspace_id)
    if branch_id:
        q = q.where(IntakeBatch.branch_id == branch_id)
    cond = _sees(principal)
    if cond is not None:
        q = q.where(cond)
    rows = await paging.paginate(
        db,
        q,
        ((IntakeBatch.created_at, True), (IntakeBatch.id, True)),
        limit=limit,
        cursor=cursor,
        response=response,
    )
    return [batch_out(b) for b in rows]


@router.get("/{batch_id}")
async def read_batch(
    batch_id: str,
    principal: Principal = Depends(require("read")),
    db: AsyncSession = Depends(get_db),
) -> IntakeBatchDetail:
    b = await get_batch(db, principal, batch_id)
    files = (
        await db.scalars(
            service.scoped(
                select(DocFile).where(
                    DocFile.workspace_id == principal.workspace_id, DocFile.batch_id == b.id
                ),
                DocFile,
                principal,
            ).order_by(DocFile.folder, DocFile.name, DocFile.id)
        )
    ).all()
    out = batch_out(b)
    return IntakeBatchDetail(**out.model_dump(), files=await files_out(db, list(files)))

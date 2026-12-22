"""P212: sharing Library files and folders with a person, a unit or a company, read only. Who may
share: whoever may change the file (their own, or a place they run); who it was shared with cannot
pass it on. Always shown with who shared it. Never opens a held-back file."""

from collections.abc import Iterable
from typing import Any

from sqlalchemy import ColumnElement, and_, exists, func, or_, select

from ..models import DocFile
from .share_models import FileShare


def to_me(workspace_id: str, user_id: str, units: Any, companies: Any) -> ColumnElement[bool]:
    """SQL on FileShare. `units` / `companies`: ids, or a sub-query of them."""
    parts = [and_(FileShare.to_kind == "person", FileShare.to_id == user_id)]
    for kind, ids in (("unit", units), ("company", companies)):
        if isinstance(ids, Iterable) and not hasattr(ids, "compile"):
            ids = sorted(ids)
            if not ids:
                continue
        parts.append(and_(FileShare.to_kind == kind, FileShare.to_id.in_(ids)))
    return and_(FileShare.workspace_id == workspace_id, or_(*parts))


def covers() -> ColumnElement[bool]:
    """SQL joining FileShare to DocFile: this folder share takes in this file."""
    from ..documents.service import personal_file

    return and_(
        FileShare.folder.is_not(None),
        or_(
            DocFile.folder == FileShare.folder,
            func.starts_with(DocFile.folder, FileShare.folder + "/"),
        ),
        DocFile.branch_id == FileShare.branch_id,
        # A company's folder is the folder as they saw it: the files of every department in it.
        or_(FileShare.department_id.is_(None), DocFile.department_id == FileShare.department_id),
        or_(
            and_(FileShare.own_only.is_(False), ~personal_file()),
            DocFile.created_by == "user:" + FileShare.by_user_id,
        ),
    )


def files_where(workspace_id: str, user_id: str, units: Any, companies: Any) -> ColumnElement[bool]:
    """SQL on DocFile: shared with this person, their unit or their company."""
    mine = to_me(workspace_id, user_id, units, companies)
    one = DocFile.id.in_(select(FileShare.file_id).where(FileShare.file_id.is_not(None), mine))
    folder = exists(select(FileShare.id).where(mine, covers()).correlate(DocFile))
    return and_(DocFile.quarantined.is_(False), or_(one, folder))


async def moved(
    db: Any, workspace_id: str, branch_id: str | None, department_id: str | None, src: str, dst: str
) -> None:
    """A folder was renamed or moved: its shares follow it (dst "" = it was deleted)."""
    rows = await db.scalars(
        select(FileShare).where(
            FileShare.workspace_id == workspace_id,
            FileShare.branch_id.is_not_distinct_from(branch_id),
            FileShare.department_id.is_not_distinct_from(department_id),
            or_(FileShare.folder == src, func.starts_with(FileShare.folder, src + "/")),
        )
    )
    for r in rows.all():
        if dst:
            r.folder = dst + (r.folder or "")[len(src) :]
        else:
            await db.delete(r)

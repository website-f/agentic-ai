"""P183l: Library analytics: who uploaded what, and when.

Fitri (9 Dec 2026): "for library, we don't have analytics to see the uploaded files today, week
and this month, and by who, who uploaded the most, and see all analytics things in library ... so
I can see who uploaded, with filter and search name as well in library side."

- GET /api/library/analytics   the cards (today, this week, this month and the chosen period:
                               files and size), uploads per day over the period, the top
                               uploaders, the period's uploads by place (company and unit), by
                               file type and by top folder, the people who uploaded (for the
                               picker) and one page of the period's uploads, sorted.

What counts: a file a person uploaded (origin "uploaded", created_by "user:<id>"), in the
Library's file store. Files the office or an AI made (exports, saved copies of documents) are not
uploads and are left out. A deleted file is deleted for good (files.delete_file: no bin), so it is
no longer counted anywhere; the audit log keeps the "file.deleted" line.

Who sees what: the files the person already sees in the Library (documents.service.visible_files,
the rule of the Library's Files tab, /api/files/tree): owners, admins and the other workspace roles
the whole Library; everyone else their own uploads and the Library files of their company, unit and
the units or companies given to them. Every number, name and place here comes from those files
only, so nobody learns the name, size, place or uploader of a file they cannot open.

Days are the workspace's own (Workspace.timezone, Asia/Kuala_Lumpur by default), not UTC; a week
starts on Monday. Every count is one SQL aggregate (the (workspace_id, created_at) index,
ix_files_ws_created, narrows the dates).

Under /api/library so a Prima-only member given the Library reaches it (core/access.py).
"""

from dataclasses import dataclass
from datetime import UTC, date, datetime, time, timedelta
from typing import Any, Literal
from zoneinfo import ZoneInfo

from fastapi import APIRouter, Depends, Query, status
from pydantic import BaseModel
from sqlalchemy import ColumnElement, and_, case, func, literal, or_, select, text
from sqlalchemy.ext.asyncio import AsyncSession

from ...core.db import get_db
from ...i18n import render
from ...knowledge import library_units as units
from ...models import Branch, Department, DocFile, User, Workspace
from ..deps import Principal, api_error, require
from .files import clean_folder, visible_files

router = APIRouter(tags=["library"])

Period = Literal["today", "week", "month", "last_month", "30d", "custom"]
Sort = Literal["uploaded_at", "name", "size", "uploader", "type", "folder"]
MAX_DAYS = 366
TOP_FOLDERS = 10
TOP_PLACES = 20
MAX_PEOPLE = 500

# File types by the name's extension (what people recognise), else "other".
TYPES: dict[str, tuple[str, ...]] = {
    "pdf": ("pdf",),
    "word": ("doc", "docx", "odt", "rtf"),
    "sheet": ("xls", "xlsx", "xlsm", "csv", "ods"),
    "slides": ("ppt", "pptx", "odp"),
    "image": ("png", "jpg", "jpeg", "gif", "webp", "heic", "heif", "bmp", "tif", "tiff", "svg"),
    "text": ("txt", "md", "json", "xml", "htm", "html"),
    "archive": ("zip", "rar", "7z", "gz", "tar"),
    "media": ("mp4", "mov", "avi", "mkv", "webm", "mp3", "wav", "m4a", "aac", "ogg"),
    "email": ("eml", "msg"),
}
TYPE_KEYS = (*TYPES, "other")
TypeKey = Literal[
    "pdf", "word", "sheet", "slides", "image", "text", "archive", "media", "email", "other"
]


def type_of() -> ColumnElement[str]:
    """SQL: the file's type (TYPES) from the extension of its name."""
    ext = func.lower(func.substring(DocFile.name, r"\.([A-Za-z0-9]{1,8})$"))
    return case(*[(ext.in_(exts), key) for key, exts in TYPES.items()], else_=literal("other"))


def type_of_name(name: str) -> str:
    """The same rule in Python (tests and one file)."""
    dot = name.rfind(".")
    ext = name[dot + 1 :].lower() if dot >= 0 else ""
    return next((k for k, exts in TYPES.items() if ext in exts), "other")


# ---------------------------------------------------------------- the period


@dataclass
class Window:
    key: str
    start: date  # first day, local
    end: date  # last day, local, inclusive
    since: datetime  # UTC
    until: datetime  # UTC, exclusive
    tz: str


def zone_of(tz: str | None) -> ZoneInfo:
    try:
        return ZoneInfo(tz or "Asia/Kuala_Lumpur")
    except Exception:  # noqa: BLE001 - a bad setting must not break the page
        return ZoneInfo("Asia/Kuala_Lumpur")


def window(
    zone: ZoneInfo, period: str, start: date | None, end: date | None, today: date
) -> Window:
    if period == "today":
        d0, d1 = today, today
    elif period == "week":
        d0, d1 = today - timedelta(days=today.weekday()), today  # Monday
    elif period == "month":
        d0, d1 = today.replace(day=1), today
    elif period == "last_month":
        d1 = today.replace(day=1) - timedelta(days=1)
        d0 = d1.replace(day=1)
    elif period == "30d":
        d0, d1 = today - timedelta(days=29), today
    else:
        if start is None or end is None:
            raise api_error(
                status.HTTP_422_UNPROCESSABLE_CONTENT,
                "bad_period",
                "Pick a start and an end date for a custom period.",
            )
        if end < start or (end - start).days + 1 > MAX_DAYS:
            raise api_error(
                status.HTTP_422_UNPROCESSABLE_CONTENT,
                "bad_period",
                "The end must be on or after the start, and a period can be {days} days at most.",
                days=MAX_DAYS,
            )
        d0, d1 = start, end
    return Window(period, d0, d1, at(zone, d0), at(zone, d1 + timedelta(days=1)), zone.key)


def at(zone: ZoneInfo, d: date) -> datetime:
    """The start of a local day, in UTC."""
    return datetime.combine(d, time.min, zone).astimezone(UTC)


# ---------------------------------------------------------------- shapes


class Totals(BaseModel):
    files: int = 0
    size: int = 0


class PeriodTotals(Totals):
    people: int = 0  # how many people uploaded in it


class Cards(BaseModel):
    today: Totals
    week: Totals
    month: Totals
    period: PeriodTotals


class PeriodOut(BaseModel):
    key: str
    start: date
    end: date
    days: int
    timezone: str
    week_start: date
    month_start: date
    today: date


class DayOut(BaseModel):
    day: date
    files: int
    size: int


class UploaderOut(BaseModel):
    user_id: str
    name: str | None  # None: the person was removed
    files: int
    size: int
    last_at: datetime


class PlaceOut(BaseModel):
    branch_id: str | None
    branch_name: str | None  # None with no company: the whole group
    department_id: str | None
    department_name: str | None
    files: int
    size: int


class TypeOut(BaseModel):
    type: str
    files: int
    size: int


class FolderOut(BaseModel):
    folder: str  # the top folder; "" for files at the top
    files: int
    size: int


class PersonOut(BaseModel):
    user_id: str
    name: str | None
    files: int  # all time (the files this person sees)


class UploadRow(BaseModel):
    id: str
    name: str
    folder: str
    branch_id: str | None
    branch_name: str | None
    department_id: str | None
    department_name: str | None
    uploader_id: str
    uploader_name: str | None
    size: int
    type: str
    mime: str
    library: bool
    uploaded_at: datetime


class UploadsPage(BaseModel):
    rows: list[UploadRow]
    total: int
    page: int
    size: int
    sort: str
    dir: str


class AnalyticsOut(BaseModel):
    # True: owners, admins and the other workspace roles (the whole Library); False: only the
    # files this person may open.
    whole: bool
    period: PeriodOut
    cards: Cards
    daily: list[DayOut]
    top: list[UploaderOut]
    places: list[PlaceOut]
    types: list[TypeOut]
    folders: list[FolderOut]
    people: list[PersonOut]
    uploads: UploadsPage


# ---------------------------------------------------------------- the filters


def _like(s: str) -> str:
    return "%" + s.replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_") + "%"


def uploads_query(
    principal: Principal,
    *cols: Any,
    uploader: str | None = None,
    q: str = "",
    branch_id: str | None = None,
    department_id: str | None = None,
    folder: str | None = None,
    file_type: str | None = None,
) -> Any:
    """The uploads this person sees (visible_files), narrowed by the filters: a select of
    `cols` (DocFile's columns; the id when none) from the files table."""
    query = select(*(cols or (DocFile.id,))).where(
        DocFile.workspace_id == principal.workspace_id,
        DocFile.origin == "uploaded",
        DocFile.created_by.like("user:%"),
    )
    if uploader:
        query = query.where(DocFile.created_by == f"user:{uploader}")
    words = q.strip()
    if words:
        like = _like(words)
        named = select(func.concat("user:", User.id)).where(User.name.ilike(like, escape="\\"))
        query = query.where(
            or_(DocFile.name.ilike(like, escape="\\"), DocFile.created_by.in_(named))
        )
    if branch_id:
        query = query.where(
            DocFile.branch_id.is_(None) if branch_id == "none" else DocFile.branch_id == branch_id
        )
    if department_id:
        query = query.where(
            DocFile.department_id.is_(None)
            if department_id == "none"
            else DocFile.department_id == department_id
        )
    if folder is not None and folder.strip():
        path = clean_folder(folder)
        if path:
            esc = path.replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_")
            query = query.where(
                or_(DocFile.folder == path, DocFile.folder.like(f"{esc}/%", escape="\\"))
            )
    if file_type:
        query = query.where(type_of() == file_type)
    return visible_files(query, principal)


# ---------------------------------------------------------------- the route


@router.get("/api/library/analytics")
async def library_analytics(
    period: Period = Query(default="month"),
    start: date | None = Query(default=None, alias="from"),
    end: date | None = Query(default=None, alias="to"),
    uploader: str | None = Query(default=None, max_length=40),
    q: str = Query(default="", max_length=120),
    branch_id: str | None = Query(default=None, max_length=40),  # "none": no company
    department_id: str | None = Query(default=None, max_length=40),  # "none": no unit
    folder: str | None = Query(default=None, max_length=300),
    file_type: TypeKey | None = Query(default=None, alias="type"),
    top: int = Query(default=10, ge=1, le=50),
    sort: Sort = Query(default="uploaded_at"),
    dir: Literal["asc", "desc"] = Query(default="desc"),
    page: int = Query(default=1, ge=1, le=10_000),
    size: int = Query(default=25, ge=5, le=100),
    principal: Principal = Depends(require("read")),
    db: AsyncSession = Depends(get_db),
) -> AnalyticsOut:
    """The Library's uploads for the period (see the module's docstring): only files this
    person already sees; deleted files are gone for good and not counted."""
    ws = principal.workspace_id
    zone = zone_of(await db.scalar(select(Workspace.timezone).where(Workspace.id == ws)))
    today = datetime.now(UTC).astimezone(zone).date()
    w = window(zone, period, start, end, today)
    week0 = today - timedelta(days=today.weekday())
    month0 = today.replace(day=1)
    tomorrow = at(zone, today + timedelta(days=1))
    t_today, t_week, t_month = at(zone, today), at(zone, week0), at(zone, month0)

    lo, hi = min(t_week, t_month, w.since), max(tomorrow, w.until)
    f = (
        uploads_query(
            principal,
            DocFile.id,
            DocFile.name,
            DocFile.size,
            DocFile.mime,
            DocFile.folder,
            DocFile.library,
            DocFile.branch_id,
            DocFile.department_id,
            DocFile.created_by,
            DocFile.created_at,
            type_of().label("type"),
            uploader=uploader,
            q=q,
            branch_id=branch_id,
            department_id=department_id,
            folder=folder,
            file_type=file_type,
        )
        .where(DocFile.created_at >= lo, DocFile.created_at < hi)
        .subquery("f")
    )
    in_period = and_(f.c.created_at >= w.since, f.c.created_at < w.until)

    def count_sum(cond: ColumnElement[bool]) -> tuple[Any, Any]:
        return func.count().filter(cond), func.coalesce(func.sum(f.c.size).filter(cond), 0)

    row = (
        await db.execute(
            select(
                *count_sum(and_(f.c.created_at >= t_today, f.c.created_at < tomorrow)),
                *count_sum(and_(f.c.created_at >= t_week, f.c.created_at < tomorrow)),
                *count_sum(and_(f.c.created_at >= t_month, f.c.created_at < tomorrow)),
                *count_sum(in_period),
                func.count(func.distinct(f.c.created_by)).filter(in_period),
            )
        )
    ).one()
    n = [int(x or 0) for x in row]
    cards = Cards(
        today=Totals(files=n[0], size=n[1]),
        week=Totals(files=n[2], size=n[3]),
        month=Totals(files=n[4], size=n[5]),
        period=PeriodTotals(files=n[6], size=n[7], people=n[8]),
    )

    # Uploads per local day over the period (every day, empty ones too).
    day = func.date(func.timezone(w.tz, f.c.created_at)).label("day")
    per_day = {
        d: (int(c), int(s or 0))
        for d, c, s in (
            await db.execute(
                select(day, func.count(), func.coalesce(func.sum(f.c.size), 0))
                .where(in_period)
                .group_by(text("1"))
            )
        ).all()
    }
    daily = [
        DayOut(day=d, files=per_day.get(d, (0, 0))[0], size=per_day.get(d, (0, 0))[1])
        for d in (w.start + timedelta(days=i) for i in range((w.end - w.start).days + 1))
    ]

    # The top uploaders of the period.
    files_n = func.count().label("n")
    bytes_n = func.coalesce(func.sum(f.c.size), 0).label("bytes")
    top_rows = (
        await db.execute(
            select(f.c.created_by, files_n, bytes_n, func.max(f.c.created_at))
            .where(in_period)
            .group_by(f.c.created_by)
            .order_by(files_n.desc(), bytes_n.desc(), f.c.created_by)
            .limit(top)
        )
    ).all()

    # By place (company and unit), by type and by top folder.
    place_rows = (
        await db.execute(
            select(f.c.branch_id, f.c.department_id, files_n, bytes_n)
            .where(in_period)
            .group_by(f.c.branch_id, f.c.department_id)
            .order_by(files_n.desc(), bytes_n.desc())
            .limit(TOP_PLACES)
        )
    ).all()
    type_rows = (
        await db.execute(
            select(f.c.type, files_n, bytes_n)
            .where(in_period)
            .group_by(f.c.type)
            .order_by(files_n.desc(), bytes_n.desc())
        )
    ).all()
    top_folder = func.split_part(f.c.folder, "/", 1).label("top")
    folder_rows = (
        await db.execute(
            select(top_folder, files_n, bytes_n)
            .where(in_period)
            .group_by(text("1"))
            .order_by(files_n.desc(), bytes_n.desc())
            .limit(TOP_FOLDERS)
        )
    ).all()

    # Everyone who uploaded a file this person sees (all time, the place and type filters
    # left out), for the uploader picker.
    people_rows = (
        await db.execute(
            uploads_query(principal, DocFile.created_by, func.count())
            .group_by(DocFile.created_by)
            .order_by(func.count().desc(), DocFile.created_by)
            .limit(MAX_PEOPLE)
        )
    ).all()

    # One page of the period's uploads.
    uname = (
        select(User.name)
        .where(User.id == func.substr(f.c.created_by, 6))  # by the users' primary key
        .scalar_subquery()
        .label("uploader_name")
    )
    keys: dict[str, Any] = {
        "uploaded_at": f.c.created_at,
        "name": func.lower(f.c.name),
        "size": f.c.size,
        "uploader": func.lower(func.coalesce(uname, "")),
        "type": f.c.type,
        "folder": func.lower(f.c.folder),
    }
    key = keys[sort]
    order = [key.desc() if dir == "desc" else key.asc()]
    if sort != "uploaded_at":
        order.append(f.c.created_at.desc())
    order.append(f.c.id.desc() if dir == "desc" else f.c.id.asc())
    total = cards.period.files
    pages = max(1, -(-total // size))
    page = min(page, pages)
    page_rows = (
        await db.execute(
            select(f, uname).where(in_period).order_by(*order).offset((page - 1) * size).limit(size)
        )
    ).all()

    # Names, in three small lookups.
    user_ids = {
        r[0][5:] for r in [*top_rows, *people_rows] if r[0] and r[0].startswith("user:")
    } | {r.created_by[5:] for r in page_rows}
    names: dict[str, str] = {}
    if user_ids:
        names = {
            i: nm
            for i, nm in (
                await db.execute(select(User.id, User.name).where(User.id.in_(sorted(user_ids))))
            ).all()
        }
    b_ids = {r[0] for r in place_rows if r[0]} | {r.branch_id for r in page_rows if r.branch_id}
    d_ids = {r[1] for r in place_rows if r[1]} | {
        r.department_id for r in page_rows if r.department_id
    }
    branches: dict[str, str] = {}
    if b_ids:
        branches = {
            i: nm
            for i, nm in (
                await db.execute(
                    select(Branch.id, Branch.name).where(
                        Branch.workspace_id == ws, Branch.id.in_(sorted(b_ids))
                    )
                )
            ).all()
        }
    depts: dict[str, str] = {}
    if d_ids:
        depts = {
            i: nm
            for i, nm in (
                await db.execute(
                    select(Department.id, Department.name).where(
                        Department.workspace_id == ws, Department.id.in_(sorted(d_ids))
                    )
                )
            ).all()
        }
        # A Library unit (Unit HR, Unit Audit, Unit Kewangan) shows by its Library name.
        for u in await units.find(db, ws):
            if u.department.id in depts:
                depts[u.department.id] = render(u.label)

    def uid(actor: str) -> str:
        return actor[5:] if actor.startswith("user:") else actor

    people = sorted(
        (PersonOut(user_id=uid(a), name=names.get(uid(a)), files=int(c)) for a, c in people_rows),
        key=lambda p: ((p.name or "~").casefold(), p.user_id),
    )[:MAX_PEOPLE]

    return AnalyticsOut(
        whole=principal.scope.everything,
        period=PeriodOut(
            key=w.key,
            start=w.start,
            end=w.end,
            days=(w.end - w.start).days + 1,
            timezone=w.tz,
            week_start=week0,
            month_start=month0,
            today=today,
        ),
        cards=cards,
        daily=daily,
        top=[
            UploaderOut(
                user_id=uid(a), name=names.get(uid(a)), files=int(c), size=int(s), last_at=last
            )
            for a, c, s, last in top_rows
        ],
        places=[
            PlaceOut(
                branch_id=b,
                branch_name=branches.get(b) if b else None,
                department_id=d,
                department_name=depts.get(d) if d else None,
                files=int(c),
                size=int(s),
            )
            for b, d, c, s in place_rows
        ],
        types=[TypeOut(type=t, files=int(c), size=int(s)) for t, c, s in type_rows],
        folders=[FolderOut(folder=fo or "", files=int(c), size=int(s)) for fo, c, s in folder_rows],
        people=people,
        uploads=UploadsPage(
            rows=[
                UploadRow(
                    id=r.id,
                    name=r.name,
                    folder=r.folder or "",
                    branch_id=r.branch_id,
                    branch_name=branches.get(r.branch_id) if r.branch_id else None,
                    department_id=r.department_id,
                    department_name=depts.get(r.department_id) if r.department_id else None,
                    uploader_id=uid(r.created_by),
                    uploader_name=names.get(uid(r.created_by)),
                    size=int(r.size or 0),
                    type=r.type,
                    mime=r.mime,
                    library=bool(r.library),
                    uploaded_at=r.created_at,
                )
                for r in page_rows
            ],
            total=total,
            page=page,
            size=size,
            sort=sort,
            dir=dir,
        ),
    )

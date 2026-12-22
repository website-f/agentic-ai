"""P212 (Fitri, 22 Dec 2026: "they can only see what was uploaded by them or shared to them, add
this feature: share files, to whom and from whom"): sharing in the Library.

- GET  /api/library/area                the part of the Library this person opens, and why
- GET  /api/library/share-targets       people, units and companies to share with
- POST /api/library/shares              share files or a folder (read only) with some of them
- GET  /api/library/shares?box=         "with_me" (what reached me, and from whom) or "by_me"
- GET  /api/library/shares/of           who one file or folder is shared with, and by whom
- DELETE /api/library/shares/{id}       stop sharing

Who may share: whoever may change the file (their own, or a place their Prima post runs). Someone
it was shared with reads it and cannot pass it on. Every share and stop is in the audit log, and a
person gets a notice. The rules live in knowledge/shares.py and knowledge/area.py.
"""

from datetime import datetime
from typing import Any, Literal

from fastapi import APIRouter, BackgroundTasks, Depends, Query, Response, status
from pydantic import BaseModel, Field, model_validator
from sqlalchemy import and_, func, or_, select
from sqlalchemy.ext.asyncio import AsyncSession

from ...core.db import SessionLocal, get_db
from ...documents import service
from ...i18n import Msg, render
from ...knowledge import area, shares
from ...knowledge import library_units as units
from ...knowledge.share_models import FileShare
from ...models import Branch, Department, DocFile, Membership, User
from ...services import audit, notices
from ..deps import Principal, api_error, require
from .files import FileOut, clean_folder, files_out, get_file

router = APIRouter(prefix="/api/library", tags=["library sharing"])

Kind = Literal["person", "unit", "company"]
MAX_SHARES = 500  # rows one screen lists


# ---------------------------------------------------------------- what they open


class AreaOut(BaseModel):
    everything: bool
    post: str  # their Prima staff post ("" = none)
    runs: bool  # reads whole units or companies, not only their own and shared files
    companies: list[str]  # the companies their Library lists (ids; every one when `everything`)
    shared_with_me: int


def _reach(principal: Principal) -> Any:
    """SQL on FileShare: what reached this person (themselves, their unit, their company)."""
    a = area.of(principal)
    if a is not None:
        return shares.to_me(principal.workspace_id, principal.user.id, a.units, a.works_in)
    sc = principal.scope
    own = {sc.department_id} if sc.department_id else set()
    return shares.to_me(principal.workspace_id, principal.user.id, own, sc.branch_ids)


@router.get("/area")
async def my_area(
    principal: Principal = Depends(require("read")), db: AsyncSession = Depends(get_db)
) -> AreaOut:
    a = area.of(principal)
    whole = area.reads_all(principal)
    n = await db.scalar(
        select(func.count())
        .select_from(FileShare)
        .where(_reach(principal), FileShare.by_user_id != principal.user.id)
    )
    return AreaOut(
        everything=whole,
        post=a.post if a is not None else "",
        runs=whole or a is None or bool(a.departments or a.companies),
        companies=sorted(a.browses) if a is not None else sorted(principal.scope.branch_ids),
        shared_with_me=int(n or 0),
    )


# ---------------------------------------------------------------- who to share with


class TargetOut(BaseModel):
    kind: Kind
    id: str  # a person, a unit's department or a company
    name: str
    sub: str = ""  # their job title and company


@router.get("/share-targets")
async def share_targets(
    q: str = Query(default="", max_length=80),
    principal: Principal = Depends(require("work.write")),
    db: AsyncSession = Depends(get_db),
) -> list[TargetOut]:
    """Units first, then companies, then people; `q` narrows by name, email or job title."""
    ws, needle = principal.workspace_id, q.strip().lower()
    out = [
        TargetOut(kind="unit", id=u.department.id, name=render(u.label), sub=u.branch.name)
        for u in await units.find(db, ws)
        if needle in f"{render(u.label)} {u.department.name} {u.key}".lower()
    ]
    like = f"%{needle}%"
    companies = await db.execute(
        select(Branch.id, Branch.name)
        .where(Branch.workspace_id == ws, Branch.name.ilike(like))
        .order_by(Branch.name)
        .limit(8 if needle else 0)
    )
    out += [TargetOut(kind="company", id=i, name=n) for i, n in companies.all()]
    if len(needle) < 2:  # people only once a name is being typed
        return out
    people = await db.execute(
        select(User.id, User.name, Membership.job_title, Branch.name)
        .join(Membership, and_(Membership.user_id == User.id, Membership.workspace_id == ws))
        .outerjoin(Branch, Branch.id == Membership.branch_id)
        .where(
            User.is_active.is_(True),
            User.hidden.is_(False),
            User.id != principal.user.id,
            or_(User.name.ilike(like), User.email.ilike(like), Membership.job_title.ilike(like)),
        )
        .order_by(User.name)
        .limit(20)
    )
    return out + [
        TargetOut(kind="person", id=i, name=n, sub=" · ".join(x for x in (title, company) if x))
        for i, n, title, company in people.all()
    ]


# ---------------------------------------------------------------- sharing


class FolderRef(BaseModel):
    path: str = Field(min_length=1, max_length=300)
    branch_id: str = Field(max_length=40)
    department_id: str | None = Field(default=None, max_length=40)


class ToIn(BaseModel):
    kind: Kind
    id: str = Field(min_length=1, max_length=40)


class ShareIn(BaseModel):
    file_ids: list[str] = Field(default_factory=list, max_length=200)
    folder: FolderRef | None = None
    to: list[ToIn] = Field(min_length=1, max_length=50)
    note: str = Field(default="", max_length=300)

    @model_validator(mode="after")
    def _something(self) -> "ShareIn":
        if bool(self.file_ids) == (self.folder is not None):
            raise ValueError("Give the files or one folder.")
        return self


class ShareOut(BaseModel):
    id: str
    file: FileOut | None = None
    folder: str | None = None  # a folder's path
    folder_files: int = 0  # the files in it this person reads
    branch_id: str | None = None
    department_id: str | None = None
    place: str = ""  # "Unit HR", or the company
    own_only: bool = False
    to_kind: Kind
    to_id: str
    to_name: str
    by_user_id: str
    by_name: str
    note: str
    created_at: datetime
    can_stop: bool


async def _names(
    db: AsyncSession, principal: Principal, rows: list[FileShare]
) -> tuple[dict[str, str], dict[str, str], dict[str, str]]:
    ws = principal.workspace_id
    uids = {r.by_user_id for r in rows} | {r.to_id for r in rows if r.to_kind == "person"}
    people = dict(
        (await db.execute(select(User.id, User.name).where(User.id.in_(uids)))).tuples().all()
        if uids
        else []
    )
    companies = dict(
        (await db.execute(select(Branch.id, Branch.name).where(Branch.workspace_id == ws)))
        .tuples()
        .all()
    )
    depts = {
        i: f"{n} · {companies.get(b, '')}"
        for i, n, b in (
            await db.execute(
                select(Department.id, Department.name, Department.branch_id).where(
                    Department.workspace_id == ws
                )
            )
        ).all()
    }
    depts |= {u.department.id: render(u.label) for u in await units.find(db, ws)}
    return people, companies, depts


async def _out(db: AsyncSession, principal: Principal, rows: list[FileShare]) -> list[ShareOut]:
    """Only what this person still reads: a file taken from them since is left out."""
    people, companies, depts = await _names(db, principal, rows)
    ids = [r.file_id for r in rows if r.file_id]
    mine = select(DocFile).where(
        DocFile.workspace_id == principal.workspace_id, DocFile.id.in_(ids)
    )
    seen = (await db.scalars(service.visible_files(mine, principal))).all() if ids else []
    files = {f.id: f for f in await files_out(db, list(seen))}
    ours = service.scoped(mine.with_only_columns(DocFile.id), DocFile, principal)
    changeable = set((await db.scalars(ours)).all()) if ids else set()
    counts: dict[str, int] = {}
    folders = [r.id for r in rows if r.folder]
    if folders:
        q = service.visible_files(
            select(FileShare.id, DocFile.id)
            .join(DocFile, and_(shares.covers(), DocFile.workspace_id == FileShare.workspace_id))
            .where(FileShare.id.in_(folders), DocFile.quarantined.is_(False)),
            principal,
        ).subquery()
        counts = dict(
            (await db.execute(select(q.c[0], func.count()).group_by(q.c[0]))).tuples().all()
        )
    out: list[ShareOut] = []
    for r in rows:
        if r.file_id and r.file_id not in files:
            continue
        to = {"person": people, "unit": depts, "company": companies}[r.to_kind].get(r.to_id)
        if to is None:  # the unit, company or person is gone
            continue
        runs = r.file_id in changeable if r.file_id else _runs(principal, r)
        out.append(
            ShareOut(
                id=r.id,
                file=files.get(r.file_id) if r.file_id else None,
                folder=r.folder,
                folder_files=counts.get(r.id, 0),
                branch_id=r.branch_id,
                department_id=r.department_id,
                place=depts.get(r.department_id or "", "") or companies.get(r.branch_id or "", ""),
                own_only=r.own_only,
                to_kind=r.to_kind,  # type: ignore[arg-type]
                to_id=r.to_id,
                to_name=to,
                by_user_id=r.by_user_id,
                by_name=people.get(r.by_user_id, ""),
                note=r.note,
                created_at=r.created_at,
                can_stop=r.by_user_id == principal.user.id or runs,
            )
        )
    return out


def _runs_place(principal: Principal, branch_id: str | None, department_id: str | None) -> bool:
    """The whole place is theirs to share (else only their own files in it)."""
    if area.reads_all(principal):
        return True
    a = area.of(principal)
    if a is not None:
        return a.manages(branch_id, department_id)
    return principal.scope.kind == "branch" and principal.scope.in_branch(branch_id)


def _runs(principal: Principal, r: FileShare) -> bool:
    return _runs_place(principal, r.branch_id, r.department_id)


async def _check_to(db: AsyncSession, principal: Principal, to: list[ToIn]) -> list[ToIn]:
    ws = principal.workspace_id
    out = list({(t.kind, t.id): t for t in to}.values())
    want: dict[str, set[str]] = {"person": set(), "unit": set(), "company": set()}
    for t in out:
        want[t.kind].add(t.id)
    want["person"].discard(principal.user.id)
    found = {
        "person": select(Membership.user_id)
        .join(User, User.id == Membership.user_id)
        .where(
            Membership.workspace_id == ws,
            Membership.user_id.in_(want["person"]),
            User.is_active.is_(True),
            User.hidden.is_(False),
        ),
        "unit": select(Department.id).where(
            Department.workspace_id == ws, Department.id.in_(want["unit"])
        ),
        "company": select(Branch.id).where(
            Branch.workspace_id == ws, Branch.id.in_(want["company"])
        ),
    }
    for kind, ids in want.items():
        if ids and set((await db.scalars(found[kind])).all()) != ids:
            raise api_error(
                status.HTTP_400_BAD_REQUEST,
                "bad_target",
                "Pick people, units or companies of this office.",
            )
    out = [t for t in out if not (t.kind == "person" and t.id == principal.user.id)]
    if not out:
        raise api_error(
            status.HTTP_400_BAD_REQUEST, "bad_target", "Pick someone other than yourself."
        )
    return out


@router.post("/shares", status_code=status.HTTP_201_CREATED)
async def share(
    body: ShareIn,
    background: BackgroundTasks,
    principal: Principal = Depends(require("work.write")),
    db: AsyncSession = Depends(get_db),
) -> list[ShareOut]:
    ws, me = principal.workspace_id, principal.user.id
    to = await _check_to(db, principal, body.to)
    whats: list[dict[str, Any]] = []
    title = ""
    if body.folder is not None:
        path = clean_folder(body.folder.path)
        if not path:
            raise api_error(
                status.HTTP_422_UNPROCESSABLE_CONTENT, "folder_name", "Give the folder a name."
            )
        branch_id, dept = body.folder.branch_id, body.folder.department_id
        desk = any(path == d or path.startswith(d + "/") for d in service.DESK_ROOTS)
        whole = not desk and _runs_place(principal, branch_id, dept)
        what = {"folder": path, "branch_id": branch_id, "department_id": dept}
        own = service.scoped(
            select(DocFile.id).where(
                DocFile.workspace_id == ws,
                DocFile.branch_id == branch_id,
                *([DocFile.department_id == dept] if dept else []),
                or_(DocFile.folder == path, func.starts_with(DocFile.folder, path + "/")),
                *([] if whole else [DocFile.created_by == principal.actor]),
            ),
            DocFile,
            principal,
        )
        if await db.scalar(own.limit(1)) is None:
            raise api_error(
                status.HTTP_403_FORBIDDEN,
                "not_yours_to_share",
                "There is no file of yours in this folder to share.",
            )
        whats.append({**what, "own_only": not whole})
        title = path.rsplit("/", 1)[-1]
    for fid in dict.fromkeys(body.file_ids):
        f = await get_file(db, principal, fid, library_ok=True)
        ok = await db.scalar(
            service.scoped(select(DocFile.id).where(DocFile.id == f.id), DocFile, principal)
        )
        if ok is None:
            raise api_error(
                status.HTTP_403_FORBIDDEN,
                "not_yours_to_share",
                "You can share your own files and the files of a unit or company you run. "
                "Ask {name} to share this one.",
                name=await _who_added(db, f),
            )
        whats.append({"file_id": f.id})
        title = title or f.title or f.name
    made: list[FileShare] = []
    kept: list[FileShare] = []
    fresh: set[str] = set()  # people told
    for w in whats:
        for t in to:
            have = await db.scalar(
                select(FileShare).where(
                    FileShare.workspace_id == ws,
                    FileShare.to_kind == t.kind,
                    FileShare.to_id == t.id,
                    FileShare.by_user_id == me,
                    *[getattr(FileShare, k).is_not_distinct_from(v) for k, v in w.items()],
                )
            )
            if have is not None:
                have.note = body.note.strip() or have.note
                kept.append(have)
                continue
            s = FileShare(
                workspace_id=ws,
                to_kind=t.kind,
                to_id=t.id,
                by_user_id=me,
                note=body.note.strip(),
                **w,
            )
            db.add(s)
            made.append(s)
            if t.kind == "person":
                fresh.add(t.id)
    await db.flush()
    if made:
        await audit.record(
            db,
            ws,
            principal.actor,
            "file.shared",
            target=made[0].file_id,
            after={
                "files": [w["file_id"] for w in whats if "file_id" in w][:50],
                "folder": body.folder.model_dump() if body.folder else None,
                "to": [t.model_dump() for t in to],
            },
        )
    await db.commit()
    if fresh:
        n = len(whats)
        background.add_task(
            _tell, ws, sorted(fresh), principal.user.name, title, n, principal.actor, made[0].id
        )
    rows = [*made, *kept]
    for r in rows:
        await db.refresh(r)
    return await _out(db, principal, rows)


async def _who_added(db: AsyncSession, f: DocFile) -> str:
    uid = (f.created_by or "").removeprefix("user:")
    name = await db.scalar(select(User.name).where(User.id == uid)) if uid else None
    return name or render(Msg("whoever added it"))


async def _tell(
    ws: str, people: list[str], by: str, title: str, n: int, actor: str, key: str
) -> None:
    more = f" (+{n - 1})" if n > 1 else ""
    name = f"{title[:100]}{more}"
    async with SessionLocal() as db:
        await notices.tell(
            db,
            ws,
            people,
            title=Msg("{name} shared a file with you", name=by),
            body=Msg("{title}. Open the Library, Shared with me.", title=name),
            path="/library",
            subject=f"{by} shared a file with you",
            en=[
                f"{by} shared this with you in the Library: {name}.",
                "It is under Shared with me.",
            ],
            ms=[
                f"{by} berkongsi ini dengan anda dalam Pustaka: {name}.",
                "Ia ada di bawah Dikongsi dengan saya.",
            ],
            dedupe=f"share:{key}",
            actor=actor,
        )


@router.get("/shares")
async def list_shares(
    box: Literal["with_me", "by_me"] = "with_me",
    principal: Principal = Depends(require("read")),
    db: AsyncSession = Depends(get_db),
) -> list[ShareOut]:
    me = FileShare.by_user_id == principal.user.id
    where = (
        and_(_reach(principal), ~me)
        if box == "with_me"
        else and_(FileShare.workspace_id == principal.workspace_id, me)
    )
    rows = (
        await db.scalars(
            select(FileShare).where(where).order_by(FileShare.created_at.desc()).limit(MAX_SHARES)
        )
    ).all()
    return await _out(db, principal, list(rows))


@router.get("/shares/of")
async def shares_of(
    file_id: str | None = Query(default=None, max_length=40),
    folder: str | None = Query(default=None, max_length=300),
    branch_id: str | None = Query(default=None, max_length=40),
    department_id: str | None = Query(default=None, max_length=40),
    principal: Principal = Depends(require("read")),
    db: AsyncSession = Depends(get_db),
) -> list[ShareOut]:
    """Who a file (or a folder) is shared with: all of it for whoever may change it, and only
    what reached them for someone it was shared with."""
    q = select(FileShare).where(FileShare.workspace_id == principal.workspace_id)
    if file_id:
        f = await get_file(db, principal, file_id, library_ok=True)
        inside = select(FileShare.id).join(DocFile, shares.covers()).where(DocFile.id == f.id)
        q = q.where(or_(FileShare.file_id == f.id, FileShare.id.in_(inside)))
        runs = await db.scalar(
            service.scoped(select(DocFile.id).where(DocFile.id == f.id), DocFile, principal)
        )
    else:
        q = q.where(
            FileShare.folder == clean_folder(folder or ""),
            FileShare.branch_id.is_not_distinct_from(branch_id),
            FileShare.department_id.is_not_distinct_from(department_id),
        )
        runs = _runs_place(principal, branch_id, department_id) or None
    if runs is None:
        q = q.where(or_(_reach(principal), FileShare.by_user_id == principal.user.id))
    rows = (await db.scalars(q.order_by(FileShare.created_at).limit(MAX_SHARES))).all()
    return await _out(db, principal, list(rows))


@router.delete("/shares/{share_id}", status_code=status.HTTP_204_NO_CONTENT)
async def stop_sharing(
    share_id: str,
    principal: Principal = Depends(require("read")),
    db: AsyncSession = Depends(get_db),
) -> Response:
    """Whoever shared it, whoever runs the place, or the one person it was shared with."""
    r = await db.get(FileShare, share_id)
    if r is None or r.workspace_id != principal.workspace_id:
        raise api_error(status.HTTP_404_NOT_FOUND, "share_not_found", "That share is not here.")
    ok = principal.user.id in (r.by_user_id, r.to_id if r.to_kind == "person" else None)
    if not ok and r.file_id:
        ok = (
            await db.scalar(
                service.scoped(
                    select(DocFile.id).where(DocFile.id == r.file_id), DocFile, principal
                )
            )
            is not None
        )
    elif not ok:
        ok = _runs(principal, r)
    if not ok:
        raise api_error(status.HTTP_404_NOT_FOUND, "share_not_found", "That share is not here.")
    await audit.record(
        db,
        principal.workspace_id,
        principal.actor,
        "file.unshared",
        target=r.file_id,
        before={"folder": r.folder, "to_kind": r.to_kind, "to_id": r.to_id, "by": r.by_user_id},
    )
    await db.delete(r)
    await db.commit()
    return Response(status_code=status.HTTP_204_NO_CONTENT)

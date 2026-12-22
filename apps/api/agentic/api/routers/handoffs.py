"""P109: files uploaded for other companies (org/handoffs.py has the rules).

GET    /api/handoffs/targets        may I upload for others, and to which companies
POST   /api/handoffs                one file (the body) for one or more companies
GET    /api/handoffs/mine           my uploads: waiting for my check, and what I approved
PATCH  /api/handoffs/{id}           fix the title or the company (waiting only)
POST   /api/handoffs/{id}/approve   checked: it joins the company's Library, leaves my view
DELETE /api/handoffs/{id}           take it back (waiting only): the file is removed
GET    /api/handoffs/incoming       what came in for the companies I answer for
GET    /api/handoffs/{id}/file      the file itself (uploader while waiting; the target's heads)

P159: each company's reviewers (org/handoff_reviewers.py) are told with its heads and may open
what came in, as the heads do:
GET    /api/handoffs/reviewers/{company id}     who reviews files uploaded for that company
PUT    /api/handoffs/reviewers/{company id}     {user_ids}: its heads, managers, owners, admins
GET    /api/members/{user id}/handoff-review    the companies a member reviews for (members page)
PUT    /api/members/{user id}/handoff-review    {branch_ids} (members.manage; IT support asks)
"""

from datetime import UTC, datetime
from typing import Any, Literal
from urllib.parse import quote

from fastapi import APIRouter, Depends, Query, Request, Response, status
from fastapi.responses import JSONResponse
from pydantic import BaseModel, Field
from sqlalchemy import and_, or_, select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm.attributes import flag_modified

from ...core.db import get_db
from ...core.security import HELD_ROLE
from ...documents import limits, service
from ...i18n import Msg
from ...models import Branch, DocFile, Membership, Task
from ...org import handoff_reviewers as reviewers
from ...org import handoffs as rules
from ...org.models import FileHandoff
from ...services import audit, notices
from .. import upload_limit
from ..deps import Principal, api_error, require
from .files import INLINE_SAFE, check_task, start_reading

router = APIRouter(prefix="/api", tags=["handoffs"])


class CompanyRef(BaseModel):
    id: str
    name: str


class TargetsOut(BaseModel):
    allowed: bool
    companies: list[CompanyRef]
    receives: bool = False  # P212: files sent to a company can reach them


class HandoffOut(BaseModel):
    id: str
    status: Literal["pending", "approved"]
    file_id: str | None
    file_name: str
    title: str  # what the uploader typed, else what the AI wrote, else the name
    typed_title: bool
    summary: str
    reading: bool  # the file is still being read
    mime: str
    size: int
    company_id: str | None
    company_name: str | None
    task_id: str | None
    task_title: str | None
    uploader_id: str | None
    uploader_name: str | None
    created_at: datetime
    approved_at: datetime | None
    new: bool = False  # incoming: not opened by me yet


class MineOut(BaseModel):
    pending: list[HandoffOut]
    approved: list[HandoffOut]  # audit lines: what I handed over, no way back in


class HandoffPatch(BaseModel):
    title: str | None = Field(default=None, max_length=200)
    company_id: str | None = Field(default=None, max_length=40)


async def _outs(
    db: AsyncSession, principal: Principal, rows: list[FileHandoff], *, details: bool = True
) -> list[HandoffOut]:
    files = {
        f.id: f
        for f in (
            await db.scalars(
                select(DocFile).where(DocFile.id.in_([h.file_id for h in rows if h.file_id]))
            )
        ).all()
    }
    people = await rules.names(db, {h.uploader_user_id or "" for h in rows})
    companies = await rules.branch_names(db, principal.workspace_id)
    task_ids = [h.task_id for h in rows if h.task_id]
    tasks = (
        dict((await db.execute(select(Task.id, Task.title).where(Task.id.in_(task_ids)))).all())
        if task_ids
        else {}
    )
    out = []
    for h in rows:
        f = files.get(h.file_id or "")
        show = details and f is not None
        out.append(
            HandoffOut(
                id=h.id,
                status=h.status,  # type: ignore[arg-type]
                file_id=h.file_id if show else None,
                file_name=h.file_name,
                title=(h.title or (f.title if f else "") or h.file_name),
                typed_title=bool(h.title),
                summary=(f.summary if show and f else ""),
                reading=bool(f and f.status == "reading"),
                mime=f.mime if f else "",
                size=f.size if f else 0,
                company_id=h.target_branch_id,
                company_name=companies.get(h.target_branch_id or ""),
                task_id=h.task_id,
                task_title=tasks.get(h.task_id or ""),
                uploader_id=h.uploader_user_id,
                uploader_name=people.get(h.uploader_user_id or ""),
                created_at=h.created_at,
                approved_at=h.approved_at,
                new=principal.user.id not in (h.seen_by or []),
            )
        )
    return out


async def _company(db: AsyncSession, principal: Principal, branch_id: str) -> Branch:
    b = await db.get(Branch, branch_id)
    if b is None or b.workspace_id != principal.workspace_id:
        raise api_error(status.HTTP_400_BAD_REQUEST, "bad_company", "Pick a company from the list.")
    return b


async def _allowed(db: AsyncSession, principal: Principal) -> None:
    if not await rules.may_upload(db, principal):
        raise api_error(
            status.HTTP_403_FORBIDDEN,
            "cannot_upload_for_others",
            "You cannot upload files for other companies. Ask your manager or an owner to "
            "switch it on for you.",
        )


async def _mine(db: AsyncSession, principal: Principal, hid: str) -> FileHandoff:
    """An upload of mine (an owner or admin may act on anyone's)."""
    h = await db.get(FileHandoff, hid)
    if (
        h is None
        or h.workspace_id != principal.workspace_id
        or (h.uploader_user_id != principal.user.id and not rules.everywhere(principal))
    ):
        raise api_error(status.HTTP_404_NOT_FOUND, "handoff_not_found", "That upload is not here.")
    return h


async def _tell(db: AsyncSession, principal: Principal, hs: list[FileHandoff]) -> None:
    """The target company's heads hear what came in (one notice per company)."""
    by_company: dict[str, list[FileHandoff]] = {}
    for h in hs:
        if h.target_branch_id:
            by_company.setdefault(h.target_branch_id, []).append(h)
    who = principal.user.name
    for bid, items in by_company.items():
        people = [u for u in await rules.recipients(db, principal.workspace_id, bid) if u]
        # P159: and the people its heads (or an owner / admin) chose to review its files.
        people += await reviewers.of_company(db, principal.workspace_id, bid)
        people = [u for u in dict.fromkeys(people) if u != principal.user.id]
        for h in items:
            h.notified = sorted(set(h.notified or []) | set(people))
            flag_modified(h, "notified")
        await db.commit()
        if not people:
            continue
        b = await db.get(Branch, bid)
        company = b.name if b else ""
        names = ", ".join(h.title or h.file_name for h in items[:5])
        more = f" (+{len(items) - 5})" if len(items) > 5 else ""
        n = len(items)
        await notices.tell(
            db,
            principal.workspace_id,
            people,
            title=Msg("Files uploaded for {company}", company=company),
            body=Msg(
                "{name} uploaded {n} file(s) for {company}: {files}",
                name=who,
                n=n,
                company=company,
                files=names + more,
            ),
            path="/handoffs?tab=received",
            subject=f"Files uploaded for {company} / Fail dimuat naik untuk {company}",
            en=[
                f"{who} uploaded {n} file(s) for {company}: {names}{more}.",
                "They check each file before it joins your company's Library.",
            ],
            ms=[
                f"{who} telah memuat naik {n} fail untuk {company}: {names}{more}.",
                "Mereka menyemak setiap fail sebelum ia masuk ke Pustaka syarikat anda.",
            ],
            dedupe=f"handoff:{items[0].id}",
            actor=principal.actor,
        )


@router.get("/handoffs/targets")
async def targets(
    principal: Principal = Depends(require("read")), db: AsyncSession = Depends(get_db)
) -> TargetsOut:
    """The companies this person may upload for (none unless they may)."""
    gets = rules.receives(principal) or bool(
        await reviewers.companies_of(db, principal.workspace_id, principal.user.id)
    )
    if not await rules.may_upload(db, principal):
        return TargetsOut(allowed=False, companies=[], receives=gets)
    rows = (
        await db.execute(
            select(Branch.id, Branch.name)
            .where(Branch.workspace_id == principal.workspace_id)
            .order_by(Branch.name)
        )
    ).all()
    return TargetsOut(
        allowed=True, companies=[CompanyRef(id=i, name=n) for i, n in rows], receives=gets
    )


@router.post("/handoffs", status_code=status.HTTP_201_CREATED)
async def upload(
    request: Request,
    name: str = Query(min_length=1, max_length=200),
    companies: str = Query(min_length=1, max_length=2000),
    title: str = Query(default="", max_length=200),
    task_id: str | None = Query(default=None, max_length=40),
    principal: Principal = Depends(require("work.write")),
    db: AsyncSession = Depends(get_db),
) -> list[HandoffOut]:
    """One file (the request body) for each company in `companies` (comma separated). An empty
    `title` lets the AI describe it when the file is read."""
    await _allowed(db, principal)
    ids = list(dict.fromkeys(c.strip() for c in companies.split(",") if c.strip()))
    if not ids or len(ids) > rules.MAX_TARGETS:
        raise api_error(
            status.HTTP_422_UNPROCESSABLE_CONTENT,
            "bad_companies",
            "Pick 1 to {n} companies for each file.",
            n=rules.MAX_TARGETS,
        )
    for bid in ids:
        await _company(db, principal, bid)
    task = await check_task(db, principal, task_id)
    # P156: the person's own upload limit (documents/limits.py), refused as soon as it is passed.
    data = await upload_limit.read_capped(request, await limits.upload_limit_bytes(db, principal))
    if not data:
        raise api_error(status.HTTP_400_BAD_REQUEST, "empty_file", "That file is empty.")
    mime = request.headers.get("x-file-type", "")[:120]
    typed = " ".join(title.split())[:200]
    made: list[FileHandoff] = []
    for bid in ids:
        f = await service.create_file(
            db,
            workspace_id=principal.workspace_id,
            name=name,
            data=bytes(data),
            created_by=principal.actor,
            mime=mime,
            branch_id=bid,
        )
        f.owner_user_id = None  # company work of the target, never the uploader's desk
        if typed:
            f.title = typed
        h = FileHandoff(
            workspace_id=principal.workspace_id,
            file_id=f.id,
            file_name=f.name,
            uploader_user_id=principal.user.id,
            target_branch_id=bid,
            task_id=task.id if task else None,
            title=typed,
            status="pending",
            notified=[],
            seen_by=[],
        )
        db.add(h)
        await db.flush()
        await audit.record(
            db,
            principal.workspace_id,
            principal.actor,
            "file.handoff_uploaded",
            target=h.id,
            after={
                "file_id": f.id,
                "name": f.name,
                "size": f.size,
                "company_id": bid,
                "task_id": h.task_id,
            },
        )
        made.append(h)
    await db.commit()
    for h in made:
        await start_reading(h.file_id or "")
    await _tell(db, principal, made)
    for h in made:
        await db.refresh(h)
    return await _outs(db, principal, made)


@router.get("/handoffs/mine")
async def mine(
    principal: Principal = Depends(require("read")), db: AsyncSession = Depends(get_db)
) -> MineOut:
    rows = list(
        (
            await db.scalars(
                select(FileHandoff)
                .where(
                    FileHandoff.workspace_id == principal.workspace_id,
                    FileHandoff.uploader_user_id == principal.user.id,
                )
                .order_by(FileHandoff.created_at.desc())
                .limit(500)
            )
        ).all()
    )
    pending = [h for h in rows if h.status == "pending"]
    done = [h for h in rows if h.status == "approved"][:200]
    return MineOut(
        pending=await _outs(db, principal, pending),
        # Approved: only the line (name, company, when); the file is the company's now.
        approved=await _outs(db, principal, done, details=False),
    )


@router.patch("/handoffs/{hid}")
async def edit(
    hid: str,
    body: HandoffPatch,
    principal: Principal = Depends(require("work.write")),
    db: AsyncSession = Depends(get_db),
) -> HandoffOut:
    h = await _mine(db, principal, hid)
    if h.status != "pending":
        raise api_error(
            status.HTTP_409_CONFLICT, "handoff_done", "This file was already handed over."
        )
    f = await rules.file_of(db, h)
    before = {"title": h.title, "company_id": h.target_branch_id}
    moved = False
    if body.title is not None:
        h.title = " ".join(body.title.split())[:200]
        if f is not None and h.title:
            f.title = h.title
    if body.company_id is not None and body.company_id != h.target_branch_id:
        await _allowed(db, principal)
        await _company(db, principal, body.company_id)
        h.target_branch_id = body.company_id
        if f is not None:
            f.branch_id, f.department_id = body.company_id, None
        h.notified, h.seen_by = [], []
        moved = True
    await audit.record(
        db,
        principal.workspace_id,
        principal.actor,
        "file.handoff_changed",
        target=h.id,
        before=before,
        after={"title": h.title, "company_id": h.target_branch_id},
    )
    await db.commit()
    if moved:
        await _tell(db, principal, [h])
    await db.refresh(h)
    return (await _outs(db, principal, [h]))[0]


@router.post("/handoffs/{hid}/approve")
async def approve(
    hid: str,
    principal: Principal = Depends(require("work.write")),
    db: AsyncSession = Depends(get_db),
) -> HandoffOut:
    """Checked: the file joins the target company's Library and leaves the uploader's view."""
    h = await _mine(db, principal, hid)
    if h.status == "approved":
        return (await _outs(db, principal, [h], details=False))[0]
    f = await rules.file_of(db, h)
    if f is None:
        raise api_error(status.HTTP_404_NOT_FOUND, "file_not_found", "That file is not here.")
    from ...intake.sort import sensitive_words

    if h.title:
        f.title = h.title
    f.library = True
    # P36: confidential by its name or kind (pay, personnel, contracts): restricted to its
    # department's agents and the managers until someone opens it up.
    f.restricted = sensitive_words(f.kind, f.name, f.folder, f.title)
    h.status, h.approved_at = "approved", datetime.now(UTC)
    await audit.record(
        db,
        principal.workspace_id,
        principal.actor,
        "file.handoff_approved",
        target=h.id,
        after={"file_id": f.id, "company_id": h.target_branch_id, "restricted": f.restricted},
    )
    await db.commit()
    if f.status == "ready":
        from .library import start_index

        await start_index("file", f.id)  # a file still being read is indexed when it is read
    await db.refresh(h)
    return (await _outs(db, principal, [h], details=False))[0]


@router.delete("/handoffs/{hid}", status_code=status.HTTP_204_NO_CONTENT)
async def take_back(
    hid: str,
    principal: Principal = Depends(require("work.write")),
    db: AsyncSession = Depends(get_db),
) -> Response:
    """Uploaded by mistake: the file is removed (waiting ones only)."""
    h = await _mine(db, principal, hid)
    if h.status != "pending":
        raise api_error(
            status.HTTP_409_CONFLICT, "handoff_done", "This file was already handed over."
        )
    f = await rules.file_of(db, h)
    await audit.record(
        db,
        principal.workspace_id,
        principal.actor,
        "file.handoff_withdrawn",
        target=h.id,
        before={"file_id": h.file_id, "name": h.file_name, "company_id": h.target_branch_id},
    )
    if f is not None:
        from ...documents import storage
        from ...knowledge import indexer

        await indexer.remove(db, "file", f.id)
        await storage.forget(db, f)
        await db.delete(f)
    await db.delete(h)
    await db.commit()
    return Response(status_code=status.HTTP_204_NO_CONTENT)


@router.get("/handoffs/incoming")
async def incoming(
    principal: Principal = Depends(require("read")), db: AsyncSession = Depends(get_db)
) -> list[HandoffOut]:
    """What came in for the companies this person answers for (heads of its departments, its
    branch managers, its reviewers (P159), whoever was told; workspace roles every company).
    Opening it marks them seen for this person."""
    rows = list(
        (
            await db.scalars(
                select(FileHandoff)
                .where(await _incoming_where(db, principal))
                .order_by(FileHandoff.created_at.desc())
                .limit(300)
            )
        ).all()
    )
    out = await _outs(db, principal, rows)
    reviewed = set(await reviewers.companies_of(db, principal.workspace_id, principal.user.id))
    changed = False
    for h in rows:
        if principal.user.id not in (h.seen_by or []) and (
            principal.user.id in (h.notified or []) or h.target_branch_id in reviewed
        ):
            h.seen_by = [*(h.seen_by or []), principal.user.id]
            flag_modified(h, "seen_by")
            changed = True
    if changed:
        await db.commit()
    return out


@router.get("/handoffs/{hid}/file")
async def file(
    hid: str,
    principal: Principal = Depends(require("read")),
    db: AsyncSession = Depends(get_db),
) -> Response:
    """The file: its uploader while it waits for their check; the people it came in for."""
    h = await db.get(FileHandoff, hid)
    ok = h is not None and h.workspace_id == principal.workspace_id
    if ok and h is not None:
        mine_waiting = h.uploader_user_id == principal.user.id and h.status == "pending"
        theirs = (
            await db.scalar(
                select(FileHandoff.id).where(
                    and_(FileHandoff.id == h.id, await _incoming_where(db, principal))
                )
            )
        ) is not None
        ok = mine_waiting or theirs
    f = await rules.file_of(db, h) if ok and h is not None else None
    if f is None:
        raise api_error(status.HTTP_404_NOT_FOUND, "handoff_not_found", "That upload is not here.")
    if f.quarantined and not rules.everywhere(principal):
        raise api_error(
            status.HTTP_403_FORBIDDEN,
            "held_back",
            "This file is held back for review. A manager can open it.",
        )
    from ...documents import storage

    data = await storage.read_id(db, f.id)
    inline = f.mime in INLINE_SAFE
    disp = "inline" if inline else "attachment"
    return Response(
        content=data,
        media_type=f.mime if inline else "application/octet-stream",
        headers={
            "Content-Disposition": f"{disp}; filename*=UTF-8''{quote(f.name)}",
            "X-Content-Type-Options": "nosniff",
            "Content-Security-Policy": "sandbox; default-src 'none'",
            "Cache-Control": "private, no-store",
        },
    )


# ---------------------------------------------------------------- P159 reviewers


async def _incoming_where(db: AsyncSession, principal: Principal) -> Any:
    """rules.incoming_where, plus the companies this person reviews files for."""
    base = rules.incoming_where(principal)
    mine = await reviewers.companies_of(db, principal.workspace_id, principal.user.id)
    if not mine:
        return base
    return or_(
        base,
        and_(
            FileHandoff.workspace_id == principal.workspace_id,
            FileHandoff.target_branch_id.in_(mine),
        ),
    )


class PersonRef(BaseModel):
    user_id: str
    name: str
    email: str


class ReviewersOut(BaseModel):
    company_id: str
    company_name: str
    reviewers: list[PersonRef]
    told: list[PersonRef]  # told anyway: its heads (else branch managers, else owners/admins)
    may_edit: bool
    members: list[PersonRef]  # who may be picked: the company's active members


class ReviewersIn(BaseModel):
    user_ids: list[str] = Field(default_factory=list, max_length=reviewers.MAX_REVIEWERS)


async def _held(request: Request, db: AsyncSession, principal: Principal) -> JSONResponse:
    """IT support's change waits for an owner or global admin (org/held.py), as the admin
    areas' changes do: approving runs this same call again with the approver's sign-in."""
    from ...i18n import current_lang
    from ...org import held

    try:
        row = await held.hold(
            db,
            principal,
            request.method,
            request.url.path,
            request.url.query,
            request.headers.get("content-type", ""),
            await request.body(),
        )
        await db.commit()
    except held.HoldError as e:
        await db.rollback()
        raise api_error(e.status, e.code, e.message, **e.vars) from e
    summary = held.dec(row.summary)
    await held.tell(
        db,
        row,
        await held.approvers(db, row.workspace_id, principal.user.id),
        Msg("IT support asks: {title}", title=row.title[:100]),
        Msg(
            "{name} asked. Open Approvals to approve or decline it.",
            name=principal.user.name or principal.user.email,
        ),
    )
    text = summary.render(current_lang()) if isinstance(summary, Msg) else str(summary)
    return JSONResponse(
        status_code=status.HTTP_202_ACCEPTED,
        content={
            "held": True,
            "request_id": row.id,
            "summary": text,
            "code": "held_for_approval",
            "message": Msg("Sent to the admins for approval: {summary}", summary=text).render(
                current_lang()
            ),
        },
    )


async def _reviewers_out(db: AsyncSession, principal: Principal, b: Branch) -> ReviewersOut:
    ws = principal.workspace_id
    chosen = set(await reviewers.of_company(db, ws, b.id))
    members = await reviewers.company_members(db, ws, b.id)
    told_ids = set(await rules.recipients(db, ws, b.id))
    told_rows = await reviewers.company_members(db, ws, b.id, sorted(told_ids))
    if len(told_rows) < len(told_ids):  # owners / admins, told when the company has no heads
        names = await rules.names(db, told_ids)
        have = {i for i, _, _ in told_rows}
        told_rows += [(i, names.get(i, ""), "") for i in sorted(told_ids - have)]

    def ref(row: tuple[str, str, str]) -> PersonRef:
        return PersonRef(user_id=row[0], name=row[1], email=row[2])

    return ReviewersOut(
        company_id=b.id,
        company_name=b.name,
        reviewers=[ref(r) for r in members if r[0] in chosen],
        told=[ref(r) for r in told_rows],
        may_edit=True,
        members=[ref(r) for r in members],
    )


def _not_yours() -> Exception:
    return api_error(
        status.HTTP_403_FORBIDDEN,
        "cannot_choose_reviewers",
        "Only this company's heads of department, its managers, owners and global admins "
        "choose who reviews its files.",
    )


@router.get("/handoffs/reviewers/{branch_id}")
async def company_reviewers(
    branch_id: str,
    principal: Principal = Depends(require("read")),
    db: AsyncSession = Depends(get_db),
) -> ReviewersOut:
    """Who reviews the files other companies upload for this company, who is told anyway,
    and who may be picked (its members)."""
    b = await _company(db, principal, branch_id)
    if not await reviewers.may_choose(db, principal, b.id):
        raise _not_yours()
    return await _reviewers_out(db, principal, b)


@router.put("/handoffs/reviewers/{branch_id}")
async def set_company_reviewers(
    branch_id: str,
    body: ReviewersIn,
    request: Request,
    principal: Principal = Depends(require("work.write")),
    db: AsyncSession = Depends(get_db),
) -> Any:
    """The whole list of a company's reviewers (people who work in it)."""
    b = await _company(db, principal, branch_id)
    if not await reviewers.may_choose(db, principal, b.id):
        raise _not_yours()
    ws = principal.workspace_id
    want = list(dict.fromkeys(i for i in body.user_ids if i))
    found = {i for i, _, _ in await reviewers.company_members(db, ws, b.id, want)}
    if len(found) < len(want):
        raise api_error(
            status.HTTP_422_UNPROCESSABLE_CONTENT,
            "not_in_company",
            "Pick people who work in {company}.",
            company=b.name,
        )
    if principal.role == HELD_ROLE:
        return await _held(request, db, principal)
    every = await reviewers.load(db, ws, lock=True)
    before = every.get(b.id, [])
    every[b.id] = want
    await reviewers.save(db, ws, every)
    await audit.record(
        db,
        ws,
        principal.actor,
        "handoff.reviewers_changed",
        target=b.id,
        before={"user_ids": before},
        after={"user_ids": want},
    )
    await db.commit()
    return await _reviewers_out(db, principal, b)


class MemberReviewOut(BaseModel):
    user_id: str
    branch_ids: list[str]  # the companies they review files for
    companies: list[CompanyRef]  # the companies they work in (what may be picked)


class MemberReviewIn(BaseModel):
    branch_ids: list[str] = Field(default_factory=list, max_length=200)


async def _member_companies(
    db: AsyncSession, principal: Principal, user_id: str
) -> list[CompanyRef]:
    """The companies a member works in that this person manages members of."""
    from ...models import MembershipBranch

    m = await db.get(Membership, (principal.workspace_id, user_id))
    if m is None:
        raise api_error(status.HTTP_404_NOT_FOUND, "member_not_found", "No such member.")
    ids = {m.branch_id} | set(
        (
            await db.scalars(
                select(MembershipBranch.branch_id).where(
                    MembershipBranch.workspace_id == principal.workspace_id,
                    MembershipBranch.user_id == user_id,
                )
            )
        ).all()
    )
    sc = principal.scope
    ids = {i for i in ids if i and (sc.everything or sc.in_branch(i))}
    if not ids:
        return []
    rows = (
        await db.execute(
            select(Branch.id, Branch.name)
            .where(Branch.workspace_id == principal.workspace_id, Branch.id.in_(sorted(ids)))
            .order_by(Branch.name)
        )
    ).all()
    return [CompanyRef(id=i, name=n) for i, n in rows]


@router.get("/members/{user_id}/handoff-review")
async def member_review(
    user_id: str,
    principal: Principal = Depends(require("members.manage")),
    db: AsyncSession = Depends(get_db),
) -> MemberReviewOut:
    """The companies this member reviews files for (of the ones this person manages)."""
    companies = await _member_companies(db, principal, user_id)
    mine = set(await reviewers.companies_of(db, principal.workspace_id, user_id))
    return MemberReviewOut(
        user_id=user_id,
        branch_ids=[c.id for c in companies if c.id in mine],
        companies=companies,
    )


@router.put("/members/{user_id}/handoff-review")
async def set_member_review(
    user_id: str,
    body: MemberReviewIn,
    principal: Principal = Depends(require("members.manage")),
    db: AsyncSession = Depends(get_db),
) -> MemberReviewOut:
    """The companies (of the ones they work in) this member reviews files for. IT support's
    change is held by api/held_guard.py (it is under /api/members)."""
    companies = await _member_companies(db, principal, user_id)
    allowed = {c.id for c in companies}
    want = {i for i in body.branch_ids if i}
    if want - allowed:
        raise api_error(
            status.HTTP_422_UNPROCESSABLE_CONTENT,
            "not_their_company",
            "Pick companies this member works in.",
        )
    ws = principal.workspace_id
    every = await reviewers.load(db, ws, lock=True)
    before = sorted(b for b, ids in every.items() if user_id in ids and b in allowed)
    for bid in allowed:
        ids = [i for i in every.get(bid, []) if i != user_id]
        if bid in want:
            if len(ids) >= reviewers.MAX_REVIEWERS:
                raise api_error(
                    status.HTTP_422_UNPROCESSABLE_CONTENT,
                    "too_many_reviewers",
                    "A company can have up to {n} reviewers.",
                    n=reviewers.MAX_REVIEWERS,
                )
            ids.append(user_id)
        every[bid] = ids
    await reviewers.save(db, ws, every)
    await audit.record(
        db,
        ws,
        principal.actor,
        "handoff.reviewer_companies_changed",
        target=user_id,
        before={"branch_ids": before},
        after={"branch_ids": sorted(want)},
    )
    await db.commit()
    return MemberReviewOut(
        user_id=user_id,
        branch_ids=[c.id for c in companies if c.id in want],
        companies=companies,
    )

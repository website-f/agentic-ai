"""P170: one member's pay (salary, allowances, bonuses, deductions) on their own page.

Fitri (2 Dec 2026): "in Members and organization (Prima side), add a file uploader button:
upload a file, or ask AI to search the Library; the file must be fully flexible (any format, any
sheet/tab is read); its purpose is to add more tabs/sections in each user's profile page for
their salary (can be manually edited), their bonuses and all."

- GET    /api/members/{id}/pay                      their pay lines, whether the reader may change
                                                     them, and the last changes (audit log)
- POST   /api/members/{id}/pay/items                add one line (typed in)
- POST   /api/members/{id}/pay/items/bulk           add the lines ticked on an import preview
- PATCH  /api/members/{id}/pay/items/{item_id}      change one line
- DELETE /api/members/{id}/pay/items/{item_id}      remove one line
- POST   /api/members/pay/import/preview?user_id=   read a file (the body, ?name=) or a Library
                                                     file (?file_id=) and PROPOSE their lines
                                                     (pay/importer.py). Saves nothing. One fixed
                                                     path: the file comes as raw bytes, which
                                                     only listed paths may (api/main.py).
- GET    /api/members/{id}/pay/library?q=           Library files that may hold their pay: the
                                                     Library search (keywords and meaning) with
                                                     the files that name them first

Who: the person themself reads their own pay. Everyone else needs members.manage (owners,
global admins, IT support, management and HR, as the owner set Roles and access) and the
person in their scope; an owner's pay only another owner. Never a peer, a team head or the
person's manager by that alone. Changing needs the same and never one's own pay. IT support's
changes wait for approval like every other member change (org/held.py); the preview, which
saves nothing, is not held. Every change is in the audit log (member.pay.*).
"""

import asyncio
import re
from datetime import date, datetime
from decimal import Decimal
from typing import Any, Literal

from fastapi import APIRouter, Depends, Query, Request, Response, status
from pydantic import BaseModel, Field
from sqlalchemy import func, or_, select
from sqlalchemy.ext.asyncio import AsyncSession

from ...core.db import get_db
from ...core.security import acting_for, can
from ...documents import limits
from ...documents import storage as file_storage
from ...knowledge import search as library
from ...models import AuditLog, DocFile, Membership, User
from ...pay import importer
from ...pay.models import MemberPayItem
from ...services import audit
from .. import upload_limit
from ..deps import Principal, api_error, current_principal
from .members import _member_in_scope, _membership

router = APIRouter(prefix="/api/members", tags=["member pay"])

Kind = Literal["basic", "allowance", "bonus", "deduction", "other"]
Period = Literal["monthly", "once", "yearly"]
Source = Literal["manual", "file", "library"]
MAX_AMOUNT = Decimal("99999999999.99")
PAY_ACTIONS = "member.pay."
PREVIEW_MAX = 30 * 1024 * 1024  # a pay file larger than this is not a pay file
UPLOAD_PATH = "/api/members/pay/import/preview"


class PayItemIn(BaseModel):
    kind: Kind
    label: str = Field(min_length=1, max_length=120)
    amount: Decimal = Field(ge=0, le=MAX_AMOUNT, decimal_places=2)
    currency: str = Field(default="MYR", pattern=r"^[A-Z]{3}$")
    effective_on: date | None = None
    period: Period = "monthly"
    note: str = Field(default="", max_length=1000)


class PayItemPatch(BaseModel):
    kind: Kind | None = None
    label: str | None = Field(default=None, min_length=1, max_length=120)
    amount: Decimal | None = Field(default=None, ge=0, le=MAX_AMOUNT, decimal_places=2)
    currency: str | None = Field(default=None, pattern=r"^[A-Z]{3}$")
    effective_on: date | None = None
    period: Period | None = None
    note: str | None = Field(default=None, max_length=1000)


class PayBulkIn(BaseModel):
    items: list[PayItemIn] = Field(min_length=1, max_length=importer.MAX_ITEMS)
    source: Source = "file"
    source_name: str = Field(default="", max_length=200)
    source_file_id: str | None = Field(default=None, max_length=40)


class PayItemOut(BaseModel):
    id: str
    kind: str
    label: str
    amount: float
    currency: str
    effective_on: date | None
    period: str
    note: str
    source: str
    source_name: str
    source_file_id: str | None
    created_by_name: str | None
    updated_by_name: str | None
    created_at: datetime
    updated_at: datetime


class PayChange(BaseModel):
    ts: datetime
    action: str
    who: str | None
    note: str | None


class PayOut(BaseModel):
    user_id: str
    name: str
    can_edit: bool
    locked_reason: str | None = None
    items: list[PayItemOut]
    history: list[PayChange]


class PreviewItem(BaseModel):
    key: str
    kind: str
    label: str
    amount: float
    currency: str = "MYR"
    effective_on: date | None
    period: str
    sheet: str
    row: int | None
    column: str
    matched_by: str
    how: str
    selected: bool


class PreviewOut(BaseModel):
    file_name: str
    source: Source
    source_file_id: str | None
    sheets: list[str]
    matches: list[dict[str, Any]]
    items: list[PreviewItem]
    notes: list[str]
    others: int
    ai_used: bool


class LibraryCandidate(BaseModel):
    id: str
    name: str
    title: str
    mime: str
    updated_at: datetime
    mentions: bool
    excerpt: str
    why: str


class LibraryOut(BaseModel):
    query: str
    files: list[LibraryCandidate]


# ---------------------------------------------------------------- who may


def _is_owner(role: Any) -> bool:
    return str(role) == "owner"


async def _target(db: AsyncSession, principal: Principal, user_id: str) -> Membership:
    """The member whose pay is asked for, when the reader may see it (else 404 or 403)."""
    m = await _membership(db, principal.workspace_id, user_id)
    if m.user_id == principal.user.id:
        return m
    if not _member_in_scope(principal, m):
        raise api_error(status.HTTP_404_NOT_FOUND, "member_not_found", "That member is not here.")
    if not can(principal.role, "members.manage"):
        raise api_error(
            status.HTTP_403_FORBIDDEN,
            "pay_forbidden",
            "Only the person, and people who manage members (owners, admins, management and HR), "
            "see someone's pay.",
        )
    if _is_owner(m.role) and not _is_owner(principal.role):
        raise api_error(
            status.HTTP_403_FORBIDDEN, "pay_owner", "Only an owner sees an owner's pay."
        )
    return m


def _locked(principal: Principal, m: Membership) -> str | None:
    """Why the reader may not change this person's pay (None: they may)."""
    behalf = acting_for()  # P125: an IT support request an owner or admin approves
    if m.user_id == principal.user.id or (behalf is not None and behalf[1] == m.user_id):
        return "Nobody changes their own pay. Ask HR or an admin."
    if not can(principal.role, "members.manage"):
        return "Only people who manage members (owners, admins, management and HR) change pay."
    return None


def _editor(principal: Principal, m: Membership) -> None:
    why = _locked(principal, m)
    if why:
        raise api_error(status.HTTP_403_FORBIDDEN, "pay_locked", why)


# ---------------------------------------------------------------- out


async def _names(db: AsyncSession, ids: set[str]) -> dict[str, str]:
    ids = {i for i in ids if i}
    if not ids:
        return {}
    return dict((await db.execute(select(User.id, User.name).where(User.id.in_(ids)))).all())


def _item_out(x: MemberPayItem, names: dict[str, str]) -> PayItemOut:
    return PayItemOut(
        id=x.id,
        kind=x.kind,
        label=x.label,
        amount=float(x.amount),
        currency=x.currency,
        effective_on=x.effective_on,
        period=x.period,
        note=x.note,
        source=x.source,
        source_name=x.source_name,
        source_file_id=x.source_file_id,
        created_by_name=names.get(x.created_by or ""),
        updated_by_name=names.get(x.updated_by or ""),
        created_at=x.created_at,
        updated_at=x.updated_at,
    )


def _snap(x: MemberPayItem) -> dict[str, Any]:
    """What the audit log keeps of one line."""
    return {
        "id": x.id,
        "kind": x.kind,
        "label": x.label,
        "amount": str(x.amount),
        "currency": x.currency,
        "effective_on": x.effective_on.isoformat() if x.effective_on else None,
        "period": x.period,
        "note": x.note[:200],
    }


def _line(x: MemberPayItem) -> str:
    return f"{x.label} {x.currency} {x.amount}"


async def _items(db: AsyncSession, ws: str, user_id: str) -> list[MemberPayItem]:
    return list(
        (
            await db.scalars(
                select(MemberPayItem)
                .where(MemberPayItem.workspace_id == ws, MemberPayItem.user_id == user_id)
                .order_by(
                    MemberPayItem.kind,
                    MemberPayItem.effective_on.desc().nulls_last(),
                    MemberPayItem.created_at.desc(),
                )
            )
        ).all()
    )


async def _out(db: AsyncSession, principal: Principal, m: Membership) -> PayOut:
    ws = principal.workspace_id
    rows = await _items(db, ws, m.user_id)
    log = (
        await db.scalars(
            select(AuditLog)
            .where(
                AuditLog.workspace_id == ws,
                AuditLog.target == m.user_id,
                AuditLog.action.startswith(PAY_ACTIONS),
            )
            .order_by(AuditLog.id.desc())
            .limit(30)
        )
    ).all()
    who = {r.actor.removeprefix("user:") for r in log if r.actor.startswith("user:")}
    names = await _names(
        db, {x.created_by or "" for x in rows} | {x.updated_by or "" for x in rows} | who
    )
    locked = _locked(principal, m)
    return PayOut(
        user_id=m.user_id,
        name=m.user.name,
        can_edit=locked is None,
        locked_reason=locked,
        items=[_item_out(x, names) for x in rows],
        history=[
            PayChange(
                ts=r.ts,
                action=r.action.removeprefix(PAY_ACTIONS),
                who=names.get(r.actor.removeprefix("user:")),
                note=r.note,
            )
            for r in log
        ],
    )


# ---------------------------------------------------------------- read, add, change, remove


@router.get("/{user_id}/pay")
async def get_pay(
    user_id: str,
    response: Response,
    principal: Principal = Depends(current_principal),
    db: AsyncSession = Depends(get_db),
) -> PayOut:
    response.headers["Cache-Control"] = "no-store"
    m = await _target(db, principal, user_id)
    return await _out(db, principal, m)


def _new_item(
    principal: Principal,
    user_id: str,
    body: PayItemIn,
    source: str = "manual",
    source_name: str = "",
    source_file_id: str | None = None,
) -> MemberPayItem:
    return MemberPayItem(
        workspace_id=principal.workspace_id,
        user_id=user_id,
        kind=body.kind,
        label=" ".join(body.label.split())[:120],
        amount=body.amount,
        currency=body.currency,
        effective_on=body.effective_on,
        period=body.period,
        note=body.note.strip(),
        source=source,
        source_name=source_name.strip()[:200],
        source_file_id=source_file_id,
        created_by=principal.user.id,
        updated_by=principal.user.id,
    )


@router.post("/{user_id}/pay/items", status_code=status.HTTP_201_CREATED)
async def add_pay_item(
    user_id: str,
    body: PayItemIn,
    principal: Principal = Depends(current_principal),
    db: AsyncSession = Depends(get_db),
) -> PayItemOut:
    m = await _target(db, principal, user_id)
    _editor(principal, m)
    x = _new_item(principal, m.user_id, body)
    db.add(x)
    await db.flush()
    await audit.record(
        db,
        principal.workspace_id,
        principal.actor,
        "member.pay.add",
        target=m.user_id,
        after=_snap(x),
        note=f"Pay line added: {_line(x)}",
    )
    await db.commit()
    await db.refresh(x)
    return _item_out(x, await _names(db, {principal.user.id}))


async def _source_file(db: AsyncSession, principal: Principal, file_id: str) -> DocFile:
    """A Library file the reader sees (a pay file read from the Library)."""
    f = await db.get(DocFile, file_id)
    if (
        f is None
        or f.workspace_id != principal.workspace_id
        or not f.library
        or not await library.readable(db, principal, [f.id])  # P212: shared ones too
    ):
        raise api_error(
            status.HTTP_404_NOT_FOUND, "file_not_found", "That Library file is not here."
        )
    return f


@router.post("/{user_id}/pay/items/bulk", status_code=status.HTTP_201_CREATED)
async def add_pay_items(
    user_id: str,
    body: PayBulkIn,
    principal: Principal = Depends(current_principal),
    db: AsyncSession = Depends(get_db),
) -> PayOut:
    """The lines ticked on an import preview, saved together (only now: the preview saved
    nothing)."""
    m = await _target(db, principal, user_id)
    _editor(principal, m)
    file_id = None
    if body.source == "library":
        if not body.source_file_id:
            raise api_error(
                status.HTTP_422_UNPROCESSABLE_CONTENT,
                "file_needed",
                "Say which Library file the lines came from.",
            )
        file_id = (await _source_file(db, principal, body.source_file_id)).id
    made = [
        _new_item(principal, m.user_id, it, body.source, body.source_name, file_id)
        for it in body.items
    ]
    db.add_all(made)
    await db.flush()
    await audit.record(
        db,
        principal.workspace_id,
        principal.actor,
        "member.pay.import",
        target=m.user_id,
        after={
            "source": body.source,
            "source_name": body.source_name[:200],
            "source_file_id": file_id,
            "items": [_snap(x) for x in made],
        },
        note=f"{len(made)} pay lines added from {body.source_name or body.source}",
    )
    await db.commit()
    return await _out(db, principal, m)


async def _own_item(db: AsyncSession, principal: Principal, m: Membership, item_id: str):
    x = await db.get(MemberPayItem, item_id)
    if x is None or x.workspace_id != principal.workspace_id or x.user_id != m.user_id:
        raise api_error(status.HTTP_404_NOT_FOUND, "pay_item_not_found", "That pay line is gone.")
    return x


@router.patch("/{user_id}/pay/items/{item_id}")
async def change_pay_item(
    user_id: str,
    item_id: str,
    body: PayItemPatch,
    principal: Principal = Depends(current_principal),
    db: AsyncSession = Depends(get_db),
) -> PayItemOut:
    m = await _target(db, principal, user_id)
    _editor(principal, m)
    x = await _own_item(db, principal, m, item_id)
    before = _snap(x)
    sent = body.model_fields_set
    for k in ("kind", "amount", "currency", "period"):
        v = getattr(body, k)
        if k in sent and v is not None:
            setattr(x, k, v)
    if "label" in sent and body.label is not None:
        x.label = " ".join(body.label.split())[:120]
    if "note" in sent and body.note is not None:
        x.note = body.note.strip()
    if "effective_on" in sent:
        x.effective_on = body.effective_on
    after = _snap(x)
    if after != before:
        x.updated_by = principal.user.id
        await audit.record(
            db,
            principal.workspace_id,
            principal.actor,
            "member.pay.edit",
            target=m.user_id,
            before=before,
            after=after,
            note=f"Pay line changed: {_line(x)}",
        )
        await db.commit()
        await db.refresh(x)
    return _item_out(x, await _names(db, {x.created_by or "", x.updated_by or ""}))


@router.delete("/{user_id}/pay/items/{item_id}", status_code=status.HTTP_204_NO_CONTENT)
async def remove_pay_item(
    user_id: str,
    item_id: str,
    principal: Principal = Depends(current_principal),
    db: AsyncSession = Depends(get_db),
) -> Response:
    m = await _target(db, principal, user_id)
    _editor(principal, m)
    x = await _own_item(db, principal, m, item_id)
    await audit.record(
        db,
        principal.workspace_id,
        principal.actor,
        "member.pay.delete",
        target=m.user_id,
        before=_snap(x),
        note=f"Pay line removed: {_line(x)}",
    )
    await db.delete(x)
    await db.commit()
    return Response(status_code=status.HTTP_204_NO_CONTENT)


# ---------------------------------------------------------------- from a file


def _person(m: Membership, staff_no: str) -> importer.Person:
    emails = tuple(e.strip().lower() for e in (m.user.email, m.work_email) if e and e.strip())
    return importer.Person(name=m.user.name, emails=emails, staff_no=staff_no.strip())


def _preview_out(
    res: importer.Result, file_name: str, source: Source, file_id: str | None
) -> PreviewOut:
    return PreviewOut(
        file_name=file_name,
        source=source,
        source_file_id=file_id,
        sheets=res.sheets[:60],
        matches=res.matches[:60],
        items=[
            PreviewItem(
                key=f"{i}",
                kind=x.kind or "other",
                label=x.label,
                amount=float(x.amount),
                effective_on=x.effective_on,
                period=x.period,
                sheet=x.sheet,
                row=x.row,
                column=x.column,
                matched_by=x.matched_by,
                how=x.how,
                selected=x.selected,
            )
            for i, x in enumerate(res.items)
        ],
        notes=res.notes,
        others=res.others,
        ai_used=res.ai_used,
    )


@router.post("/pay/import/preview")
async def preview_pay_import(
    request: Request,
    user_id: str = Query(min_length=1, max_length=40),
    name: str = Query(default="", max_length=200),
    file_id: str | None = Query(default=None, max_length=40),
    staff_no: str = Query(default="", max_length=40),
    principal: Principal = Depends(current_principal),
    db: AsyncSession = Depends(get_db),
) -> PreviewOut:
    """Their lines in a file, proposed (nothing is saved): the file in the body (?name=), or a
    Library file (?file_id=). Every sheet and table is read; see pay/importer.py."""
    m = await _target(db, principal, user_id)
    _editor(principal, m)
    person = _person(m, staff_no)
    src_id: str | None = None
    if file_id:
        f = await _source_file(db, principal, file_id)
        file_name, source, src_id = f.name, "library", f.id
        try:
            data = await file_storage.read(db, f)
        except Exception:  # the bytes are away (storage down): the text read on upload
            data = b""
        if data:
            tables, note = await asyncio.to_thread(importer.read_tables, data, f.name, f.mime)
        else:
            text = await db.scalar(select(DocFile.text).where(DocFile.id == f.id))
            tables, note = importer.tables_from_text(text or "", f.name), ""
    else:
        if not name.strip():
            raise api_error(
                status.HTTP_422_UNPROCESSABLE_CONTENT, "name_needed", "Give the file's name."
            )
        cap = min(PREVIEW_MAX, await limits.upload_limit_bytes(db, principal))
        data = bytes(await upload_limit.read_capped(request, cap))
        if not data:
            raise api_error(status.HTTP_400_BAD_REQUEST, "empty_file", "That file is empty.")
        mime = request.headers.get("x-file-type", "")[:120]
        file_name, source = name.strip(), "file"
        tables, note = await asyncio.to_thread(importer.read_tables, data, file_name, mime)
    res = importer.find(tables, person, file_name)
    if note:
        res.notes.insert(0, note)
    if not tables:
        res.notes.append("No table or text could be read from this file.")
    elif not res.matches:
        res.notes.append(
            f"{m.user.name} was not found in this file (by name, email or staff number)."
        )
    await importer.settle_unknown(db, principal.workspace_id, res)
    return _preview_out(res, file_name, source, src_id)


# ---------------------------------------------------------------- find it in the Library

PAY_WORDS = "salary gaji bonus elaun allowance payroll payslip slip gaji potongan"


def _excerpt(text: str, words: list[str], limit: int = 220) -> str:
    low = text.lower()
    at = min((i for w in words if w and (i := low.find(w)) >= 0), default=0)
    start = max(0, at - 60)
    s = " ".join(text[start : start + limit].split())
    return ("…" if start else "") + s


@router.get("/{user_id}/pay/library")
async def find_pay_in_library(
    user_id: str,
    q: str = Query(default="", max_length=200),
    principal: Principal = Depends(current_principal),
    db: AsyncSession = Depends(get_db),
) -> LibraryOut:
    """Library files that may hold their pay, to pick one and read it (the preview): the
    Library search, by keywords and by meaning, for their name with pay words (or what was
    typed), with the files that name them listed first. Only files the reader sees."""
    m = await _target(db, principal, user_id)
    _editor(principal, m)
    reader = library.for_person(principal)
    name = m.user.name.strip()
    query = " ".join(f"{name} {q.strip() or PAY_WORDS}".split())[:300]
    hits = await library.search(db, reader, query, limit=20, kinds=("file",))
    found: dict[str, str] = {}
    for h in hits:
        found.setdefault(h.source_id, h.text)
    # Files whose text names them (email or name), found in the database itself.
    needles = [e for e in (m.user.email.lower(), (m.work_email or "").lower()) if e]
    if len(name) >= 4:
        needles.append(name.lower())
    named: set[str] = set()
    if needles:
        conds = [func.strpos(func.lower(DocFile.text), n) > 0 for n in needles]
        named = set(
            (
                await db.scalars(
                    select(DocFile.id)
                    .where(
                        DocFile.workspace_id == principal.workspace_id,
                        DocFile.library.is_(True),
                        DocFile.quarantined.is_(False),
                        or_(*conds),
                    )
                    .order_by(DocFile.updated_at.desc())
                    .limit(40)
                )
            ).all()
        )
    ids = list(dict.fromkeys([*named, *found]))
    if not ids:
        return LibraryOut(query=query, files=[])
    files = (await db.scalars(select(DocFile).where(DocFile.id.in_(ids)))).all()
    readable = await library.readable(db, principal, ids)
    pay_rx = re.compile(r"gaji|salary|payroll|payslip|bonus|elaun|allowance|pay", re.I)
    words = [w.lower() for w in query.split()]
    out: list[LibraryCandidate] = []
    for f in files:
        if not f.library or f.quarantined or f.id not in readable:
            continue
        mentions = f.id in named
        title = f.title or f.name
        why = (
            "Names them"
            if mentions
            else "Looks like a pay file"
            if pay_rx.search(f"{f.name} {title}")
            else "Close to the search"
        )
        out.append(
            LibraryCandidate(
                id=f.id,
                name=f.name,
                title=title,
                mime=f.mime,
                updated_at=f.updated_at,
                mentions=mentions,
                excerpt=_excerpt(found.get(f.id, f.summary or ""), words),
                why=why,
            )
        )
    order = {i: n for n, i in enumerate(ids)}
    out.sort(
        key=lambda c: (
            not c.mentions,
            not bool(pay_rx.search(f"{c.name} {c.title}")),
            order.get(c.id, 99),
        )
    )
    return LibraryOut(query=query, files=out[:20])

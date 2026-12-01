"""P156: upload size limits (documents/limits.py).

- GET /api/settings/upload-limits          the default and everyone with their own limit
                                           (storage.manage or members.manage)
- PUT /api/settings/upload-limits          the default for everyone (storage.manage: owners,
                                           global admins, IT support, whose change is held)
- PUT /api/members/{user_id}/upload-limit  one person's own limit; null = back to the default
                                           (members.manage; never their own unless an owner;
                                           an owner's only by an owner)

Every change is in the audit log. The signed-in person's own limit is upload_limit_mb on
/api/auth/me.
"""

from typing import Any

from fastapi import APIRouter, Depends, status
from pydantic import BaseModel, Field
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from ...core import workspace_settings
from ...core.db import get_db
from ...core.security import can
from ...documents import limits
from ...i18n.labels import role_label
from ...models import Membership, User, Workspace
from ...services import audit
from ..deps import Principal, api_error, current_principal, require

router = APIRouter(tags=["upload limits"])


class PersonLimit(BaseModel):
    user_id: str
    name: str
    email: str
    mb: int


class LimitsOut(BaseModel):
    default_mb: int
    people: list[PersonLimit]
    built_in_mb: int = limits.DEFAULT_MB
    min_mb: int = limits.MIN_MB
    max_mb: int = limits.MAX_MB
    can_edit_default: bool = False
    can_edit_people: bool = False


class DefaultIn(BaseModel):
    default_mb: int = Field(ge=limits.MIN_MB, le=limits.MAX_MB)


class PersonIn(BaseModel):
    mb: int | None = Field(default=None, ge=limits.MIN_MB, le=limits.MAX_MB)


class PersonOut(BaseModel):
    user_id: str
    mb: int | None  # their own; None = the default
    effective_mb: int
    default_mb: int


def _reader():
    async def checker(principal: Principal = Depends(current_principal)) -> Principal:
        if not (can(principal.role, "storage.manage") or can(principal.role, "members.manage")):
            raise api_error(
                status.HTTP_403_FORBIDDEN,
                "forbidden",
                "Your role ({role}) cannot do this.",
                role=role_label(principal.role),
            )
        return principal

    return checker


async def _locked_settings(db: AsyncSession, workspace_id: str) -> dict[str, Any]:
    """The settings, the row held until the commit (two admins saving at once both count)."""
    q = (
        select(Workspace.settings)
        .where(Workspace.id == workspace_id)
        .with_for_update(key_share=True)
    )
    return dict(await db.scalar(q) or {})


async def _out(db: AsyncSession, principal: Principal, settings: dict[str, Any]) -> LimitsOut:
    default, people = limits.parse(settings)
    rows: list[PersonLimit] = []
    if people:
        q = (
            select(User.id, User.name, User.email)
            .join(Membership, Membership.user_id == User.id)
            .where(Membership.workspace_id == principal.workspace_id, User.id.in_(list(people)))
        )
        for uid, name, email in (await db.execute(q)).all():
            rows.append(PersonLimit(user_id=uid, name=name, email=email, mb=people[uid]))
    rows.sort(key=lambda r: (r.name or r.email).casefold())
    return LimitsOut(
        default_mb=default,
        people=rows,
        can_edit_default=can(principal.role, "storage.manage"),
        can_edit_people=can(principal.role, "members.manage"),
    )


@router.get("/api/settings/upload-limits")
async def get_limits(
    principal: Principal = Depends(_reader()), db: AsyncSession = Depends(get_db)
) -> LimitsOut:
    return await _out(db, principal, await limits.workspace_settings(db, principal.workspace_id))


@router.put("/api/settings/upload-limits")
async def set_default(
    body: DefaultIn,
    principal: Principal = Depends(require("storage.manage")),
    db: AsyncSession = Depends(get_db),
) -> LimitsOut:
    settings = await _locked_settings(db, principal.workspace_id)
    before, people = limits.parse(settings)
    value = limits.value(body.default_mb, people)
    saved = await workspace_settings.merge(db, principal.workspace_id, {limits.KEY: value})
    await audit.record(
        db,
        principal.workspace_id,
        principal.actor,
        "settings.upload_limit",
        target=principal.workspace_id,
        before={"default_mb": before},
        after={"default_mb": body.default_mb},
    )
    await db.commit()
    return await _out(db, principal, saved)


@router.put("/api/members/{user_id}/upload-limit")
async def set_person(
    user_id: str,
    body: PersonIn,
    principal: Principal = Depends(require("members.manage")),
    db: AsyncSession = Depends(get_db),
) -> PersonOut:
    m = await db.get(Membership, (principal.workspace_id, user_id))
    if m is None:
        raise api_error(status.HTTP_404_NOT_FOUND, "member_not_found", "That member is not here.")
    if user_id == principal.user.id and principal.role != "owner":
        raise api_error(
            status.HTTP_403_FORBIDDEN,
            "self_upload_limit",
            "You cannot change your own upload limit. Ask an owner.",
        )
    if m.role == "owner" and principal.role != "owner":
        raise api_error(
            status.HTTP_403_FORBIDDEN, "owner_only", "Only an owner can change owner access."
        )
    settings = await _locked_settings(db, principal.workspace_id)
    default, people = limits.parse(settings)
    before = people.get(user_id)
    if body.mb is None:
        people.pop(user_id, None)
    else:
        people[user_id] = body.mb
    await workspace_settings.merge(
        db, principal.workspace_id, {limits.KEY: limits.value(default, people)}
    )
    await audit.record(
        db,
        principal.workspace_id,
        principal.actor,
        "member.upload_limit",
        target=user_id,
        before={"mb": before},
        after={"mb": body.mb},
    )
    await db.commit()
    return PersonOut(
        user_id=user_id, mb=body.mb, effective_mb=people.get(user_id, default), default_mb=default
    )

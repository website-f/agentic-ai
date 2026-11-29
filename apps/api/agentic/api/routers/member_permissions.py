"""P150: one member's own office permissions, on top of their role.

Fitri (29 Nov 2026): "each people may have the same role but in each department they will get
different access ... just add their access for this user custom ... For example some users can
see forms & reports in Agentic but some of them don't have access to create a form, so make it
I can give permission as well, not only for Prima, for Agentic as well."

- GET /api/members/{id}/permissions   what their role gives (in this workspace, after the owner's
                                       Roles and access), what was added or taken away for them,
                                       and what they end up with. People who manage members.
- PUT /api/members/{id}/permissions   {grant: [...], revoke: [...]}: the whole change from their
                                       role (send both empty to go back to the role). Owners and
                                       global admins only.

Saved in Membership.permission_overrides; every signed-in request reads it with the session
(api/deps.py: their role is a core/security.MemberRole), so the person's next request, the
office's menu (/api/auth/me) and every route follow it at once. The person's open office is told
("member.access", to them only) so it asks again who they are without a reload.

Never: changing one's own permissions; touching an owner (owners always have everything); the
owner-only powers or "read"; a global admin giving what they do not have themselves.
"""

from typing import Any

from fastapi import APIRouter, Depends, status
from pydantic import BaseModel, Field
from sqlalchemy.ext.asyncio import AsyncSession

from ...core.db import get_db
from ...core.security import (
    GRANTABLE,
    LOCKED,
    OWNER_ONLY,
    acting_for,
    can,
    effective,
    member_effective,
    personal_overrides,
    role_permissions,
)
from ...models import Membership, Workspace
from ...services import audit, events
from ..deps import Principal, api_error, current_principal, is_developer
from .members import _check_can_touch, _member_in_scope, _membership

router = APIRouter(prefix="/api/members", tags=["members"])

# Who sets one person's own permissions: owners (the developer is one) and global admins.
EDITORS = ("owner", "admin")
ACCESS_EVENT = "member.access"


class PermissionsIn(BaseModel):
    grant: list[str] = Field(default_factory=list, max_length=60)
    revoke: list[str] = Field(default_factory=list, max_length=60)


class PermissionsOut(BaseModel):
    user_id: str
    role: str
    owner: bool
    # What their role gives in this workspace (the owner's Roles and access included).
    from_role: list[str]
    # Their own changes, as they apply now (a grant their role already has is not counted).
    grant: list[str]
    revoke: list[str]
    effective: list[str]
    # Whether the reader may change them, why not, and what the reader may give.
    can_edit: bool
    locked_reason: str | None = None
    givable: list[str]
    grantable: list[str]


def _reader(principal: Principal) -> None:
    if principal.role in EDITORS or can(principal.role, "members.manage"):
        return
    raise api_error(
        status.HTTP_403_FORBIDDEN,
        "forbidden",
        "Only owners, admins, management and HR see someone's permissions.",
    )


def _locked(principal: Principal, m: Membership) -> str | None:
    """Why the reader may not change this person's permissions (None: they may)."""
    if principal.role not in EDITORS:
        return "Only an owner or a global admin changes someone's own permissions."
    if m.user_id == principal.user.id:
        return "Nobody changes their own permissions. Ask another owner or admin."
    if m.role == "owner" or is_developer(m.user, m.role):
        return "Owners always have everything."
    if m.role == "admin" and principal.role != "owner":
        return "Only an owner changes a global admin's permissions."
    return None


def _givable(principal: Principal) -> frozenset[str]:
    """What the reader may give someone: everything for an owner, else what they have."""
    if principal.role == "owner":
        return frozenset(GRANTABLE)
    return frozenset(role_permissions(principal.role)) & GRANTABLE


def _out(principal: Principal, m: Membership, ws_settings: dict[str, Any] | None) -> PermissionsOut:
    owner = m.role == "owner"
    base = effective(m.role, ws_settings)
    grant, revoke = personal_overrides(m.permission_overrides)
    locked = _locked(principal, m)
    return PermissionsOut(
        user_id=m.user_id,
        role=m.role,
        owner=owner,
        from_role=sorted(base),
        grant=[] if owner else sorted(grant - base),
        revoke=[] if owner else sorted(revoke & base),
        effective=sorted(member_effective(m.role, ws_settings, m.permission_overrides)),
        can_edit=locked is None,
        locked_reason=locked,
        givable=sorted(_givable(principal)) if locked is None else [],
        grantable=sorted(GRANTABLE),
    )


async def _load(db: AsyncSession, principal: Principal, user_id: str) -> Membership:
    m = await _membership(db, principal.workspace_id, user_id)
    if not _member_in_scope(principal, m):
        raise api_error(status.HTTP_404_NOT_FOUND, "member_not_found", "That member is not here.")
    return m


@router.get("/{user_id}/permissions")
async def get_member_permissions(
    user_id: str,
    principal: Principal = Depends(current_principal),
    db: AsyncSession = Depends(get_db),
) -> PermissionsOut:
    _reader(principal)
    m = await _load(db, principal, user_id)
    ws = await db.get(Workspace, principal.workspace_id)
    return _out(principal, m, ws.settings if ws else None)


def _check(body: PermissionsIn) -> tuple[set[str], set[str]]:
    """Refuse what can never be given or taken (rather than quietly dropping it)."""
    for perm in [*body.grant, *body.revoke]:
        if perm in OWNER_ONLY:
            raise api_error(
                status.HTTP_422_UNPROCESSABLE_CONTENT,
                "owner_only_permission",
                "Only an owner can ever do that ({permission}).",
                permission=perm,
            )
        if perm in LOCKED:
            raise api_error(
                status.HTTP_422_UNPROCESSABLE_CONTENT,
                "locked_permission",
                "Everyone in the workspace can sign in and read. That cannot be taken away.",
            )
        if perm not in GRANTABLE:
            raise api_error(
                status.HTTP_422_UNPROCESSABLE_CONTENT,
                "unknown_permission",
                "There is no permission called {permission}.",
                permission=perm[:60],
            )
    grant, revoke = set(body.grant), set(body.revoke)
    if grant & revoke:
        raise api_error(
            status.HTTP_422_UNPROCESSABLE_CONTENT,
            "grant_and_revoke",
            "A permission cannot be both given and taken away.",
        )
    return grant, revoke


@router.put("/{user_id}/permissions")
async def put_member_permissions(
    user_id: str,
    body: PermissionsIn,
    principal: Principal = Depends(current_principal),
    db: AsyncSession = Depends(get_db),
) -> PermissionsOut:
    if principal.role not in EDITORS:
        raise api_error(
            status.HTTP_403_FORBIDDEN,
            "forbidden",
            "Only an owner or a global admin changes someone's own permissions.",
        )
    grant, revoke = _check(body)
    m = await _load(db, principal, user_id)
    behalf = acting_for()  # P125: an IT support request an owner or admin approves
    if m.user_id == principal.user.id or (behalf is not None and behalf[1] == m.user_id):
        raise api_error(
            status.HTTP_400_BAD_REQUEST,
            "self_change",
            "Nobody changes their own permissions. Ask another owner or admin.",
        )
    if m.role == "owner" or is_developer(m.user, m.role):
        raise api_error(
            status.HTTP_400_BAD_REQUEST, "owner_access", "Owners always have everything."
        )
    _check_can_touch(principal, m.role)
    if m.role == "admin" and principal.role != "owner":
        raise api_error(
            status.HTTP_403_FORBIDDEN,
            "owner_only",
            "Only an owner changes a global admin's permissions.",
        )
    more = grant - _givable(principal)
    if more:
        raise api_error(
            status.HTTP_403_FORBIDDEN,
            "more_access",
            "You can give only what you have yourself ({permission}).",
            permission=sorted(more)[0],
        )
    ws = await db.get(Workspace, principal.workspace_id)
    ws_settings = ws.settings if ws else None
    base = effective(m.role, ws_settings)
    # Kept as the change from their role: a grant their role already has, or a revoke of
    # something their role does not give, changes nothing and is not saved.
    clean = {"grant": sorted(grant - base), "revoke": sorted(revoke & base)}
    before_g, before_r = personal_overrides(m.permission_overrides)
    before = {"grant": sorted(before_g), "revoke": sorted(before_r)}
    new = clean if (clean["grant"] or clean["revoke"]) else None
    if (new or {"grant": [], "revoke": []}) != before:
        m.permission_overrides = new
        bits = [f"+{p}" for p in clean["grant"]] + [f"-{p}" for p in clean["revoke"]]
        await audit.record(
            db,
            principal.workspace_id,
            principal.actor,
            "member.permissions",
            target=user_id,
            before=before,
            after=clean,
            note="Own permissions: " + (" ".join(bits) if bits else "back to their role"),
        )
        await db.commit()
        # P150: their open office asks again who they are (their menu and buttons follow now).
        await events.publish(principal.workspace_id, ACCESS_EVENT, {"user_id": user_id})
    await db.refresh(m)
    return _out(principal, m, ws_settings)

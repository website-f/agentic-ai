"""P159: the people who review files other companies upload for a company (handoff reviewers).

The owner (2 Dec 2026): "Asset Management needs to upload files on behalf of another company,
so that company's HOD will be notified, and their HOD can add members to receive those
notifications to review the uploaded files as well. We global admins also can do this ... maybe
do in each profile user's page."

Kept in the workspace settings (no table): HANDOFF_REVIEWERS = {branch_id: [user ids]}. A
reviewer is told about every file uploaded for that company (with its heads, org/handoffs
.recipients) and may open what came in, exactly as its heads may (the incoming list and the
file; the uploader still checks and hands it over). Only active members who work in that
company count: someone who left it (or the office) stops being told without anyone tidying up.

Who chooses them: the company's heads of department, its branch managers and group HODs (their
own companies), and owners and global admins (any company). IT support asks, and an owner or
global admin approves (org/held.py).
"""

from typing import Any

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from ..core.security import APPROVER_ROLES, COMPANY_ROLES, HELD_ROLE
from ..knowledge import area
from ..models import Membership, User, Workspace
from ..teams.branches import member_in_branches
from . import heads

HANDOFF_REVIEWERS = "handoff_reviewers"
MAX_REVIEWERS = 50


def parse(settings: dict[str, Any] | None) -> dict[str, list[str]]:
    raw = (settings or {}).get(HANDOFF_REVIEWERS)
    if not isinstance(raw, dict):
        return {}
    out: dict[str, list[str]] = {}
    for bid, ids in raw.items():
        if isinstance(bid, str) and isinstance(ids, list):
            clean = [u for u in dict.fromkeys(ids) if isinstance(u, str) and u]
            if clean:
                out[bid] = clean[:MAX_REVIEWERS]
    return out


async def load(db: AsyncSession, workspace_id: str, *, lock: bool = False) -> dict[str, list[str]]:
    q = select(Workspace.settings).where(Workspace.id == workspace_id)
    if lock:
        q = q.with_for_update(key_share=True)  # P122: writers wait for each other only
    return parse(await db.scalar(q))


async def save(db: AsyncSession, workspace_id: str, every: dict[str, list[str]]) -> None:
    """Only this key, in one statement (core.workspace_settings.merge); the caller commits."""
    from ..core import workspace_settings

    sync = db.sync_session
    ws = sync.identity_map.get(sync.identity_key(Workspace, workspace_id))
    await workspace_settings.merge(
        db, workspace_id, {HANDOFF_REVIEWERS: {k: v for k, v in every.items() if v}}, ws
    )


async def company_members(
    db: AsyncSession, workspace_id: str, branch_id: str, ids: list[str] | None = None
) -> list[tuple[str, str, str]]:
    """(user id, name, email) of the active members who work in this company (home or
    another), by name; only `ids` when given."""
    q = (
        select(User.id, User.name, User.email)
        .join(Membership, Membership.user_id == User.id)
        .where(
            Membership.workspace_id == workspace_id,
            member_in_branches([branch_id]),
            User.is_active.is_(True),
        )
        .order_by(User.name, User.email)
    )
    if ids is not None:
        if not ids:
            return []
        q = q.where(User.id.in_(ids))
    return [(i, n or "", e or "") for i, n, e in (await db.execute(q.limit(5000))).all()]


async def of_company(db: AsyncSession, workspace_id: str, branch_id: str) -> list[str]:
    """The reviewers of a company who still count (active, working in it)."""
    saved = (await load(db, workspace_id)).get(branch_id) or []
    rows = await company_members(db, workspace_id, branch_id, saved)
    return [i for i, _, _ in rows]


async def companies_of(db: AsyncSession, workspace_id: str, user_id: str) -> list[str]:
    """The companies this person reviews files for (and still works in)."""
    every = await load(db, workspace_id)
    mine = [bid for bid, ids in every.items() if user_id in ids]
    if not mine:
        return []
    m = await db.get(Membership, (workspace_id, user_id))
    if m is None:
        return []
    from ..models import MembershipBranch

    theirs = {m.branch_id} | set(
        (
            await db.scalars(
                select(MembershipBranch.branch_id).where(
                    MembershipBranch.workspace_id == workspace_id,
                    MembershipBranch.user_id == user_id,
                )
            )
        ).all()
    )
    return [b for b in mine if b in theirs]


async def may_choose(db: AsyncSession, principal: Any, branch_id: str) -> bool:
    """Owners and global admins (and IT support, who asks): any company; its branch managers
    and group HODs, a HOD in it and the heads of its departments: their own company."""
    if principal.role in APPROVER_ROLES or principal.role == HELD_ROLE:
        return True
    a = area.of(principal)
    if a is not None:  # P212: the companies their Prima post runs
        return a.all or branch_id in a.companies
    sc = principal.scope
    if principal.role in COMPANY_ROLES or principal.role == "hod":
        if sc.in_branch(branch_id):
            return True
    return principal.user.id in await heads.company_heads(db, principal.workspace_id, branch_id)

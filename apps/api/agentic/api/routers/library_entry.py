"""P170: the "Library entry" of a member's profile (Fitri, 2 Dec 2026: "a Library entry section for
each user's profile: which Library units / areas this person can access").

GET /api/members/{user_id}/library-entry answers what of the Library the member reaches and why:
- every Library unit of the workspace (knowledge/library_units.py): given to them (their Library
  grants, knowledge/grants.py), or opened through their own role and place, and whether the person
  asking may give it;
- the companies: given, or theirs through their role and place;
- whether they read only their own department (library_scope), and their role (a Unit HOD's
  Library is their units only: core/security.UNIT_ROLES).

Changes go through the existing PUT /api/members/{user_id}/library (members.set_library_access):
the same people may change it (whoever manages all members, or the manager they report to; never
themselves) and give only what they open themselves. Nothing here widens anything.
"""

from types import SimpleNamespace

from fastapi import APIRouter, Depends, status
from pydantic import BaseModel
from sqlalchemy import or_, select
from sqlalchemy.ext.asyncio import AsyncSession

from ...core.db import get_db
from ...core.security import UNIT_ROLES, can
from ...i18n import render
from ...i18n.labels import role_label
from ...knowledge import area as library_area
from ...knowledge import grants as library_grants
from ...knowledge import library_units
from ...models import Branch, Membership
from ..deps import Principal, api_error, current_principal
from ..schemas import LibraryGrants
from ..scope import Scope

router = APIRouter(prefix="/api/members", tags=["members"])


class EntryUnit(BaseModel):
    key: str
    label: str
    department_id: str
    department_name: str
    branch_id: str
    branch_name: str
    given: bool  # in their Library grants
    by_role: bool  # opened through their own role and place, grant or not
    can_give: bool  # the person asking may give or take it


class EntryCompany(BaseModel):
    id: str
    name: str
    given: bool
    by_role: bool
    can_give: bool


class LibraryEntryOut(BaseModel):
    user_id: str
    name: str
    role: str
    role_label: str
    unit_hod: bool  # their Library is their units only
    library_scope: str  # company | department
    uploads_for_others: bool
    grants: LibraryGrants | None
    all_units: bool
    all_companies: bool
    units: list[EntryUnit]
    companies: list[EntryCompany]
    can_edit: bool
    can_give_all_companies: bool


def _as_member(m: Membership) -> SimpleNamespace:
    """The member as a signed-in principal would look (role, scope, grants) for the rules."""
    return SimpleNamespace(
        workspace_id=m.workspace_id,
        role=m.role,
        scope=Scope.of_member(m),
        library_grants=library_grants.parse(m.library_grants),
        library_area=library_area.of_member(m),
        user=SimpleNamespace(id=m.user_id),
    )


@router.get("/{user_id}/library-entry")
async def library_entry(
    user_id: str,
    principal: Principal = Depends(current_principal),
    db: AsyncSession = Depends(get_db),
) -> LibraryEntryOut:
    from .members import _member_in_scope, _membership

    m = await _membership(db, principal.workspace_id, user_id)
    if not _member_in_scope(principal, m):
        raise api_error(status.HTTP_404_NOT_FOUND, "member_not_found", "That member is not here.")
    manager = can(principal.role, "team.manage") and m.reports_to_user_id == principal.user.id
    may_manage = can(principal.role, "members.manage") or manager
    if not (may_manage or user_id == principal.user.id):
        raise api_error(
            status.HTTP_403_FORBIDDEN,
            "forbidden",
            "Only owners, admins, management, HR or their own manager see this.",
        )
    can_edit = may_manage and user_id != principal.user.id and m.role != "owner"
    wide = can(principal.role, "members.manage") and principal.scope.everything
    who = _as_member(m)
    g = library_grants.parse(m.library_grants)
    everything = library_area.reads_all(who)
    own = who.library_area

    units: list[EntryUnit] = []
    for u in await library_units.find(db, principal.workspace_id):
        d = u.department
        given = g is not None and (g.all_units or u.key in g.units or g.department(d.id))
        bare = SimpleNamespace(**{**vars(who), "library_grants": None})
        units.append(
            EntryUnit(
                key=u.key,
                label=render(u.label),
                department_id=d.id,
                department_name=d.name,
                branch_id=d.branch_id,
                branch_name=u.branch.name,
                given=bool(given),
                by_role=everything or library_units.may_open(bare, d),
                can_give=can_edit and (wide or library_units.may_open(principal, d)),
            )
        )

    bq = select(Branch).where(Branch.workspace_id == principal.workspace_id)
    mine = library_grants.of(principal)
    if not wide and not (mine is not None and mine.all_companies):
        given_me = sorted(mine.companies) if mine is not None else []
        theirs = sorted((g.companies if g is not None else frozenset()) | set(m.branch_ids))
        bq = bq.where(
            or_(
                principal.scope.branch_col(Branch.id),
                Branch.id.in_(given_me),
                Branch.id.in_(theirs),
            )
        )
    companies: list[EntryCompany] = []
    unit_only = m.role in UNIT_ROLES
    for b in (await db.scalars(bq.order_by(Branch.name))).all():
        companies.append(
            EntryCompany(
                id=b.id,
                name=b.name,
                given=g is not None and g.company(b.id),
                by_role=everything
                or (
                    b.id in own.browses
                    if own is not None
                    else not unit_only and who.scope.in_branch(b.id)
                ),
                can_give=can_edit
                and (
                    wide
                    or principal.scope.in_branch(b.id)
                    or (mine is not None and mine.company(b.id))
                ),
            )
        )
    return LibraryEntryOut(
        user_id=m.user_id,
        name=m.user.name if m.user else "",
        role=m.role,
        role_label=render(role_label(m.role)),
        unit_hod=unit_only,
        library_scope=m.library_scope or "company",
        uploads_for_others=bool(m.uploads_for_others),
        grants=LibraryGrants(**g.shown()) if g is not None else None,
        all_units=bool(g is not None and g.all_units),
        all_companies=bool(g is not None and g.all_companies),
        units=units,
        companies=companies,
        can_edit=can_edit,
        can_give_all_companies=can_edit and wide,
    )

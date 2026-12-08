"""P145: the group structure (units, positions) and who holds which position.

The owner (27 Nov 2026): "Full revamp of the org chart, organization and members setup. Roles
come from DIRECTOR OFFICE GORVERNANCE.pdf and GOVERNMENT OPERATION.pdf ... If a member's role
can't be identified, I must be able to sort them manually very easily. The org chart must be
fully flexible; I can add a new role when it's not listed."

Contract (apps/prima/apps/web/src/api/structure.ts):
  GET    /api/org/structure                     everyone signed in (members: their own scope)
  POST   /api/org/structure/seed                owners: put back the defaults that are missing
  POST   /api/org/structure/units               PATCH/DELETE /api/org/structure/units/{id}
  POST   /api/org/structure/positions           PATCH/DELETE /api/org/structure/positions/{id}
  PUT    /api/members/{user_id}/position        one member's position (and job title)
  POST   /api/org/structure/assign              many members to one position (or none)
  POST   /api/org/structure/groups              PATCH/DELETE /api/org/structure/groups/{id}
  GET    /api/org/structure/units/{id}/removal  P150: what deleting it takes, delete or hide only
  POST   /api/org/structure/units/{id}/remove   P150: delete or hide, roles and people moved first
  GET    /api/org/structure/me                  P150: everyone: my own place (chain, peers, reports)
Changes: whoever has org.manage or members.manage, and the head of HR. Every change is audited.

P146 (the owner, 28 Nov 2026): every office company and its departments are units too (made on
read, org/structure.py ensure_companies), a new role may copy another's other names (aliases),
each member's reports_to_user_id is in the read, and work groups (pairs and small teams inside a
unit, drawn side by side; one group per member per unit) are read as `groups` and changed here.
"""

import logging
import secrets
from typing import Literal

from fastapi import APIRouter, Depends, Query, Response, status
from pydantic import BaseModel, Field
from sqlalchemy import Select, func, or_, select, update
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import aliased

from ...core.db import Base, get_db
from ...core.security import can
from ...engine import privacy
from ...i18n import Msg, render
from ...knowledge import library_units
from ...models import (
    Branch,
    Department,
    DepartmentHead,
    Membership,
    MembershipBranch,
    OrgPosition,
    OrgUnit,
    OrgWorkGroup,
    PrimaLink,
    Workspace,
)
from ...org import structure as seed
from ...org.structure_models import UNIT_KINDS
from ...prima import client as prima_client
from ...prima import mirror as prima_mirror
from ...services import audit
from ...services.text import slugify
from ..deps import Principal, api_error, require
from .members import _member_in_scope, _names, clean_title, set_manager

router = APIRouter(tags=["org-structure"])
log = logging.getLogger(__name__)

UnitKind = Literal[
    "governance", "office", "department", "unit", "division", "region", "company", "team"
]
DefaultRole = Literal[
    "admin", "it_support", "management", "hr", "branch_manager", "group_hod", "hod",
    "supervisor", "staff", "operator", "approver", "viewer",
]  # fmt: skip
assert set(UnitKind.__args__) == set(UNIT_KINDS)  # type: ignore[attr-defined]
assert set(DefaultRole.__args__) == set(seed.DEFAULT_ROLES)  # type: ignore[attr-defined]

# ---------------------------------------------------------------- shapes


class UnitOut(BaseModel):
    id: str
    key: str
    name: str
    name_ms: str | None
    parent_id: str | None
    kind: str
    branch_id: str | None
    department_id: str | None
    sort: int
    custom: bool
    # P150: taken off the chart (it could not be deleted); "Show again" clears it.
    hidden: bool = False


class PositionOut(BaseModel):
    id: str
    key: str
    title: str
    title_ms: str | None
    unit_id: str
    reports_to_id: str | None
    level: int
    default_role: str | None
    headcount: int | None
    duties: str | None
    aliases: list[str]
    sort: int
    custom: bool


class StructureMemberOut(BaseModel):
    user_id: str
    name: str
    email: str
    work_email: str | None
    role: str
    is_active: bool
    branch_id: str | None
    branch_name: str | None
    department_id: str | None
    department_name: str | None
    job_title: str | None
    position_id: str | None
    # Their Prima account (the org chart's person id), when linked.
    prima_id: str | None = None
    # P146: the person they report to (memberships.reports_to_user_id).
    reports_to_user_id: str | None = None


class GroupOut(BaseModel):
    id: str
    unit_id: str
    name: str | None
    lead_user_id: str | None
    member_ids: list[str]
    sort: int


class StructureOut(BaseModel):
    units: list[UnitOut]
    positions: list[PositionOut]
    members: list[StructureMemberOut]
    groups: list[GroupOut] = []
    can_edit: bool


class UnitIn(BaseModel):
    name: str = Field(min_length=1, max_length=160)
    name_ms: str | None = Field(default=None, max_length=160)
    parent_id: str | None = Field(default=None, max_length=40)
    kind: UnitKind = "unit"
    branch_id: str | None = Field(default=None, max_length=40)
    department_id: str | None = Field(default=None, max_length=40)


class UnitPatch(BaseModel):
    name: str | None = Field(default=None, min_length=1, max_length=160)
    name_ms: str | None = Field(default=None, max_length=160)
    parent_id: str | None = Field(default=None, max_length=40)
    kind: UnitKind | None = None
    branch_id: str | None = Field(default=None, max_length=40)
    department_id: str | None = Field(default=None, max_length=40)
    sort: int | None = Field(default=None, ge=-100_000, le=100_000)
    # P150: false shows a hidden unit again (hiding goes through POST .../remove).
    hidden: bool | None = None


class PositionIn(BaseModel):
    title: str = Field(min_length=1, max_length=160)
    title_ms: str | None = Field(default=None, max_length=160)
    unit_id: str = Field(min_length=1, max_length=40)
    reports_to_id: str | None = Field(default=None, max_length=40)
    default_role: DefaultRole | None = None
    headcount: int | None = Field(default=None, ge=0, le=100_000)
    duties: str | None = Field(default=None, max_length=4000)
    # P146: copied from a role picked from another unit (its other names).
    aliases: list[str] | None = Field(default=None, max_length=30)


class PositionPatch(BaseModel):
    title: str | None = Field(default=None, min_length=1, max_length=160)
    title_ms: str | None = Field(default=None, max_length=160)
    unit_id: str | None = Field(default=None, max_length=40)
    reports_to_id: str | None = Field(default=None, max_length=40)
    default_role: DefaultRole | None = None
    headcount: int | None = Field(default=None, ge=0, le=100_000)
    duties: str | None = Field(default=None, max_length=4000)
    sort: int | None = Field(default=None, ge=-100_000, le=100_000)


class SetPositionIn(BaseModel):
    position_id: str | None = Field(default=None, max_length=40)
    set_job_title: bool = True


class AssignIn(BaseModel):
    user_ids: list[str] = Field(min_length=1, max_length=1000)
    position_id: str | None = Field(default=None, max_length=40)


class GroupIn(BaseModel):
    unit_id: str = Field(min_length=1, max_length=40)
    name: str | None = Field(default=None, max_length=160)
    lead_user_id: str | None = Field(default=None, max_length=40)
    member_ids: list[str] = Field(min_length=1, max_length=50)
    # Take these people out of another group of this unit first (else they are refused).
    move: bool = False


class GroupPatch(BaseModel):
    name: str | None = Field(default=None, max_length=160)
    lead_user_id: str | None = Field(default=None, max_length=40)
    member_ids: list[str] | None = Field(default=None, min_length=1, max_length=50)
    sort: int | None = Field(default=None, ge=-100_000, le=100_000)
    move: bool = False


class Skipped(BaseModel):
    user_id: str
    message: str


class AssignOut(BaseModel):
    done: int
    skipped: list[Skipped]


class SeedOut(BaseModel):
    units: int
    positions: int
    linked: int


# ---------------------------------------------------------------- helpers


def _unit_out(u: OrgUnit) -> UnitOut:
    return UnitOut(
        id=u.id,
        key=u.key,
        name=u.name,
        name_ms=u.name_ms,
        parent_id=u.parent_id,
        kind=u.kind,
        branch_id=u.branch_id,
        department_id=u.department_id,
        sort=u.sort,
        custom=bool(u.custom),
        hidden=bool(u.hidden),
    )


def _position_out(p: OrgPosition) -> PositionOut:
    return PositionOut(
        id=p.id,
        key=p.key,
        title=p.title,
        title_ms=p.title_ms,
        unit_id=p.unit_id,
        reports_to_id=p.reports_to_id,
        level=p.level,
        default_role=p.default_role,
        headcount=p.headcount,
        duties=p.duties,
        aliases=[a for a in (p.aliases or []) if isinstance(a, str)],
        sort=p.sort,
        custom=bool(p.custom),
    )


def _group_out(g: OrgWorkGroup, seen: set[str] | None = None) -> GroupOut:
    ids = [i for i in (g.member_ids or []) if isinstance(i, str)]
    lead = g.lead_user_id
    if seen is not None:
        ids = [i for i in ids if i in seen]
        lead = lead if lead in seen else None
    return GroupOut(
        id=g.id, unit_id=g.unit_id, name=g.name, lead_user_id=lead, member_ids=ids, sort=g.sort
    )


def _text(s: str | None, limit: int) -> str | None:
    """One line, trimmed; empty is none."""
    if s is None:
        return None
    out = " ".join("".join(ch for ch in s if ch.isprintable()).split())[:limit]
    return out or None


def _aliases(items: list[str] | None) -> list[str]:
    out: list[str] = []
    for a in items or []:
        t = _text(a, 160)
        if t and t not in out:
            out.append(t)
    return out[:30]


def _duties(s: str | None) -> str | None:
    if s is None:
        return None
    out = "\n".join(line.rstrip() for line in s.strip().splitlines())[:4000]
    return out or None


async def _is_hr_head(db: AsyncSession, principal: Principal) -> bool:
    """The head of HR (a department matching Human Resources, as the Library's HR unit is
    found) changes the structure too."""
    me = principal.user.id
    rows = (
        await db.scalars(
            select(Department)
            .join(DepartmentHead, DepartmentHead.department_id == Department.id)
            .where(
                DepartmentHead.workspace_id == principal.workspace_id, DepartmentHead.user_id == me
            )
        )
    ).all()
    m = await db.get(Membership, (principal.workspace_id, me))
    if m is not None and m.heads_department and m.department_id:
        d = await db.get(Department, m.department_id)
        if d is not None:
            rows = [*rows, d]
    wanted = library_units._wanted("hr")
    return any(library_units._matches(d, wanted) for d in rows)


async def can_edit(db: AsyncSession, principal: Principal) -> bool:
    if can(principal.role, "org.manage") or can(principal.role, "members.manage"):
        return True
    return await _is_hr_head(db, principal)


async def _editor(db: AsyncSession, principal: Principal) -> None:
    if not await can_edit(db, principal):
        raise api_error(
            status.HTTP_403_FORBIDDEN,
            "forbidden",
            "Only owners, admins, management, HR and the head of HR change the structure.",
        )


async def _unit(db: AsyncSession, ws: str, unit_id: str) -> OrgUnit:
    u = await db.get(OrgUnit, unit_id)
    if u is None or u.workspace_id != ws:
        raise api_error(status.HTTP_404_NOT_FOUND, "unit_not_found", "That unit is not here.")
    return u


CUSTOM_POST_IN_PRIMA = (
    "Posts added on Staff posts are kept in Prima now. Add, change or end them on Staff posts."
)


def _not_an_added_post(aliases: object) -> None:
    """P181c (Fitri, 9 Dec 2026: "move to Fauzan's custom posts"): the office's own added posts
    (an org position with the alias `prima:<post>`, P178) are retired. They are kept as they are
    for rollback and moved by `python -m agentic.admin custom-posts-to-prima`; nothing here
    writes them any more."""
    if any(isinstance(a, str) and a.startswith("prima:") for a in aliases or []):
        raise api_error(status.HTTP_409_CONFLICT, "custom_post_in_prima", CUSTOM_POST_IN_PRIMA)


async def _position(db: AsyncSession, ws: str, position_id: str) -> OrgPosition:
    p = await db.get(OrgPosition, position_id)
    if p is None or p.workspace_id != ws:
        raise api_error(
            status.HTTP_404_NOT_FOUND, "position_not_found", "That position is not here."
        )
    return p


async def _check_place(
    db: AsyncSession, ws: str, branch_id: str | None, department_id: str | None
) -> None:
    if branch_id is not None:
        b = await db.get(Branch, branch_id)
        if b is None or b.workspace_id != ws:
            raise api_error(
                status.HTTP_422_UNPROCESSABLE_CONTENT,
                "bad_branch",
                "Pick a company of this workspace.",
            )
    if department_id is not None:
        d = await db.get(Department, department_id)
        if d is None or d.workspace_id != ws:
            raise api_error(
                status.HTTP_422_UNPROCESSABLE_CONTENT,
                "bad_department",
                "Pick a department of this workspace.",
            )


async def _unit_loop(db: AsyncSession, ws: str, unit_id: str, parent_id: str | None) -> None:
    """A unit never sits under itself or under one of its own sub-units."""
    seen: set[str] = set()
    at = parent_id
    while at is not None and at not in seen:
        if at == unit_id:
            raise api_error(
                status.HTTP_422_UNPROCESSABLE_CONTENT,
                "unit_loop",
                "A unit cannot sit under itself or one of its own sub-units.",
            )
        seen.add(at)
        at = await db.scalar(
            select(OrgUnit.parent_id).where(OrgUnit.id == at, OrgUnit.workspace_id == ws)
        )


async def _reporting_loop(
    db: AsyncSession, ws: str, position_id: str, reports_to_id: str | None
) -> None:
    """A position never reports to itself, directly or through the positions under it."""
    seen: set[str] = set()
    at = reports_to_id
    while at is not None and at not in seen:
        if at == position_id:
            raise api_error(
                status.HTTP_422_UNPROCESSABLE_CONTENT,
                "reporting_loop",
                "That would make a reporting loop: a position cannot report to itself or to "
                "one of the positions under it.",
            )
        seen.add(at)
        at = await db.scalar(
            select(OrgPosition.reports_to_id).where(
                OrgPosition.id == at, OrgPosition.workspace_id == ws
            )
        )


def _custom_key(prefix: str, name: str) -> str:
    return f"{prefix}_{slugify(name, prefix)[:40].replace('-', '_')}_{secrets.token_hex(3)}"


def _unit_state(u: OrgUnit) -> dict:
    return {
        "name": u.name,
        "name_ms": u.name_ms,
        "parent_id": u.parent_id,
        "kind": u.kind,
        "branch_id": u.branch_id,
        "department_id": u.department_id,
        "sort": u.sort,
        "hidden": bool(u.hidden),
    }


def _position_state(p: OrgPosition) -> dict:
    return {
        "title": p.title,
        "title_ms": p.title_ms,
        "unit_id": p.unit_id,
        "reports_to_id": p.reports_to_id,
        "default_role": p.default_role,
        "headcount": p.headcount,
        "duties": p.duties,
        "sort": p.sort,
    }


# ---------------------------------------------------------------- reading


@router.get("/api/org/structure")
async def get_structure(
    principal: Principal = Depends(require("read")),
    db: AsyncSession = Depends(get_db),
) -> StructureOut:
    ws = principal.workspace_id
    # P148b: both checks in one query (they were four, on every open of the chart).
    has_units, missing = (await db.execute(_structure_checks(ws))).one()
    if not has_units:
        # A workspace made after the API started: its structure on the first read.
        await seed.ensure(db, ws, only_if_empty=True)
        await db.commit()
        missing = await _companies_missing(db, ws)
    # P146: every office company and department as a unit (only what is missing).
    if missing:
        await seed.ensure_companies(db, ws)
        await db.commit()
    units = (
        await db.scalars(
            select(OrgUnit).where(OrgUnit.workspace_id == ws).order_by(OrgUnit.sort, OrgUnit.name)
        )
    ).all()
    positions = (
        await db.scalars(
            select(OrgPosition)
            .where(OrgPosition.workspace_id == ws)
            .order_by(OrgPosition.level, OrgPosition.sort, OrgPosition.title)
        )
    ).all()
    rows = (
        await db.scalars(
            select(Membership).where(Membership.workspace_id == ws).order_by(Membership.created_at)
        )
    ).all()
    seen = [m for m in rows if _member_in_scope(principal, m)]
    names = await _names(db, ws)
    links = {
        uid: pid
        for uid, pid in (
            await db.execute(
                select(PrimaLink.user_id, PrimaLink.prima_user_id).where(
                    PrimaLink.workspace_id == ws
                )
            )
        ).all()
    }
    members = [
        StructureMemberOut(
            user_id=m.user_id,
            name=m.user.name,
            email=m.user.email,
            work_email=m.work_email,
            role=m.role,
            is_active=bool(m.user.is_active),
            branch_id=m.branch_id,
            branch_name=names.get(m.branch_id or ""),
            department_id=m.department_id,
            department_name=names.get(m.department_id or ""),
            job_title=m.job_title,
            position_id=m.position_id,
            prima_id=links.get(m.user_id),
            reports_to_user_id=m.reports_to_user_id,
        )
        for m in seen
    ]
    editor = await can_edit(db, principal)
    seen_ids = {m.user_id for m in seen}
    rows_g = (
        await db.scalars(
            select(OrgWorkGroup)
            .where(OrgWorkGroup.workspace_id == ws)
            .order_by(OrgWorkGroup.sort, OrgWorkGroup.created_at)
        )
    ).all()
    groups = [_group_out(g, None if editor else seen_ids) for g in rows_g]
    return StructureOut(
        units=[_unit_out(u) for u in units],
        positions=[_position_out(p) for p in positions],
        members=members,
        groups=[g for g in groups if g.member_ids],
        can_edit=editor,
    )


def _structure_checks(ws: str) -> Select:
    """(any unit yet, an office company or department with no unit) as one row."""
    unit = aliased(OrgUnit)
    company_unit = (
        select(unit.id)
        .where(unit.workspace_id == ws, unit.branch_id == Branch.id, unit.department_id.is_(None))
        .exists()
    )
    dept_unit = (
        select(unit.id).where(unit.workspace_id == ws, unit.department_id == Department.id).exists()
    )
    return select(
        select(OrgUnit.id).where(OrgUnit.workspace_id == ws).exists(),
        or_(
            select(Branch.id).where(Branch.workspace_id == ws, ~company_unit).exists(),
            select(Department.id).where(Department.workspace_id == ws, ~dept_unit).exists(),
        ),
    )


async def _companies_missing(db: AsyncSession, ws: str) -> bool:
    """Whether an office company or department has no unit yet (a cheap check before the
    locked pass)."""
    branches = set((await db.scalars(select(Branch.id).where(Branch.workspace_id == ws))).all())
    depts = set(
        (await db.scalars(select(Department.id).where(Department.workspace_id == ws))).all()
    )
    rows = (
        await db.execute(
            select(OrgUnit.branch_id, OrgUnit.department_id).where(OrgUnit.workspace_id == ws)
        )
    ).all()
    have_b = {b for b, d in rows if b and d is None}
    have_d = {d for _, d in rows if d}
    return bool(branches - have_b or depts - have_d)


@router.post("/api/org/structure/seed")
async def seed_structure(
    principal: Principal = Depends(require("read")),
    db: AsyncSession = Depends(get_db),
) -> SeedOut:
    """Owners: put back the units and positions from the PDFs that are missing (by key) and
    link units to their companies and departments where that is still empty."""
    if not can(principal.role, "members.assign_owner"):
        raise api_error(
            status.HTTP_403_FORBIDDEN, "owner_only", "Only an owner can put the defaults back."
        )
    done = await seed.ensure(db, principal.workspace_id)
    await seed.ensure_companies(db, principal.workspace_id)
    await audit.record(
        db,
        principal.workspace_id,
        principal.actor,
        "org.structure_seeded",
        after={"units": done.units, "positions": done.positions, "linked": done.linked},
    )
    await db.commit()
    return SeedOut(units=done.units, positions=done.positions, linked=done.linked)


# ---------------------------------------------------------------- units


@router.post("/api/org/structure/units", status_code=status.HTTP_201_CREATED)
async def add_unit(
    body: UnitIn,
    principal: Principal = Depends(require("read")),
    db: AsyncSession = Depends(get_db),
) -> UnitOut:
    await _editor(db, principal)
    ws = principal.workspace_id
    name = _text(body.name, 160)
    if not name:
        raise api_error(status.HTTP_422_UNPROCESSABLE_CONTENT, "name_required", "Give it a name.")
    if body.parent_id is not None:
        await _unit(db, ws, body.parent_id)
    await _check_place(db, ws, body.branch_id, body.department_id)
    last = await db.scalar(select(func.max(OrgUnit.sort)).where(OrgUnit.workspace_id == ws))
    u = OrgUnit(
        workspace_id=ws,
        key=_custom_key("unit", name),
        name=name,
        name_ms=_text(body.name_ms, 160),
        parent_id=body.parent_id,
        kind=body.kind,
        branch_id=body.branch_id,
        department_id=body.department_id,
        sort=(last or 0) + 1,
        custom=True,
    )
    db.add(u)
    await db.flush()
    await audit.record(db, ws, principal.actor, "org.unit_added", target=u.id, after=_unit_state(u))
    await db.commit()
    return _unit_out(u)


@router.patch("/api/org/structure/units/{unit_id}")
async def update_unit(
    unit_id: str,
    body: UnitPatch,
    principal: Principal = Depends(require("read")),
    db: AsyncSession = Depends(get_db),
) -> UnitOut:
    await _editor(db, principal)
    ws = principal.workspace_id
    u = await _unit(db, ws, unit_id)
    before = _unit_state(u)
    sent = body.model_fields_set
    if "name" in sent:
        name = _text(body.name, 160)
        if not name:
            raise api_error(
                status.HTTP_422_UNPROCESSABLE_CONTENT, "name_required", "Give it a name."
            )
        u.name = name
    if "name_ms" in sent:
        u.name_ms = _text(body.name_ms, 160)
    if "parent_id" in sent:
        if body.parent_id is not None:
            await _unit(db, ws, body.parent_id)
        await _unit_loop(db, ws, u.id, body.parent_id)
        u.parent_id = body.parent_id
    if "kind" in sent and body.kind is not None:
        u.kind = body.kind
    if "branch_id" in sent or "department_id" in sent:
        await _check_place(
            db,
            ws,
            body.branch_id if "branch_id" in sent else None,
            body.department_id if "department_id" in sent else None,
        )
        if "branch_id" in sent:
            u.branch_id = body.branch_id
        if "department_id" in sent:
            u.department_id = body.department_id
    if "sort" in sent and body.sort is not None:
        u.sort = body.sort
    if "hidden" in sent and body.hidden is False:
        u.hidden = False
    after = _unit_state(u)
    if after != before:
        await audit.record(
            db, ws, principal.actor, "org.unit_changed", target=u.id, before=before, after=after
        )
    await db.commit()
    return _unit_out(u)


@router.delete("/api/org/structure/units/{unit_id}", status_code=status.HTTP_204_NO_CONTENT)
async def remove_unit(
    unit_id: str,
    principal: Principal = Depends(require("read")),
    db: AsyncSession = Depends(get_db),
) -> Response:
    await _editor(db, principal)
    ws = principal.workspace_id
    u = await _unit(db, ws, unit_id)
    if not u.custom:
        raise api_error(
            status.HTTP_409_CONFLICT,
            "unit_standard",
            "This unit comes from the group's structure: rename it or move it, but it stays.",
        )
    subs = await db.scalar(
        select(func.count()).select_from(OrgUnit).where(OrgUnit.parent_id == u.id)
    )
    roles = await db.scalar(
        select(func.count()).select_from(OrgPosition).where(OrgPosition.unit_id == u.id)
    )
    if subs or roles:
        raise api_error(
            status.HTTP_409_CONFLICT,
            "unit_not_empty",
            "Move or remove its sub-units and positions first.",
        )
    before = _unit_state(u)
    await db.delete(u)
    await audit.record(db, ws, principal.actor, "org.unit_removed", target=unit_id, before=before)
    await db.commit()
    return Response(status_code=status.HTTP_204_NO_CONTENT)


# ---------------------------------------------------------------- P150: delete or hide, safely
#
# The owner (29 Nov 2026): "for companies, make it I can add and delete departments as well ...
# Make it fully flexible: can add/delete departments, add/delete company, and all of the things
# there. Make sure all is fully saved and reflected immediately once altered."
#
# A unit goes with everything under it. Before it goes, its roles move to the unit the editor
# picks (their holders keep them) or, with none picked, are removed and their holders go to
# Unsorted; office members of its department (or company) move with them. Nobody is lost: only
# roles and places change, never a membership. A unit standing for an office department or
# company takes that department or company with it, unless that cannot be done safely:
# - Prima keeps the company (the mirror would make it again: prima/mirror.py),
# - Prima keeps the department (one of Prima's central departments in a Prima company),
# - the company still has records (agents, tasks, files, forms ...) that would go with it.
# Then it can only be hidden: the same moves, and the unit stays (off the chart) until shown again.

# Tables pointing at a company that a deletion may take with it (anything else is a record).
_COMPANY_OWN = {"departments", "org_units", "memberships", "membership_branches", "branches"}


class RemovalOut(BaseModel):
    unit_id: str
    can_delete: bool
    # Why it can only be hidden: prima_company, prima_department, company_records, has_companies.
    reason_code: str | None = None
    reason: str | None = None
    units: int  # units going with it (itself included)
    roles: int
    holders: int
    members: int  # office members whose company or department this is
    office: Literal["company", "department"] | None = None
    hidden: bool = False


class RemoveIn(BaseModel):
    # The unit its roles and people move to; none: the roles go and their people to Unsorted.
    move_to: str | None = Field(default=None, max_length=40)
    hide: bool = False


class RemoveOut(BaseModel):
    done: Literal["deleted", "hidden"]
    roles_moved: int
    roles_removed: int
    people_unsorted: int
    members_moved: int


class _Plan:
    """The unit, everything under it, and the office company and departments they stand for."""

    def __init__(self, u: OrgUnit, units: list[OrgUnit]):
        self.u = u
        kids: dict[str, list[OrgUnit]] = {}
        for x in units:
            if x.parent_id:
                kids.setdefault(x.parent_id, []).append(x)
        self.going: list[OrgUnit] = []
        seen: set[str] = set()
        todo = [u]
        while todo:
            at = todo.pop()
            if at.id in seen:
                continue
            seen.add(at.id)
            self.going.append(at)
            todo.extend(kids.get(at.id, []))
        self.ids = {x.id for x in self.going}
        self.by_id = {x.id: x for x in units}
        self.company = u.branch_id if u.branch_id and not u.department_id else None
        self.depts = {x.department_id for x in self.going if x.department_id}

    def branch_of(self, unit_id: str | None) -> str | None:
        """The office company a unit belongs to (its own link, else the nearest above)."""
        at, n = self.by_id.get(unit_id or ""), 0
        while at is not None and n < 60:
            if at.branch_id:
                return at.branch_id
            at, n = self.by_id.get(at.parent_id or ""), n + 1
        return None


async def _plan(db: AsyncSession, ws: str, u: OrgUnit) -> _Plan:
    units = list((await db.scalars(select(OrgUnit).where(OrgUnit.workspace_id == ws))).all())
    return _Plan(u, units)


async def _blocked(db: AsyncSession, ws: str, plan: _Plan) -> tuple[str, Msg] | None:
    """Why the unit may only be hidden, or None when it may be deleted."""
    inner = [x for x in plan.going if x.id != plan.u.id and x.branch_id and not x.department_id]
    if any(x.branch_id != plan.company for x in inner):
        return (
            "has_companies",
            Msg("Companies sit under it. Delete or move them first, or hide it here instead."),
        )
    in_prima = set(prima_client.company_map(await db.get(Workspace, ws)))
    if plan.company and plan.company in in_prima:
        return (
            "prima_company",
            Msg(
                "Prima keeps this company and would add it back. Hide it here instead, or close "
                "it in Prima."
            ),
        )
    if plan.depts:
        labels = {v.lower() for v in prima_mirror.DEPARTMENT_LABEL.values()}
        slugs = {k.replace("_", "-") for k in prima_mirror.DEPARTMENT_LABEL}
        rows = (await db.scalars(select(Department).where(Department.id.in_(plan.depts)))).all()
        for d in rows:
            if d.branch_id in in_prima and (d.name.lower() in labels or d.slug in slugs):
                return (
                    "prima_department",
                    Msg(
                        "{name} is one of Prima's own departments: Prima puts its staff in it "
                        "and would add it back. Hide it here instead.",
                        name=d.name,
                    ),
                )
    if plan.company:
        for table in Base.metadata.sorted_tables:
            if table.name in _COMPANY_OWN:
                continue
            for col in table.columns:
                if any(fk.target_fullname == "branches.id" for fk in col.foreign_keys):
                    hit = await db.scalar(select(col).where(col == plan.company).limit(1))
                    if hit is not None:
                        return (
                            "company_records",
                            Msg(
                                "This company still has its own records in the office (agents, "
                                "tasks, files or forms) that would be lost. Hide it here instead."
                            ),
                        )
    return None


async def _holders_of(db: AsyncSession, ws: str, position_ids: set[str]) -> list[Membership]:
    if not position_ids:
        return []
    return list(
        (
            await db.scalars(
                select(Membership).where(
                    Membership.workspace_id == ws, Membership.position_id.in_(position_ids)
                )
            )
        ).all()
    )


async def _office_members(db: AsyncSession, ws: str, plan: _Plan) -> list[Membership]:
    """Office members whose company (a company unit) or department goes with the unit."""
    conds = []
    if plan.company:
        conds.append(Membership.branch_id == plan.company)
    if plan.depts:
        conds.append(Membership.department_id.in_(plan.depts))
    if not conds:
        return []
    return list(
        (
            await db.scalars(select(Membership).where(Membership.workspace_id == ws, or_(*conds)))
        ).all()
    )


@router.get("/api/org/structure/units/{unit_id}/removal")
async def unit_removal(
    unit_id: str,
    principal: Principal = Depends(require("read")),
    db: AsyncSession = Depends(get_db),
) -> RemovalOut:
    """What deleting this unit takes with it, and whether it can be deleted or only hidden."""
    await _editor(db, principal)
    ws = principal.workspace_id
    u = await _unit(db, ws, unit_id)
    plan = await _plan(db, ws, u)
    positions = (
        await db.scalars(
            select(OrgPosition.id).where(
                OrgPosition.workspace_id == ws, OrgPosition.unit_id.in_(plan.ids)
            )
        )
    ).all()
    holders = await _holders_of(db, ws, set(positions))
    members = await _office_members(db, ws, plan)
    blocked = await _blocked(db, ws, plan)
    return RemovalOut(
        unit_id=u.id,
        can_delete=blocked is None,
        reason_code=blocked[0] if blocked else None,
        reason=blocked[1].render() if blocked else None,
        units=len(plan.going),
        roles=len(positions),
        holders=len(holders),
        members=len(members),
        office="company" if plan.company else "department" if u.department_id else None,
        hidden=bool(u.hidden),
    )


@router.post("/api/org/structure/units/{unit_id}/remove")
async def remove_unit_safely(
    unit_id: str,
    body: RemoveIn,
    principal: Principal = Depends(require("read")),
    db: AsyncSession = Depends(get_db),
) -> RemoveOut:
    """Delete a unit (or hide it, `hide`) with everything under it, after moving its roles and
    people to `move_to` (or Unsorted). Refused (409, with why) when it may only be hidden."""
    await _editor(db, principal)
    ws = principal.workspace_id
    u = await _unit(db, ws, unit_id)
    plan = await _plan(db, ws, u)
    target: OrgUnit | None = None
    if body.move_to:
        target = await _unit(db, ws, body.move_to)
        if target.id in plan.ids:
            raise api_error(
                status.HTTP_422_UNPROCESSABLE_CONTENT,
                "move_inside",
                "Pick a unit that is not inside the one going.",
            )
        if target.hidden:
            raise api_error(
                status.HTTP_422_UNPROCESSABLE_CONTENT,
                "move_hidden",
                "That unit is hidden: pick one on the chart.",
            )
    if not body.hide:
        blocked = await _blocked(db, ws, plan)
        if blocked:
            raise api_error(status.HTTP_409_CONFLICT, blocked[0], blocked[1])
    out = RemoveOut(
        done="hidden" if body.hide else "deleted",
        roles_moved=0,
        roles_removed=0,
        people_unsorted=0,
        members_moved=0,
    )
    positions = list(
        (
            await db.scalars(
                select(OrgPosition).where(
                    OrgPosition.workspace_id == ws, OrgPosition.unit_id.in_(plan.ids)
                )
            )
        ).all()
    )
    going_pos = {p.id: p for p in positions}
    if target is not None:
        for p in positions:
            p.unit_id = target.id
        out.roles_moved = len(positions)
    elif positions:
        for m in await _holders_of(db, ws, set(going_pos)):
            before = {"position_id": m.position_id}
            m.position_id = None
            out.people_unsorted += 1
            await audit.record(
                db,
                ws,
                principal.actor,
                "member.position_changed",
                target=m.user_id,
                before=before,
                after={"position_id": None},
                note="Their unit was removed",
            )

        def boss_outside(at: str | None) -> str | None:
            n = 0
            while at in going_pos and n < 60:
                at, n = going_pos[at].reports_to_id, n + 1
            return at

        under = (
            await db.scalars(
                select(OrgPosition).where(
                    OrgPosition.workspace_id == ws,
                    OrgPosition.reports_to_id.in_(going_pos),
                    OrgPosition.unit_id.not_in(plan.ids),
                )
            )
        ).all()
        for q in under:
            q.reports_to_id = boss_outside(q.reports_to_id)
        await db.flush()
        for p in positions:
            await db.delete(p)
        out.roles_removed = len(positions)
    # Pairs and teams of the units going: their people stay where they are.
    for g in (
        await db.scalars(
            select(OrgWorkGroup).where(
                OrgWorkGroup.workspace_id == ws, OrgWorkGroup.unit_id.in_(plan.ids)
            )
        )
    ).all():
        await db.delete(g)
    # Office members of the department (or company) going: to the target's place, else none.
    to_branch = plan.branch_of(target.id) if target is not None else None
    to_dept = target.department_id if target is not None else None
    for m in await _office_members(db, ws, plan):
        before = {"branch_id": m.branch_id, "department_id": m.department_id}
        if plan.company and m.branch_id == plan.company:
            if body.hide:
                continue  # a company kept (Prima's, or one with records): its people stay its own
            m.branch_id = to_branch
            m.department_id = to_dept if to_branch else None
            if to_branch and to_branch not in m.branch_ids:
                db.add(MembershipBranch(workspace_id=ws, user_id=m.user_id, branch_id=to_branch))
        elif to_dept and to_branch and to_branch == m.branch_id:
            m.department_id = to_dept
        elif body.hide:
            continue  # nowhere in their company to go: their department stays theirs
        else:
            m.department_id = None
        after = {"branch_id": m.branch_id, "department_id": m.department_id}
        if after != before:
            out.members_moved += 1
            await audit.record(
                db,
                ws,
                principal.actor,
                "member.place_changed",
                target=m.user_id,
                before=before,
                after=after,
                note="Their unit was hidden" if body.hide else "Their unit was removed",
            )
    await db.flush()
    state = {
        **_unit_state(u),
        "units": len(plan.going),
        "move_to": target.id if target else None,
        **out.model_dump(exclude={"done"}),
    }
    if body.hide:
        u.hidden = True
        await audit.record(db, ws, principal.actor, "org.unit_hidden", target=u.id, after=state)
        await db.commit()
        return out
    for x in plan.going:
        await db.delete(x)
    await db.flush()
    for did in plan.depts:
        d = await db.get(Department, did)
        if d is not None and d.workspace_id == ws and d.branch_id != plan.company:
            await db.delete(d)
    if plan.company:
        b = await db.get(Branch, plan.company)
        if b is not None and b.workspace_id == ws:
            await db.delete(b)
    await audit.record(db, ws, principal.actor, "org.unit_removed", target=unit_id, before=state)
    await db.commit()
    if plan.company:
        privacy.invalidate(ws)  # the company's name is no longer one to mask
    return out


# ---------------------------------------------------------------- P150: my place on the chart


class PlaceCard(BaseModel):
    user_id: str
    name: str
    job_title: str | None
    position_title: str | None
    branch_name: str | None
    department_name: str | None
    is_active: bool
    prima_id: str | None = None
    # How they are above me: "line" (a reporting line set for the person) or "role" (my role
    # reports to theirs).
    via: Literal["line", "role"] | None = None


class PlaceUnit(BaseModel):
    id: str
    name: str
    name_ms: str | None
    kind: str


class MyPlaceOut(BaseModel):
    me: PlaceCard
    chain: list[PlaceCard]  # my manager first, up to the top
    peers: list[PlaceCard]
    reports: list[PlaceCard]
    position: PositionOut | None
    units: list[PlaceUnit]  # my role's unit first, up to the top of the structure


PEERS_SHOWN = 60
REPORTS_SHOWN = 200


@router.get("/api/org/structure/me")
async def my_place(
    principal: Principal = Depends(require("read")),
    db: AsyncSession = Depends(get_db),
) -> MyPlaceOut:
    """P150 (the owner, 29 Nov 2026: "for the user, we can see our own org chart to see who we
    are reporting to and so on"): every member's own place, read-only: who they report to up to
    the top, the people beside them (the same manager), who reports to them, their role and the
    units above it. Names, job titles, roles and places only (no emails, no access levels), as
    the chart shows everyone (P113). A person's manager is their reporting line, else the holder
    of the nearest role above theirs."""
    ws = principal.workspace_id
    me_id = principal.user.id
    rows = list((await db.scalars(select(Membership).where(Membership.workspace_id == ws))).all())
    by = {m.user_id: m for m in rows}
    if me_id not in by:
        raise api_error(status.HTTP_404_NOT_FOUND, "member_not_found", "That member is not here.")
    positions = {
        p.id: p
        for p in (await db.scalars(select(OrgPosition).where(OrgPosition.workspace_id == ws)))
    }
    units = {u.id: u for u in (await db.scalars(select(OrgUnit).where(OrgUnit.workspace_id == ws)))}
    names = await _names(db, ws)
    links = {
        uid: pid
        for uid, pid in (
            await db.execute(
                select(PrimaLink.user_id, PrimaLink.prima_user_id).where(
                    PrimaLink.workspace_id == ws
                )
            )
        ).all()
    }
    order = {m.user_id: ((m.user.name or "").lower(), m.user_id) for m in rows}
    holders: dict[str, list[str]] = {}
    for m in sorted(rows, key=lambda x: order[x.user_id]):
        if m.position_id and m.position_id in positions and m.user.is_active:
            holders.setdefault(m.position_id, []).append(m.user_id)

    def card(uid: str, via: str | None = None) -> PlaceCard:
        m = by[uid]
        p = positions.get(m.position_id or "")
        return PlaceCard(
            user_id=uid,
            name=m.user.name,
            job_title=m.job_title,
            position_title=p.title if p else None,
            branch_name=names.get(m.branch_id or ""),
            department_name=names.get(m.department_id or ""),
            is_active=bool(m.user.is_active),
            prima_id=links.get(uid),
            via=via,  # type: ignore[arg-type]
        )

    def boss_of(uid: str) -> tuple[str | None, str | None]:
        m = by[uid]
        if m.reports_to_user_id and m.reports_to_user_id in by:
            return m.reports_to_user_id, "line"
        p = positions.get(m.position_id or "")
        at, n = (p.reports_to_id if p else None), 0
        while at and at in positions and n < 60:
            who = [h for h in holders.get(at, []) if h != uid]
            if who:
                return who[0], "role"
            at, n = positions[at].reports_to_id, n + 1
        return None, None

    chain: list[PlaceCard] = []
    seen = {me_id}
    at, via = boss_of(me_id)
    while at and at not in seen and len(chain) < 50:
        seen.add(at)
        chain.append(card(at, via))
        at, via = boss_of(at)
    boss = chain[0].user_id if chain else None
    others = sorted(
        (m.user_id for m in rows if m.user.is_active and m.user_id != me_id),
        key=lambda x: order[x],
    )
    bosses = {uid: boss_of(uid)[0] for uid in others}
    peers = [uid for uid in others if boss and bosses[uid] == boss]
    reports = [uid for uid in others if bosses[uid] == me_id]
    mine = positions.get(by[me_id].position_id or "")
    up: list[PlaceUnit] = []
    u, n = (units.get(mine.unit_id) if mine else None), 0
    while u is not None and n < 40:
        up.append(PlaceUnit(id=u.id, name=u.name, name_ms=u.name_ms, kind=u.kind))
        u, n = units.get(u.parent_id or ""), n + 1
    return MyPlaceOut(
        me=card(me_id),
        chain=chain,
        peers=[card(x) for x in peers[:PEERS_SHOWN]],
        reports=[card(x) for x in reports[:REPORTS_SHOWN]],
        position=_position_out(mine) if mine else None,
        units=up,
    )


# ---------------------------------------------------------------- positions


@router.post("/api/org/structure/positions", status_code=status.HTTP_201_CREATED)
async def add_position(
    body: PositionIn,
    principal: Principal = Depends(require("read")),
    db: AsyncSession = Depends(get_db),
) -> PositionOut:
    await _editor(db, principal)
    ws = principal.workspace_id
    _not_an_added_post(_aliases(body.aliases))
    title = _text(body.title, 160)
    if not title:
        raise api_error(
            status.HTTP_422_UNPROCESSABLE_CONTENT, "title_required", "Give the position a title."
        )
    await _unit(db, ws, body.unit_id)
    level = 0
    if body.reports_to_id is not None:
        boss = await _position(db, ws, body.reports_to_id)
        level = boss.level + 1
    last = await db.scalar(select(func.max(OrgPosition.sort)).where(OrgPosition.workspace_id == ws))
    p = OrgPosition(
        workspace_id=ws,
        key=_custom_key("pos", title),
        title=title,
        title_ms=_text(body.title_ms, 160),
        unit_id=body.unit_id,
        reports_to_id=body.reports_to_id,
        level=level,
        default_role=body.default_role,
        headcount=body.headcount,
        duties=_duties(body.duties),
        aliases=_aliases(body.aliases),
        sort=(last or 0) + 1,
        custom=True,
    )
    db.add(p)
    await db.flush()
    await audit.record(
        db, ws, principal.actor, "org.position_added", target=p.id, after=_position_state(p)
    )
    await db.commit()
    return _position_out(p)


@router.patch("/api/org/structure/positions/{position_id}")
async def update_position(
    position_id: str,
    body: PositionPatch,
    principal: Principal = Depends(require("read")),
    db: AsyncSession = Depends(get_db),
) -> PositionOut:
    await _editor(db, principal)
    ws = principal.workspace_id
    p = await _position(db, ws, position_id)
    _not_an_added_post(p.aliases)
    before = _position_state(p)
    sent = body.model_fields_set
    if "title" in sent:
        title = _text(body.title, 160)
        if not title:
            raise api_error(
                status.HTTP_422_UNPROCESSABLE_CONTENT,
                "title_required",
                "Give the position a title.",
            )
        p.title = title
    if "title_ms" in sent:
        p.title_ms = _text(body.title_ms, 160)
    if "unit_id" in sent and body.unit_id is not None:
        await _unit(db, ws, body.unit_id)
        p.unit_id = body.unit_id
    if "reports_to_id" in sent:
        if body.reports_to_id is not None:
            boss = await _position(db, ws, body.reports_to_id)
            await _reporting_loop(db, ws, p.id, boss.id)
            p.level = boss.level + 1
        p.reports_to_id = body.reports_to_id
    if "default_role" in sent:
        p.default_role = body.default_role
    if "headcount" in sent:
        p.headcount = body.headcount
    if "duties" in sent:
        p.duties = _duties(body.duties)
    if "sort" in sent and body.sort is not None:
        p.sort = body.sort
    after = _position_state(p)
    if after != before:
        if "reports_to_id" in sent:
            await follow_posts(db, principal, {p.id})
        await audit.record(
            db,
            ws,
            principal.actor,
            "org.position_changed",
            target=p.id,
            before=before,
            after=after,
        )
    await db.commit()
    return _position_out(p)


@router.delete("/api/org/structure/positions/{position_id}", status_code=status.HTTP_204_NO_CONTENT)
async def remove_position(
    position_id: str,
    move_holders: bool = Query(default=False),
    principal: Principal = Depends(require("read")),
    db: AsyncSession = Depends(get_db),
) -> Response:
    """Only a position nobody holds; with move_holders its holders go to Unsorted first. The
    positions that reported to it report to its own boss from then on."""
    await _editor(db, principal)
    ws = principal.workspace_id
    p = await _position(db, ws, position_id)
    _not_an_added_post(p.aliases)
    holders = list(
        (
            await db.scalars(
                select(Membership.user_id).where(
                    Membership.workspace_id == ws, Membership.position_id == p.id
                )
            )
        ).all()
    )
    if holders and not move_holders:
        raise api_error(
            status.HTTP_409_CONFLICT,
            "position_held",
            "{n} people hold this position. Move them first, or confirm to put them in Unsorted.",
            n=len(holders),
        )
    for uid in holders:
        await db.execute(
            update(Membership)
            .where(Membership.workspace_id == ws, Membership.user_id == uid)
            .values(position_id=None)
        )
        await audit.record(
            db,
            ws,
            principal.actor,
            "member.position_changed",
            target=uid,
            before={"position_id": p.id, "title": p.title},
            after={"position_id": None},
            note="The position was removed",
        )
    children = set(
        (
            await db.scalars(
                select(OrgPosition.id).where(
                    OrgPosition.workspace_id == ws, OrgPosition.reports_to_id == p.id
                )
            )
        ).all()
    )
    await db.execute(
        update(OrgPosition)
        .where(OrgPosition.workspace_id == ws, OrgPosition.reports_to_id == p.id)
        .values(reports_to_id=p.reports_to_id)
    )
    before = _position_state(p)
    await db.delete(p)
    await db.flush()
    # P176: the people in the posts that moved up now report to the holder of their new parent.
    await follow_posts(db, principal, children)
    await audit.record(
        db, ws, principal.actor, "org.position_removed", target=position_id, before=before
    )
    await db.commit()
    return Response(status_code=status.HTTP_204_NO_CONTENT)


# ---------------------------------------------------------------- who holds which position


async def place(
    db: AsyncSession,
    principal: Principal,
    user_id: str,
    position: OrgPosition | None,
    set_job_title: bool,
) -> bool:
    """Put one member in a position (None: back to Unsorted). The caller checked the editor
    and commits. True when something changed."""
    ws = principal.workspace_id
    m = await db.get(Membership, (ws, user_id))
    if m is None or not _member_in_scope(principal, m):
        raise api_error(status.HTTP_404_NOT_FOUND, "member_not_found", "That member is not here.")
    if m.role == "owner" and not can(principal.role, "members.assign_owner"):
        raise api_error(
            status.HTTP_403_FORBIDDEN, "owner_only", "Only an owner can change an owner's position."
        )
    new_id = position.id if position else None
    title = clean_title(position.title) if position and set_job_title else m.job_title
    if m.position_id == new_id and m.job_title == title:
        return False
    before = {"position_id": m.position_id, "job_title": m.job_title}
    m.position_id = new_id
    m.job_title = title
    await audit.record(
        db,
        ws,
        principal.actor,
        "member.position_changed",
        target=user_id,
        before=before,
        after={"position_id": new_id, "job_title": title},
    )
    await db.flush()
    return True


async def follow_posts(db: AsyncSession, principal: Principal, position_ids: set[str]) -> int:
    """P176 (Fitri, 5 Dec 2026: "staff posts is the main and the org chart is based on the staff
    posts"): a person's reporting line follows the post they hold. For the holders of these posts
    and of the posts right under them, the manager becomes the holder of the nearest post above
    theirs (first by name when a post has several). Each change goes through set_manager (its
    rules, the audit line and the Prima org-chart sync). A post with nobody above keeps the line
    as it is; one refused change never stops the others; nobody's own line is changed by them.
    The caller commits."""
    if not position_ids:
        return 0
    ws = principal.workspace_id
    positions = {
        p.id: p
        for p in (await db.scalars(select(OrgPosition).where(OrgPosition.workspace_id == ws)))
    }
    rows = (
        await db.scalars(
            select(Membership).where(
                Membership.workspace_id == ws, Membership.position_id.is_not(None)
            )
        )
    ).all()
    holders: dict[str, list[Membership]] = {}
    for m in sorted(rows, key=lambda x: ((x.user.name or "").lower(), x.user_id)):
        if m.user.is_active and m.position_id in positions:
            holders.setdefault(m.position_id, []).append(m)
    touched = set(position_ids) | {
        p.id for p in positions.values() if p.reports_to_id in position_ids
    }
    changed = 0
    for pid in sorted(touched):
        if pid not in positions:
            continue
        for m in holders.get(pid, []):
            at, n, boss = positions[pid].reports_to_id, 0, None
            while at and at in positions and n < 60:
                who = [h.user_id for h in holders.get(at, []) if h.user_id != m.user_id]
                if who:
                    boss = who[0]
                    break
                at, n = positions[at].reports_to_id, n + 1
            if boss is None or boss == m.reports_to_user_id or m.user_id == principal.user.id:
                continue
            try:
                async with db.begin_nested():
                    await set_manager(
                        db, principal, m.user_id, boss, f"Follows the post {positions[pid].title}"
                    )
                changed += 1
            except Exception:  # noqa: BLE001 - a refused line is left as it was
                log.info("post line for %s not changed", m.user_id, exc_info=True)
    return changed


@router.put("/api/members/{user_id}/position")
async def set_member_position(
    user_id: str,
    body: SetPositionIn,
    principal: Principal = Depends(require("read")),
    db: AsyncSession = Depends(get_db),
) -> dict[str, bool]:
    await _editor(db, principal)
    pos = (
        await _position(db, principal.workspace_id, body.position_id) if body.position_id else None
    )
    if await place(db, principal, user_id, pos, body.set_job_title) and pos is not None:
        await follow_posts(db, principal, {pos.id})
    await db.commit()
    return {"ok": True}


@router.post("/api/org/structure/assign")
async def assign(
    body: AssignIn,
    principal: Principal = Depends(require("read")),
    db: AsyncSession = Depends(get_db),
) -> AssignOut:
    """Many members to one position (or none: Unsorted), each on its own: one refused never
    undoes the others."""
    await _editor(db, principal)
    pos = (
        await _position(db, principal.workspace_id, body.position_id) if body.position_id else None
    )
    done = 0
    skipped: list[Skipped] = []
    for uid in dict.fromkeys(body.user_ids):
        try:
            async with db.begin_nested():
                await place(db, principal, uid, pos, True)
            done += 1
        except Exception as e:  # noqa: BLE001
            detail = getattr(e, "detail", None)
            message = detail.get("message") if isinstance(detail, dict) else None
            skipped.append(Skipped(user_id=uid, message=render(message or Msg("Not changed."))))
    if pos is not None and done:
        await follow_posts(db, principal, {pos.id})
    await db.commit()
    return AssignOut(done=done, skipped=skipped)


# ---------------------------------------------------------------- P146: work groups


def _group_state(g: OrgWorkGroup) -> dict:
    return {
        "unit_id": g.unit_id,
        "name": g.name,
        "lead_user_id": g.lead_user_id,
        "member_ids": list(g.member_ids or []),
        "sort": g.sort,
    }


async def _group(db: AsyncSession, ws: str, group_id: str) -> OrgWorkGroup:
    g = await db.get(OrgWorkGroup, group_id)
    if g is None or g.workspace_id != ws:
        raise api_error(status.HTTP_404_NOT_FOUND, "group_not_found", "That group is not here.")
    return g


async def _group_people(
    db: AsyncSession,
    principal: Principal,
    group_id: str | None,
    unit_id: str,
    member_ids: list[str],
    lead_user_id: str | None,
    move: bool,
) -> list[str]:
    """Checks a group's people (members here, in the editor's scope, not the lead too) and keeps
    one group per member per unit: someone in another group of this unit is refused, or with
    `move` taken out of it (a group left empty goes). Returns the ids, in order, once each."""
    ws = principal.workspace_id
    ids = list(dict.fromkeys(i for i in member_ids if i))
    if not ids:
        raise api_error(
            status.HTTP_422_UNPROCESSABLE_CONTENT, "group_empty", "Put at least one person in it."
        )
    for uid in [*ids, *([lead_user_id] if lead_user_id else [])]:
        m = await db.get(Membership, (ws, uid))
        if m is None or not _member_in_scope(principal, m):
            raise api_error(
                status.HTTP_404_NOT_FOUND, "member_not_found", "That member is not here."
            )
    if lead_user_id and lead_user_id in ids:
        raise api_error(
            status.HTTP_422_UNPROCESSABLE_CONTENT,
            "group_lead_inside",
            "The person a group works with is not one of its own people.",
        )
    others = (
        await db.scalars(
            select(OrgWorkGroup).where(
                OrgWorkGroup.workspace_id == ws,
                OrgWorkGroup.unit_id == unit_id,
                OrgWorkGroup.id != (group_id or ""),
            )
        )
    ).all()
    taken = [(g, [i for i in (g.member_ids or []) if i in ids]) for g in others]
    taken = [(g, hit) for g, hit in taken if hit]
    if taken and not move:
        raise api_error(
            status.HTTP_409_CONFLICT,
            "group_member_taken",
            "Someone here is already in another group of this unit. Take them out of it first.",
        )
    for g, hit in taken:
        before = _group_state(g)
        rest = [i for i in (g.member_ids or []) if i not in hit]
        if rest:
            g.member_ids = rest
            await audit.record(
                db,
                ws,
                principal.actor,
                "org.group_changed",
                target=g.id,
                before=before,
                after=_group_state(g),
            )
        else:
            await db.delete(g)
            await audit.record(
                db, ws, principal.actor, "org.group_removed", target=g.id, before=before
            )
    return ids


@router.post("/api/org/structure/groups", status_code=status.HTTP_201_CREATED)
async def add_group(
    body: GroupIn,
    principal: Principal = Depends(require("read")),
    db: AsyncSession = Depends(get_db),
) -> GroupOut:
    """People of one unit who work together (a pair or a small team), and whom they work
    with."""
    await _editor(db, principal)
    ws = principal.workspace_id
    await _unit(db, ws, body.unit_id)
    ids = await _group_people(
        db, principal, None, body.unit_id, body.member_ids, body.lead_user_id, body.move
    )
    last = await db.scalar(
        select(func.max(OrgWorkGroup.sort)).where(OrgWorkGroup.workspace_id == ws)
    )
    g = OrgWorkGroup(
        workspace_id=ws,
        unit_id=body.unit_id,
        name=_text(body.name, 160),
        lead_user_id=body.lead_user_id,
        member_ids=ids,
        sort=(last or 0) + 1,
    )
    db.add(g)
    await db.flush()
    await audit.record(
        db, ws, principal.actor, "org.group_added", target=g.id, after=_group_state(g)
    )
    await db.commit()
    return _group_out(g)


@router.patch("/api/org/structure/groups/{group_id}")
async def update_group(
    group_id: str,
    body: GroupPatch,
    principal: Principal = Depends(require("read")),
    db: AsyncSession = Depends(get_db),
) -> GroupOut:
    await _editor(db, principal)
    ws = principal.workspace_id
    g = await _group(db, ws, group_id)
    before = _group_state(g)
    sent = body.model_fields_set
    if "name" in sent:
        g.name = _text(body.name, 160)
    lead = body.lead_user_id if "lead_user_id" in sent else g.lead_user_id
    ids = body.member_ids if "member_ids" in sent and body.member_ids else list(g.member_ids or [])
    if "lead_user_id" in sent or "member_ids" in sent:
        g.member_ids = await _group_people(db, principal, g.id, g.unit_id, ids, lead, body.move)
        g.lead_user_id = lead
    if "sort" in sent and body.sort is not None:
        g.sort = body.sort
    after = _group_state(g)
    if after != before:
        await audit.record(
            db, ws, principal.actor, "org.group_changed", target=g.id, before=before, after=after
        )
    await db.commit()
    return _group_out(g)


@router.delete("/api/org/structure/groups/{group_id}", status_code=status.HTTP_204_NO_CONTENT)
async def remove_group(
    group_id: str,
    principal: Principal = Depends(require("read")),
    db: AsyncSession = Depends(get_db),
) -> Response:
    """The group goes; its people stay where they are (their roles and lines unchanged)."""
    await _editor(db, principal)
    ws = principal.workspace_id
    g = await _group(db, ws, group_id)
    before = _group_state(g)
    await db.delete(g)
    await audit.record(db, ws, principal.actor, "org.group_removed", target=group_id, before=before)
    await db.commit()
    return Response(status_code=status.HTTP_204_NO_CONTENT)

"""Branches (one per company) and their departments."""

from fastapi import APIRouter, Depends, Response, status
from sqlalchemy import func, or_, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession

from ...core.db import get_db
from ...engine import privacy
from ...models import Branch, Department, Workspace
from ...org import starter
from ...org.names import org_name, spaced
from ...prima import client as prima_client
from ...prima import mirror, org_link
from ...services import audit, events
from ...services.text import slugify
from ..deps import Principal, api_error, require
from ..schemas import (
    BranchCreateIn,
    BranchOut,
    BranchUpdateIn,
    DepartmentCreateIn,
    DepartmentOut,
    DepartmentUpdateIn,
    StarterTeamIn,
)

router = APIRouter(prefix="/api", tags=["organization"])

DEFAULT_DEPARTMENTS = ("Management", "Finance", "Research", "Operations", "Data", "Writing")


def _dept_out(d: Department) -> DepartmentOut:
    return DepartmentOut(
        id=d.id, branch_id=d.branch_id, name=d.name, slug=d.slug, position=d.position
    )


def _branch_out(b: Branch) -> BranchOut:
    return BranchOut(
        id=b.id,
        name=b.name,
        slug=b.slug,
        color=b.color,
        isolated=b.isolated,
        created_at=b.created_at,
        departments=[_dept_out(d) for d in b.departments],
        industry=b.industry or "",
        data_level=b.data_level or "standard",
    )


def _industry(raw: str | None) -> str:
    key = (raw or "general").strip().lower()
    if key not in starter.INDUSTRIES:
        raise api_error(
            status.HTTP_400_BAD_REQUEST,
            "bad_industry",
            "Pick an industry: {names}.",
            names=", ".join(starter.INDUSTRIES),
        )
    return key


async def _publish_team(workspace_id: str, res: starter.StarterResult) -> None:
    for p in res.created:
        await events.publish(workspace_id, "agent.upsert", {"agent_id": p.agent_id, "name": p.name})


async def _branch(db: AsyncSession, workspace_id: str, branch_id: str) -> Branch:
    b = await db.get(Branch, branch_id)
    if b is None or b.workspace_id != workspace_id:
        raise api_error(status.HTTP_404_NOT_FOUND, "branch_not_found", "That branch is not here.")
    return b


async def _reload(db: AsyncSession, branch_id: str) -> Branch:
    """Fresh load after commit, so server defaults and the department list are populated
    eagerly (async sessions cannot lazy-load on attribute access)."""
    b = await db.scalar(
        select(Branch).where(Branch.id == branch_id).execution_options(populate_existing=True)
    )
    assert b is not None
    return b


async def _department(db: AsyncSession, workspace_id: str, dept_id: str) -> Department:
    d = await db.get(Department, dept_id)
    if d is None or d.workspace_id != workspace_id:
        raise api_error(
            status.HTTP_404_NOT_FOUND, "department_not_found", "That department is not here."
        )
    return d


def _name(raw: str) -> str:
    """P111: an organization's name in capitals, trimmed, single spaces (org/names.py)."""
    name = org_name(raw)
    if not name:
        raise api_error(status.HTTP_400_BAD_REQUEST, "name_required", "Give the company a name.")
    return name


async def _prima_link(principal: Principal, db: AsyncSession, b: Branch) -> None:
    """P111: a new organization is linked to its Prima company of the same name (the owner
    adds it to Prima with its SSM details from the Organization page otherwise). Never fails
    the create: Prima's answer is saved as the organization's Prima link state."""
    if org_link.on and prima_client.enabled(principal.workspace_id):
        await org_link.link(
            db, principal.workspace_id, b, actor=principal.actor, actor_user_id=principal.user.id
        )


async def _unique_slug(
    db: AsyncSession, model, scope_col, scope_val: str, name: str, fallback: str
) -> str:
    base = slugify(name, fallback)
    slug, n = base, 2
    while await db.scalar(
        select(func.count()).select_from(model).where(scope_col == scope_val, model.slug == slug)
    ):
        slug, n = f"{base}-{n}", n + 1
    return slug


@router.get("/branches")
async def list_branches(
    principal: Principal = Depends(require("read")), db: AsyncSession = Depends(get_db)
) -> list[BranchOut]:
    q = select(Branch).where(Branch.workspace_id == principal.workspace_id)
    sc = principal.scope
    if not sc.everything:
        from ...knowledge import area

        # P212: and the companies their Prima post opens in the Library.
        opened = area.of(principal)
        given = sorted(opened.browses) if opened is not None else []
        # Office roles see their own company only: not the other companies' names or
        # settings (the switcher showed only theirs, but the list held every one).
        from ...knowledge import grants

        g = grants.of(principal)  # P144: and the companies given to them in the Library
        if g is None or not g.all_companies:
            given += sorted(g.companies) if g is not None else []
            q = q.where(
                or_(sc.branch_col(Branch.id), Branch.id.in_(given))
                if given
                else sc.branch_col(Branch.id)  # P98: each of their companies
            )
    rows = (await db.scalars(q.order_by(Branch.created_at))).all()
    return [_branch_out(b) for b in rows]


@router.get("/branches/starter-teams")
async def starter_teams(_: Principal = Depends(require("read"))) -> list[dict]:
    """Industries and the ready-made AI team each brings, for the "Add company" preview."""
    return starter.catalog()


@router.post("/branches/{branch_id}/starter-team")
async def add_starter_team(
    branch_id: str,
    body: StarterTeamIn,
    principal: Principal = Depends(require("org.manage")),
    db: AsyncSession = Depends(get_db),
) -> dict:
    """Add (or top up) a company's starter team. Idempotent: roles it has are skipped."""
    b = await _branch(db, principal.workspace_id, branch_id)
    industry = _industry(body.industry)
    if not b.industry:
        b.industry = industry
    res = await starter.add_starter_team(db, b, industry, principal.actor)
    await db.commit()
    await _publish_team(principal.workspace_id, res)
    return {**res.public(), "branch": _branch_out(await _reload(db, b.id)).model_dump()}


@router.post("/branches", status_code=status.HTTP_201_CREATED)
async def create_branch(
    body: BranchCreateIn,
    principal: Principal = Depends(require("org.manage")),
    db: AsyncSession = Depends(get_db),
) -> BranchOut:
    await mirror.guard(db, principal.workspace_id)  # P132: kept in Prima
    industry = _industry(body.industry) if body.industry or body.starter_team else ""
    name = _name(body.name)
    slug = await _unique_slug(
        db, Branch, Branch.workspace_id, principal.workspace_id, name, "branch"
    )
    b = Branch(
        workspace_id=principal.workspace_id,
        name=name,
        slug=slug,
        color=body.color,
        isolated=body.isolated,
        industry=industry,
    )
    db.add(b)
    await db.flush()
    seeded = DEFAULT_DEPARTMENTS if body.seed_departments else ()
    db.add_all(
        Department(
            workspace_id=principal.workspace_id, branch_id=b.id, name=n, slug=slugify(n), position=i
        )
        for i, n in enumerate(seeded)
    )
    await audit.record(
        db,
        principal.workspace_id,
        principal.actor,
        "branch.created",
        target=b.id,
        after={"name": name, "departments": len(seeded), "industry": industry or None},
    )
    await db.commit()
    privacy.invalidate(principal.workspace_id)  # the new company's name is masked at once
    bid = b.id  # kept: a Prima refusal rolls back, which expires `b`
    await _prima_link(principal, db, await _reload(db, bid))
    if not body.starter_team:
        return _branch_out(await _reload(db, bid))
    # The team goes in after the branch is saved, so the departments it reuses exist.
    res = await starter.add_starter_team(db, await _reload(db, bid), industry, principal.actor)
    await db.commit()
    await _publish_team(principal.workspace_id, res)
    out = _branch_out(await _reload(db, bid))
    out.starter = res.public()
    return out


@router.patch("/branches/{branch_id}")
async def update_branch(
    branch_id: str,
    body: BranchUpdateIn,
    principal: Principal = Depends(require("org.manage")),
    db: AsyncSession = Depends(get_db),
) -> BranchOut:
    # P132: the name is Prima's; colour, privacy and data level stay the office's own.
    await mirror.guard(db, principal.workspace_id, allow=body.name is None)
    b = await _branch(db, principal.workspace_id, branch_id)
    before = {
        "name": b.name,
        "color": b.color,
        "isolated": b.isolated,
        "data_level": b.data_level,
    }
    if body.name is not None:
        b.name = _name(body.name)
    if body.color is not None:
        b.color = body.color
    if body.isolated is not None:
        b.isolated = body.isolated
    if body.data_level is not None:
        b.data_level = body.data_level  # P33: which AI providers may see its work
    after = {"name": b.name, "color": b.color, "isolated": b.isolated, "data_level": b.data_level}
    await audit.record(
        db,
        principal.workspace_id,
        principal.actor,
        "branch.updated",
        target=b.id,
        before=before,
        after=after,
    )
    await db.commit()
    privacy.invalidate(principal.workspace_id)  # a renamed company is masked by its new name
    if b.name != before["name"] and org_link.on and prima_client.enabled(principal.workspace_id):
        # P111: its Prima company follows when it is this organization by name; an
        # organization not linked yet is linked when its new name is a Prima company's.
        fresh = await _reload(db, branch_id)
        if prima_client.company_map(await db.get(Workspace, principal.workspace_id)).get(branch_id):
            await org_link.follow_rename(
                db, principal.workspace_id, fresh, before["name"],
                actor=principal.actor, actor_user_id=principal.user.id,
            )  # fmt: skip
        else:
            await _prima_link(principal, db, fresh)
    return _branch_out(await _reload(db, branch_id))


@router.delete("/branches/{branch_id}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_branch(
    branch_id: str,
    principal: Principal = Depends(require("org.manage")),
    db: AsyncSession = Depends(get_db),
) -> Response:
    await mirror.guard(db, principal.workspace_id)  # P132: kept in Prima
    b = await _branch(db, principal.workspace_id, branch_id)
    before = {"name": b.name, "departments": len(b.departments)}
    await db.delete(b)
    await audit.record(
        db,
        principal.workspace_id,
        principal.actor,
        "branch.deleted",
        target=branch_id,
        before=before,
    )
    await db.commit()
    return Response(status_code=status.HTTP_204_NO_CONTENT)


@router.post("/branches/{branch_id}/departments", status_code=status.HTTP_201_CREATED)
async def create_department(
    branch_id: str,
    body: DepartmentCreateIn,
    principal: Principal = Depends(require("org.manage")),
    db: AsyncSession = Depends(get_db),
) -> DepartmentOut:
    await mirror.guard(db, principal.workspace_id)  # P132: kept in Prima
    b = await _branch(db, principal.workspace_id, branch_id)
    name = spaced(body.name)  # P111: departments keep their case (org/names.py)
    slug = await _unique_slug(db, Department, Department.branch_id, b.id, name, "department")
    position = (max((d.position for d in b.departments), default=-1)) + 1
    d = Department(
        workspace_id=principal.workspace_id, branch_id=b.id, name=name, slug=slug, position=position
    )
    db.add(d)
    await db.flush()
    await audit.record(
        db,
        principal.workspace_id,
        principal.actor,
        "department.created",
        target=d.id,
        after={"name": name, "branch": b.name},
    )
    try:
        await db.commit()
    except IntegrityError as e:
        raise api_error(
            status.HTTP_409_CONFLICT,
            "department_exists",
            "{branch} already has a department called {name}.",
            branch=b.name,
            name=name,
        ) from e
    return _dept_out(d)


@router.patch("/departments/{dept_id}")
async def update_department(
    dept_id: str,
    body: DepartmentUpdateIn,
    principal: Principal = Depends(require("org.manage")),
    db: AsyncSession = Depends(get_db),
) -> DepartmentOut:
    # P132: the name is Prima's; the order on screen stays the office's own.
    await mirror.guard(db, principal.workspace_id, allow=body.name is None)
    d = await _department(db, principal.workspace_id, dept_id)
    before = {"name": d.name, "position": d.position}
    if body.name is not None:
        d.name = spaced(body.name)
    if body.position is not None:
        d.position = body.position
    await audit.record(
        db,
        principal.workspace_id,
        principal.actor,
        "department.updated",
        target=d.id,
        before=before,
        after={"name": d.name, "position": d.position},
    )
    await db.commit()
    return _dept_out(d)


@router.delete("/departments/{dept_id}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_department(
    dept_id: str,
    principal: Principal = Depends(require("org.manage")),
    db: AsyncSession = Depends(get_db),
) -> Response:
    await mirror.guard(db, principal.workspace_id)  # P132: kept in Prima
    d = await _department(db, principal.workspace_id, dept_id)
    before = {"name": d.name, "branch_id": d.branch_id}
    await db.delete(d)
    await audit.record(
        db,
        principal.workspace_id,
        principal.actor,
        "department.deleted",
        target=dept_id,
        before=before,
    )
    await db.commit()
    return Response(status_code=status.HTTP_204_NO_CONTENT)

from fastapi import APIRouter, BackgroundTasks, Depends, HTTPException, Query, Response, status
from sqlalchemy import (
    ColumnElement,
    Select,
    and_,
    delete,
    func,
    literal,
    or_,
    select,
    true,
    union_all,
)
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import aliased

from ...assistants import access as assistant_access
from ...core.access import ACCESS, AGENTIC, DOCS, docs_given, is_prima_only
from ...core.db import get_db
from ...core.security import (
    HELD_ROLE,
    HIGH_ROLES,
    ROLES,
    SCOPED_ROLES,
    acting_for,
    can,
    hash_password,
    personal_overrides,
    role_permissions,
    temp_password,
)
from ...i18n import Msg, current_lang, render
from ...i18n.labels import role_label
from ...knowledge import grants as library_grants
from ...knowledge import library_units
from ...models import (
    Agent,
    AuthSession,
    Branch,
    CustomRole,
    Department,
    DepartmentHead,
    Membership,
    PrimaLink,
    PushSubscription,
    User,
)
from ...org import heads as dept_heads
from ...org import hierarchy as org_chart
from ...prima import autolink, mirror, modules, org_sync, screen_access
from ...prima import client as prima_client
from ...prima.client import PrimaError
from ...services import audit, events, identity
from ...teams import people
from ...teams.branches import member_in_branches, ordered, set_branches
from ..deps import Principal, api_error, current_principal, is_developer, require
from ..schemas import (
    BranchRef,
    DepartmentRef,
    HierarchyOut,
    HierarchyPerson,
    LibraryAccessIn,
    LibraryGrants,
    MemberCreateIn,
    MemberCreateOut,
    MemberOut,
    MembersBulkIn,
    MembersBulkOut,
    MembersBulkResult,
    MembersPageOut,
    MembersSummary,
    MemberTeamIn,
    MemberUpdateIn,
    MyHierarchyOut,
    PrimaAccessIn,
    TempPasswordOut,
)

router = APIRouter(prefix="/api/members", tags=["members"])


# P9: what a branch manager or HOD may hand out to their own people ("team.manage").
TEAM_ROLES = {
    "branch_manager": {"hod", "supervisor", "staff"},
    "group_hod": {"hod", "supervisor", "staff"},  # P120
    "hod": {"supervisor", "staff"},
}


def _out(
    m: Membership,
    names: dict[str, str] | None = None,
    agents: dict[str, int] | None = None,
    org: "Org | None" = None,
) -> MemberOut:
    u = m.user
    names = names or {}
    org = org or Org()
    cr = org.custom_of(m)  # P159
    return MemberOut(
        reports_to_user_id=m.reports_to_user_id,
        reports_to_name=org.people.get(m.reports_to_user_id or ""),
        heads_department=bool(m.heads_department),
        manages=org.manages.get(u.id, 0),
        branch_id=m.branch_id,
        branch_name=names.get(m.branch_id or ""),
        branches=[BranchRef(id=b, name=names.get(b, "")) for b in m.branch_ids],
        department_id=m.department_id,
        department_name=names.get(m.department_id or ""),
        agents=(agents or {}).get(u.id, 0),
        user_id=u.id,
        email=u.email,
        name=u.name,
        role=m.role,  # type: ignore[arg-type]
        is_active=u.is_active,
        must_change_password=u.must_change_password,
        last_login_at=u.last_login_at,
        joined_at=m.created_at,
        microsoft=bool(m.ms_oid),
        access="prima_only" if is_prima_only(m.access, m.role) else "agentic",
        prima_modules=None if m.role == "owner" else m.prima_modules,
        prima_department=None if m.role == "owner" else m.prima_department,  # type: ignore[arg-type]
        head_of=[
            DepartmentRef(id=d, name=dn, branch_id=b, branch_name=bn)
            for d, dn, b, bn in org.heads.get(u.id, [])
        ],
        library_scope=m.library_scope or "company",  # type: ignore[arg-type]
        uploads_for_others=bool(m.uploads_for_others),
        library_grants=_grants_out(m),
        job_title=m.job_title,
        position_id=m.position_id,  # P145
        work_email=m.work_email,
        **_own_access(m),  # P150
        docs_screens=[
            d
            for d in DOCS
            if d in docs_given(m.access, m.role, m.prima_modules, m.prima_screens, cr)
        ],
        # P159: the custom role they follow.
        custom_role_id=cr.id if cr is not None else None,
        custom_role_name=cr.name if cr is not None else None,
        # P179p: their Prima post (the post role they follow) and their own Prima account.
        prima_post=cr.prima_post if cr is not None else None,
        prima_user_id=org.links.get(u.id),
    )


def _own_access(m: Membership) -> dict[str, list[str]]:
    """P150: their own Prima screens (added, hidden) and office permissions (given, taken)."""
    if m.role == "owner":
        return {}
    add, hide = modules.screens_of(m.prima_screens) if m.prima_modules is None else ([], [])
    grant, revoke = personal_overrides(m.permission_overrides)
    return {
        "prima_add": add,
        "prima_hide": hide,
        "permission_grant": sorted(grant),
        "permission_revoke": sorted(revoke),
    }


def _grants_out(m: Membership) -> LibraryGrants | None:
    """P144: the extra Library access given to them, as the Members page sends it back."""
    g = library_grants.parse(m.library_grants)
    return LibraryGrants(**g.shown()) if g is not None else None


class Org:
    """P97: managers' names and how many report to each, for member rows (two queries)."""

    def __init__(
        self,
        people_: dict[str, str] | None = None,
        manages: dict[str, int] | None = None,
        heads: dict[str, list] | None = None,
        custom: dict[str, CustomRole] | None = None,
        links: dict[str, str] | None = None,
    ):
        self.people = people_ or {}
        self.manages = manages or {}
        self.heads = heads or {}  # P109: the departments each heads
        self.custom = custom or {}  # P159: the custom roles they follow, by id
        self.links = links or {}  # P179p: their own Prima account, by user id

    def custom_of(self, m: Membership) -> CustomRole | None:
        """P159: the custom role this member follows (never an owner's)."""
        if not m.custom_role_id or m.role == "owner":
            return None
        return self.custom.get(m.custom_role_id)

    @classmethod
    async def load(cls, db: AsyncSession, ws: str, rows: list[Membership]) -> "Org":
        bosses = {m.reports_to_user_id for m in rows if m.reports_to_user_id}
        ids = [m.user_id for m in rows]
        manages = (
            dict(
                (
                    await db.execute(
                        select(Membership.reports_to_user_id, func.count())
                        .where(
                            Membership.workspace_id == ws,
                            Membership.reports_to_user_id.in_(ids),
                        )
                        .group_by(Membership.reports_to_user_id)
                    )
                ).all()
            )
            if ids
            else {}
        )
        wanted = sorted({m.custom_role_id for m in rows if m.custom_role_id})
        custom = (
            {
                c.id: c
                for c in (
                    await db.scalars(
                        select(CustomRole).where(
                            CustomRole.workspace_id == ws, CustomRole.id.in_(wanted)
                        )
                    )
                ).all()
            }
            if wanted
            else {}
        )
        links = (
            dict(
                (
                    await db.execute(
                        select(PrimaLink.user_id, PrimaLink.prima_user_id).where(
                            PrimaLink.workspace_id == ws, PrimaLink.user_id.in_(ids)
                        )
                    )
                ).all()
            )
            if ids
            else {}
        )
        return cls(
            await people.names(db, bosses),
            manages,
            await dept_heads.heads_of(db, ws, ids),
            custom,
            links,
        )


async def _membership(db: AsyncSession, workspace_id: str, user_id: str) -> Membership:
    m = await db.get(Membership, (workspace_id, user_id))
    if m is None:
        raise api_error(status.HTTP_404_NOT_FOUND, "member_not_found", "That member is not here.")
    return m


async def _owner_count(db: AsyncSession, workspace_id: str) -> int:
    return (
        await db.scalar(
            select(func.count())
            .select_from(Membership)
            .where(Membership.workspace_id == workspace_id, Membership.role == "owner")
        )
        or 0
    )


def _check_can_touch(actor: Principal, target_role: str, new_role: str | None = None) -> None:
    """Only owners may grant, change or remove the owner role. A branch manager or HOD
    (team.manage) may only touch the roles below them."""
    touches_owner = target_role == "owner" or new_role == "owner"
    if touches_owner and not can(actor.role, "members.assign_owner"):
        raise api_error(
            status.HTTP_403_FORBIDDEN, "owner_only", "Only an owner can change owner access."
        )
    if can(actor.role, "members.manage") and not all(
        within_own(actor, r) for r in (target_role, new_role) if r is not None
    ):
        raise api_error(
            status.HTTP_403_FORBIDDEN,
            "more_access",
            "You cannot give or change a role that has more access than your own.",
        )
    if not can(actor.role, "members.manage"):
        allowed = TEAM_ROLES.get(actor.role, set())
        if target_role not in allowed or (new_role is not None and new_role not in allowed):
            raise api_error(
                status.HTTP_403_FORBIDDEN,
                "forbidden",
                "You can add and change only {roles} members.",
                roles=Msg(
                    ", ".join("{" + r + "}" for r in sorted(allowed)),
                    **{r: role_label(r) for r in allowed},
                ),
            )


# P92: what a role may hold that gives no power over anyone else (their own AI and logins).
_PERSONAL = frozenset({"agents.own", "vault.own"})


def within_own(actor: Principal, role: str) -> bool:
    """P92: nobody but an owner gives a role (or changes someone in a role) with more access
    than their own, so management cannot make an admin to reach the AI engine. Managing all
    members includes managing a team (team.manage)."""
    if role in HIGH_ROLES and not high_ok(actor.role):
        return False  # P125: IT support (or a change approved for them) never reaches these
    if actor.role == "owner":
        return True
    mine = set(role_permissions(actor.role))
    if "members.manage" in mine:
        mine.add("team.manage")
    return role_permissions(role) - _PERSONAL <= mine


def high_ok(role: str) -> bool:
    """P125: whether someone in `role` may give the owner, global admin or IT support roles or
    change people in them: never IT support, and never a change run on IT support's behalf
    (an approved request: core/security.acting_for)."""
    behalf = acting_for()
    return role != HELD_ROLE and (behalf is None or behalf[0] != HELD_ROLE)


def assignable_roles(actor: Principal) -> list[str]:
    return assignable_for(actor.role)


def assignable_for(role: str) -> list[str]:
    """The roles someone in `role` may give (as _check_can_touch decides), in the app's
    order. Follows this request's role access (core/security.use_settings)."""
    if can(role, "members.manage"):
        mine = set(role_permissions(role)) | {"team.manage"}
        return [
            r
            for r in ROLES
            if (r not in HIGH_ROLES or high_ok(role))
            and (
                (r == "owner" and can(role, "members.assign_owner"))
                or (r != "owner" and (role == "owner" or role_permissions(r) - _PERSONAL <= mine))
            )
        ]
    allowed = TEAM_ROLES.get(role, set())
    return [r for r in ROLES if r in allowed]


def people_manager():
    async def checker(principal: Principal = Depends(current_principal)) -> Principal:
        if not (can(principal.role, "members.manage") or can(principal.role, "team.manage")):
            raise api_error(
                status.HTTP_403_FORBIDDEN,
                "forbidden",
                "Your role ({role}) cannot manage members.",
                role=role_label(principal.role),
            )
        return principal

    return checker


async def _placement(
    db: AsyncSession,
    principal: Principal,
    role: str,
    branch_id: str | None,
    department_id: str | None,
    branch_ids: list[str] | None = None,
) -> tuple[str | None, str | None, list[str]]:
    """Check (and complete) where a scoped member sits: (home branch, department, every
    branch they work in, home first). Workspace roles sit nowhere. P98: `branch_ids` are all
    their branches; the home is the department's branch, else `branch_id`, else the first."""
    if role not in SCOPED_ROLES:
        return None, None, []
    if not branch_id and branch_ids:
        branch_id = next((b for b in branch_ids if b), None)
    if department_id:
        d = await db.get(Department, department_id)
        if d is None or d.workspace_id != principal.workspace_id:
            raise api_error(
                status.HTTP_400_BAD_REQUEST, "bad_department", "Pick a department from here."
            )
        branch_id = d.branch_id
    every = ordered(branch_id, branch_ids or [])
    if len(every) > 100:
        raise api_error(
            status.HTTP_422_UNPROCESSABLE_CONTENT, "too_many_branches", "Pick up to 100 branches."
        )
    for bid in every:
        b = await db.get(Branch, bid)
        if b is None or b.workspace_id != principal.workspace_id:
            raise api_error(status.HTTP_400_BAD_REQUEST, "bad_branch", "Pick a branch from here.")
    if role == "branch_manager" and not branch_id:
        raise api_error(
            status.HTTP_422_UNPROCESSABLE_CONTENT,
            "branch_required",
            "A branch manager needs a branch.",
        )
    if role == "group_hod" and not branch_id:
        raise api_error(
            status.HTTP_422_UNPROCESSABLE_CONTENT,
            "branch_required",
            "A group HOD needs at least one company.",
        )
    if role in ("hod", "supervisor") and not department_id:
        raise api_error(
            status.HTTP_422_UNPROCESSABLE_CONTENT,
            "department_required",
            "A head of department or supervisor needs a department.",
        )
    if role == "staff" and not branch_id:
        raise api_error(
            status.HTTP_422_UNPROCESSABLE_CONTENT,
            "branch_required",
            "Staff need a branch (their own agents are placed there).",
        )
    sc = principal.scope
    # P98: a scoped manager places people only in their own branches (each of them).
    if not sc.everything and (
        not all(sc.in_branch(b) for b in every)
        or (sc.kind == "department" and department_id != sc.department_id)
    ):
        raise api_error(
            status.HTTP_403_FORBIDDEN,
            "outside_scope",
            "You can only add people to {where}.",
            where=sc.label,
        )
    return branch_id, department_id, every


def _member_in_scope(principal: Principal, m: Membership) -> bool:
    sc = principal.scope
    if sc.everything or m.user_id == principal.user.id:
        return True
    if sc.kind == "branch":  # P98: they work in one of the manager's branches
        return any(sc.in_branch(b) for b in m.branch_ids)
    if sc.kind == "department":
        return m.department_id == sc.department_id
    return False


async def _names(db: AsyncSession, ws: str) -> dict[str, str]:
    """Every company's and department's name by id (P148b: one query, it was two)."""
    rows = await db.execute(
        union_all(
            select(Branch.id, Branch.name, literal(0).label("k")).where(Branch.workspace_id == ws),
            select(Department.id, Department.name, literal(1).label("k")).where(
                Department.workspace_id == ws
            ),
        )
    )
    # Companies first, then departments over them (as before, should an id ever repeat).
    out: dict[str, str] = {}
    for i, n, _k in sorted(rows.all(), key=lambda r: r[2]):
        out[i] = n
    return out


def _not_hidden() -> ColumnElement[bool]:
    """P172: exclude hidden internal accounts (auditors) from a Membership query that does not
    join User. Where User is already joined, use ``User.hidden.is_(False)`` instead."""
    return Membership.user_id.not_in(select(User.id).where(User.hidden.is_(True)))


def _scope_where(principal: Principal) -> ColumnElement[bool]:
    """_member_in_scope in SQL, for the paged list (P82)."""
    sc = principal.scope
    if sc.everything:
        return true()
    me = Membership.user_id == principal.user.id
    if sc.kind == "branch":
        return or_(me, member_in_branches(sc.branch_ids))
    if sc.kind == "department":
        return or_(me, Membership.department_id == sc.department_id)
    return me


def _team_where(ws: str, team: str) -> ColumnElement[bool]:
    """P109: heads (head a department), managers (people report to them), unplaced (report to
    no one), or a manager's id (the people who report to them)."""
    if team == "heads":
        return Membership.user_id.in_(
            select(DepartmentHead.user_id).where(DepartmentHead.workspace_id == ws)
        )
    if team == "managers":
        return Membership.user_id.in_(
            select(Membership.reports_to_user_id).where(
                Membership.workspace_id == ws, Membership.reports_to_user_id.is_not(None)
            )
        )
    if team == "unplaced":
        return Membership.reports_to_user_id.is_(None)
    return Membership.reports_to_user_id == team


def _agent_counts(principal: Principal, user_ids: list[str] | None = None) -> Select:
    q = select(Agent.owner_user_id, func.count()).where(
        Agent.workspace_id == principal.workspace_id,
        Agent.owner_user_id.is_not(None),
        Agent.status != "retired",
        Agent.clone_of.is_(None),
    )
    if user_ids is not None:
        q = q.where(Agent.owner_user_id.in_(user_ids))
    return q.group_by(Agent.owner_user_id)


# P82: what the Members table filters and sorts by.
STATUSES = ("active", "pending", "disabled")
SORTS = ("name", "email", "role", "company", "department", "last_seen", "joined")
PAGE_SIZES = (25, 50, 100)


def _status_where(value: str) -> ColumnElement[bool]:
    """active: signs in with their own password; pending: still on the one-time password;
    disabled: the account is off (a go-live reset left them with no workspace)."""
    if value == "disabled":
        return User.is_active.is_(False)
    if value == "pending":
        return and_(User.is_active.is_(True), User.must_change_password.is_(True))
    return and_(User.is_active.is_(True), User.must_change_password.is_(False))


async def _summary(db: AsyncSession, principal: Principal) -> MembersSummary:
    base = and_(
        Membership.workspace_id == principal.workspace_id, _scope_where(principal), _not_hidden()
    )
    roles = {
        r: n
        for r, n in (
            await db.execute(
                select(Membership.role, func.count()).where(base).group_by(Membership.role)
            )
        ).all()
    }
    temp, ms = (
        await db.execute(
            select(
                func.count().filter(User.must_change_password.is_(True)),
                func.count().filter(Membership.ms_oid.is_not(None)),
            )
            .select_from(Membership)
            .join(User, User.id == Membership.user_id)
            .where(base)
        )
    ).one()
    in_scope = select(Membership.user_id).where(base)
    agents = await db.scalar(
        select(func.count()).where(
            Agent.workspace_id == principal.workspace_id,
            Agent.owner_user_id.in_(in_scope),
            Agent.status != "retired",
            Agent.clone_of.is_(None),
        )
    )
    return MembersSummary(
        members=sum(roles.values()),
        owners_admins=roles.get("owner", 0) + roles.get("admin", 0),
        temp_password=temp or 0,
        microsoft=ms or 0,
        agents=agents or 0,
        roles=roles,
    )


@router.get("")
async def list_members(
    page: int | None = Query(default=None, ge=1, le=100_000),
    page_size: int = Query(default=25),
    q: str = Query(default="", max_length=200),
    company: str = Query(default="", max_length=40),
    department: str = Query(default="", max_length=40),
    role: str = Query(default="", max_length=20),
    custom_role: str = Query(default="", max_length=40),
    manager: str = Query(default="", max_length=40),
    team: str = Query(default="", max_length=40),
    status_: str = Query(default="", alias="status", max_length=20),
    sort: str = Query(default="name", max_length=20),
    dir: str = Query(default="asc", max_length=4),
    principal: Principal = Depends(require("read")),
    db: AsyncSession = Depends(get_db),
) -> list[MemberOut] | MembersPageOut:
    """Everyone the reader may see. With `page` (P82): one page of the Members table, with
    search (name or email), filters (company: a branch id or "none"; role; status) and a sort,
    the total that matches and the summary of the whole list. Without it, the plain list every
    other screen (people pickers) has always read."""
    ws = principal.workspace_id
    if page is None:
        rows = (
            await db.scalars(
                select(Membership)
                .where(Membership.workspace_id == ws)
                .order_by(Membership.created_at)
            )
        ).all()
        agents = {uid: n for uid, n in (await db.execute(_agent_counts(principal))).all() if uid}
        names = await _names(db, ws)
        seen = [m for m in rows if _member_in_scope(principal, m)]
        org = await Org.load(db, ws, seen)
        return [_out(m, names, agents, org) for m in seen]

    if page_size not in PAGE_SIZES:
        raise api_error(
            status.HTTP_422_UNPROCESSABLE_CONTENT, "bad_page_size", "Show 25, 50 or 100 a page."
        )
    where = [Membership.workspace_id == ws, _scope_where(principal), User.hidden.is_(False)]
    words = q.strip().lower()
    if words:
        like = "%" + words.replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_") + "%"
        where.append(
            or_(
                func.lower(User.name).like(like, escape="\\"),
                func.lower(User.email).like(like, escape="\\"),
            )
        )
    if company == "none":
        where.append(Membership.branch_id.is_(None))
    elif company:  # P98: anyone who works there (home or not)
        where.append(member_in_branches([company]))
    if department:
        where.append(Membership.department_id == department)
    if role:
        where.append(Membership.role == role)
    if custom_role == "none":  # P159: the custom role they follow ("none": none)
        where.append(Membership.custom_role_id.is_(None))
    elif custom_role:
        where.append(Membership.custom_role_id == custom_role)
    if manager == "none":
        where.append(Membership.reports_to_user_id.is_(None))
    elif manager:
        where.append(Membership.reports_to_user_id == manager)
    if team:  # P109: the "Team" filter
        where.append(_team_where(ws, team))
    if status_ in STATUSES:
        where.append(_status_where(status_))
    branch = aliased(Branch)
    dept = aliased(Department)
    key = sort if sort in SORTS else "name"
    desc = dir == "desc"
    # Empty values (no company, never signed in) always go last, either way round.
    col = {
        "name": func.lower(User.name),
        "email": User.email,
        "role": Membership.role,
        "company": func.lower(branch.name),
        "department": func.lower(dept.name),
        "last_seen": User.last_login_at,
        "joined": Membership.created_at,
    }[key]
    order = [(col.desc() if desc else col.asc()).nulls_last()]
    if key != "name":
        order.append(func.lower(User.name).asc())
    order.append(User.id.asc())  # a stable order across pages
    base = (
        select(Membership)
        .join(User, User.id == Membership.user_id)
        .outerjoin(branch, branch.id == Membership.branch_id)
        .outerjoin(dept, dept.id == Membership.department_id)
        .where(*where)
    )
    total = await db.scalar(select(func.count()).select_from(base.subquery())) or 0
    rows = (
        await db.scalars(base.order_by(*order).offset((page - 1) * page_size).limit(page_size))
    ).all()
    ids = [m.user_id for m in rows]
    agents = (
        {uid: n for uid, n in (await db.execute(_agent_counts(principal, ids))).all() if uid}
        if ids
        else {}
    )
    names = await _names(db, ws)
    org = await Org.load(db, ws, list(rows))
    return MembersPageOut(
        items=[_out(m, names, agents, org) for m in rows],
        total=total,
        page=page,
        page_size=page_size,
        summary=await _summary(db, principal),
    )


# ---------------------------------------------------------------- P111 the organization chart


class _Chart:
    """Everyone here with who they report to, loaded once (org/hierarchy.py)."""

    def __init__(self, rows: list[Membership], names: dict[str, str]):
        self.by = {m.user_id: m for m in rows}
        self.parent = {m.user_id: m.reports_to_user_id for m in rows}
        self.children = org_chart.children_of(self.parent)
        self.names = names

    @classmethod
    async def load(cls, db: AsyncSession, ws: str) -> "_Chart":
        rows = (
            await db.scalars(
                select(Membership)
                .join(User, User.id == Membership.user_id)
                .where(Membership.workspace_id == ws, User.hidden.is_(False))
                .order_by(func.lower(User.name), User.id)
            )
        ).all()
        return cls(list(rows), await _names(db, ws))

    def person(
        self, uid: str, limited: bool, shown: set[str] | None = None, editable: bool = False
    ) -> HierarchyPerson:
        m = self.by[uid]
        boss = m.reports_to_user_id if m.reports_to_user_id in self.by else None
        place = {
            "branch_id": m.branch_id,
            "branch_name": self.names.get(m.branch_id or ""),
            "department_id": m.department_id,
            "department_name": self.names.get(m.department_id or ""),
        }
        if limited:
            return HierarchyPerson(
                user_id=uid,
                name=m.user.name,
                job_title=m.job_title,
                reports_to_user_id=boss,
                is_active=m.user.is_active,
                limited=True,
                **place,
            )
        unseen = shown is not None and boss is not None and boss not in shown
        return HierarchyPerson(
            user_id=uid,
            name=m.user.name,
            job_title=m.job_title,
            role=m.role,  # type: ignore[arg-type]
            branch_ids=m.branch_ids,
            reports_to_user_id=boss,
            reports_to_name=self.by[boss].user.name if unseen and boss else None,
            direct_reports=len(self.children.get(uid, [])),
            heads_department=bool(m.heads_department),
            is_active=m.user.is_active,
            editable=editable,
            **place,
        )

    def visible(self, principal: Principal) -> tuple[set[str], set[str]]:
        """(shown in full, shown by name, title, company and department only). P113: everyone
        sees the whole organization: their own part in full (org_chart.visible), everyone else
        limited; a switched-off account outside their part only when it is above them."""
        in_scope = [uid for uid, m in self.by.items() if _member_in_scope(principal, m)]
        full, above = org_chart.visible(self.parent, in_scope, principal.user.id)
        full &= self.by.keys()
        limited = {
            uid
            for uid, m in self.by.items()
            if uid not in full and (m.user.is_active or uid in above)
        }
        return full, limited

    def editable(self, principal: Principal) -> set[str]:
        """P113: whose line and job title this reader may change (set_manager's rules)."""
        kind = _line_scope(principal)
        if kind is None:
            return set()
        above = set(org_chart.chain_up(self.parent, principal.user.id))
        out = set()
        for uid, m in self.by.items():
            if not _member_in_scope(principal, m) or not _touches(principal, m.role):
                continue
            if kind != "all" and (uid == principal.user.id or uid in above):
                continue  # never their own line
            out.add(uid)
        return out


@router.get("/hierarchy")
async def hierarchy(
    principal: Principal = Depends(require("read")),
    db: AsyncSession = Depends(get_db),
) -> HierarchyOut:
    """P111: the organization chart. P113 (Fitri, 18 Nov 2026: "make it available for all
    staff ... for hq, branch manager, admins, HOD they can edit, only lower than that just
    view only"): every member sees the whole organization, their own part in full and
    everyone else by name, job title, company and department only (no role, no counts).
    `editable` marks whose line the reader may change (owners, admins, management and HR:
    the workspace; branch managers and HODs: their branch or department)."""
    chart = await _Chart.load(db, principal.workspace_id)
    full, limited = chart.visible(principal)
    shown = full | limited
    editable = chart.editable(principal)
    people_ = [
        chart.person(uid, uid in limited, shown, uid in editable)
        for uid in chart.by
        if uid in shown
    ]
    edit_scope = _line_scope(principal)
    return HierarchyOut(
        people=people_,
        me=principal.user.id,
        can_edit=edit_scope is not None,
        whole=principal.scope.everything,
        edit_scope=edit_scope,  # type: ignore[arg-type]
    )


LINE_SHOWN = 400  # P120: people of my line sent to My workspace


@router.get("/hierarchy/mine")
async def my_hierarchy(
    principal: Principal = Depends(require("read")),
    db: AsyncSession = Depends(get_db),
) -> MyHierarchyOut:
    """P111: My workspace: my managers up to the top (my own manager first; name, title,
    company and department only) and the people who report to me."""
    chart = await _Chart.load(db, principal.workspace_id)
    me = principal.user.id
    if me not in chart.by:
        raise api_error(status.HTTP_404_NOT_FOUND, "member_not_found", "That member is not here.")
    full, _ = chart.visible(principal)
    chain = org_chart.chain_up(chart.parent, me)
    reports = chart.children.get(me, [])
    below = org_chart.below(chart.children, me)
    # P120: the whole line under me, nearest first (a breadth-first walk keeps every manager
    # ahead of their people, so a cut list still builds a tree).
    line: list[str] = []
    seen, frontier = {me}, list(reports)
    while frontier and len(line) < LINE_SHOWN:
        nxt: list[str] = []
        for uid in frontier:
            if uid in seen or uid not in chart.by:
                continue
            seen.add(uid)
            line.append(uid)
            nxt.extend(chart.children.get(uid, []))
        frontier = nxt
    return MyHierarchyOut(
        me=chart.person(me, False),
        chain=[chart.person(uid, uid not in full) for uid in chain],
        reports=[chart.person(uid, False) for uid in reports],
        below=len(below),
        line=[chart.person(uid, False) for uid in line[:LINE_SHOWN]],
    )


async def add_one(
    db: AsyncSession,
    principal: Principal,
    *,
    email: str,
    name: str,
    role: str,
    branch_id: str | None,
    department_id: str | None,
    via: str | None = None,
    branch_ids: list[str] | None = None,
    access: str = AGENTIC,
    prima_modules: list[str] | None = None,
    prima_department: str | None = None,
) -> tuple[Membership, str | None]:
    """Add one person: the role and place rules, a new account with a one-time password
    (None when they already have an account), and the audit row. One path for the form and
    the Excel import (`via="import"`); the caller commits."""
    _check_can_touch(principal, role, role)
    branch_id, department_id, every = await _placement(
        db, principal, role, branch_id, department_id, branch_ids
    )
    # P99: Prima only, or some Prima screens, from the start (the same rules as a change).
    access, prima_modules = check_prima_access(
        principal, role, access, prima_modules, AGENTIC, None
    )
    if prima_department is not None:  # P106: the same rules as a change
        _prima_access_editor(principal)
        prima_department = check_prima_department(role, prima_department)
    email = email.lower()
    user = await db.scalar(select(User).where(User.email == email))
    password: str | None = None
    if user is None:
        password = temp_password()
        user = User(
            email=email,
            name=name.strip(),
            password_hash=hash_password(password),
            must_change_password=True,
        )
        db.add(user)
        await db.flush()
    elif await db.get(Membership, (principal.workspace_id, user.id)):
        raise api_error(
            status.HTTP_409_CONFLICT, "already_member", "{email} is already a member.", email=email
        )
    # P81: someone a go-live reset left with no workspace was deactivated; adding them back
    # is the deliberate act that turns their account on again (their own password stays).
    reactivated = not user.is_active
    user.is_active = True

    m = Membership(
        workspace_id=principal.workspace_id,
        user_id=user.id,
        role=role,
        branch_id=branch_id,
        department_id=department_id,
        access=access,
        prima_modules=prima_modules,
        prima_department=prima_department,
    )
    set_branches(m, branch_id, every)
    db.add(m)
    after: dict[str, object] = {
        "email": email,
        "role": role,
        "branch_id": branch_id,
        "department_id": department_id,
    }
    if len(every) > 1:
        after["branch_ids"] = every
    if access != AGENTIC:
        after["access"] = access
    if prima_modules is not None:
        after["prima_modules"] = prima_modules
    if prima_department is not None:
        after["prima_department"] = prima_department
    if via:
        after["via"] = via
    if reactivated:
        after["reactivated"] = True
    await audit.record(
        db, principal.workspace_id, principal.actor, "member.added", target=user.id, after=after
    )
    await db.flush()
    return m, password


@router.post("", status_code=status.HTTP_201_CREATED)
async def add_member(
    body: MemberCreateIn,
    response: Response,
    background: BackgroundTasks,
    principal: Principal = Depends(people_manager()),
    db: AsyncSession = Depends(get_db),
) -> MemberCreateOut:
    await mirror.guard(db, principal.workspace_id)  # P132: kept in Prima
    # P52: the temporary password is shown once: never cached (as with a password reset).
    response.headers["Cache-Control"] = "no-store"
    m, password = await add_one(
        db,
        principal,
        email=body.email,
        name=body.name,
        role=body.role,
        branch_id=body.branch_id,
        department_id=body.department_id,
        branch_ids=body.branch_ids,
        access=body.access,
        prima_modules=body.prima_modules,
        prima_department=body.prima_department,
    )
    await db.commit()
    await db.refresh(m)
    autolink.later(background, principal.workspace_id, [m.user_id])  # P109: linked to Prima
    return MemberCreateOut(
        member=_out(m, await _names(db, principal.workspace_id)), temp_password=password
    )


@router.patch("/{user_id}")
async def update_member(
    user_id: str,
    body: MemberUpdateIn,
    background: BackgroundTasks,
    principal: Principal = Depends(people_manager()),
    db: AsyncSession = Depends(get_db),
) -> MemberOut:
    org_change = (
        body.heads_department is not None
        or body.head_of is not None
        or bool({"reports_to_user_id", "job_title"} & body.model_fields_set)
    )
    prima_change = body.access is not None or bool(
        {"prima_modules", "prima_department"} & body.model_fields_set
    )
    unchanged = (
        body.role is None
        and body.name is None
        and body.email is None
        and "work_email" not in body.model_fields_set
    )
    # P132: once Prima keeps the people, the office changes only its own: the owners', global
    # admins' and IT support's access level, the email they sign in with, and Prima screens.
    current = await db.get(Membership, (principal.workspace_id, user_id))
    own_level = (
        body.role is None
        or body.role in mirror.PINNED
        or (current is not None and current.role in mirror.PINNED)
    )
    await mirror.guard(
        db, principal.workspace_id, allow=own_level and not org_change and body.name is None
    )
    if unchanged and not org_change and not prima_change:
        raise api_error(
            status.HTTP_422_UNPROCESSABLE_CONTENT, "nothing_to_change", "Nothing to change."
        )
    if body.role is not None:
        await change_access(
            db, principal, user_id, body.role, body.branch_id, body.department_id, body.branch_ids
        )
    if "reports_to_user_id" in body.model_fields_set:
        await set_manager(db, principal, user_id, body.reports_to_user_id, body.line_reason)
        org_sync.later(background, principal.workspace_id)  # P127: to Prima, after the answer
    if "job_title" in body.model_fields_set:  # P111
        await set_title(db, principal, user_id, body.job_title)
    if body.head_of is not None:  # P109: every department they head
        await set_head_of(db, principal, user_id, body.head_of)
    elif body.heads_department is not None:
        await set_head(db, principal, user_id, body.heads_department)
    if prima_change:  # P99: after the role, so an owner's access is checked against it
        await set_prima_access(
            db,
            principal,
            user_id,
            body.access,
            body.prima_modules,
            "prima_modules" in body.model_fields_set,
            body.prima_department,
            "prima_department" in body.model_fields_set,
        )
    if "work_email" in body.model_fields_set:  # P145
        await set_work_email(db, principal, user_id, body.work_email)
    # P92: a name or email typed wrong (in the form or an import) is corrected here. Last:
    # every check runs before anything is saved.
    if body.name is not None or body.email is not None:
        await change_identity(db, principal, user_id, body.name, body.email)
    await db.commit()
    if body.role is not None or prima_change:
        # P128: their own Prima account follows their new office role and Prima department
        # now, after the answer, not only on their next Prima open (the same path: ensure).
        autolink.later(background, principal.workspace_id, [user_id])
        # P150: their open office asks again who they are (menu, buttons, Prima's frame).
        await events.publish(principal.workspace_id, "member.access", {"user_id": user_id})
    return await _one_out(db, principal, user_id)


async def set_work_email(
    db: AsyncSession, principal: Principal, user_id: str, email: str | None
) -> None:
    """P145: their work email from the staff lists (None: none). members.manage only; the
    caller commits."""
    if not can(principal.role, "members.manage"):
        raise api_error(
            status.HTTP_403_FORBIDDEN,
            "forbidden",
            "Only owners, admins, management and HR set a work email.",
        )
    m = await _membership(db, principal.workspace_id, user_id)
    if not _member_in_scope(principal, m):
        raise api_error(status.HTTP_404_NOT_FOUND, "member_not_found", "That member is not here.")
    _check_can_touch(principal, m.role)
    want = email.strip().lower() if email else None
    if want == m.work_email:
        return
    before = m.work_email
    m.work_email = want
    await audit.record(
        db,
        principal.workspace_id,
        principal.actor,
        "member.work_email_changed",
        target=user_id,
        before={"work_email": before},
        after={"work_email": want},
    )
    await db.flush()


async def _one_out(db: AsyncSession, principal: Principal, user_id: str) -> MemberOut:
    m = await _membership(db, principal.workspace_id, user_id)
    await db.refresh(m)
    org = await Org.load(db, principal.workspace_id, [m])
    return _out(m, await _names(db, principal.workspace_id), None, org)


# ---------------------------------------------------------------- P97 who reports to whom


def _org_editor(principal: Principal) -> None:
    """Who reports to whom and who heads a department: whoever manages all members
    (members.manage: owner, admin, management, HR by default)."""
    if not can(principal.role, "members.manage"):
        raise api_error(
            status.HTTP_403_FORBIDDEN,
            "forbidden",
            "Only owners, admins, management and HR set who reports to whom.",
        )


# ---------------------------------------------------------------- P113 who changes the chart
#
# Fitri (18 Nov 2026): HQ (management), HR, admins, branch managers and HODs edit the
# organization chart; everyone below them only sees it. Owners, admins, management and HR
# (members.manage) change anyone's line and job title in the workspace; branch managers and HODs
# (team.manage) only the people of their branch or department, never their own line (themselves
# or the managers above them), and only under someone of their part of the chart, themselves or
# one of their own managers. Who heads a department stays with members.manage (_org_editor).


def _line_scope(principal: Principal) -> str | None:
    """Where this person changes reporting lines and job titles: "all" (the workspace),
    "branch" or "department"; None: they only see the chart."""
    kind = principal.scope.kind
    if kind in ("branch", "department") and (
        can(principal.role, "members.manage") or can(principal.role, "team.manage")
    ):
        return kind
    if kind == "all" and can(principal.role, "members.manage"):
        return kind
    return None


def _touches(principal: Principal, role: str) -> bool:
    try:
        _check_can_touch(principal, role)
    except HTTPException:
        return False
    return True


def _line_editor(principal: Principal) -> None:
    if _line_scope(principal) is None:
        raise api_error(
            status.HTTP_403_FORBIDDEN,
            "forbidden",
            "Only owners, admins, management, HR, branch managers and heads of department "
            "change the organization chart.",
        )


async def _chain_above(db: AsyncSession, principal: Principal) -> list[str]:
    """The reader's own managers, nearest first, up to the top (no loops)."""
    parent: dict[str, str | None] = {}
    cur = principal.user.id
    while cur and cur not in parent and len(parent) <= org_chart.CHAIN_LIMIT:
        m = await db.get(Membership, (principal.workspace_id, cur))
        parent[cur] = m.reports_to_user_id if m else None
        cur = parent[cur]
    return org_chart.chain_up(parent, principal.user.id)


async def _check_line(db: AsyncSession, principal: Principal, m: Membership) -> None:
    """Whether the reader may change this person's line or job title (after _line_editor)."""
    sc = principal.scope
    if not _member_in_scope(principal, m):
        if can(principal.role, "members.manage"):
            raise api_error(
                status.HTTP_404_NOT_FOUND, "member_not_found", "That member is not here."
            )
        raise api_error(
            status.HTTP_403_FORBIDDEN,
            "outside_scope",
            "You can change the organization chart only for the people of {where}.",
            where=sc.label,
        )
    if can(principal.role, "members.manage"):
        return
    if m.user_id == principal.user.id or m.user_id in await _chain_above(db, principal):
        raise api_error(
            status.HTTP_403_FORBIDDEN,
            "own_line",
            "You cannot change your own line on the organization chart or the managers above "
            "you. Ask an owner or admin.",
        )


async def _check_lead(db: AsyncSession, principal: Principal, boss: Membership) -> None:
    """A branch manager or HOD places people only under someone of their part of the chart,
    themselves or one of their own managers."""
    if can(principal.role, "members.manage"):
        return
    me = principal.user.id
    if (
        boss.user_id == me
        or boss.reports_to_user_id == me
        or _member_in_scope(principal, boss)
        or boss.user_id in await _chain_above(db, principal)
    ):
        return
    raise api_error(
        status.HTTP_403_FORBIDDEN,
        "outside_scope",
        "Pick a manager from {where}, yourself or one of the managers above you.",
        where=principal.scope.label,
    )


async def set_manager(
    db: AsyncSession,
    principal: Principal,
    user_id: str,
    manager_id: str | None,
    reason: str | None = None,
) -> Membership:
    """One person reports to `manager_id` (None: to no one), with every rule; the caller
    commits. P111: the manager is any active member here (the organization chart: a store head
    in the staff role has storekeepers under them); P120: they give tasks to and follow the work
    of everyone below them, whatever their role (teams/people.py `below`, api/deps.py). No
    one reports to themselves, no loops, and nobody changes who they report to themselves.
    P113: branch managers and HODs too, for their own people (_check_line, _check_lead)."""
    _line_editor(principal)
    m = await _membership(db, principal.workspace_id, user_id)
    if user_id == principal.user.id and manager_id != m.reports_to_user_id:  # anyone, owner too
        raise api_error(
            status.HTTP_400_BAD_REQUEST,
            "self_change",
            "You cannot change who you report to. Ask another owner or admin.",
        )
    await _check_line(db, principal, m)
    _check_can_touch(principal, m.role)
    if manager_id == m.reports_to_user_id:
        return m
    if manager_id is not None:
        if manager_id == user_id:
            raise api_error(
                status.HTTP_400_BAD_REQUEST, "self_manager", "Nobody reports to themselves."
            )
        boss = await db.get(Membership, (principal.workspace_id, manager_id))
        if boss is None or not boss.user.is_active:
            raise api_error(
                status.HTTP_400_BAD_REQUEST, "bad_manager", "Pick a manager who is a member here."
            )
        await _check_lead(db, principal, boss)
        up, seen = boss, set()
        while up is not None and up.reports_to_user_id and up.user_id not in seen:
            seen.add(up.user_id)
            if up.reports_to_user_id == user_id:
                raise api_error(
                    status.HTTP_409_CONFLICT,
                    "manager_loop",
                    "{boss} already reports to {name}, so {name} cannot report to {boss}.",
                    boss=boss.user.name,
                    name=m.user.name,
                )
            up = await db.get(Membership, (principal.workspace_id, up.reports_to_user_id))
    before = m.reports_to_user_id
    m.reports_to_user_id = manager_id
    await audit.record(
        db,
        principal.workspace_id,
        principal.actor,
        "member.manager_changed",
        target=user_id,
        before={"reports_to": before},
        after={"reports_to": manager_id},
    )
    # P127: the line goes to Prima's org chart on the next sync (only once it is applied: the
    # note is in this transaction).
    await org_sync.note_office_change(
        db, principal.workspace_id, user_id, principal.user.name, reason
    )
    await db.flush()
    return m


def clean_title(text: str | None) -> str | None:
    """P111: a job title as kept: one line, trimmed, at most 120 characters; empty is none."""
    if text is None:
        return None
    out = " ".join("".join(ch for ch in text if ch.isprintable()).split())[:120]
    return out or None


async def set_title(
    db: AsyncSession, principal: Principal, user_id: str, title: str | None
) -> Membership:
    """P111: this person's job title on the organization chart (None or "": none). Set by
    whoever sets who reports to whom (P113: a branch manager or HOD for their own people, not
    for themselves); the caller commits."""
    _line_editor(principal)
    m = await _membership(db, principal.workspace_id, user_id)
    await _check_line(db, principal, m)
    _check_can_touch(principal, m.role)
    want = clean_title(title)
    if want == m.job_title:
        return m
    before = m.job_title
    m.job_title = want
    await audit.record(
        db,
        principal.workspace_id,
        principal.actor,
        "member.title_changed",
        target=user_id,
        before={"job_title": before},
        after={"job_title": want},
    )
    await db.flush()
    return m


async def set_head(db: AsyncSession, principal: Principal, user_id: str, on: bool) -> Membership:
    """P97: this person heads the department they sit in (a department may have several).
    P109: the other departments they head stay as they are."""
    _org_editor(principal)
    m = await _membership(db, principal.workspace_id, user_id)
    if not _member_in_scope(principal, m):
        raise api_error(status.HTTP_404_NOT_FOUND, "member_not_found", "That member is not here.")
    _check_can_touch(principal, m.role)
    if on and not m.department_id:
        raise api_error(
            status.HTTP_400_BAD_REQUEST,
            "no_department",
            "Put them in a department first: they head the department they sit in.",
        )
    now = await dept_heads.headed_ids(db, principal.workspace_id, user_id)
    others = [d for d in now if d != m.department_id]
    want = [*others, m.department_id] if on and m.department_id else others
    await _apply_heads(db, principal, m, now, want)
    return m


async def set_head_of(
    db: AsyncSession, principal: Principal, user_id: str, department_ids: list[str]
) -> Membership:
    """P109: exactly these departments (any company here) are headed by this person."""
    _org_editor(principal)
    m = await _membership(db, principal.workspace_id, user_id)
    if not _member_in_scope(principal, m):
        raise api_error(status.HTTP_404_NOT_FOUND, "member_not_found", "That member is not here.")
    _check_can_touch(principal, m.role)
    try:
        want = await dept_heads.check_departments(db, principal.workspace_id, department_ids)
    except ValueError:
        raise api_error(
            status.HTTP_400_BAD_REQUEST, "bad_department", "Pick a department from here."
        ) from None
    if want and not m.user.is_active:
        raise api_error(
            status.HTTP_400_BAD_REQUEST,
            "inactive",
            "This account is switched off, so it cannot head a department.",
        )
    now = await dept_heads.headed_ids(db, principal.workspace_id, user_id)
    await _apply_heads(db, principal, m, now, want)
    return m


async def _apply_heads(
    db: AsyncSession, principal: Principal, m: Membership, now: list[str], want: list[str]
) -> None:
    if await dept_heads.set_heads(db, m, want):
        await audit.record(
            db,
            principal.workspace_id,
            principal.actor,
            "member.head_changed",
            target=m.user_id,
            before={"head_of": sorted(now)},
            after={
                "head_of": sorted(want),
                "heads_department": bool(want),
                "department_id": m.department_id,
            },
        )


@router.put("/{user_id}/library")
async def set_library_access(
    user_id: str,
    body: LibraryAccessIn,
    principal: Principal = Depends(current_principal),
    db: AsyncSession = Depends(get_db),
) -> MemberOut:
    """P109: what of the Library this member reads (their whole company, or only their own
    department's files, for them and their agents) and whether they may upload files for
    other companies. Whoever manages all members (members.manage), or the manager they report
    to (with team.manage: a HOD or branch manager), sets it; never for themselves."""
    m = await _membership(db, principal.workspace_id, user_id)
    if not _member_in_scope(principal, m):
        raise api_error(status.HTTP_404_NOT_FOUND, "member_not_found", "That member is not here.")
    manager = can(principal.role, "team.manage") and m.reports_to_user_id == principal.user.id
    if not (can(principal.role, "members.manage") or manager):
        raise api_error(
            status.HTTP_403_FORBIDDEN,
            "forbidden",
            "Only owners, admins, management, HR or their own manager change this.",
        )
    if user_id == principal.user.id:
        raise api_error(
            status.HTTP_400_BAD_REQUEST,
            "self_change",
            "Ask another owner or admin to change your own access.",
        )
    _check_can_touch(principal, m.role)
    cr = await prima_client.custom_role_of(db, m)  # P159

    def state() -> dict:
        g = library_grants.parse(m.library_grants)
        return {
            "library_scope": m.library_scope,
            "uploads_for_others": m.uploads_for_others,
            "library_grants": g.shown() if g is not None else None,
            "screens": sorted(docs_given(m.access, m.role, m.prima_modules, m.prima_screens, cr)),
        }

    before = state()
    if body.screens is not None:
        await _set_docs_screens(db, principal, m, body.screens.model_dump(exclude_none=True))
    if body.library_scope is not None:
        m.library_scope = body.library_scope
    if body.uploads_for_others is not None:
        m.uploads_for_others = body.uploads_for_others
    if "grants" in body.model_fields_set:  # P144: replaces what they had (null: none)
        g = await _resolve_grants(db, principal, body.grants)
        m.library_grants = g.stored() if g is not None else None
    after = state()
    if after != before:
        await audit.record(
            db,
            principal.workspace_id,
            principal.actor,
            "member.library_access_changed",
            target=user_id,
            before=before,
            after=after,
        )
    await db.commit()
    return await _one_out(db, principal, user_id)


async def _set_docs_screens(
    db: AsyncSession, principal: Principal, m: Membership, want: dict[str, bool]
) -> None:
    """P154 (Fitri, 1 Dec 2026: "the permission editor must be updated for the admins to
    determine their access"): the Library, Forms and AI reports on or off for this member, kept
    as Prima screens (core/access.docs_given). With the office they have all three unless hidden;
    Prima only, none unless added; a chosen list of screens holds them like any other. Set by
    whoever sets Prima access (members.manage), never more than they have themselves."""
    want = {k: bool(v) for k, v in want.items() if k in DOCS}
    if not want:
        return
    _prima_access_editor(principal)
    cr = await prima_client.custom_role_of(db, m)  # P159: the screens of their custom role
    now = docs_given(m.access, m.role, m.prima_modules, m.prima_screens, cr)
    if m.role == "owner":
        if not all(want.values()):
            raise api_error(
                status.HTTP_400_BAD_REQUEST,
                "owner_access",
                "Owners always have the office and all of Prima.",
            )
        return
    given = {k for k, on in want.items() if on and k not in now}
    if given and principal.role != "owner":
        mine = await db.get(Membership, (principal.workspace_id, principal.user.id))
        have = (
            docs_given(
                mine.access,
                mine.role,
                mine.prima_modules,
                mine.prima_screens,
                await prima_client.custom_role_of(db, mine),
            )
            if mine is not None
            else frozenset()
        )
        if given - have:
            raise api_error(
                status.HTTP_403_FORBIDDEN,
                "more_access",
                "You can give only the Prima screens you have yourself.",
            )
    if m.prima_modules is not None:
        keep = [x for x in m.prima_modules if x not in want or want[x]]
        m.prima_modules = modules.clean([*keep, *(k for k, on in want.items() if on)])
        return
    add, hide = modules.screens_of(m.prima_screens)
    for k, on in want.items():
        add = [x for x in add if x != k]
        hide = [x for x in hide if x != k]
        # Their own add or hide only when what they get without it differs (Prima only: none
        # unless added; with the office: all three unless hidden; P159: their custom role's).
        without = docs_given(m.access, m.role, None, {"add": add, "hide": hide}, cr)
        if on and k not in without:
            add.append(k)
        elif not on and k in without:
            hide.append(k)
    add, hide = modules.screens_of({"add": add, "hide": hide})
    m.prima_screens = {"add": add, "hide": hide} if add or hide else None


async def _resolve_grants(
    db: AsyncSession, principal: Principal, body: LibraryGrants | None
) -> library_grants.Grants | None:
    """P144: check a Library grant and work out its departments and companies. Units the
    workspace has, companies and departments of this workspace; and whoever gives it gives only
    what they open themselves, unless they manage all members across the whole workspace."""
    if body is None:
        return None
    ws = principal.workspace_id
    wide = can(principal.role, "members.manage") and principal.scope.everything
    mine = library_grants.of(principal)
    found = {u.key: u for u in await library_units.find(db, ws)}
    if body.units == "all":
        keys = list(found)
    else:
        keys = list(dict.fromkeys(body.units))
        missing = [k for k in keys if k not in found]
        if missing:
            raise api_error(
                status.HTTP_400_BAD_REQUEST,
                "bad_unit",
                "This workspace has no {units}.",
                units=", ".join(missing),
            )
    area_depts: set[str] = set()
    area_branches: set[str] = set()
    for k in keys:
        u = found[k]
        if not wide and not library_units.may_open(principal, u.department):
            raise api_error(
                status.HTTP_403_FORBIDDEN,
                "out_of_scope",
                "You can give only the units and companies you open yourself.",
            )
        area_depts.add(u.department.id)
        area_branches.add(u.branch.id)
    every = body.companies == "all"
    companies: set[str] = set()
    if every:
        if not wide:
            raise api_error(
                status.HTTP_403_FORBIDDEN,
                "out_of_scope",
                "Only owners and admins give every company.",
            )
    else:
        ids = list(dict.fromkeys(i for i in body.companies if i))
        if ids:
            companies = set(
                (
                    await db.scalars(
                        select(Branch.id).where(Branch.workspace_id == ws, Branch.id.in_(ids))
                    )
                ).all()
            )
            if len(companies) != len(ids):
                raise api_error(
                    status.HTTP_400_BAD_REQUEST, "bad_branch", "Pick companies of this workspace."
                )
            sc = principal.scope
            if not wide and not all(sc.in_branch(i) or (mine and mine.company(i)) for i in ids):
                raise api_error(
                    status.HTTP_403_FORBIDDEN,
                    "out_of_scope",
                    "You can give only the units and companies you open yourself.",
                )
    dept_ids = list(dict.fromkeys(i for i in body.departments if i))
    if dept_ids:
        depts = (
            await db.scalars(
                select(Department).where(Department.workspace_id == ws, Department.id.in_(dept_ids))
            )
        ).all()
        if len(depts) != len(dept_ids):
            raise api_error(
                status.HTTP_400_BAD_REQUEST, "bad_department", "Pick departments of this workspace."
            )
        for d in depts:
            if not wide and not library_units.may_open(principal, d):
                raise api_error(
                    status.HTTP_403_FORBIDDEN,
                    "out_of_scope",
                    "You can give only the units and companies you open yourself.",
                )
            area_depts.add(d.id)
            area_branches.add(d.branch_id)
    g = library_grants.Grants(
        units=tuple(keys),
        all_units=body.units == "all" and bool(keys),
        companies=frozenset(companies),
        all_companies=every,
        departments=tuple(dept_ids),
        area_depts=frozenset(area_depts),
        area_branches=frozenset(area_branches),
    )
    return None if g.empty else g


@router.get("/{user_id}/team")
async def member_team(
    user_id: str,
    principal: Principal = Depends(require("read")),
    db: AsyncSession = Depends(get_db),
) -> list[MemberOut]:
    """P97: the people who report to this member (anyone who may see the member)."""
    m = await _membership(db, principal.workspace_id, user_id)
    if not _member_in_scope(principal, m):
        raise api_error(status.HTTP_404_NOT_FOUND, "member_not_found", "That member is not here.")
    rows = list(
        (
            await db.scalars(
                select(Membership)
                .join(User, User.id == Membership.user_id)
                .where(
                    Membership.workspace_id == principal.workspace_id,
                    Membership.reports_to_user_id == user_id,
                )
                .order_by(func.lower(User.name))
            )
        ).all()
    )
    names = await _names(db, principal.workspace_id)
    org = await Org.load(db, principal.workspace_id, rows)
    return [_out(r, names, None, org) for r in rows]


@router.put("/{user_id}/team")
async def set_member_team(
    user_id: str,
    body: MemberTeamIn,
    background: BackgroundTasks,
    principal: Principal = Depends(current_principal),
    db: AsyncSession = Depends(get_db),
) -> MembersBulkOut:
    """P97: exactly these people report to this member ("Manages"): the ones listed are
    placed under them, the ones who reported to them and are not listed report to no one.
    Each change follows set_manager's rules; anyone the rules stop is skipped and says why.
    P113: a branch manager or HOD for someone of their branch or department (themselves too);
    the people under that person from outside their part stay as they are."""
    await mirror.guard(db, principal.workspace_id)  # P132: kept in Prima
    _line_editor(principal)
    boss = await _membership(db, principal.workspace_id, user_id)
    if not _member_in_scope(principal, boss):
        raise api_error(status.HTTP_404_NOT_FOUND, "member_not_found", "That member is not here.")
    want = list(dict.fromkeys(body.user_ids))
    now = set(await people.direct_reports(db, principal.workspace_id, user_id))
    if not can(principal.role, "members.manage"):
        for uid in now - set(want):
            m = await db.get(Membership, (principal.workspace_id, uid))
            if m is None or not _member_in_scope(principal, m):
                now.discard(uid)
    results: list[MembersBulkResult] = []
    for uid, target in [*((u, user_id) for u in want), *((u, None) for u in now - set(want))]:
        try:
            async with db.begin_nested():
                await set_manager(db, principal, uid, target)
        except HTTPException as e:
            detail = e.detail if isinstance(e.detail, dict) else {"message": str(e.detail)}
            results.append(
                MembersBulkResult(
                    user_id=uid, ok=False, message=render(detail.get("message", ""), current_lang())
                )
            )
            continue
        results.append(MembersBulkResult(user_id=uid, ok=True))
    await db.commit()
    done = sum(1 for r in results if r.ok)
    if done:
        org_sync.later(background, principal.workspace_id)  # P127: to Prima, after the answer
    return MembersBulkOut(results=results, done=done, skipped=len(results) - done)


async def email_taken(db: AsyncSession, email: str, user_id: str) -> bool:
    return (
        await db.scalar(select(User.id).where(User.email == email, User.id != user_id).limit(1))
    ) is not None


async def change_identity(
    db: AsyncSession,
    principal: Principal,
    user_id: str,
    name: str | None,
    email: str | None,
    *,
    keep_microsoft: bool = False,
) -> Membership:
    """P92: correct someone's name or sign-in email (members.manage; only an owner corrects
    an owner). A new email lets go of the Microsoft account the old one was linked to and
    signs them out everywhere (services/identity); the caller commits.

    P145c `keep_microsoft` (the CSV staff sync: a company login becomes a personal one): their
    connected Microsoft account is kept as an EXTRA account (mail and connection stay) and only
    the link to their identity is cleared (identity.keep_microsoft_as_extra); when that cannot
    be (nothing connected, or no room for another extra account) it lets go as above."""
    if not can(principal.role, "members.manage"):
        raise api_error(
            status.HTTP_403_FORBIDDEN,
            "forbidden",
            "Your role ({role}) cannot change names or emails.",
            role=role_label(principal.role),
        )
    if user_id == principal.user.id:
        raise api_error(
            status.HTTP_400_BAD_REQUEST,
            "self_change",
            "Change your own name or email in Settings.",
        )
    m = await _membership(db, principal.workspace_id, user_id)
    if not _member_in_scope(principal, m):
        raise api_error(status.HTTP_404_NOT_FOUND, "member_not_found", "That member is not here.")
    _check_can_touch(principal, m.role)
    user = m.user
    new_name = " ".join(name.split()) if name is not None else user.name
    new_email = email.strip().lower() if email is not None else user.email
    if not new_name:
        raise api_error(status.HTTP_422_UNPROCESSABLE_CONTENT, "name_required", "Type a name.")
    if new_name == user.name and new_email == user.email:
        return m
    elsewhere = await db.scalar(
        select(func.count())
        .select_from(Membership)
        .where(Membership.user_id == user_id, Membership.workspace_id != principal.workspace_id)
    )
    if elsewhere:
        raise api_error(
            status.HTTP_409_CONFLICT,
            "other_workspace",
            "This person is also in another workspace, so their name and email are not changed "
            "from here.",
        )
    if new_email != user.email and await email_taken(db, new_email, user_id):
        raise api_error(
            status.HTTP_409_CONFLICT,
            "email_taken",
            "{email} already belongs to another account.",
            email=new_email,
        )
    before = {"name": user.name, "email": user.email}
    after: dict[str, object] = {"name": new_name, "email": new_email}
    email_changed = new_email != user.email
    user.name, user.email = new_name, new_email
    await audit.record(
        db,
        principal.workspace_id,
        principal.actor,
        "member.identity_changed",
        target=user_id,
        before=before,
        after=after,
    )
    kept = None
    if email_changed and keep_microsoft:
        kept = await identity.keep_microsoft_as_extra(db, principal.workspace_id, user_id)
    if kept is not None:
        sessions = await identity.sign_out_everywhere(db, user_id)
        await audit.record(
            db,
            principal.workspace_id,
            principal.actor,
            "member.microsoft_kept_as_extra",
            target=user_id,
            after={**kept, "sessions_ended": sessions},
            note="Microsoft account kept as an extra account: their email changed; the next "
            "Microsoft sign-in links their own account; they sign in again",
        )
    elif email_changed:
        await _let_go(db, principal, user_id, "member.microsoft_reset", "their email changed")
    else:
        await identity.prima_follows(db, principal.workspace_id, user_id, name_only=True)
    await db.flush()
    return m


async def _let_go(db: AsyncSession, principal: Principal, user_id: str, action: str, why: str):
    """The Microsoft link and sessions after a correction, audited (services/identity)."""
    await db.flush()
    done = await identity.let_go_of_microsoft(db, principal.workspace_id, user_id)  # commits
    sessions = await identity.sign_out_everywhere(db, user_id)
    await audit.record(
        db,
        principal.workspace_id,
        principal.actor,
        action,
        target=user_id,
        after={**done, "sessions_ended": sessions},
        note=f"Microsoft link reset: {why}; they sign in again",
    )


@router.post("/{user_id}/reset-microsoft")
async def reset_microsoft(
    user_id: str,
    principal: Principal = Depends(require("members.manage")),
    db: AsyncSession = Depends(get_db),
) -> MemberOut:
    """P92: let go of the Microsoft account a person is linked to (the wrong one signed in as
    them), without changing their email: their next Microsoft sign-in links again."""
    if user_id == principal.user.id:
        raise api_error(
            status.HTTP_400_BAD_REQUEST,
            "self_change",
            "Change your own name or email in Settings.",
        )
    m = await _membership(db, principal.workspace_id, user_id)
    if not _member_in_scope(principal, m):
        raise api_error(status.HTTP_404_NOT_FOUND, "member_not_found", "That member is not here.")
    _check_can_touch(principal, m.role)
    await _let_go(db, principal, user_id, "member.microsoft_reset", "reset by hand")
    await db.commit()
    return await _one_out(db, principal, user_id)


async def change_access(
    db: AsyncSession,
    principal: Principal,
    user_id: str,
    role: str,
    branch_id: str | None,
    department_id: str | None,
    branch_ids: list[str] | None = None,
    keep_custom: bool = False,
) -> Membership:
    """One person's role and place, with every rule (one path for the row and the bulk
    change, P82); the caller commits. P98: `branch_ids` is every branch they work in.
    P159: a new role leaves the custom role they followed, unless `keep_custom` (the custom
    role itself moves them to its base role: api/routers/custom_roles.py)."""
    if user_id == principal.user.id:
        raise api_error(
            status.HTTP_400_BAD_REQUEST,
            "self_change",
            "You cannot change your own role. Ask another owner or admin.",
        )
    m = await _membership(db, principal.workspace_id, user_id)
    if not _member_in_scope(principal, m):
        raise api_error(status.HTTP_404_NOT_FOUND, "member_not_found", "That member is not here.")
    _check_can_touch(principal, m.role, role)
    branch_id, department_id, every = await _placement(
        db, principal, role, branch_id, department_id, branch_ids
    )
    sc = principal.scope
    if every and not sc.everything:
        # P98: a scoped manager neither sees nor changes the person's other branches (outside
        # their own): those stay as they are.
        every += [b for b in m.branch_ids if not sc.in_branch(b) and b not in every]
    if m.role == "owner" and role != "owner" and await _owner_count(db, m.workspace_id) <= 1:
        raise api_error(
            status.HTTP_400_BAD_REQUEST, "last_owner", "A workspace needs at least one owner."
        )
    before: dict[str, object] = {
        "role": m.role,
        "branch_id": m.branch_id,
        "department_id": m.department_id,
        "branch_ids": m.branch_ids,
    }
    if department_id != m.department_id and m.department_id:
        # P97: they headed the department they left (P109: the others they head stay).
        now = await dept_heads.headed_ids(db, principal.workspace_id, user_id)
        if m.department_id in now:
            await dept_heads.set_heads(db, m, [d for d in now if d != m.department_id])
    # P120: the people under them stay under them whatever their new role (the organization
    # chart decides who manages whom, not the role).
    m.role, m.department_id = role, department_id
    set_branches(m, branch_id, every)
    if role == "owner" and (m.access != AGENTIC or m.prima_modules is not None):
        # P99: owners always have the office and all of Prima.
        before["access"], before["prima_modules"] = m.access, m.prima_modules
        m.access, m.prima_modules = AGENTIC, None
    if role == "owner" and (m.prima_screens is not None or m.permission_overrides is not None):
        # P150: and everything: their own screens and permissions are let go.
        before["prima_screens"] = m.prima_screens
        before["permission_overrides"] = m.permission_overrides
        m.prima_screens, m.permission_overrides = None, None
    after_custom: dict[str, object] = {}
    if m.custom_role_id and (role == "owner" or (role != before["role"] and not keep_custom)):
        # P159: a built-in role picked for them (or the owner role): no custom role any more.
        before["custom_role_id"] = m.custom_role_id
        after_custom["custom_role_id"] = None
        m.custom_role_id = None
    await audit.record(
        db,
        principal.workspace_id,
        principal.actor,
        "member.role_changed",
        target=user_id,
        before=before,
        after={
            "role": role,
            "branch_id": branch_id,
            "department_id": department_id,
            "branch_ids": every,
            **after_custom,
        },
    )
    if before["role"] != role:  # P30: assistants follow the role (kept, never deleted)
        await assistant_access.follow_role(
            db, principal.workspace_id, user_id, role, principal.actor
        )
    await db.flush()
    return m


async def remove_one(db: AsyncSession, principal: Principal, user_id: str) -> None:
    """Take one person out of the workspace, with every rule; the caller commits."""
    if user_id == principal.user.id:
        raise api_error(status.HTTP_400_BAD_REQUEST, "self_remove", "You cannot remove yourself.")
    m = await _membership(db, principal.workspace_id, user_id)
    if not _member_in_scope(principal, m):
        raise api_error(status.HTTP_404_NOT_FOUND, "member_not_found", "That member is not here.")
    _check_can_touch(principal, m.role)
    if m.role == "owner" and await _owner_count(db, m.workspace_id) <= 1:
        raise api_error(
            status.HTTP_400_BAD_REQUEST, "last_owner", "A workspace needs at least one owner."
        )
    email = m.user.email
    for r in await db.scalars(  # P97: their people report to no one now
        select(Membership).where(
            Membership.workspace_id == principal.workspace_id,
            Membership.reports_to_user_id == user_id,
        )
    ):
        r.reports_to_user_id = None
    await db.delete(m)
    await db.execute(  # P109: nor do they head any department here
        delete(DepartmentHead).where(
            DepartmentHead.workspace_id == principal.workspace_id,
            DepartmentHead.user_id == user_id,
        )
    )
    await db.execute(
        delete(AuthSession).where(
            AuthSession.user_id == user_id, AuthSession.workspace_id == principal.workspace_id
        )
    )
    await audit.record(
        db,
        principal.workspace_id,
        principal.actor,
        "member.removed",
        target=user_id,
        before={"email": email},
    )
    await db.flush()


@router.delete("/{user_id}", status_code=status.HTTP_204_NO_CONTENT)
async def remove_member(
    user_id: str,
    principal: Principal = Depends(people_manager()),
    db: AsyncSession = Depends(get_db),
) -> Response:
    await mirror.guard(db, principal.workspace_id)  # P132: kept in Prima
    await remove_one(db, principal, user_id)
    await db.commit()
    return Response(status_code=status.HTTP_204_NO_CONTENT)


@router.post("/bulk")
async def bulk(
    body: MembersBulkIn,
    background: BackgroundTasks,
    principal: Principal = Depends(people_manager()),
    db: AsyncSession = Depends(get_db),
) -> MembersBulkOut:
    """P82: the people ticked in the Members table: removed, or given one role and place.
    Each goes through the same rules as one; anyone those rules stop is skipped and says why
    (never half done: one person's refusal never undoes the others)."""
    # P132: removing people, their place and their lines are Prima's once it keeps the people.
    await mirror.guard(
        db,
        principal.workspace_id,
        allow=body.action == "prima" or (body.action == "access" and body.role in mirror.PINNED),
    )
    if body.action == "access" and body.role is None:
        raise api_error(status.HTTP_422_UNPROCESSABLE_CONTENT, "role_required", "Pick a role.")
    if body.action == "manager":
        _line_editor(principal)  # P113: branch managers and HODs for their own people
    if body.action == "prima":
        _prima_access_editor(principal)
        if body.access is None and "prima_modules" not in body.model_fields_set:
            raise api_error(
                status.HTTP_422_UNPROCESSABLE_CONTENT, "nothing_to_change", "Nothing to change."
            )
    results: list[MembersBulkResult] = []
    for user_id in dict.fromkeys(body.user_ids):  # each person once
        try:
            async with db.begin_nested():
                if body.action == "remove":
                    await remove_one(db, principal, user_id)
                elif body.action == "manager":  # P97: they all report to this manager
                    await set_manager(db, principal, user_id, body.manager_id, body.line_reason)
                elif body.action == "prima":  # P99: what they reach
                    await set_prima_access(
                        db,
                        principal,
                        user_id,
                        body.access,
                        body.prima_modules,
                        "prima_modules" in body.model_fields_set,
                    )
                else:
                    assert body.role is not None
                    await change_access(
                        db,
                        principal,
                        user_id,
                        body.role,
                        body.branch_id,
                        body.department_id,
                        body.branch_ids,
                    )
        except HTTPException as e:
            detail = e.detail if isinstance(e.detail, dict) else {"message": str(e.detail)}
            results.append(
                MembersBulkResult(
                    user_id=user_id,
                    ok=False,
                    message=render(detail.get("message", ""), current_lang()),
                )
            )
            continue
        results.append(MembersBulkResult(user_id=user_id, ok=True))
    await db.commit()
    done = sum(1 for r in results if r.ok)
    if done and body.action == "manager":
        org_sync.later(background, principal.workspace_id)  # P127: to Prima, after the answer
    return MembersBulkOut(results=results, done=done, skipped=len(results) - done)


@router.post("/{user_id}/reset-password")
async def reset_password(
    user_id: str,
    response: Response,
    principal: Principal = Depends(people_manager()),
    db: AsyncSession = Depends(get_db),
) -> TempPasswordOut:
    if user_id == principal.user.id:
        raise api_error(
            status.HTTP_400_BAD_REQUEST, "self_reset", "Use Change password for your own account."
        )
    m = await _membership(db, principal.workspace_id, user_id)
    if not _member_in_scope(principal, m):
        raise api_error(status.HTTP_404_NOT_FOUND, "member_not_found", "That member is not here.")
    _check_can_touch(principal, m.role)
    # P29: a password opens every workspace the person is in. Resetting it from here must not
    # hand this admin someone's place elsewhere (an owner there, added here as a viewer).
    elsewhere = await db.scalar(
        select(func.count())
        .select_from(Membership)
        .where(Membership.user_id == user_id, Membership.workspace_id != principal.workspace_id)
    )
    if elsewhere:
        raise api_error(
            status.HTTP_409_CONFLICT,
            "member_elsewhere",
            "This person also belongs to another workspace, so only they can change their "
            "password (Change password).",
        )
    password = temp_password()
    m.user.password_hash = hash_password(password)
    m.user.must_change_password = True  # the temp password only lets them set a new one
    # Every device signs out, and phones stop getting approval buttons until they sign in.
    await db.execute(delete(AuthSession).where(AuthSession.user_id == user_id))
    await db.execute(delete(PushSubscription).where(PushSubscription.user_id == user_id))
    await audit.record(
        db,
        principal.workspace_id,
        principal.actor,
        "member.password_reset",
        target=user_id,
        note="sessions and push devices revoked; new password required at next sign-in",
    )
    await db.commit()
    # Shown once: never cached, never logged or audited.
    response.headers["Cache-Control"] = "no-store"
    return TempPasswordOut(temp_password=password)


# ---------------------------------------------------------------- P99 what each person reaches
#
# Access: the office and Prima ("agentic", everyone by default), or Prima only. Prima screens:
# all their Prima role allows (None), or a chosen list (prima/modules.py), on top of Prima's own
# role checks: a choice only narrows. Set by whoever manages all members (members.manage:
# owner, admin, management and HR by default), for people in their scope, never themselves,
# never an owner, and never beyond what they have themselves. Every change is audited.


def _prima_access_editor(principal: Principal) -> None:
    if not can(principal.role, "members.manage"):
        raise api_error(
            status.HTTP_403_FORBIDDEN,
            "forbidden",
            "Only owners, admins, management and HR set what someone reaches.",
        )


def check_prima_access(
    principal: Principal,
    role: str,
    access: str | None,
    chosen: list[str] | None,
    old_access: str,
    old_chosen: list[str] | None,
    set_chosen: bool = True,
) -> tuple[str, list[str] | None]:
    """The access and Prima screens this person may be given (cleaned), or the refusal.
    `access` None keeps `old_access`; `set_chosen` False keeps `old_chosen`."""
    if access is not None and access not in ACCESS:
        raise api_error(status.HTTP_422_UNPROCESSABLE_CONTENT, "bad_access", "Pick an access.")
    if set_chosen and chosen is not None:
        known = set(modules.kept_ids())
        if any(c not in known for c in chosen):
            raise api_error(
                status.HTTP_422_UNPROCESSABLE_CONTENT,
                "bad_module",
                "Pick Prima screens from the list.",
            )
    new_access = old_access if access is None else access
    new_chosen = modules.clean(chosen) if set_chosen else old_chosen
    if new_access == old_access and new_chosen == old_chosen:
        return new_access, new_chosen
    _prima_access_editor(principal)
    if role == "owner" and (new_access != AGENTIC or new_chosen is not None):
        raise api_error(
            status.HTTP_400_BAD_REQUEST,
            "owner_access",
            "Owners always have the office and all of Prima.",
        )
    # Nobody gives more than they have: someone with chosen screens gives only those (or what
    # the other person already had); all of Prima only from someone who has all of it.
    mine = None if principal.role == "owner" else principal.prima_modules
    if mine is not None and new_chosen != old_chosen:
        had = set(modules.kept_ids()) if old_chosen is None else set(old_chosen)
        if new_chosen is None or not set(new_chosen) <= set(mine) | had:
            raise api_error(
                status.HTTP_403_FORBIDDEN,
                "more_access",
                "You can give only the Prima screens you have yourself.",
            )
    return new_access, new_chosen


async def check_prima_screens(
    db: AsyncSession,
    principal: Principal,
    m: Membership,
    chosen: list[str] | None,
    add: list[str] | None,
    hide: list[str] | None,
) -> dict[str, list[str]] | None:
    """P150: the Prima screens added on top of all their Prima role allows and the ones hidden
    from them, as saved (None: none); `add` / `hide` None keeps what they had. With chosen
    screens there are none: the list chosen is the whole of it. Nobody adds a screen they do
    not have themselves (outside their own chosen screens, or hidden from them)."""
    if chosen is not None:
        return None
    old_add, old_hide = modules.screens_of(m.prima_screens)
    known = set(modules.kept_ids())
    for v in [*(add or []), *(hide or [])]:
        if v not in known:
            raise api_error(
                status.HTTP_422_UNPROCESSABLE_CONTENT,
                "bad_module",
                "Pick Prima screens from the list.",
            )
    want_add = old_add if add is None else list(add)
    want_hide = old_hide if hide is None else list(hide)
    if set(want_add) & set(want_hide):
        raise api_error(
            status.HTTP_422_UNPROCESSABLE_CONTENT,
            "add_and_hide",
            "A Prima screen cannot be both added and hidden.",
        )
    new_add, new_hide = modules.screens_of({"add": want_add, "hide": want_hide})
    given = set(new_add) - set(old_add)
    if principal.role != "owner" and given:
        mine = await db.get(Membership, (principal.workspace_id, principal.user.id))
        if mine is not None:
            # P159: with the screens of the custom role they follow.
            my_chosen, my_screens = await prima_client.screens_in_effect(db, mine)
            if my_chosen is not None:
                outside = given - set(my_chosen) - set(modules.ALWAYS)
            else:
                outside = given & set(modules.screens_of(my_screens)[1])
            if outside:
                raise api_error(
                    status.HTTP_403_FORBIDDEN,
                    "more_access",
                    "You can give only the Prima screens you have yourself.",
                )
    if not new_add and not new_hide:
        return None
    return {"add": new_add, "hide": new_hide}


def check_prima_department(role: str, department: str | None) -> str | None:
    """P106: the Prima department this person's own Prima account may get (None: none). HR
    opens Prima's HR and pay walls and is for central staff only, never a branch manager
    (admin_exec in Prima; Prima's accounts service refuses it too)."""
    if department is None:
        return None
    if department not in prima_client.PRIMA_DEPARTMENTS:
        raise api_error(
            status.HTTP_422_UNPROCESSABLE_CONTENT,
            "bad_prima_department",
            "Pick a Prima department from the list.",
        )
    if department == "hr" and prima_client.prima_role(role) != "pwvsb_officer":
        raise api_error(
            status.HTTP_400_BAD_REQUEST,
            "prima_hr_central_only",
            "HR in Prima is for central staff only. A branch manager cannot be in HR.",
        )
    return department


async def set_prima_access(
    db: AsyncSession,
    principal: Principal,
    user_id: str,
    access: str | None,
    chosen: list[str] | None,
    set_chosen: bool,
    department: str | None = None,
    set_department: bool = False,
    add: list[str] | None = None,
    hide: list[str] | None = None,
) -> Membership:
    """One person's access and Prima screens (P106: and Prima department; P150: screens added
    on top of all their Prima role allows, and hidden: None keeps them), with every rule;
    the caller commits."""
    _prima_access_editor(principal)
    if user_id == principal.user.id:
        raise api_error(
            status.HTTP_400_BAD_REQUEST,
            "self_change",
            "You cannot change your own access. Ask another owner or admin.",
        )
    m = await _membership(db, principal.workspace_id, user_id)
    if not _member_in_scope(principal, m):
        raise api_error(status.HTTP_404_NOT_FOUND, "member_not_found", "That member is not here.")
    _check_can_touch(principal, m.role)
    if m.role == "owner" or is_developer(m.user, m.role):
        raise api_error(
            status.HTTP_400_BAD_REQUEST,
            "owner_access",
            "Owners always have the office and all of Prima.",
        )
    before: dict[str, object] = {"access": m.access, "prima_modules": m.prima_modules}
    new_access, new_chosen = check_prima_access(
        principal, m.role, access, chosen, m.access, m.prima_modules, set_chosen
    )
    new_dept = check_prima_department(m.role, department) if set_department else m.prima_department
    if new_dept != m.prima_department:
        before["prima_department"] = m.prima_department
    new_screens = await check_prima_screens(db, principal, m, new_chosen, add, hide)
    if new_screens != m.prima_screens:
        before["prima_screens"] = m.prima_screens
    if (
        new_access == m.access
        and new_chosen == m.prima_modules
        and new_dept == m.prima_department
        and new_screens == m.prima_screens
    ):
        return m
    after: dict[str, object] = {"access": new_access, "prima_modules": new_chosen}
    if new_dept != m.prima_department:
        # P106: their own Prima account is brought up to date the next time they open Prima.
        after["prima_department"] = new_dept
    if new_screens != m.prima_screens:
        after["prima_screens"] = new_screens
    m.access, m.prima_modules, m.prima_department = new_access, new_chosen, new_dept
    m.prima_screens = new_screens
    await audit.record(
        db,
        principal.workspace_id,
        principal.actor,
        "member.prima_access",
        target=user_id,
        before=before,
        after=after,
    )
    await db.flush()
    return m


@router.put("/{user_id}/prima-access")
async def put_prima_access(
    user_id: str,
    body: PrimaAccessIn,
    background: BackgroundTasks,
    principal: Principal = Depends(require("members.manage")),
    db: AsyncSession = Depends(get_db),
) -> MemberOut:
    """P99: what one member reaches (the office and Prima, or Prima only) and their screens;
    P106: and their Prima department (P128: given to their own Prima account at once)."""
    fields = body.model_fields_set
    if (
        body.access is None
        and not {
            "prima_modules",
            "prima_department",
            "prima_add",
            "prima_hide",
        }
        & fields
    ):
        raise api_error(
            status.HTTP_422_UNPROCESSABLE_CONTENT, "nothing_to_change", "Nothing to change."
        )
    await set_prima_access(
        db,
        principal,
        user_id,
        body.access,
        body.prima_modules,
        "prima_modules" in fields,
        body.prima_department,
        "prima_department" in fields,
        body.prima_add,
        body.prima_hide,
    )
    await db.commit()
    autolink.later(background, principal.workspace_id, [user_id])  # P128
    # P150: their open office asks again who they are; Prima's frame reloads its menu.
    await events.publish(principal.workspace_id, "member.access", {"user_id": user_id})
    return await _one_out(db, principal, user_id)


def _words(w: dict[str, str]) -> str:
    return w.get(current_lang()) or w["en"]


@router.get("/prima-modules")
async def prima_modules(
    principal: Principal = Depends(require("members.manage")),
) -> dict[str, object]:
    """P99: Prima's screens to choose from, in its own apps and groups and the reader's
    language; the ones everyone keeps; and the ones the reader may give (null: all)."""
    always = set(modules.ALWAYS)
    return {
        "enabled": prima_client.enabled(principal.workspace_id),
        "always": list(modules.ALWAYS),
        "mine": None if principal.role == "owner" else principal.prima_modules,
        "apps": [
            {
                "id": a["id"],
                "title": _words(a["title"]),
                "blurb": _words(a["blurb"]),
                "groups": [
                    {
                        "title": _words(g["title"]),
                        "modules": [
                            {
                                "id": x["id"],
                                "title": _words(x["title"]),
                                "blurb": _words(x["blurb"]),
                                "always": x["id"] in always,
                            }
                            for x in g["modules"]
                        ],
                    }
                    for g in a["groups"]
                ],
            }
            for a in modules.catalog()["apps"]  # type: ignore[union-attr]
        ],
    }


# Prima's roles (apps/prima/packages/core User role), named as its own menu names them.
PRIMA_ROLE_LABELS = {
    "director": Msg("Group leadership"),
    "pwvsb_officer": Msg("PWVSB staff"),
    "company_manager": Msg("Company Manager"),
    "admin_exec": Msg("Admin Executive"),
    "supervisor": Msg("Supervisor"),
    "guard": Msg("Guard"),
    "site_device": Msg("Site device"),
}


def _prima_role(role: str) -> str:
    label = PRIMA_ROLE_LABELS.get(role)
    return label.render() if label is not None else role


def _screen_names(ids: list[str]) -> list[dict[str, str]]:
    names = modules.titles()
    lang = current_lang()
    return [{"id": v, "title": names[v].get(lang) or names[v]["en"]} for v in ids if v in names]


def _effective_out(e: screen_access.Effective) -> dict[str, object]:
    """P128: what Members > Access shows of what they really get in Prima."""
    names = {x["id"]: x["title"] for x in _screen_names([n.screen for n in e.needs])}
    lang = current_lang()
    tip = e.suggestion
    return {
        "role": e.role,
        "role_label": _prima_role(e.role),
        "department": e.department,
        "how": e.how,
        "screens": _screen_names(e.screens),
        "needs": [
            {
                "id": n.screen,
                "title": names.get(n.screen, n.screen),
                "kind": n.kind,
                "departments": n.departments,
                "jobs": [j.get(lang) or j["en"] for j in n.jobs],
            }
            for n in e.needs
        ],
        "company_access": _screen_names(e.company_access),
        "suggestion": (
            {
                "department": tip.department,
                "adds": _screen_names(tip.adds),
                "sensitive": tip.sensitive,
            }
            if tip
            else None
        ),
    }


def _preview(
    m: Membership, modules_q: str | None, department_q: str | None
) -> tuple[list[str] | None, str | None]:
    """P128: the modules and department to explain: the saved ones, or (Members > Access before
    Save) the ones on the form. `modules` "all" is everything their role allows."""
    chosen = m.prima_modules
    if modules_q is not None:
        if modules_q == "all":
            chosen = None
        else:
            want = [x for x in modules_q.split(",") if x]
            if any(x not in set(modules.kept_ids()) for x in want):
                raise api_error(
                    status.HTTP_422_UNPROCESSABLE_CONTENT,
                    "bad_module",
                    "Pick Prima screens from the list.",
                )
            chosen = modules.clean(want)
    dept = m.prima_department if m.prima_department in prima_client.PRIMA_DEPARTMENTS else None
    if department_q is not None:
        if department_q in ("", "none"):
            dept = None
        elif department_q in prima_client.PRIMA_DEPARTMENTS:
            dept = department_q
        else:
            raise api_error(
                status.HTTP_422_UNPROCESSABLE_CONTENT,
                "bad_prima_department",
                "Pick a Prima department from the list.",
            )
    return chosen, dept


def _preview_screens(
    m: Membership, add_q: str | None, hide_q: str | None
) -> tuple[list[str], list[str]]:
    """P150: the screens added and hidden to explain: the saved ones, or the form's."""
    add, hide = modules.screens_of(m.prima_screens)
    known = set(modules.kept_ids())
    for q, which in ((add_q, "add"), (hide_q, "hide")):
        if q is None:
            continue
        want = [x for x in q.split(",") if x]
        if any(x not in known for x in want):
            raise api_error(
                status.HTTP_422_UNPROCESSABLE_CONTENT,
                "bad_module",
                "Pick Prima screens from the list.",
            )
        if which == "add":
            add = want
        else:
            hide = want
    return modules.screens_of({"add": add, "hide": [x for x in hide if x not in add]})


def _need_out(n: screen_access.Need) -> dict[str, object]:
    lang = current_lang()
    return {
        "kind": n.kind,
        "departments": n.departments,
        "jobs": [j.get(lang) or j["en"] for j in n.jobs],
    }


def _custom_out(
    have: list[str] | None, role: str | None, add: list[str], hide: list[str]
) -> dict[str, object]:
    """P150: all their Prima role allows, with screens added and hidden: how many screens
    their role (and department) opens, each added screen and whether it opens (else what it
    needs), the hidden ones, and what every other screen would need (for the Add picker).
    `have` None: their Prima staff record's role is set in Prima (the office cannot add)."""
    names = {x["id"]: x["title"] for x in _screen_names(list(modules.ids()))}
    opens = set(have or [])
    always = set(modules.ALWAYS)
    others = (
        # P154: the Library, Forms and AI reports are switched on their Library card instead.
        [v for v in modules.ids() if v not in opens and v not in always and v not in DOCS]
        if have is not None and role
        else []
    )
    needs = {v: _need_out(screen_access.need(v, role)) for v in others} if role else {}
    return {
        "known": have is not None,
        "from_role": len([v for v in have or [] if v not in hide]) if have is not None else None,
        "added": [
            {
                "id": v,
                "title": names.get(v, v),
                "opens": have is None or v in opens,
                "need": None if have is None or v in opens else needs.get(v),
            }
            for v in add
        ],
        "hidden": [{"id": v, "title": names.get(v, v)} for v in hide],
        "others": [{"id": v, "title": names.get(v, v), **needs[v]} for v in others],
    }


def _custom_role_screens(cr: CustomRole | None) -> dict[str, object] | None:
    """P159: the custom role they follow and the Prima screens it gives (for Prima access)."""
    if cr is None:
        return None
    only, add, hide = modules.custom_lists(cr)
    return {
        "id": cr.id,
        "name": cr.name,
        "only": _screen_names(only) if only is not None else None,
        "added": _screen_names(add),
        "hidden": _screen_names(hide),
    }


@router.get("/{user_id}/prima")
async def member_prima(
    user_id: str,
    modules_q: str | None = Query(default=None, alias="modules", max_length=4000),
    department_q: str | None = Query(default=None, alias="department", max_length=40),
    add_q: str | None = Query(default=None, alias="add", max_length=4000),
    hide_q: str | None = Query(default=None, alias="hide", max_length=4000),
    principal: Principal = Depends(require("members.manage")),
    db: AsyncSession = Depends(get_db),
) -> dict[str, object]:
    """P99: the Prima role this member has and where it is set, for the Access section.
    P128: and what they really get there (`effective`: their Prima role and department, the
    screens that open, and what each picked screen that does not open needs), by Prima's own
    menu rule (prima/screen_access.py). `modules` and `department` explain the form before it
    is saved. P150: `custom` (with all their Prima role allows): the screens added on top and
    hidden (`add`, `hide` explain the form's), see _custom_out."""
    m = await _membership(db, principal.workspace_id, user_id)
    if not _member_in_scope(principal, m):
        raise api_error(status.HTTP_404_NOT_FOUND, "member_not_found", "That member is not here.")
    own_chosen, dept = _preview(m, modules_q, department_q)
    own_add, own_hide = _preview_screens(m, add_q, hide_q) if own_chosen is None else ([], [])
    # P159: the screens of the custom role they follow, with their own on top.
    cr = await prima_client.custom_role_of(db, m)
    chosen, screens = modules.merged(own_chosen, {"add": own_add, "hide": own_hide}, cr)
    add, hide = modules.screens_of(screens) if chosen is None else ([], [])
    out: dict[str, object] = {
        "enabled": prima_client.enabled(principal.workspace_id),
        "role": None,
        "role_label": None,
        "where": "",
        "record": None,
        "effective": None,
        "custom": None,
        "custom_role": _custom_role_screens(cr),
    }
    if not out["enabled"]:
        out["where"] = render(Msg("Prima is not set up on this server."))
        return out
    office_role = render(role_label(m.role))
    if prima_client.opens_own(m):  # P106: the developer chose their own Prima account
        out["role"], out["role_label"] = "pwvsb_officer", _prima_role("pwvsb_officer")
        out["where"] = render(
            Msg("The developer opens Prima as their own account (set on the Prima page).")
        )
        e = screen_access.explain("pwvsb_officer", dept, None)
        out["custom"] = _custom_out(e.screens, "pwvsb_officer", add, hide)
        e.screens = [v for v in e.screens if v not in hide]
        out["effective"] = _effective_out(e)
        return out
    if await prima_client.borrows_top(db, m):
        # P181i: only the developer, by their own choice (set on the Prima page).
        out["role"], out["role_label"] = "director", _prima_role("director")
        out["where"] = render(
            Msg("The developer chose to open Prima as its top record (the CEO), on the Prima page.")
        )
        top = None if prima_client.all_of_prima(m) else chosen
        lead = screen_access.leaders(top)
        if chosen is None:
            out["custom"] = _custom_out(lead, "director", add, hide)
        out["effective"] = {
            "role": "director",
            "role_label": _prima_role("director"),
            "department": None,
            "how": "top",
            "screens": _screen_names([v for v in lead if v not in hide]),
            "needs": [],
            "company_access": [],
            "suggestion": None,
        }
        return out
    link = await db.get(PrimaLink, (principal.workspace_id, user_id))
    auto = prima_client.prima_role(m.role)
    own = link is None or link.how == "auto"
    if own:
        # Their own Prima account (made on their first open when they have no staff record of
        # their own): Prima opens what its menu gives this role and department.
        refused = link.department_refused if link is not None else None
        e = screen_access.explain(auto, dept, chosen, refused=refused)
        if chosen is None:
            out["custom"] = _custom_out(e.screens, auto, add, hide)
            # The added screens Prima will not open yet, and the department that opens most.
            e.needs = [screen_access.need(v, auto) for v in add if v not in e.screens]
            if e.needs and e.how != "refused":
                e.suggestion = screen_access.suggest(auto, e.department, add)
            e.screens = [v for v in e.screens if v not in hide]
        out["effective"] = _effective_out(e)
    elif chosen is None:
        # P150: a Prima staff record: its role is set in Prima; screens can only be hidden.
        out["custom"] = _custom_out(None, None, add, hide)
    if link is None:
        out["role"], out["role_label"] = auto, _prima_role(auto)
        out["where"] = render(
            Msg(
                "Not opened Prima yet. Prima uses their staff record if it has one; else they "
                "get {prima_role} from their office role ({role}).",
                prima_role=_prima_role(auto),
                role=office_role,
            )
        )
        return out
    out["record"] = link.prima_name
    if link.how == "auto":
        out["role"], out["role_label"] = auto, _prima_role(auto)
        out["where"] = render(
            Msg(
                "Their own Prima account, given from their office role ({role}) when they first "
                "opened Prima.",
                role=office_role,
            )
        )
        return out
    try:
        record = next((r for r in await prima_client.staff() if r.id == link.prima_user_id), None)
    except PrimaError:
        record = None
    if record is not None:
        out["role"], out["role_label"] = record.role, _prima_role(record.role)
    out["where"] = render(
        Msg(
            "Their Prima staff record ({name}). Its role is set in Prima, on that record.",
            name=link.prima_name,
        )
    )
    return out


# Registered last: "/{user_id}" must not catch "/hierarchy", "/prima-modules" and the rest.
@router.get("/{user_id}")
async def member_one(
    user_id: str,
    principal: Principal = Depends(require("read")),
    db: AsyncSession = Depends(get_db),
) -> MemberOut:
    """P120: one member, for their own page (a row of Members opens it), with the same rules as
    the list: someone outside the reader's part of the office is not here."""
    m = await _membership(db, principal.workspace_id, user_id)
    if not _member_in_scope(principal, m):
        raise api_error(status.HTTP_404_NOT_FOUND, "member_not_found", "That member is not here.")
    return await _one_out(db, principal, user_id)

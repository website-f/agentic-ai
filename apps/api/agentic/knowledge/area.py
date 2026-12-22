"""P212 (Fitri, 22 Dec 2026: "all users are able to see within their company assigned only ...
adjust the Library access based on the roles ... check all the staff posts from Prima ... inventory
staff must not see HR units or another company, they only see what they uploaded or what was shared
with them"): a person's part of the Library follows their Prima staff post.

The rule, by post (prima/screen_access.json has all 52):
- leaders (chairman ... ACT Director) and the office's owners, admins and IT support: everything;
- who runs a central department (its manager, deputy, team leader, HR Administrator): that
  department's unit of the group employer (PWVSB), restricted files too: `departments`;
- a company office post (Company Manager, Sector Head, Admin executive, Branch Manager): the
  companies Prima has them in, never the group employer's central units: `companies`;
- everyone else (an executive, data entry, a storekeeper, an auditor ...): their own files and what
  was shared with them, with their unit or with their company (knowledge/shares.py); `units` is the
  unit they work in (they may open it and file into it, and see their own files there);
- no Prima post: their own files, what is shared, and the plain (not restricted) Library files of
  their own company when it is not the group employer.
Files filed for the whole office (no company) that are not restricted stay open to everyone, and
extra access someone gave by hand (grants.py) still adds to it.

The area is worked out by the Prima sync (prima/mirror.py: every 30 minutes and seconds after a
post changes) and kept on the membership (memberships.library_area, migration 0107), so a request
reads it with the session and an agent's rule reads its owner's in the same query. No area kept
(an office without Prima): the office role's rules as before. With Prima connected and no area yet
(someone added a moment ago): nothing but their own files and what is shared, until the next sync.
"""

from collections.abc import Iterable
from dataclasses import dataclass, replace
from typing import Any

from sqlalchemy import ColumnElement, and_, exists, false, func, or_, select

from ..models import Department, DocFile, KnowledgeChunk, Membership

ALWAYS_ALL = frozenset({"owner", "admin", "it_support"})
LEADERS = frozenset(
    {
        "chairman", "vice_chairman", "ceo", "coo", "finance_director", "cos", "deputy_cos",
        "act_director",
    }
)  # fmt: skip
COMPANY_POSTS = frozenset({"sector_head", "company_manager", "admin_exec", "branch_manager"})

# A central post -> the Library units (library_units.UNITS) of its department.
_UNITS_OF: dict[tuple[str, ...], tuple[str, ...]] = {
    ("ogm", "ops_director", "ops_regional", "ops_om", "patrol_officer", "site_officer",
     "ops_staff"): ("operations",),
    ("it_manager", "it_lead", "it_executive"): ("it",),
    ("finance_deputy_director", "finance_leader", "finance_deputy", "finance_data_entry",
     "finance_account_manager", "finance_staff", "credit_officer"): ("finance", "ap_administrator"),
    ("hr",): ("hr",),
    ("cos_office",): ("chief_of_staff",),
    ("fwm_manager", "fwm_deputy", "fwm_executive", "fwm_despatch"): ("fwm",),
    ("proc_manager", "proc_executive", "proc_storekeeper"): ("procurement", "warehouse_inventory"),
    ("act_manager", "act_auditor", "act_enforcement"): ("audit",),
    ("arms_control",): ("arms_control",),
    ("cms",): ("cms",),
    ("transport",): ("logistic",),
    ("pdpa",): ("pdpa",),
    ("legal",): ("legal",),
    ("director_office",): ("director_office",),
    ("marketing_manager", "marketing_deputy", "marketing_executive"): ("marketing",),
    ("asset_director", "asset_staff"): ("asset_prisma",),
}  # fmt: skip
UNITS_OF: dict[str, tuple[str, ...]] = {p: u for ps, u in _UNITS_OF.items() for p in ps}
# Who reads the whole unit; the others of the unit read their own and what is shared.
HEADS = frozenset(
    {
        "ogm", "ops_director", "it_manager", "it_lead", "finance_deputy_director",
        "finance_leader", "hr", "fwm_manager", "fwm_deputy", "proc_manager", "act_manager",
        "marketing_manager", "marketing_deputy", "asset_director",
    }
)  # fmt: skip


@dataclass(frozen=True)
class Area:
    all: bool = False
    post: str = ""  # the Prima post it comes from ("" = none)
    departments: frozenset[str] = frozenset()  # read whole (a head)
    companies: frozenset[str] = frozenset()  # read whole (a company office)
    plain_companies: frozenset[str] = frozenset()  # read, not the restricted files
    units: frozenset[str] = frozenset()  # works in: opens it, files into it, shares reach it
    works_in: frozenset[str] = frozenset()  # companies they work in (shares reach it)
    homes: frozenset[str] = frozenset()  # other companies holding a department of theirs

    @property
    def browses(self) -> frozenset[str]:
        """The companies their Library lists (their units are listed apart)."""
        return self.companies | self.plain_companies | self.homes

    def stored(self) -> dict[str, Any]:
        return {
            "all": self.all,
            "post": self.post,
            "departments": sorted(self.departments),
            "companies": sorted(self.companies),
            "plain_companies": sorted(self.plain_companies),
            "units": sorted(self.units),
            "works_in": sorted(self.works_in),
            "homes": sorted(self.homes),
        }

    def manages(self, branch_id: str | None, department_id: str | None) -> bool:
        """The place is theirs to run (change, sort, share)."""
        return (
            self.all
            or bool(department_id and department_id in self.departments)
            or bool(branch_id and branch_id in self.companies)
        )

    def opens(self, branch_id: str | None, department_id: str | None) -> bool:
        """The place shows in their Library (inside it, the file rules decide)."""
        if self.manages(branch_id, department_id):
            return True
        if department_id:
            return department_id in self.units or bool(
                branch_id and branch_id in self.plain_companies
            )
        return bool(branch_id) and branch_id in self.plain_companies

    def may_file(self, branch_id: str | None, department_id: str | None) -> bool:
        """May put a file there: a place they open, or their company with no unit."""
        if self.opens(branch_id, department_id):
            return True
        return bool(branch_id) and not department_id and branch_id in self.works_in


NOTHING = Area()
EVERYTHING = Area(all=True)


def parse(raw: Any) -> Area | None:
    if not isinstance(raw, dict):
        return None

    def ids(k: str) -> frozenset[str]:
        v = raw.get(k)
        return frozenset(x for x in v if isinstance(x, str)) if isinstance(v, list) else frozenset()

    return Area(
        all=raw.get("all") is True,
        post=str(raw.get("post") or ""),
        departments=ids("departments"),
        companies=ids("companies"),
        plain_companies=ids("plain_companies"),
        units=ids("units"),
        works_in=ids("works_in"),
        homes=ids("homes"),
    )


def of_member(m: Any) -> Area | None:
    """The area a session (or an agent acting for a person) works with. None: the office role's
    rules (no Prima here)."""
    from ..prima import client

    if str(m.role) in ALWAYS_ALL:
        return None
    a = parse(getattr(m, "library_area", None))
    if a is not None:
        from . import dept_scope

        # P109: "own department only", set by hand: of a company, only that department.
        if dept_scope.applies(m.role, m.library_scope) and (a.companies or a.plain_companies):
            own = frozenset({m.department_id} if m.department_id else ())
            a = replace(
                a,
                companies=frozenset(),
                plain_companies=frozenset(),
                departments=a.departments | (own if a.companies else frozenset()),
                units=a.units | own,
                homes=a.homes | a.companies | a.plain_companies,
            )
        return a
    return NOTHING if client.enabled() else None


def of(principal: Any) -> Area | None:
    return getattr(principal, "library_area", None)


def reads_all(principal: Any) -> bool:
    a = of(principal)
    return a.all if a is not None else bool(principal.scope.everything)


def companies_of(principal: Any) -> frozenset[str] | None:
    """The companies whose company kit, templates and packs they use (None: every one)."""
    a = of(principal)
    if a is not None:
        return None if a.all else a.browses | a.works_in
    sc = principal.scope
    return None if sc.everything else frozenset(sc.branch_ids or ())


def home(principal: Any) -> str | None:
    """Where a file goes when no place was picked: their own company."""
    a, mine = of(principal), principal.scope.branch_id
    if a is None or mine or not a.works_in:
        return mine
    return sorted(a.works_in)[0]


# ---------------------------------------------------------------- working it out


@dataclass(frozen=True)
class Places:
    """The workspace's units and companies, read once per sync."""

    unit_depts: dict[str, frozenset[str]]  # unit key -> department ids
    group: frozenset[str]  # the group employer's company ids
    company_of: dict[str, str]  # department id -> its company


async def places(db: Any, workspace_id: str) -> Places:
    from . import library_units

    found = await library_units.find(db, workspace_id)
    depts: dict[str, set[str]] = {u.key: {u.department.id} for u in found}
    company_of = {u.department.id: u.branch.id for u in found}
    # Asset Management works from Prisma Wiramaju: its department there is the same unit.
    if "asset_prisma" in depts:
        rows = await db.execute(
            select(Department.id, Department.branch_id).where(
                Department.workspace_id == workspace_id, Department.slug == "asset-management"
            )
        )
        for did, bid in rows.all():
            depts["asset_prisma"].add(did)
            company_of[did] = bid
    return Places(
        {k: frozenset(v) for k, v in depts.items()},
        frozenset(u.branch.id for u in found),
        company_of,
    )


def work_out(
    p: Places,
    *,
    role: str,
    post: str | None,
    companies: Iterable[str],
    home: str | None,
) -> Area:
    """`companies`: the office companies Prima has them in; `home`: their office company."""
    if role in ALWAYS_ALL or post in LEADERS:
        return Area(all=True, post=post or "")
    theirs = frozenset(c for c in companies if c)
    works = theirs or frozenset({home} if home else ())
    if post in COMPANY_POSTS:
        return Area(post=post, companies=theirs - p.group, works_in=works)
    if post:
        units = frozenset(d for k in UNITS_OF.get(post, ()) for d in p.unit_depts.get(k, ()))
        return Area(
            post=post,
            departments=units if post in HEADS else frozenset(),
            units=units,
            works_in=works,
            homes=frozenset(p.company_of[d] for d in units if d in p.company_of) - p.group,
        )
    return Area(plain_companies=works - p.group, works_in=works)


# ---------------------------------------------------------------- SQL


def _open_everywhere() -> ColumnElement[bool]:
    return and_(
        DocFile.library.is_(True),
        DocFile.quarantined.is_(False),
        DocFile.restricted.is_(False),
        DocFile.branch_id.is_(None),
    )


def managed_files(a: Area) -> ColumnElement[bool]:
    """SQL on DocFile: the files of the places a person runs (never someone's own desk)."""
    from ..documents.service import personal_file

    parts: list[ColumnElement[bool]] = []
    if a.departments:
        parts.append(DocFile.department_id.in_(sorted(a.departments)))
    if a.companies:
        parts.append(DocFile.branch_id.in_(sorted(a.companies)))
    return and_(or_(*parts), ~personal_file()) if parts else false()


def read_only_files(workspace_id: str, user_id: str, a: Area) -> ColumnElement[bool]:
    """SQL on DocFile: what they read besides their own and the places they run."""
    from . import shares

    parts = [_open_everywhere(), shares.files_where(workspace_id, user_id, a.units, a.works_in)]
    if a.plain_companies:
        parts.append(
            and_(
                DocFile.library.is_(True),
                DocFile.quarantined.is_(False),
                DocFile.restricted.is_(False),
                DocFile.branch_id.in_(sorted(a.plain_companies)),
            )
        )
    return or_(*parts)


def _own(user_id: str) -> ColumnElement[bool]:
    return or_(DocFile.created_by == f"user:{user_id}", DocFile.owner_user_id == user_id)


def reads(workspace_id: str, user_id: str, a: Area) -> ColumnElement[bool]:
    """SQL on DocFile: everything they read (their own, the places they run, shared ones)."""
    return or_(
        _own(user_id),
        and_(managed_files(a), DocFile.quarantined.is_(False)),
        read_only_files(workspace_id, user_id, a),
    )


def owner_limited(workspace_id: str, owner_user_id: str) -> ColumnElement[bool]:
    """SQL: the agent's owner has a Library area that is not everything."""
    from ..prima import client

    col = Membership.library_area
    kept = func.coalesce(func.jsonb_typeof(col), "null") == "object"
    limited = and_(kept, func.coalesce(col["all"].astext, "false") != "true")
    if client.enabled():  # none worked out yet: nothing but their own (as of_member)
        limited = or_(limited, ~kept)
    return exists(
        select(Membership.user_id).where(
            Membership.workspace_id == workspace_id,
            Membership.user_id == owner_user_id,
            Membership.role.not_in(sorted(ALWAYS_ALL)),
            limited,
        )
    )


def listed(workspace_id: str, user_id: str, key: str) -> Any:
    """Sub-query: the ids kept under `key` of a member's area."""
    col = Membership.library_area
    return select(func.jsonb_array_elements_text(col[key])).where(
        Membership.workspace_id == workspace_id,
        Membership.user_id == user_id,
        func.jsonb_typeof(col[key]) == "array",
    )


def owner_files(
    workspace_id: str, owner_user_id: str, restricted_dept: str | None = None
) -> ColumnElement[bool]:
    """`reads` in SQL, from the member's row in the same query: for an agent, of its owner (or of
    the person it is working for). A restricted file of the places they run is not for their
    agents, except `restricted_dept`'s (the agent's own department, documents.agent_files); their
    own files and what was shared with them always are."""
    from ..documents.service import personal_file
    from . import dept_scope, shares

    def kept(key: str) -> Any:
        return listed(workspace_id, owner_user_id, key)

    open_ = DocFile.restricted.is_(False)
    if restricted_dept:
        open_ = or_(open_, DocFile.department_id == restricted_dept)
    return or_(
        _own(owner_user_id),
        and_(
            DocFile.quarantined.is_(False),
            open_,
            ~personal_file(),
            or_(
                DocFile.department_id.in_(kept("departments")),
                DocFile.branch_id.in_(kept("companies")),
                and_(
                    DocFile.library.is_(True),
                    DocFile.restricted.is_(False),
                    DocFile.branch_id.in_(kept("plain_companies")),
                ),
            ),
            or_(  # P109: "own department only", set by hand
                ~dept_scope.limited(workspace_id, owner_user_id),
                dept_scope.own_department_files(workspace_id, owner_user_id),
            ),
        ),
        _open_everywhere(),
        shares.files_where(workspace_id, owner_user_id, kept("units"), kept("works_in")),
    )


# ---------------------------------------------------------------- SQL on Library passages


def _file_chunks(workspace_id: str, files: ColumnElement[bool]) -> ColumnElement[bool]:
    ids = select(DocFile.id).where(
        DocFile.workspace_id == workspace_id, DocFile.library.is_(True), files
    )
    return and_(KnowledgeChunk.source_kind == "file", KnowledgeChunk.source_id.in_(ids))


def chunks(workspace_id: str, user_id: str, a: Area, *, every_sop: bool) -> ColumnElement[bool]:
    """The passages a person finds: of the files they read, the SOPs of the whole office and of
    where they work, and linked SharePoint folders of the whole office or of their companies."""
    c = KnowledgeChunk
    sop = c.source_kind == "sop"
    if not every_sop:
        where = sorted(a.browses | a.works_in)
        dept = c.department_id
        inside = sorted(a.units | a.departments)
        sop = and_(
            sop,
            or_(c.branch_id.is_(None), c.branch_id.in_(where)),
            or_(dept.is_(None), dept.in_(inside), c.branch_id.in_(sorted(a.companies))),
        )
    return or_(
        _file_chunks(workspace_id, reads(workspace_id, user_id, a)),
        sop,
        and_(
            c.source_kind == "sharepoint",
            or_(c.branch_id.is_(None), c.branch_id.in_(sorted(a.browses))),
        ),
    )


def owner_chunks(
    workspace_id: str, user_id: str, restricted_dept: str | None = None
) -> ColumnElement[bool]:
    """`chunks` in SQL from the member's row, for an agent (its SOPs follow the agent's own
    company and department: knowledge/search.scope_where)."""
    c = KnowledgeChunk
    return or_(
        _file_chunks(workspace_id, owner_files(workspace_id, user_id, restricted_dept)),
        c.source_kind == "sop",
        and_(
            c.source_kind == "sharepoint",
            or_(
                c.branch_id.is_(None),
                *[
                    c.branch_id.in_(listed(workspace_id, user_id, k))
                    for k in ("companies", "plain_companies", "homes")
                ],
            ),
        ),
    )


async def member_area(db: Any, workspace_id: str, user_id: str) -> Area | None:
    """One member's area (None: the office role's rules, or not a member)."""
    m = await db.get(Membership, (workspace_id, user_id))
    return of_member(m) if m is not None else None

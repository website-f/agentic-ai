from datetime import datetime
from typing import Literal

from pydantic import BaseModel, EmailStr, Field, field_validator

from ..core.security import MIN_PASSWORD_LENGTH

Role = Literal[
    "owner",
    "admin",
    "it_support",  # P125
    "branch_manager",
    "hod",
    "group_hod",
    "unit_hod",  # P170
    "supervisor",
    "staff",
    "operator",
    "approver",
    "viewer",
    "management",
    "hr",
]
HEX_COLOR = r"^#[0-9a-fA-F]{6}$"
# P99: the office and Prima, or Prima only (core/access.py).
Access = Literal["agentic", "prima_only"]
# P99: Prima screen ids (prima/modules.py); null = all their Prima role allows.
PrimaModules = list[str] | None
# P106: the Prima department their own Prima account gets (prima/client.PRIMA_DEPARTMENTS).
PrimaDepartment = Literal[
    "transport", "procurement", "hr", "finance", "chief_of_staff", "it", "legal", "audit",
    "operations", "asset", "pdpa", "fwm", "cms",
]  # fmt: skip
# P109: what of the Library a member reads (knowledge/dept_scope.py).
LibraryScope = Literal["company", "department"]
# P144: the Library's units (knowledge/library_units.UNITS).
UnitKey = Literal[
    "hr", "audit", "finance",
    # P170: the units the office makes itself (knowledge/library_units.MADE).
    "warehouse_inventory", "asset_prisma", "logistic", "ap_administrator",
    # P212: the rest of Prima's central departments.
    "operations", "procurement", "fwm", "it", "chief_of_staff", "director_office", "legal",
    "pdpa", "marketing", "arms_control", "cms",
]  # fmt: skip


class LibraryGrants(BaseModel):
    """P144: extra Library access given to one member (knowledge/grants.py): units ("all" or
    some), companies ("all" or some ids) and departments (ids). Empty lists: none."""

    units: Literal["all"] | list[UnitKey] = Field(default_factory=list, max_length=30)
    companies: Literal["all"] | list[str] = Field(default_factory=list, max_length=500)
    departments: list[str] = Field(default_factory=list, max_length=200)


class _Password(BaseModel):
    @staticmethod
    def check_password(value: str) -> str:
        if len(value) < MIN_PASSWORD_LENGTH:
            raise ValueError(f"Use at least {MIN_PASSWORD_LENGTH} characters.")
        if value.strip() != value:
            raise ValueError("Remove spaces at the start or end.")
        return value


class SetupIn(_Password):
    workspace_name: str = Field(min_length=2, max_length=120)
    name: str = Field(min_length=1, max_length=120)
    email: EmailStr
    password: str = Field(max_length=200)

    _pw = field_validator("password")(_Password.check_password)


class LoginIn(BaseModel):
    email: EmailStr
    password: str = Field(min_length=1, max_length=200)


class ChangePasswordIn(_Password):
    current_password: str = Field(min_length=1, max_length=200)
    new_password: str = Field(max_length=200)

    _pw = field_validator("new_password")(_Password.check_password)


class UserOut(BaseModel):
    id: str
    email: str
    name: str
    must_change_password: bool
    # P57: two-step sign-in is on; the workspace asks for it and it is not set up yet.
    two_factor_enabled: bool = False
    two_factor_setup_required: bool = False
    # P73: the system's developer (an owner who also has the Feedbacks page).
    is_developer: bool = False


class WorkspaceOut(BaseModel):
    id: str
    name: str
    slug: str
    timezone: str


class BranchRef(BaseModel):
    """P98: a branch by id and name."""

    id: str
    name: str


class ScopeOut(BaseModel):
    kind: Literal["all", "branch", "department", "own"]
    label: str
    branch_id: str | None = None
    branch_name: str | None = None
    department_id: str | None = None
    department_name: str | None = None
    # P98: every branch their scope covers (home first), with names.
    branches: list[BranchRef] = []
    # P144: the companies given to them in the Library (Members page), with names.
    library_branches: list[BranchRef] = []


class MeOut(BaseModel):
    user: UserOut
    workspace: WorkspaceOut
    role: Role
    permissions: list[str]
    scope: ScopeOut | None = None
    assignable_roles: list[str] = []  # P92: the roles this person may give others
    # P99: Prima only (the office's pages are closed to them) and their chosen Prima screens.
    access: Access = "agentic"
    prima_modules: PrimaModules = None
    # P123: Prima is set up for this workspace: the app opens on Prima after signing in.
    prima: bool = False
    # P156: the largest file this person may upload, in MB (documents/limits.py).
    upload_limit_mb: int = 100
    # P204: which of the Library, Forms and AI reports this person has (core/access.docs_given,
    # as given to them before P200): the office's Library, Forms, AI reports and Library analytics
    # pages (the Agentic hub) show only these.
    docs: list[str] = []


class DepartmentRef(BaseModel):
    """P109: a department and its company (a head may head departments of several)."""

    id: str
    name: str
    branch_id: str | None = None
    branch_name: str | None = None


class MemberOut(BaseModel):
    user_id: str
    email: str
    name: str
    role: Role
    is_active: bool
    must_change_password: bool
    last_login_at: datetime | None
    joined_at: datetime
    branch_id: str | None = None  # the home (primary) branch
    branch_name: str | None = None
    # P98: every branch they work in, home first (branch_id is branches[0]).
    branches: list[BranchRef] = []
    department_id: str | None = None
    department_name: str | None = None
    agents: int = 0  # personal agents
    microsoft: bool = False  # P82: signed in with their Microsoft work account here
    # P97: who they report to, whether they head their department, how many report to them.
    reports_to_user_id: str | None = None
    reports_to_name: str | None = None
    heads_department: bool = False
    manages: int = 0
    # P99: what they reach: the office and Prima, or Prima only; and their Prima screens.
    access: Access = "agentic"
    prima_modules: PrimaModules = None
    prima_department: PrimaDepartment | None = None  # P106
    # P109: the departments they head (any company), what of the Library they read, and
    # whether they may upload files for other companies.
    head_of: list[DepartmentRef] = []
    library_scope: LibraryScope = "company"
    uploads_for_others: bool = False
    # P144: extra Library access given to them (units, companies, departments); null: none.
    library_grants: LibraryGrants | None = None
    # P111: their job title (designation) on the organization chart.
    job_title: str | None = None
    # P145: the position they hold in the group structure (null: not sorted yet), and their
    # work email from the staff lists.
    position_id: str | None = None
    work_email: str | None = None
    # P150: Prima screens added on top of all their Prima role allows, and screens hidden from
    # them (prima/modules.py); office permissions given to or taken from them on top of their
    # role (core/security.MemberRole).
    prima_add: list[str] = []
    prima_hide: list[str] = []
    # P154: which of the Library, Forms and AI reports they have (Prima screens since P153;
    # core/access.docs_given).
    docs_screens: list[str] = []
    permission_grant: list[str] = []
    permission_revoke: list[str] = []
    # P159: the custom role they follow (null: their office role only).
    custom_role_id: str | None = None
    custom_role_name: str | None = None
    # P179p: their Prima post (the post their custom role stands for), and their own Prima
    # account (for setting the post from Members and organization).
    prima_post: str | None = None
    prima_user_id: str | None = None


class MembersSummary(BaseModel):
    """P82: the whole list the reader may see (filters and search left out)."""

    members: int
    owners_admins: int
    temp_password: int
    microsoft: int
    agents: int
    roles: dict[str, int]


class MembersPageOut(BaseModel):
    """P82: one page of members (GET /api/members?page=...)."""

    items: list[MemberOut]
    total: int  # matching the filters and search
    page: int
    page_size: int
    summary: MembersSummary


class MembersBulkIn(BaseModel):
    user_ids: list[str] = Field(min_length=1, max_length=100)
    # P97 "manager": everyone ticked reports to manager_id (null: to no one).
    # P99 "prima": everyone ticked gets this access and/or these Prima screens.
    action: Literal["remove", "access", "manager", "prima"]
    role: Role | None = None
    branch_id: str | None = None
    department_id: str | None = None
    # P98: every branch they work in (branch_id, or the department's branch, is the home).
    branch_ids: list[str] | None = Field(default=None, max_length=100)
    manager_id: str | None = Field(default=None, max_length=40)
    # P127 (action "manager"): why, sent with the line to Prima's org chart (optional).
    line_reason: str | None = Field(default=None, max_length=300)
    # P99 (action "prima"): leave out what does not change; prima_modules null = all.
    access: Access | None = None
    prima_modules: PrimaModules = Field(default=None, max_length=200)


class MembersBulkResult(BaseModel):
    user_id: str
    ok: bool
    message: str | None = None


class MembersBulkOut(BaseModel):
    results: list[MembersBulkResult]
    done: int
    skipped: int


class MemberCreateIn(BaseModel):
    email: EmailStr
    name: str = Field(min_length=1, max_length=120)
    role: Role
    branch_id: str | None = None
    department_id: str | None = None
    branch_ids: list[str] | None = Field(default=None, max_length=100)  # P98
    # P99: the office and Prima (default), or Prima only; their Prima screens (null = all).
    access: Access = "agentic"
    prima_modules: PrimaModules = Field(default=None, max_length=200)
    prima_department: PrimaDepartment | None = None  # P106


class MemberCreateOut(BaseModel):
    member: MemberOut
    temp_password: str | None  # shown once; None when an existing account was added


class MemberUpdateIn(BaseModel):
    # P92: any of role (with its place), name and email; leave out what does not change.
    role: Role | None = None
    branch_id: str | None = None
    department_id: str | None = None
    branch_ids: list[str] | None = Field(default=None, max_length=100)  # P98: all branches
    name: str | None = Field(default=None, min_length=1, max_length=120)
    email: EmailStr | None = None
    # P97: heads their department; reports to this manager (send null to clear).
    heads_department: bool | None = None
    reports_to_user_id: str | None = Field(default=None, max_length=40)
    # P127: why the line changed, sent with it to Prima's org chart (optional).
    line_reason: str | None = Field(default=None, max_length=300)
    # P109: every department they head (any company; [] = none). Replaces heads_department.
    head_of: list[str] | None = Field(default=None, max_length=50)
    # P99: what they reach, and their Prima screens (send null for all their role allows).
    access: Access | None = None
    prima_modules: PrimaModules = Field(default=None, max_length=200)
    # P106: their Prima department (send null for none).
    prima_department: PrimaDepartment | None = None
    # P111: their job title on the organization chart (send "" or null to clear).
    job_title: str | None = Field(default=None, max_length=120)
    # P145: their work email from the staff lists (send null to clear; members.manage).
    work_email: EmailStr | None = None


class MemberTeamIn(BaseModel):
    """P97: the people who report to a manager (the whole list; others are let go)."""

    user_ids: list[str] = Field(default_factory=list, max_length=500)


class HierarchyPerson(BaseModel):
    """P111: one box of the organization chart (org/hierarchy.py). `limited`: a manager above
    the reader they would not otherwise see: name, job title, company and department only."""

    user_id: str
    name: str
    job_title: str | None = None
    role: Role | None = None
    branch_id: str | None = None
    branch_name: str | None = None
    branch_ids: list[str] = []
    department_id: str | None = None
    department_name: str | None = None
    reports_to_user_id: str | None = None
    # Their manager's name when the reader does not see the manager's own box.
    reports_to_name: str | None = None
    direct_reports: int | None = None
    heads_department: bool = False
    is_active: bool = True
    limited: bool = False
    # P113: the reader may change this person's line and job title.
    editable: bool = False


class HierarchyOut(BaseModel):
    """P111: everyone on the chart the reader may see, and whether they may change it."""

    people: list[HierarchyPerson]
    me: str
    can_edit: bool
    whole: bool  # sees the whole workspace in full (else their part, the rest by name only)
    # P113: where they change it: the workspace, their branch or department (None: view only).
    edit_scope: Literal["all", "branch", "department"] | None = None


class MyHierarchyOut(BaseModel):
    """P111: My workspace: my managers up to the top (mine first) and the people under me."""

    me: HierarchyPerson
    chain: list[HierarchyPerson]
    reports: list[HierarchyPerson]
    below: int  # everyone under me, down every line
    # P120: everyone under me down every line (each with who they report to), for the tree on
    # My workspace; at most LINE_SHOWN of them.
    line: list[HierarchyPerson] = []


class CustomRoleIn(BaseModel):
    """P159: a custom role, as saved on Roles and access. `prima_modules` not null: only these
    Prima screens; null: all the base role's Prima role allows, with prima_add and prima_hide."""

    name: str = Field(min_length=1, max_length=80)
    description: str = Field(default="", max_length=500)
    base_role: Role
    grant: list[str] = Field(default=[], max_length=100)
    revoke: list[str] = Field(default=[], max_length=100)
    prima_modules: PrimaModules = Field(default=None, max_length=200)
    prima_add: list[str] = Field(default=[], max_length=200)
    prima_hide: list[str] = Field(default=[], max_length=200)


class CustomRoleOut(BaseModel):
    id: str
    name: str
    description: str
    base_role: Role
    grant: list[str]
    revoke: list[str]
    prima_modules: PrimaModules = None
    prima_add: list[str] = []
    prima_hide: list[str] = []
    # Library, Forms and AI reports, as the role gives them (core/access.docs_given).
    docs_screens: list[str] = []
    # What the role may do in this workspace (base role, role access, then its changes).
    effective: list[str] = []
    members: int = 0
    created_at: datetime
    updated_at: datetime
    # P179p: the Prima post this role stands for (a core POSTS key or "custom:<position id>");
    # None for a role named by hand.
    prima_post: str | None = None


class CustomRolesOut(BaseModel):
    roles: list[CustomRoleOut]
    can_edit: bool
    # The permissions a custom role may give or take (never an owner-only power or "read").
    grantable: list[str]
    # What each base role may do in this workspace (after the owner's role access), and what
    # the reader may give (a custom role never gives more than its maker has).
    bases: dict[str, list[str]] = {}
    givable: list[str] = []


class PostHolder(BaseModel):
    id: str
    name: str


class PostRoleOut(BaseModel):
    """P179p: one Prima post and the office role that goes with it."""

    key: str
    label: dict[str, str]  # {"en", "ms"}
    group: str  # leaders | central | operations | company | added
    unit: str
    # An added post (Staff posts): the Prima post whose access it carries, and the post above.
    works_like: str | None = None
    under: str | None = None
    role: CustomRoleOut
    # The Prima screens the post opens by Prima's own menu rule (screen_access.json).
    views: list[str] = []
    holders: list[PostHolder] = []


class PostRolesOut(BaseModel):
    posts: list[PostRoleOut]
    can_edit: bool
    grantable: list[str]
    bases: dict[str, list[str]] = {}
    givable: list[str] = []
    # Office levels a post may be based on (the owner, global admin and IT support are kept for
    # people the office names itself).
    levels: list[str] = []
    # Screens everyone keeps (always on).
    always: list[str] = []
    # Office screens Prima draws (Library, Forms, AI reports): given by the role, not by a post.
    docs: list[str] = []


class CustomRoleSaved(BaseModel):
    role: CustomRoleOut
    # How many people follow it (they get the change from their next click).
    affected: int


class CustomRoleDeleted(BaseModel):
    deleted: str
    # The people who followed it, and where they went: "custom" (another custom role, named in
    # moved_to) or "base" (back to the base office role they had).
    moved: int
    moved_to: str | None = None
    moved_to_name: str | None = None
    fallback: Literal["custom", "base"]


class MemberCustomRoleIn(BaseModel):
    """P159: the custom role a member follows (null: none, their office role only)."""

    custom_role_id: str | None = Field(default=None, max_length=40)
    # Where they sit when its base role works inside a company (left out: where they are now).
    branch_id: str | None = None
    department_id: str | None = None
    branch_ids: list[str] | None = Field(default=None, max_length=100)


class PrimaAccessIn(BaseModel):
    """P99: what one member reaches. Leave out what does not change; prima_modules null is
    all their Prima role allows."""

    access: Access | None = None
    prima_modules: PrimaModules = Field(default=None, max_length=200)
    # P106: the Prima department their own Prima account gets (send null for none).
    prima_department: PrimaDepartment | None = None
    # P150: with all their Prima role allows (prima_modules null): screens added on top and
    # screens hidden (send the whole list each time). Ignored with chosen screens.
    prima_add: list[str] | None = Field(default=None, max_length=200)
    prima_hide: list[str] | None = Field(default=None, max_length=200)


class DocsScreensIn(BaseModel):
    """P154: switch the Library, Forms and AI reports on or off for one member (left out: as
    they are)."""

    library: bool | None = None
    forms: bool | None = None
    aireports: bool | None = None


class LibraryAccessIn(BaseModel):
    """P109: what of the Library one member reads, and whether they may upload files for
    other companies. Leave out what does not change."""

    library_scope: LibraryScope | None = None
    uploads_for_others: bool | None = None
    # P144: extra Library access (replaces what they had; null or all empty: none).
    grants: LibraryGrants | None = None
    # P154: the Library, Forms and AI reports screens in Prima.
    screens: DocsScreensIn | None = None


class TempPasswordOut(BaseModel):
    temp_password: str


class DepartmentOut(BaseModel):
    id: str
    branch_id: str
    name: str
    slug: str
    position: int


class BranchOut(BaseModel):
    id: str
    name: str
    slug: str
    color: str
    isolated: bool
    created_at: datetime
    departments: list[DepartmentOut]
    industry: str = ""
    # P33: standard | confidential | local_only (which AI providers may see its work).
    data_level: str = "standard"
    # Set on create with starter_team: the agents added (org/starter.py StarterResult).
    starter: dict | None = None


class BranchCreateIn(BaseModel):
    name: str = Field(min_length=1, max_length=120)
    color: str = Field(default="#13895f", pattern=HEX_COLOR)
    isolated: bool = False
    seed_departments: bool = True
    # P19: what the company does (picks its starter team), and whether to add that team now.
    industry: str | None = Field(default=None, max_length=60)
    starter_team: bool = False


class StarterTeamIn(BaseModel):
    industry: str = Field(default="general", min_length=1, max_length=60)


class BranchUpdateIn(BaseModel):
    name: str | None = Field(default=None, min_length=1, max_length=120)
    color: str | None = Field(default=None, pattern=HEX_COLOR)
    isolated: bool | None = None
    data_level: Literal["standard", "confidential", "local_only"] | None = None


class DepartmentCreateIn(BaseModel):
    name: str = Field(min_length=1, max_length=120)


class DepartmentUpdateIn(BaseModel):
    name: str | None = Field(default=None, min_length=1, max_length=120)
    position: int | None = Field(default=None, ge=0, le=999)


class AuditOut(BaseModel):
    id: int
    ts: datetime
    actor: str
    actor_name: str | None
    action: str
    target: str | None
    before: dict | None
    after: dict | None
    note: str | None


class AuditPage(BaseModel):
    items: list[AuditOut]
    next_before_id: int | None
    # First page only: entries per kind (signin, people, org, work, agents, other) and in all.
    kinds: dict[str, int] | None = None
    total: int | None = None


class ComponentStatus(BaseModel):
    name: str
    ok: bool
    detail: str
    latency_ms: int | None = None


class SystemStatusOut(BaseModel):
    ok: bool
    version: str
    components: list[ComponentStatus]
    counts: dict[str, int]

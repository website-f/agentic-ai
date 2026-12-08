"""Password hashing (argon2id), session tokens, and role permissions."""

import asyncio
import hashlib
import secrets
import string
from collections.abc import Mapping
from concurrent.futures import ThreadPoolExecutor
from contextvars import ContextVar
from typing import Any

from argon2 import PasswordHasher
from argon2.exceptions import InvalidHashError, VerificationError, VerifyMismatchError

_ph = PasswordHasher()  # argon2id, library defaults (RFC 9106 low-memory profile)

# Verifying against this when the email is unknown keeps login timing flat,
# so response time does not reveal which emails have accounts.
_DUMMY_HASH = _ph.hash("timing-equalizer-not-a-real-password")

MIN_PASSWORD_LENGTH = 10


def hash_password(password: str) -> str:
    return _ph.hash(password)


def verify_password(password_hash: str | None, password: str) -> bool:
    try:
        return _ph.verify(password_hash or _DUMMY_HASH, password) and password_hash is not None
    except (VerifyMismatchError, VerificationError, InvalidHashError):
        return False


def needs_rehash(password_hash: str) -> bool:
    return _ph.check_needs_rehash(password_hash)


# P181f: one argon2id check is ~50-100 ms of CPU (and 64 MiB) and ran on the api's event loop,
# so a burst of sign-ins at shift change paused every other request of that process for it.
# argon2 releases the GIL, so these run beside the loop; two at a time per process caps the
# memory (2 x 64 MiB) where the loop ran one at a time before.
_HASH_POOL = ThreadPoolExecutor(max_workers=2, thread_name_prefix="argon2")


async def verify_password_async(password_hash: str | None, password: str) -> bool:
    """verify_password off the event loop (same answer, same flat timing)."""
    return await asyncio.get_running_loop().run_in_executor(
        _HASH_POOL, verify_password, password_hash, password
    )


async def hash_password_async(password: str) -> str:
    """hash_password off the event loop."""
    return await asyncio.get_running_loop().run_in_executor(_HASH_POOL, hash_password, password)


def new_token() -> str:
    return secrets.token_urlsafe(32)


def token_hash(token: str) -> str:
    """Sessions are stored by hash, so a database leak does not leak live cookies."""
    return hashlib.sha256(token.encode()).hexdigest()


def temp_password(length: int = 14) -> str:
    # No look-alike characters (0/O, 1/l/I): this gets read aloud or typed from a screen.
    alphabet = "".join(c for c in string.ascii_letters + string.digits if c not in "0O1lI")
    return "".join(secrets.choice(alphabet) for _ in range(length))


ROLES = (
    "owner",
    # P125: shown as "Global admin" (one day "admin" may also mean an administrator per branch;
    # the id stays "admin").
    "admin",
    # P125 (the owner, 23 Nov 2026: "another high-privilege role under admin: IT support"): an
    # admin's access, but every change they make to members, the organization, access and the
    # workspace's settings waits for an owner, the developer or a global admin to approve it
    # (org/held.py). They never give the owner, global admin or IT support roles themselves.
    "it_support",
    "branch_manager",
    "hod",
    # P120 (Fitri, 20 Nov 2026: "HOD is for one company, so create another HOD role that
    # manages several branches/companies"): a head of department over every company they are
    # added to. Sees and runs those companies like a branch manager, with an HOD's powers.
    "group_hod",
    # P170 (Fitri, 2 Dec 2026: "Unit HOD"): like the group HOD, but over Library units instead of
    # companies: given one or more units (their Library grants, knowledge/grants.py), they see and
    # manage those units' documents only, not their company's or any other company's.
    "unit_hod",
    "supervisor",
    "staff",
    "operator",
    "approver",
    "viewer",
    # P92: leadership roles that see the whole workspace: admin's access without the AI
    # engine, file storage and MCP tools (the owner can change that: Roles and access).
    "management",
    "hr",
)

# Office roles (P9) see and act only inside their scope (api/scope.py): a branch manager
# their branch, a HOD and a supervisor their department, staff their own agents. The
# workspace roles (owner, admin, operator, approver, viewer) see the whole workspace.
SCOPED_ROLES = frozenset({"branch_manager", "group_hod", "unit_hod", "hod", "supervisor", "staff"})
# P120: the scoped roles that see and run whole companies (each company they are added to).
COMPANY_ROLES = frozenset({"branch_manager", "group_hod"})
# P170: the role whose Library is its units only (knowledge/grants.py units_only).
UNIT_ROLES = frozenset({"unit_hod"})

# P125: the roles above everyone else. IT support never gives (or changes someone in) one of
# them; only owners and global admins approve what IT support asks (org/held.py).
HIGH_ROLES = frozenset({"owner", "admin", "it_support"})
HELD_ROLE = "it_support"
APPROVER_ROLES = frozenset({"owner", "admin"})  # the developer is an owner

_ADMIN = {
    "read",
    "office.view",
    "org.read",
    "members.manage",
    "org.manage",
    "audit.read",
    "work.write",
    "approvals.decide",
    "agents.manage",
    "engine.manage",
    "brain.manage",
    "channels.manage",
    "vault.manage",
    "assistants.use",
    # P92: the AI engine's pages and reads (providers, models, usage), file storage settings
    # and MCP tools, each its own switch so the owner can give or take them per role.
    "engine.view",
    "storage.manage",
    "mcp.manage",
    # P150: Forms & reports: see and hand in forms (everyone by default), and add and change
    # forms and review what people hand in (people who run a company or team).
    "forms.view",
    "forms.manage",
}

# P92: management and HR run the whole workspace like an admin, without the AI engine
# (seeing or changing it), file storage and MCP tools.
_LEADERSHIP = _ADMIN - {"engine.manage", "engine.view", "storage.manage", "mcp.manage"}

# P36 "office.view": the office beyond your own work (the command center, every agent, the
# brain, skills, schedules, the company overview, setup pages). Everyone but staff, who
# keep to their own desk, their own AI and the work and files they are part of.

# P30 "assistants.use": private personal assistants (company pulse, team performance, Gmail,
# calendar, chasing people) are for people who manage others: owner, admin, branch manager,
# HOD and supervisor. Everyone else has at most one personal AI, their twin (agents.own).

# Capabilities per role. Approver and operator are siblings, not a ladder:
# operators drive work, approvers decide on it.
PERMISSIONS: dict[str, frozenset[str]] = {
    "owner": frozenset(_ADMIN | {"members.assign_owner"}),
    "admin": frozenset(_ADMIN),
    # P125: an admin's access; their admin changes are held for approval (org/held.py).
    "it_support": frozenset(_ADMIN),
    # Manage agents, work, approvals, logins and their own people, within the branch.
    "branch_manager": frozenset(
        {
            "read",
            "office.view",
            "work.write",
            "approvals.decide",
            "agents.manage",
            "vault.manage",
            "team.manage",
            "assistants.use",
            "forms.view",
            "forms.manage",
        }
    ),
    # P120: an HOD's powers over every company they are added to.
    "group_hod": frozenset(
        {
            "read",
            "office.view",
            "work.write",
            "approvals.decide",
            "agents.manage",
            "vault.manage",
            "team.manage",
            "assistants.use",
            "forms.view",
            "forms.manage",
        }
    ),
    # P170: an HOD's powers over the documents of their Library units (no company's agents).
    "unit_hod": frozenset(
        {
            "read",
            "office.view",
            "work.write",
            "approvals.decide",
            "team.manage",
            "assistants.use",
            "forms.view",
            "forms.manage",
        }
    ),
    # The same within one department.
    "hod": frozenset(
        {
            "read",
            "office.view",
            "work.write",
            "approvals.decide",
            "agents.manage",
            "vault.manage",
            "team.manage",
            "assistants.use",
            "forms.view",
            "forms.manage",
        }
    ),
    # Runs the department's work day to day, but does not change agents.
    "supervisor": frozenset(
        {"read", "office.view", "work.write", "approvals.decide", "assistants.use", "forms.view"}
    ),
    # Has one personal agent, their AI twin: gives it work, decides what it asks. No private
    # assistants (assistants.use): those are for people who manage others.
    "staff": frozenset(
        {"read", "work.write", "approvals.decide", "agents.own", "vault.own", "forms.view"}
    ),
    "operator": frozenset(
        {"read", "office.view", "org.read", "work.write", "engine.view", "forms.view"}
    ),
    "approver": frozenset(
        {"read", "office.view", "org.read", "approvals.decide", "engine.view", "forms.view"}
    ),
    "viewer": frozenset({"read", "office.view", "org.read", "engine.view", "forms.view"}),
    "management": frozenset(_LEADERSHIP),
    "hr": frozenset(_LEADERSHIP),
}

# ---------------------------------------------------------------- P92: owner-set role access
#
# The table above is the default. The owner may give a role more (grant) or take some away
# (revoke) per workspace: Workspace.settings["role_permissions"] = {role: {"grant": [...],
# "revoke": [...]}}, edited on Settings > Roles and access (api/routers/role_access.py). The
# owner role itself is never edited, and the owner-only powers below are never given to
# anyone: making owners, editing role access and the developer's feedback page. "read"
# (signing in at all) is never taken away.
#
# Each signed-in request reads the workspace's settings with the session (api/deps.py) and
# sets the table for that request (use_settings), so can() and every check built on it
# follow a change from the person's next request on. Code outside a request (bots, workers)
# that never set it uses the defaults.
ROLE_ACCESS_SETTING = "role_permissions"
OWNER_ONLY = frozenset({"members.assign_owner", "roles.manage", "feedback.manage"})
LOCKED = frozenset({"read"})
EDITABLE_ROLES = tuple(r for r in ROLES if r != "owner")
GRANTABLE = frozenset().union(*PERMISSIONS.values()) - OWNER_ONLY - LOCKED

_table: ContextVar[Mapping[str, frozenset[str]] | None] = ContextVar(
    "agentic_role_table", default=None
)


def role_overrides(ws_settings: Mapping[str, Any] | None) -> dict[str, dict[str, list[str]]]:
    """The workspace's saved changes, cleaned: known editable roles and grantable names only,
    a permission never both given and taken, and roles with no change left out."""
    raw = (ws_settings or {}).get(ROLE_ACCESS_SETTING)
    out: dict[str, dict[str, list[str]]] = {}
    if not isinstance(raw, Mapping):
        return out
    for role, change in raw.items():
        if role not in EDITABLE_ROLES or not isinstance(change, Mapping):
            continue
        grant = {p for p in change.get("grant") or () if isinstance(p, str) and p in GRANTABLE}
        revoke = {p for p in change.get("revoke") or () if isinstance(p, str) and p in GRANTABLE}
        default = PERMISSIONS[role]
        grant = (grant - default) - revoke
        revoke = revoke & default
        if grant or revoke:
            out[role] = {"grant": sorted(grant), "revoke": sorted(revoke)}
    return out


def effective(role: str, ws_settings: Mapping[str, Any] | None) -> frozenset[str]:
    """What this role may do in a workspace with these settings."""
    default = PERMISSIONS.get(role, frozenset())
    change = role_overrides(ws_settings).get(role)
    if change is None:
        return default
    return frozenset((default | set(change["grant"])) - set(change["revoke"]))


def use_settings(ws_settings: Mapping[str, Any] | None) -> None:
    """The role table for the rest of this request (or task): the workspace's own, else the
    defaults. Set on every signed-in request, so nothing carries over from another."""
    changes = role_overrides(ws_settings)
    if not changes:
        _table.set(None)
        return
    # P181g: effective() for each role, from the changes read once (it read them again per role).
    table: dict[str, frozenset[str]] = {}
    for r in ROLES:
        default = PERMISSIONS.get(r, frozenset())
        change = changes.get(r)
        table[r] = (
            default
            if change is None
            else frozenset((default | set(change["grant"])) - set(change["revoke"]))
        )
    _table.set(table)


def role_permissions(role: str) -> frozenset[str]:
    table = _table.get()
    if table is not None and role in table:
        base = table[role]
    else:
        base = PERMISSIONS.get(role, frozenset())
    if isinstance(role, MemberRole) and role != "owner":
        if role.role_grant or role.role_revoke:  # P159: their custom role, then their own
            base = frozenset((base | role.role_grant) - role.role_revoke)
        if role.grant or role.revoke:
            return frozenset((base | role.grant) - role.revoke)
    return base


# ---------------------------------------------------------------- P150: one person's own access
#
# Fitri (29 Nov 2026): "each people may have the same role but in each department they will get
# different access ... just add their access for this user custom". On top of their role (and
# the owner's role access above) one member may be given more (grant) or have some taken away
# (revoke): Membership.permission_overrides = {"grant": [...], "revoke": [...]}, set on their
# member page (api/routers/member_permissions.py) by an owner or a global admin.
#
# The signed-in person's role is a MemberRole: the role's name (it IS that string: compares,
# hashes and saves as it) carrying their own changes, so role_permissions(), can() and every
# check built on them (api/deps.require, principal.permissions, /api/auth/me) follow them from
# their next request on. Someone else's role read from the database is a plain string: their
# role's defaults (bots and channels use member_role() to apply a person's own changes too).
# Never on an owner (owners always have everything), never the owner-only powers, never "read".


class MemberRole(str):
    """An office role with one person's own changes (grant, revoke) on top of it, and (P159)
    the custom role they follow (role_grant, role_revoke: between the role and their own)."""

    grant: frozenset[str]
    revoke: frozenset[str]
    role_grant: frozenset[str]
    role_revoke: frozenset[str]
    custom_role_id: str | None

    def __new__(
        cls,
        role: str,
        grant: Any = (),
        revoke: Any = (),
        role_grant: Any = (),
        role_revoke: Any = (),
        custom_role_id: str | None = None,
    ) -> "MemberRole":
        obj = super().__new__(cls, str(role))
        g, r = personal_overrides({"grant": grant, "revoke": revoke})
        cg, cr = personal_overrides({"grant": role_grant, "revoke": role_revoke})
        owner = role == "owner"
        obj.grant, obj.revoke = (frozenset(), frozenset()) if owner else (g, r)
        obj.role_grant, obj.role_revoke = (frozenset(), frozenset()) if owner else (cg, cr)
        obj.custom_role_id = None if owner else custom_role_id
        return obj

    def __reduce__(self) -> Any:
        return (
            MemberRole,
            (
                str(self),
                sorted(self.grant),
                sorted(self.revoke),
                sorted(self.role_grant),
                sorted(self.role_revoke),
                self.custom_role_id,
            ),
        )


def personal_overrides(raw: Any) -> tuple[frozenset[str], frozenset[str]]:
    """(grant, revoke) of a saved Membership.permission_overrides, cleaned: grantable names
    only (never an owner-only power or "read"), never both given and taken."""
    if not isinstance(raw, Mapping):
        return frozenset(), frozenset()

    def names(v: Any) -> frozenset[str]:
        if not isinstance(v, list | tuple | set | frozenset):
            return frozenset()
        return frozenset(p for p in v if isinstance(p, str) and p in GRANTABLE)

    grant, revoke = names(raw.get("grant")), names(raw.get("revoke"))
    return grant - revoke, revoke - grant


# ---------------------------------------------------------------- P159: custom roles
#
# Fitri (2 Dec 2026): "add role, custom role in Members and organization ... make it we can change
# the role, and then as long as [we] add the modules they can [use them]". An owner or a global
# admin names a role of their own ("Asset Executive"): a base office role (one of ROLES, never the
# owner), permissions given or taken on top of it (models.CustomRole grant / revoke) and the Prima
# screens it opens (prima/modules.merged). People follow one (Membership.custom_role_id); their
# permissions are, in order: the base role's defaults, the workspace's role access (use_settings),
# the custom role's changes, then their own (P150). Owners never follow a custom role.


def custom_overrides(custom: Any) -> tuple[frozenset[str], frozenset[str]]:
    """(grant, revoke) of a custom role (a models.CustomRole, or a mapping with grant / revoke)."""
    if custom is None:
        return frozenset(), frozenset()
    if isinstance(custom, Mapping):
        return personal_overrides(custom)
    return personal_overrides(
        {"grant": getattr(custom, "grant", None), "revoke": getattr(custom, "revoke", None)}
    )


def member_effective(
    role: str, ws_settings: Mapping[str, Any] | None, overrides: Any = None, custom: Any = None
) -> frozenset[str]:
    """What this member may do: their role in this workspace, their custom role's changes (P159;
    `custom` None: the ones a MemberRole carries), with their own changes."""
    base = effective(role, ws_settings)
    if role == "owner":
        return base
    if custom is not None:
        cg, cr = custom_overrides(custom)
    elif isinstance(role, MemberRole):
        cg, cr = role.role_grant, role.role_revoke
    else:
        cg, cr = frozenset(), frozenset()
    base = frozenset((base | cg) - cr)
    grant, revoke = personal_overrides(overrides)
    return frozenset((base | grant) - revoke)


def member_role(role: str, overrides: Any = None, custom: Any = None) -> str:
    """The role of a member as checks should see it: with their own changes (P150) and their
    custom role's (P159), if any. `custom` None keeps the custom role a MemberRole carries."""
    if overrides is None and isinstance(role, MemberRole):
        grant, revoke = role.grant, role.revoke
    else:
        grant, revoke = personal_overrides(overrides)
    if custom is not None:
        cg, cr = custom_overrides(custom)
        cid = custom.get("id") if isinstance(custom, Mapping) else getattr(custom, "id", None)
    elif isinstance(role, MemberRole):
        cg, cr, cid = role.role_grant, role.role_revoke, role.custom_role_id
    else:
        cg, cr, cid = frozenset(), frozenset(), None
    if role == "owner" or not (grant or revoke or cg or cr or cid):
        return str(role) if isinstance(role, MemberRole) else role
    return MemberRole(str(role), grant, revoke, cg, cr, cid)


def can(role: str, permission: str) -> bool:
    return permission in role_permissions(role)


# ---------------------------------------------------------------- P125: on behalf of IT support
#
# While an owner or global admin approves an IT support person's held change, the change runs
# again with the approver's own sign-in (org/held.py). For that run this holds (role, user id)
# of the person who asked, so the member rules also apply theirs: no owner, global admin or IT
# support role given or touched, and never their own account. It only ever narrows.
_acting_for: ContextVar[tuple[str, str] | None] = ContextVar("agentic_acting_for", default=None)


def acting_for() -> tuple[str, str] | None:
    return _acting_for.get()


def set_acting_for(value: tuple[str, str] | None) -> Any:
    return _acting_for.set(value)


def reset_acting_for(token: Any) -> None:
    _acting_for.reset(token)

"""P155: Sign-in and usage. Who can sign in, who signed in and really uses the system (screen time),
who has not used it yet, and who has trouble signing in; with each person's log.

Fitri (1 Dec 2026): "in prima add one page to list out all users, and then their status of logged
in, which can log in already and actually used this and their screen time and their logs, and then
who are not used this system yet, and then who are having issues on logging in ... advanced
datatables with advanced filters and reports and can export as well". Prima's web draws it
(Members and organization > Sign-in and usage, views/office/SigninUsage.tsx).

Everyone signed in (Prima only too, core/access.py):
- POST /api/activity/beat {where: "prima"|"office"}   one minute of screen time (usage/activity.py)

The people who manage members (members.manage: owners, global admins, IT support, management and
HR by default, and anyone an owner gives it to), within their scope:
- GET /api/members/usage                one row per person for the period (?period=today|7d|30d|
                                        month|last_month|custom&from=&to=, q, company, department,
                                        role, access, status, state, issue, twofa, microsoft, seen,
                                        email_kind, domain, sort, dir, page, page_size), the summary
                                        for the cards, the email domains found, the personal email
                                        domains (PERSONAL_DOMAINS) and the emails nobody here has
                                        that tried to sign in (unknown)
- GET /api/members/usage/report.xlsx    the same rows (the same filters, every page) as Excel
- GET /api/members/usage/report.csv     the same as CSV
- GET /api/members/usage/{user_id}/log  one person's sign-in tries, their auth.* audit rows and
                                        their screen time per day (?from&to or period, page)

A person's `state` (one): cannot_sign_in (switched off), has_issues, active (screen time, a sign-in
or a heartbeat in the period), signed_in_idle (signed in before, nothing in the period),
never_signed_in. `issues` (any): failed_signins (sign-ins failed in the period and none worked
since), locked (too many failed passwords or two-step codes, now), microsoft_error (their Microsoft
connection needs them), password_not_used (a sign-in password was emailed and they never signed
in), twofa_due (two-step sign-in is required of them and not set up), prima_relink (their Prima
account waits to be brought up to date). Status filters (any number may hold): can_sign_in,
never_signed_in, signed_in_not_active, active, issues, locked, disabled.

P158 (Fitri, 2 Dec 2026: "add one more filter to see who's logged in that use @outlook.com so there
we know who use company email to log in and who is not ... make this fully flexible"): each row has
its sign-in email's domain (`email_domain`) and kind (`email_kind`: personal when the domain is a
public mailbox in PERSONAL_DOMAINS, company otherwise). `email_kind` (personal|company) and
`domain` (a comma list) filter the list and both exports; `company` and `department` take a comma
list too. They combine with every other filter ("personal + never signed in" just works).

P158b (Fitri, 2 Dec 2026: "track the users already bound to which work email / personal email in
their Microsoft 365 ... so we admins have the right to remove them and to track and see which email
they bind"): each row counts the person's Microsoft 365 accounts (`ms_accounts`, `ms_trouble`:
the ones that need them to reconnect) and has their `work_email`; `m365` (has|none|trouble) and
`work_email` (set|none) filter the list and the exports. The people who manage members, within
their scope (never an owner unless they are one; IT support's changes are held, org/held.py):
- GET    /api/members/{user_id}/microsoft                       their Microsoft 365 bindings: the
                                                                 sign-in link, the work email and
                                                                 every connected account (also in
                                                                 the log's `microsoft`)
- DELETE /api/members/{user_id}/microsoft-accounts/{account_id}  an extra account is disconnected
                                                                 and removed, the main one is
                                                                 disconnected (as the person's own
                                                                 removal does, microsoft.py)
- DELETE /api/members/{user_id}/work-email                       their work email is cleared
The sign-in link itself is let go with POST /api/members/{user_id}/reset-microsoft (members.py).
"""

import csv
import io
from collections.abc import Callable
from dataclasses import dataclass
from datetime import UTC, date, datetime
from types import SimpleNamespace
from typing import Any, Literal
from zoneinfo import ZoneInfo

from fastapi import APIRouter, Depends, Query, Response, status
from pydantic import BaseModel, Field
from sqlalchemy import and_, func, or_, select
from sqlalchemy.dialects.postgresql import distinct_on
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import aliased

from ...core.config import settings
from ...core.db import get_db
from ...core.valkey import valkey
from ...core.workspace_settings import system_mail
from ...microsoft import swr, sync
from ...microsoft.domains import CONSUMER_TENANT
from ...models import (
    AuditLog,
    Branch,
    Department,
    Membership,
    MicrosoftAccount,
    PrimaLink,
    User,
    Workspace,
)
from ...org import requests as asks
from ...org import work_mail
from ...services import audit, signin_mail, two_factor
from ...teams.branches import member_in_branches
from ...usage import activity
from ...usage.models import SigninAttempt, UserActivityDay
from ...usage.signins import REASONS
from ..deps import Principal, api_error, current_principal, require
from .ai_people_usage import Window, window
from .members import (  # the members list's own scope and "may touch" rules
    _check_can_touch,
    _member_in_scope,
    _membership,
    _scope_where,
)

router = APIRouter(tags=["members"])

PREVIEW = "@role-preview.local"  # P131 practice accounts: not people
MAX_PAGE = 1000
UNKNOWN_MAX = 200
LOG_ATTEMPTS_MAX = 100
LOG_AUDIT_MAX = 200

State = Literal["active", "signed_in_idle", "never_signed_in", "cannot_sign_in", "has_issues"]
STATES: tuple[str, ...] = (
    "active",
    "signed_in_idle",
    "never_signed_in",
    "cannot_sign_in",
    "has_issues",
)
ISSUES: tuple[str, ...] = (
    "failed_signins",
    "locked",
    "microsoft_error",
    "password_not_used",
    "twofa_due",
    "prima_relink",
)
STATUSES: tuple[str, ...] = (
    "can_sign_in",
    "never_signed_in",
    "signed_in_not_active",
    "active",
    "issues",
    "locked",
    "disabled",
)
SORTS: tuple[str, ...] = (
    "name",
    "email",
    "role",
    "company",
    "department",
    "state",
    "last_login",
    "last_seen",
    "screen_time",
    "days_active",
    "prima_calls",
    "failed",
    "first_prima",
    "email_kind",
    "domain",
    "m365",
    "work_email",
    # P208b: the Custom report's "Sort by" and the list's other columns.
    "access",
    "two_factor",
    "last_method",
    "ms_signin",
)
MS_TROUBLE = ("reconnect_needed", "error")
LIST_MAX = 2000  # a comma list of ids or domains

# P158: public mailboxes anyone can open. A sign-in email on one of these is "personal"; every other
# domain is "company". The one list: the usage answer sends it to Prima's web so both agree.
PERSONAL_DOMAINS: frozenset[str] = frozenset(
    {
        # Microsoft
        "outlook.com",
        "outlook.my",
        "hotmail.com",
        "hotmail.my",
        "hotmail.co.uk",
        "live.com",
        "live.com.my",
        "live.my",
        "msn.com",
        "passport.com",
        # Google
        "gmail.com",
        "googlemail.com",
        # Yahoo
        "yahoo.com",
        "yahoo.com.my",
        "yahoo.co.uk",
        "ymail.com",
        "rocketmail.com",
        # Apple
        "icloud.com",
        "me.com",
        "mac.com",
        # Others
        "proton.me",
        "protonmail.com",
        "pm.me",
        "aol.com",
        "zoho.com",
        "zohomail.com",
        "mail.com",
        "gmx.com",
        "yandex.com",
        "tutanota.com",
        "tuta.io",
        "fastmail.com",
        "hey.com",
        "qq.com",
        "163.com",
        "126.com",
        "rediffmail.com",
        "streamyx.com",
        "tm.net.my",
    }
)
EMAIL_KINDS: tuple[str, ...] = ("personal", "company")
# P161: "shared": an account someone else here bound too (a team mailbox, an operations login).
M365_FILTERS: tuple[str, ...] = ("has", "none", "trouble", "shared")

STATE_TEXT = {
    "active": "Active",
    "signed_in_idle": "Signed in but idle",
    "never_signed_in": "Never signed in",
    "cannot_sign_in": "Cannot sign in (switched off)",
    "has_issues": "Having issues",
}
ISSUE_TEXT = {
    "failed_signins": "Sign-ins failing",
    "locked": "Locked now",
    "microsoft_error": "Microsoft connection needs them",
    "password_not_used": "Emailed password not used",
    "twofa_due": "Two-step sign-in not set up",
    "prima_relink": "Prima account waits to be updated",
}
EMAIL_KIND_TEXT = {"personal": "Personal email", "company": "Company email"}
M365_TEXT = {
    "has": "Has accounts",
    "none": "None",
    "trouble": "Needs reconnecting",
    "shared": "Shared with others",
}
ROLE_TEXT = {
    "owner": "Owner",
    "admin": "Office admin",
    "it_support": "IT support",
    "management": "Management",
    "hr": "HR",
    "branch_manager": "Branch manager",
    "group_hod": "Group HOD",
    "unit_hod": "Unit HOD",  # P170
    "hod": "Head of department",
    "supervisor": "Supervisor",
    "staff": "Staff",
    "operator": "Operator",
    "approver": "Approver",
    "viewer": "Viewer",
}


# ---------------------------------------------------------------- the heartbeat


class BeatIn(BaseModel):
    where: Literal["prima", "office"] = "office"


@router.post("/api/activity/beat")
async def activity_beat(
    body: BeatIn | None = None,
    principal: Principal = Depends(current_principal),
    db: AsyncSession = Depends(get_db),
) -> dict[str, bool]:
    """One minute of screen time (at most one a minute counts, however many tabs send it)."""
    # P181f: every open screen sends this each minute: only the time zone, not the workspace's
    # whole row (its settings JSON).
    tz = await db.scalar(select(Workspace.timezone).where(Workspace.id == principal.workspace_id))
    counted = await activity.beat(db, principal.workspace_id, principal.user.id, tz)
    return {"counted": counted}


# ---------------------------------------------------------------- the report's rows


class UsageRow(BaseModel):
    user_id: str
    name: str
    email: str
    role: str
    company_id: str | None = None
    company: str | None = None
    department_id: str | None = None
    department: str | None = None
    job_title: str | None = None
    access: str
    is_active: bool
    # The ways they can sign in.
    microsoft_linked: bool
    email_code: bool  # the office can email them a sign-in password
    own_password: bool  # they set their own password (no temporary one waiting)
    two_factor: Literal["on", "required_not_set", "off"]
    last_login_at: datetime | None = None
    last_seen_at: datetime | None = None
    # In the period.
    active_seconds: int = 0
    days_active: int = 0
    prima_calls: int = 0
    office_calls: int = 0
    first_prima_at: datetime | None = None
    failed_attempts: int = 0
    last_failure_reason: str | None = None
    last_failure_at: datetime | None = None
    last_ok_attempt_at: datetime | None = None
    locked: bool = False
    microsoft_status: str | None = None
    microsoft_error: str | None = None
    # P158: the sign-in email's domain and whether it is a personal mailbox or the company's.
    email_domain: str = ""
    email_kind: Literal["personal", "company"] = "company"
    # P158b: their work email (Membership.work_email) and their Microsoft 365 accounts (connected,
    # waiting or needing them: not the disconnected ones), and how many need them to reconnect.
    work_email: str | None = None
    ms_accounts: int = 0
    ms_trouble: int = 0
    # P161 (Fitri, 2 Dec 2026: "filter the users that bind a certain domain as their work account
    # ... this work account, how many people bind to it"): the Microsoft 365 accounts they bound
    # (lower case, not the disconnected ones) and whether anyone else here bound one of them.
    ms_emails: list[str] = Field(default_factory=list)
    ms_shared: bool = False
    # P208 (Fitri, 18 Dec 2026: "generate report on all users' email sign in, using what email"):
    # their successful sign-ins in the period, by method (password, code, microsoft, 2fa, reset),
    # the method of the last one, and the Microsoft account their Microsoft sign-in is linked to.
    ok_signins: int = 0
    signins_by: dict[str, int] = Field(default_factory=dict)
    last_method: str | None = None
    ms_signin_email: str | None = None
    ms_signin_tenant: Literal["personal", "organization", ""] = ""
    state: State
    issues: list[str] = Field(default_factory=list)
    statuses: list[str] = Field(default_factory=list)


class UsageSummary(BaseModel):
    everyone: int = 0
    can_sign_in: int = 0
    active: int = 0
    signed_in_not_active: int = 0
    never_signed_in: int = 0
    issues: int = 0
    locked: int = 0
    disabled: int = 0
    active_seconds: int = 0
    personal_email: int = 0
    company_email: int = 0


class UnknownSigninRow(BaseModel):
    email: str
    attempts: int
    last_at: datetime
    reason: str


class DomainCount(BaseModel):
    domain: str
    kind: Literal["personal", "company"]
    count: int


class BoundAccount(BaseModel):
    """P161: one Microsoft 365 account bound here, and how many people bound it."""

    email: str
    domain: str
    count: int


class UsageOut(BaseModel):
    period: dict[str, Any]
    summary: UsageSummary
    items: list[UsageRow]
    total: int
    page: int
    page_size: int
    unknown: list[UnknownSigninRow]
    reasons: dict[str, str]
    # P158: each sign-in email domain in scope (most people first) and the personal list.
    domains: list[DomainCount] = Field(default_factory=list)
    personal_domains: list[str] = Field(default_factory=list)
    # P161: the domains of the bound Microsoft 365 accounts (people per domain) and each account.
    ms_domains: list[DomainCount] = Field(default_factory=list)
    ms_bound: list[BoundAccount] = Field(default_factory=list)


WORK_EMAIL_TEXT = {"set": "Set", "none": "Not set"}


class UsageQuery:
    """The list's filters (and the exports')."""

    def __init__(
        self,
        period: Literal["today", "7d", "30d", "month", "last_month", "custom"] = Query(
            default="30d"
        ),
        from_: date | None = Query(default=None, alias="from"),
        to: date | None = Query(default=None),
        start: date | None = Query(default=None),
        end: date | None = Query(default=None),
        q: str = Query(default="", max_length=200),
        company: str = Query(default="", max_length=LIST_MAX),
        department: str = Query(default="", max_length=LIST_MAX),
        role: str = Query(default="", max_length=LIST_MAX),
        access: str = Query(default="", max_length=LIST_MAX),
        status_: str = Query(default="", alias="status", max_length=LIST_MAX),
        state: str = Query(default="", max_length=LIST_MAX),
        issue: str = Query(default="", max_length=LIST_MAX),
        twofa: str = Query(default="", max_length=LIST_MAX),
        microsoft: str = Query(default="", max_length=LIST_MAX),
        seen: str = Query(default="", max_length=LIST_MAX),
        email_kind: str = Query(default="", max_length=LIST_MAX),
        domain: str = Query(default="", max_length=LIST_MAX),
        m365: str = Query(default="", max_length=LIST_MAX),
        work_email: str = Query(default="", max_length=LIST_MAX),
        ms_domain: str = Query(default="", max_length=LIST_MAX),
        ms_account: str = Query(default="", max_length=LIST_MAX),
        sort: str = Query(default="name", max_length=20),
        dir: str = Query(default="asc", max_length=4),
        page: int = Query(default=1, ge=1, le=100_000),
        page_size: int = Query(default=50, ge=1, le=MAX_PAGE),
        # P208: a custom report's columns (comma list of keys), a ready-made report, its title.
        columns: str = Query(default="", max_length=LIST_MAX),
        preset: str = Query(default="", max_length=40),
        title: str = Query(default="", max_length=80),
    ) -> None:
        self.columns = _list(columns)
        self.preset = preset.strip()
        self.title = " ".join(title.split())
        self.period = period
        self.start = from_ or start
        self.end = to or end
        self.q = q.strip().lower()
        self.company = _list(company)
        self.department = _list(department)
        # P159 (Fitri, 2 Dec 2026: "multi select ... never signed in and switched off only"): each
        # filter is a comma list; within one the picks add up (any of them), across them they
        # narrow.
        self.role = _list(role)
        self.access = [a for a in _list(access) if a in ("agentic", "prima_only")]
        self.status = [x for x in _list(status_) if x in STATUSES]
        self.state = [x for x in _list(state) if x in STATES]
        self.issue = [x for x in _list(issue) if x in ISSUES]
        self.twofa = [x for x in _list(twofa) if x in ("on", "required_not_set", "off")]
        self.microsoft = [x for x in _list(microsoft) if x in ("yes", "no")]
        self.seen = [x for x in _list(seen) if x in ("today", "7d", "30d", "older", "never")]
        self.email_kind = [x for x in _list(email_kind) if x in EMAIL_KINDS]
        self.domains = _list(domain, lower=True)
        self.m365 = [x for x in _list(m365) if x in M365_FILTERS]
        self.work_email = [x for x in _list(work_email) if x in ("set", "none")]
        self.ms_domains = _list(ms_domain, lower=True)
        self.ms_accounts = _list(ms_account, lower=True)
        self.sort = sort if sort in SORTS else "name"
        self.desc = dir == "desc"
        self.page = page
        self.page_size = page_size


@dataclass
class _Ctx:
    ws: Workspace
    w: Window
    now: datetime


def email_domain(email: str) -> str:
    """The part after the last @, lower case ("" when there is none)."""
    at = (email or "").rfind("@")
    return email[at + 1 :].strip().lower() if at >= 0 else ""


def email_kind(domain: str) -> Literal["personal", "company"]:
    return "personal" if domain in PERSONAL_DOMAINS else "company"


def _list(raw: str, lower: bool = False) -> list[str]:
    """A comma list from the query: trimmed, no blanks, each once, in order."""
    out: list[str] = []
    for x in raw.split(","):
        x = x.strip().lower() if lower else x.strip()
        if x and x not in out:
            out.append(x)
    return out


def _local(ws: Workspace) -> ZoneInfo:
    try:
        return ZoneInfo(ws.timezone or "Asia/Kuala_Lumpur")
    except Exception:  # noqa: BLE001
        return ZoneInfo("Asia/Kuala_Lumpur")


async def _locks(emails: list[str], user_ids: list[str]) -> tuple[set[str], set[str]]:
    """Who is locked now: by email (failed passwords) and by person (wrong two-step codes)."""
    if not emails and not user_ids:
        return set(), set()
    try:
        r = valkey()
        by_email = await r.mget([f"login_fail:email:{e}" for e in emails]) if emails else []
        by_user = await r.mget([f"2fa:fail:{u}" for u in user_ids]) if user_ids else []
    except Exception:  # noqa: BLE001 - no cache: nobody shows as locked
        return set(), set()
    locked_e = {
        e
        for e, v in zip(emails, by_email, strict=False)
        if v and int(v) >= settings.login_max_fails_per_email
    }
    locked_u = {
        u
        for u, v in zip(user_ids, by_user, strict=False)
        if v and int(v) >= settings.two_factor_fails_per_user
    }
    return locked_e, locked_u


def _member_where(principal: Principal, f: UsageQuery) -> list[Any]:
    where: list[Any] = [
        Membership.workspace_id == principal.workspace_id,
        _scope_where(principal),
        ~User.email.endswith(PREVIEW),
        User.hidden.is_(False),  # P172: hidden auditors are kept out of this report
    ]
    if f.q:
        like = "%" + f.q.replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_") + "%"
        where.append(
            or_(
                func.lower(User.name).like(like, escape="\\"),
                func.lower(User.email).like(like, escape="\\"),
                func.lower(func.coalesce(Membership.job_title, "")).like(like, escape="\\"),
            )
        )
    if f.company:  # any of them; "none": no company
        ids = [c for c in f.company if c != "none"]
        parts = [member_in_branches(ids)] if ids else []
        if "none" in f.company:
            parts.append(Membership.branch_id.is_(None))
        where.append(or_(*parts))
    if f.department:
        ids = [d for d in f.department if d != "none"]
        parts = [Membership.department_id.in_(ids)] if ids else []
        if "none" in f.department:
            parts.append(Membership.department_id.is_(None))
        where.append(or_(*parts))
    if f.role:
        where.append(Membership.role.in_(f.role))
    if f.access:
        where.append(Membership.access.in_(f.access))
    return where


async def _rows(
    db: AsyncSession, principal: Principal, f: UsageQuery, user_id: str | None = None
) -> tuple[_Ctx, list[UsageRow]]:
    ws = await db.get(Workspace, principal.workspace_id)
    assert ws is not None
    w = window(ws.timezone, f.period, f.start, f.end)
    ctx = _Ctx(ws, w, datetime.now(UTC))
    branch = aliased(Branch)
    dept = aliased(Department)
    where = _member_where(principal, f)
    if user_id is not None:
        where.append(Membership.user_id == user_id)
    members = (
        await db.execute(
            select(Membership, User, branch.name, dept.name)
            .join(User, User.id == Membership.user_id)
            .outerjoin(branch, branch.id == Membership.branch_id)
            .outerjoin(dept, dept.id == Membership.department_id)
            .where(*where)
        )
    ).all()
    if not members:
        return ctx, []
    ids = [m.user_id for m, *_ in members]

    act = {
        r.user_id: r
        for r in (
            await db.execute(
                select(
                    UserActivityDay.user_id,
                    func.sum(UserActivityDay.active_seconds).label("secs"),
                    func.count().filter(UserActivityDay.active_seconds > 0).label("days"),
                    func.sum(UserActivityDay.prima_calls).label("prima"),
                    func.sum(UserActivityDay.office_calls).label("office"),
                )
                .where(
                    UserActivityDay.workspace_id == ws.id,
                    UserActivityDay.day >= w.start,
                    UserActivityDay.day <= w.end,
                    UserActivityDay.user_id.in_(ids),
                )
                .group_by(UserActivityDay.user_id)
            )
        ).all()
    }
    in_period = (
        SigninAttempt.user_id.in_(ids),
        or_(SigninAttempt.workspace_id == ws.id, SigninAttempt.workspace_id.is_(None)),
        SigninAttempt.ts >= w.since,
        SigninAttempt.ts < w.until,
    )
    tries = {
        r.user_id: r
        for r in (
            await db.execute(
                select(
                    SigninAttempt.user_id,
                    func.count().filter(SigninAttempt.ok.is_(False)).label("failed"),
                    func.max(SigninAttempt.ts).filter(SigninAttempt.ok.is_(False)).label("fail_at"),
                    func.max(SigninAttempt.ts).filter(SigninAttempt.ok.is_(True)).label("ok_at"),
                )
                .where(*in_period)
                .group_by(SigninAttempt.user_id)
            )
        ).all()
    }
    last_reason = {
        uid: reason
        for uid, reason in (
            await db.execute(
                select(SigninAttempt.user_id, SigninAttempt.reason)
                .where(*in_period, SigninAttempt.ok.is_(False))
                .order_by(SigninAttempt.user_id, SigninAttempt.ts.desc(), SigninAttempt.id.desc())
                .ext(distinct_on(SigninAttempt.user_id))
            )
        ).all()
    }
    # P208: successful sign-ins in the period by method, and the method of the last one.
    by_method: dict[str, dict[str, int]] = {}
    for uid, method, n in (
        await db.execute(
            select(SigninAttempt.user_id, SigninAttempt.method, func.count())
            .where(*in_period, SigninAttempt.ok.is_(True))
            .group_by(SigninAttempt.user_id, SigninAttempt.method)
        )
    ).all():
        by_method.setdefault(uid, {})[method] = int(n or 0)
    last_method = {
        uid: method
        for uid, method in (
            await db.execute(
                select(SigninAttempt.user_id, SigninAttempt.method)
                .where(*in_period, SigninAttempt.ok.is_(True))
                .order_by(SigninAttempt.user_id, SigninAttempt.ts.desc(), SigninAttempt.id.desc())
                .ext(distinct_on(SigninAttempt.user_id))
            )
        ).all()
    }
    # P208: the Microsoft account each person's Microsoft sign-in is linked to (Membership.ms_oid).
    ms_ids = {
        (uid, oid): (mail or "").strip().lower()
        for uid, oid, mail in (
            await db.execute(
                select(
                    MicrosoftAccount.user_id, MicrosoftAccount.ms_user_id, MicrosoftAccount.email
                ).where(MicrosoftAccount.workspace_id == ws.id, MicrosoftAccount.user_id.in_(ids))
            )
        ).all()
        if oid
    }
    ms = {
        uid: (st, err)
        for uid, st, err in (
            await db.execute(
                select(
                    MicrosoftAccount.user_id, MicrosoftAccount.status, MicrosoftAccount.last_error
                ).where(
                    MicrosoftAccount.workspace_id == ws.id,
                    MicrosoftAccount.is_primary.is_(True),
                    MicrosoftAccount.user_id.in_(ids),
                )
            )
        ).all()
    }
    # P161: which Microsoft 365 accounts each person bound (lower case, each once).
    bound: dict[str, list[str]] = {}
    for uid, mail in (
        await db.execute(
            select(MicrosoftAccount.user_id, MicrosoftAccount.email).where(
                MicrosoftAccount.workspace_id == ws.id,
                MicrosoftAccount.user_id.in_(ids),
                MicrosoftAccount.status != "disconnected",
            )
        )
    ).all():
        mail = (mail or "").strip().lower()
        if mail and mail not in bound.setdefault(uid, []):
            bound[uid].append(mail)
    holders: dict[str, int] = {}
    for mails in bound.values():
        for mail in mails:
            holders[mail] = holders.get(mail, 0) + 1
    accounts = {
        uid: (int(n or 0), int(bad or 0))
        for uid, n, bad in (
            await db.execute(
                select(
                    MicrosoftAccount.user_id,
                    func.count(),
                    func.count().filter(MicrosoftAccount.status.in_(MS_TROUBLE)),
                )
                .where(
                    MicrosoftAccount.workspace_id == ws.id,
                    MicrosoftAccount.user_id.in_(ids),
                    MicrosoftAccount.status != "disconnected",
                )
                .group_by(MicrosoftAccount.user_id)
            )
        ).all()
    }
    prima = {
        uid: (at, relink)
        for uid, at, relink in (
            await db.execute(
                select(PrimaLink.user_id, PrimaLink.created_at, PrimaLink.relink_needed).where(
                    PrimaLink.workspace_id == ws.id, PrimaLink.user_id.in_(ids)
                )
            )
        ).all()
    }
    locked_e, locked_u = await _locks([u.email for _, u, *_ in members], ids)
    sm = system_mail(ws.settings)

    out: list[UsageRow] = []
    for m, u, company, department in members:
        a = act.get(u.id)
        t = tries.get(u.id)
        secs = int(a.secs or 0) if a else 0
        fail_at = t.fail_at if t else None
        ok_at = t.ok_at if t else None
        locked = u.email in locked_e or u.id in locked_u
        ms_st, ms_err = ms.get(u.id, (None, None))
        p_at, relink = prima.get(u.id, (None, False))
        enabled = two_factor.enabled(u)
        due = two_factor.due(u, m.role, ws.settings)
        # Screen time or a heartbeat says they got in (the owner who set up the office never
        # "signed in"), whatever last_login_at says.
        never = u.last_login_at is None and u.last_seen_at is None and secs == 0
        domain = email_domain(u.email)

        def in_w(x: datetime | None) -> bool:
            return x is not None and w.since <= x < w.until

        active = secs > 0 or in_w(u.last_login_at) or in_w(u.last_seen_at)
        issues: list[str] = []
        if fail_at is not None and (ok_at is None or ok_at < fail_at):
            issues.append("failed_signins")
        if locked:
            issues.append("locked")
        if ms_st in MS_TROUBLE:
            issues.append("microsoft_error")
        if never and u.must_change_password and u.signin_code_sent_at is not None:
            issues.append("password_not_used")
        if due:
            issues.append("twofa_due")
        if relink:
            issues.append("prima_relink")
        if not u.is_active:
            issues = []  # switched off: their state says it all
            state: State = "cannot_sign_in"
        elif issues:
            state = "has_issues"
        elif active:
            state = "active"
        elif not never:
            state = "signed_in_idle"
        else:
            state = "never_signed_in"
        tags: list[str] = []
        if u.is_active:
            if not locked:
                tags.append("can_sign_in")
            if never:
                tags.append("never_signed_in")
            elif not active:
                tags.append("signed_in_not_active")
            if active:
                tags.append("active")
            if issues:
                tags.append("issues")
            if locked:
                tags.append("locked")
        else:
            tags.append("disabled")
        out.append(
            UsageRow(
                user_id=u.id,
                name=u.name,
                email=u.email,
                role=m.role,
                company_id=m.branch_id,
                company=company,
                department_id=m.department_id,
                department=department,
                job_title=m.job_title,
                access=m.access,
                is_active=u.is_active,
                microsoft_linked=m.ms_oid is not None,
                email_code=u.is_active
                and sm.ready
                and (sm.forgot_password or (never and sm.first_login)),
                own_password=not u.must_change_password,
                two_factor="on" if enabled else "required_not_set" if due else "off",
                last_login_at=u.last_login_at,
                last_seen_at=u.last_seen_at,
                active_seconds=secs,
                days_active=int(a.days or 0) if a else 0,
                prima_calls=int(a.prima or 0) if a else 0,
                office_calls=int(a.office or 0) if a else 0,
                first_prima_at=p_at,
                failed_attempts=int(t.failed or 0) if t else 0,
                last_failure_reason=last_reason.get(u.id),
                last_failure_at=fail_at,
                last_ok_attempt_at=ok_at,
                locked=locked,
                microsoft_status=ms_st,
                microsoft_error=ms_err if ms_st in MS_TROUBLE else None,
                email_domain=domain,
                email_kind=email_kind(domain),
                work_email=m.work_email or None,
                ms_accounts=accounts.get(u.id, (0, 0))[0],
                ms_trouble=accounts.get(u.id, (0, 0))[1],
                ms_emails=sorted(bound.get(u.id, [])),
                ms_shared=any(holders.get(x, 0) > 1 for x in bound.get(u.id, [])),
                ok_signins=sum(by_method.get(u.id, {}).values()),
                signins_by=by_method.get(u.id, {}),
                last_method=last_method.get(u.id),
                ms_signin_email=ms_ids.get((u.id, m.ms_oid)) if m.ms_oid else None,
                ms_signin_tenant=_tenant(m.ms_tenant_id) if m.ms_oid else "",
                state=state,
                issues=issues,
                statuses=tags,
            )
        )
    return ctx, out


def _summary(rows: list[UsageRow]) -> UsageSummary:
    s = UsageSummary(everyone=len(rows))
    for r in rows:
        s.active_seconds += r.active_seconds
        for tag in r.statuses:  # each status tag is a field of the summary
            setattr(s, tag, getattr(s, tag) + 1)
        if r.email_kind == "personal":
            s.personal_email += 1
        else:
            s.company_email += 1
    return s


def _domains(rows: list[UsageRow]) -> list[DomainCount]:
    """Each sign-in email domain with how many people use it: most first, then A to Z."""
    counts: dict[str, int] = {}
    for r in rows:
        counts[r.email_domain] = counts.get(r.email_domain, 0) + 1
    return [
        DomainCount(domain=d, kind=email_kind(d), count=n)
        for d, n in sorted(counts.items(), key=lambda x: (-x[1], x[0]))
    ]


def _bound(rows: list[UsageRow]) -> tuple[list[DomainCount], list[BoundAccount]]:
    """P161: each bound Microsoft 365 account's domain with how many people bound one there, and
    each account with how many people bound it: most first, then A to Z."""
    by_domain: dict[str, set[str]] = {}
    by_account: dict[str, int] = {}
    for r in rows:
        for mail in r.ms_emails:
            by_domain.setdefault(email_domain(mail), set()).add(r.user_id)
            by_account[mail] = by_account.get(mail, 0) + 1
    domains = [
        DomainCount(domain=d, kind=email_kind(d), count=len(who))
        for d, who in sorted(by_domain.items(), key=lambda x: (-len(x[1]), x[0]))
        if d
    ]
    accounts = [
        BoundAccount(email=m, domain=email_domain(m), count=n)
        for m, n in sorted(by_account.items(), key=lambda x: (-x[1], x[0]))
    ]
    return domains, accounts


def _seen_ok(r: UsageRow, seen: str, ctx: _Ctx) -> bool:
    last = max((x for x in (r.last_seen_at, r.last_login_at) if x is not None), default=None)
    if seen == "never":
        return last is None
    if last is None:
        return False
    days = (ctx.now - last).total_seconds() / 86400
    if seen == "today":
        return last.astimezone(_local(ctx.ws)).date() == ctx.now.astimezone(_local(ctx.ws)).date()
    if seen == "7d":
        return days <= 7
    if seen == "30d":
        return days <= 30
    if seen == "older":
        return days > 30
    return True


def _filtered(rows: list[UsageRow], f: UsageQuery, ctx: _Ctx) -> list[UsageRow]:
    """Each filter keeps the rows matching ANY of its picks; every filter must hold."""
    out = rows
    if f.status:
        out = [r for r in out if set(f.status) & set(r.statuses)]
    if f.state:
        out = [r for r in out if r.state in f.state]
    if f.issue:
        out = [r for r in out if set(f.issue) & set(r.issues)]
    if f.twofa:
        out = [r for r in out if r.two_factor in f.twofa]
    if f.microsoft:
        out = [r for r in out if ("yes" if r.microsoft_linked else "no") in f.microsoft]
    if f.seen:
        out = [r for r in out if any(_seen_ok(r, s, ctx) for s in f.seen)]
    if f.email_kind:
        out = [r for r in out if r.email_kind in f.email_kind]
    if f.domains:
        wanted = set(f.domains)
        out = [r for r in out if r.email_domain in wanted]
    if f.m365:

        def m365_of(r: UsageRow) -> set[str]:
            got = {"has" if r.ms_accounts > 0 else "none"}
            if r.ms_trouble > 0:
                got.add("trouble")
            if r.ms_shared:
                got.add("shared")
            return got

        out = [r for r in out if m365_of(r) & set(f.m365)]
    if f.ms_domains:
        want = set(f.ms_domains)
        out = [r for r in out if {email_domain(x) for x in r.ms_emails} & want]
    if f.ms_accounts:
        want = set(f.ms_accounts)
        out = [r for r in out if set(r.ms_emails) & want]
    if f.work_email:
        out = [r for r in out if ("set" if r.work_email else "none") in f.work_email]
    return out


def _sorted(rows: list[UsageRow], f: UsageQuery) -> list[UsageRow]:
    def key(r: UsageRow) -> Any:
        return {
            "name": (r.name or "").lower(),
            "email": r.email.lower(),
            "role": ROLE_TEXT.get(r.role, r.role).lower(),
            "company": (r.company or "").lower() or None,
            "department": (r.department or "").lower() or None,
            "state": STATES.index(r.state),
            "last_login": r.last_login_at,
            "last_seen": r.last_seen_at,
            "screen_time": r.active_seconds,
            "days_active": r.days_active,
            "prima_calls": r.prima_calls,
            "failed": r.failed_attempts,
            "first_prima": r.first_prima_at,
            "email_kind": (EMAIL_KINDS.index(r.email_kind), r.email_domain),
            "domain": r.email_domain or None,
            "m365": r.ms_accounts or None,
            "work_email": (r.work_email or "").lower() or None,
            "access": r.access,
            "two_factor": r.two_factor,
            "last_method": METHOD_TEXT.get(r.last_method or "", "").lower() or None,
            "ms_signin": r.ms_signin_email or None,
        }[f.sort]

    # Empty values (never signed in, no company) go last either way round; then by name.
    by_name = sorted(rows, key=lambda r: ((r.name or "").lower(), r.user_id))
    have = [r for r in by_name if key(r) is not None]
    empty = [r for r in by_name if key(r) is None]
    return sorted(have, key=key, reverse=f.desc) + empty


async def _unknown(db: AsyncSession, ws_id: str, w: Window) -> list[UnknownSigninRow]:
    """Emails nobody here has that tried to sign in: the failed tries with no person, and the
    emails noted by the sign-in emails (P134, kept 7 days)."""
    found: dict[str, UnknownSigninRow] = {}
    rows = (
        await db.execute(
            select(
                SigninAttempt.email,
                func.count().label("n"),
                func.max(SigninAttempt.ts).label("last_at"),
            )
            .where(
                SigninAttempt.user_id.is_(None),
                SigninAttempt.email != "",
                or_(SigninAttempt.workspace_id == ws_id, SigninAttempt.workspace_id.is_(None)),
                SigninAttempt.ts >= w.since,
                SigninAttempt.ts < w.until,
            )
            .group_by(SigninAttempt.email)
            .order_by(func.max(SigninAttempt.ts).desc())
            .limit(UNKNOWN_MAX)
        )
    ).all()
    reasons = {
        e: reason
        for e, reason in (
            await db.execute(
                select(SigninAttempt.email, SigninAttempt.reason)
                .where(
                    SigninAttempt.user_id.is_(None),
                    SigninAttempt.email.in_([r.email for r in rows]),
                    SigninAttempt.ts >= w.since,
                    SigninAttempt.ts < w.until,
                )
                .order_by(SigninAttempt.email, SigninAttempt.ts.desc(), SigninAttempt.id.desc())
                .ext(distinct_on(SigninAttempt.email))
            )
        ).all()
    }
    for r in rows:
        found[r.email] = UnknownSigninRow(
            email=r.email,
            attempts=int(r.n),
            last_at=r.last_at,
            reason=reasons.get(r.email) or "unknown_email",
        )
    try:
        noted = await signin_mail.unknown_recent()
    except Exception:  # noqa: BLE001 - no cache: the table's rows only
        noted = []
    for email, at in noted:
        if not (w.since <= at < w.until):
            continue
        if email in found:
            if at > found[email].last_at:
                found[email].last_at = at
            continue
        found[email] = UnknownSigninRow(email=email, attempts=1, last_at=at, reason="unknown_email")
    if found:
        taken = set((await db.scalars(select(User.email).where(User.email.in_(list(found))))).all())
        for e in taken:
            found.pop(e, None)
    return sorted(found.values(), key=lambda x: x.last_at, reverse=True)[:UNKNOWN_MAX]


@router.get("/api/members/usage")
async def members_usage(
    f: UsageQuery = Depends(),
    principal: Principal = Depends(require("members.manage")),
    db: AsyncSession = Depends(get_db),
) -> UsageOut:
    """One row per person (in the reader's scope) for the period, with the cards' numbers."""
    ctx, rows = await _rows(db, principal, f)
    summary = _summary(rows)
    found = _sorted(_filtered(rows, f, ctx), f)
    start = (f.page - 1) * f.page_size
    ms_domains, ms_bound = _bound(rows)
    return UsageOut(
        period=ctx.w.out(),
        summary=summary,
        items=found[start : start + f.page_size],
        total=len(found),
        page=f.page,
        page_size=f.page_size,
        unknown=await _unknown(db, ctx.ws.id, ctx.w),
        reasons=REASONS,
        domains=_domains(rows),
        personal_domains=sorted(PERSONAL_DOMAINS),
        ms_domains=ms_domains,
        ms_bound=ms_bound,
    )


# ---------------------------------------------------------------- exports


def _hm(secs: int) -> str:
    mins = secs // 60
    h, m = divmod(mins, 60)
    if h and m:
        return f"{h} h {m} min"
    if h:
        return f"{h} h"
    return f"{m} min"


METHOD_TEXT = {
    "microsoft": "Microsoft",
    "code": "Email code",
    "password": "Password",
    "2fa": "Two-step code",
    "reset": "Reset code",
}
TENANT_TEXT = {
    "personal": "Personal Microsoft account",
    "organization": "Work or school account",
    "": "",
}


def _t(x: datetime | None, zone: ZoneInfo) -> str:
    return x.astimezone(zone).strftime("%Y-%m-%d %H:%M") if x else ""


def _yn(b: bool) -> str:
    return "Yes" if b else "No"


def _signs_in_with(r: UsageRow) -> str:
    """P208: how they signed in during the period, most used first ("Microsoft, Email code")."""
    used = sorted(((n, k) for k, n in r.signins_by.items() if n), key=lambda x: (-x[0], x[1]))
    return ", ".join(METHOD_TEXT.get(k, k) for _, k in used)


# P208 (Fitri, 18 Dec 2026: "the report can be custom ... and then other custom reports"): every
# column the report can hold, by key; the full report is all of them in this order (the P155-P161
# columns first, as before), a custom report the keys it asks for, in its order.
COLUMNS: list[tuple[str, str, Callable[[UsageRow, ZoneInfo], Any]]] = [
    ("name", "Name", lambda r, z: r.name),
    ("email", "Email", lambda r, z: r.email),
    ("email_domain", "Email domain", lambda r, z: r.email_domain),
    ("email_kind", "Email type", lambda r, z: EMAIL_KIND_TEXT[r.email_kind]),
    ("role", "Role", lambda r, z: ROLE_TEXT.get(r.role, r.role)),
    ("company", "Company", lambda r, z: r.company or ""),
    ("department", "Department", lambda r, z: r.department or ""),
    ("job_title", "Job title", lambda r, z: r.job_title or ""),
    (
        "access",
        "Access",
        lambda r, z: "Prima only" if r.access == "prima_only" else "Office and Prima",
    ),
    ("state", "State", lambda r, z: STATE_TEXT.get(r.state, r.state)),
    ("issues", "Issues", lambda r, z: ", ".join(ISSUE_TEXT.get(i, i) for i in r.issues)),
    ("is_active", "Account on", lambda r, z: _yn(r.is_active)),
    ("microsoft_linked", "Microsoft linked", lambda r, z: _yn(r.microsoft_linked)),
    ("email_code", "Emailed password possible", lambda r, z: _yn(r.email_code)),
    ("own_password", "Own password set", lambda r, z: _yn(r.own_password)),
    (
        "two_factor",
        "Two-step sign-in",
        lambda r, z: {"on": "On", "required_not_set": "Required, not set up", "off": "Off"}[
            r.two_factor
        ],
    ),
    ("last_login_at", "Last sign-in", lambda r, z: _t(r.last_login_at, z)),
    ("last_seen_at", "Last seen", lambda r, z: _t(r.last_seen_at, z)),
    ("screen_time", "Screen time", lambda r, z: _hm(r.active_seconds)),
    ("screen_minutes", "Screen time (minutes)", lambda r, z: r.active_seconds // 60),
    ("days_active", "Days active", lambda r, z: r.days_active),
    ("prima_calls", "Prima calls", lambda r, z: r.prima_calls),
    ("first_prima_at", "First opened Prima", lambda r, z: _t(r.first_prima_at, z)),
    ("failed_attempts", "Failed sign-ins", lambda r, z: r.failed_attempts),
    (
        "last_failure",
        "Last failure",
        lambda r, z: REASONS.get(r.last_failure_reason or "", r.last_failure_reason or ""),
    ),
    ("last_failure_at", "Last failure at", lambda r, z: _t(r.last_failure_at, z)),
    ("locked", "Locked now", lambda r, z: _yn(r.locked)),
    ("microsoft_status", "Microsoft status", lambda r, z: r.microsoft_status or ""),
    ("microsoft_error", "Microsoft error", lambda r, z: r.microsoft_error or ""),
    ("work_email", "Work email", lambda r, z: r.work_email or ""),
    ("ms_accounts", "Microsoft 365 accounts", lambda r, z: r.ms_accounts),
    ("ms_trouble", "Microsoft 365 accounts to reconnect", lambda r, z: r.ms_trouble),
    ("ms_emails", "Microsoft 365 accounts bound", lambda r, z: ", ".join(r.ms_emails)),
    ("ms_shared", "Shares an account with others", lambda r, z: _yn(r.ms_shared)),
    # P208: how they sign in.
    ("signs_in_with", "Signs in with (in the period)", lambda r, z: _signs_in_with(r)),
    (
        "last_method",
        "Last sign-in method",
        lambda r, z: METHOD_TEXT.get(r.last_method or "", r.last_method or ""),
    ),
    ("ok_signins", "Sign-ins in the period", lambda r, z: r.ok_signins),
    ("by_microsoft", "Sign-ins with Microsoft", lambda r, z: r.signins_by.get("microsoft", 0)),
    ("by_code", "Sign-ins with an email code", lambda r, z: r.signins_by.get("code", 0)),
    ("by_password", "Sign-ins with a password", lambda r, z: r.signins_by.get("password", 0)),
    ("ms_signin_email", "Microsoft sign-in account", lambda r, z: r.ms_signin_email or ""),
    (
        "ms_signin_tenant",
        "Microsoft sign-in account type",
        lambda r, z: TENANT_TEXT.get(r.ms_signin_tenant, ""),
    ),
    ("office_calls", "Office calls", lambda r, z: r.office_calls),
]
COLUMN_KEYS = [k for k, _, _ in COLUMNS]
_COLUMN = {k: (h, fn) for k, h, fn in COLUMNS}
HEAD = [h for _, h, _ in COLUMNS]

# P208: ready-made reports (the screen offers them by name; their columns can be changed there).
PRESETS: dict[str, list[str]] = {
    "signin_email": [
        "name",
        "email",
        "email_domain",
        "email_kind",
        "company",
        "department",
        "job_title",
        "signs_in_with",
        "last_method",
        "last_login_at",
        "ok_signins",
        "by_microsoft",
        "by_code",
        "by_password",
        "ms_signin_email",
        "ms_signin_tenant",
        "work_email",
        "ms_emails",
        "is_active",
    ],
}


def _keys(f: "UsageQuery") -> list[str]:
    """The columns of a file: the preset's, or those asked for (known keys, their order), or all."""
    if f.preset in PRESETS:
        return PRESETS[f.preset]
    chosen = [k for k in dict.fromkeys(f.columns) if k in _COLUMN]
    return chosen or COLUMN_KEYS


def _head(keys: list[str]) -> list[str]:
    return [_COLUMN[k][0] for k in keys]


def _line(r: UsageRow, zone: ZoneInfo, keys: list[str] | None = None) -> list[Any]:
    return [_COLUMN[k][1](r, zone) for k in (keys or COLUMN_KEYS)]


class ColumnOut(BaseModel):
    key: str
    label: str


class ColumnsOut(BaseModel):
    columns: list[ColumnOut]
    presets: dict[str, list[str]]


@router.get("/api/members/usage/columns")
async def members_usage_columns(
    principal: Principal = Depends(require("members.manage")),
) -> ColumnsOut:
    """P208: what a custom report can hold (the column picker) and the ready-made reports."""
    return ColumnsOut(
        columns=[ColumnOut(key=k, label=h) for k, h, _ in COLUMNS],
        presets=PRESETS,
    )


async def _export_rows(
    db: AsyncSession, principal: Principal, f: UsageQuery, kind: str
) -> tuple[_Ctx, list[UsageRow], UsageSummary]:
    ctx, rows = await _rows(db, principal, f)
    found = _sorted(_filtered(rows, f, ctx), f)
    await audit.record(
        db,
        principal.workspace_id,
        principal.actor,
        "members.usage_exported",
        after={
            "format": kind,
            "period": ctx.w.key,
            "rows": len(found),
            # P208: a custom report's name and columns.
            **({"preset": f.preset} if f.preset in PRESETS else {}),
            **({"columns": len(_keys(f))} if f.columns or f.preset in PRESETS else {}),
        },
    )
    await db.commit()
    return ctx, found, _summary(rows)


def _file_name(ctx: _Ctx, ext: str, title: str = "") -> str:
    # P208: a custom report is named by its title ("Sign-in email" -> sign-in-email-...).
    stem = "-".join("".join(c if c.isalnum() else " " for c in title.lower()).split())[:60]
    return f"{stem or 'sign-in-and-usage'}-{ctx.w.start.isoformat()}-{ctx.w.end.isoformat()}.{ext}"


def _file_headers(ctx: _Ctx, ext: str, f: UsageQuery, rows: int) -> dict[str, str]:
    # P208: how many people the file holds, so the screen can say it (every page, never one).
    return {
        "Content-Disposition": f'attachment; filename="{_file_name(ctx, ext, f.title)}"',
        "X-Report-Rows": str(rows),
    }


@router.get("/api/members/usage/report.csv")
async def members_usage_csv(
    f: UsageQuery = Depends(),
    principal: Principal = Depends(require("members.manage")),
    db: AsyncSession = Depends(get_db),
) -> Response:
    ctx, found, _ = await _export_rows(db, principal, f, "csv")
    zone = _local(ctx.ws)
    keys = _keys(f)
    buf = io.StringIO()
    out = csv.writer(buf)
    out.writerow(_head(keys))
    for r in found:
        out.writerow(_line(r, zone, keys))
    return Response(
        content="﻿" + buf.getvalue(),  # Excel opens UTF-8 with the mark
        media_type="text/csv; charset=utf-8",
        headers=_file_headers(ctx, "csv", f, len(found)),
    )


@router.get("/api/members/usage/report.xlsx")
async def members_usage_xlsx(
    f: UsageQuery = Depends(),
    principal: Principal = Depends(require("members.manage")),
    db: AsyncSession = Depends(get_db),
) -> Response:
    """The same rows as the list (its filters and sort, every page): Summary, People and the
    emails nobody here has that tried to sign in."""
    from openpyxl import Workbook
    from openpyxl.styles import Font
    from openpyxl.utils import get_column_letter

    ctx, found, summary = await _export_rows(db, principal, f, "xlsx")
    zone = _local(ctx.ws)
    keys = _keys(f)
    unknown = await _unknown(db, ctx.ws.id, ctx.w)
    bold = Font(bold=True)
    book = Workbook()

    def sheet(title: str, head: list[str], body: list[list[Any]], first: bool = False) -> None:
        sh = book.active if first else book.create_sheet()
        assert sh is not None
        sh.title = title
        sh.append(head)
        for c in sh[1]:
            c.font = bold
        for line in body:
            sh.append(line)
        sh.freeze_panes = "A2"
        # P208b (Fitri, 18 Dec 2026): sort and filter arrows on every heading, to re-sort in Excel.
        sh.auto_filter.ref = f"A1:{get_column_letter(len(head))}{len(body) + 1}"
        for i, h in enumerate(head, start=1):
            width = max([len(str(h))] + [len(str(x[i - 1] or "")) for x in body[:200]])
            sh.column_dimensions[get_column_letter(i)].width = max(10, min(50, width + 2))

    pr = ctx.w.out()
    chosen = [
        (label, value)
        for label, value in (
            ("Search", f.q),
            ("Company", ", ".join(f.company)),
            ("Department", ", ".join(f.department)),
            ("Role", ", ".join(ROLE_TEXT.get(x, x) for x in f.role)),
            ("Access", ", ".join(f.access)),
            ("Status", ", ".join(f.status)),
            ("State", ", ".join(STATE_TEXT.get(x, x) for x in f.state)),
            ("Issue", ", ".join(ISSUE_TEXT.get(x, x) for x in f.issue)),
            ("Two-step sign-in", ", ".join(f.twofa)),
            ("Microsoft linked", ", ".join(f.microsoft)),
            ("Last seen", ", ".join(f.seen)),
            ("Sign-in email", ", ".join(EMAIL_KIND_TEXT.get(x, x) for x in f.email_kind)),
            ("Email domain", ", ".join(f.domains)),
            ("Microsoft 365", ", ".join(M365_TEXT.get(x, x) for x in f.m365)),
            ("Work email", ", ".join(WORK_EMAIL_TEXT.get(x, x) for x in f.work_email)),
            ("Microsoft 365 account domain", ", ".join(f.ms_domains)),
            ("Microsoft 365 account", ", ".join(f.ms_accounts)),
        )
        if value
    ]
    sheet(
        "Summary",
        ["Item", "Value"],
        [
            ["Workspace", ctx.ws.name],
            ["Period", f"{pr['start']} to {pr['end']} ({pr['days']} days, {pr['timezone']})"],
            ["Made", ctx.now.astimezone(zone).strftime("%Y-%m-%d %H:%M")],
            ["Everyone", summary.everyone],
            ["Can sign in", summary.can_sign_in],
            ["Active in the period", summary.active],
            ["Signed in but idle", summary.signed_in_not_active],
            ["Never signed in", summary.never_signed_in],
            ["Having issues", summary.issues],
            ["Locked now", summary.locked],
            ["Switched off", summary.disabled],
            ["Personal email", summary.personal_email],
            ["Company email", summary.company_email],
            ["Screen time (everyone)", _hm(summary.active_seconds)],
            *([["Report", f.title]] if f.title else []),
            ["People in this file", len(found)],
            # P208: how the people in this file signed in during the period (their last way).
            *[
                [
                    f"Last signed in with {METHOD_TEXT[m]}",
                    sum(1 for r in found if r.last_method == m),
                ]
                for m in ("microsoft", "code", "password")
            ],
            ["Did not sign in during the period", sum(1 for r in found if not r.ok_signins)],
            *[[f"Filter: {label}", value] for label, value in chosen],
        ],
        first=True,
    )
    sheet("People", _head(keys), [_line(r, zone, keys) for r in found])
    # P208: the sign-in emails by domain: how many people use each, and how they signed in.
    by_domain: dict[str, list[UsageRow]] = {}
    for r in found:
        by_domain.setdefault(r.email_domain or "(none)", []).append(r)
    sheet(
        "By email domain",
        [
            "Email domain",
            "Email type",
            "People",
            "Last signed in with Microsoft",
            "Last signed in with an email code",
            "Last signed in with a password",
            "Did not sign in during the period",
        ],
        [
            [
                d,
                EMAIL_KIND_TEXT[rs[0].email_kind],
                len(rs),
                sum(1 for r in rs if r.last_method == "microsoft"),
                sum(1 for r in rs if r.last_method == "code"),
                sum(1 for r in rs if r.last_method == "password"),
                sum(1 for r in rs if not r.ok_signins),
            ]
            for d, rs in sorted(by_domain.items(), key=lambda x: (-len(x[1]), x[0]))
        ],
    )
    sheet(
        "Unknown emails",
        ["Email", "Tries", "Last try", "Reason"],
        [
            [
                u.email,
                u.attempts,
                u.last_at.astimezone(zone).strftime("%Y-%m-%d %H:%M"),
                REASONS.get(u.reason, u.reason),
            ]
            for u in unknown
        ],
    )
    buf = io.BytesIO()
    book.save(buf)
    return Response(
        content=buf.getvalue(),
        media_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        headers=_file_headers(ctx, "xlsx", f, len(found)),
    )


# ---------------------------------------------------------------- one person's log


class AttemptOut(BaseModel):
    id: int
    ts: datetime
    method: str
    ok: bool
    reason: str
    reason_text: str
    ip: str | None = None
    user_agent: str | None = None


class AuditOut(BaseModel):
    id: int
    ts: datetime
    action: str
    actor: str
    note: str | None = None


class DayOut(BaseModel):
    day: date
    active_seconds: int
    beats: int
    first_at: datetime | None = None
    last_at: datetime | None = None
    prima_calls: int
    office_calls: int


class MsAccountOut(BaseModel):
    id: str
    email: str
    display_name: str
    label: str
    main: bool
    kind: Literal["personal", "company"]
    # personal: a personal Microsoft account (outlook.com, hotmail.com ...); organization: a work
    # or school account; "" when not known yet.
    tenant: Literal["personal", "organization", ""]
    status: str
    last_error: str | None = None
    last_sync_at: datetime | None = None
    connected_at: datetime | None = None
    signs_in: bool = False  # the account their Microsoft sign-in is linked to


class MsBindingsOut(BaseModel):
    """P158b: what of Microsoft 365 a person is bound to."""

    signin_linked: bool
    signin_tenant: Literal["personal", "organization", ""] = ""
    signin_email: str | None = None
    work_email: str | None = None
    accounts: list[MsAccountOut] = Field(default_factory=list)


class UsageLogOut(BaseModel):
    period: dict[str, Any]
    person: UsageRow
    attempts: list[AttemptOut]
    attempts_total: int
    page: int
    page_size: int
    audit: list[AuditOut]
    days: list[DayOut]
    microsoft: MsBindingsOut | None = None


@router.get("/api/members/usage/{user_id}/log")
async def member_usage_log(
    user_id: str,
    f: UsageQuery = Depends(),
    principal: Principal = Depends(require("members.manage")),
    db: AsyncSession = Depends(get_db),
) -> UsageLogOut:
    """One person's sign-in tries (newest first, paged), their sign-in history from the audit
    log, and their screen time per day, for the period."""
    f.q, f.company, f.department, f.role, f.access = "", [], [], "", ""  # the person only
    ctx, rows = await _rows(db, principal, f, user_id=user_id)
    if not rows:
        raise api_error(status.HTTP_404_NOT_FOUND, "not_found", "No such member.")
    w = ctx.w
    size = min(f.page_size, LOG_ATTEMPTS_MAX)
    where = (
        SigninAttempt.user_id == user_id,
        or_(SigninAttempt.workspace_id == ctx.ws.id, SigninAttempt.workspace_id.is_(None)),
        SigninAttempt.ts >= w.since,
        SigninAttempt.ts < w.until,
    )
    total = await db.scalar(select(func.count()).select_from(SigninAttempt).where(*where)) or 0
    tries = (
        await db.scalars(
            select(SigninAttempt)
            .where(*where)
            .order_by(SigninAttempt.ts.desc(), SigninAttempt.id.desc())
            .offset((f.page - 1) * size)
            .limit(size)
        )
    ).all()
    logs = (
        await db.scalars(
            select(AuditLog)
            .where(
                AuditLog.workspace_id == ctx.ws.id,
                AuditLog.target == user_id,
                AuditLog.action.startswith("auth."),
                AuditLog.ts >= w.since,
                AuditLog.ts < w.until,
            )
            .order_by(AuditLog.ts.desc(), AuditLog.id.desc())
            .limit(LOG_AUDIT_MAX)
        )
    ).all()
    days = (
        await db.scalars(
            select(UserActivityDay)
            .where(
                and_(
                    UserActivityDay.workspace_id == ctx.ws.id,
                    UserActivityDay.user_id == user_id,
                    UserActivityDay.day >= w.start,
                    UserActivityDay.day <= w.end,
                )
            )
            .order_by(UserActivityDay.day)
        )
    ).all()
    return UsageLogOut(
        period=w.out(),
        person=rows[0],
        attempts=[
            AttemptOut(
                id=a.id,
                ts=a.ts,
                method=a.method,
                ok=a.ok,
                reason=a.reason,
                reason_text=REASONS.get(a.reason, a.reason),
                ip=a.ip,
                user_agent=a.user_agent,
            )
            for a in tries
        ],
        attempts_total=total,
        page=f.page,
        page_size=size,
        audit=[
            AuditOut(id=x.id, ts=x.ts, action=x.action, actor=x.actor, note=x.note) for x in logs
        ],
        days=[
            DayOut(
                day=d.day,
                active_seconds=d.active_seconds,
                beats=d.beats,
                first_at=d.first_at,
                last_at=d.last_at,
                prima_calls=d.prima_calls,
                office_calls=d.office_calls,
            )
            for d in days
        ],
        microsoft=await _bindings(db, principal.workspace_id, user_id),
    )


# ---------------------------------------------------------------- Microsoft 365 bindings (P158b)


def _tenant(tid: str | None) -> Literal["personal", "organization", ""]:
    if not tid:
        return ""
    return "personal" if tid.lower() == CONSUMER_TENANT else "organization"


async def _bindings(db: AsyncSession, ws_id: str, user_id: str) -> MsBindingsOut:
    m = await _membership(db, ws_id, user_id)
    rows = (
        await db.scalars(
            select(MicrosoftAccount)
            .where(MicrosoftAccount.workspace_id == ws_id, MicrosoftAccount.user_id == user_id)
            .order_by(MicrosoftAccount.is_primary.desc(), MicrosoftAccount.created_at)
        )
    ).all()
    linked = next((a for a in rows if m.ms_oid and a.ms_user_id == m.ms_oid), None)
    return MsBindingsOut(
        signin_linked=m.ms_oid is not None,
        signin_tenant=_tenant(m.ms_tenant_id),
        signin_email=linked.email if linked else None,
        work_email=m.work_email or None,
        accounts=[
            MsAccountOut(
                id=a.id,
                email=a.email,
                display_name=a.display_name,
                label=a.label,
                main=a.is_primary,
                kind=email_kind(email_domain(a.email)),
                tenant=_tenant(a.tenant_id),
                status=a.status,
                last_error=a.last_error,
                last_sync_at=a.last_sync_at,
                connected_at=a.created_at,
                signs_in=linked is not None and a.id == linked.id,
            )
            for a in rows
        ],
    )


async def _member_to_touch(db: AsyncSession, principal: Principal, user_id: str) -> Membership:
    """A person the reader may change: in their scope, not themselves, never an owner unless
    the reader is one (members.py's own rules)."""
    if user_id == principal.user.id:
        raise api_error(
            status.HTTP_400_BAD_REQUEST,
            "self_change",
            "Change your own Microsoft 365 accounts on the Microsoft 365 page.",
        )
    m = await _membership(db, principal.workspace_id, user_id)
    if not _member_in_scope(principal, m):
        raise api_error(status.HTTP_404_NOT_FOUND, "member_not_found", "That member is not here.")
    _check_can_touch(principal, m.role)
    return m


@router.get("/api/members/{user_id}/microsoft")
async def member_microsoft(
    user_id: str,
    principal: Principal = Depends(require("members.manage")),
    db: AsyncSession = Depends(get_db),
) -> MsBindingsOut:
    """The person's Microsoft 365 bindings: sign-in link, work email, connected accounts."""
    m = await _membership(db, principal.workspace_id, user_id)
    if not _member_in_scope(principal, m):
        raise api_error(status.HTTP_404_NOT_FOUND, "member_not_found", "That member is not here.")
    return await _bindings(db, principal.workspace_id, user_id)


@router.delete("/api/members/{user_id}/microsoft-accounts/{account_id}")
async def member_microsoft_remove(
    user_id: str,
    account_id: str,
    principal: Principal = Depends(require("members.manage")),
    db: AsyncSession = Depends(get_db),
) -> MsBindingsOut:
    """Remove one of a person's Microsoft 365 accounts, as their own removal does: an extra
    account is disconnected (tokens and the mail it synced deleted) and removed; the main one is
    disconnected (a waiting one is withdrawn). The admin is the actor, the person the target."""
    await _member_to_touch(db, principal, user_id)
    acct = await db.scalar(
        select(MicrosoftAccount).where(
            MicrosoftAccount.id == account_id,
            MicrosoftAccount.workspace_id == principal.workspace_id,
            MicrosoftAccount.user_id == user_id,
        )
    )
    if acct is None:
        raise api_error(
            status.HTTP_404_NOT_FOUND, "account_not_found", "That Microsoft account is not theirs."
        )
    before = {
        "account": acct.id,
        "email": acct.email,
        "main": acct.is_primary,
        "status": acct.status,
    }
    # Their waiting work-mail request is cancelled as if they withdrew it (org/work_mail.py).
    as_them = SimpleNamespace(
        workspace_id=principal.workspace_id,
        user=SimpleNamespace(id=user_id),
        actor=principal.actor,
    )
    if acct.is_primary:
        action = "member.microsoft_account_disconnected"
        if acct.status == work_mail.PENDING:
            r = await work_mail.pending_request(db, principal.workspace_id, acct.id)
            if r is not None and r.requested_by == user_id:
                await asks.cancel(db, as_them, r)  # the waiting account goes with it
            else:
                await db.delete(acct)
            await db.flush()
        elif acct.status != "disconnected":
            await sync.disconnect_account(db, acct)  # commits
    else:
        action = "member.microsoft_account_removed"
        if acct.status == work_mail.PENDING:
            await work_mail.cancel_for_account(db, as_them, acct.id)
        if acct.status != "disconnected":
            await sync.disconnect_account(db, acct)  # commits
        await db.delete(acct)
    await audit.record(
        db, principal.workspace_id, principal.actor, action, target=user_id, before=before
    )
    await db.commit()
    await swr.bump(principal.workspace_id, user_id)
    return await _bindings(db, principal.workspace_id, user_id)


@router.delete("/api/members/{user_id}/work-email")
async def member_work_email_remove(
    user_id: str,
    principal: Principal = Depends(require("members.manage")),
    db: AsyncSession = Depends(get_db),
) -> MsBindingsOut:
    """Clear a person's work email (the mailbox the Microsoft 365 page knows them by)."""
    m = await _member_to_touch(db, principal, user_id)
    if m.work_email:
        await audit.record(
            db,
            principal.workspace_id,
            principal.actor,
            "member.work_email_removed",
            target=user_id,
            before={"work_email": m.work_email},
        )
        m.work_email = None
        await db.commit()
    return await _bindings(db, principal.workspace_id, user_id)

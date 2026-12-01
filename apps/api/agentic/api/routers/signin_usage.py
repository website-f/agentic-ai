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
                                        sort, dir, page, page_size), the summary for the cards, and
                                        the emails nobody here has that tried to sign in (unknown)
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
"""

import csv
import io
from dataclasses import dataclass
from datetime import UTC, date, datetime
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
from ...services import audit, signin_mail, two_factor
from ...teams.branches import member_in_branches
from ...usage import activity
from ...usage.models import SigninAttempt, UserActivityDay
from ...usage.signins import REASONS
from ..deps import Principal, api_error, current_principal, require
from .ai_people_usage import Window, window
from .members import _scope_where  # the members list's own scope rule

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
)
MS_TROUBLE = ("reconnect_needed", "error")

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
ROLE_TEXT = {
    "owner": "Owner",
    "admin": "Global admin",
    "it_support": "IT support",
    "management": "Management",
    "hr": "HR",
    "branch_manager": "Branch manager",
    "group_hod": "Group HOD",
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
    ws = await db.get(Workspace, principal.workspace_id)
    counted = await activity.beat(
        db, principal.workspace_id, principal.user.id, ws.timezone if ws else None
    )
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


class UnknownSigninRow(BaseModel):
    email: str
    attempts: int
    last_at: datetime
    reason: str


class UsageOut(BaseModel):
    period: dict[str, Any]
    summary: UsageSummary
    items: list[UsageRow]
    total: int
    page: int
    page_size: int
    unknown: list[UnknownSigninRow]
    reasons: dict[str, str]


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
        company: str = Query(default="", max_length=40),
        department: str = Query(default="", max_length=40),
        role: str = Query(default="", max_length=20),
        access: str = Query(default="", max_length=20),
        status_: str = Query(default="", alias="status", max_length=30),
        state: str = Query(default="", max_length=30),
        issue: str = Query(default="", max_length=30),
        twofa: str = Query(default="", max_length=20),
        microsoft: str = Query(default="", max_length=5),
        seen: str = Query(default="", max_length=10),
        sort: str = Query(default="name", max_length=20),
        dir: str = Query(default="asc", max_length=4),
        page: int = Query(default=1, ge=1, le=100_000),
        page_size: int = Query(default=50, ge=1, le=MAX_PAGE),
    ) -> None:
        self.period = period
        self.start = from_ or start
        self.end = to or end
        self.q = q.strip().lower()
        self.company = company
        self.department = department
        self.role = role
        self.access = access
        self.status = status_
        self.state = state
        self.issue = issue
        self.twofa = twofa
        self.microsoft = microsoft
        self.seen = seen
        self.sort = sort if sort in SORTS else "name"
        self.desc = dir == "desc"
        self.page = page
        self.page_size = page_size


@dataclass
class _Ctx:
    ws: Workspace
    w: Window
    now: datetime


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
    if f.company == "none":
        where.append(Membership.branch_id.is_(None))
    elif f.company:
        where.append(member_in_branches([f.company]))
    if f.department == "none":
        where.append(Membership.department_id.is_(None))
    elif f.department:
        where.append(Membership.department_id == f.department)
    if f.role:
        where.append(Membership.role == f.role)
    if f.access in ("agentic", "prima_only"):
        where.append(Membership.access == f.access)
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
    return s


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
    out = rows
    if f.status in STATUSES:
        out = [r for r in out if f.status in r.statuses]
    if f.state in STATES:
        out = [r for r in out if r.state == f.state]
    if f.issue in ISSUES:
        out = [r for r in out if f.issue in r.issues]
    if f.twofa in ("on", "required_not_set", "off"):
        out = [r for r in out if r.two_factor == f.twofa]
    if f.microsoft in ("yes", "no"):
        out = [r for r in out if r.microsoft_linked == (f.microsoft == "yes")]
    if f.seen in ("today", "7d", "30d", "older", "never"):
        out = [r for r in out if _seen_ok(r, f.seen, ctx)]
    return out


def _sorted(rows: list[UsageRow], f: UsageQuery) -> list[UsageRow]:
    def key(r: UsageRow) -> Any:
        return {
            "name": (r.name or "").lower(),
            "email": r.email,
            "role": r.role,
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
    return UsageOut(
        period=ctx.w.out(),
        summary=summary,
        items=found[start : start + f.page_size],
        total=len(found),
        page=f.page,
        page_size=f.page_size,
        unknown=await _unknown(db, ctx.ws.id, ctx.w),
        reasons=REASONS,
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


HEAD = [
    "Name",
    "Email",
    "Role",
    "Company",
    "Department",
    "Job title",
    "Access",
    "State",
    "Issues",
    "Account on",
    "Microsoft linked",
    "Emailed password possible",
    "Own password set",
    "Two-step sign-in",
    "Last sign-in",
    "Last seen",
    "Screen time",
    "Screen time (minutes)",
    "Days active",
    "Prima calls",
    "First opened Prima",
    "Failed sign-ins",
    "Last failure",
    "Last failure at",
    "Locked now",
    "Microsoft status",
    "Microsoft error",
]


def _line(r: UsageRow, zone: ZoneInfo) -> list[Any]:
    def t(x: datetime | None) -> str:
        return x.astimezone(zone).strftime("%Y-%m-%d %H:%M") if x else ""

    def yn(b: bool) -> str:
        return "Yes" if b else "No"

    return [
        r.name,
        r.email,
        ROLE_TEXT.get(r.role, r.role),
        r.company or "",
        r.department or "",
        r.job_title or "",
        "Prima only" if r.access == "prima_only" else "Office and Prima",
        STATE_TEXT.get(r.state, r.state),
        ", ".join(ISSUE_TEXT.get(i, i) for i in r.issues),
        yn(r.is_active),
        yn(r.microsoft_linked),
        yn(r.email_code),
        yn(r.own_password),
        {"on": "On", "required_not_set": "Required, not set up", "off": "Off"}[r.two_factor],
        t(r.last_login_at),
        t(r.last_seen_at),
        _hm(r.active_seconds),
        r.active_seconds // 60,
        r.days_active,
        r.prima_calls,
        t(r.first_prima_at),
        r.failed_attempts,
        REASONS.get(r.last_failure_reason or "", r.last_failure_reason or ""),
        t(r.last_failure_at),
        yn(r.locked),
        r.microsoft_status or "",
        r.microsoft_error or "",
    ]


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
        after={"format": kind, "period": ctx.w.key, "rows": len(found)},
    )
    await db.commit()
    return ctx, found, _summary(rows)


def _file_name(ctx: _Ctx, ext: str) -> str:
    return f"sign-in-and-usage-{ctx.w.start.isoformat()}-{ctx.w.end.isoformat()}.{ext}"


@router.get("/api/members/usage/report.csv")
async def members_usage_csv(
    f: UsageQuery = Depends(),
    principal: Principal = Depends(require("members.manage")),
    db: AsyncSession = Depends(get_db),
) -> Response:
    ctx, found, _ = await _export_rows(db, principal, f, "csv")
    zone = _local(ctx.ws)
    buf = io.StringIO()
    out = csv.writer(buf)
    out.writerow(HEAD)
    for r in found:
        out.writerow(_line(r, zone))
    return Response(
        content="﻿" + buf.getvalue(),  # Excel opens UTF-8 with the mark
        media_type="text/csv; charset=utf-8",
        headers={"Content-Disposition": f'attachment; filename="{_file_name(ctx, "csv")}"'},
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
        for i, h in enumerate(head, start=1):
            width = max([len(str(h))] + [len(str(x[i - 1] or "")) for x in body[:200]])
            sh.column_dimensions[get_column_letter(i)].width = max(10, min(50, width + 2))

    pr = ctx.w.out()
    chosen = [
        (label, value)
        for label, value in (
            ("Search", f.q),
            ("Company", f.company),
            ("Department", f.department),
            ("Role", ROLE_TEXT.get(f.role, f.role)),
            ("Access", f.access),
            ("Status", f.status),
            ("State", STATE_TEXT.get(f.state, f.state)),
            ("Issue", ISSUE_TEXT.get(f.issue, f.issue)),
            ("Two-step sign-in", f.twofa),
            ("Microsoft linked", f.microsoft),
            ("Last seen", f.seen),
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
            ["Screen time (everyone)", _hm(summary.active_seconds)],
            ["People in this file", len(found)],
            *[[f"Filter: {label}", value] for label, value in chosen],
        ],
        first=True,
    )
    sheet("People", HEAD, [_line(r, zone) for r in found])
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
        headers={"Content-Disposition": f'attachment; filename="{_file_name(ctx, "xlsx")}"'},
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


class UsageLogOut(BaseModel):
    period: dict[str, Any]
    person: UsageRow
    attempts: list[AttemptOut]
    attempts_total: int
    page: int
    page_size: int
    audit: list[AuditOut]
    days: list[DayOut]


@router.get("/api/members/usage/{user_id}/log")
async def member_usage_log(
    user_id: str,
    f: UsageQuery = Depends(),
    principal: Principal = Depends(require("members.manage")),
    db: AsyncSession = Depends(get_db),
) -> UsageLogOut:
    """One person's sign-in tries (newest first, paged), their sign-in history from the audit
    log, and their screen time per day, for the period."""
    f.q, f.company, f.department, f.role, f.access = "", "", "", "", ""  # the person only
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
    )

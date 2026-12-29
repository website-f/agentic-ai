"""P219 (Fitri, 29 Dec 2026): HR asked "how do we know that all staff can clock in through Agentic?"
and "please give us the data of who has logged in". For every member: can they clock in (and did
they), have they signed in, and when; shown in Members and taken as two Excel files, so nobody has
to ask for them.

The staff clock starts by itself when a person signs in and opens Prima, so "can clock in" is: an
open Prima account that has a clock, and a sign-in that is on. Who clocks at all, and when, is
Prima's to say (its signed /api/office/clock-status); the sign-ins are the office's own
(signin_usage.py). The same people read it as Sign-in and usage: members.manage, own scope only."""

import io
from collections.abc import Callable
from dataclasses import dataclass
from datetime import UTC, datetime, timedelta
from typing import Any, Literal

from fastapi import APIRouter, Depends, Response
from pydantic import BaseModel
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from ...core.db import get_db
from ...models import PrimaLink
from ...prima import client as prima
from ...services import audit
from ..deps import Principal, require
from .signin_usage import (
    METHOD_TEXT,
    REASONS,
    UsageQuery,
    UsageRow,
    _Ctx,
    _local,
    _rows,
    _unknown,
)

router = APIRouter(tags=["members"])

Clock = Literal[
    "clocks", "ready", "never_signed_in", "off", "not_needed", "closed", "second", "unknown"
]
Login = Literal["signed_in", "never", "off"]

# Can they clock in; what it means; what to do.
CLOCK: dict[str, tuple[str, str, str]] = {
    "clocks": ("Yes", "Clocks in", ""),
    "ready": ("Yes", "Signed in before, never clocked in", "Ask them to sign in and open Prima"),
    "never_signed_in": ("Yes", "Has never signed in", "Ask them to sign in once; help if refused"),
    "off": ("No", "Sign-in is switched off", "Switch the sign-in on, or close the Prima account"),
    "not_needed": ("Not needed", "No staff clock for this post", ""),
    "closed": ("No", "Account is closed", ""),
    # Somebody's old or other sign-in: the person counts once, with the sign-in they use.
    "second": ("No", "Second sign-in of the same person", ""),
    "unknown": ("Not known", "Not found in Prima", "Link this person to their Prima account"),
}
LEFT_OUT = ("closed", "second")  # only counted in the files
LOGIN = {"signed_in": "Logged in", "never": "Never logged in", "off": "Sign-in switched off"}


class MemberStatus(BaseModel):
    user_id: str
    clock: Clock
    clock_text: str
    first_clock_at: datetime | None = None
    last_clock_at: datetime | None = None
    days_clocked: int = 0
    clocked_today: bool = False
    login: Login
    last_login_at: datetime | None = None
    last_used_at: datetime | None = None  # the newest of sign-in, last seen and clock-in


class MemberStatusOut(BaseModel):
    items: list[MemberStatus]
    prima: bool  # False: Prima did not answer, so the clock part is not known


@dataclass(eq=False)
class _Person:
    row: UsageRow
    s: MemberStatus
    account: str | None = None  # their Prima account


def clock_state(acc: prima.ClockAccount | None, r: UsageRow, prima_said: bool = True) -> Clock:
    if acc is None:
        if not prima_said:
            return "unknown"
        if not r.is_active:
            return "closed"
        # Somebody new: their Prima account is made when they first log in.
        return "unknown" if r.last_login_at else "never_signed_in"
    if acc.closed:
        return "closed"
    if not acc.clocks:
        return "not_needed"
    if not r.is_active:
        return "off"
    if acc.days:
        return "clocks"
    return "ready" if r.last_login_at or r.last_seen_at else "never_signed_in"


async def _people(
    db: AsyncSession, principal: Principal, f: UsageQuery
) -> tuple[_Ctx, list[_Person], prima.ClockStatus | None]:
    ctx, rows = await _rows(db, principal, f)
    links = {
        uid: pid
        for uid, pid in (
            await db.execute(
                select(PrimaLink.user_id, PrimaLink.prima_user_id).where(
                    PrimaLink.workspace_id == ctx.ws.id
                )
            )
        ).all()
    }
    status: prima.ClockStatus | None = None
    if prima.enabled(ctx.ws.id):
        try:
            status = await prima.clock_status()
        except prima.PrimaError:
            status = None  # the sign-ins are still worth showing
    accounts = {a.id: a for a in status.accounts} if status else {}

    def account(r: UsageRow) -> prima.ClockAccount | None:
        own = accounts.get(prima.own_account_id(r.user_id))
        linked = accounts.get(links.get(r.user_id, ""))
        if not r.is_active and own and not own.closed:
            return own  # switched off here, open in Prima: somebody has to look at it
        return linked or own

    # One person, two sign-ins (a personal and a company email): the one in use counts.
    at = datetime.min.replace(tzinfo=UTC)
    used_first = sorted(rows, key=lambda r: (r.is_active, r.last_login_at or at), reverse=True)
    main: dict[str, str] = {}
    for r in used_first:
        if (a := account(r)) and a.clocks and not a.closed:
            main.setdefault(a.id, r.user_id)
    out: list[_Person] = []
    for r in rows:
        acc = account(r)
        state = clock_state(acc, r, status is not None)
        if acc and main.get(acc.id, r.user_id) != r.user_id:
            state = "second"
        used = [x for x in (r.last_login_at, r.last_seen_at, acc.last if acc else None) if x]
        out.append(
            _Person(
                r,
                MemberStatus(
                    user_id=r.user_id,
                    clock=state,
                    clock_text=CLOCK[state][1],
                    first_clock_at=acc.first if acc else None,
                    last_clock_at=acc.last if acc else None,
                    days_clocked=acc.days if acc else 0,
                    clocked_today=bool(
                        acc
                        and acc.last
                        and acc.last.astimezone(_local(ctx.ws)).date()
                        == ctx.now.astimezone(_local(ctx.ws)).date()
                    ),
                    login="signed_in" if used else "never" if r.is_active else "off",
                    last_login_at=r.last_login_at,
                    last_used_at=max(used) if used else None,
                ),
                acc.id if acc else None,
            )
        )
    out.sort(key=lambda p: ((p.row.company or "~").lower(), p.row.name.lower()))
    return ctx, out, status


async def _nobody_opens(people: list[_Person], status: prima.ClockStatus | None) -> list[list[str]]:
    """Open Prima accounts with a staff clock that no member's log-in opens (their member was
    taken out, or never made): that person cannot clock in, and stands in no member list."""
    opened = {p.account for p in people}
    left = {
        a.id
        for a in (status.accounts if status else ())
        if a.clocks and not a.closed and a.id not in opened
    }
    if not left:
        return []
    names = {c.id: c.name for c in await prima.companies()}
    return [
        [r.name, r.title, ", ".join(names.get(c, c) for c in r.company_ids[:3])]
        for r in await prima.staff()
        if r.id in left
    ]


@router.get("/api/members/status")
async def members_status(
    f: UsageQuery = Depends(),
    principal: Principal = Depends(require("members.manage")),
    db: AsyncSession = Depends(get_db),
) -> MemberStatusOut:
    _, people, status = await _people(db, principal, f)
    return MemberStatusOut(items=[p.s for p in people], prima=status is not None)


# ---------------------------------------------------------------- the two Excel files

Cell = Callable[[_Person], Any]
GOOD, BAD, WAIT, GREY = "E2F2E6", "FBE0DD", "FFF0DB", "EEF0F3"


def _plain(name: str) -> str:
    return " ".join("".join(c if c.isalnum() else " " for c in name.lower()).split())


class _Book:
    """A plain, tidy workbook: a title, one table a sheet, filters, real dates, soft colours."""

    def __init__(self, zone: Any) -> None:
        from openpyxl import Workbook

        self.book = Workbook()
        self.zone = zone
        self.first = True

    def _t(self, v: Any) -> Any:
        return v.astimezone(self.zone).replace(tzinfo=None) if isinstance(v, datetime) else v

    def sheet(
        self,
        name: str,
        title: str,
        note: str,
        head: list[str],
        body: list[list[Any]],
        colour: Callable[[list[Any]], str | None] | None = None,
        colour_at: int = 0,
    ) -> None:
        from openpyxl.styles import Alignment, Border, Font, PatternFill, Side
        from openpyxl.utils import get_column_letter

        sh = self.book.active if self.first else self.book.create_sheet()
        assert sh is not None
        self.first = False
        sh.title = name
        sh.sheet_view.showGridLines = False
        sh["A1"], sh["A2"] = title, note
        sh["A1"].font = Font(name="Arial", size=14, bold=True)
        sh["A2"].font = Font(name="Arial", size=9, color="6B7280")
        line = Border(bottom=Side(style="thin", color="E5E7EB"))
        for i, h in enumerate(head, start=1):
            c = sh.cell(4, i, h)
            c.font = Font(name="Arial", size=10, bold=True, color="FFFFFF")
            c.fill = PatternFill("solid", fgColor="1F3A5F")
            c.alignment = Alignment(vertical="center", wrap_text=True)
        sh.row_dimensions[4].height = 30
        widths = [len(h) + 3 for h in head]
        for y, values in enumerate(body, start=5):
            for x, v in enumerate(values, start=1):
                c = sh.cell(y, x, self._t(v))
                c.font = Font(name="Arial", size=10)
                c.border = line
                c.alignment = Alignment(vertical="center")
                if isinstance(v, datetime):
                    c.number_format = "dd mmm yyyy hh:mm"
                    c.alignment = Alignment(horizontal="left", vertical="center")
                widths[x - 1] = max(widths[x - 1], 19 if isinstance(v, datetime) else len(str(v)))
            if colour and (fill := colour(values)):
                sh.cell(y, colour_at + 1).fill = PatternFill("solid", fgColor=fill)
        for i, w in enumerate(widths, start=1):
            sh.column_dimensions[get_column_letter(i)].width = max(6, min(46, w + 2))
        sh.freeze_panes = "C5" if len(head) > 4 else "A5"
        if len(head) > 2:
            sh.auto_filter.ref = f"A4:{get_column_letter(len(head))}{len(body) + 4}"

    def file(self) -> bytes:
        buf = io.BytesIO()
        self.book.save(buf)
        return buf.getvalue()


def _numbered(people: list[_Person], cols: list[tuple[str, Cell]]) -> list[list[Any]]:
    return [
        [i, *[c(p) if c(p) is not None else "" for _, c in cols]] for i, p in enumerate(people, 1)
    ]


WHO: list[tuple[str, Cell]] = [
    ("Name", lambda p: p.row.name),
    ("Job title", lambda p: p.row.job_title),
    ("Company", lambda p: p.row.company),
    ("Department", lambda p: p.row.department),
    ("Sign-in email", lambda p: p.row.email),
]
CLOCK_COLS: list[tuple[str, Cell]] = [
    WHO[0],
    ("Can clock in", lambda p: CLOCK[p.s.clock][0]),
    ("Status", lambda p: p.s.clock_text),
    ("Clocked in today", lambda p: "Yes" if p.s.clocked_today else "No"),
    ("Last clock-in", lambda p: p.s.last_clock_at),
    ("First clock-in", lambda p: p.s.first_clock_at),
    ("Days clocked in", lambda p: p.s.days_clocked),
    *WHO[1:],
    ("Last log-in", lambda p: p.s.last_login_at),
    ("What to do", lambda p: CLOCK[p.s.clock][2]),
]
LOGIN_COLS: list[tuple[str, Cell]] = [
    WHO[0],
    ("Log-in status", lambda p: LOGIN[p.s.login]),
    ("Last log-in", lambda p: p.s.last_login_at),
    ("Last used the system", lambda p: p.s.last_used_at),
    ("Logs in with", lambda p: METHOD_TEXT.get(p.row.last_method or "", "")),
    ("Log-ins in the last 30 days", lambda p: p.row.ok_signins),
    *WHO[1:],
    ("Sign-in is on", lambda p: "Yes" if p.row.is_active else "No"),
    ("Failed tries in the last 30 days", lambda p: p.row.failed_attempts),
    (
        "Reason of the last failed try",
        lambda p: REASONS.get(p.row.last_failure_reason or "", p.row.last_failure_reason or ""),
    ),
]


async def _file(
    db: AsyncSession, principal: Principal, kind: str, ctx: _Ctx, book: _Book, rows: int
) -> Response:
    await audit.record(
        db,
        principal.workspace_id,
        principal.actor,
        "members.usage_exported",
        after={"format": "xlsx", "preset": kind, "rows": rows},
    )
    await db.commit()
    day = ctx.now.astimezone(_local(ctx.ws)).date().isoformat()
    return Response(
        content=book.file(),
        media_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        headers={
            "Content-Disposition": f'attachment; filename="{kind}-{day}.xlsx"',
            "X-Report-Rows": str(rows),
        },
    )


@router.get("/api/members/status/clock-in.xlsx")
async def clock_in_file(
    f: UsageQuery = Depends(),
    principal: Principal = Depends(require("members.manage")),
    db: AsyncSession = Depends(get_db),
) -> Response:
    """Who can clock in, who did, and who has to be helped. Closed accounts are only counted."""
    ctx, everyone, status = await _people(db, principal, f)
    zone = _local(ctx.ws)
    made = f"Made {ctx.now.astimezone(zone):%d %b %Y, %H:%M}. "
    closed = [p for p in everyone if p.s.clock == "closed"]
    second = [p for p in everyone if p.s.clock == "second"]
    people = [p for p in everyone if p.s.clock not in LEFT_OUT]
    staff = [p for p in people if p.s.clock != "not_needed"]
    can = [p for p in staff if CLOCK[p.s.clock][0] == "Yes"]
    week = ctx.now - timedelta(days=7)
    help_ = [p for p in staff if p.s.clock != "clocks"]
    quiet = [
        p for p in staff if p.s.clock == "clocks" and p.s.last_clock_at and p.s.last_clock_at < week
    ]
    # A staff record without an account belongs to no member, so no scope covers it: only for the
    # people who see every company.
    known = {_plain(p.row.name) for p in people}
    none = [
        x
        for x in (status.no_account if status and principal.scope.everything else ())
        if _plain(x.name) not in known  # a second record (another company) of somebody above
    ]
    whole = principal.scope.everything and not (f.q or f.company or f.department or f.role)
    shut = await _nobody_opens(everyone, status) if whole else []
    book = _Book(zone)
    summary: list[list[Any]] = [
        ["Staff who should clock in", len(staff) + len(shut)],
        ["Can clock in", len(can)],
        ["   of them: clocked in at least once", sum(p.s.clock == "clocks" for p in can)],
        ["   of them: clocked in today", sum(p.s.clocked_today for p in can)],
        ["   of them: can, but never did", sum(p.s.clock != "clocks" for p in can)],
        ["   of them: last clock-in more than 7 days ago", len(quiet)],
        ["Cannot clock in: sign-in is off", len(staff) - len(can)],
        ["Cannot clock in: Prima account, but no log-in here", len(shut)],
        ["No staff clock needed (CEO, Chairman, Vice Chairman)", len(people) - len(staff)],
        ["Staff records in Prima without an account", len(none)],
        ["Closed accounts (left out of this file)", len(closed)],
        ["Second sign-ins of the same person (left out of this file)", len(second)],
    ]
    if status is None:
        summary.insert(0, ["Prima did not answer: the clock-in part is not known", ""])
    book.sheet(
        "Summary",
        "Clock-in status of all staff",
        made + "The clock starts by itself when a person signs in and opens Prima.",
        ["Item", "People"],
        summary,
    )
    head = ["No.", *[h for h, _ in CLOCK_COLS]]
    colours = {"Yes": GOOD, "No": BAD, "Not needed": GREY, "Not known": WAIT}

    def tone(v: list[Any]) -> str | None:
        return WAIT if v[2] == "Yes" and v[3] != "Clocks in" else colours.get(v[2])

    book.sheet("All staff", "All staff", made, head, _numbered(people, CLOCK_COLS), tone, 2)
    book.sheet(
        "To follow up",
        "Staff who have never clocked in, or cannot",
        made + "See the last column for what to do.",
        head,
        _numbered(help_, CLOCK_COLS),
        tone,
        2,
    )
    book.sheet(
        "Quiet for 7 days",
        "Staff who clocked in before, but not in the last 7 days",
        made + "They can clock in. They may be on leave, or working without opening the system.",
        head,
        _numbered(sorted(quiet, key=lambda p: p.s.last_clock_at or week), CLOCK_COLS),
        tone,
        2,
    )
    missing = [["Prima account, but no log-in here", *x] for x in shut] + [
        ["Staff record, but no account has this name", x.name, x.title or "", x.company]
        for x in none
    ]
    if missing:
        book.sheet(
            "Not in the list",
            "People in Prima who are in no member list, so they cannot clock in",
            made + "Real staff need an account and a log-in. Close old or double records in Prima.",
            ["No.", "What is missing", "Name", "Job title", "Company"],
            [[i, *x] for i, x in enumerate(missing, 1)],
        )
    return await _file(db, principal, "clock-in-status", ctx, book, len(people))


@router.get("/api/members/status/log-in.xlsx")
async def log_in_file(
    f: UsageQuery = Depends(),
    principal: Principal = Depends(require("members.manage")),
    db: AsyncSession = Depends(get_db),
) -> Response:
    """Who has logged in and who has not. Closed accounts are only counted."""
    ctx, everyone, _ = await _people(db, principal, f)
    zone = _local(ctx.ws)
    made = f"Made {ctx.now.astimezone(zone):%d %b %Y, %H:%M}. "
    closed = [p for p in everyone if p.s.clock == "closed"]
    second = [p for p in everyone if p.s.clock == "second"]
    people = [p for p in everyone if p.s.clock not in LEFT_OUT]
    yes = [p for p in people if p.s.login == "signed_in"]
    no = [p for p in people if p.s.login != "signed_in"]
    used = {
        n: sum(
            1 for p in yes if p.s.last_used_at and p.s.last_used_at >= ctx.now - timedelta(days=n)
        )
        for n in (1, 7, 30)
    }
    book = _Book(zone)
    book.sheet(
        "Summary",
        "Log-in status of all users",
        made + "One log-in opens Agentic and Prima.",
        ["Item", "People"],
        [
            ["All users", len(people)],
            ["Logged in at least once", len(yes)],
            ["   of them: used the system in the last 24 hours", used[1]],
            ["   of them: used the system in the last 7 days", used[7]],
            ["   of them: used the system in the last 30 days", used[30]],
            ["Not logged in", len(no)],
            ["Closed accounts (left out of this file)", len(closed)],
            ["Second sign-ins of the same person (left out of this file)", len(second)],
        ],
    )
    head = ["No.", *[h for h, _ in LOGIN_COLS]]
    colours = {LOGIN["signed_in"]: GOOD, LOGIN["never"]: WAIT, LOGIN["off"]: BAD}

    def tone(v: list[Any]) -> str | None:
        return colours.get(v[2])

    book.sheet("All users", "All users", made, head, _numbered(people, LOGIN_COLS), tone, 2)
    book.sheet(
        "Logged in", "Users who have logged in", made, head, _numbered(yes, LOGIN_COLS), tone, 2
    )
    book.sheet(
        "Not logged in",
        "Users who have not logged in",
        made,
        head,
        _numbered(no, LOGIN_COLS),
        tone,
        2,
    )
    unknown = await _unknown(db, ctx.ws.id, ctx.w) if principal.scope.everything else []
    book.sheet(
        "Refused emails",
        "Emails that tried to log in and belong to no user here (last 30 days)",
        made + "Often a staff member who uses another email than the one in Prima.",
        ["Email", "Tries", "Last try", "Reason"],
        [[u.email, u.attempts, u.last_at, REASONS.get(u.reason, u.reason)] for u in unknown],
    )
    return await _file(db, principal, "log-in-status", ctx, book, len(people))

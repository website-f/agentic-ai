"""P66/P67: Prima Secure through the office (agentic/prima).

Prima's screens at /prima/ call /api/prima/api/... with the office session (and its CSRF
token, like every other screen); each call goes on to Prima signed for the person signed in.
Prima's answer, refusals included, comes back as it is, so Prima decides what anyone sees.
/api/prima/people: the owner links the office's people to Prima's staff records (P67).
/api/prima/companies: the owner says which Prima company each office branch is (P75): anyone
with no Prima record of their own gets their own account in that company.
"""

import json
import re
import time
from difflib import SequenceMatcher
from typing import Literal

from fastapi import APIRouter, Depends, Request
from fastapi.responses import JSONResponse, Response
from pydantic import BaseModel, Field
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm.attributes import flag_modified
from starlette.requests import ClientDisconnect

from ...core.access import docs_given
from ...core.db import get_db
from ...core.security import can
from ...i18n import Msg, render, tr
from ...models import Branch, Membership, PrimaLink, Workspace
from ...prima import client, modules, org_link, people, post_roles
from ...prima.client import PrimaError
from ...services import audit
from ..deps import (
    Principal,
    client_ip,
    current_principal,
    is_developer,
    require,
    require_developer,
)
from ..schemas import PrimaDepartment

router = APIRouter(prefix="/api/prima", tags=["prima"])


def _refused(e: PrimaError) -> JSONResponse:
    # Prima's own error shape ({message}), so its screens show it like their own.
    return JSONResponse(
        {"message": render(e.message), "statusCode": e.status, "code": e.code},
        status_code=e.status,
    )


@router.get("/status")
async def status(
    principal: Principal = Depends(current_principal), db: AsyncSession = Depends(get_db)
) -> dict[str, object]:
    """For the Prima page: is Prima here, and who it knows this person as."""
    ws = principal.workspace_id
    if not client.enabled(ws):
        return {
            "enabled": False, "running": False, "linked": False, "me": None, "problem": "",
            "needs_microsoft": False,
        }  # fmt: skip
    try:
        ans = await client.call(
            db, workspace_id=ws, user_id=principal.user.id, method="GET", path="api/me"
        )
    except PrimaError as e:
        return {
            "enabled": True,
            "running": e.status != 503,
            "linked": False,
            "me": None,
            "problem": render(e.message),
            "needs_microsoft": e.code == "microsoft_needed",
            "code": e.code,
        }
    if ans.status == 200:
        data = ans.json()
        user = data.get("user") if isinstance(data, dict) else None
        me = (
            {"name": user.get("name"), "title": user.get("title"), "role": user.get("role")}
            if isinstance(user, dict)
            else None
        )
        return {
            "enabled": True, "running": True, "linked": True, "me": me, "problem": "",
            "needs_microsoft": False,
        }  # fmt: skip
    problem = ""
    try:
        data = ans.json()
        problem = str(data.get("message") or "") if isinstance(data, dict) else ""
    except ValueError:
        pass
    return {
        "enabled": True,
        "running": ans.status < 500,
        "linked": False,
        "me": None,
        "problem": problem or tr("Prima did not open for this account."),
        "needs_microsoft": False,
    }


# ---------------------------------------------------------------- P67 who is who


class LinkIn(BaseModel):
    user_id: str = Field(min_length=1, max_length=40)
    prima_user_id: str | None = Field(default=None, max_length=100)


def _staff_row(r: client.StaffRecord, linked_to: str | None) -> dict[str, object]:
    return {
        "id": r.id,
        "name": r.name,
        "title": r.title,
        "role": r.role,
        "can_sign_in": r.can_sign_in,
        "linked_to": linked_to,
    }


@router.get("/people")
async def people_list(
    principal: Principal = Depends(require("org.manage")), db: AsyncSession = Depends(get_db)
) -> object:
    """The office's people beside Prima's staff records, with the likely record picked."""
    if not client.enabled(principal.workspace_id):
        return _refused(PrimaError(404, Msg("Prima is not set up on this server.")))
    try:
        staff = await client.staff()
    except PrimaError as e:
        return _refused(e)
    persons = await people.people(db, principal.workspace_id)
    guess = people.suggestions(persons, client.matchable(staff))
    linked = {p.link.prima_user_id: p.user_id for p in persons if p.link}
    # P181i: only the developer who chose to opens Prima as its top record (not theirs).
    top = client.top_of(staff)
    borrowing = client.borrowers(await db.get(Workspace, principal.workspace_id))
    return {
        "staff": [_staff_row(r, linked.get(r.id)) for r in staff],
        "top": {"id": top.id, "name": top.name, "title": top.title, "top": top.top}
        if top
        else None,
        "people": [
            {
                "user_id": p.user_id,
                "name": p.name,
                "email": p.email,
                "role": p.role,
                "microsoft": bool(p.ms_oid),
                "opens_as": top.top if top and p.user_id in borrowing else None,
                "link": (
                    {"prima_user_id": p.link.prima_user_id, "prima_name": p.link.prima_name,
                     "how": p.link.how}
                    if p.link else None
                ),
                "suggestion": guess.get(p.user_id),
            }
            for p in persons
        ],
    }  # fmt: skip


@router.post("/people/link")
async def people_link(
    body: LinkIn,
    principal: Principal = Depends(require("org.manage")),
    db: AsyncSession = Depends(get_db),
) -> object:
    if not client.enabled(principal.workspace_id):
        return _refused(PrimaError(404, Msg("Prima is not set up on this server.")))
    try:
        record = None
        if body.prima_user_id:
            staff = await client.staff()
            record = next((r for r in staff if r.id == body.prima_user_id), None)
            if record is None:
                raise PrimaError(404, Msg("That Prima record does not exist."))
        await people.set_link(db, principal.workspace_id, body.user_id, record, principal.actor)
    except PrimaError as e:
        return _refused(e)
    return {"ok": True}


@router.post("/people/link-suggested")
async def people_link_suggested(
    principal: Principal = Depends(require("org.manage")), db: AsyncSession = Depends(get_db)
) -> object:
    """Link everyone whose record is picked, in one go."""
    if not client.enabled(principal.workspace_id):
        return _refused(PrimaError(404, Msg("Prima is not set up on this server.")))
    try:
        staff = await client.staff()
    except PrimaError as e:
        return _refused(e)
    by_id = {r.id: r for r in staff}
    guess = people.suggestions(
        await people.people(db, principal.workspace_id), client.matchable(staff)
    )
    done = 0
    for user_id, rid in guess.items():
        try:
            await people.set_link(db, principal.workspace_id, user_id, by_id[rid], principal.actor)
            done += 1
        except PrimaError:
            await db.rollback()
    return {"linked": done}


# ---------------------------------------------------------------- P75 branches and companies


class CompaniesIn(BaseModel):
    # {office branch id: Prima company id, or null to clear}
    companies: dict[str, str | None] = Field(max_length=500)


def _similar(a: str, b: str) -> float:
    ka, kb = people.name_key(a), people.name_key(b)
    if not ka or not kb:
        return 0.0
    if ka in kb or kb in ka:
        return 1.0
    return SequenceMatcher(None, ka, kb).ratio()


def _suggest(branch: str, companies: list[client.Company]) -> str | None:
    """The Prima company whose name is clearly the branch's, else none. P81: a branch named
    exactly as one company's name or other name ("UNIT HR" is PWVSB, "OPERASI JOHOR" Goodwill
    Empire) is that company; else the closest name or other name, when clearly closest."""
    key = people.name_key(branch)
    exact = {
        c.id for c in companies if key and key in {people.name_key(n) for n in (c.name, *c.aliases)}
    }
    if len(exact) == 1:
        return exact.pop()
    if exact:
        return None  # two companies answer to that name: the owner picks
    scored = sorted(
        ((max(_similar(branch, n) for n in (c.name, *c.aliases)), c.id) for c in companies),
        reverse=True,
    )
    if not scored or scored[0][0] < 0.6:
        return None
    if len(scored) > 1 and scored[1][0] == scored[0][0]:
        return None  # two equally likely: the owner picks
    return scored[0][1]


async def _branches(db: AsyncSession, ws_id: str) -> list[Branch]:
    return list(
        (
            await db.scalars(
                select(Branch).where(Branch.workspace_id == ws_id).order_by(Branch.name)
            )
        ).all()
    )


@router.get("/companies")
async def companies_list(
    principal: Principal = Depends(require("org.manage")), db: AsyncSession = Depends(get_db)
) -> object:
    """Each office branch beside Prima's companies: the saved one, else the likely one."""
    ws_id = principal.workspace_id
    if not client.enabled(ws_id):
        return _refused(PrimaError(404, Msg("Prima is not set up on this server.")))
    try:
        found = await client.companies()
    except PrimaError as e:
        return _refused(e)
    ws = await db.get(Workspace, ws_id)
    saved = client.company_map(ws)
    # P111: the companies the office added to Prima count, though Prima lists them only once
    # someone there holds a grant on them (org_link).
    listed = {c.id for c in found}
    made = [
        client.Company(id=i, name=n)
        for i, n in org_link.made_companies(ws).items()
        if i not in listed
    ]  # fmt: skip
    known = listed | {c.id for c in made}
    rows = []
    for b in await _branches(db, ws_id):
        cid = saved.get(b.id) if saved.get(b.id) in known else None
        rows.append(
            {
                "id": b.id,
                "name": b.name,
                "company_id": cid,
                "suggestion": None if cid else _suggest(b.name, found),
                "link": org_link.shown(ws, b.id, cid),  # P111
                "code_hint": None if cid else org_link.company_code(b.name),
            }
        )
    return {"companies": [{"id": c.id, "name": c.name} for c in [*found, *made]], "branches": rows}


@router.put("/companies")
async def companies_save(
    body: CompaniesIn,
    principal: Principal = Depends(require("org.manage")),
    db: AsyncSession = Depends(get_db),
) -> object:
    ws_id = principal.workspace_id
    if not client.enabled(ws_id):
        return _refused(PrimaError(404, Msg("Prima is not set up on this server.")))
    try:
        known = {c.id for c in await client.companies()}
    except PrimaError as e:
        return _refused(e)
    known |= set(org_link.made_companies(await db.get(Workspace, ws_id)))  # P111
    branches = {b.id for b in await _branches(db, ws_id)}
    for branch_id, company_id in body.companies.items():
        if branch_id not in branches:
            return _refused(PrimaError(400, Msg("That branch is not in this office.")))
        if company_id is not None and company_id not in known:
            return _refused(PrimaError(400, Msg("That Prima company does not exist.")))
    ws = await db.get(Workspace, ws_id)
    assert ws is not None
    before = client.company_map(ws)
    after = {k: v for k, v in before.items() if k in branches}
    for branch_id, company_id in body.companies.items():
        if company_id:
            after[branch_id] = company_id
        else:
            after.pop(branch_id, None)
    # P111: a company set by hand replaces what the office found or was told by Prima.
    states = {k: v for k, v in org_link.states(ws).items() if k not in body.companies}
    ws.settings = {**(ws.settings or {}), client.COMPANIES_KEY: after, org_link.STATE_KEY: states}
    flag_modified(ws, "settings")
    await audit.record(
        db, ws_id, principal.actor, "prima.companies", target=ws_id, before=before, after=after
    )
    await db.commit()
    return {"ok": True, "companies": after}


# ---------------------------------------------------------------- P111 organizations in Prima


class PrimaCompanyIn(BaseModel):
    """What Prima needs to add a company (Part N4), from the company's SSM profile."""

    ssm_no: str = Field(min_length=5, max_length=40)
    state: str = Field(min_length=3, max_length=60)
    source_ref: str = Field(min_length=3, max_length=200)
    reason: str = Field(min_length=3, max_length=500)
    code: str = Field(default="", max_length=12, pattern=r"^[A-Za-z0-9-]*$")
    head_of_company: str = Field(default="", max_length=120)


class SyncIn(BaseModel):
    details: PrimaCompanyIn | None = None


@router.post("/companies/{branch_id}/sync")
async def companies_sync(
    branch_id: str,
    body: SyncIn,
    principal: Principal = Depends(require("org.manage")),
    db: AsyncSession = Depends(get_db),
) -> object:
    """P111: link this organization to its Prima company, or add it to Prima (with its SSM
    details, as the CEO record); for one whose Prima name differs, try the rename again."""
    ws_id = principal.workspace_id
    if not client.enabled(ws_id):
        return _refused(PrimaError(404, Msg("Prima is not set up on this server.")))
    b = await db.get(Branch, branch_id)
    if b is None or b.workspace_id != ws_id:
        return _refused(PrimaError(404, Msg("That branch is not in this office.")))
    ws = await db.get(Workspace, ws_id)
    state = org_link.states(ws).get(b.id) or {}
    if client.company_map(ws).get(b.id):
        if state.get("state") == org_link.NAME_DIFFERS:
            outcome = await org_link.follow_rename(
                db, ws_id, b, str(state.get("was") or ""),
                actor=principal.actor, actor_user_id=principal.user.id,
            )  # fmt: skip
        else:
            outcome = "already"
    else:
        d = body.details
        details = (
            org_link.Details(
                ssm_no=" ".join(d.ssm_no.split()),
                state=" ".join(d.state.split()),
                source_ref=" ".join(d.source_ref.split()),
                reason=" ".join(d.reason.split()),
                code=d.code.strip().upper(),
                head_of_company=" ".join(d.head_of_company.split()),
            )
            if d
            else None
        )
        outcome = await org_link.link(
            db, ws_id, b, actor=principal.actor, actor_user_id=principal.user.id,
            details=details,
        )  # fmt: skip
    ws = await db.get(Workspace, ws_id, populate_existing=True)
    cid = client.company_map(ws).get(branch_id)
    return {"outcome": outcome, "company_id": cid, "link": org_link.shown(ws, branch_id, cid)}


# ---------------------------------------------------------------- P106 the developer opens Prima as


class OpensAsIn(BaseModel):
    opens_as: Literal["top", "own"]
    department: PrimaDepartment | None = None  # P125: every office department


async def _opens_as_out(db: AsyncSession, principal: Principal) -> dict[str, object]:
    ws = principal.workspace_id
    m = await db.get(Membership, (ws, principal.user.id))
    mine = is_developer(principal.user, principal.role)
    link = await db.get(PrimaLink, (ws, principal.user.id))
    own = link is not None and link.prima_user_id == client.own_account_id(principal.user.id)
    return {
        "enabled": client.enabled(ws),
        "can_choose": mine,
        # P181i: "top" only while they chose to open Prima as its top record; else "own".
        "opens_as": "top" if m is not None and mine and await client.borrows_top(db, m) else "own",
        "department": m.prima_department if m is not None and mine else None,
        "departments": list(client.PRIMA_DEPARTMENTS),
        "account": (
            {"id": link.prima_user_id, "name": link.prima_name, "department": link.department}
            if own and link is not None
            else None
        ),
    }


@router.get("/opens-as")
async def opens_as_get(
    principal: Principal = Depends(require_developer), db: AsyncSession = Depends(get_db)
) -> dict[str, object]:
    """P106: how the developer opens Prima (only they choose, so only they ask)."""
    return await _opens_as_out(db, principal)


@router.put("/opens-as")
async def opens_as_put(
    body: OpensAsIn,
    principal: Principal = Depends(require_developer),
    db: AsyncSession = Depends(get_db),
) -> object:
    """P106: the developer opens Prima as their own account in a Prima department they pick (P181i:
    the default) or, by choice, as its top record (the CEO); switching back works; each change
    audited."""
    if not client.enabled(principal.workspace_id):
        return _refused(PrimaError(404, Msg("Prima is not set up on this server.")))
    m = await db.get(Membership, (principal.workspace_id, principal.user.id))
    if m is None:
        return _refused(PrimaError(404, Msg("Prima is not set up on this server.")))
    try:
        await client.set_opens_as(db, m, body.opens_as, body.department, principal.actor)
    except PrimaError as e:
        return _refused(e)
    return await _opens_as_out(db, principal)


@router.get("/chart-self")
async def chart_self(
    principal: Principal = Depends(current_principal), db: AsyncSession = Depends(get_db)
) -> dict[str, object]:
    """P152: who this person is on Prima's org chart. The developer who chose to open Prima as its
    top record (client.borrows_top; P181i: nobody else) has the CEO as Prima's own "me"; the
    chart marks and finds their own record instead (people.chart_self), or nobody when they have
    none. shared is false for everyone else: Prima's "me" is already them."""
    ws = principal.workspace_id
    m = await db.get(Membership, (ws, principal.user.id))
    if m is None or not client.enabled(ws) or not await client.borrows_top(db, m):
        return {"shared": False, "prima_id": None}
    try:
        staff = await _staff_cached()
    except PrimaError:
        return {"shared": True, "prima_id": None}
    persons = await people.people(db, ws)
    return {"shared": True, "prima_id": people.chart_self(m, principal.user, persons, staff)}


_STAFF_TTL = 120.0  # seconds: the chart opens often, staff records change rarely
_staff_at: tuple[float, list[client.StaffRecord]] | None = None


async def _staff_cached() -> list[client.StaffRecord]:
    global _staff_at
    now = time.monotonic()
    if _staff_at is None or now - _staff_at[0] > _STAFF_TTL:
        _staff_at = (now, await client.staff())
    return _staff_at[1]


async def _started() -> float:
    """P148d: when the office began on this call (declared first, so before the sign-in check)."""
    return time.perf_counter()


def _timing(started: float, ans: client.Answer) -> str:
    """P148d: Server-Timing for a forwarded call: the office's own part (sign-in, the person's
    checks, signing), the round trip to Prima, then Prima's own figures (its work, its database
    time). Durations only."""
    total = (time.perf_counter() - started) * 1000
    parts = [
        f"office;dur={max(total - ans.upstream_ms, 0):.1f}",
        f"prima-call;dur={ans.upstream_ms:.1f}",
    ]
    if ans.timing and len(ans.timing) <= 500 and ans.timing.isprintable():
        parts.append(ans.timing)
    return ", ".join(parts)


async def _forward(
    request: Request, path: str, principal: Principal, db: AsyncSession, started: float = 0.0
) -> Response:
    try:
        body = await request.body() if request.method == "POST" else b""
    except ClientDisconnect:
        # P180a: the person left (closed the tab, lost signal) while their upload was still
        # coming in. Nothing to forward and nobody to answer: a quiet 499 (nginx's "client
        # closed request"), not a full traceback in the server log for every one.
        return Response(status_code=499)
    # P155: one Prima call for the Sign-in and usage report (a Valkey count; never fails).
    from ...usage import activity

    await activity.count_call(principal.workspace_id, principal.user.id, "prima")
    try:
        ans = await client.call(
            db,
            workspace_id=principal.workspace_id,
            user_id=principal.user.id,
            method=request.method,
            path=path,
            query=request.url.query,
            body=body,
            client_ip=client_ip(request),
            # P187: the developer's View as choice (client.call checks it is the developer).
            view_as=(request.headers.get("x-prima-view-as") or "").strip()[:100],
        )
    except PrimaError as e:
        return _refused(e)
    headers = {"cache-control": "no-store"}
    if ans.disposition:
        headers["content-disposition"] = ans.disposition
    body_out = ans.body
    if request.method == "GET" and path.strip("/") == "api/me" and ans.status == 200:
        m = await db.get(Membership, (principal.workspace_id, principal.user.id))
        # P159: with the screens of the custom role they follow (their own on top).
        cr = await client.custom_role_of(db, m) if m is not None else None
        chosen, screens = (
            modules.merged(m.prima_modules, m.prima_screens, cr) if m is not None else (None, None)
        )
        # P150: the screens hidden from them (with all their Prima role allows).
        hide = (
            modules.screens_of(screens)[1]
            if m is not None and chosen is None and not client.all_of_prima(m)
            else []
        )
        # P181i: whose record they use when it is not theirs (the developer's explicit choice).
        top = None
        if m is not None and await client.borrows_top(db, m):
            top = await client.top_record()
        body_out = _with_office(
            ans,
            principal,
            as_top=(top.top or "ceo") if top is not None else None,
            hidden=hide,
            docs=docs_given(m.access, m.role, m.prima_modules, m.prima_screens, cr)
            if m is not None
            else frozenset(),
        )
    if request.method == "POST" and 200 <= ans.status < 300 and _POST_CHANGE.match(path):
        # P179p: a post set or cleared in Prima: the office role follows within seconds (the
        # mirror runs for this workspace in a moment), not at the next half-hourly run.
        post_roles.sync_soon(principal.workspace_id)
    if started:
        headers["server-timing"] = _timing(started, ans)
    return Response(body_out, status_code=ans.status, media_type=ans.content_type, headers=headers)


# P179p: Prima's staff post changes (orgPostsAct 'set' and 'clear': prima.set_staff_post and
# prima.clear_staff_post), and (P181c) an added post made, changed, filled or ended
# ('custom', 'custom-hold', 'custom-end': Fauzan's custom-posts-v1).
_POST_CHANGE = re.compile(r"^/?api/org/posts/(set|clear|custom|custom-hold|custom-end)/?$")


def _with_office(
    ans: client.Answer,
    principal: Principal,
    as_top: str | None = None,
    hidden: list[str] | None = None,
    docs: frozenset[str] = frozenset(),
) -> bytes:
    """P99: Prima's "who am I" with what the office gives this person, so Prima's web hides
    the screens not chosen and the way back to the office of someone with Prima only. The
    office refuses those calls anyway (client.check_chosen, core/access.py)."""
    try:
        data = ans.json()
    except ValueError:
        return ans.body
    if not isinstance(data, dict):
        return ans.body
    chosen = None if principal.role == "owner" else principal.prima_modules
    data["office"] = {
        "primaOnly": principal.access == "prima_only",
        "modules": list(chosen) if chosen is not None else None,
        "always": list(modules.ALWAYS),
        # P150: screens hidden from them on top of their Prima role (Prima's menu leaves them
        # out; the office refuses their calls: client.check_chosen).
        "hidden": list(hidden or []),
        # P101 (Fitri, 12 Nov 2026: "why it says welcome fauzan while i am logged in as
        # developer"): the person signed in to the office, for Prima's greeting and name.
        "name": principal.user.name,
        # P181i (Fitri, 9 Dec 2026: "in Prima sometimes I see me as Fauzan"): true only while
        # they use someone else's record: the developer who chose to open Prima as its top
        # record (client.borrows_top). Prima's web then shows an always-visible banner "You are
        # using <name>'s record (CEO)" with a way back. Everyone else is on their own record.
        "asTop": as_top is not None,
        "asTopKind": as_top,
        # P135 (Fitri, 26 Nov 2026: members and roles "fully managed on Prima"): Prima shows the
        # office's Members & organization screens to whoever may run them here.
        "people": any(
            can(principal.role, p) for p in ("members.manage", "team.manage", "org.manage")
        ),
        # P153 (Fitri, 30 Nov 2026: "move library ... same with form and reports, all in prima"):
        # Prima draws the office's Library, Forms and AI reports itself; these say which to show.
        # P154 (Fitri, 1 Dec 2026: "the user permission on this is on prima"): they are Prima
        # screens given on the member's Prima access (core/access.docs_given), Prima-only people
        # too once added; Forms also needs forms.view or forms.manage. The AI helpers in them ask
        # the person's AI worker, so they are for people with the office (work.write).
        "docs": {
            "library": "library" in docs,
            "forms": "forms" in docs
            and any(can(principal.role, p) for p in ("forms.view", "forms.manage")),
            "formsManage": "forms" in docs and can(principal.role, "forms.manage"),
            "reports": "aireports" in docs,
            "ai": principal.access != "prima_only" and can(principal.role, "work.write"),
        },
    }
    return json.dumps(data, separators=(",", ":"), ensure_ascii=False).encode()


@router.get("/{path:path}")
async def prima_get(
    path: str,
    request: Request,
    started: float = Depends(_started),
    principal: Principal = Depends(current_principal),
    db: AsyncSession = Depends(get_db),
) -> Response:
    return await _forward(request, path, principal, db, started)


@router.post("/{path:path}")
async def prima_post(
    path: str,
    request: Request,
    started: float = Depends(_started),
    principal: Principal = Depends(current_principal),
    db: AsyncSession = Depends(get_db),
) -> Response:
    return await _forward(request, path, principal, db, started)

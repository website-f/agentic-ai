"""P34: Microsoft 365 / Outlook (Microsoft Graph only).

- The app (Channels > Microsoft 365, channels.manage): client id, write-only secret, tenant.
- A person's own Outlook: connect (OAuth + PKCE, bound to their session), status,
  disconnect. Who may connect: owns an AI twin, or has assistants.use.
- Admin consent (channels.manage): tells us the customer tenant for app-only access.
- Shared mailboxes (channels.manage): add, change, remove, test access.
- Mail activity: what arrived in a mailbox the person may see (microsoft/access.py), with
  what the AI understood and did (microsoft/features.py).
- A person's own mail preferences (digest, tasks, attachments, follow-ups): owner only.
- The Graph webhook (public): validation handshake, clientState check, queue, 202.
"""

import asyncio
import contextlib
import hashlib
import html
import json
import logging
import urllib.parse
from types import SimpleNamespace
from typing import Any

from fastapi import APIRouter, BackgroundTasks, Depends, Query, Request, Response, status
from fastapi.responses import HTMLResponse, PlainTextResponse, RedirectResponse
from pydantic import BaseModel, EmailStr, Field
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from ...assistants.access import may_assist
from ...core import crypto
from ...core.db import SessionLocal, get_db
from ...core.security import can
from ...core.valkey import valkey
from ...i18n import Msg, render, tr
from ...microsoft import access, app, auth, domains, graph, signin, swr, sync
from ...microsoft import copilot as m365_copilot
from ...microsoft import rules as mail_rules
from ...microsoft.domains import CONSUMER_TENANT
from ...microsoft.errors import Forbidden, MicrosoftError, NotConfigured, NotFound
from ...models import Agent, Branch, MailItem, Membership, MicrosoftAccount, SharedMailbox
from ...org import requests as asks
from ...org import work_mail
from ...services import audit
from ..deps import Principal, api_error, optional_principal, require

router = APIRouter(tags=["microsoft"])
log = logging.getLogger("agentic.api.microsoft")

BASE = "/api/integrations/microsoft"
MAX_NOTIFY_BYTES = 1024 * 1024
# P148a: the Microsoft 365 page's own answers, kept per person (microsoft/swr.py): fresh this
# many seconds, then shown at once and refreshed behind for KEPT_FOR. Connecting, naming,
# removing or disconnecting an account, or changing a shared mailbox, forgets them.
ACCOUNT_FRESH = 15
MAILBOXES_FRESH = 15
COPILOT_FRESH = 60
KEPT_FOR = 600


def _base(request: Request) -> str:
    return app.request_base(request.headers, request.url.scheme)


def _say(e: Exception) -> str:
    """An error's sentence in the request's language."""
    return render(e.args[0] if e.args else str(e))


# ---------------------------------------------------------------- the app


class MicrosoftAppIn(BaseModel):
    client_id: str = Field(min_length=1, max_length=100)
    client_secret: str | None = Field(default=None, min_length=6, max_length=300)
    tenant: str = Field(default=app.DEFAULT_TENANT, min_length=4, max_length=253)


async def _status(db: AsyncSession, principal: Principal, base: str) -> dict[str, Any]:
    cfg = await app.load(db, principal.workspace_id)
    manage = can(principal.role, "channels.manage")
    return {
        "configured": cfg.configured,
        "client_id_hint": crypto.hint(cfg.client_id) if cfg.client_id else None,
        "tenant": cfg.tenant,
        "redirect_uri": app.redirect_uri(base),
        "notify_url": app.notify_url(base),
        "adminconsent_url": app.adminconsent_link(cfg, base) if cfg.configured else None,
        "webhooks_available": app.webhooks_ok(base),
        "can_configure": manage,
        "shared_enabled": cfg.configured and cfg.app_tenant() is not None,
        # Extra, for the Channels page: which tenant consented (managers only).
        "admin_tenant": (cfg.admin_tenant or None) if manage else None,
        # P63: Sign in with Microsoft, and Teams channel posts (after an admin's consent).
        "sign_in": cfg.sign_in,
        "teams_channels": cfg.teams_channels,
        # P109: posting in Teams channels, and Teams Approvals (after an admin's consent).
        "teams_channel_send": cfg.teams_channel_send,
        "teams_approvals": cfg.teams_approvals,
        # P124: extra accounts may be personal Microsoft accounts (outlook.com, hotmail.com).
        "personal_accounts": cfg.personal_accounts,
    }


@router.get(BASE)
async def microsoft_status(
    request: Request,
    principal: Principal = Depends(require("read")),
    db: AsyncSession = Depends(get_db),
) -> dict[str, Any]:
    return await _status(db, principal, _base(request))


class MicrosoftOptionsIn(BaseModel):
    sign_in: bool | None = None
    teams_channels: bool | None = None
    teams_channel_send: bool | None = None  # P109
    teams_approvals: bool | None = None  # P109
    personal_accounts: bool | None = None  # P124


@router.put(f"{BASE}/options")
async def microsoft_options(
    body: MicrosoftOptionsIn,
    request: Request,
    principal: Principal = Depends(require("channels.manage")),
    db: AsyncSession = Depends(get_db),
) -> dict[str, Any]:
    """P63: "Sign in with Microsoft" on the sign-in page, and asking for Teams channel posts
    (turn on only once an admin granted ChannelMessage.Read.All, or everyone's sign-in stops
    at Microsoft's "needs admin approval")."""
    before = await app.load(db, principal.workspace_id)
    if not before.configured:
        raise api_error(
            status.HTTP_409_CONFLICT, "not_configured", "Set up the Microsoft app first."
        )
    changes = {k: v for k, v in body.model_dump().items() if v is not None}
    row = await app.update(db, principal.workspace_id, principal.actor, **changes)
    await audit.record(
        db,
        principal.workspace_id,
        principal.actor,
        "integration.updated",
        target=row.id,
        before={"kind": "microsoft", "sign_in": before.sign_in,
                "teams_channels": before.teams_channels,
                "teams_channel_send": before.teams_channel_send,
                "teams_approvals": before.teams_approvals,
                "personal_accounts": before.personal_accounts},
        after={"kind": "microsoft", **changes},
    )  # fmt: skip
    await db.commit()
    return await _status(db, principal, _base(request))


@router.put(BASE)
async def microsoft_configure(
    body: MicrosoftAppIn,
    request: Request,
    principal: Principal = Depends(require("channels.manage")),
    db: AsyncSession = Depends(get_db),
) -> dict[str, Any]:
    client_id, tenant = body.client_id.strip().lower(), body.tenant.strip()
    if not app.valid_client_id(client_id):
        raise api_error(
            status.HTTP_422_UNPROCESSABLE_CONTENT,
            "bad_client_id",
            "That is not an Application (client) ID. Copy it from the app's Overview page in "
            "Microsoft Entra ID (it looks like 1a2b3c4d-...).",
        )
    if not app.valid_tenant(tenant):
        raise api_error(
            status.HTTP_422_UNPROCESSABLE_CONTENT,
            "bad_tenant",
            "Tenant must be organizations, a Directory (tenant) ID, or a domain like "
            "contoso.onmicrosoft.com.",
        )
    before = await app.load(db, principal.workspace_id)
    stored = before if before.source == "dashboard" else app.AppConfig()
    secret = (body.client_secret or "").strip()
    if not secret and (not stored.client_secret or stored.client_id != client_id):
        raise api_error(
            status.HTTP_422_UNPROCESSABLE_CONTENT,
            "secret_required",
            "Enter the client secret (its Value, not its ID).",
        )
    changes: dict[str, Any] = {
        "client_id": client_id,
        "client_secret": secret or stored.client_secret,
        "tenant": tenant,
    }
    if before.client_id != client_id or before.tenant != tenant:
        # Consent was given to another app or tenant: it has to be given again.
        changes.update(admin_tenant=None, admin_consented_at=None)
    row = await app.update(db, principal.workspace_id, principal.actor, **changes)
    await app.remember_base(db, principal.workspace_id, _base(request), principal.actor)
    await audit.record(
        db,
        principal.workspace_id,
        principal.actor,
        "integration.updated",
        target=row.id,
        before={"kind": "microsoft", "client_id": before.client_id or None, "tenant": before.tenant}
        if before.configured
        else None,
        after={"kind": "microsoft", "client_id": client_id, "tenant": tenant,
               "secret_changed": bool(secret)},
    )  # fmt: skip
    await db.commit()
    return await _status(db, principal, _base(request))


# ---------------------------------------------------------------- a person's own Outlook


class ConnectIn(BaseModel):
    # P80: also allow reading SharePoint / OneDrive files (the Library's "Reconnect Microsoft
    # 365 to allow SharePoint"). Never asked for otherwise.
    with_files: bool = False
    # P102: also allow starting new Teams chats (the Teams tab's "Allow new Teams chats").
    with_new_chats: bool = False
    # P147: also allow Microsoft 365 Copilot (the Microsoft 365 page's "Allow Microsoft 365
    # Copilot"). A work account only; never part of everyone's sign-in.
    with_copilot: bool = False
    # P118: connect another Microsoft account (personal or shared) beside the main one.
    another: bool = False
    # P142: connect a personal Microsoft account (Outlook.com, Hotmail, Live) as the main one.
    personal: bool = False
    # P163: also allow reading and sending from shared mailboxes ("Allow shared mailboxes").
    with_shared_mail: bool = False
    # P168: which of the person's own accounts gets the shared mailboxes or Copilot (an extra
    # work account too). None: the main one, or the work account beside a personal main one.
    account_id: str | None = Field(default=None, max_length=40)
    # P171: let a personal Microsoft account read its OneDrive (the Library's personal OneDrive
    # links): the person's personal account signs in again, or a new one is added beside the
    # main one.
    onedrive_personal: bool = False


async def _personal_onedrive_account(
    db: AsyncSession, principal: Principal
) -> MicrosoftAccount | None:
    """P171: the person's personal Microsoft account (main or extra) to allow OneDrive on: one
    that already may read files, else the first connected one, else any; None: none yet."""
    mine = [
        a
        for a in await access.accounts_of(db, principal.workspace_id, principal.user.id)
        if graph.is_personal_account(a) and a.status != "pending"
    ]
    for ok in (
        lambda a: auth.has_scope(a.scopes or "", app.FILES_SCOPES[0]),
        lambda a: a.status in access.USABLE_ACCOUNT,
        lambda a: True,
    ):
        found = next((a for a in mine if ok(a)), None)
        if found is not None:
            return found
    return None


async def _target_account(
    db: AsyncSession, principal: Principal, body: "ConnectIn | None"
) -> MicrosoftAccount | None:
    """P168: the account "Allow shared mailboxes" / "Allow Copilot" is for: the one named (the
    person's own, else 404); with none named, the main account when it is a work one, else
    the first work account connected beside a personal main one."""
    from ...microsoft import copilot as m365_copilot

    if body is None or not (body.with_shared_mail or body.with_copilot):
        return None
    if body.account_id:
        acct = await access.own_account(
            db, principal.workspace_id, principal.user.id, body.account_id
        )
        if acct is None:
            raise api_error(
                status.HTTP_404_NOT_FOUND, "account_not_found", "That account is not yours here."
            )
        return acct
    main = await access.personal_account_of(db, principal.workspace_id, principal.user.id)
    if main is not None and not m365_copilot.is_personal(main):
        return main
    return await m365_copilot.account_of(db, principal.workspace_id, principal.user.id)


@router.post(f"{BASE}/connect")
async def microsoft_connect(
    request: Request,
    body: ConnectIn | None = None,
    principal: Principal = Depends(require("read")),
    db: AsyncSession = Depends(get_db),
) -> dict[str, str]:
    if not await access.may_connect_personal(
        db, principal.workspace_id, principal.user.id, principal.role
    ):
        raise api_error(
            status.HTTP_403_FORBIDDEN,
            "no_personal_ai",
            "Connecting Outlook is for your own AI. Make your AI twin first (My AI), then "
            "connect Outlook.",
        )
    base = _base(request)
    personal_files = bool(body and body.onedrive_personal)
    if personal_files:
        target = await _personal_onedrive_account(db, principal)
    else:
        target = await _target_account(db, principal, body)
    try:
        url = await auth.auth_url(
            db,
            principal.workspace_id,
            principal.user.id,
            principal.session_id,
            base,
            with_files=bool(body and body.with_files),
            with_new_chats=bool(body and body.with_new_chats),
            with_copilot=bool(body and body.with_copilot),
            another=bool(body and body.another),
            personal=bool(body and body.personal),
            with_shared_mail=bool(body and body.with_shared_mail),
            account=target,
            onedrive_personal=personal_files,
        )
    except NotConfigured as e:
        raise api_error(status.HTTP_409_CONFLICT, "not_configured", str(e)) from e
    except MicrosoftError as e:
        raise api_error(status.HTTP_409_CONFLICT, "personal_off", _say(e)) from e
    if await app.remember_base(db, principal.workspace_id, base, principal.actor):
        await db.commit()
    return {"url": url}


async def _home(db: AsyncSession, principal: Principal | None) -> str:
    """Where the person's own AI lives: My AI (twin), or Assistants for a manager with no
    twin."""
    if principal is not None and may_assist(principal.role):
        if not await access.has_twin(db, principal.workspace_id, principal.user.id):
            return "/assistants"
    return "/my-worker"


async def _sign_in(
    request: Request,
    background: BackgroundTasks,
    db: AsyncSession,
    state: str,
    code: str,
    error: str,
    error_description: str,
) -> RedirectResponse:
    """P63: the callback of "Sign in with Microsoft": the session is made here, then the sign-in
    page finishes (where to land, the two-step code when one is still needed)."""
    from ...services import two_factor
    from .auth import _signed_in

    def to_login(msg: str) -> RedirectResponse:
        return RedirectResponse(
            "/login?" + urllib.parse.urlencode({"sso_error": msg[:200]}), status_code=303
        )

    from ...services import signin_mail
    from ...usage import signins

    async def failed(reason: str, email: str = "", ws: str = "") -> None:
        # P155: kept for the Sign-in and usage report; never breaks the sign-in page.
        await signins.record(
            email, "microsoft", False, reason, request=request, workspace_id=ws or None
        )
        if reason == "ms_not_member" and email:
            await signin_mail.note_unknown(email)

    if error and "AADSTS500202" in (error_description or ""):
        # P168b (Fitri, 2 Dec 2026: "some users with their personal outlook.com cannot sign in
        # with Microsoft, others can"): a personal Microsoft account was picked on the company's
        # own sign-in page (no email typed first, or the work email typed). Back to Microsoft at
        # once, on the page for any account, where personal accounts sign in.
        st = await signin.peek(state)
        await signin.drop(state)
        if st and st.get("authority") != app.COMMON:
            try:
                url = await signin.start(
                    db,
                    _base(request),
                    str(st.get("email") or ""),
                    str(st.get("next") or ""),
                    any_account=True,
                )
            except MicrosoftError as e:
                return to_login(_say(e))
            return RedirectResponse(url, status_code=303)
    if error:
        await signin.drop(state)
        if error == "access_denied":
            await failed("ms_cancelled")
            return to_login(tr("Microsoft sign-in was cancelled."))
        await failed("ms_refused")
        return to_login((error_description or error).split("\n")[0])
    try:
        got = await signin.finish(db, state, code)
    except MicrosoftError as e:
        await failed(
            getattr(e, "reason", "") or "ms_error",
            getattr(e, "email", ""),
            getattr(e, "ws", ""),
        )
        return to_login(_say(e))
    except Exception:  # noqa: BLE001 - Microsoft unreachable and the like
        log.warning("Microsoft sign-in failed", exc_info=True)
        await failed("ms_unreachable")
        return to_login(tr("Could not reach Microsoft. Try again."))
    user = got.user
    if user.must_change_password:  # an invited person's first password: Microsoft instead
        user.must_change_password = False
    if got.account is not None:
        await sync.queue_box(got.account)
        background.add_task(sync.kick)
    if two_factor.enabled(user) and not got.mfa:
        # Two-step set up here, and Microsoft did not do multi-factor: the code comes next.
        challenge = await two_factor.new_challenge(user.id, got.membership.workspace_id)
        await db.commit()
        tail = urllib.parse.urlencode({"mfa": challenge, "email": got.email})
        return RedirectResponse(f"/login?sso=code#{tail}", status_code=303)
    q = {"sso": "done", **({"next": got.next} if got.next else {})}
    resp = RedirectResponse("/login?" + urllib.parse.urlencode(q), status_code=303)
    note = ", Microsoft" + (" (multi-factor)" if got.mfa else "")
    await _signed_in(db, request, resp, user, got.membership, note, "microsoft", "ok_microsoft")
    return resp


@router.get(f"{BASE}/callback")
async def microsoft_callback(
    request: Request,
    background: BackgroundTasks,
    state: str = Query(default="", max_length=200),
    code: str = Query(default="", max_length=4000),
    error: str = Query(default="", max_length=200),
    error_description: str = Query(default="", max_length=1000),
    principal: Principal | None = Depends(optional_principal),
    db: AsyncSession = Depends(get_db),
) -> RedirectResponse:
    if await signin.is_sign_in(state):  # P63: Sign in with Microsoft, not a connection
        return await _sign_in(request, background, db, state, code, error, error_description)
    home = await _home(db, principal)
    files = await auth.started_with_files(state)
    chats = await auth.started_with_new_chats(state)
    copilot_ask = await auth.started_with_copilot(state)
    shared_ask = await auth.started_with_shared_mail(state)
    another = await auth.started_another(state)
    extra: dict[str, str] = {}
    if copilot_ask:  # P147: "Allow Microsoft 365 Copilot" comes back to the Microsoft 365 page
        home, extra = "/mail", {"app": "mail"}
    elif files:  # P80: the Library's SharePoint reconnect comes back to the Library
        home = "/library"
    elif shared_ask:  # P163: "Allow shared mailboxes" comes back to the Microsoft 365 page
        home, extra = "/mail", {"app": "mail", "shared": "1"}
    elif chats:  # P102: "Allow new Teams chats" comes back to the Teams tab
        home, extra = "/mail", {"app": "teams"}
    elif another:  # P118: another account comes back to the Microsoft 365 page
        home, extra = "/mail", {"app": "mail"}

    def back(result: str, msg: str = "") -> RedirectResponse:
        # P179c: up to 700 characters (the Copilot consent message names every permission).
        q = urllib.parse.urlencode({**extra, "ms": result, **({"msg": msg[:700]} if msg else {})})
        return RedirectResponse(f"{home}?{q}", status_code=303)

    if error and files:
        # P80: file reading refused (often "needs admin approval"). Nothing else changed: the
        # person's existing connection, sign-in and mail keep working as they were.
        await auth.drop_state(state)
        return back(
            "error",
            tr(
                "SharePoint reading was not allowed. Your Microsoft 365 admin must grant "
                "Files.Read.All and Sites.Read.All to this app (Azure portal > App "
                "registrations > API permissions > Grant admin consent), then try again. Your "
                "sign-in and mail keep working."
            ),
        )
    if error and copilot_ask:
        # P147: Copilot's permissions refused (most often "Need admin approval"). The existing
        # connection, mail and Teams keep working as they were; the engine keeps answering.
        await auth.drop_state(state)
        return back(
            "error",
            tr(
                "Microsoft 365 Copilot was not allowed. Your Microsoft 365 admin must add these "
                "delegated Microsoft Graph permissions to this app and grant admin consent "
                "(Microsoft Entra admin center > App registrations > API permissions > Grant "
                "admin consent): {scopes}. Then press Allow Copilot again. Your sign-in and mail "
                "keep working, and your AI uses the office's AI engines meanwhile.",
                scopes=", ".join(app.COPILOT_SCOPES),
            ),
        )
    if error and shared_ask:
        # P163: shared mailboxes refused (often "Need admin approval"). Everything else keeps
        # working as it was.
        await auth.drop_state(state)
        return back(
            "error",
            tr(
                "Shared mailboxes were not allowed. Your Microsoft 365 admin can grant "
                "Mail.ReadWrite.Shared and Mail.Send.Shared to this app (Azure portal > App "
                "registrations > API permissions > Grant admin consent). Your own mail keeps "
                "working."
            ),
        )
    if error and chats:
        # P102: starting new chats refused. The existing connection (mail, calendar, Teams
        # replies) keeps working as it was.
        await auth.drop_state(state)
        return back(
            "error",
            tr(
                "Starting new Teams chats was not allowed. Your Microsoft 365 admin can allow "
                "Chat.Create for this app (Azure portal > App registrations > API permissions). "
                "Your mail and Teams replies keep working."
            ),
        )
    if (
        error
        and another
        and "AADSTS" in (error_description or "")
        and any(c in (error_description or "") for c in ("50020", "500200", "700016", "9002331"))
    ):
        # P118: a personal account (outlook.com, hotmail) the office's Microsoft app does not
        # accept: say what to do instead.
        await auth.drop_state(state)
        return back(
            "error",
            tr(
                "Microsoft did not accept this account here: the office's Microsoft app takes "
                "work accounts only. Add a personal mailbox (Outlook.com, Gmail) under Other email "
                "accounts instead, or ask your admin to allow personal Microsoft accounts."
            ),
        )
    if error:
        if error == "access_denied":
            return back("error", tr("Microsoft sign-in was cancelled."))
        return back("error", (error_description or error).split("\n")[0])
    if principal is None:  # P29: the callback belongs to the signed-in person who started it
        return back("error", tr("Sign in first, then connect Outlook again."))
    try:
        acct = await auth.finish(
            db,
            state,
            code,
            workspace_id=principal.workspace_id,
            user_id=principal.user.id,
            session_id=principal.session_id,
            # P124: a new extra account of someone below HOD waits until it is known to be
            # work (then it waits for approval) or personal (then it connects at once); so does
            # a main account that is not their own Microsoft identity.
            hold=another and work_mail.needs_approval(principal.role),
            hold_main=not another and work_mail.needs_approval(principal.role),
        )
    except MicrosoftError as e:
        return back("error", _say(e))
    except Exception:  # noqa: BLE001 - Microsoft unreachable and the like
        log.warning("Microsoft sign-in failed", exc_info=True)
        return back("error", tr("Could not reach Microsoft. Try again."))
    await swr.bump(principal.workspace_id, principal.user.id)  # P148a
    if acct.status == work_mail.PENDING:
        try:
            if await _waits(db, principal, acct):
                return back("pending", acct.email)
        except asks.RequestError as e:
            return back("error", render(Msg(e.message, **e.vars)))
    else:  # P124: no longer waiting (their own identity now, or a HOD): nothing left to ask
        await work_mail.cancel_for_account(db, principal, acct.id)
        await db.commit()
    if copilot_ask:  # P147: a fresh start: the licence is asked again, no rest left over
        await m365_copilot.forget(acct.id)
    await sync.queue_box(acct)
    background.add_task(sync.kick)
    return back("connected", acct.email)


async def _waits(db: AsyncSession, principal: Principal, acct: MicrosoftAccount) -> bool:
    """P124: a held extra account. Work, and the person is below HOD: it waits for approval
    (the request is asked, the approver told). Otherwise it connects now."""
    if work_mail.needs_approval(principal.role) and await work_mail.microsoft_is_work(
        db, principal, acct
    ):
        try:
            r, new = await work_mail.ask(db, principal, work_mail.MICROSOFT, acct)
        except asks.RequestError:  # too many requests open: the account is not kept
            await work_mail.drop_unasked(db, acct)
            raise
        await db.commit()
        if new:
            await asks.tell_asked(db, r, principal.user.name or principal.user.email)
        return True
    acct.status, acct.last_error = "connected", None
    if acct.is_primary:  # a personal main account: linked as before (P66/P116)
        member = await db.get(Membership, (principal.workspace_id, principal.user.id))
        await auth.link_member(db, member, acct, [acct.email])
    await work_mail.cancel_for_account(db, principal, acct.id)
    await db.commit()
    return False


def _who(principal: Principal) -> Any:
    """P148a: what an answer built behind needs of the person (plain values: the request and
    its session are gone by then)."""
    return SimpleNamespace(
        workspace_id=principal.workspace_id,
        user=SimpleNamespace(id=principal.user.id, email=principal.user.email),
        role=principal.role,
        branch_ids=list(principal.branch_ids or []),
    )


def _on_own_session(fn: Any, *args: Any) -> swr.Build:
    async def build() -> Any:
        async with SessionLocal() as s:
            return await fn(s, *args)

    return build


@router.get(f"{BASE}/account")
async def microsoft_account(
    principal: Principal = Depends(require("read")), db: AsyncSession = Depends(get_db)
) -> dict[str, Any]:
    """P148a: kept per person a few seconds, shown at once and refreshed behind."""
    key = await swr.key(principal.workspace_id, principal.user.id, "account")
    got, _stale = await swr.serve(
        key, _on_own_session(_account_answer, _who(principal)), fresh=ACCOUNT_FRESH, keep=KEPT_FOR
    )
    return dict(got)


async def _account_answer(db: AsyncSession, principal: Any) -> dict[str, Any]:
    acct = await access.main_row(db, principal.workspace_id, principal.user.id)
    if acct is None or acct.status in ("disconnected", work_mail.PENDING):
        pending = acct is not None and acct.status == work_mail.PENDING
        waiting = (
            await work_mail.waiting_for(db, principal.workspace_id, principal.user.id)
            if pending
            else {}
        )
        return {
            "connected": False,
            "email": None,
            "display_name": None,
            "status": "disconnected",
            "mail_ok": False,
            "calendar_ok": False,
            "teams_ok": False,
            "channels_ok": False,
            "files_ok": False,
            "new_chats_ok": False,
            "shared_mail_ok": False,
            "channel_send_ok": False,
            "approvals_ok": False,
            "copilot_ok": False,
            "last_sync_at": None,
            "webhooks": "off",
            "last_error": None,
            # P124: a main account that is not their own identity waits for approval: shown
            # (address, who decides), never used.
            **(
                {
                    "pending": True,
                    "approval": waiting.get(acct.id),
                    "email": acct.email,
                }
                if acct is not None and pending
                else {}
            ),
        }
    hooks = await sync.webhooks_state(db, acct)
    return {
        "connected": True,
        "email": acct.email,
        "display_name": acct.display_name,
        "status": acct.status,
        # P142: a personal Microsoft account (Outlook.com): mail and calendar only, no Teams.
        "personal": (acct.tenant_id or "").lower() == CONSUMER_TENANT,
        "mail_ok": auth.has_scope(acct.scopes, "Mail.ReadWrite"),
        "calendar_ok": auth.has_scope(acct.scopes, "Calendars.ReadWrite"),
        # P52: Teams needs a reconnect for connections made before Teams was added.
        "teams_ok": auth.has_scope(acct.scopes, "Chat.Read"),
        "channels_ok": auth.has_scope(acct.scopes, app.CHANNEL_SCOPE),  # P63: channel posts
        # P80: SharePoint / OneDrive reading for the Library needs a reconnect for connections
        # made before it was added.
        "files_ok": auth.has_scope(acct.scopes, app.FILES_SCOPES[0]),
        # P102: may start a new Teams chat with anyone (a first message), after "Allow new
        # Teams chats" once. Replying in existing chats never needs it.
        "new_chats_ok": auth.has_scope(acct.scopes, app.CHAT_CREATE),
        # P163: may open shared mailboxes they were given access to, after "Allow shared
        # mailboxes" once.
        "shared_mail_ok": auth.has_scope(acct.scopes, app.SHARED_MAIL_SCOPES[0]),
        # P109: may post and reply in Teams channels, and see Teams Approvals.
        "channel_send_ok": auth.has_scope(acct.scopes, app.CHANNEL_SEND_SCOPE),
        "approvals_ok": auth.has_scope(acct.scopes, app.APPROVALS_SCOPE),
        # P147: allowed Microsoft 365 Copilot (every scope it needs); a work account only.
        "copilot_ok": (acct.tenant_id or "").lower() != CONSUMER_TENANT
        and auth.copilot_granted(acct.scopes or ""),
        "last_sync_at": acct.last_sync_at,
        "webhooks": hooks,
        # P180a: why the mailbox is not live when Microsoft said it cannot be watched.
        "webhooks_note": render(sync.webhooks_note())
        if hooks == "polling" and await sync.webhooks_unusable(acct.id)
        else None,
        "last_error": render(acct.last_error) if acct.last_error else None,
    }


# ---------------------------------------------------------------- P147: Microsoft 365 Copilot


@router.get(f"{BASE}/copilot")
async def microsoft_copilot(
    fresh: bool = Query(default=False),
    principal: Principal = Depends(require("read")),
    db: AsyncSession = Depends(get_db),
) -> dict[str, Any]:
    """The person's own Microsoft 365 Copilot: state (no_microsoft | no_scope | no_licence |
    throttled | ready), until when it rests, and whether the owner turned Copilot first on.
    `fresh` asks Microsoft for the licence again (at most once a minute per person)."""
    from ...core.workspace_settings import copilot_first
    from ...models import Workspace

    ws = await db.get(Workspace, principal.workspace_id)
    cf = copilot_first(ws.settings if ws is not None else None)
    if fresh:
        acct = await m365_copilot.account_of(db, principal.workspace_id, principal.user.id)
        if acct is not None and await valkey().set(f"copilot:fresh:{acct.id}", "1", ex=60, nx=True):
            await m365_copilot.licensed(db, acct, force=True)
    # P148a: the state is kept per person a minute (the licence check asked Microsoft each time
    # it could not tell), shown at once and refreshed behind; `fresh` reads it now.
    key = await swr.key(principal.workspace_id, principal.user.id, "copilot")
    got, _stale = await swr.serve(
        key,
        _on_own_session(_copilot_state, principal.workspace_id, principal.user.id),
        fresh=COPILOT_FRESH,
        keep=KEPT_FOR,
        force=fresh,
    )
    return {**got, "on": cf.on, "use_retrieval": cf.use_retrieval}


async def _copilot_state(db: AsyncSession, workspace_id: str, user_id: str) -> dict[str, Any]:
    return dict((await m365_copilot.status(db, workspace_id, user_id)).out())


# ---------------------------------------------------------------- Teams (P52): your own chats

# P64: Teams lists are slow at Microsoft (seconds each): kept briefly, so reopening the page
# or switching tabs is instant. ?fresh=1 reads them again.
CHATS_FOR = 60
CHANNELS_FOR = 300


async def _kept(key: str, ttl: int, fresh: bool, make: Any) -> Any:
    if not fresh:
        try:
            raw = await valkey().get(key)
            if raw:
                return json.loads(raw)
        except Exception:  # noqa: BLE001,S110 - no cache: ask Microsoft
            pass
    value = await make()
    with contextlib.suppress(Exception):
        await valkey().set(key, json.dumps(value, default=str), ex=ttl)
    return value


async def _my_graph(db: AsyncSession, principal: Principal) -> graph.Graph:
    acct = await access.personal_account_of(db, principal.workspace_id, principal.user.id)
    if acct is None or acct.status not in access.USABLE_ACCOUNT:
        raise api_error(
            status.HTTP_409_CONFLICT,
            "microsoft_not_connected",
            "Connect your Microsoft 365 account first.",
        )
    return await graph.for_account(db, acct)


def _teams_fail(e: MicrosoftError) -> Exception:
    if getattr(e, "status", 0) == 403:
        return api_error(
            status.HTTP_409_CONFLICT,
            "teams_not_allowed",
            "Reconnect Microsoft 365 once to allow Teams.",
        )
    return api_error(status.HTTP_502_BAD_GATEWAY, "microsoft_error", _say(e))


@router.get(f"{BASE}/teams/chats")
async def teams_chats(
    fresh: bool = Query(default=False),
    principal: Principal = Depends(require("read")),
    db: AsyncSession = Depends(get_db),
) -> list[dict[str, Any]]:
    """Your own Teams chats (never anyone else's), most recent first."""
    g = await _my_graph(db, principal)
    acct = await access.personal_account_of(db, principal.workspace_id, principal.user.id)
    # The name saved at connect, not one more call to Microsoft (P64).
    me = (acct.display_name if acct else "") or ""

    async def make() -> list[dict[str, Any]]:
        try:
            return _chat_rows(await g.list_chats(30), me)
        except MicrosoftError as e:
            raise _teams_fail(e) from e

    key = f"teams:chats:{principal.workspace_id}:{principal.user.id}"
    return await _kept(key, CHATS_FOR, fresh, make)


def _chat_rows(chats: list[dict[str, Any]], me: str) -> list[dict[str, Any]]:
    from ...agents.teams_tools import plain

    out = []
    for c in chats:
        last = c.get("lastMessagePreview") or {}
        names = [
            m.get("displayName")
            for m in c.get("members") or []
            if m.get("displayName") and m.get("displayName") != me
        ]
        out.append(
            {
                "id": c.get("id"),
                "title": c.get("topic") or ", ".join(names[:5]) or tr("Chat"),
                "kind": c.get("chatType") or "",
                "people": len(c.get("members") or []),
                "last_at": last.get("createdDateTime"),
                "last_from": ((last.get("from") or {}).get("user") or {}).get("displayName"),
                "last_text": plain((last.get("body") or {}).get("content"))[:200],
                "url": c.get("webUrl"),
            }
        )
    return out


@router.get(f"{BASE}/teams/chats/{{chat_id}}/messages")
async def teams_chat_messages(
    chat_id: str,
    principal: Principal = Depends(require("read")),
    db: AsyncSession = Depends(get_db),
) -> list[dict[str, Any]]:
    from ...agents.teams_tools import plain

    g = await _my_graph(db, principal)
    try:
        msgs = await g.chat_messages(chat_id, 40)
    except MicrosoftError as e:
        raise _teams_fail(e) from e
    return [
        {
            "id": m.get("id"),
            "at": m.get("createdDateTime"),
            "from": ((m.get("from") or {}).get("user") or {}).get("displayName") or "",
            "text": plain((m.get("body") or {}).get("content"))[:4000],
        }
        for m in reversed(msgs)
        if m.get("messageType") in (None, "message")
    ]


# ---------------------------------------------------------------- Teams (P63): channel posts


def _channels_off() -> Exception:
    return api_error(
        status.HTTP_409_CONFLICT,
        "teams_channels_off",
        "Reading Teams channel posts needs your Microsoft 365 admin to turn it on "
        "(Channels > Microsoft 365), then reconnect Microsoft.",
    )


async def _channels_graph(db: AsyncSession, principal: Principal) -> graph.Graph:
    acct = await access.personal_account_of(db, principal.workspace_id, principal.user.id)
    if acct is not None and acct.status in access.USABLE_ACCOUNT:
        if not auth.has_scope(acct.scopes, app.CHANNEL_SCOPE):
            raise _channels_off()
    return await _my_graph(db, principal)


def _channels_fail(e: MicrosoftError) -> Exception:
    if getattr(e, "status", 0) == 403:
        return _channels_off()
    if getattr(e, "status", 0) == 404:
        return api_error(
            status.HTTP_404_NOT_FOUND, "teams_channel_not_found", "That channel was not found."
        )
    return api_error(status.HTTP_502_BAD_GATEWAY, "microsoft_error", _say(e))


def _channel_msg(m: dict[str, Any]) -> dict[str, Any]:
    from ...agents.teams_tools import plain, sender

    return {
        "id": m.get("id"),
        "at": m.get("createdDateTime"),
        "from": sender(m),
        "subject": plain(m.get("subject")) or None,
        "text": plain((m.get("body") or {}).get("content"))[:4000],
        "url": m.get("webUrl"),
    }


@router.get(f"{BASE}/teams/channels")
async def teams_channels(
    fresh: bool = Query(default=False),
    principal: Principal = Depends(require("read")),
    db: AsyncSession = Depends(get_db),
) -> list[dict[str, Any]]:
    """The teams you are a member of, each with its channels (your own connection only)."""
    g = await _channels_graph(db, principal)
    key = f"teams:channels:{principal.workspace_id}:{principal.user.id}"
    return await _kept(key, CHANNELS_FOR, fresh, lambda: _team_rows(g))


async def _team_rows(g: graph.Graph) -> list[dict[str, Any]]:
    try:
        teams = await g.joined_teams()
        # Every team's channels at once (P64), a few at a time so Microsoft does not throttle.
        gate = asyncio.Semaphore(5)

        async def channels_of(team: dict[str, Any]) -> list[dict[str, Any]]:
            async with gate:
                return await g.team_channels(str(team.get("id") or ""))

        lists = await asyncio.gather(*(channels_of(t) for t in teams))
        out = []
        for team, channels in zip(teams, lists, strict=True):
            out.append(
                {
                    "id": team.get("id"),
                    "name": team.get("displayName") or "",
                    "description": team.get("description") or "",
                    "channels": [
                        {
                            "id": c.get("id"),
                            "name": c.get("displayName") or "",
                            "description": c.get("description") or "",
                            "kind": c.get("membershipType") or "standard",
                            "url": c.get("webUrl"),
                        }
                        for c in channels
                    ],
                }
            )
    except MicrosoftError as e:
        raise _channels_fail(e) from e
    return out


@router.get(f"{BASE}/teams/teams/{{team_id}}/channels/{{channel_id}}/messages")
async def teams_channel_messages(
    team_id: str,
    channel_id: str,
    limit: int = Query(default=30, ge=1, le=50),
    principal: Principal = Depends(require("read")),
    db: AsyncSession = Depends(get_db),
) -> list[dict[str, Any]]:
    """A channel's recent posts with their replies, oldest first (newest last). Read only."""
    from ...agents.teams_tools import is_post

    g = await _channels_graph(db, principal)
    try:
        posts = await g.channel_messages(team_id, channel_id, limit)
        for p in posts:
            if "replies" not in p and is_post(p):
                p["replies"] = await g.message_replies(team_id, channel_id, str(p.get("id")))
    except MicrosoftError as e:
        raise _channels_fail(e) from e
    return [
        {
            **_channel_msg(p),
            "replies": [
                _channel_msg(r)
                for r in sorted(
                    p.get("replies") or [], key=lambda r: r.get("createdDateTime") or ""
                )
                if is_post(r)
            ],
        }
        for p in reversed(posts)
        if is_post(p)
    ]


@router.get(f"{BASE}/account/prefs")
async def microsoft_prefs(
    principal: Principal = Depends(require("read")), db: AsyncSession = Depends(get_db)
) -> dict[str, Any]:
    """What the AI does with the person's own Outlook mail (their own; nobody else's)."""
    acct = await access.personal_account_of(db, principal.workspace_id, principal.user.id)
    if acct is None or acct.status == "disconnected":
        raise api_error(status.HTTP_404_NOT_FOUND, "not_connected", "Connect Outlook first.")
    return mail_rules.personal_effective(acct.prefs)


@router.put(f"{BASE}/account/prefs")
async def microsoft_set_prefs(
    body: mail_rules.PersonalPrefs,
    principal: Principal = Depends(require("read")),
    db: AsyncSession = Depends(get_db),
) -> dict[str, Any]:
    acct = await access.personal_account_of(db, principal.workspace_id, principal.user.id)
    if acct is None or acct.status == "disconnected":
        raise api_error(status.HTTP_404_NOT_FOUND, "not_connected", "Connect Outlook first.")
    # P163: the shared mailboxes kept beside the mail rules are not part of this form.
    keep = {k: v for k, v in (acct.prefs or {}).items() if k == "shared_mailboxes"}
    acct.prefs = {**body.model_dump(), **keep}
    await db.commit()
    return mail_rules.personal_effective(acct.prefs)


# ---------------------------------------------------------------- P118: more than one account


class AccountLabelIn(BaseModel):
    label: str = Field(default="", max_length=40)


async def _account_row(
    db: AsyncSession,
    principal: Principal,
    a: Any,
    kind: str | None = None,
    waiting: dict[str, dict[str, Any]] | None = None,
    shared_with: dict[str, int] | None = None,
) -> dict[str, Any]:
    """One of my accounts, and how many other people here connected the same one (shared).
    P122: `kind` is "work" (the main account, or one on a company domain or in the company's
    Microsoft tenant) or "personal" (microsoft/domains.py). P124: a work account that waits for
    approval is `pending` (not connected: nothing reads it), with who was asked. P148a:
    `shared_with` gives the counts of every account at once (`_shared_counts`)."""
    others = 0
    if shared_with is not None:
        others = shared_with.get(a.ms_user_id or "", 0)
    elif a.ms_user_id:
        others = int(
            await db.scalar(
                select(func.count(func.distinct(MicrosoftAccount.user_id))).where(
                    MicrosoftAccount.workspace_id == principal.workspace_id,
                    MicrosoftAccount.ms_user_id == a.ms_user_id,
                    MicrosoftAccount.user_id != principal.user.id,
                    MicrosoftAccount.status != "disconnected",
                )
            )
            or 0
        )
    return {
        "id": a.id,
        "email": a.email,
        "display_name": a.display_name,
        "label": a.label or "",
        "primary": bool(a.is_primary),
        "status": a.status,
        "connected": a.status not in ("disconnected", work_mail.PENDING),
        "pending": a.status == work_mail.PENDING,
        "approval": (waiting or {}).get(a.id) if a.status == work_mail.PENDING else None,
        "last_sync_at": a.last_sync_at,
        "shared_with": others,
        "is_sign_in": a.email.lower() == principal.user.email.lower(),
        "kind": kind or ("work" if a.is_primary else "personal"),
        # P143a: a personal Microsoft account (Outlook.com, Hotmail): mail and calendar, no Teams.
        "consumer": (a.tenant_id or "").lower() == CONSUMER_TENANT,
    }


async def _shared_counts(db: AsyncSession, principal: Any, rows: list[Any]) -> dict[str, int]:
    """P148a: {Microsoft user id: other people here who connected it} for all my accounts in
    one query (it was one query per account)."""
    ids = {a.ms_user_id for a in rows if a.ms_user_id}
    if not ids:
        return {}
    got = await db.execute(
        select(MicrosoftAccount.ms_user_id, func.count(func.distinct(MicrosoftAccount.user_id)))
        .where(
            MicrosoftAccount.workspace_id == principal.workspace_id,
            MicrosoftAccount.ms_user_id.in_(ids),
            MicrosoftAccount.user_id != principal.user.id,
            MicrosoftAccount.status != "disconnected",
        )
        .group_by(MicrosoftAccount.ms_user_id)
    )
    return {str(m): int(n) for m, n in got.all()}


async def _kinds(db: AsyncSession, principal: Any, rows: list[Any]) -> tuple[Any, list[str]]:
    """P122: (kind of one account, the company's domains) for this person's accounts."""
    cfg = await app.load(db, principal.workspace_id)
    company = await domains.company_domains(db, principal.workspace_id, principal.user.email)
    main = next((a for a in rows if a.is_primary), None)
    tenants = domains.work_tenants(main, cfg.app_tenant() if cfg.configured else None)
    return (lambda a: domains.kind_of(a, company, tenants)), company


@router.get(f"{BASE}/accounts")
async def my_accounts(
    principal: Principal = Depends(require("read")), db: AsyncSession = Depends(get_db)
) -> list[dict[str, Any]]:
    """Every Microsoft account I connected, the main one first; never anyone else's."""
    rows = await access.accounts_of(db, principal.workspace_id, principal.user.id)
    kind, _company = await _kinds(db, principal, rows)
    waiting = await work_mail.waiting_for(db, principal.workspace_id, principal.user.id)
    counts = await _shared_counts(db, principal, rows)
    return [await _account_row(db, principal, a, kind(a), waiting, counts) for a in rows]


@router.get(f"{BASE}/my-mailboxes")
async def my_mailboxes(
    principal: Principal = Depends(require("read")), db: AsyncSession = Depends(get_db)
) -> dict[str, Any]:
    """P122: the Microsoft 365 page's Work and Personal tabs in one answer: my own Microsoft
    accounts (each "work" or "personal"), the company's shared mailboxes I may use (the P34
    rules: owner, admins, management and HR; the company's branch managers; the owner of the
    agent assigned to it), the company's domains, and whether personal Microsoft accounts
    (outlook.com, hotmail) can sign in with the office's app at all. P148a: kept per person
    (and role, companies, the office's shared mailboxes), shown at once, refreshed behind."""
    who = _who(principal)
    scope = hashlib.sha256(f"{who.role}|{','.join(sorted(who.branch_ids))}".encode()).hexdigest()[
        :16
    ]
    ver = await _mailboxes_version(principal.workspace_id)
    key = await swr.key(
        principal.workspace_id, principal.user.id, "mailboxes", extra=f"{scope}:{ver}"
    )
    got, _stale = await swr.serve(
        key, _on_own_session(_mailboxes_answer, who), fresh=MAILBOXES_FRESH, keep=KEPT_FOR
    )
    return dict(got)


def _mailboxes_ver_key(workspace_id: str) -> str:
    return f"m365:gen:shared:{workspace_id}"


async def _mailboxes_version(workspace_id: str) -> int:
    try:
        return int(await valkey().get(_mailboxes_ver_key(workspace_id)) or 0)
    except Exception:  # noqa: BLE001 - no Valkey: nothing is kept either
        return 0


async def _mailboxes_changed(workspace_id: str) -> None:
    """A shared mailbox added, changed or removed: everyone's "my mailboxes" is read again."""
    with contextlib.suppress(Exception):
        await valkey().incr(_mailboxes_ver_key(workspace_id))
        await valkey().expire(_mailboxes_ver_key(workspace_id), swr.GEN_FOR)


async def _mailboxes_answer(db: AsyncSession, principal: Any) -> dict[str, Any]:
    cfg = await app.load(db, principal.workspace_id)
    rows = await access.accounts_of(db, principal.workspace_id, principal.user.id)
    kind, company = await _kinds(db, principal, rows)
    waiting = await work_mail.waiting_for(db, principal.workspace_id, principal.user.id)
    counts = await _shared_counts(db, principal, rows)
    shared = (
        list(
            (
                await db.scalars(
                    select(SharedMailbox)
                    .where(
                        access.shared_where(
                            principal.workspace_id,
                            principal.user.id,
                            principal.role,
                            principal.branch_ids,
                        )
                    )
                    .order_by(SharedMailbox.created_at)
                )
            ).all()
        )
        if cfg.configured
        else []
    )
    return {
        "configured": cfg.configured,
        "company_domains": company,
        # Outlook.com / Hotmail sign in only when the app accepts personal accounts ("common").
        "personal_ms_ok": cfg.configured
        and (cfg.tenant == "common" or (cfg.personal_accounts and cfg.multi_tenant)),
        "can_manage": can(principal.role, "channels.manage"),
        "accounts": [await _account_row(db, principal, a, kind(a), waiting, counts) for a in rows],
        "shared": await _mailboxes_out(db, shared),
    }


async def _my_account(db: AsyncSession, principal: Principal, account_id: str) -> Any:
    acct = await access.own_account(db, principal.workspace_id, principal.user.id, account_id)
    if acct is None:
        raise api_error(
            status.HTTP_404_NOT_FOUND, "account_not_found", "That account is not yours here."
        )
    return acct


@router.patch(f"{BASE}/accounts/{{account_id}}")
async def name_account(
    account_id: str,
    body: AccountLabelIn,
    principal: Principal = Depends(require("read")),
    db: AsyncSession = Depends(get_db),
) -> dict[str, Any]:
    """What I call this account ("Personal", "Shared", "Work")."""
    acct = await _my_account(db, principal, account_id)
    acct.label = body.label.strip()
    await db.commit()
    await swr.bump(principal.workspace_id, principal.user.id)  # P148a
    kind, _company = await _kinds(
        db, principal, await access.accounts_of(db, principal.workspace_id, principal.user.id)
    )
    waiting = await work_mail.waiting_for(db, principal.workspace_id, principal.user.id)
    return await _account_row(db, principal, acct, kind(acct), waiting)


@router.delete(f"{BASE}/accounts/{{account_id}}", status_code=status.HTTP_204_NO_CONTENT)
async def remove_account(
    account_id: str,
    principal: Principal = Depends(require("read")),
    db: AsyncSession = Depends(get_db),
) -> Response:
    """Remove an extra account: disconnected (tokens and the mail it synced deleted) and gone.
    The main account is disconnected with DELETE /account instead."""
    acct = await _my_account(db, principal, account_id)
    if acct.is_primary:
        raise api_error(
            status.HTTP_400_BAD_REQUEST,
            "main_account",
            "This is your main Microsoft account. Disconnect it under Connections instead.",
        )
    if acct.status == work_mail.PENDING:  # P124: its request is cancelled with it
        await work_mail.cancel_for_account(db, principal, acct.id)
    if acct.status != "disconnected":
        await sync.disconnect_account(db, acct)  # commits
    await audit.record(
        db,
        principal.workspace_id,
        principal.actor,
        "microsoft.account_removed",
        target=acct.id,
        before={"email": acct.email},
    )
    await db.delete(acct)
    await db.commit()
    await swr.bump(principal.workspace_id, principal.user.id)  # P148a
    return Response(status_code=status.HTTP_204_NO_CONTENT)


@router.delete(f"{BASE}/account", status_code=status.HTTP_204_NO_CONTENT)
async def microsoft_disconnect(
    principal: Principal = Depends(require("read")), db: AsyncSession = Depends(get_db)
) -> Response:
    acct = await access.main_row(db, principal.workspace_id, principal.user.id)
    if acct is not None and acct.status == work_mail.PENDING:  # P124: withdrawn: it goes
        r = await work_mail.pending_request(db, principal.workspace_id, acct.id)
        if r is not None:
            await asks.cancel(db, principal, r)
        else:
            await db.delete(acct)
        await db.commit()
    elif acct is not None and acct.status != "disconnected":
        await sync.disconnect_account(db, acct)
    await swr.bump(principal.workspace_id, principal.user.id)  # P148a
    return Response(status_code=status.HTTP_204_NO_CONTENT)


# ---------------------------------------------------------------- admin consent


@router.get(f"{BASE}/adminconsent/start")
async def adminconsent_start(
    request: Request,
    principal: Principal = Depends(require("channels.manage")),
    db: AsyncSession = Depends(get_db),
) -> dict[str, str]:
    base = _base(request)
    try:
        url = await auth.adminconsent_url(
            db, principal.workspace_id, principal.user.id, principal.session_id, base
        )
    except NotConfigured as e:
        raise api_error(status.HTTP_409_CONFLICT, "not_configured", str(e)) from e
    if await app.remember_base(db, principal.workspace_id, base, principal.actor):
        await db.commit()
    return {"url": url}


def _shared_consent_page(ok: bool, why: str) -> str:
    """P124: what an outside IT admin sees after the shared approval link."""
    if ok:
        title, body = (
            "Approved",
            "Your organisation's people can now connect their Microsoft 365 mail and calendar to "
            "Agentic Office. You can close this page.",
        )
    else:
        title, body = (
            "Not approved",
            f"Microsoft did not record the approval ({html.escape(why[:200]) or 'cancelled'}). "
            "Open the link again and choose Accept.",
        )
    return (
        "<!doctype html><html><head><meta charset='utf-8'>"
        "<meta name='viewport' content='width=device-width,initial-scale=1'>"
        f"<title>{title}</title></head>"
        "<body style='font-family:system-ui,sans-serif;max-width:34rem;margin:15vh auto;"
        "padding:0 1rem;color:#1b2420;background:#f6f8f7'>"
        f"<h1 style='font-size:1.4rem'>{title}</h1>"
        f"<p style='line-height:1.5'>{body}</p></body></html>"
    )


@router.get(f"{BASE}/adminconsent")
async def adminconsent_callback(
    background: BackgroundTasks,
    state: str = Query(default="", max_length=200),
    tenant: str = Query(default="", max_length=253),
    admin_consent: str = Query(default=""),
    error: str = Query(default="", max_length=200),
    error_description: str = Query(default="", max_length=1000),
    principal: Principal | None = Depends(optional_principal),
    db: AsyncSession = Depends(get_db),
) -> RedirectResponse:
    def back(result: str, msg: str = "") -> RedirectResponse:
        q = urllib.parse.urlencode({"ms_admin": result, **({"msg": msg[:200]} if msg else {})})
        return RedirectResponse(f"/channels?{q}", status_code=303)

    if not state:
        # P124: the shared approval link (no state), finished by another company's IT admin who
        # has no sign-in here: a plain page, never the office's sign-in.
        ok = admin_consent.lower() == "true" and not error
        why = (error_description or error).splitlines()[0] if (error_description or error) else ""
        return HTMLResponse(_shared_consent_page(ok, why))
    if error:
        if error == "access_denied":
            return back("error", tr("Admin consent was not given."))
        return back("error", (error_description or error).split("\n")[0])
    if principal is None or not can(principal.role, "channels.manage"):
        return back("error", tr("Sign in as an owner or admin, then grant admin consent again."))
    if admin_consent.lower() != "true":
        return back("error", tr("Admin consent was not given."))
    try:
        tid = await auth.adminconsent_finish(
            db,
            state,
            tenant,
            workspace_id=principal.workspace_id,
            user_id=principal.user.id,
            session_id=principal.session_id,
            actor=principal.actor,
        )
    except MicrosoftError as e:
        return back("error", _say(e))
    waiting = (
        await db.scalars(
            select(SharedMailbox).where(
                SharedMailbox.workspace_id == principal.workspace_id, SharedMailbox.tenant_id == ""
            )
        )
    ).all()
    for mb in waiting:
        mb.tenant_id = tid
    await audit.record(
        db,
        principal.workspace_id,
        principal.actor,
        "integration.admin_consent",
        after={"kind": "microsoft", "tenant": tid},
    )
    await db.commit()
    for mb in waiting:
        await sync.queue_box(mb)
    if waiting:
        background.add_task(sync.kick)
    return back("ok")


# ---------------------------------------------------------------- shared mailboxes


class MailboxIn(BaseModel):
    address: EmailStr
    branch_id: str = Field(min_length=1, max_length=40)
    agent_id: str | None = Field(default=None, max_length=40)
    display_name: str | None = Field(default=None, max_length=200)
    rules: mail_rules.MailRules | None = None


class MailboxPatch(BaseModel):
    display_name: str | None = Field(default=None, max_length=200)
    branch_id: str | None = Field(default=None, min_length=1, max_length=40)
    agent_id: str | None = Field(default=None, max_length=40)  # null unassigns
    rules: mail_rules.MailRules | None = None
    paused: bool | None = None


async def _mailboxes_out(db: AsyncSession, boxes: list[SharedMailbox]) -> list[dict[str, Any]]:
    """P148a: many shared mailboxes' rows in three queries (it was three per mailbox)."""
    if not boxes:
        return []
    branch_ids = {mb.branch_id for mb in boxes if mb.branch_id}
    agent_ids = {mb.agent_id for mb in boxes if mb.agent_id}
    branches = (
        {b.id: b for b in (await db.scalars(select(Branch).where(Branch.id.in_(branch_ids))))}
        if branch_ids
        else {}
    )
    agents = (
        {a.id: a for a in (await db.scalars(select(Agent).where(Agent.id.in_(agent_ids))))}
        if agent_ids
        else {}
    )
    hooks = await sync.webhooks_states(db, boxes)
    return [
        _mailbox_row(mb, branches.get(mb.branch_id), agents.get(mb.agent_id or ""), hooks[mb.id])
        for mb in boxes
    ]


async def _mailbox_out(db: AsyncSession, mb: SharedMailbox) -> dict[str, Any]:
    branch = await db.get(Branch, mb.branch_id)
    agent = await db.get(Agent, mb.agent_id) if mb.agent_id else None
    return _mailbox_row(mb, branch, agent, await sync.webhooks_state(db, mb))


def _mailbox_row(mb: SharedMailbox, branch: Any, agent: Any, webhooks: str) -> dict[str, Any]:
    return {
        "id": mb.id,
        "address": mb.address,
        "display_name": mb.display_name or mb.address,
        "branch_id": mb.branch_id,
        "branch_name": branch.name if branch else None,
        "agent_id": mb.agent_id,
        "agent_name": agent.name if agent else None,
        "rules": mail_rules.effective(mb.rules),
        "status": mb.status,
        "last_sync_at": mb.last_sync_at,
        "webhooks": webhooks,
        "last_error": render(mb.last_error) if mb.last_error else None,
    }


async def _branch(db: AsyncSession, principal: Principal, branch_id: str) -> Branch:
    b = await db.get(Branch, branch_id)
    if b is None or b.workspace_id != principal.workspace_id:
        raise api_error(status.HTTP_404_NOT_FOUND, "branch_not_found", "That company is not here.")
    return b


async def _team_agent(
    db: AsyncSession, principal: Principal, agent_id: str, branch_id: str
) -> Agent:
    a = await db.get(Agent, agent_id)
    if (
        a is None
        or a.workspace_id != principal.workspace_id
        or a.private
        or access.personal_ai(a)  # P51: a twin/assistant never runs a shared mailbox
        or a.status == "retired"
        or a.branch_id != branch_id
    ):
        raise api_error(
            status.HTTP_422_UNPROCESSABLE_CONTENT,
            "bad_agent",
            "Pick a team agent of that company (not a personal assistant or AI twin).",
        )
    return a


async def _mailbox(db: AsyncSession, principal: Principal, mailbox_id: str) -> SharedMailbox:
    mb = await db.get(SharedMailbox, mailbox_id)
    if mb is None or mb.workspace_id != principal.workspace_id:
        raise api_error(status.HTTP_404_NOT_FOUND, "mailbox_not_found", "That mailbox is not here.")
    return mb


@router.get(f"{BASE}/mailboxes")
async def list_mailboxes(
    principal: Principal = Depends(require("channels.manage")),
    db: AsyncSession = Depends(get_db),
) -> list[dict[str, Any]]:
    rows = (
        await db.scalars(
            select(SharedMailbox)
            .where(SharedMailbox.workspace_id == principal.workspace_id)
            .order_by(SharedMailbox.created_at)
        )
    ).all()
    return await _mailboxes_out(db, list(rows))


@router.post(f"{BASE}/mailboxes", status_code=status.HTTP_201_CREATED)
async def add_mailbox(
    body: MailboxIn,
    request: Request,
    background: BackgroundTasks,
    principal: Principal = Depends(require("channels.manage")),
    db: AsyncSession = Depends(get_db),
) -> dict[str, Any]:
    cfg = await app.load(db, principal.workspace_id)
    if not cfg.configured:
        raise api_error(
            status.HTTP_409_CONFLICT,
            "not_configured",
            "Microsoft 365 is not set up yet (Channels > Microsoft 365).",
        )
    tenant = cfg.app_tenant()
    if not tenant:
        raise api_error(
            status.HTTP_409_CONFLICT,
            "no_tenant",
            "Grant admin consent first (Channels > Microsoft 365) so the app knows your tenant.",
        )
    address = str(body.address).strip().lower()
    taken = await db.scalar(
        select(SharedMailbox.id).where(
            SharedMailbox.workspace_id == principal.workspace_id, SharedMailbox.address == address
        )
    )
    if taken:
        raise api_error(
            status.HTTP_409_CONFLICT, "mailbox_exists", "That mailbox is already connected."
        )
    await _branch(db, principal, body.branch_id)
    if body.agent_id:
        await _team_agent(db, principal, body.agent_id, body.branch_id)
    mb = SharedMailbox(
        workspace_id=principal.workspace_id,
        address=address,
        display_name=(body.display_name or "").strip()[:200],
        tenant_id=tenant,
        branch_id=body.branch_id,
        agent_id=body.agent_id or None,
        rules=(body.rules or mail_rules.MailRules()).model_dump(),
        status="active",
        created_by=principal.actor,
    )
    db.add(mb)
    await db.flush()
    await audit.record(
        db,
        principal.workspace_id,
        principal.actor,
        "mailbox.created",
        target=mb.id,
        after={"address": address, "branch_id": mb.branch_id, "agent_id": mb.agent_id},
    )
    await app.remember_base(db, principal.workspace_id, _base(request), principal.actor)
    await db.commit()
    await _mailboxes_changed(principal.workspace_id)
    await sync.queue_box(mb)
    background.add_task(sync.kick)
    return await _mailbox_out(db, mb)


@router.patch(f"{BASE}/mailboxes/{{mailbox_id}}")
async def change_mailbox(
    mailbox_id: str,
    body: MailboxPatch,
    background: BackgroundTasks,
    principal: Principal = Depends(require("channels.manage")),
    db: AsyncSession = Depends(get_db),
) -> dict[str, Any]:
    mb = await _mailbox(db, principal, mailbox_id)
    before = {"branch_id": mb.branch_id, "agent_id": mb.agent_id, "status": mb.status}
    sent = body.model_fields_set
    if body.display_name is not None:
        mb.display_name = body.display_name.strip()[:200]
    if body.branch_id is not None and body.branch_id != mb.branch_id:
        await _branch(db, principal, body.branch_id)
        mb.branch_id = body.branch_id
        if "agent_id" not in sent and mb.agent_id:
            mb.agent_id = None  # its agent belongs to the old company
    if "agent_id" in sent:
        if body.agent_id:
            await _team_agent(db, principal, body.agent_id, mb.branch_id)
        mb.agent_id = body.agent_id or None
    if body.rules is not None:
        mb.rules = body.rules.model_dump()
    resume = False
    if body.paused is True and mb.status != "paused":
        mb.status = "paused"
    elif body.paused is False and mb.status == "paused":
        mb.status, mb.last_error, resume = "active", None, True
    await audit.record(
        db,
        principal.workspace_id,
        principal.actor,
        "mailbox.updated",
        target=mb.id,
        before=before,
        after={"branch_id": mb.branch_id, "agent_id": mb.agent_id, "status": mb.status},
    )
    await db.commit()
    await _mailboxes_changed(principal.workspace_id)
    if mb.status == "paused":
        await sync.drop_subscriptions(db, mb)
    elif resume:
        await sync.queue_box(mb)
        background.add_task(sync.kick)
    return await _mailbox_out(db, mb)


@router.delete(f"{BASE}/mailboxes/{{mailbox_id}}", status_code=status.HTTP_204_NO_CONTENT)
async def remove_mailbox(
    mailbox_id: str,
    principal: Principal = Depends(require("channels.manage")),
    db: AsyncSession = Depends(get_db),
) -> Response:
    mb = await _mailbox(db, principal, mailbox_id)
    await audit.record(
        db,
        principal.workspace_id,
        principal.actor,
        "mailbox.deleted",
        target=mb.id,
        before={"address": mb.address},
    )
    await sync.delete_mailbox(db, mb)  # commits (the audit row too)
    await _mailboxes_changed(principal.workspace_id)
    return Response(status_code=status.HTTP_204_NO_CONTENT)


@router.post(f"{BASE}/mailboxes/{{mailbox_id}}/test")
async def test_mailbox(
    mailbox_id: str,
    principal: Principal = Depends(require("channels.manage")),
    db: AsyncSession = Depends(get_db),
) -> dict[str, Any]:
    """Read the inbox's id with the app's own token: proves Exchange lets the app in."""
    mb = await _mailbox(db, principal, mailbox_id)
    try:
        g = await graph.for_mailbox(db, mb)
        await g.inbox_probe()
    except Forbidden:
        mb.status, mb.last_error = "error", sync.rbac_message()
        await db.commit()
        return {"ok": False, "message": render(sync.rbac_message())}
    except NotFound:
        return {"ok": False, "message": tr("Microsoft has no mailbox at that address.")}
    except MicrosoftError as e:
        return {"ok": False, "message": _say(e)}
    if mb.status == "error":
        mb.status, mb.last_error = "active", None
        await db.commit()
    return {"ok": True, "message": tr("Microsoft let the app read this mailbox.")}


# ---------------------------------------------------------------- mail activity


def _item_out(item: MailItem, label: str) -> dict[str, Any]:
    return {
        "id": item.id,
        "mailbox_label": label,
        "received_at": item.received_at,
        "from_name": item.from_name,
        "from_address": item.from_address,
        "subject": item.subject,
        "category": item.category,
        "status": item.status,
        "actions": [
            {k: v for k, v in a.items() if k != "attachment_id"} for a in item.actions or []
        ],
        "task_id": item.task_id,
        "has_attachments": item.has_attachments,
        # P34 mail features: what the AI understood.
        "summary": item.summary,
        "needs_person": item.needs_person,
        "due_at": item.due_at,
        "answered_at": item.answered_at,
        "followed_up_at": item.followed_up_at,
    }


@router.get("/api/mail/activity")
async def mail_activity(
    mailbox: str = Query(default="personal", max_length=40),
    limit: int = Query(default=50, ge=1, le=200),
    principal: Principal = Depends(require("read")),
    db: AsyncSession = Depends(get_db),
) -> list[dict[str, Any]]:
    """Recent mail of one mailbox: "personal" (always the caller's own) or a shared
    mailbox id the caller may see (404 otherwise)."""
    if mailbox == "personal":
        acct = await access.personal_account_of(db, principal.workspace_id, principal.user.id)
        if acct is None:
            return []
        box_id, label = acct.id, acct.email or acct.display_name
    else:
        mb = await db.get(SharedMailbox, mailbox)
        if not await access.sees_shared(
            db,
            mb,
            workspace_id=principal.workspace_id,
            user_id=principal.user.id,
            role=principal.role,
            branch_id=principal.branch_ids,
        ):
            raise api_error(
                status.HTTP_404_NOT_FOUND, "mailbox_not_found", "That mailbox is not here."
            )
        assert mb is not None
        box_id, label = mb.id, mb.display_name or mb.address
    rows = (
        await db.scalars(
            select(MailItem)
            .where(MailItem.workspace_id == principal.workspace_id, MailItem.mailbox_ref == box_id)
            .order_by(MailItem.received_at.desc().nulls_last(), MailItem.id.desc())
            .limit(limit)
        )
    ).all()
    return [_item_out(i, label) for i in rows]


# ---------------------------------------------------------------- the Graph webhook


@router.post(app.NOTIFY_PATH)
async def microsoft_notify(
    request: Request,
    background: BackgroundTasks,
    validation_token: str | None = Query(default=None, alias="validationToken", max_length=2048),
) -> Response:
    """Graph's change and lifecycle notifications. Answers fast and never calls Graph here:
    the worker does the delta fetch."""
    if validation_token is not None:  # the subscription handshake: echo it, as text/plain
        return PlainTextResponse(validation_token, status_code=200)
    raw = await request.body()
    if len(raw) > MAX_NOTIFY_BYTES:
        return Response(status_code=status.HTTP_413_CONTENT_TOO_LARGE)
    try:
        payload = json.loads(raw or b"{}")
    except ValueError:
        return Response(status_code=status.HTTP_400_BAD_REQUEST)
    async with SessionLocal() as db:
        accepted, rejected = await sync.accept_notifications(db, payload)
    if rejected and not accepted:
        return Response(status_code=status.HTTP_403_FORBIDDEN)
    if accepted:
        background.add_task(sync.kick)
    return Response(status_code=status.HTTP_202_ACCEPTED)

"""Microsoft sign-in: a person's own mailbox (delegated), shared mailboxes (app-only), and
the admin-consent step.

Delegated (personal Outlook): OAuth 2.0 authorization code with PKCE against
login.microsoftonline.com/{tenant}/oauth2/v2.0/authorize|token. The state is bound to the
person who started it AND a hash of their sign-in session (the P29 Gmail fix): the callback
only finishes in that same browser session, so nobody can make a colleague's click connect
the wrong mailbox. Refresh tokens rotate: every refresh stores the new one. When Microsoft
refuses a refresh token (invalid_grant, interaction_required...) the account is marked
`reconnect_needed` and `ReconnectNeeded` is raised; syncing skips it until they reconnect.

App-only (shared mailboxes): client credentials for one specific tenant, scope
https://graph.microsoft.com/.default. With a multi-tenant app ("organizations") the tenant
comes from the admin-consent step, whose state is bound the same way.

Valkey keys: msauth:{state}, msadm:{state} (10 min), mstok:{account id} (access token, a
little shorter than its life), msapp:{workspace}:{tenant} (app token).
"""

import base64
import hashlib
import hmac
import json
import secrets
import urllib.parse
from datetime import UTC, datetime
from typing import Any

from sqlalchemy import delete, func, select
from sqlalchemy.ext.asyncio import AsyncSession

from ..core import crypto
from ..core.valkey import valkey
from ..i18n import Msg
from ..models import MailItem, MailSubscription, Membership, MicrosoftAccount
from . import app, http
from .errors import MicrosoftError, NotConfigured, ReconnectNeeded

STATE_TTL = 600
MAX_EXTRA_ACCOUNTS = 5  # P118: extra accounts beside the main one
# Token errors that mean "this person has to sign in again", not "try later".
RECONNECT_ERRORS = frozenset(
    {"invalid_grant", "interaction_required", "consent_required", "login_required"}
)


def _sid(session_id: str) -> str:
    """The sign-in session that started a flow, hashed again for the state (P29)."""
    return hashlib.sha256(f"msauth:{session_id}".encode()).hexdigest()


def _bound(st: dict[str, Any], workspace_id: str, user_id: str, session_id: str) -> bool:
    return (
        st.get("ws") == workspace_id
        and st.get("user") == user_id
        and hmac.compare_digest(str(st.get("sid") or ""), _sid(session_id))
    )


def _claims(id_token: str) -> dict[str, Any]:
    """The id token's claims. It came straight from Microsoft's token endpoint over TLS
    (not through the browser), so its signature is not checked here."""
    try:
        part = id_token.split(".")[1]
        return json.loads(base64.urlsafe_b64decode(part + "=" * (-len(part) % 4)))
    except (IndexError, ValueError):
        return {}


def _why(tok: dict[str, Any], status: int) -> str:
    desc = str(tok.get("error_description") or "").split("\r\n")[0].split("\n")[0]
    return (desc or str(tok.get("error") or status))[:240]


async def _token_call(tenant: str, data: dict[str, str]) -> tuple[int, dict[str, Any]]:
    async with http.client() as c:
        r = await c.post(f"{app.LOGIN}/{tenant}/oauth2/v2.0/token", data=data)
    try:
        return r.status_code, (r.json() if r.content else {})
    except ValueError:
        return r.status_code, {}


async def _configured(db: AsyncSession, workspace_id: str) -> app.AppConfig:
    cfg = await app.load(db, workspace_id)
    if not cfg.configured:
        raise NotConfigured(Msg("Microsoft 365 is not set up yet (Channels > Microsoft 365)."))
    return cfg


# ---------------------------------------------------------------- a person's own mailbox


async def scopes_for(
    db: AsyncSession,
    cfg: app.AppConfig,
    workspace_id: str,
    user_id: str | None,
    files: bool,
    chats: bool = False,
    copilot: bool = False,
    shared: bool = False,
) -> str:
    """P80: what a person's sign-in asks for: the office's scopes, plus file reading when they
    asked for it now (`files`) or granted it before (so it is never lost on a later sign-in).
    P102: the same for starting new Teams chats (`chats`, app.CHAT_CREATE). P147: and for
    Microsoft 365 Copilot (`copilot`, app.COPILOT_SCOPES)."""
    if (not files or not chats or not copilot or not shared) and user_id:
        acct = await db.scalar(
            select(MicrosoftAccount).where(
                MicrosoftAccount.workspace_id == workspace_id,
                MicrosoftAccount.user_id == user_id,
                MicrosoftAccount.is_primary.is_(True),
            )
        )
        granted = acct.scopes if acct is not None else ""
        files = files or has_scope(granted, app.FILES_SCOPES[0])
        chats = chats or has_scope(granted, app.CHAT_CREATE)
        copilot = copilot or copilot_granted(granted)
        shared = shared or has_scope(granted, app.SHARED_MAIL_SCOPES[0])
    scope = app.with_files(cfg.scopes) if files else cfg.scopes
    scope = app.with_new_chats(scope) if chats else scope
    scope = app.with_shared_mail(scope) if shared else scope  # P163
    if cfg.multi_tenant and not await _in_consented_tenant(db, cfg, workspace_id, user_id):
        scope = app.without(scope, app.ADMIN_ONLY_SCOPES)
    # P147: added after the admin-only ones are taken out: Copilot needs an admin's consent in
    # the person's organisation anyway, and the person asked for it themselves.
    return app.with_copilot(scope) if copilot else scope


def copilot_granted(granted: str) -> bool:
    """P147: this connection was given every scope the Copilot Chat and Retrieval APIs need."""
    return all(has_scope(granted, s) for s in app.COPILOT_SCOPES)


async def _in_consented_tenant(
    db: AsyncSession, cfg: app.AppConfig, workspace_id: str, user_id: str | None
) -> bool:
    """P124: whether this person's Microsoft 365 organisation is the one whose admin approved
    the office's permissions (cfg.admin_tenant). Known from their own sign-in (their
    membership's tenant), else from colleagues on the same email domain who signed in from it.
    Someone of another organisation is never asked for the admin-only permissions, so their
    sign-in does not stop at "Need admin approval" over them."""
    tenant = (cfg.admin_tenant or "").lower()
    if not tenant or not user_id:
        return False
    from ..models import User

    m = await db.get(Membership, (workspace_id, user_id))
    if m is not None and m.ms_tenant_id:
        return m.ms_tenant_id.lower() == tenant
    user = await db.get(User, user_id)
    domain = (
        user.email.rsplit("@", 1)[-1] if user is not None and "@" in user.email else ""
    ).lower()
    if not domain:
        return False
    same = await db.scalar(
        select(func.count())
        .select_from(Membership)
        .join(User, User.id == Membership.user_id)
        .where(
            Membership.workspace_id == workspace_id,
            func.lower(Membership.ms_tenant_id) == tenant,
            func.lower(User.email).like(f"%@{domain}"),
        )
    )
    return bool(same)


async def auth_url(
    db: AsyncSession,
    workspace_id: str,
    user_id: str,
    session_id: str,
    base: str,
    *,
    with_files: bool = False,
    with_new_chats: bool = False,
    with_copilot: bool = False,
    another: bool = False,
    personal: bool = False,
    with_shared_mail: bool = False,
    account: MicrosoftAccount | None = None,
    onedrive_personal: bool = False,
) -> str:
    """Microsoft's sign-in page for this person. P118: `another` connects an extra account
    (personal or shared) beside their main one. `base` is the public address the callback
    returns to; it is remembered in the state so the token call uses the same one. P80:
    `with_files` also asks to read their SharePoint / OneDrive files (the Library). P102:
    `with_new_chats` also asks to start new Teams chats (the Teams tab). P147: `with_copilot`
    also asks for what Microsoft 365 Copilot needs (the Microsoft 365 page's "Allow Microsoft
    365 Copilot"): only for the person's own work account, never an extra or personal one.
    P171: `onedrive_personal` asks a personal Microsoft account (`account`, their main one or an
    extra one; None: a new one beside the main one) to read its OneDrive files as well."""
    cfg = await _configured(db, workspace_id)
    open_to_personal = cfg.personal_accounts and cfg.multi_tenant
    if onedrive_personal:
        return await _personal_files_url(
            cfg, workspace_id, user_id, session_id, base, account, open_to_personal
        )
    # P168 (Fitri, 2 Dec 2026: "others cannot add a shared mailbox ... Copilot with a personal
    # email should be able to connect"): "Allow shared mailboxes" and "Allow Copilot" sign in
    # again THE account they are for: the main one, or an extra work account (people whose
    # main account is personal connect their work account as an extra one).
    from .domains import CONSUMER_TENANT

    if account is not None and (with_copilot or with_shared_mail):
        if (account.tenant_id or "").lower() == CONSUMER_TENANT:
            raise MicrosoftError(
                Msg(
                    "Shared mailboxes and Microsoft 365 Copilot need a work account. Add your work "
                    "account first (Add another Microsoft account), then allow them on it."
                )
            )
        if not account.is_primary:
            scope = app.EXTRA_SCOPES
            if with_shared_mail or has_scope(account.scopes or "", app.SHARED_MAIL_SCOPES[0]):
                scope = app.with_shared_mail(scope)
            if with_copilot or copilot_granted(account.scopes or ""):
                scope = app.with_copilot(scope)
            if has_scope(account.scopes or "", app.FILES_SCOPES[0]):
                scope = app.with_files(scope)
            return await _authorize(
                cfg,
                workspace_id,
                user_id,
                session_id,
                base,
                scope=scope,
                authority=account.tenant_id or cfg.tenant,
                flags={
                    "copilot": with_copilot,
                    "shared_mail": with_shared_mail,
                    "another": True,
                },
                login_hint=account.email,
            )
    # P179c: a work main account named for Copilot is never refused as personal.
    work_main = account is not None and account.is_primary
    if (
        with_copilot
        and not work_main
        and (another or personal or await _personal_main(db, workspace_id, user_id))
    ):
        raise MicrosoftError(
            Msg(
                "Microsoft 365 Copilot works only with a work or school account, and the "
                "Microsoft account connected here is a personal one (Outlook.com, Hotmail). Add "
                "your work account with Add another Microsoft account, then press Allow Copilot "
                "on it. Your AI keeps using the office's AI engines meanwhile."
            )
        )
    if personal and not open_to_personal:
        raise MicrosoftError(
            Msg(
                "Personal Microsoft accounts are switched off here. An owner turns them on in "
                "Settings, Microsoft 365."
            )
        )
    if another:
        # P124: an extra account asks for mail and calendar only, through "common" when the
        # owner allowed personal Microsoft accounts (and the app is multi-tenant).
        scope = app.EXTRA_SCOPES
        authority = app.COMMON if open_to_personal else cfg.tenant
    elif (
        open_to_personal
        and not work_main
        and (personal or await _personal_main(db, workspace_id, user_id))
    ):
        # P142 (Fitri, 27 Nov 2026: "people who sign in with a personal account, because their
        # work account is sometimes shared, could not connect Outlook.com on the Microsoft 365
        # page"): the company's own sign-in page refuses a personal Microsoft account, so their
        # main account signs in through "common" with what a personal account can give (mail
        # and calendar; Teams and SharePoint are work-only). Chosen on the page, or by itself
        # when their sign-in email is a personal address or their account already is one.
        scope = app.EXTRA_SCOPES
        if with_files:  # P171: a personal account reads its own OneDrive (never SharePoint)
            scope = app.with_scopes(scope, PERSONAL_FILES_SCOPES)
        authority = app.COMMON
    else:
        scope = await scopes_for(
            db,
            cfg,
            workspace_id,
            user_id,
            with_files,
            with_new_chats,
            with_copilot,
            with_shared_mail,
        )
        authority = cfg.tenant
    return await _authorize(
        cfg,
        workspace_id,
        user_id,
        session_id,
        base,
        scope=scope,
        authority=authority,
        flags={
            "files": with_files,
            "chats": with_new_chats,
            "copilot": with_copilot,
            "shared_mail": with_shared_mail,
            "another": another,
        },
        login_hint=account.email if account is not None else "",
    )


# P171: what a personal Microsoft account (Outlook.com, Hotmail, Live) may give for the Library:
# reading its OneDrive files. Sites.Read.All is SharePoint's, which personal accounts do not have.
PERSONAL_FILES_SCOPES = (app.FILES_SCOPES[0],)


async def _personal_files_url(
    cfg: Any,
    workspace_id: str,
    user_id: str,
    session_id: str,
    base: str,
    account: MicrosoftAccount | None,
    open_to_personal: bool,
) -> str:
    """P171 (Fitri, 2 Dec 2026: "make it so they can link files/folders from OneDrive"): a
    personal OneDrive (onedrive.live.com, 1drv.ms) opens only with a personal Microsoft account.
    Signs in again the one they have (`account`) asking to read its files too, or, with none
    yet, a new one beside their main account (through "common", which takes personal
    accounts only when the owner allowed them)."""
    if account is None and not open_to_personal:
        raise MicrosoftError(
            Msg(
                "Personal OneDrive needs a personal Microsoft account, and personal Microsoft "
                "accounts are switched off here. An owner turns them on in Settings, Microsoft "
                "365. Or share the folder to your work account and link it from there."
            )
        )
    return await _authorize(
        cfg,
        workspace_id,
        user_id,
        session_id,
        base,
        scope=app.with_scopes(app.EXTRA_SCOPES, PERSONAL_FILES_SCOPES),
        authority=app.COMMON,
        flags={"files": True, "another": account is None or not account.is_primary},
        login_hint=account.email if account is not None else "",
    )


async def _authorize(
    cfg: Any,
    workspace_id: str,
    user_id: str,
    session_id: str,
    base: str,
    *,
    scope: str,
    authority: str,
    flags: dict[str, bool],
    login_hint: str = "",
) -> str:
    """Microsoft's sign-in address, with the state the callback reads back."""
    state = secrets.token_urlsafe(24)
    verifier = secrets.token_urlsafe(48)
    challenge = (
        base64.urlsafe_b64encode(hashlib.sha256(verifier.encode()).digest()).rstrip(b"=").decode()
    )
    redirect = app.redirect_uri(base)
    await valkey().set(
        f"msauth:{state}",
        json.dumps(
            {
                "ws": workspace_id,
                "user": user_id,
                "sid": _sid(session_id),
                "verifier": verifier,
                "redirect": redirect,
                "scope": scope,
                "files": bool(flags.get("files")),
                "chats": bool(flags.get("chats")),
                "copilot": bool(flags.get("copilot")),
                "shared_mail": bool(flags.get("shared_mail")),
                "another": bool(flags.get("another")),
                "authority": authority,
            }
        ),
        ex=STATE_TTL,
    )
    q = {
        "client_id": cfg.client_id,
        "response_type": "code",
        "redirect_uri": redirect,
        "response_mode": "query",
        "scope": scope,
        "state": state,
        "code_challenge": challenge,
        "code_challenge_method": "S256",
        "prompt": "select_account",
    }
    if login_hint:  # P168: the account being given more permissions, chosen already
        q["login_hint"] = login_hint
    return f"{app.LOGIN}/{authority}/oauth2/v2.0/authorize?{urllib.parse.urlencode(q)}"


async def _personal_main(db: AsyncSession, workspace_id: str, user_id: str) -> bool:
    """P142: this person's Microsoft side is personal: their main account already is one, or
    (no main account known yet) their sign-in email is a personal Microsoft address
    (outlook.com and the like).

    P179c (live, 8 Dec 2026: 47 people sign in to the office with an Outlook.com address while
    their main Microsoft account is a work one in the company's tenant): the account's own
    tenant decides first. Reading the sign-in email first refused their "Allow Copilot" with
    "personal Microsoft accounts cannot use it" and sent their reconnects through the
    personal-account page with mail and calendar only."""
    from ..models import User
    from .domains import CONSUMER_TENANT
    from .signin import CONSUMER_DOMAINS

    tid = await db.scalar(
        select(MicrosoftAccount.tenant_id).where(
            MicrosoftAccount.workspace_id == workspace_id,
            MicrosoftAccount.user_id == user_id,
            MicrosoftAccount.is_primary.is_(True),
        )
    )
    if (tid or "").strip():
        return tid.strip().lower() == CONSUMER_TENANT
    user = await db.get(User, user_id)
    email = (user.email if user else "").strip().lower()
    return "@" in email and email.rsplit("@", 1)[-1] in CONSUMER_DOMAINS


async def _started(state: str, key: str) -> bool:
    raw = await valkey().get(f"msauth:{state}") if state else None
    try:
        return bool(raw and json.loads(raw).get(key))
    except ValueError:
        return False


async def started_with_files(state: str) -> bool:
    """P80: was this connect started by the Library's "allow SharePoint" (with_files)?"""
    return await _started(state, "files")


async def started_another(state: str) -> bool:
    """P118: was this connect "Add another Microsoft account"?"""
    return await _started(state, "another")


async def started_with_new_chats(state: str) -> bool:
    """P102: was this connect started by the Teams tab's "Allow new Teams chats"?"""
    return await _started(state, "chats")


async def started_with_shared_mail(state: str) -> bool:
    """P163: was this connect started by "Allow shared mailboxes"?"""
    return await _started(state, "shared_mail")


async def started_with_copilot(state: str) -> bool:
    """P147: was this connect started by "Allow Microsoft 365 Copilot"?"""
    return await _started(state, "copilot")


async def drop_state(state: str) -> None:
    if state:
        await valkey().delete(f"msauth:{state}")


async def finish(
    db: AsyncSession,
    state: str,
    code: str,
    *,
    workspace_id: str,
    user_id: str,
    session_id: str,
    hold: bool = False,
    hold_main: bool = False,
) -> MicrosoftAccount:
    """The callback: trade the code for tokens and remember the mailbox (one per person).
    Only in the browser session that started it (P29). `hold` (P124): a new extra account
    starts pending (the caller decides whether it waits for approval); `hold_main`: so does
    a main account that is not the person's own identity (`own_identity`)."""
    raw = await valkey().getdel(f"msauth:{state}") if state else None
    if not raw:
        raise MicrosoftError(
            Msg("That Microsoft sign-in link expired. Start again from the dashboard.")
        )
    st = json.loads(raw)
    if not _bound(st, workspace_id, user_id, session_id):
        raise MicrosoftError(
            Msg(
                "This Microsoft sign-in was started by someone else or in another browser. "
                "Start again from your own page."
            )
        )
    cfg = await _configured(db, workspace_id)
    status, tok = await _token_call(
        st.get("authority") or cfg.tenant,  # P124: the authority the sign-in used
        {
            "client_id": cfg.client_id,
            "client_secret": cfg.client_secret,
            "grant_type": "authorization_code",
            "code": code,
            "redirect_uri": st["redirect"],
            "code_verifier": st["verifier"],
            "scope": st.get("scope") or cfg.scopes,
        },
    )
    if status >= 400 or not tok.get("access_token"):
        raise MicrosoftError(Msg("Microsoft refused the sign-in: {why}", why=_why(tok, status)))
    if not tok.get("refresh_token"):
        raise MicrosoftError(
            Msg("Microsoft gave no refresh token. Connect again and accept all the permissions.")
        )
    if not has_scope(str(tok.get("scope") or ""), "Mail.ReadWrite"):
        raise MicrosoftError(
            Msg("Mail access was not granted. Accept the mail permissions on Microsoft's screen.")
        )
    return await store(
        db,
        workspace_id,
        user_id,
        tok,
        await profile_of(tok),
        another=bool(st.get("another")),
        hold=hold,
        hold_main=hold_main,
    )


async def profile_of(tok: dict[str, Any]) -> dict[str, Any]:
    """The signed-in person's /me (id, mail, userPrincipalName, displayName), or {}."""
    from .graph import Graph

    async def fixed(_force: bool = False) -> str:
        return tok["access_token"]

    try:
        return await Graph(fixed, "/me").me()
    except MicrosoftError:
        return {}


async def store(
    db: AsyncSession,
    workspace_id: str,
    user_id: str,
    tok: dict[str, Any],
    profile: dict[str, Any],
    *,
    another: bool = False,
    hold: bool = False,
    hold_main: bool = False,
) -> MicrosoftAccount:
    """Keep this person's connection: its refresh token, encrypted. Commits. P118: their main
    account, or with `another` an extra one beside it (the same Microsoft account connected
    again updates its own row either way). P124: with `hold`, a NEW extra account starts
    'pending' (unused until approved, org/work_mail.py); one that waits keeps waiting. With
    `hold_main`, the main account is 'pending' too unless it is the person's own identity
    (`own_identity`); a pending main account is never linked to Prima."""
    granted = str(tok.get("scope") or "")
    claims = _claims(str(tok.get("id_token") or ""))
    oid = str(profile.get("id") or claims.get("oid") or "")[:80]
    mine = select(MicrosoftAccount).where(
        MicrosoftAccount.workspace_id == workspace_id, MicrosoftAccount.user_id == user_id
    )
    acct = await db.scalar(mine.where(MicrosoftAccount.ms_user_id == oid)) if oid else None
    fresh = False
    if acct is None and another:
        extra = await db.scalar(
            select(func.count())
            .select_from(MicrosoftAccount)
            .where(
                MicrosoftAccount.workspace_id == workspace_id,
                MicrosoftAccount.user_id == user_id,
                MicrosoftAccount.is_primary.is_(False),
            )
        )
        if int(extra or 0) >= MAX_EXTRA_ACCOUNTS:
            raise MicrosoftError(
                Msg(
                    "You already connected {n} more Microsoft accounts. Remove one on the "
                    "Microsoft 365 page first.",
                    n=MAX_EXTRA_ACCOUNTS,
                )
            )
        acct = MicrosoftAccount(workspace_id=workspace_id, user_id=user_id, is_primary=False)
        db.add(acct)
        await db.flush()
        fresh = True
    if acct is None:
        acct = await db.scalar(mine.where(MicrosoftAccount.is_primary.is_(True)))
    if acct is None:
        acct = MicrosoftAccount(workspace_id=workspace_id, user_id=user_id)
        db.add(acct)
        await db.flush()
    email = profile.get("mail") or profile.get("userPrincipalName") or claims.get("email")
    email = email or claims.get("preferred_username") or ""
    changed_mailbox = bool(acct.ms_user_id) and acct.ms_user_id != (
        profile.get("id") or claims.get("oid") or ""
    )
    acct.ms_user_id = str(profile.get("id") or claims.get("oid") or "")[:80]
    acct.tenant_id = str(claims.get("tid") or "")[:80]
    acct.email = str(email).lower()[:254]
    acct.display_name = str(profile.get("displayName") or claims.get("name") or "")[:200]
    had_files = has_scope(acct.scopes or "", app.FILES_SCOPES[0])
    if had_files and not changed_mailbox and not has_scope(granted, app.FILES_SCOPES[0]):
        # P80: a sign-in that did not ask for file reading (no email to know them by) does not
        # take back what this person granted for the Library; the next refresh asks for it,
        # and drops it if it was withdrawn (access_token).
        granted = app.with_files(granted)
    had_chats = has_scope(acct.scopes or "", app.CHAT_CREATE)
    if had_chats and not changed_mailbox and not has_scope(granted, app.CHAT_CREATE):
        granted = app.with_new_chats(granted)  # P102: the same for new Teams chats
    had_shared = has_scope(acct.scopes or "", app.SHARED_MAIL_SCOPES[0])
    if had_shared and not changed_mailbox and not has_scope(granted, app.SHARED_MAIL_SCOPES[0]):
        granted = app.with_shared_mail(granted)  # P163: the same for shared mailboxes
    had_copilot = copilot_granted(acct.scopes or "")
    if had_copilot and not changed_mailbox and not copilot_granted(granted):
        granted = app.with_copilot(granted)  # P147: the same for Microsoft 365 Copilot
    acct.scopes = granted
    acct.token_enc = crypto.encrypt(tok["refresh_token"], acct.aad)
    member = await db.get(Membership, (workspace_id, user_id))
    if acct.is_primary:
        waits = hold_main and not await own_identity(db, member, acct)
    else:
        waits = acct.status == "pending" or (fresh and hold)
    acct.status, acct.last_error = ("pending" if waits else "connected"), None
    if changed_mailbox:
        # Another Microsoft account than before: nothing of the old mailbox stays, and its
        # sync starts afresh. (Its old subscription cannot be deleted with this account's
        # token; it lapses at Microsoft and its notifications are ignored here.)
        await db.execute(delete(MailItem).where(MailItem.account_id == acct.id))
        await db.execute(delete(MailSubscription).where(MailSubscription.account_id == acct.id))
        acct.delta_link = None
        acct.last_sync_at = None
    if acct.status != "pending":  # P124: a waiting main account is never linked
        await link_member(
            db,
            member,
            acct,
            [str(profile.get(k) or "").strip().lower() for k in ("mail", "userPrincipalName")],
        )
    await db.commit()
    if acct.status != "pending":  # P124: a waiting account's token is not used
        await _cache(acct.id, tok)
    return acct


async def link_member(
    db: AsyncSession, member: Membership | None, acct: MicrosoftAccount, emails: list[str]
) -> None:
    """P66: the same verified account, for Prima (agentic/prima). P116: only when it is the
    person's own (not a shared work mailbox or someone else's account they connected)."""
    if (
        member is not None
        and acct.is_primary
        and acct.ms_user_id
        and acct.tenant_id
        and await own_microsoft(db, member.workspace_id, member.user_id, acct.ms_user_id, emails)
    ):
        member.ms_oid, member.ms_tenant_id = acct.ms_user_id, acct.tenant_id


async def own_identity(db: AsyncSession, member: Membership | None, acct: MicrosoftAccount) -> bool:
    """P124: the connected account is the person's own Microsoft identity: its object id is
    their membership's ms_oid (their own Microsoft sign-in, P66/P115), or, with none recorded
    yet, its address is their office sign-in email."""
    if member is None:
        return False
    if member.ms_oid:
        return bool(acct.ms_user_id) and acct.ms_user_id == member.ms_oid
    from ..models import User

    user = await db.get(User, member.user_id)
    login = (user.email if user else "").strip().lower()
    return bool(login) and (acct.email or "").strip().lower() == login


async def own_microsoft(
    db: AsyncSession, workspace_id: str, user_id: str, oid: str, emails: list[str]
) -> bool:
    """P116: is this Microsoft account the person's own? Not when its address is another
    member's sign-in email, nor when another member is already linked to it (a shared work
    mailbox, or someone else's account connected from a test account)."""
    from ..models import User

    mine = [e for e in emails if e]
    if mine:
        other = await db.scalar(
            select(User.id)
            .join(Membership, Membership.user_id == User.id)
            .where(
                Membership.workspace_id == workspace_id,
                User.email.in_(mine),
                User.id != user_id,
            )
            .limit(1)
        )
        if other is not None:
            return False
    taken = await db.scalar(
        select(Membership.user_id)
        .where(
            Membership.workspace_id == workspace_id,
            Membership.ms_oid == oid,
            Membership.user_id != user_id,
        )
        .limit(1)
    )
    return taken is None


def has_scope(granted: str, scope: str) -> bool:
    """Microsoft may answer short names ("Mail.ReadWrite") or full URLs."""
    want = scope.lower()
    return any(s.rsplit("/", 1)[-1].lower() == want for s in granted.split())


def refresh_scopes(asked: str, granted: str) -> str:
    """P80: what a token refresh asks for: the office's scopes, plus Files.Read.All /
    Sites.Read.All only when this person granted them (the Library's reconnect). Asking for
    them without that grant would make Microsoft refuse the refresh and stop their mail too.
    P102: the same for Chat.Create (the Teams tab's "Allow new Teams chats"). P147: and for
    Microsoft 365 Copilot ("Allow Microsoft 365 Copilot"), only while every one is granted."""
    asked = " ".join(s for s in asked.split() if s not in app.OPT_IN_SCOPES)
    if has_scope(granted, app.FILES_SCOPES[0]):
        asked = app.with_files(asked)
    asked = app.with_new_chats(asked) if has_scope(granted, app.CHAT_CREATE) else asked
    if has_scope(granted, app.SHARED_MAIL_SCOPES[0]):  # P163
        asked = app.with_shared_mail(asked)
    return app.with_copilot(asked) if copilot_granted(granted) else asked


async def _cache(account_id: str, tok: dict[str, Any]) -> None:
    ttl = max(60, int(tok.get("expires_in") or 3600) - 120)
    await valkey().set(f"mstok:{account_id}", tok["access_token"], ex=ttl)


async def access_token(db: AsyncSession, acct: MicrosoftAccount, force: bool = False) -> str:
    """A valid access token for this person's mailbox: cached, else refreshed (and the
    rotated refresh token stored). `force` skips the cache (after a 401)."""
    if acct.status == "pending":  # P124: waits for approval: never used
        raise ReconnectNeeded(Msg("This email account is waiting for approval."))
    if acct.status in ("reconnect_needed", "disconnected") or not acct.token_enc:
        raise ReconnectNeeded(Msg("Outlook needs reconnecting. Connect Microsoft 365 again."))
    if not force:
        cached = await valkey().get(f"mstok:{acct.id}")
        if cached:
            return str(cached)
    cfg = await _configured(db, acct.workspace_id)
    tenant = acct.tenant_id or cfg.tenant
    # P168: an extra account or a personal one was asked for mail and calendar only (plus what
    # it allowed since); its refresh asks for no more, so Microsoft never refuses it for Teams.
    from .domains import CONSUMER_TENANT

    small = not acct.is_primary or (acct.tenant_id or "").lower() == CONSUMER_TENANT
    want = refresh_scopes(app.EXTRA_SCOPES if small else cfg.scopes, acct.scopes)
    if (acct.tenant_id or "").lower() == CONSUMER_TENANT:
        # P171: a personal account reads its OneDrive only (no SharePoint to ask for).
        want = app.without(want, app.FILES_SCOPES[1:])
    status, tok = await _token_call(
        tenant,
        {
            "client_id": cfg.client_id,
            "client_secret": cfg.client_secret,
            "grant_type": "refresh_token",
            "refresh_token": crypto.decrypt(acct.token_enc, acct.aad),
            "scope": want,
        },
    )
    # P63: Teams channel posts were switched on but this person's grant lacks them (no consent
    # yet); P80: their file reading was withdrawn (an admin revoked it); P102: the same for
    # starting new Teams chats. Either way, keep mail and everything else working with the
    # scopes they still have.
    for drop in (
        # P147: Copilot's own scopes first (an admin withdrew that consent): everything else
        # keeps working without Copilot until they allow it again.
        set(app.COPILOT_ONLY_SCOPES) | (set() if cfg.teams_channels else {app.CHANNEL_SCOPE}),
        {app.CHANNEL_SCOPE} if cfg.teams_channels else set(),
        # P109: the same for channel posting and Teams Approvals, until the person signs in again.
        {app.CHANNEL_SEND_SCOPE} if cfg.teams_channel_send else set(),
        {app.APPROVALS_SCOPE} if cfg.teams_approvals else set(),
        set(app.FILES_SCOPES),
        {app.CHAT_CREATE},
        set(app.SHARED_MAIL_SCOPES),  # P163
    ):
        if str(tok.get("error") or "") not in RECONNECT_ERRORS or not drop & set(want.split()):
            continue
        want = " ".join(s for s in want.split() if s not in drop)
        status, tok = await _token_call(
            tenant,
            {
                "client_id": cfg.client_id,
                "client_secret": cfg.client_secret,
                "grant_type": "refresh_token",
                "refresh_token": crypto.decrypt(acct.token_enc, acct.aad),
                "scope": want,
            },
        )
    if status >= 400 or not tok.get("access_token"):
        why = _why(tok, status)
        if str(tok.get("error") or "") in RECONNECT_ERRORS:
            acct.status = "reconnect_needed"
            acct.last_error = f"Microsoft: {why}"[:500]
            await db.commit()
            await valkey().delete(f"mstok:{acct.id}")
            await _changed(acct)
            raise ReconnectNeeded(Msg("Outlook needs reconnecting ({why}).", why=why), status)
        acct.last_error = f"Microsoft: {why}"[:500]
        await db.commit()
        raise MicrosoftError(Msg("Microsoft sign-in failed for now ({why}).", why=why), status)
    if tok.get("refresh_token"):
        acct.token_enc = crypto.encrypt(tok["refresh_token"], acct.aad)
    scopes_changed = bool(tok.get("scope")) and str(tok["scope"]) != (acct.scopes or "")
    if tok.get("scope"):
        acct.scopes = str(tok["scope"])
    acct.last_error = None
    await db.commit()
    await _cache(acct.id, tok)
    if scopes_changed:  # what the person may do changed: the page reads it again
        await _changed(acct)
    return str(tok["access_token"])


async def _changed(acct: MicrosoftAccount) -> None:
    """P148a: the Microsoft 365 page's kept answers of this person are read again."""
    from . import swr

    await swr.bump(acct.workspace_id, acct.user_id)


async def forget(acct: MicrosoftAccount) -> None:
    """Drop the cached access token. Microsoft has no per-app revoke for a refresh token;
    deleting it here (the caller clears token_enc) is how a disconnect lets go."""
    await valkey().delete(f"mstok:{acct.id}")


# ---------------------------------------------------------------- app-only (shared mailboxes)


async def app_token(db: AsyncSession, workspace_id: str, tenant: str, force: bool = False) -> str:
    """Client-credentials token for one tenant, for shared mailboxes."""
    if not tenant or tenant in app.MULTI_TENANT:
        raise NotConfigured(
            Msg(
                "Grant admin consent first (Channels > Microsoft 365) so the app knows your tenant."
            )
        )
    key = f"msapp:{workspace_id}:{tenant}"
    if not force:
        cached = await valkey().get(key)
        if cached:
            return str(cached)
    cfg = await _configured(db, workspace_id)
    status, tok = await _token_call(
        tenant,
        {
            "client_id": cfg.client_id,
            "client_secret": cfg.client_secret,
            "grant_type": "client_credentials",
            "scope": app.APP_SCOPE,
        },
    )
    if status >= 400 or not tok.get("access_token"):
        raise MicrosoftError(
            Msg("Microsoft refused the app's sign-in: {why}", why=_why(tok, status)), status
        )
    await valkey().set(
        key, tok["access_token"], ex=max(60, int(tok.get("expires_in") or 3600) - 120)
    )
    return str(tok["access_token"])


# ---------------------------------------------------------------- admin consent


async def adminconsent_url(
    db: AsyncSession, workspace_id: str, user_id: str, session_id: str, base: str
) -> str:
    cfg = await _configured(db, workspace_id)
    state = secrets.token_urlsafe(24)
    await valkey().set(
        f"msadm:{state}",
        json.dumps({"ws": workspace_id, "user": user_id, "sid": _sid(session_id)}),
        ex=STATE_TTL,
    )
    return app.adminconsent_link(cfg, base, state)


async def adminconsent_finish(
    db: AsyncSession,
    state: str,
    tenant: str,
    *,
    workspace_id: str,
    user_id: str,
    session_id: str,
    actor: str,
) -> str:
    """Microsoft says an admin of `tenant` granted the app's permissions. Recorded only in
    the browser session that started it. Returns the tenant id."""
    raw = await valkey().getdel(f"msadm:{state}") if state else None
    if not raw:
        raise MicrosoftError(
            Msg(
                "Consent was given in Microsoft, but not from this page. Press Grant admin "
                "consent on the Channels page to finish."
            )
        )
    st = json.loads(raw)
    if not _bound(st, workspace_id, user_id, session_id):
        raise MicrosoftError(
            Msg(
                "This admin consent was started by someone else or in another browser. "
                "Start again from the Channels page."
            )
        )
    tenant = (tenant or "").strip()
    if not app.valid_tenant(tenant) or tenant in app.MULTI_TENANT:
        raise MicrosoftError(Msg("Microsoft did not say which tenant gave consent."))
    await app.update(
        db,
        workspace_id,
        actor,
        admin_tenant=tenant,
        admin_consented_at=datetime.now(UTC).isoformat(),
    )
    return tenant

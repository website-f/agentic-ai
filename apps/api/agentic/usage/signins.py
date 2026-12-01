"""P155: every sign-in try, good or bad, for the Sign-in and usage report.

Called at the real decision points: the password step and the emailed password (api/routers/
auth.py), the two-step code (auth.py), Microsoft (api/routers/microsoft.py) and the password reset
(api/routers/signin_mail.py). What is kept: when, the email (lowercased), who it was when known
and their workspace, the address, the browser (first 200 characters), the way (METHODS) and a
short reason code (REASONS). Never a password, a code or a token.

Recording never breaks a sign-in: it runs in its own database session, and any error is logged
and dropped. Rows older than KEEP_DAYS are pruned now and then (one write in PRUNE_EVERY).
"""

import logging
import random
from datetime import UTC, datetime, timedelta

from fastapi import Request
from sqlalchemy import delete, select

from ..core.db import SessionLocal
from ..models import Membership, User
from .models import METHODS, SigninAttempt

log = logging.getLogger("agentic.usage.signins")

KEEP_DAYS = 180
PRUNE_EVERY = 500
AGENT_MAX = 200

# The reason codes, and what each means (the report's words are in the web's own list).
REASONS = {
    "ok": "Signed in",
    "ok_code": "Signed in with an emailed password",
    "ok_2fa": "Signed in with the two-step code",
    "ok_recovery": "Signed in with a recovery code",
    "ok_microsoft": "Signed in with Microsoft",
    "ok_reset": "Set a new password with an emailed code",
    "needs_2fa": "Password right; the two-step code comes next",
    "bad_password": "Wrong password",
    "unknown_email": "No one here with this email",
    "disabled": "Account switched off",
    "no_workspace": "Not in any workspace",
    "locked": "Locked after too many failed tries",
    "bad_2fa": "Wrong two-step code",
    "bad_recovery": "Wrong recovery code",
    "2fa_locked": "Too many wrong two-step codes",
    "2fa_expired": "Two-step sign-in timed out",
    "access_removed": "Access removed during sign-in",
    "ms_cancelled": "Cancelled at Microsoft",
    "ms_not_member": "Microsoft account not in this office",
    "ms_expired": "Microsoft sign-in expired",
    "ms_refused": "Microsoft refused the sign-in",
    "ms_other_org": "Microsoft organisation not linked",
    "ms_shared": "Shared Microsoft account",
    "ms_not_set_up": "Microsoft sign-in not set up",
    "ms_unreachable": "Could not reach Microsoft",
    "ms_error": "Microsoft sign-in failed",
    "bad_reset_code": "Wrong or expired reset code",
    "rate_limited": "Too many tries from this address",
}


def _agent(request: Request | None) -> str | None:
    if request is None:
        return None
    ua = request.headers.get("user-agent") or ""
    return ua[:AGENT_MAX] or None


def _ip(request: Request | None) -> str | None:
    if request is None:
        return None
    from ..api.deps import client_ip

    try:
        return client_ip(request)[:64] or None
    except Exception:  # noqa: BLE001 - an address is a nice-to-have
        return None


async def record(
    email: str,
    method: str,
    ok: bool,
    reason: str,
    *,
    request: Request | None = None,
    user_id: str | None = None,
    workspace_id: str | None = None,
) -> None:
    """Keep one sign-in try. Never raises."""
    try:
        if method not in METHODS:
            raise ValueError(f"unknown sign-in method {method!r}")
        email = (email or "").strip().lower()[:320]
        async with SessionLocal() as db:
            if user_id is None and email:
                user_id = await db.scalar(select(User.id).where(User.email == email))
            if user_id is not None and not email:
                email = (await db.scalar(select(User.email).where(User.id == user_id))) or ""
            if user_id is not None and workspace_id is None:
                workspace_id = await db.scalar(
                    select(Membership.workspace_id)
                    .where(Membership.user_id == user_id)
                    .order_by(Membership.created_at)
                    .limit(1)
                )
            db.add(
                SigninAttempt(
                    ts=datetime.now(UTC),
                    workspace_id=workspace_id,
                    email=email,
                    user_id=user_id,
                    ip=_ip(request),
                    user_agent=_agent(request),
                    method=method,
                    ok=ok,
                    reason=(reason or "")[:40],
                )
            )
            if random.randrange(PRUNE_EVERY) == 0:  # noqa: S311 - not security
                await db.execute(
                    delete(SigninAttempt).where(
                        SigninAttempt.ts < datetime.now(UTC) - timedelta(days=KEEP_DAYS)
                    )
                )
            await db.commit()
    except Exception:  # noqa: BLE001 - a record only; the sign-in goes on
        log.warning("could not record a sign-in attempt", exc_info=True)

"""P191 (Fitri, 13 Dec 2026: "if any IT doings need approval put button reminds to send an email
to this user which is Zuhana for the approvals of IT"): on Prima's Staff posts, the IT staff member
who asked for a post change presses "Remind ... by email" and the office emails the first approver
Prima names (the Chief of Staff, then the Deputy, then the ACT Director) from the office's system
mailbox (Settings > Sign-in emails).

Prima decides everything: the office reads Staff posts as the person who pressed (GET
api/org/posts, their own walls) and sends only when that ask is theirs, still waiting and an IT
team ask. The approver's address is their office sign-in email (the office user linked to the
approver's Prima account); nothing is typed in. One reminder per ask every 30 minutes."""

from __future__ import annotations

import html
import logging
import re
from typing import Any

from fastapi import APIRouter, Depends, Request
from pydantic import BaseModel, Field
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from ...core.db import get_db
from ...core.valkey import valkey
from ...core.workspace_settings import system_mail
from ...microsoft import sendmail
from ...models import PrimaLink, User, Workspace
from ...prima import client
from ...prima.client import PrimaError
from ...services import audit
from ..deps import Principal, api_error, client_ip, current_principal

log = logging.getLogger(__name__)

router = APIRouter(prefix="/api/prima/post-asks", tags=["prima"])

ASK_ID = re.compile(r"^[A-Za-z0-9-]{3,160}$")
EVERY_SECONDS = 30 * 60
SUBJECT = "Prima: a staff post change waits for your approval"


class RemindIn(BaseModel):
    ask_id: str = Field(min_length=3, max_length=160)


def _key(workspace_id: str, ask_id: str) -> str:
    return f"prima:post-ask-remind:{workspace_id}:{ask_id}"


def reminder_html(*, to_name: str, by: str, who: str, post: str, reason: str, link: str) -> str:
    e = html.escape
    return (
        f"<p>Dear {e(to_name)},</p>"
        f"<p>{e(by)} (IT team) asked to put <strong>{e(who)}</strong> in the post "
        f"<strong>{e(post)}</strong>. It takes effect once you approve it.</p>"
        f"<p>Reason given: {e(reason)}</p>"
        f'<p>Open Prima, <a href="{e(link)}">Staff posts</a>, and press <em>Approve</em> under '
        "<em>Waiting for approval</em> (or open Integrity checks).</p>"
        "<p>This is a reminder sent from the Agentic Office at their request.</p>"
    )


@router.post("/remind")
async def remind(
    body: RemindIn,
    request: Request,
    principal: Principal = Depends(current_principal),
    db: AsyncSession = Depends(get_db),
) -> dict[str, Any]:
    ws_id = principal.workspace_id
    if not ASK_ID.match(body.ask_id):
        raise api_error(400, "bad_ask", "That is not a post change.")
    try:
        ans = await client.call(
            db,
            workspace_id=ws_id,
            user_id=principal.user.id,
            method="GET",
            path="api/org/posts",
            client_ip=client_ip(request),
        )
    except PrimaError as e:
        raise api_error(e.status, "prima_refused", "Prima could not be read. Try again.") from e
    data = ans.json() if ans.status == 200 else None
    if not isinstance(data, dict):
        raise api_error(503, "prima_unavailable", "Prima could not be read. Try again.")
    asks = data.get("asks") if isinstance(data.get("asks"), list) else []
    ask = next(
        (
            a
            for a in asks
            if isinstance(a, dict)
            and a.get("id") == body.ask_id
            and a.get("mine") is True
            and a.get("itAsk") is True
        ),
        None,
    )
    if ask is None:
        raise api_error(404, "ask_not_waiting", "That post change is not waiting for approval.")
    approvers = data.get("approvers") if isinstance(data.get("approvers"), list) else []
    first = approvers[0] if approvers and isinstance(approvers[0], dict) else None
    if first is None:
        raise api_error(409, "no_approver", "Nobody holds the Chief of Staff post to remind.")
    link = await db.scalar(
        select(PrimaLink).where(
            PrimaLink.workspace_id == ws_id,
            PrimaLink.prima_user_id == str(first.get("id") or ""),
            PrimaLink.how != "same",
        )
    )
    to = await db.get(User, link.user_id) if link is not None else None
    if to is None or not to.is_active or "@" not in (to.email or ""):
        raise api_error(
            409,
            "approver_no_email",
            "{name} has no office sign-in email to send to.",
            name=str(first.get("name") or "The approver"),
        )
    ws = await db.get(Workspace, ws_id)
    sm = system_mail(ws.settings if ws is not None else None)
    if not sm.ready:
        raise api_error(
            409,
            "mail_off",
            "The office's system email is switched off (Settings > Sign-in emails).",
        )
    if not await valkey().set(_key(ws_id, body.ask_id), "1", ex=EVERY_SECONDS, nx=True):
        raise api_error(
            429, "reminded", "A reminder for this change was sent in the last 30 minutes."
        )
    base = str(request.base_url).rstrip("/")
    try:
        await sendmail.send(
            db,
            ws_id,
            sender=sm.address,
            from_name=sm.from_name,
            to=to.email,
            to_name=to.name,
            subject=SUBJECT,
            html=reminder_html(
                to_name=to.name,
                by=principal.user.name,
                who=str(ask.get("userName") or "a staff member")[:120],
                post=str(ask.get("postLabel") or "a post")[:120],
                reason=str(ask.get("reason") or "")[:300],
                link=f"{base}/prima/#posts",
            ),
        )
    except sendmail.SendError as e:
        await valkey().delete(_key(ws_id, body.ask_id))
        raise api_error(502, f"send_{e.kind}", e.message) from e
    await audit.record(
        db,
        ws_id,
        principal.actor,
        "prima.post_ask_reminded",
        target=to.id,
        after={"ask": body.ask_id, "post": str(ask.get("postLabel") or "")[:120]},
    )
    await db.commit()
    return {"ok": True, "to_name": to.name}

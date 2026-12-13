"""P191b (Fitri, 13 Dec 2026: "some of the staff posts assignment cause duplication and redundant
data, please fix this, we only follow roles from Prima"): 26 people have two or three office
sign-ins (a company email and an outlook.com one, from the 6 Nov import), each with its own Prima
account, so they showed twice on Staff posts and the org chart, with a post on one only.

Same person: the person's sign-ins all open ONE Prima account. The main sign-in keeps its link
(the one the office refreshes); each other sign-in gets a "same" link to the same account
(migration 0106). Prima keeps the account with the post (or a global admin's CEO access) and
closes the other (office-accounts.ts mergeOfficeAccounts), moving its staff record link. Every
sign-in keeps its own office chats, tasks and files; nothing in the office is deleted.

Suggestions: members of this office with the same name (spaces and capitals ignored), or whose
shorter name's words (two or more) are all in the other's ("Najwa Fitriah" and "Nur Najwa Fitriah
Binti Ibrahim"); the most recently signed-in active one (a global admin first) suggested as the
main sign-in. A sign-in no longer used (inactive) may be folded in; the main one is active."""

from __future__ import annotations

from dataclasses import dataclass, field
from datetime import datetime

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from ..i18n import Msg
from ..models import Membership, PrimaLink, User
from ..services import audit
from . import client
from .client import OFFICE_ACCOUNT_PREFIX, SAME_PERSON, PrimaError, account_owner_id


def same_name(name: str) -> str:
    return " ".join((name or "").lower().split())


def names_match(a: str, b: str) -> bool:
    """The same name, or the shorter one's words (two or more) all in the longer one."""
    wa, wb = set(same_name(a).split()), set(same_name(b).split())
    if not wa or not wb:
        return False
    if wa == wb:
        return True
    small, big = (wa, wb) if len(wa) <= len(wb) else (wb, wa)
    return len(small) >= 2 and small <= big


@dataclass
class SignIn:
    user_id: str
    name: str
    email: str
    role: str
    last_sign_in: datetime | None
    prima_id: str | None
    how: str | None
    full: bool
    active: bool


@dataclass
class Group:
    name: str
    sign_ins: list[SignIn] = field(default_factory=list)
    suggested_main: str = ""
    done: bool = False


async def suggestions(db: AsyncSession, workspace_id: str) -> list[Group]:
    """Groups of two or more active members with the same name, the main sign-in suggested."""
    rows = (
        await db.execute(
            select(Membership, User, PrimaLink)
            .join(User, User.id == Membership.user_id)
            .outerjoin(
                PrimaLink,
                (PrimaLink.workspace_id == Membership.workspace_id)
                & (PrimaLink.user_id == Membership.user_id),
            )
            .where(Membership.workspace_id == workspace_id)
        )
    ).all()
    by: dict[str, Group] = {}
    for m, u, lk in rows:
        if getattr(u, "hidden", False):
            continue
        key = same_name(u.name)
        if not key:
            continue
        g = by.setdefault(key, Group(name=u.name))
        g.sign_ins.append(
            SignIn(
                user_id=u.id,
                name=u.name,
                email=u.email,
                role=m.role,
                last_sign_in=u.last_login_at,
                prima_id=lk.prima_user_id if lk else None,
                how=lk.how if lk else None,
                full=client.full_access(m),
                active=bool(u.is_active),
            )
        )
    # A shorter name inside a longer one joins its group ("Najwa Fitriah" in "Nur Najwa ...").
    keys = sorted(by, key=lambda k: len(k.split()))
    for i, short in enumerate(keys):
        if short not in by:
            continue
        for long in keys[i + 1 :]:
            if long in by and long != short and names_match(short, long):
                by[long].sign_ins += by.pop(short).sign_ins
                break
    out: list[Group] = []
    for g in by.values():
        if len(g.sign_ins) < 2 or not any(s.active for s in g.sign_ins):
            continue
        g.sign_ins.sort(
            key=lambda s: (
                s.active,
                s.full,
                s.last_sign_in.timestamp() if s.last_sign_in else 0.0,
            ),
            reverse=True,
        )
        g.suggested_main = g.sign_ins[0].user_id
        ids = {s.prima_id for s in g.sign_ins}
        g.done = len(ids) == 1 and None not in ids
        out.append(g)
    out.sort(key=lambda g: (g.done, same_name(g.name)))
    return out


async def join(db: AsyncSession, workspace_id: str, main_id: str, other_id: str, actor: str) -> str:
    """Make `other_id`'s sign-in open the same Prima account as `main_id`'s; the account kept.
    PrimaError (409/404) when it cannot be done here."""
    if main_id == other_id:
        raise PrimaError(400, Msg("Choose two different sign-ins."), code="same_sign_in")
    mm = await db.get(Membership, (workspace_id, main_id))
    om = await db.get(Membership, (workspace_id, other_id))
    mu = await db.get(User, main_id)
    ou = await db.get(User, other_id)
    if mm is None or om is None or mu is None or ou is None:
        raise PrimaError(404, Msg("That person is not in this office."), code="not_member")
    if not mu.is_active:
        raise PrimaError(409, Msg("The main sign-in must be active."), code="inactive")
    if not names_match(mu.name, ou.name):
        raise PrimaError(
            409, Msg("Only sign-ins with the same name are made one person."), code="names_differ"
        )
    ml = await db.get(PrimaLink, (workspace_id, main_id))
    ol = await db.get(PrimaLink, (workspace_id, other_id))
    if ml is None:
        raise PrimaError(
            409,
            Msg("{name} opens Prima once with this sign-in first.", name=mu.name),
            code="main_not_linked",
        )
    if ml.how == SAME_PERSON:
        raise PrimaError(
            409, Msg("Choose the person's main sign-in as the main one."), code="main_is_same"
        )
    if ol is not None and ol.how == SAME_PERSON and ol.prima_user_id == ml.prima_user_id:
        return ml.prima_user_id
    own = OFFICE_ACCOUNT_PREFIX
    if ol is None or ol.how == SAME_PERSON:
        kept = ml.prima_user_id
    elif ol.prima_user_id.startswith(own) and ml.prima_user_id.startswith(own):
        kept, _closed = await client.merge_accounts(account_owner_id(ol), account_owner_id(ml))
    else:
        raise PrimaError(
            409,
            Msg(
                "One of these sign-ins is linked to a Prima staff record by hand. Change that "
                "link on the Prima page first."
            ),
            code="record_link",
        )
    before = {
        "main": ml.prima_user_id,
        "other": ol.prima_user_id if ol else None,
    }
    if ol is None:
        db.add(
            PrimaLink(
                workspace_id=workspace_id,
                user_id=other_id,
                prima_user_id=kept,
                prima_name=ml.prima_name,
                how=SAME_PERSON,
                linked_by="same",
            )
        )
    else:
        ol.how = SAME_PERSON
        ol.prima_user_id = kept
        ol.prima_name = ml.prima_name
        ol.linked_by = "same"
        ol.relink_needed = False
    await db.flush()  # the "same" link first: the main link may now take the kept account
    ml.prima_user_id = kept
    await audit.record(
        db,
        workspace_id,
        actor,
        "prima.same_person",
        target=other_id,
        before=before,
        after={"main": main_id, "prima_user_id": kept},
    )
    await db.commit()
    return kept

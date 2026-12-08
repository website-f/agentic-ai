"""P67/P68: who in the office is which Prima staff record (models.PrimaLink).

Nobody runs a script or signs in twice. When someone is added (P109) or first opens Prima, the
office links them when the match is sure (client.link_for): the record IT gave their verified
Microsoft account, else the only Prima record with exactly their name while nobody else in the
office has that name. Anyone without a sure match is listed on the owner's Prima page beside Prima's
records; the owner picks their record there, and can change or clear any link, including the
automatic ones.
"""

import re
import unicodedata
from dataclasses import dataclass

from sqlalchemy import delete, select
from sqlalchemy.ext.asyncio import AsyncSession

from ..i18n import Msg
from ..models import Membership, PrimaLink, User
from ..services import audit
from .client import PrimaError, StaffRecord


@dataclass(frozen=True)
class Person:
    user_id: str
    name: str
    email: str
    role: str
    ms_oid: str | None
    link: PrimaLink | None
    # P181i: their own work email (Members; the staff lists'), lower case, or None.
    work_email: str | None = None


def name_key(name: str) -> str:
    """'Mohd. Fauzan  bin Ali' and 'mohd fauzan bin ali' are the same name."""
    plain = unicodedata.normalize("NFKD", name).encode("ascii", "ignore").decode()
    return " ".join(re.findall(r"[a-z0-9]+", plain.lower()))


async def people(db: AsyncSession, workspace_id: str) -> list[Person]:
    rows = (
        await db.execute(
            select(Membership, User)
            .join(User, User.id == Membership.user_id)
            .where(Membership.workspace_id == workspace_id, User.is_active.is_(True))
            .order_by(User.name)
        )
    ).all()
    links = {
        lk.user_id: lk
        for lk in (
            await db.scalars(select(PrimaLink).where(PrimaLink.workspace_id == workspace_id))
        ).all()
    }
    return [
        Person(
            user_id=u.id,
            name=u.name,
            email=u.email,
            role=m.role,
            ms_oid=(m.ms_oid or "").lower() or None,
            link=links.get(u.id),
            work_email=(m.work_email or "").strip().lower() or None,
        )
        for m, u in rows
    ]


def emails_of(p: Person, persons: list[Person]) -> set[str]:
    """P181i: the email addresses that are surely this person's: their sign-in email (they sign in
    with it) and their work email when no other member has the same one (a shared mailbox is
    nobody's alone)."""
    out = {p.email.strip().lower()} if p.email and p.email.strip() else set()
    work = p.work_email
    shared = any(o.user_id != p.user_id and work in (o.work_email, o.email) for o in persons)
    if work and not shared:
        out.add(work)
    return out


def suggestions(persons: list[Person], staff: list[StaffRecord]) -> dict[str, str]:
    """user_id -> Prima record id, for unlinked people and records only: the record IT gave
    the person's Microsoft account, else (P181i) the record whose email is surely theirs
    (emails_of), else the only record with the same name (and nobody else in the office with that
    name). P181i: owners and admins too (they no longer open Prima as its top record). A name
    alone never picks the top record (the CEO, else the COO), a closed record, or a record with
    an email that is not theirs (anyone may change their own name: P141), as Prima's own
    office-accounts.ts finds a record by name only when it has no email."""
    taken = {p.link.prima_user_id for p in persons if p.link}
    free = [r for r in staff if r.id not in taken]
    by_oid = {r.entra_oid: r.id for r in free if r.entra_oid}
    by_email: dict[str, list[str]] = {}
    for r in free:
        if r.email and not r.closed:
            by_email.setdefault(r.email, []).append(r.id)
    by_name: dict[str, list[str]] = {}
    for r in free:
        if r.top or r.closed:
            continue
        # Every record with this name counts toward "only one", but only one with no email may be
        # picked by name.
        by_name.setdefault(name_key(r.name), []).append("" if r.email else r.id)
    office_names: dict[str, int] = {}
    for p in persons:
        office_names[name_key(p.name)] = office_names.get(name_key(p.name), 0) + 1
    out: dict[str, str] = {}
    for p in persons:
        if p.link:
            continue
        if p.ms_oid and p.ms_oid in by_oid:
            out[p.user_id] = by_oid[p.ms_oid]
            continue
        mine = {rid for e in emails_of(p, persons) for rid in by_email.get(e, [])}
        if len(mine) == 1:
            out[p.user_id] = next(iter(mine))
            continue
        key = name_key(p.name)
        hits = by_name.get(key, [])
        if key and len(hits) == 1 and hits[0] and office_names[key] == 1:
            out[p.user_id] = hits[0]
    # Never the same record for two people.
    counts: dict[str, int] = {}
    for rid in out.values():
        counts[rid] = counts.get(rid, 0) + 1
    return {u: rid for u, rid in out.items() if counts[rid] == 1}


async def set_link(
    db: AsyncSession,
    workspace_id: str,
    user_id: str,
    record: StaffRecord | None,
    actor: str,
) -> None:
    """Link (or, with no record, unlink) one person, by the owner. Commits."""
    m = await db.get(Membership, (workspace_id, user_id))
    if m is None:
        raise PrimaError(404, Msg("That person is not in this office."))
    old = await db.get(PrimaLink, (workspace_id, user_id))
    if record is not None:
        other = await db.scalar(
            select(PrimaLink).where(
                PrimaLink.workspace_id == workspace_id,
                PrimaLink.prima_user_id == record.id,
                PrimaLink.user_id != user_id,
            )
        )
        if other is not None:
            raise PrimaError(
                409, Msg("That Prima record is already linked to someone else in the office.")
            )
    if old is not None:
        await db.execute(
            delete(PrimaLink).where(
                PrimaLink.workspace_id == workspace_id, PrimaLink.user_id == user_id
            )
        )
    if record is not None:
        db.add(
            PrimaLink(
                workspace_id=workspace_id,
                user_id=user_id,
                prima_user_id=record.id,
                prima_name=record.name[:200],
                how="owner",
                linked_by=actor,
            )
        )
    await audit.record(
        db,
        workspace_id,
        actor,
        "prima.link" if record else "prima.unlink",
        target=user_id,
        before={"prima_user_id": old.prima_user_id} if old else None,
        after={"prima_user_id": record.id} if record else None,
    )
    await db.commit()


# ---------------------------------------------------------------- P152 who "you" are on the chart
#
# Fitri (30 Nov 2026: "why in org chart, when i click me, it shows fauzan? it supposed to show me
# (system dev), same like global admins"). Whoever opens Prima as its top record without it being
# theirs (P181i: only the developer by choice, client.borrows_top) has Prima's chart mark the CEO's
# box "You". The
# chart asks the office who is really looking (routers/prima.py chart-self): their own Prima staff
# record, found as the links are (the Microsoft account IT gave it, a sign-in or work email on
# it, else the only record with their name while nobody else here has it), never a record linked
# to someone else; or none, when they are not on Prima's staff list (the chart then marks nobody).


def chart_self(
    m: Membership, user: User, persons: list[Person], staff: list[StaffRecord]
) -> str | None:
    """The Prima record that is this person on the chart, or None."""
    taken = {p.link.prima_user_id for p in persons if p.link and p.user_id != user.id}
    free = [r for r in staff if r.id not in taken and not r.closed]
    oid = (m.ms_oid or "").lower()
    if oid:
        hit = [r for r in free if r.entra_oid and r.entra_oid == oid]
        if len(hit) == 1:
            return hit[0].id
    emails = {e.strip().lower() for e in (user.email, m.work_email) if e and e.strip()}
    hit = [r for r in free if r.email and r.email in emails]
    if len(hit) == 1:
        return hit[0].id
    key = name_key(user.name or "")
    if not key:
        return None
    hit = [r for r in free if name_key(r.name) == key]
    same = sum(1 for p in persons if name_key(p.name) == key)
    return hit[0].id if len(hit) == 1 and same <= 1 else None

"""P179p: roles are Prima posts.

Fitri (8 Dec 2026): "All the roles in Prima are the real ones, and the members & organization
roles must follow Prima — previously we made our own in Agentic like Group HOD and so on. Change
it to follow the Prima side, and then we can alter the permissions for each role ... Roles are
actually posts, so make it sync across Prima and Agentic."

A Prima post (core staff-posts.ts POSTS, 52 of them; the job fields on a Prima account) is the
role a person has. The office keeps one custom role (models.CustomRole, P159) per post, marked
with `prima_post`: its base office level (DEFAULT_BASE, editable), the office permissions given or
taken on top, and the Prima screens hidden or added.

Posts added on Staff posts (P181c, Fitri 9 Dec 2026: "move to Fauzan's custom posts") are
Fauzan's: rows of prima.post_customs (module custom-posts-v1), an own name on the access of an
existing post, made and filled through Prima's own API. Each gets a role too, keyed by its Prima
id ("cp-..."), based like the post whose access it uses; a person is in one when Prima says so
(client.StaffRecord.custom_post).

The office's earlier added posts (P178: an office org position with the aliases
`prima:<post it works like>` and `under:<post>`, holders = people in that post whose job title is
its name; role key `custom:<position id>`) are retired: nothing writes them any more and they are
kept for rollback. Until `python -m agentic.admin custom-posts-to-prima --apply` moves one to
Prima (and marks it `upstream:<cp id>`), it still counts, so nobody's role changes in between.

- ensure(): makes the missing post roles and keeps their names in step with Prima's labels. It
  never changes what someone edited (base level, permissions, Prima screens). Run on every
  mirror tick (prima/mirror.py) and lazily by GET /api/org/post-roles.
- The mirror puts each member whose Prima account holds a post into that post's role (a lower
  level is held for the owner, as every downgrade is); a post taken away drops the role.
- The office proxy (api/routers/prima.py) runs the mirror for the workspace a moment after a
  post is set or cleared in Prima, or an added post changes (sync_soon), so the office role
  follows within seconds.
"""

from __future__ import annotations

import asyncio
import logging
from dataclasses import dataclass

from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from ..models import CustomRole, Membership
from ..org.structure_models import OrgPosition
from . import client, screen_access

log = logging.getLogger(__name__)

ACTOR = "system:prima-posts"
CUSTOM_PREFIX = "custom:"  # P178's office-made added posts (retired, until moved to Prima)
UPSTREAM_PREFIX = "cp-"  # Fauzan's added posts (prima.post_customs ids)
MOVED_TAG = "upstream"  # an office added post moved to Prima: alias "upstream:<cp id>"
NAME_MAX = 80

# The office level each post starts with (Fitri can change it per post afterwards).
_LEVELS: dict[str, tuple[str, ...]] = {
    "management": (
        "chairman",
        "vice_chairman",
        "ceo",
        "coo",
        "finance_director",
        "act_director",
    ),
    "hr": ("cos", "deputy_cos", "hr"),
    # Company heads and admin executives: today's 31 office branch managers are Prima admin_exec.
    "branch_manager": ("company_manager", "sector_head", "admin_exec", "branch_manager"),
    "group_hod": ("ogm", "ops_director"),
    "hod": (
        "it_manager",
        "fwm_manager",
        "proc_manager",
        "act_manager",
        "marketing_manager",
        "asset_director",
        "finance_deputy_director",
    ),
    "supervisor": (
        "finance_leader",
        "ops_regional",
        "ops_om",
        "it_lead",
        "fwm_deputy",
        "marketing_deputy",
    ),
}
DEFAULT_BASE: dict[str, str] = {post: level for level, posts in _LEVELS.items() for post in posts}
FALLBACK = "staff"
GROUPS = ("leaders", "central", "operations", "company")


def base_for(post: str) -> str:
    """The office level a Prima post starts with (everything not listed: staff)."""
    return DEFAULT_BASE.get(post, FALLBACK)


def posts() -> dict[str, dict]:
    """Prima's posts as screen_access.json has them (label, group, unit, role, views), in
    Prima's own order (top down)."""
    return dict(screen_access.table().get("posts") or {})  # type: ignore[call-overload]


def views_of(post: str) -> list[str]:
    p = posts().get(post)
    return list(p["views"]) if p else []


@dataclass(frozen=True)
class CustomPost:
    """A post added on Staff posts, working like (on the access of) a Prima post: Fauzan's
    (upstream, a prima.post_customs row) or, until it is moved there, one the office kept."""

    id: str
    title: str
    like: str  # the Prima post whose access it carries
    under: str  # the post it reports to
    upstream: bool = False
    company_id: str | None = None
    unit: str = ""

    @property
    def key(self) -> str:
        return self.id if self.upstream else f"{CUSTOM_PREFIX}{self.id}"


def _tag(aliases: object, k: str) -> str:
    for a in aliases if isinstance(aliases, list) else []:
        if isinstance(a, str) and a.startswith(f"{k}:"):
            return a[len(k) + 1 :]
    return ""


def moved_ids(aliases: object) -> list[str]:
    """The Prima added posts an office added post was moved to (one per company)."""
    out = []
    for a in aliases if isinstance(aliases, list) else []:
        if isinstance(a, str) and a.startswith(f"{MOVED_TAG}:"):
            out.append(a[len(MOVED_TAG) + 1 :])
    return out


def name_key(title: str) -> str:
    """A post name as Prima compares it (80 characters, spaces tidied, any case)."""
    return " ".join((title or "").split())[:NAME_MAX].strip().lower()


async def legacy_positions(db: AsyncSession, ws_id: str) -> list[OrgPosition]:
    """The office's own added posts (P178), moved to Prima or not."""
    rows = (await db.scalars(select(OrgPosition).where(OrgPosition.workspace_id == ws_id))).all()
    return [p for p in rows if _tag(p.aliases, "prima")]


async def legacy_posts(db: AsyncSession, ws_id: str) -> list[CustomPost]:
    """The office's own added posts not moved to Prima yet: they still count."""
    out = [
        CustomPost(p.id, p.title, _tag(p.aliases, "prima"), _tag(p.aliases, "under"))
        for p in await legacy_positions(db, ws_id)
        if not moved_ids(p.aliases)
    ]
    return sorted(out, key=lambda c: (c.title.lower(), c.id))


def upstream_posts(customs: list[client.PostCustom] | None) -> list[CustomPost]:
    """Prima's added posts in use (an ended one is kept by Prima but counts no more)."""
    out = [
        CustomPost(
            c.id,
            c.label,
            c.based_on,
            c.reports_to,
            upstream=True,
            company_id=c.company_id,
            unit=c.unit,
        )
        for c in customs or []
        if not c.ended and c.id.startswith(UPSTREAM_PREFIX)
    ]
    return sorted(out, key=lambda c: (c.title.lower(), c.company_id or "", c.id))


async def read_upstream() -> list[client.PostCustom] | None:
    """Prima's added posts, or None when Prima cannot say (not set up, older, not answering)."""
    if not client.enabled():
        return None
    try:
        return await client.post_customs()
    except client.PrimaError:
        log.warning("prima posts: could not read Prima's added posts")
        return None


async def custom_posts(
    db: AsyncSession, ws_id: str, upstream: list[client.PostCustom] | None = None
) -> list[CustomPost]:
    """Every added post that counts: the office's not yet moved, then Prima's. A Prima added post
    with the name and base of an office one not moved yet is that one's copy (the move is under
    way): it waits, so the office one's role stays until the move is done."""
    legacy = await legacy_posts(db, ws_id)
    twins = {(c.like, name_key(c.title)) for c in legacy}
    ups = [c for c in upstream_posts(upstream) if (c.like, name_key(c.title)) not in twins]
    return legacy + ups


def custom_post_of(
    customs: list[CustomPost], post: str | None, title: str | None
) -> CustomPost | None:
    """The office added post (not moved yet) a Prima account is in: its Prima post is the one the
    added post works like and its job title is the added post's name (P178 put people in so)."""
    if not post or not title:
        return None
    t = title.strip().lower()
    return next(
        (c for c in customs if not c.upstream and c.like == post and c.title.strip().lower() == t),
        None,
    )


def _label(post: str) -> str:
    p = posts().get(post)
    return str(p["label"]["en"]) if p else post


async def ensure(
    db: AsyncSession, ws_id: str, upstream: list[client.PostCustom] | None = None
) -> dict[str, CustomRole]:
    """One custom role per Prima post (and per added post), made when missing, named as the post
    (a name already taken by another role gets " (post)"), renamed when the post is. What
    someone edited is kept. An added post deleted or ended on Staff posts: its role goes once
    nobody follows it (a Prima one only when Prima said which it has: `upstream` not None).
    Flushes; the caller commits. Returns post key -> role."""
    want: dict[str, tuple[str, str]] = {k: (_label(k), base_for(k)) for k in posts()}
    for c in await custom_posts(db, ws_id, upstream):
        want[c.key] = (c.title.strip() or c.key, base_for(c.like))
    live_upstream = {c.id for c in upstream_posts(upstream)}
    roles = list(
        (await db.scalars(select(CustomRole).where(CustomRole.workspace_id == ws_id))).all()
    )
    by_post = {r.prima_post: r for r in roles if r.prima_post}
    names = {r.name.lower(): r for r in roles}

    def free_name(label: str, mine: CustomRole | None) -> str:
        label = " ".join(label.split())[:NAME_MAX]
        for cand in (label, f"{label[: NAME_MAX - 7]} (post)"):
            hit = names.get(cand.lower())
            if hit is None or hit is mine:
                return cand
        i = 2
        while True:
            cand = f"{label[: NAME_MAX - 10]} (post {i})"
            hit = names.get(cand.lower())
            if hit is None or hit is mine:
                return cand
            i += 1

    made = 0
    for key, (label, base) in want.items():
        r = by_post.get(key)
        if r is None:
            name = free_name(label, None)
            r = CustomRole(
                workspace_id=ws_id,
                name=name,
                description="",
                base_role=base,
                grant=[],
                revoke=[],
                prima_modules=None,
                prima_add=[],
                prima_hide=[],
                prima_post=key,
            )
            db.add(r)
            names[name.lower()] = r
            by_post[key] = r
            made += 1
            continue
        name = free_name(label, r)
        if r.name != name:
            names.pop(r.name.lower(), None)
            r.name = name
            names[name.lower()] = r
    # Added posts deleted or ended on Staff posts: their roles go once nobody follows them. A
    # Prima one waiting for its office twin to be moved (custom_posts) stays.
    gone = [
        r
        for k, r in by_post.items()
        if k not in want
        and (
            k.startswith(CUSTOM_PREFIX)
            or (upstream is not None and k.startswith(UPSTREAM_PREFIX) and k not in live_upstream)
        )
    ]
    if gone:
        counts = dict(
            (
                await db.execute(
                    select(Membership.custom_role_id, func.count())
                    .where(
                        Membership.workspace_id == ws_id,
                        Membership.custom_role_id.in_([r.id for r in gone if r.id]),
                    )
                    .group_by(Membership.custom_role_id)
                )
            ).all()
        )
        for r in gone:
            if r.id and not counts.get(r.id):
                await db.delete(r)
                by_post.pop(r.prima_post or "", None)
    if made or db.dirty or gone:
        await db.flush()
    return {k: v for k, v in by_post.items() if k in want}


def role_for(
    roles: dict[str, CustomRole],
    customs: list[CustomPost],
    post: str | None,
    title: str | None,
    custom_post: str | None = None,
) -> tuple[str, CustomRole] | None:
    """(post key, role) for a Prima account's post, job title and Prima added post, or None (no
    post). An office added post not moved yet comes first (nobody changes role during the move),
    then the Prima added post they are in, then their post."""
    if not post:
        return None
    c = custom_post_of(customs, post, title)
    if c is not None and c.key in roles:
        return c.key, roles[c.key]
    if custom_post and custom_post in roles:
        return custom_post, roles[custom_post]
    r = roles.get(post)
    return (post, r) if r is not None else None


# ---------------------------------------------------------------- right after a post change

_pending: dict[str, asyncio.Task] = {}
_locks: dict[str, asyncio.Lock] = {}
DELAY = 1.5  # seconds: a batch of people put in one after another is one run


def sync_soon(ws_id: str) -> None:
    """Run the mirror for this workspace shortly (once for a burst of post changes)."""
    t = _pending.get(ws_id)
    if t is not None and not t.done():
        return
    _pending[ws_id] = asyncio.get_running_loop().create_task(_sync_later(ws_id))


async def _sync_later(ws_id: str) -> None:
    from . import mirror

    try:
        await asyncio.sleep(DELAY)
    finally:
        _pending.pop(ws_id, None)
    async with _locks.setdefault(ws_id, asyncio.Lock()):  # one run at a time per workspace
        await mirror.tick_one(ws_id)

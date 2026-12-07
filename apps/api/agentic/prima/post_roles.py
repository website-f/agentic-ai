"""P179p: roles are Prima posts.

Fitri (8 Dec 2026): "All the roles in Prima are the real ones, and the members & organization
roles must follow Prima — previously we made our own in Agentic like Group HOD and so on. Change
it to follow the Prima side, and then we can alter the permissions for each role ... Roles are
actually posts, so make it sync across Prima and Agentic."

A Prima post (core staff-posts.ts POSTS, 52 of them; the job fields on a Prima account) is the
role a person has. The office keeps one custom role (models.CustomRole, P159) per post, marked
with `prima_post`: its base office level (DEFAULT_BASE, editable), the office permissions given or
taken on top, and the Prima screens hidden or added. Posts added on Staff posts (an office org
position with the aliases `prima:<post it works like>` and `under:<post>`) get one too, keyed
`custom:<position id>`, based like the post they work like.

- ensure(): makes the missing post roles and keeps their names in step with Prima's labels. It
  never changes what someone edited (base level, permissions, Prima screens). Run on every
  mirror tick (prima/mirror.py) and lazily by GET /api/org/post-roles.
- The mirror puts each member whose Prima account holds a post into that post's role (a lower
  level is held for the owner, as every downgrade is); a post taken away drops the role.
- The office proxy (api/routers/prima.py) runs the mirror for the workspace a moment after a
  post is set or cleared in Prima (sync_soon), so the office role follows within seconds.
"""

from __future__ import annotations

import asyncio
import logging
from dataclasses import dataclass

from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from ..models import CustomRole, Membership
from ..org.structure_models import OrgPosition
from . import screen_access

log = logging.getLogger(__name__)

ACTOR = "system:prima-posts"
CUSTOM_PREFIX = "custom:"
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
    """A post added on Staff posts (an office org position), working like a Prima post."""

    id: str
    title: str
    like: str  # the Prima post whose access it carries
    under: str  # the post it reports to

    @property
    def key(self) -> str:
        return f"{CUSTOM_PREFIX}{self.id}"


def _tag(aliases: object, k: str) -> str:
    for a in aliases if isinstance(aliases, list) else []:
        if isinstance(a, str) and a.startswith(f"{k}:"):
            return a[len(k) + 1 :]
    return ""


async def custom_posts(db: AsyncSession, ws_id: str) -> list[CustomPost]:
    rows = (await db.scalars(select(OrgPosition).where(OrgPosition.workspace_id == ws_id))).all()
    out = []
    for p in rows:
        like = _tag(p.aliases, "prima")
        if like:
            out.append(CustomPost(p.id, p.title, like, _tag(p.aliases, "under")))
    return sorted(out, key=lambda c: (c.title.lower(), c.id))


def custom_post_of(
    customs: list[CustomPost], post: str | None, title: str | None
) -> CustomPost | None:
    """The added post a Prima account is in: its Prima post is the one the added post works like
    and its job title is the added post's name (PostsEditor puts people in that way)."""
    if not post or not title:
        return None
    t = title.strip().lower()
    return next((c for c in customs if c.like == post and c.title.strip().lower() == t), None)


def _label(post: str) -> str:
    p = posts().get(post)
    return str(p["label"]["en"]) if p else post


async def ensure(db: AsyncSession, ws_id: str) -> dict[str, CustomRole]:
    """One custom role per Prima post (and per added post), made when missing, named as the post
    (a name already taken by another role gets " (post)"), renamed when the post is. What
    someone edited is kept. An added post deleted on Staff posts: its role goes once nobody
    follows it. Flushes; the caller commits. Returns post key -> role."""
    want: dict[str, tuple[str, str]] = {k: (_label(k), base_for(k)) for k in posts()}
    for c in await custom_posts(db, ws_id):
        want[c.key] = (c.title.strip() or c.key, base_for(c.like))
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
    # Added posts deleted on Staff posts: their roles go once nobody follows them.
    gone = [r for k, r in by_post.items() if k not in want and k.startswith(CUSTOM_PREFIX)]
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
) -> tuple[str, CustomRole] | None:
    """(post key, role) for a Prima account's post and job title, or None (no post)."""
    if not post:
        return None
    c = custom_post_of(customs, post, title)
    if c is not None and c.key in roles:
        return c.key, roles[c.key]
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

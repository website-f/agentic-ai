"""P181c: move the office's own added posts to Fauzan's (one-off).

Fitri (9 Dec 2026): "move to Fauzan's custom posts". Before, a post added on Staff posts was kept
by the office (P178: an org position with the aliases `prima:<post it works like>` and
`under:<post>`; its holders were the people in that Prima post whose job title is its name) and
had its own office role (P179p, custom_roles.prima_post = "custom:<position id>"). Fauzan's Prima
has its own (module custom-posts-v1, prima.post_customs): a post with its own name on the access
of an existing post, its company for a company office post, the post it reports to, duties and
who is in it. Upstream is the source of truth now.

    python -m agentic.admin custom-posts-to-prima            # dry run: the table, nothing changed
    python -m agentic.admin custom-posts-to-prima --apply    # do it

For each office added post not moved yet, through Prima's own API (POST /api/org/posts/custom and
custom-hold) as Prima's CEO record (or --actor, one of the Chief of Staff, the Deputy or the CEO,
who alone add posts there):
- adds the post in Prima (or takes the one already there with the same name, base and company),
  one per company for a company office post (Prima keeps those per company);
- puts each of its holders in it (they already hold its base post: P178 put them there);
- then, in the office, the post's office role (permissions, Prima screens) goes with it: the role
  is re-keyed to the Prima id (one copy per extra company), so everyone keeps exactly the same
  role; and the office position gets the alias `upstream:<id>`, which retires it (kept for
  rollback, never deleted).
A post whose people could not all be put in is left as it is (it keeps counting, so nobody's role
changes) and is listed; run again once fixed. Run again any time: what is done is skipped.
Every change is audited in the office (actor system:admin-cli) and by Prima itself.
"""

from __future__ import annotations

import json
from dataclasses import dataclass, field
from typing import Any

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from ..models import CustomRole
from ..org.structure_models import OrgPosition
from ..services import audit
from . import client, post_roles

ACTOR = "system:admin-cli"
REASON = "Moved from the office's own Staff posts list to Prima's added posts (P181c)"
MAX_DUTIES = 12
DUTY_MAX = 200


class MoveError(Exception):
    """The move cannot start (Prima not set up, the actor cannot add posts, ...)."""


class Refused(Exception):
    """Prima answered a call with a refusal (its own words)."""


@dataclass
class Group:
    """One Prima added post for one office added post (one per company for a company post)."""

    company_id: str | None
    company: str
    holders: list[client.StaffRecord]
    existing: client.PostCustom | None = None
    upstream_id: str | None = None
    put_in: list[client.StaffRecord] = field(default_factory=list)
    put: list[str] = field(default_factory=list)  # names put in (applied)


@dataclass
class Line:
    """One office added post: what the move does with it."""

    position_id: str
    title: str
    like: str
    under: str
    action: str  # create | partly there | there | moved | skip
    groups: list[Group] = field(default_factory=list)
    notes: list[str] = field(default_factory=list)  # why it is not (all) moved
    info: list[str] = field(default_factory=list)  # said, but it moves
    role: str = ""  # the office role that goes with it
    label: str = ""
    duties: list[str] = field(default_factory=list)
    reports_to: str = ""
    done: bool = False


@dataclass
class Result:
    actor: str
    lines: list[Line]
    applied: bool

    def table(self) -> str:
        head = ("Office post", "Works like", "Company", "Action", "Prima id", "Put in", "Notes")
        rows: list[tuple[str, ...]] = []
        for ln in self.lines:
            groups = ln.groups or [Group(None, "", [])]
            for i, g in enumerate(groups):
                ids = g.upstream_id or (g.existing.id if g.existing else "(new)")
                who = ", ".join(g.put or [h.name for h in g.put_in]) or "-"
                rows.append(
                    (
                        ln.title if i == 0 else "",
                        ln.like if i == 0 else "",
                        g.company or "-",
                        ln.action if i == 0 else "",
                        ids if ln.action != "skip" else "-",
                        who,
                        "; ".join([*ln.notes, *ln.info]) if i == 0 else "",
                    )
                )
        widths = [
            min(40, max(len(h), *(len(r[i]) for r in rows))) if rows else len(h)
            for i, h in enumerate(head)
        ]

        def fmt(r: tuple[str, ...]) -> str:
            cells = [
                (c if len(c) <= widths[i] or i == len(r) - 1 else c[: widths[i] - 1] + "~")
                for i, c in enumerate(r)
            ]
            return " | ".join(c.ljust(widths[i]) for i, c in enumerate(cells)).rstrip()

        out = [fmt(head), "-+-".join("-" * w for w in widths)]
        out += [fmt(r) for r in rows]
        return "\n".join(out)

    def summary(self) -> str:
        by: dict[str, int] = {}
        for ln in self.lines:
            by[ln.action] = by.get(ln.action, 0) + 1
        made = sum(1 for ln in self.lines if ln.done)
        parts = ", ".join(f"{n} {k}" for k, n in sorted(by.items())) or "no office added posts"
        mode = "APPLIED" if self.applied else "DRY RUN (nothing changed)"
        return f"{mode}: {parts}; {made} moved now. Acting in Prima as {self.actor}."


# ---------------------------------------------------------------- Prima, as the actor


async def _prima(method: str, path: str, actor: str, body: dict[str, Any] | None = None) -> Any:
    raw = json.dumps(body, separators=(",", ":")).encode() if body is not None else b""
    ans = await client._send(method, path, actor, "person", raw, "")
    if ans.status >= 300:
        try:
            got = ans.json()
            msg = got.get("message") if isinstance(got, dict) else None
        except ValueError:
            msg = None
        raise Refused(str(msg or f"Prima answered {ans.status}"))
    return ans.json() if ans.body else None


def _tidy(v: object) -> str:
    return " ".join(str(v or "").split())


def _duties(text: str | None, like_label: str) -> list[str]:
    lines = [_tidy(x)[:DUTY_MAX] for x in (text or "").splitlines()]
    lines = [x for x in lines if x][:MAX_DUTIES]
    return lines or [f"Works like {like_label}."]


def _order(positions: list[OrgPosition]) -> list[OrgPosition]:
    """Posts above first: a post that reports to another added post comes after it."""
    ids = {p.id for p in positions}
    out: list[OrgPosition] = []
    placed: set[str] = set()
    rest = sorted(positions, key=lambda p: (p.title.lower(), p.id))
    while rest:
        nxt = []
        for p in rest:
            up = post_roles._tag(p.aliases, "under")
            parent = up[len(post_roles.CUSTOM_PREFIX) :] if up.startswith("custom:") else ""
            if parent in ids and parent not in placed and parent != p.id:
                nxt.append(p)
            else:
                out.append(p)
                placed.add(p.id)
        if len(nxt) == len(rest):  # a loop: keep the order as it is
            out += nxt
            break
        rest = nxt
    return out


async def run(
    db: AsyncSession, ws_id: str, *, apply: bool = False, actor: str | None = None
) -> Result:
    if not client.enabled(ws_id):
        raise MoveError("Prima is not set up for this workspace (AGENTIC_PRIMA_URL and secret).")
    if not actor:
        top = await client.top_record()
        if top is None:
            raise MoveError("Prima has no CEO record to act as. Name one with --actor <Prima id>.")
        actor = top.id
    m = await _prima("GET", "/api/org/posts", actor)
    customs_info = (m or {}).get("customs") or {}
    if not customs_info.get("installed"):
        raise MoveError(
            "Adding posts is not switched on in Prima (module custom-posts-v1). Install it first."
        )
    if not customs_info.get("canSet"):
        raise MoveError(
            f"{actor} cannot add posts in Prima: only the Chief of Staff, the Deputy or the CEO "
            "can. Name one of them with --actor <Prima id>."
        )
    templates = {str(t["key"]): t for t in m.get("templates") or []}
    licensed = {str(c["id"]): str(c["name"]) for c in m.get("companies") or []}
    settable = {str(p["id"]) for p in m.get("people") or []}
    prima_labels = {post_roles.name_key(str(p["label"]["en"])) for p in post_roles.posts().values()}
    staff = [r for r in await client.staff() if not r.closed]
    ups = [c for c in (await client.post_customs() or []) if not c.ended]

    positions = await post_roles.legacy_positions(db, ws_id)
    roles = {
        r.prima_post: r
        for r in (
            await db.scalars(select(CustomRole).where(CustomRole.workspace_id == ws_id))
        ).all()
        if r.prima_post
    }
    # Office post id -> its Prima ids per company (moved before, or now).
    moved: dict[str, dict[str | None, str]] = {}
    for p in positions:
        ids = post_roles.moved_ids(p.aliases)
        if ids:
            moved[p.id] = {next((c.company_id for c in ups if c.id == i), None): i for i in ids}

    lines: list[Line] = []
    for p in _order(positions):
        like = post_roles._tag(p.aliases, "prima")
        under = post_roles._tag(p.aliases, "under")
        ln = Line(p.id, p.title, like, under, "create")
        role = roles.get(f"{post_roles.CUSTOM_PREFIX}{p.id}")
        ln.role = role.name if role else ""
        lines.append(ln)
        done_ids = post_roles.moved_ids(p.aliases)
        if done_ids:
            ln.action = "moved"
            ln.groups = [
                Group(cid, licensed.get(cid or "", cid or ""), [], upstream_id=i)
                for cid, i in moved[p.id].items()
            ]
            continue
        t = templates.get(like)
        label = _tidy(p.title)[: post_roles.NAME_MAX].strip()
        if t is None:
            ln.action = "skip"
            ln.notes.append(f"works like '{like}', which a Prima added post cannot use")
            continue
        if len(label) < 2:
            ln.action = "skip"
            ln.notes.append("its name is too short for Prima (2 to 80 characters)")
            continue
        if post_roles.name_key(label) in prima_labels:
            ln.action = "skip"
            ln.notes.append("it has the name of one of Prima's own posts")
            continue
        ln.label = label
        ln.duties = _duties(p.duties, str(t.get("label") or like))
        if len(_tidy(p.title)) > post_roles.NAME_MAX:
            ln.info.append(f"name cut to {post_roles.NAME_MAX} characters")
        if not (p.duties or "").strip():
            ln.info.append("no duties: Prima needs one, so it says what it works like")
        holders = [
            r
            for r in staff
            if r.post == like and r.title.strip().lower() == p.title.strip().lower()
        ]
        groups: dict[str | None, list[client.StaffRecord]] = {}
        if t.get("where") == "office":
            for h in holders:
                cid = next((c for c in h.company_ids if c in licensed), None)
                if cid is None:
                    ln.notes.append(f"{h.name} is in no licensed company")
                    continue
                groups.setdefault(cid, []).append(h)
            if not groups and not ln.notes:
                ln.action = "skip"
                ln.notes.append(
                    "a company office post with nobody in it: add it again on Staff posts and "
                    "choose its company"
                )
                continue
        else:
            groups[None] = holders
        for cid, hs in sorted(groups.items(), key=lambda kv: licensed.get(kv[0] or "", "")):
            g = Group(cid, licensed.get(cid or "", ""), hs)
            g.existing = next(
                (
                    c
                    for c in ups
                    if c.company_id == cid
                    and post_roles.name_key(c.label) == post_roles.name_key(label)
                ),
                None,
            )
            if g.existing is not None and g.existing.based_on != like:
                ln.notes.append(
                    f"Prima already has a post named {label}"
                    + (f" in {g.company}" if g.company else "")
                    + f" on the access of '{g.existing.based_on}'"
                )
                continue
            for h in hs:
                if g.existing is not None and h.id in g.existing.holder_ids:
                    continue
                if h.id not in settable:
                    ln.notes.append(f"{h.name}'s post is not set on Staff posts")
                    continue
                g.put_in.append(h)
            ln.groups.append(g)
        if not ln.groups:
            ln.action = "skip"
            continue
        there = [g for g in ln.groups if g.existing is not None]
        if len(there) == len(ln.groups):
            ln.action = "there" if not any(g.put_in for g in ln.groups) else "partly there"
        elif there:
            ln.action = "partly there"
        # Where it reports: a Prima post, the added post above (moved; the one in the same company
        # when there is one), else the post it works like.
        parent = (
            moved.get(under[len(post_roles.CUSTOM_PREFIX) :]) or {}
            if under.startswith(post_roles.CUSTOM_PREFIX)
            else {}
        )

        def reports_to(
            cid: str | None, under: str = under, parent: dict = parent, like: str = like
        ) -> str:
            if under in post_roles.posts():
                return under
            if parent:
                return parent.get(cid) or next(iter(parent.values()))
            return like

        ln.reports_to = reports_to(None)
        if under.startswith(post_roles.CUSTOM_PREFIX) and not parent:
            above = next(
                (x for x in lines if x.position_id == under[len(post_roles.CUSTOM_PREFIX) :]),
                None,
            )
            if apply or above is None or above.action == "skip":
                ln.info.append(f"the added post above is not in Prima: it reports to {like}")
        if not apply:
            continue
        # ------------------------------------------------ apply
        for g in ln.groups:
            try:
                if g.existing is None:
                    got = await _prima(
                        "POST",
                        "/api/org/posts/custom",
                        actor,
                        {
                            "label": label,
                            "basedOn": like,
                            "companyId": g.company_id,
                            "unit": "",
                            "reportsTo": reports_to(g.company_id),
                            "duties": ln.duties,
                            "reason": REASON,
                        },
                    )
                    g.upstream_id = str(got["id"])
                    await audit.record(
                        db,
                        ws_id,
                        ACTOR,
                        "prima.custom_post_added",
                        target=g.upstream_id,
                        after={
                            "label": label,
                            "based_on": like,
                            "company_id": g.company_id,
                            "reports_to": reports_to(g.company_id),
                            "office_position": p.id,
                            "as": actor,
                        },
                    )
                    await db.commit()
                else:
                    g.upstream_id = g.existing.id
                for h in g.put_in:
                    try:
                        await _prima(
                            "POST",
                            "/api/org/posts/custom-hold",
                            actor,
                            {"id": g.upstream_id, "userId": h.id, "reason": REASON},
                        )
                    except (Refused, client.PrimaError) as e:
                        ln.notes.append(f"{h.name} not put in: {e}")
                        continue
                    g.put.append(h.name)
                    await audit.record(
                        db,
                        ws_id,
                        ACTOR,
                        "prima.custom_post_holder",
                        target=g.upstream_id,
                        after={"prima_user": h.id, "office_position": p.id, "as": actor},
                    )
                    await db.commit()
            except (Refused, client.PrimaError) as e:
                where = f" for {g.company}" if g.company else ""
                ln.notes.append(f"Prima refused{where}: {e}")
        ids = [g.upstream_id for g in ln.groups if g.upstream_id]
        moved[p.id] = {g.company_id: g.upstream_id for g in ln.groups if g.upstream_id}
        if ln.notes or len(ids) != len(ln.groups):
            continue  # left as it is: it keeps counting until everything is in Prima
        await _hand_over(db, ws_id, p, role, ids, actor)
        ln.done = True
        ln.action = "moved"
    return Result(actor, lines, apply)


async def _hand_over(
    db: AsyncSession,
    ws_id: str,
    p: OrgPosition,
    role: CustomRole | None,
    ids: list[str],
    actor: str,
) -> None:
    """The office side, in one transaction: the post's office role goes to its Prima post (one
    copy per extra company) and the office position is marked moved (retired, kept)."""
    before = {"aliases": list(p.aliases or []), "role": role.prima_post if role else None}
    roles_after: dict[str, str] = {}
    if role is not None:
        taken = {
            r.prima_post: r
            for r in (
                await db.scalars(
                    select(CustomRole).where(
                        CustomRole.workspace_id == ws_id, CustomRole.prima_post.in_(ids)
                    )
                )
            ).all()
        }
        names = {
            n.lower()
            for n in (
                await db.scalars(select(CustomRole.name).where(CustomRole.workspace_id == ws_id))
            ).all()
        }
        for i, cp in enumerate(ids):
            same = {
                "base_role": role.base_role,
                "grant": list(role.grant or []),
                "revoke": list(role.revoke or []),
                "prima_modules": None if role.prima_modules is None else list(role.prima_modules),
                "prima_add": list(role.prima_add or []),
                "prima_hide": list(role.prima_hide or []),
                "description": role.description or "",
            }
            have = taken.get(cp)
            if have is not None:  # made meanwhile: it takes the office role's settings
                for k, v in same.items():
                    setattr(have, k, v)
                roles_after[cp] = have.id
            elif i == 0:
                role.prima_post = cp
                roles_after[cp] = role.id
            else:
                name = role.name
                n = 2
                while name.lower() in names:
                    name = f"{role.name[: post_roles.NAME_MAX - 6]} ({n})"
                    n += 1
                names.add(name.lower())
                copy = CustomRole(
                    workspace_id=ws_id, name=name, prima_post=cp, created_by=None, **same
                )
                db.add(copy)
                await db.flush()
                roles_after[cp] = copy.id
    p.aliases = [*(p.aliases or []), *(f"{post_roles.MOVED_TAG}:{i}" for i in ids)]
    await audit.record(
        db,
        ws_id,
        ACTOR,
        "org.custom_post_moved",
        target=p.id,
        before=before,
        after={"upstream": ids, "roles": roles_after, "as": actor},
    )
    await db.commit()

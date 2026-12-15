"""P159: custom roles, named by an owner or a global admin, that people follow.

Fitri (2 Dec 2026): "add role, custom role in Members and organization, in case in Prima they are
attached to that role, and then make it we can change the role, and then as long as [we] add the
modules they can [use them]".

A custom role ("Asset Executive", "Site Clerk") is a base office role (core/security.ROLES, never
the owner), office permissions given or taken on top of it, and the Prima screens it opens: all the
base role's Prima role allows with screens added and hidden, or only the screens chosen (the same
choices as one person's Prima access, prima/modules.merged; the Library, Forms and AI reports are
Prima screens too, core/access.docs_given). People follow one (Membership.custom_role_id): their
office role is its base role; their permissions are the base role's, the owner's role access, the
custom role's changes, then their own (core/security.MemberRole); their Prima screens are the
role's unless they have a chosen list of their own, with their own added and hidden ones on top.
Change the role and everyone who follows it has the change from their next click.

- GET    /api/org/custom-roles                every custom role, with how many follow it
                                               (people who manage members read; owners and global
                                               admins change them; IT support asks, held)
- POST   /api/org/custom-roles                a new one
- PUT    /api/org/custom-roles/{id}           change it (a new base role moves everyone who follows
                                               it to that role)
- DELETE /api/org/custom-roles/{id}?replace_with=<id>
                                               delete it: the people who follow it move to another
                                               custom role, or (none named) keep their base role
- POST   /api/members/{id}/custom-role        {custom_role_id | null}: the role one member follows
                                               (members.manage; the ceilings of a role change: never
                                               themselves, never an owner, never above their own)
Every change is audited; IT support's are held for approval (org/held.py: /api/org and
/api/members are held areas).

P179p, roles are Prima posts (prima/post_roles.py): one custom role per Prima post (prima_post),
and (P181c) one per post added on Staff posts, which are Fauzan's (prima.post_customs, "cp-...").
- GET    /api/org/post-roles                  every post with its role, the Prima screens the post
                                               opens and who is in it (same readers as above)
A post role is changed with PUT above (its name stays the post's; the post cannot be changed);
it is never deleted, and people are put in it by setting their post in Prima (the mirror follows).
"""

from typing import Any

from fastapi import APIRouter, BackgroundTasks, Depends, Query, status
from sqlalchemy import func, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession

from ...core.access import AGENTIC, DOCS, docs_given
from ...core.db import get_db
from ...core.security import (
    GRANTABLE,
    LOCKED,
    OWNER_ONLY,
    ROLES,
    effective,
    member_effective,
    role_permissions,
)
from ...models import Branch, CustomRole, Membership, User, Workspace
from ...prima import autolink, client, modules, post_roles
from ...services import audit, events
from ..deps import Principal, api_error, current_principal, require
from ..schemas import (
    CustomRoleDeleted,
    CustomRoleIn,
    CustomRoleOut,
    CustomRoleSaved,
    CustomRolesOut,
    MemberCustomRoleIn,
    MemberOut,
    PostHolder,
    PostRoleOut,
    PostRolesOut,
)
from . import members as members_router

router = APIRouter(tags=["custom-roles"])

EDITORS = ("owner", "admin")  # IT support asks (held), an owner or a global admin approves
SHOWN_EDITORS = (*EDITORS, "it_support")
MAX_ROLES = 200
MAX_EVENTS = 300  # live "ask again who you are" nudges per change; the rest follow on next load


def _editor(principal: Principal) -> None:
    if principal.role not in EDITORS:
        raise api_error(
            status.HTTP_403_FORBIDDEN,
            "forbidden",
            "Only owners and global admins change custom roles.",
        )


async def _ws_settings(db: AsyncSession, ws: str) -> dict[str, Any] | None:
    w = await db.get(Workspace, ws)
    return w.settings if w is not None else None


async def _counts(db: AsyncSession, ws: str) -> dict[str, int]:
    rows = await db.execute(
        select(Membership.custom_role_id, func.count())
        .where(Membership.workspace_id == ws, Membership.custom_role_id.is_not(None))
        .group_by(Membership.custom_role_id)
    )
    return {i: n for i, n in rows.all()}


def _out(cr: CustomRole, ws_settings: dict[str, Any] | None, members: int) -> CustomRoleOut:
    chosen, add, hide = modules.custom_lists(cr)
    return CustomRoleOut(
        id=cr.id,
        name=cr.name,
        description=cr.description or "",
        base_role=cr.base_role,  # type: ignore[arg-type]
        grant=sorted(cr.grant or []),
        revoke=sorted(cr.revoke or []),
        prima_modules=chosen,
        prima_add=add,
        prima_hide=hide,
        docs_screens=sorted(docs_given(AGENTIC, cr.base_role, None, None, cr)),
        effective=sorted(member_effective(cr.base_role, ws_settings, None, cr)),
        members=members,
        created_at=cr.created_at,
        updated_at=cr.updated_at,
        prima_post=cr.prima_post,
    )


async def _role(db: AsyncSession, ws: str, role_id: str) -> CustomRole:
    cr = await db.get(CustomRole, role_id)
    if cr is None or cr.workspace_id != ws:
        raise api_error(
            status.HTTP_404_NOT_FOUND, "custom_role_not_found", "That custom role is not here."
        )
    return cr


def _state(cr: CustomRole) -> dict[str, Any]:
    return {
        "name": cr.name,
        "description": cr.description,
        "base_role": cr.base_role,
        "grant": list(cr.grant or []),
        "revoke": list(cr.revoke or []),
        "prima_modules": cr.prima_modules,
        "prima_add": list(cr.prima_add or []),
        "prima_hide": list(cr.prima_hide or []),
    }


def _clean(principal: Principal, body: CustomRoleIn) -> dict[str, Any]:
    """The role as saved, or the refusal: a base role below the owner that the editor may give,
    known grantable permissions (never both), known Prima screens (never both added and hidden),
    and nothing more than the editor has themselves."""
    name = " ".join(body.name.split())
    if not name:
        raise api_error(
            status.HTTP_422_UNPROCESSABLE_CONTENT, "name_required", "Give the role a name."
        )
    if body.base_role == "owner":
        raise api_error(
            status.HTTP_422_UNPROCESSABLE_CONTENT,
            "owner_base",
            "A custom role cannot be built on the owner role.",
        )
    bad = [p for p in [*body.grant, *body.revoke] if p not in GRANTABLE]
    if bad:
        raise api_error(
            status.HTTP_422_UNPROCESSABLE_CONTENT,
            "bad_permission",
            "These permissions cannot be given or taken: {names}.",
            names=", ".join(sorted(set(bad))[:5]),
        )
    if set(body.grant) & set(body.revoke):
        raise api_error(
            status.HTTP_422_UNPROCESSABLE_CONTENT,
            "grant_and_revoke",
            "A permission cannot be both given and taken away.",
        )
    known = set(modules.kept_ids())
    screens = [*(body.prima_modules or []), *body.prima_add, *body.prima_hide]
    if any(v not in known for v in screens):
        raise api_error(
            status.HTTP_422_UNPROCESSABLE_CONTENT, "bad_module", "Pick Prima screens from the list."
        )
    if set(body.prima_add) & set(body.prima_hide):
        raise api_error(
            status.HTTP_422_UNPROCESSABLE_CONTENT,
            "add_and_hide",
            "A Prima screen cannot be both added and hidden.",
        )
    # Kept as given (not against the defaults): the owner's role access may have taken from
    # the base role what the custom role gives back.
    grant, revoke = sorted(set(body.grant)), sorted(set(body.revoke))
    chosen = modules.clean(body.prima_modules) if body.prima_modules is not None else None
    add, hide = (
        modules.screens_of({"add": body.prima_add, "hide": body.prima_hide})
        if chosen is None
        else ([], [])
    )
    clean = {
        "name": name,
        "description": body.description.strip(),
        "base_role": body.base_role,
        "grant": grant,
        "revoke": revoke,
        "prima_modules": chosen,
        "prima_add": add,
        "prima_hide": hide,
    }
    _within_own(principal, clean)
    return clean


def _within_own(principal: Principal, role: dict[str, Any] | CustomRole) -> None:
    """Nobody makes or gives a custom role with more than their own access: its base role (as
    a role change, members.within_own), its permissions and its Prima screens."""
    get = role.get if isinstance(role, dict) else (lambda k: getattr(role, k))
    base_role = get("base_role")
    if not members_router.within_own(principal, base_role):
        raise api_error(
            status.HTTP_403_FORBIDDEN,
            "more_access",
            "You cannot give or change a role that has more access than your own.",
        )
    if principal.role != "owner":
        perms = (role_permissions(base_role) | set(get("grant") or ())) - set(get("revoke") or ())
        mine = set(role_permissions(principal.role)) | {"team.manage"}
        if not perms - members_router._PERSONAL - OWNER_ONLY - LOCKED <= mine:
            raise api_error(
                status.HTTP_403_FORBIDDEN,
                "more_access",
                "You can give only the permissions you have yourself.",
            )
        own = principal.prima_modules
        if own is not None:
            keep = set(own) | set(modules.ALWAYS)
            chosen = get("prima_modules")
            if chosen is None or not set(chosen) <= keep or not set(get("prima_add") or ()) <= keep:
                raise api_error(
                    status.HTTP_403_FORBIDDEN,
                    "more_access",
                    "You can give only the Prima screens you have yourself.",
                )


async def _followers(db: AsyncSession, ws: str, role_id: str) -> list[Membership]:
    return list(
        (
            await db.scalars(
                select(Membership).where(
                    Membership.workspace_id == ws, Membership.custom_role_id == role_id
                )
            )
        ).all()
    )


async def _nudge(ws: str, user_ids: list[str]) -> None:
    """Their open office (and Prima's frame) asks again who they are (P150's event)."""
    for uid in user_ids[:MAX_EVENTS]:
        await events.publish(ws, "member.access", {"user_id": uid})


# ---------------------------------------------------------------- the roles


@router.get("/api/org/custom-roles")
async def list_roles(
    principal: Principal = Depends(require("members.manage")),
    db: AsyncSession = Depends(get_db),
) -> CustomRolesOut:
    ws = principal.workspace_id
    rows = (
        await db.scalars(
            select(CustomRole)
            .where(CustomRole.workspace_id == ws)
            .order_by(func.lower(CustomRole.name), CustomRole.id)
        )
    ).all()
    counts = await _counts(db, ws)
    settings = await _ws_settings(db, ws)
    return CustomRolesOut(
        roles=[_out(cr, settings, counts.get(cr.id, 0)) for cr in rows],
        can_edit=principal.role in SHOWN_EDITORS,
        grantable=sorted(GRANTABLE),
        bases={r: sorted(effective(r, settings)) for r in ROLES if r != "owner"},
        givable=sorted(
            GRANTABLE
            if principal.role == "owner"
            else (set(role_permissions(principal.role)) | {"team.manage"}) & GRANTABLE
        ),
    )


# ---------------------------------------------------------------- P179p: the posts' roles

# Levels a post may be based on: the owner, global admin and IT support are the office's own.
POST_LEVELS = tuple(r for r in ROLES if r not in ("owner", "admin", "it_support"))


@router.get("/api/org/post-roles")
async def list_post_roles(
    principal: Principal = Depends(require("members.manage")),
    db: AsyncSession = Depends(get_db),
) -> PostRolesOut:
    """Every Prima post with its office role (made when missing), the Prima screens the post
    opens by Prima's own menu rule, and the people in it."""
    ws = principal.workspace_id
    upstream = await post_roles.read_upstream()
    roles = await post_roles.ensure(db, ws, upstream)
    await db.commit()
    customs = await post_roles.custom_posts(db, ws, upstream)
    settings = await _ws_settings(db, ws)
    ids = [r.id for r in roles.values()]
    people: dict[str, list[PostHolder]] = {}
    if ids:
        rows = await db.execute(
            select(Membership.custom_role_id, User.id, User.name)
            .join(User, User.id == Membership.user_id)
            .where(
                Membership.workspace_id == ws,
                Membership.custom_role_id.in_(ids),
                User.hidden.is_(False),
            )
            .order_by(func.lower(User.name))
        )
        for rid, uid, name in rows.all():
            people.setdefault(rid, []).append(PostHolder(id=uid, name=name))
    table = post_roles.posts()
    # P181c: a Prima added post for one company shows that company (the office's branch name).
    cmap = client.company_map(await db.get(Workspace, ws))
    names = {
        b.id: b.name
        for b in (
            await db.scalars(
                select(Branch).where(Branch.workspace_id == ws, Branch.id.in_(list(cmap)))
            )
        ).all()
    }
    company_name = {pid: names[bid] for bid, pid in cmap.items() if bid in names}
    out: list[PostRoleOut] = []
    for key, p in table.items():
        r = roles.get(key)
        if r is None:
            continue
        out.append(
            PostRoleOut(
                key=key,
                label=dict(p["label"]),
                group=str(p["group"]),
                unit=str(p.get("unit") or ""),
                role=_out(r, settings, len(people.get(r.id, []))),
                views=list(p["views"]),
                holders=people.get(r.id, []),
            )
        )
    for c in customs:
        r = roles.get(c.key)
        if r is None:
            continue
        like = table.get(c.like)
        out.append(
            PostRoleOut(
                key=c.key,
                label={"en": c.title, "ms": c.title},
                group="added",
                unit=" · ".join(
                    x
                    for x in (
                        c.unit or (str(like["unit"]) if like else ""),
                        company_name.get(c.company_id or "", c.company_id or ""),
                    )
                    if x
                ),
                works_like=c.like,
                under=c.under or None,
                role=_out(r, settings, len(people.get(r.id, []))),
                views=list(like["views"]) if like else [],
                holders=people.get(r.id, []),
            )
        )
    return PostRolesOut(
        posts=out,
        can_edit=principal.role in SHOWN_EDITORS,
        grantable=sorted(GRANTABLE),
        bases={r: sorted(effective(r, settings)) for r in POST_LEVELS},
        givable=sorted(
            GRANTABLE
            if principal.role == "owner"
            else (set(role_permissions(principal.role)) | {"team.manage"}) & GRANTABLE
        ),
        levels=list(POST_LEVELS),
        always=list(modules.ALWAYS),
        docs=list(DOCS),
    )


@router.post("/api/org/custom-roles", status_code=status.HTTP_201_CREATED)
async def create_role(
    body: CustomRoleIn,
    principal: Principal = Depends(current_principal),
    db: AsyncSession = Depends(get_db),
) -> CustomRoleSaved:
    _editor(principal)
    ws = principal.workspace_id
    clean = _clean(principal, body)
    n = await db.scalar(
        select(func.count()).select_from(CustomRole).where(CustomRole.workspace_id == ws)
    )
    if (n or 0) >= MAX_ROLES:
        raise api_error(
            status.HTTP_422_UNPROCESSABLE_CONTENT,
            "too_many_roles",
            "A workspace can have up to {n} custom roles.",
            n=MAX_ROLES,
        )
    await _name_free(db, ws, clean["name"])
    cr = CustomRole(workspace_id=ws, created_by=principal.user.id, **clean)
    db.add(cr)
    await db.flush()
    await audit.record(db, ws, principal.actor, "custom_role.created", target=cr.id, after=clean)
    await _commit(db)
    await db.refresh(cr)
    return CustomRoleSaved(role=_out(cr, await _ws_settings(db, ws), 0), affected=0)


async def _name_free(db: AsyncSession, ws: str, name: str, but: str | None = None) -> None:
    q = select(CustomRole.id).where(
        CustomRole.workspace_id == ws, func.lower(CustomRole.name) == name.lower()
    )
    if but:
        q = q.where(CustomRole.id != but)
    if await db.scalar(q):
        raise api_error(
            status.HTTP_409_CONFLICT,
            "custom_role_exists",
            "A custom role with that name is here already.",
        )


async def _commit(db: AsyncSession) -> None:
    try:
        await db.commit()
    except IntegrityError as e:  # two saves of the same name at once
        await db.rollback()
        raise api_error(
            status.HTTP_409_CONFLICT,
            "custom_role_exists",
            "A custom role with that name is here already.",
        ) from e


@router.put("/api/org/custom-roles/{role_id}")
async def update_role(
    role_id: str,
    body: CustomRoleIn,
    principal: Principal = Depends(current_principal),
    db: AsyncSession = Depends(get_db),
) -> CustomRoleSaved:
    _editor(principal)
    ws = principal.workspace_id
    cr = await _role(db, ws, role_id)
    _within_own(principal, cr)  # nobody changes a role above their own
    clean = _clean(principal, body)
    if cr.prima_post:
        # P179p: a post's role keeps the post's name (Prima names it; post_roles.ensure), and
        # its level is one a post may have (never global admin or IT support).
        clean["name"] = cr.name
        if clean["base_role"] not in POST_LEVELS:
            raise api_error(
                status.HTTP_422_UNPROCESSABLE_CONTENT,
                "post_level",
                "A post cannot give global admin or IT support. Give those to the person on "
                "their page.",
            )
    await _name_free(db, ws, clean["name"], but=cr.id)
    before = _state(cr)
    followers = await _followers(db, ws, cr.id)
    if clean == before:
        return CustomRoleSaved(
            role=_out(cr, await _ws_settings(db, ws), len(followers)), affected=len(followers)
        )
    if clean["base_role"] != cr.base_role:
        # Everyone who follows it moves to the new base role (every rule of a role change).
        for m in followers:
            if m.role != clean["base_role"]:
                await members_router.change_access(
                    db,
                    principal,
                    m.user_id,
                    clean["base_role"],
                    m.branch_id,
                    m.department_id,
                    m.branch_ids,
                    keep_custom=True,
                )
    for k, v in clean.items():
        setattr(cr, k, v)
    await audit.record(
        db,
        ws,
        principal.actor,
        "custom_role.updated",
        target=cr.id,
        before=before,
        after={**clean, "members": len(followers)},
    )
    await _commit(db)
    await db.refresh(cr)
    uids = [m.user_id for m in followers]
    await _nudge(ws, uids)
    return CustomRoleSaved(role=_out(cr, await _ws_settings(db, ws), len(uids)), affected=len(uids))


@router.delete("/api/org/custom-roles/{role_id}")
async def delete_role(
    role_id: str,
    replace_with: str | None = Query(default=None, max_length=40),
    principal: Principal = Depends(current_principal),
    db: AsyncSession = Depends(get_db),
) -> CustomRoleDeleted:
    """Delete a custom role. The people who follow it move to `replace_with` (another custom
    role), else keep their base office role with no custom role."""
    _editor(principal)
    ws = principal.workspace_id
    cr = await _role(db, ws, role_id)
    if cr.prima_post:
        raise api_error(
            status.HTTP_422_UNPROCESSABLE_CONTENT,
            "post_role",
            "This role is a Prima post, so it stays. Change what it may do instead, or delete "
            "an added post on Staff posts.",
        )
    _within_own(principal, cr)
    target = None
    if replace_with:
        if replace_with == cr.id:
            raise api_error(
                status.HTTP_422_UNPROCESSABLE_CONTENT,
                "same_role",
                "Pick another role for the people who follow this one.",
            )
        target = await _role(db, ws, replace_with)
    followers = await _followers(db, ws, cr.id)
    for m in followers:
        if target is not None:
            await _follow(db, principal, m, target)
        else:
            m.custom_role_id = None
    await audit.record(
        db,
        ws,
        principal.actor,
        "custom_role.deleted",
        target=cr.id,
        before=_state(cr),
        after={
            "moved": [m.user_id for m in followers],
            "moved_to": target.id if target is not None else None,
            "fallback": "custom" if target is not None else "base",
        },
    )
    await db.flush()
    await db.delete(cr)
    await db.commit()
    await _nudge(ws, [m.user_id for m in followers])
    return CustomRoleDeleted(
        deleted=role_id,
        moved=len(followers),
        moved_to=target.id if target is not None else None,
        moved_to_name=target.name if target is not None else None,
        fallback="custom" if target is not None else "base",
    )


# ---------------------------------------------------------------- one member


async def _follow(
    db: AsyncSession,
    principal: Principal,
    m: Membership,
    cr: CustomRole | None,
    branch_id: str | None = None,
    department_id: str | None = None,
    branch_ids: list[str] | None = None,
    placed: bool = False,
) -> bool:
    """`m` follows `cr` (None: no custom role): their office role becomes its base role (every
    rule of a role change). The caller commits. True when the custom role changed."""
    if cr is not None:
        _within_own(principal, cr)
        if m.role != cr.base_role or placed:
            await members_router.change_access(
                db,
                principal,
                m.user_id,
                cr.base_role,
                branch_id if placed else m.branch_id,
                department_id if placed else m.department_id,
                branch_ids if placed else m.branch_ids,
                keep_custom=True,
            )
    new = cr.id if cr is not None else None
    if m.custom_role_id == new:
        return False
    before = m.custom_role_id
    m.custom_role_id = new
    await audit.record(
        db,
        principal.workspace_id,
        principal.actor,
        "member.custom_role_changed",
        target=m.user_id,
        before={"custom_role_id": before},
        after={
            "custom_role_id": new,
            "custom_role": cr.name if cr is not None else None,
            "role": m.role,
        },
    )
    await db.flush()
    return True


@router.post("/api/members/{user_id}/custom-role")
async def set_member_custom_role(
    user_id: str,
    body: MemberCustomRoleIn,
    background: BackgroundTasks,
    principal: Principal = Depends(require("members.manage")),
    db: AsyncSession = Depends(get_db),
) -> MemberOut:
    """The custom role one member follows (null: none; they keep their office role). Picking
    one sets their office role to its base role. `branch_id`, `department_id`, `branch_ids`:
    where they sit when the base role works inside a company (left out: where they are)."""
    ws = principal.workspace_id
    if user_id == principal.user.id:
        raise api_error(
            status.HTTP_400_BAD_REQUEST,
            "self_change",
            "You cannot change your own role. Ask another owner or admin.",
        )
    m = await members_router._membership(db, ws, user_id)
    if not members_router._member_in_scope(principal, m):
        raise api_error(status.HTTP_404_NOT_FOUND, "member_not_found", "That member is not here.")
    if m.role == "owner":
        raise api_error(
            status.HTTP_400_BAD_REQUEST,
            "owner_custom_role",
            "Owners always have everything, so they follow no custom role.",
        )
    cr = await _role(db, ws, body.custom_role_id) if body.custom_role_id else None
    if cr is not None and cr.prima_post:
        raise api_error(
            status.HTTP_422_UNPROCESSABLE_CONTENT,
            "post_role",
            "This role is a Prima post. Put the person in the post (Staff posts, or Change post "
            "on their page); their role follows it.",
        )
    members_router._check_can_touch(principal, m.role, cr.base_role if cr is not None else None)
    placed = bool({"branch_id", "department_id", "branch_ids"} & body.model_fields_set)
    role_before = m.role
    changed = await _follow(
        db, principal, m, cr, body.branch_id, body.department_id, body.branch_ids, placed
    )
    await db.commit()
    if changed or m.role != role_before or placed:
        # P128: their own Prima account follows their office role, after the answer; P150: their
        # open office asks again who they are.
        autolink.later(background, ws, [user_id])
        await events.publish(ws, "member.access", {"user_id": user_id})
    return await members_router._one_out(db, principal, user_id)

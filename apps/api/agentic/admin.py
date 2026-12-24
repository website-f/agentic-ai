"""Operator commands, run inside the api container (docs/RUNBOOK.md):

    docker compose exec api python -m agentic.admin reset-password owner@example.com
    docker compose exec api python -m agentic.admin sessions-revoke owner@example.com
    docker compose exec api python -m agentic.admin reset-2fa owner@example.com
    docker compose exec api python -m agentic.admin make-developer dev@example.com --name "Dev"
    docker compose exec api python -m agentic.admin developer-off dev@example.com
    docker compose exec api python -m agentic.admin make-auditor auditor@audit.com --password '...'
    docker compose exec api python -m agentic.admin stuck-tasks [--fail]
    docker compose exec -e AGENTIC_OLD_MASTER_KEY=... api python -m agentic.admin rotate-master-key
    docker compose exec api python -m agentic.admin rotate-master-key --from-dev
    docker compose exec api python -m agentic.admin memory-backfill [--days 90]
    docker compose exec api python -m agentic.admin pages-backfill [--apply]
    docker compose exec api python -m agentic.admin names-format [--apply]
    docker compose exec api python -m agentic.admin custom-posts-to-prima [--apply] [--actor ID]
    docker compose exec api python -m agentic.admin mailbox-opens [mailbox@company person@email]
    docker compose exec api python -m agentic.admin mailbox-opens mailbox@company --off

mailbox-opens (P217) lets one company mailbox sign in as one person, with Microsoft (the Mega Jaya
main mailbox opens its Company Manager's account). Everyone who can open that mailbox then gets in
as that person, so it is given one mailbox at a time and only on the owner's word. With no names it
lists what is set.
custom-posts-to-prima (P181c) moves the posts added on Staff posts that the office kept itself
(P178) to Prima's own added posts (Fauzan's custom-posts-v1), with their people and their office
role: prima/custom_posts_move.py. Dry run by default (a table of what it would add, take and
skip); --apply does it through Prima's API as Prima's CEO record (or --actor, a Prima account of
the Chief of Staff, the Deputy or the CEO). Run again any time: what is done is skipped.
    docker compose exec api python -m agentic.admin prima-relink [--top ceo@example.com] [--apply]

prima-relink (P181i) moves the owners, admins and developer who opened Prima as its top record
(the CEO's, so they appeared and acted as him) to their own record: their own staff record when the
match is sure (Microsoft account, email, else the only record of their name) or their own Prima
account. Only the top record's own person is linked to it: found by its Microsoft account or email,
or named with --top. Without --apply it changes nothing and prints what it would do, one line per
person. Each change is audited ("prima.relink"); a hidden auditor is never linked (it opens Prima
as its own account), and a developer who chose to open Prima as the top record keeps that choice.

names-format (P197) puts every person's name in one format (Mohd Fitri bin Mansor: core/names.py),
the names saved before the format was kept on every save. Dry run by default.

pages-backfill (P196) counts the pages of the Word files read before Word page counts were kept
(documents/pagecount.py), for the Library analytics' page counts. Dry run by default.

memory-backfill (P180m) writes task episodes for tasks finished in the last N days and builds
entity pages from the facts, so the memory core is useful from day one. No model calls.

rotate-master-key moves every stored secret (provider keys, channel tokens, Google and MCP
credentials, vault logins, the web-push key) from the old master key to the one the app runs
with now (AGENTIC_MASTER_KEY). Only the per-secret data keys are re-wrapped; no secret is
ever decrypted. --from-dev takes the key a dev install derived from its secret key
(AGENTIC_OLD_SECRET_KEY, default the dev one): use it when moving dev data to production.

make-developer (P73) marks the system's developer: an owner of the workspace who also has the
Feedbacks page. A new email gets an account with a one-time password (printed once, changed at
the first sign-in); an existing person is made owner of the workspace. Only this command sets
it, so no one can make themselves a developer from the app.

Every change is written to the audit log as actor `system:admin-cli`.
"""

import argparse
import asyncio
import os
import sys

from sqlalchemy import delete, func, select

from .core import crypto
from .core.config import DEV_SECRET
from .core.db import SessionLocal, engine
from .core.security import hash_password, temp_password
from .models import (
    AIProvider,
    AuthSession,
    Channel,
    Credential,
    CredentialState,
    DocFile,
    GoogleAccount,
    InstanceSecret,
    Integration,
    McpServer,
    Membership,
    MicrosoftAccount,
    PrimaLink,
    Task,
    User,
    Workspace,
)
from .services import audit
from .teams.branches import set_branches

ACTOR = "system:admin-cli"


async def _user(email: str) -> User:
    async with SessionLocal() as db:
        u = await db.scalar(select(User).where(User.email == email.strip().lower()))
    if u is None:
        sys.exit(f"No user with the email {email}.")
    return u


async def reset_password(email: str) -> None:
    u = await _user(email)
    password = temp_password()
    async with SessionLocal() as db:
        user = await db.get(User, u.id)
        assert user is not None
        user.password_hash = hash_password(password)
        user.must_change_password = True
        user.is_active = True
        await db.execute(delete(AuthSession).where(AuthSession.user_id == user.id))
        for m in (await db.scalars(select(Membership).where(Membership.user_id == user.id))).all():
            await audit.record(db, m.workspace_id, ACTOR, "member.password_reset", target=user.id)
        await db.commit()
    print(f"Temporary password for {u.email}: {password}")
    print("They must choose a new one at the next sign-in. All their sessions were ended.")


async def reset_2fa(email: str) -> None:
    """P57: the last owner lost their phone and their recovery codes."""
    from .services import two_factor

    u = await _user(email)
    async with SessionLocal() as db:
        user = await db.get(User, u.id)
        assert user is not None
        two_factor.turn_off(user)
        await db.execute(delete(AuthSession).where(AuthSession.user_id == user.id))
        for m in (await db.scalars(select(Membership).where(Membership.user_id == user.id))).all():
            await audit.record(db, m.workspace_id, ACTOR, "auth.2fa_reset", target=user.id)
        await db.commit()
    print(f"Two-step sign-in is off for {u.email}. All their sessions were ended.")


async def make_developer(email: str, name: str | None, workspace: str | None) -> None:
    """P73: the developer is an owner who also reads and answers feedback."""
    email = email.strip().lower()
    if "@" not in email:
        sys.exit("Give the developer's email address.")
    async with SessionLocal() as db:
        spaces = (await db.scalars(select(Workspace).order_by(Workspace.created_at))).all()
        if workspace:
            spaces = [w for w in spaces if workspace in (w.slug, w.id)]
        if not spaces:
            sys.exit(f"No workspace {workspace}." if workspace else "No workspace yet.")
        if len(spaces) > 1:
            names = ", ".join(w.slug for w in spaces)
            sys.exit(f"More than one workspace ({names}): pick one with --workspace <slug>.")
        ws = spaces[0]
        user = await db.scalar(select(User).where(User.email == email))
        password: str | None = None
        if user is None:
            password = temp_password()
            user = User(
                email=email,
                name=(name or email.split("@")[0]).strip()[:120],
                password_hash=hash_password(password),
                must_change_password=True,
            )
            db.add(user)
            await db.flush()
        elif name:
            user.name = name.strip()[:120]
        user.is_developer = True
        user.is_active = True
        m = await db.get(Membership, (ws.id, user.id))
        before_role = m.role if m else None
        if m is None:
            db.add(Membership(workspace_id=ws.id, user_id=user.id, role="owner"))
        else:
            m.role = "owner"
            set_branches(m, None, [])  # P98: owners sit in no branch
            m.department_id = None
        await db.execute(delete(AuthSession).where(AuthSession.user_id == user.id))
        await audit.record(
            db,
            ws.id,
            ACTOR,
            "member.developer_on",
            target=user.id,
            before={"role": before_role},
            after={"email": email, "role": "owner", "developer": True},
        )
        await db.commit()
    print(f"{email} is the developer of {ws.name} (owner, plus the Feedbacks page).")
    if password:
        print(f"One-time password: {password}")
        print("They choose their own password at the first sign-in.")
    else:
        print("Their password did not change. Their sessions were ended: sign in again.")


async def make_auditor(email: str, password: str, name: str | None, workspace: str | None) -> None:
    """P172: a hidden internal account (an auditor). It signs in with the given password and has an
    owner's access plus the Feedbacks page (same as the developer), but it is kept out of every
    people directory and usage report (Members, the org chart, Sign-in and usage, AI usage, Prima).
    The server's own audit log still records what it does."""
    email = email.strip().lower()
    if "@" not in email:
        sys.exit("Give the auditor's email address.")
    if len(password) < 8:
        sys.exit("Give a password of at least 8 characters.")
    async with SessionLocal() as db:
        spaces = (await db.scalars(select(Workspace).order_by(Workspace.created_at))).all()
        if workspace:
            spaces = [w for w in spaces if workspace in (w.slug, w.id)]
        if not spaces:
            sys.exit(f"No workspace {workspace}." if workspace else "No workspace yet.")
        if len(spaces) > 1:
            names = ", ".join(w.slug for w in spaces)
            sys.exit(f"More than one workspace ({names}): pick one with --workspace <slug>.")
        ws = spaces[0]
        user = await db.scalar(select(User).where(User.email == email))
        created = user is None
        if user is None:
            user = User(
                email=email,
                name=(name or email.split("@")[0]).strip()[:120],
                password_hash=hash_password(password),
            )
            db.add(user)
            await db.flush()
        else:
            if name:
                user.name = name.strip()[:120]
            user.password_hash = hash_password(password)
        user.must_change_password = False  # the password given is theirs to keep
        user.is_active = True
        user.is_developer = True
        user.hidden = True
        m = await db.get(Membership, (ws.id, user.id))
        before_role = m.role if m else None
        if m is None:
            db.add(Membership(workspace_id=ws.id, user_id=user.id, role="owner"))
        else:
            m.role = "owner"
            set_branches(m, None, [])  # owners sit in no branch
            m.department_id = None
        await db.execute(delete(AuthSession).where(AuthSession.user_id == user.id))
        await audit.record(
            db,
            ws.id,
            ACTOR,
            "member.auditor_on",
            target=user.id,
            before={"role": before_role},
            after={"email": email, "role": "owner", "developer": True, "hidden": True},
        )
        await db.commit()
    verb = "created" if created else "updated"
    print(f"{email} is a hidden auditor of {ws.name} ({verb}: owner, developer, hidden).")
    print("They sign in with email and the password you set. They are not shown in any directory")
    print("or usage report. The server's audit log still records what they do.")


async def developer_off(email: str) -> None:
    u = await _user(email)
    async with SessionLocal() as db:
        user = await db.get(User, u.id)
        assert user is not None
        user.is_developer = False
        for m in (await db.scalars(select(Membership).where(Membership.user_id == user.id))).all():
            await audit.record(db, m.workspace_id, ACTOR, "member.developer_off", target=user.id)
        await db.commit()
    print(f"{u.email} is no longer the developer (their role did not change).")


async def revoke_sessions(email: str) -> None:
    u = await _user(email)
    async with SessionLocal() as db:
        n = (await db.execute(delete(AuthSession).where(AuthSession.user_id == u.id))).rowcount  # type: ignore[attr-defined]
        await db.commit()
    print(f"Ended {n} session(s) for {u.email}.")


async def stuck_tasks(fail: bool) -> None:
    """Tasks that look running but whose Temporal workflow is gone (e.g. after a restore)."""
    from temporalio.service import RPCError

    from .agents import runtime
    from .core.temporal import temporal_client

    client = await temporal_client()
    async with SessionLocal() as db:
        rows = (
            await db.scalars(select(Task).where(Task.status.in_(("running", "blocked", "ready"))))
        ).all()
    found = 0
    for t in rows:
        if not t.workflow_id:
            continue
        try:
            d = await client.get_workflow_handle(t.workflow_id).describe()
            open_ = d.status is not None and d.status.name == "RUNNING"
        except RPCError:
            open_ = False
        if open_:
            continue
        found += 1
        print(f"{t.id}  {t.status:8}  {t.title[:60]}  (workflow {t.workflow_id} is not running)")
        if fail:
            await runtime.finish(t.id, "failed", "The run stopped unexpectedly. Start it again.")
    print(f"{found} stuck task(s)" + (" marked failed." if fail and found else "."))


# (model, column, how its associated data is built)
SECRETS = [
    (AIProvider, "api_key_enc", lambda r: r.aad),
    (Channel, "config_enc", lambda r: f"channel:{r.id}"),
    (Integration, "config_enc", lambda r: r.aad),
    (GoogleAccount, "token_enc", lambda r: r.aad),
    (MicrosoftAccount, "token_enc", lambda r: r.aad),
    (McpServer, "auth_header_enc", lambda r: r.aad),
    (Credential, "username_enc", lambda r: r.aad + ":u"),
    (Credential, "password_enc", lambda r: r.aad),
    (CredentialState, "state_enc", lambda r: f"credential_state:{r.credential_id}"),
    (InstanceSecret, "value_enc", lambda r: f"instance_secret:{r.name}"),
    (User, "totp_secret_enc", lambda r: f"user_totp:{r.id}"),  # P57 two-step sign-in
]


async def rotate_master_key(from_dev: bool) -> None:
    if from_dev:
        old = crypto.dev_master_key(os.environ.get("AGENTIC_OLD_SECRET_KEY", DEV_SECRET))
    else:
        raw = os.environ.get("AGENTIC_OLD_MASTER_KEY", "")
        if not raw:
            sys.exit("Set AGENTIC_OLD_MASTER_KEY (base64url), or use --from-dev.")
        old = crypto._b64d(raw)  # noqa: SLF001
    new = crypto._master_key()  # noqa: SLF001 - the key this process runs with
    if old == new:
        sys.exit("The old and the new master key are the same; nothing to do.")
    moved = skipped = 0
    async with SessionLocal() as db:
        for model, column, aad in SECRETS:
            for row in (await db.scalars(select(model))).all():
                token = getattr(row, column)
                if not token:
                    continue
                try:
                    setattr(row, column, crypto.rewrap(token, aad(row), old, new))
                    moved += 1
                except crypto.DecryptError:
                    try:  # already on the new key (a re-run): leave it
                        crypto.decrypt(token, aad(row))
                        skipped += 1
                    except crypto.DecryptError:
                        await db.rollback()
                        sys.exit(
                            f"{model.__tablename__}.{column} of {aad(row)} opens with "
                            "neither key. Nothing was changed."
                        )
        for ws_id in (await db.scalars(select(Workspace.id))).all():
            await audit.record(
                db, ws_id, ACTOR, "secrets.rotate_master_key", after={"moved": moved}
            )
        await db.commit()
    print(f"{moved} secret(s) moved to the new master key, {skipped} already on it.")


async def memory_backfill(days: int) -> None:
    """P180m: episodes for recently finished tasks, and entity pages from the facts, so the
    memory core is useful from the first day instead of after weeks of new work."""
    from .brain import episodes, graph

    async with SessionLocal() as db:
        made = await episodes.backfill(db, days)
        pages = 0
        for ws in (await db.scalars(select(Workspace))).all():
            pages += len(await graph.build(db, ws))
    print(f"{made} task episode(s) written, {pages} entity page(s) written or updated.")


async def names_format(apply: bool) -> None:
    """P197: every person's name in one format (core/names.py); saving runs User's validator."""
    from .core.names import person_name

    async with SessionLocal() as db:
        users = (await db.scalars(select(User).order_by(User.created_at))).all()
        changed = [(u, u.name, person_name(u.name)) for u in users]
        changed = [(u, old, new) for u, old, new in changed if new and new != old]
        for _u, old, new in changed[:40]:
            print(f"- {old!r} -> {new!r}")
        if apply:
            for u, _old, new in changed:
                u.name = new
            await db.commit()
    print(f"{len(changed)} of {len(users)} name(s) {'formatted' if apply else 'to format'}.")
    print("Done." if apply else "Dry run: nothing was changed. Run again with --apply.")


async def pages_backfill(apply: bool) -> None:
    """P196: the pages of Word files read before the reader kept them (files.pages = 0)."""
    from .documents import storage
    from .documents.pagecount import page_count

    word = ("doc", "docx", "docm", "dot", "dotx", "dotm")
    async with SessionLocal() as db:
        ext = func.lower(func.substring(DocFile.name, r"\.([A-Za-z0-9]{1,8})$"))
        ids = (
            await db.scalars(
                select(DocFile.id)
                .where(DocFile.pages == 0, ext.in_(word))
                .order_by(DocFile.created_at)
            )
        ).all()
        found = unknown = failed = pages = 0
        for i, fid in enumerate(ids, 1):
            f = await db.get(DocFile, fid)
            if f is None:
                continue
            try:
                data = await storage.read(db, f)
            except Exception:  # noqa: BLE001 - a file the store lost is reported, not fatal
                failed += 1
                continue
            n = await asyncio.to_thread(page_count, data, f.name)
            if n:
                found, pages = found + 1, pages + n
                if apply:
                    f.pages = n
            else:
                unknown += 1
            if i % 100 == 0:
                if apply:
                    await db.commit()
                print(f"{i}/{len(ids)} read")
        if apply:
            await db.commit()
        else:
            await db.rollback()
    print(
        f"{len(ids)} Word file(s) without pages: {found} counted ({pages} pages), "
        f"{unknown} with no page count saved, {failed} could not be read."
    )
    print("Done." if apply else "Dry run: nothing was changed. Run again with --apply.")


async def custom_posts_to_prima(apply: bool, actor: str | None, workspace: str | None) -> None:
    """P181c: the office's own added posts become Prima's (prima/custom_posts_move.py)."""
    from .core.config import settings
    from .prima import custom_posts_move, mirror

    async with SessionLocal() as db:
        spaces = (await db.scalars(select(Workspace).order_by(Workspace.created_at))).all()
        pick = workspace or settings.prima_workspace
        if pick:
            spaces = [w for w in spaces if pick in (w.slug, w.id)]
        if not spaces:
            sys.exit(f"No workspace {pick}." if pick else "No workspace yet.")
        if len(spaces) > 1:
            names = ", ".join(w.slug for w in spaces)
            sys.exit(f"More than one workspace ({names}): pick one with --workspace <slug>.")
        ws = spaces[0]
        await db.commit()
        try:
            res = await custom_posts_move.run(db, ws.id, apply=apply, actor=actor)
        except custom_posts_move.MoveError as e:
            sys.exit(str(e))
    print(res.table())
    print(res.summary())
    if apply and any(ln.done for ln in res.lines):
        await mirror.tick_one(ws.id)  # the office roles follow now, not at the next run
        print("The office roles follow Prima's added posts now (mirror run).")
    elif not apply:
        print("Nothing changed. Run again with --apply to do it.")


async def mailbox_opens(mailbox: str | None, person: str | None, off: bool) -> None:
    """P217: which company mailbox opens whose account (microsoft/signin.MAILBOX_OPENS)."""
    from .core import workspace_settings
    from .microsoft.signin import MAILBOX_OPENS

    async with SessionLocal() as db:
        ws = await _workspace(db, None)
        given = dict((ws.settings or {}).get(MAILBOX_OPENS) or {})
        if mailbox and (person or off):
            box = mailbox.strip().lower()
            taken = await db.scalar(select(User).where(User.email == box))
            if taken is not None and not off:
                sys.exit(f"{box} is the sign-in email of {taken.name}: change that first.")
            before = given.get(box)
            if off:
                given.pop(box, None)
            else:
                u = await db.scalar(select(User).where(User.email == str(person).strip().lower()))
                if u is None or await db.get(Membership, (ws.id, u.id)) is None or not u.is_active:
                    sys.exit(f"{person} is not an active member here.")
                given[box] = u.id
            await audit.record(
                db,
                ws.id,
                ACTOR,
                "member.mailbox_opens",
                target=given.get(box) or before,
                before={"mailbox": box, "opens": before},
                after={"mailbox": box, "opens": given.get(box)},
            )
            await workspace_settings.merge(db, ws.id, {MAILBOX_OPENS: given}, ws)
            await db.commit()
        for box, uid in sorted(given.items()):
            u = await db.get(User, uid)
            print(f"{box} opens the account of {u.name if u else uid}")
        if not given:
            print("No company mailbox opens anyone's account.")


async def _workspace(db, workspace: str | None) -> Workspace:
    spaces = (await db.scalars(select(Workspace).order_by(Workspace.created_at))).all()
    if workspace:
        spaces = [w for w in spaces if workspace in (w.slug, w.id)]
    if not spaces:
        sys.exit(f"No workspace {workspace}." if workspace else "No workspace yet.")
    if len(spaces) > 1:
        names = ", ".join(w.slug for w in spaces)
        sys.exit(f"More than one workspace ({names}): pick one with --workspace <slug>.")
    return spaces[0]


async def relink_top_people(
    db, ws_id: str, *, apply: bool, top_email: str | None = None
) -> list[dict[str, str]]:
    """P181i: one row per owner, admin or developer of the workspace: {name, role, before, after,
    top ("yes" when they are, or are now linked to, the top record)}.
    `apply` False changes nothing. See prima-relink in this module's docstring."""
    from .prima import client as prima
    from .prima import people as prima_people

    records = prima.matchable(await prima.staff())
    top = prima.top_of(records)
    ws = await db.get(Workspace, ws_id)
    borrowing = prima.borrowers(ws)
    named_top: str | None = None
    if top_email:
        u = await db.scalar(select(User).where(User.email == top_email.strip().lower()))
        if u is None or await db.get(Membership, (ws_id, u.id)) is None:
            raise ValueError(f"No member with the email {top_email}.")
        if top is None:
            raise ValueError("Prima has no top record (CEO or COO) to link.")
        named_top = u.id
    rows = (
        await db.execute(
            select(Membership.user_id, User.name, User.hidden, User.is_developer, Membership.role)
            .join(User, User.id == Membership.user_id)
            .where(Membership.workspace_id == ws_id, User.is_active.is_(True))
            .order_by(User.name)
        )
    ).all()
    top_name = f"{top.name}'s record ({(top.top or 'ceo').upper()})" if top else "the top record"
    rows = [r for r in rows if r[4] in prima.TOP_ROLES or (r[3] and r[4] == "owner")]
    persons = await prima_people.people(db, ws_id)
    linked = {p.user_id: p.link.prima_user_id for p in persons if p.link}
    # First let go of every link to the top record that is not surely its holder's (an old link
    # by name, say), so the real top person can take it below. Dry, only in this session (the
    # caller rolls it back).
    let_go: set[str] = set()
    if top is not None:
        for p in persons:
            if (
                p.user_id in {r[0] for r in rows}
                and linked.get(p.user_id) == top.id
                and p.user_id != named_top
                # A link a person or this command set (--top) stays; only a guessed one goes.
                and str(getattr(p.link, "linked_by", "") or "").startswith("auto:")
                and not prima.verified_top(p, top, persons)
            ):
                let_go.add(p.user_id)
                if apply:
                    await prima_people.set_link(db, ws_id, p.user_id, None, ACTOR)
                else:
                    await db.execute(
                        delete(PrimaLink).where(
                            PrimaLink.workspace_id == ws_id, PrimaLink.user_id == p.user_id
                        )
                    )
    out: list[dict[str, str]] = []
    for uid, name, hidden, dev, role in rows:
        m = await db.get(Membership, (ws_id, uid))
        assert m is not None
        persons = await prima_people.people(db, ws_id)
        me = next((p for p in persons if p.user_id == uid), None)
        link = me.link if me else None
        chose_own = prima.opens_own(m)
        if chose_own:
            before = "their own Prima account (the developer's choice)"
        elif uid in borrowing and dev and not hidden:
            before = f"{top_name}, by their own choice"
        elif top is not None and linked.get(uid) == top.id:
            before = f"{top_name} (linked)"
        else:
            before = f"{top_name} (as every owner and admin until P181i)"
        if hidden:
            if apply and uid in borrowing:
                await prima.set_opens_as(db, m, "own", m.prima_department, ACTOR)
            after = "its own Prima account on its next Prima open (hidden: not linked now)"
        elif chose_own:
            after = "unchanged"
        elif uid in borrowing and dev:
            after = f"unchanged: keeps {top_name} by choice, with the banner and a way back"
        elif named_top == uid:
            assert top is not None
            if link is not None and link.prima_user_id == top.id:
                after = f"{top_name}: already linked"
            else:
                if apply:
                    await prima_people.set_link(db, ws_id, uid, top, ACTOR)
                after = f"{top_name}: linked (named with --top)"
        else:
            try:
                _, how = await prima.ensure(db, ws_id, uid, records=records, dry=not apply)
            except prima.PrimaError as e:
                await db.rollback()
                after = f"refused: {e.message} ({e.code or e.status})"
            else:
                after = {
                    "top": f"{top_name}: it is theirs (its Microsoft account or email)",
                    "already": "already linked to their own record",
                    "refreshed": "their own Prima account, brought up to date",
                    "microsoft": "their own staff record (by Microsoft account)",
                    "email": "their own staff record (by email)",
                    "name": "their own staff record (by name)",
                    "account": "their own Prima account (no staff record of theirs found)",
                }.get(how, how)
            if uid in let_go:
                after = f"unlinked from the top record (not surely theirs), then {after}"
        is_top = after.startswith(f"{top_name}:") and top is not None
        out.append({"name": name, "role": role, "before": before, "after": after,
                    "top": "yes" if is_top else ""})  # fmt: skip
        if apply and after != "unchanged" and not after.startswith("refused"):
            await audit.record(
                db,
                ws_id,
                ACTOR,
                "prima.relink",
                target=uid,
                before={"opens_as": before},
                after={"opens_as": after},
                note="P181i: opens Prima as themselves, not as its top record",
            )
            await db.commit()
    return out


async def prima_relink(workspace: str | None, apply: bool, top_email: str | None) -> None:
    from .i18n import use_lang
    from .prima import client as prima

    async with SessionLocal() as db:
        ws = await _workspace(db, workspace)
        slug = ws.slug  # read now: the rollback below expires the row
        if not prima.enabled(ws.id):
            sys.exit("Prima is not set up on this server (PRIMA_URL, PRIMA_SECRET).")
        with use_lang("en"):
            try:
                rows = await relink_top_people(db, ws.id, apply=apply, top_email=top_email)
            except (ValueError, prima.PrimaError) as e:
                sys.exit(f"Stopped: {e}")
        if not apply:
            await db.rollback()
    print(f"Workspace: {slug}")
    for r in rows:
        print(f"- {r['name']} ({r['role']}): was {r['before']} -> {r['after']}")
    if not any(r["top"] for r in rows):
        print("Nobody here was found to be the top record's own person. If one of them is, run")
        print("again with --top <their sign-in email>.")
    print("Done." if apply else "Dry run: nothing was changed. Run again with --apply.")


def main() -> None:
    ap = argparse.ArgumentParser(prog="python -m agentic.admin")
    sub = ap.add_subparsers(dest="cmd", required=True)
    sub.add_parser("reset-password").add_argument("email")
    sub.add_parser("sessions-revoke").add_argument("email")
    sub.add_parser("reset-2fa").add_argument("email")
    md = sub.add_parser("make-developer")
    md.add_argument("email")
    md.add_argument("--name", default=None)
    md.add_argument("--workspace", default=None, help="slug, when there is more than one")
    sub.add_parser("developer-off").add_argument("email")
    ma = sub.add_parser("make-auditor")
    ma.add_argument("email")
    ma.add_argument("--password", required=True, help="the auditor's sign-in password")
    ma.add_argument("--name", default=None)
    ma.add_argument("--workspace", default=None, help="slug, when there is more than one")
    st = sub.add_parser("stuck-tasks")
    st.add_argument("--fail", action="store_true", help="mark them failed so they can be retried")
    mb = sub.add_parser("memory-backfill")
    mb.add_argument("--days", type=int, default=90, help="tasks finished in the last N days")
    nf = sub.add_parser("names-format")
    nf.add_argument("--apply", action="store_true", help="save the names (default: dry run)")
    pb = sub.add_parser("pages-backfill")
    pb.add_argument("--apply", action="store_true", help="save the counts (default: dry run)")
    cp = sub.add_parser("custom-posts-to-prima")
    cp.add_argument("--apply", action="store_true", help="do it (default: a dry run)")
    cp.add_argument("--actor", default=None, help="the Prima account to act as (default: CEO)")
    cp.add_argument("--workspace", default=None, help="slug, when there is more than one")
    mo = sub.add_parser("mailbox-opens")
    mo.add_argument("mailbox", nargs="?", default=None)
    mo.add_argument("person", nargs="?", default=None, help="sign-in email of the person")
    mo.add_argument("--off", action="store_true", help="this mailbox no longer signs in")
    pr = sub.add_parser("prima-relink")
    pr.add_argument("--workspace", default=None, help="slug, when there is more than one")
    pr.add_argument("--top", default=None, help="sign-in email of the top record's own person")
    pr.add_argument("--apply", action="store_true", help="make the changes (default: dry run)")
    rk = sub.add_parser("rotate-master-key")
    rk.add_argument("--from-dev", action="store_true", help="the old key is a dev install's")
    a = ap.parse_args()

    async def run() -> None:
        try:
            if a.cmd == "reset-password":
                await reset_password(a.email)
            elif a.cmd == "sessions-revoke":
                await revoke_sessions(a.email)
            elif a.cmd == "reset-2fa":
                await reset_2fa(a.email)
            elif a.cmd == "make-developer":
                await make_developer(a.email, a.name, a.workspace)
            elif a.cmd == "developer-off":
                await developer_off(a.email)
            elif a.cmd == "make-auditor":
                await make_auditor(a.email, a.password, a.name, a.workspace)
            elif a.cmd == "prima-relink":
                await prima_relink(a.workspace, a.apply, a.top)
            elif a.cmd == "mailbox-opens":
                await mailbox_opens(a.mailbox, a.person, a.off)
            elif a.cmd == "memory-backfill":
                await memory_backfill(a.days)
            elif a.cmd == "names-format":
                await names_format(a.apply)
            elif a.cmd == "pages-backfill":
                await pages_backfill(a.apply)
            elif a.cmd == "custom-posts-to-prima":
                await custom_posts_to_prima(a.apply, a.actor, a.workspace)
            elif a.cmd == "rotate-master-key":
                await rotate_master_key(a.from_dev)
            else:
                await stuck_tasks(a.fail)
        finally:
            await engine.dispose()

    asyncio.run(run())


if __name__ == "__main__":
    main()

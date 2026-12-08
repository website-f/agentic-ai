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
    docker compose exec api python -m agentic.admin custom-posts-to-prima [--apply] [--actor ID]

custom-posts-to-prima (P181c) moves the posts added on Staff posts that the office kept itself
(P178) to Prima's own added posts (Fauzan's custom-posts-v1), with their people and their office
role: prima/custom_posts_move.py. Dry run by default (a table of what it would add, take and
skip); --apply does it through Prima's API as Prima's CEO record (or --actor, a Prima account of
the Chief of Staff, the Deputy or the CEO). Run again any time: what is done is skipped.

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

from sqlalchemy import delete, select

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
    GoogleAccount,
    InstanceSecret,
    Integration,
    McpServer,
    Membership,
    MicrosoftAccount,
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
    cp = sub.add_parser("custom-posts-to-prima")
    cp.add_argument("--apply", action="store_true", help="do it (default: a dry run)")
    cp.add_argument("--actor", default=None, help="the Prima account to act as (default: CEO)")
    cp.add_argument("--workspace", default=None, help="slug, when there is more than one")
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
            elif a.cmd == "memory-backfill":
                await memory_backfill(a.days)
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

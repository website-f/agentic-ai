"""P155: sign-in and usage: who signed in, who uses the system, for how long, and who cannot get in.

Fitri (1 Dec 2026): "in prima add one page to list out all users, and then their status of logged
in, which can log in already and actually used this and their screen time and their logs, and then
who are not used this system yet, and then who are having issues on logging in".

- users.last_seen_at: the last time their screen was in use (a heartbeat from the office or Prima,
  api/routers/signin_usage.py), kept at most every few minutes.
- signin_attempts: every sign-in try, good or bad, at the real decision points (password, emailed
  password, two-step code, Microsoft, password reset). Never a password or a code: the email, who
  it was when known, the address and browser, the way and a short reason code. Kept 180 days.
- user_activity_daily: screen time per person per day (workspace local day): one minute for each
  heartbeat sent while they really used the screen, and their Prima calls.
- audit_log(workspace_id, target, ts): one person's sign-in history (auth.* rows) without a scan.

Revision ID: 0093
Revises: 0092
Create Date: 2026-12-01 18:00:00
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "0093"
down_revision: str | None = "0092"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.add_column("users", sa.Column("last_seen_at", sa.DateTime(timezone=True), nullable=True))

    op.create_table(
        "signin_attempts",
        sa.Column("id", sa.BigInteger(), primary_key=True, autoincrement=True),  # bigserial
        sa.Column(
            "ts", sa.DateTime(timezone=True), nullable=False, server_default=sa.text("now()")
        ),
        sa.Column(
            "workspace_id",
            sa.String(40),
            sa.ForeignKey("workspaces.id", ondelete="CASCADE"),
            nullable=True,
        ),
        sa.Column("email", sa.String(320), nullable=False, server_default=""),
        sa.Column(
            "user_id", sa.String(40), sa.ForeignKey("users.id", ondelete="SET NULL"), nullable=True
        ),
        sa.Column("ip", sa.String(64), nullable=True),
        sa.Column("user_agent", sa.String(200), nullable=True),
        sa.Column("method", sa.String(16), nullable=False),
        sa.Column("ok", sa.Boolean(), nullable=False),
        sa.Column("reason", sa.String(40), nullable=False, server_default=""),
        sa.CheckConstraint(
            "method IN ('password', 'code', '2fa', 'microsoft', 'reset')",
            name="ck_signin_attempts_method",
        ),
    )
    op.create_index("ix_signin_attempts_ws_ts", "signin_attempts", ["workspace_id", "ts"])
    op.create_index("ix_signin_attempts_user_ts", "signin_attempts", ["user_id", "ts"])
    op.create_index("ix_signin_attempts_email_ts", "signin_attempts", ["email", "ts"])

    op.create_table(
        "user_activity_daily",
        sa.Column(
            "workspace_id",
            sa.String(40),
            sa.ForeignKey("workspaces.id", ondelete="CASCADE"),
            primary_key=True,
        ),
        sa.Column(
            "user_id",
            sa.String(40),
            sa.ForeignKey("users.id", ondelete="CASCADE"),
            primary_key=True,
        ),
        sa.Column("day", sa.Date(), primary_key=True),
        sa.Column("active_seconds", sa.Integer(), nullable=False, server_default="0"),
        sa.Column("beats", sa.Integer(), nullable=False, server_default="0"),
        sa.Column("first_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("last_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("prima_calls", sa.Integer(), nullable=False, server_default="0"),
        sa.Column("office_calls", sa.Integer(), nullable=False, server_default="0"),
    )
    op.create_index("ix_user_activity_daily_ws_day", "user_activity_daily", ["workspace_id", "day"])

    op.create_index("ix_audit_ws_target_ts", "audit_log", ["workspace_id", "target", "ts"])


def downgrade() -> None:
    op.drop_index("ix_audit_ws_target_ts", table_name="audit_log")
    op.drop_index("ix_user_activity_daily_ws_day", table_name="user_activity_daily")
    op.drop_table("user_activity_daily")
    op.drop_index("ix_signin_attempts_email_ts", table_name="signin_attempts")
    op.drop_index("ix_signin_attempts_user_ts", table_name="signin_attempts")
    op.drop_index("ix_signin_attempts_ws_ts", table_name="signin_attempts")
    op.drop_table("signin_attempts")
    op.drop_column("users", "last_seen_at")

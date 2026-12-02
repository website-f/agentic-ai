"""P170: per-member pay records (salary, allowances, bonuses, deductions).

Fitri (2 Dec 2026): "in Members and organization (Prima side), add a file uploader button: upload
a file, or ask AI to search the Library; the file must be fully flexible (any format, any
sheet/tab is read); its purpose is to add more tabs/sections in each user's profile page for
their salary (can be manually edited), their bonuses and all."

- member_pay_items: one pay line of one member: its kind (basic, allowance, bonus, deduction,
  other), label, amount and currency, the month it takes effect, how often it is paid (monthly,
  once, yearly), a note, where it came from (typed in, a file uploaded, or a Library file), and
  who added and last changed it. Every change is also in the audit log (member.pay.*).
- Removing someone from a workspace keeps their pay lines (HR records); deleting the user or
  the workspace deletes them.

New table only. Downgrade drops it.

Revision ID: 0096
Revises: 0095
Create Date: 2026-12-02 18:00:00
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "0096"
down_revision: str | None = "0095"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.create_table(
        "member_pay_items",
        sa.Column("id", sa.String(40), primary_key=True),
        sa.Column(
            "workspace_id",
            sa.String(40),
            sa.ForeignKey("workspaces.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column(
            "user_id",
            sa.String(40),
            sa.ForeignKey("users.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column("kind", sa.String(16), nullable=False),
        sa.Column("label", sa.String(120), nullable=False),
        sa.Column("amount", sa.Numeric(14, 2), nullable=False),
        sa.Column("currency", sa.String(3), nullable=False, server_default="MYR"),
        sa.Column("effective_on", sa.Date(), nullable=True),
        sa.Column("period", sa.String(12), nullable=False, server_default="monthly"),
        sa.Column("note", sa.Text(), nullable=False, server_default=""),
        sa.Column("source", sa.String(16), nullable=False, server_default="manual"),
        sa.Column("source_name", sa.String(200), nullable=False, server_default=""),
        sa.Column(
            "source_file_id",
            sa.String(40),
            sa.ForeignKey("files.id", ondelete="SET NULL"),
            nullable=True,
        ),
        sa.Column(
            "created_by",
            sa.String(40),
            sa.ForeignKey("users.id", ondelete="SET NULL"),
            nullable=True,
        ),
        sa.Column(
            "updated_by",
            sa.String(40),
            sa.ForeignKey("users.id", ondelete="SET NULL"),
            nullable=True,
        ),
        sa.Column(
            "created_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()
        ),
        sa.Column(
            "updated_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()
        ),
        sa.CheckConstraint(
            "kind IN ('basic', 'allowance', 'bonus', 'deduction', 'other')",
            name="ck_member_pay_items_kind",
        ),
        sa.CheckConstraint(
            "period IN ('monthly', 'once', 'yearly')", name="ck_member_pay_items_period"
        ),
        sa.CheckConstraint(
            "source IN ('manual', 'file', 'library')", name="ck_member_pay_items_source"
        ),
        sa.CheckConstraint("amount >= 0", name="ck_member_pay_items_amount"),
    )
    op.create_index("ix_member_pay_items_ws_user", "member_pay_items", ["workspace_id", "user_id"])


def downgrade() -> None:
    op.drop_index("ix_member_pay_items_ws_user", table_name="member_pay_items")
    op.drop_table("member_pay_items")

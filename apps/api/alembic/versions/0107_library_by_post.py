"""P212 (Fitri, 22 Dec 2026: "all users are able to see within their company assigned only ...
adjust the Library access based on the roles ... they can only see what was uploaded by them or
shared to them, add this feature: share files, to whom and from whom").

- memberships.library_area: the part of the Library a member's Prima staff post gives them,
  written by the Prima sync (knowledge/area.py). NULL until its next run.
- file_shares: a file or a folder shared with a person, a unit or a company (read only).
- the Library now has 18 units, not 7: whoever was given "all units" by hand keeps the seven they
  were given (nobody gains a unit from this change).

Additive. Downgrade drops both (the office role decides again, and nothing is shared).

Revision ID: 0107
Revises: 0106
Create Date: 2026-12-22 12:00:00
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects.postgresql import JSONB

revision: str = "0107"
down_revision: str | None = "0106"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.add_column("memberships", sa.Column("library_area", JSONB(), nullable=True))
    op.create_table(
        "file_shares",
        sa.Column("id", sa.String(40), primary_key=True),
        sa.Column(
            "workspace_id",
            sa.String(40),
            sa.ForeignKey("workspaces.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column("file_id", sa.String(40), sa.ForeignKey("files.id", ondelete="CASCADE")),
        sa.Column("folder", sa.String(300)),
        sa.Column("branch_id", sa.String(40), sa.ForeignKey("branches.id", ondelete="CASCADE")),
        sa.Column(
            "department_id", sa.String(40), sa.ForeignKey("departments.id", ondelete="CASCADE")
        ),
        sa.Column("own_only", sa.Boolean(), nullable=False, server_default="false"),
        sa.Column("to_kind", sa.String(10), nullable=False),
        sa.Column("to_id", sa.String(40), nullable=False),
        sa.Column(
            "by_user_id",
            sa.String(40),
            sa.ForeignKey("users.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column("note", sa.String(300), nullable=False, server_default=""),
        sa.Column(
            "created_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()
        ),
        sa.Column(
            "updated_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()
        ),
        sa.CheckConstraint(
            "to_kind IN ('person', 'unit', 'company')", name="ck_file_shares_to_kind"
        ),
        sa.CheckConstraint("(file_id IS NULL) <> (folder IS NULL)", name="ck_file_shares_what"),
    )
    op.create_index("ix_file_shares_to", "file_shares", ["workspace_id", "to_kind", "to_id"])
    op.create_index("ix_file_shares_by", "file_shares", ["workspace_id", "by_user_id"])
    op.create_index("ix_file_shares_file", "file_shares", ["file_id"])
    op.execute(
        """
        UPDATE memberships
        SET library_grants = jsonb_set(library_grants, '{units}',
            '["hr", "audit", "finance", "warehouse_inventory", "asset_prisma", "logistic",
              "ap_administrator"]'::jsonb)
        WHERE jsonb_typeof(library_grants) = 'object' AND library_grants->>'units' = 'all'
        """
    )


def downgrade() -> None:
    op.drop_table("file_shares")
    op.drop_column("memberships", "library_area")

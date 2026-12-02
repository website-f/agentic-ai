"""P170: Library files turned into Prima records, or set aside as "Not a record".

Fitri (2 Dec 2026): "In the Library, users have already uploaded many things, so why are Prima's
pages still empty (Forms too)?" Prima's "From the Library" screen proposes records from Library
files; a file a record was saved from (state "saved"), or that a person marked "Not a record"
("dismissed"), stops showing for the whole workspace (knowledge/record_marks.py).

- library_record_marks: one row per workspace and file (the file's own id; deleting the file or
  the workspace deletes the row), who marked it and when, and the record it filled.

A new table only. Downgrade drops it.

Revision ID: 0098
Revises: 0097
Create Date: 2026-12-02 18:00:00
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "0098"
down_revision: str | None = "0096"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.create_table(
        "library_record_marks",
        sa.Column(
            "workspace_id",
            sa.String(40),
            sa.ForeignKey("workspaces.id", ondelete="CASCADE"),
            primary_key=True,
        ),
        sa.Column(
            "file_id",
            sa.String(40),
            sa.ForeignKey("files.id", ondelete="CASCADE"),
            primary_key=True,
        ),
        sa.Column("state", sa.String(12), nullable=False),
        sa.Column("record_kind", sa.String(40), nullable=False, server_default=""),
        sa.Column("record_id", sa.String(80), nullable=False, server_default=""),
        sa.Column(
            "by_user_id",
            sa.String(40),
            sa.ForeignKey("users.id", ondelete="SET NULL"),
            nullable=True,
        ),
        sa.Column("by_name", sa.String(200), nullable=False, server_default=""),
        sa.Column("at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()),
        sa.CheckConstraint("state IN ('saved', 'dismissed')", name="ck_library_record_marks_state"),
    )
    # The marks of one file are found by its id (cascade on delete).
    op.create_index("ix_library_record_marks_file_id", "library_record_marks", ["file_id"])


def downgrade() -> None:
    op.drop_index("ix_library_record_marks_file_id", table_name="library_record_marks")
    op.drop_table("library_record_marks")

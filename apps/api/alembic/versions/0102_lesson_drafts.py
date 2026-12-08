"""P181m: lesson drafts from the scorecards' weak spots.

Fitri (9 Dec 2026): agents learn from each other, and a scorecard's weak spot becomes lessons a
person approves.

- brain_lesson_drafts: a lesson the nightly dream drafted from an agent's sent-back or failed
  work (the area its scorecard named: send-backs, failures, tool errors), with the episodes it
  came from and short redacted evidence, waiting for a person (or, in the "auto" learning mode,
  the autopilot). Approved, it becomes a normal lesson (brain_facts, source_kind "lesson") and
  the draft keeps the lesson's id.

Shared episodes (agents learning from each other's past tasks) need no schema change: a memory
switch in workspaces.settings["memory"] ("shared_episodes", and "lesson_drafts" for this).

Hangs off workspaces and agents with ON DELETE CASCADE. Downgrade drops the table.

Revision ID: 0102
Revises: 0105
Create Date: 2026-12-09 02:00:00
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op
from pgvector.sqlalchemy import Vector
from sqlalchemy.dialects.postgresql import JSONB

revision: str = "0102"
down_revision: str | None = "0105"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

DIMS = 384


def upgrade() -> None:
    op.create_table(
        "brain_lesson_drafts",
        sa.Column("id", sa.String(40), primary_key=True),
        sa.Column(
            "workspace_id",
            sa.String(40),
            sa.ForeignKey("workspaces.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column(
            "agent_id",
            sa.String(40),
            sa.ForeignKey("agents.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column("branch_id", sa.String(40), nullable=True),
        sa.Column("private", sa.Boolean(), nullable=False, server_default=sa.false()),
        sa.Column("area", sa.String(24), nullable=False),
        sa.Column("topic", sa.String(64), nullable=False),
        sa.Column("text", sa.Text(), nullable=False),
        sa.Column("fields", JSONB(), nullable=False, server_default="{}"),
        sa.Column("episode_ids", JSONB(), nullable=False, server_default="[]"),
        sa.Column("task_ids", JSONB(), nullable=False, server_default="[]"),
        sa.Column("evidence", JSONB(), nullable=False, server_default="[]"),
        sa.Column("embedding", Vector(DIMS), nullable=True),
        sa.Column("status", sa.String(16), nullable=False, server_default="pending"),
        sa.Column("fact_id", sa.String(40), nullable=True),
        sa.Column("decided_by", sa.String(80), nullable=True),
        sa.Column("decided_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("decision_note", sa.Text(), nullable=True),
        sa.Column("day", sa.Date(), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.CheckConstraint(
            "status IN ('pending', 'approved', 'rejected', 'superseded')", name="ck_bld_status"
        ),
    )
    op.create_index(
        "ix_brain_lesson_drafts_ws_status",
        "brain_lesson_drafts",
        ["workspace_id", "status", "created_at"],
    )
    op.create_index(
        "ix_brain_lesson_drafts_agent", "brain_lesson_drafts", ["agent_id", "created_at"]
    )


def downgrade() -> None:
    op.drop_index("ix_brain_lesson_drafts_agent", table_name="brain_lesson_drafts")
    op.drop_index("ix_brain_lesson_drafts_ws_status", table_name="brain_lesson_drafts")
    op.drop_table("brain_lesson_drafts")

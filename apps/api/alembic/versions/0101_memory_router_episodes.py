"""P180m: the memory core gets a router, a feedback loop, episodes, a graph and scorecards.

Fitri (8 Dec 2026): office agents that get smarter on every task, with a memory router and a
memory core better than Obsidian.

- brain_recall_log: one row per automatic recall (task run or chat turn): the route the memory
  router chose (intent, budget per layer), the items it recalled and, once the work is done,
  which of them were actually used. Inspectable; feeds the usage scores.
- brain_item_usage: per recalled item (fact, page, episode) a time-decayed count of recalls and
  of uses. Ranking leans on it; the nightly dream demotes facts recalled often but never used.
- brain_episodes: a compact record of each finished task (goal, tools in order, outcome, the
  person's verdict, send-backs, tool errors, tokens, cost, time), searchable by meaning and
  keyword, recalled for similar new tasks.
- agent_scorecards: per agent per day, the dream's measured numbers (acceptance, send-backs,
  tool errors, retries, cost) and what to improve next.
- brain_links.auto: a link the brain added itself (a page mentioning an entity page's name), next
  to the [[links]] people and agents wrote. The page text is never rewritten.

All new tables hang off workspaces (and agents / tasks) with ON DELETE CASCADE. Downgrade drops
them and the column.

Revision ID: 0101
Revises: 0100
Create Date: 2026-12-08 23:00:00
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op
from pgvector.sqlalchemy import Vector
from sqlalchemy.dialects.postgresql import JSONB, TSVECTOR

revision: str = "0101"
down_revision: str | None = "0100"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

DIMS = 384


def upgrade() -> None:
    op.add_column(
        "brain_links",
        sa.Column("auto", sa.Boolean(), nullable=False, server_default=sa.false()),
    )

    op.create_table(
        "brain_recall_log",
        sa.Column("id", sa.BigInteger(), primary_key=True, autoincrement=True),
        sa.Column(
            "workspace_id",
            sa.String(40),
            sa.ForeignKey("workspaces.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column("agent_id", sa.String(40), nullable=True),
        sa.Column("task_id", sa.String(40), nullable=True),
        sa.Column("session_id", sa.String(40), nullable=True),
        sa.Column("mode", sa.String(8), nullable=False),
        sa.Column("intent", sa.String(24), nullable=False),
        sa.Column("route", JSONB(), nullable=False, server_default="{}"),
        sa.Column("items", JSONB(), nullable=False, server_default="[]"),
        sa.Column("used", JSONB(), nullable=True),
        sa.Column("took_ms", sa.Integer(), nullable=False, server_default="0"),
        sa.Column("settled_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
    )
    op.create_index(
        "ix_brain_recall_log_ws_created", "brain_recall_log", ["workspace_id", "created_at"]
    )
    op.create_index("ix_brain_recall_log_task", "brain_recall_log", ["task_id"])
    op.create_index("ix_brain_recall_log_session", "brain_recall_log", ["session_id"])

    op.create_table(
        "brain_item_usage",
        sa.Column(
            "workspace_id",
            sa.String(40),
            sa.ForeignKey("workspaces.id", ondelete="CASCADE"),
            primary_key=True,
        ),
        sa.Column("kind", sa.String(12), primary_key=True),
        sa.Column("item_id", sa.String(40), primary_key=True),
        sa.Column("recalls", sa.Float(), nullable=False, server_default="0"),
        sa.Column("uses", sa.Float(), nullable=False, server_default="0"),
        sa.Column("recalled_total", sa.Integer(), nullable=False, server_default="0"),
        sa.Column("used_total", sa.Integer(), nullable=False, server_default="0"),
        sa.Column("last_recalled_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("last_used_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
    )

    op.create_table(
        "brain_episodes",
        sa.Column("id", sa.String(40), primary_key=True),
        sa.Column(
            "workspace_id",
            sa.String(40),
            sa.ForeignKey("workspaces.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column("branch_id", sa.String(40), nullable=True),
        sa.Column(
            "agent_id",
            sa.String(40),
            sa.ForeignKey("agents.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column(
            "task_id",
            sa.String(40),
            sa.ForeignKey("tasks.id", ondelete="CASCADE"),
            nullable=False,
            unique=True,
        ),
        sa.Column("title", sa.String(200), nullable=False),
        sa.Column("goal", sa.Text(), nullable=False, server_default=""),
        sa.Column("tools", JSONB(), nullable=False, server_default="[]"),
        sa.Column("steps", JSONB(), nullable=False, server_default="[]"),
        sa.Column("outcome", sa.String(16), nullable=False),
        sa.Column("verdict", sa.String(16), nullable=True),
        sa.Column("sent_backs", sa.Integer(), nullable=False, server_default="0"),
        sa.Column("tool_errors", sa.Integer(), nullable=False, server_default="0"),
        sa.Column("retries", sa.Integer(), nullable=False, server_default="0"),
        sa.Column("tokens", sa.Integer(), nullable=False, server_default="0"),
        sa.Column("cost_usd", sa.Numeric(14, 6), nullable=True),
        sa.Column("seconds", sa.Integer(), nullable=True),
        sa.Column("note", sa.Text(), nullable=False, server_default=""),
        sa.Column(
            "tsv",
            TSVECTOR(),
            sa.Computed("to_tsvector('simple', title || ' ' || goal)", persisted=True),
        ),
        sa.Column("embedding", Vector(DIMS), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
    )
    op.create_index(
        "ix_brain_episodes_ws_agent", "brain_episodes", ["workspace_id", "agent_id", "created_at"]
    )
    op.create_index("ix_brain_episodes_tsv", "brain_episodes", ["tsv"], postgresql_using="gin")

    op.create_table(
        "agent_scorecards",
        sa.Column("id", sa.BigInteger(), primary_key=True, autoincrement=True),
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
        sa.Column("day", sa.Date(), nullable=False),
        sa.Column("metrics", JSONB(), nullable=False, server_default="{}"),
        sa.Column("focus", JSONB(), nullable=False, server_default="[]"),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.UniqueConstraint("agent_id", "day", name="uq_agent_scorecards_agent_day"),
    )
    op.create_index("ix_agent_scorecards_ws_day", "agent_scorecards", ["workspace_id", "day"])


def downgrade() -> None:
    op.drop_index("ix_agent_scorecards_ws_day", table_name="agent_scorecards")
    op.drop_table("agent_scorecards")
    op.drop_index("ix_brain_episodes_tsv", table_name="brain_episodes")
    op.drop_index("ix_brain_episodes_ws_agent", table_name="brain_episodes")
    op.drop_table("brain_episodes")
    op.drop_table("brain_item_usage")
    op.drop_index("ix_brain_recall_log_session", table_name="brain_recall_log")
    op.drop_index("ix_brain_recall_log_task", table_name="brain_recall_log")
    op.drop_index("ix_brain_recall_log_ws_created", table_name="brain_recall_log")
    op.drop_table("brain_recall_log")
    op.drop_column("brain_links", "auto")

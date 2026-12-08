"""P181f: an index for "the tasks this person gave", asked by the screens everyone keeps open.

My workspace (GET /api/desk, every 20 s in each open tab), the bell (GET /api/me/needs, every
60 s: reviews and failed work), the task board's "mine" and "created" filters and a scoped
person's task visibility (api/scope.py) all filter tasks on workspace_id and created_by. Only
(workspace_id, status), (workspace_id, due_at) and the assignee indexes existed, so the
"created_by = me" half of those queries read every task of the workspace's matching statuses
(or the whole workspace's tasks for the desk's open-or-last-week list) and filtered them.

Built with CREATE INDEX CONCURRENTLY outside the migration's transaction (as 0086), so the live
tasks table stays writable while it builds. A build that failed part way leaves an INVALID
index; it is dropped and built again. Additive only; downgrade drops it (also concurrently).

Revision ID: 0105
Revises: 0101
Create Date: 2026-12-09 03:00:00
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "0105"
down_revision: str | None = "0101"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

# name -> (table, columns, partial predicate or None)
INDEXES: dict[str, tuple[str, str, str | None]] = {
    "ix_tasks_ws_created_by": ("tasks", "workspace_id, created_by", None),
}


def upgrade() -> None:
    with op.get_context().autocommit_block():
        bind = op.get_bind()
        for name, (table, cols, where) in INDEXES.items():
            invalid = bind.execute(
                sa.text(
                    "SELECT 1 FROM pg_index i JOIN pg_class c ON c.oid = i.indexrelid "
                    "WHERE c.relname = :n AND NOT i.indisvalid"
                ),
                {"n": name},
            ).scalar()
            if invalid:
                op.execute(f"DROP INDEX CONCURRENTLY IF EXISTS {name}")
            pred = f" WHERE {where}" if where else ""
            op.execute(f"CREATE INDEX CONCURRENTLY IF NOT EXISTS {name} ON {table} ({cols}){pred}")


def downgrade() -> None:
    with op.get_context().autocommit_block():
        for name in INDEXES:
            op.execute(f"DROP INDEX CONCURRENTLY IF EXISTS {name}")

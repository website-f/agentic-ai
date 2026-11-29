"""P150: one person's own access on top of their role.

Fitri (29 Nov 2026): "each people may have the same role but in each department they will get
different access ... just add their access for this user custom", for Prima and the office.

- memberships.permission_overrides JSONB: {"grant": [...], "revoke": [...]}, office permissions
  given to or taken from this person on top of their role (core/security.MemberRole).
- memberships.prima_screens JSONB: {"add": [...], "hide": [...]}, Prima screens added on top of
  all their Prima role allows, or hidden from them (prima/modules.py).

Both nullable with no default (no table rewrite). Downgrade drops them.

Revision ID: 0089
Revises: 0088
Create Date: 2026-11-29 10:00:00
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision: str = "0089"
down_revision: str | None = "0088"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.add_column(
        "memberships",
        sa.Column("permission_overrides", postgresql.JSONB(astext_type=sa.Text()), nullable=True),
    )
    op.add_column(
        "memberships",
        sa.Column("prima_screens", postgresql.JSONB(astext_type=sa.Text()), nullable=True),
    )


def downgrade() -> None:
    op.drop_column("memberships", "prima_screens")
    op.drop_column("memberships", "permission_overrides")

"""P150: a unit of the group structure can be hidden from the org chart.

The owner (29 Nov 2026): "for companies, make it I can add and delete departments as well ...
add/delete company, and all of the things there". A company or department that cannot be deleted
(Prima keeps it and would make it again, or the company still has agents, tasks or files) is
hidden instead: org_units.hidden, false for every unit as before. Its roles and people are moved
first (org_structure.py remove_unit_safely); "Show again" clears it.

A constant default (no table rewrite). Downgrade drops the column.

Revision ID: 0091
Revises: 0089
Create Date: 2026-11-29 10:00:00
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "0091"
down_revision: str | None = "0089"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.add_column(
        "org_units",
        sa.Column("hidden", sa.Boolean(), nullable=False, server_default=sa.false()),
    )


def downgrade() -> None:
    op.drop_column("org_units", "hidden")

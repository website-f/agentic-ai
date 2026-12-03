"""P172: a hidden internal account (an auditor).

Fitri (3 Dec 2026): an audit account that signs in with a password and has full developer access,
but is kept out of every people directory and usage report so the people it audits cannot see it
(Members, the org chart, Sign-in and usage, AI usage, Prima). The server's own audit log still
records its actions.

- users.hidden: false for everyone; true only for such an account (set by `python -m agentic.admin
  make-auditor`). The API filters hidden users out of the directories and reports above.

One boolean column. Downgrade drops it.

Revision ID: 0099
Revises: 0098
Create Date: 2026-12-03 10:00:00
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "0099"
down_revision: str | None = "0098"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.add_column(
        "users",
        sa.Column("hidden", sa.Boolean(), nullable=False, server_default=sa.false()),
    )


def downgrade() -> None:
    op.drop_column("users", "hidden")

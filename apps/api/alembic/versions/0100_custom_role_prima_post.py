"""P179p: roles are Prima posts.

Fitri (8 Dec 2026): "All the roles in Prima are the real ones, and the members & organization
roles must follow Prima ... Roles are actually posts, so make it sync across Prima and Agentic."

- custom_roles.prima_post: the Prima post (core staff-posts.ts POSTS key, or `custom:<org
  position id>` for a post added on Staff posts) this custom role stands for. One role per post
  per workspace (made by prima/post_roles.ensure). Null for the custom roles people name
  themselves.

One column and one partial unique index. Downgrade drops both.

Revision ID: 0100
Revises: 0099
Create Date: 2026-12-08 10:00:00
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "0100"
down_revision: str | None = "0099"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.add_column("custom_roles", sa.Column("prima_post", sa.String(60), nullable=True))
    op.create_index(
        "uq_custom_roles_ws_prima_post",
        "custom_roles",
        ["workspace_id", "prima_post"],
        unique=True,
        postgresql_where=sa.text("prima_post IS NOT NULL"),
    )


def downgrade() -> None:
    op.drop_index("uq_custom_roles_ws_prima_post", table_name="custom_roles")
    op.drop_column("custom_roles", "prima_post")

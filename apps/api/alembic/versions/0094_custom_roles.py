"""P159: custom roles (roles an owner or a global admin names themselves).

Fitri (2 Dec 2026): "add role, custom role in Members and organization, in case in Prima they are
attached to that role, and then make it we can change the role, and then as long as [we] add the
modules they can [use them]".

- custom_roles: one per name per workspace: a base office role (never the owner), office
  permissions given or taken on top of it (grant, revoke), and the Prima screens it opens (all
  the base role's Prima role allows with prima_add / prima_hide, or only prima_modules).
- memberships.custom_role_id: the custom role a member follows (nullable; deleting the role sets
  it back to null, so they keep their base office role).

Nullable column with no default (no table rewrite). Downgrade drops both.

Revision ID: 0094
Revises: 0093
Create Date: 2026-12-02 12:00:00
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision: str = "0094"
down_revision: str | None = "0093"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

# The office roles a custom role may build on (core/security.ROLES without the owner), as on 2 Dec
# 2026. A later role added to ROLES needs its own migration for this check, as for memberships.
_BASES = (
    "admin",
    "it_support",
    "branch_manager",
    "hod",
    "group_hod",
    "supervisor",
    "staff",
    "operator",
    "approver",
    "viewer",
    "management",
    "hr",
)


def upgrade() -> None:
    jsonb = postgresql.JSONB(astext_type=sa.Text())
    op.create_table(
        "custom_roles",
        sa.Column("id", sa.String(40), primary_key=True),
        sa.Column(
            "workspace_id",
            sa.String(40),
            sa.ForeignKey("workspaces.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column("name", sa.String(80), nullable=False),
        sa.Column("description", sa.Text(), nullable=False, server_default=""),
        sa.Column("base_role", sa.String(16), nullable=False),
        sa.Column("grant", jsonb, nullable=False, server_default="[]"),
        sa.Column("revoke", jsonb, nullable=False, server_default="[]"),
        sa.Column("prima_modules", jsonb, nullable=True),
        sa.Column("prima_add", jsonb, nullable=False, server_default="[]"),
        sa.Column("prima_hide", jsonb, nullable=False, server_default="[]"),
        sa.Column(
            "created_by",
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
        sa.UniqueConstraint("workspace_id", "name", name="uq_custom_roles_ws_name"),
        sa.CheckConstraint(
            "base_role IN (" + ", ".join(f"'{r}'" for r in _BASES) + ")",
            name="ck_custom_roles_base_role",
        ),
    )
    op.create_index("ix_custom_roles_workspace_id", "custom_roles", ["workspace_id"])
    op.add_column(
        "memberships",
        sa.Column(
            "custom_role_id",
            sa.String(40),
            sa.ForeignKey(
                "custom_roles.id", ondelete="SET NULL", name="fk_memberships_custom_role_id"
            ),
            nullable=True,
        ),
    )
    op.create_index(
        "ix_memberships_custom_role_id",
        "memberships",
        ["custom_role_id"],
        postgresql_where=sa.text("custom_role_id IS NOT NULL"),
    )


def downgrade() -> None:
    op.drop_index("ix_memberships_custom_role_id", table_name="memberships")
    op.drop_constraint("fk_memberships_custom_role_id", "memberships", type_="foreignkey")
    op.drop_column("memberships", "custom_role_id")
    op.drop_index("ix_custom_roles_workspace_id", table_name="custom_roles")
    op.drop_table("custom_roles")

"""P154: the Library, Forms and AI reports are Prima screens; nobody loses them on the change.

Fitri (1 Dec 2026): "now library is in prima side so the user permission on this is on prima and
the permission editor must be updated for the admins to determine their access". Who has the
Library, Forms and AI reports is now set on the member's Prima access like any Prima screen
(core/access.docs_given). A member with the office and a chosen list of Prima screens
(memberships.prima_modules) had all three before (the office gave them to everyone with it), so
they are added to every such list now. Prima-only members get none until someone adds them, as
before. Lists are left in the menu's order (prima/modules.clean puts them in order on the next save
anyway). Downgrade takes the three out of the lists again.

Revision ID: 0092
Revises: 0091
Create Date: 2026-12-01 10:00:00
"""

from collections.abc import Sequence

from alembic import op

revision: str = "0092"
down_revision: str | None = "0091"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

DOCS = ("library", "forms", "aireports")


def upgrade() -> None:
    for screen in DOCS:
        op.execute(
            f"""
            UPDATE memberships
               SET prima_modules = prima_modules || '["{screen}"]'::jsonb
             WHERE prima_modules IS NOT NULL
               AND jsonb_typeof(prima_modules) = 'array'
               AND access <> 'prima_only'
               AND NOT prima_modules ? '{screen}'
            """
        )


def downgrade() -> None:
    for screen in DOCS:
        op.execute(
            f"""
            UPDATE memberships
               SET prima_modules = prima_modules - '{screen}'
             WHERE prima_modules IS NOT NULL
               AND jsonb_typeof(prima_modules) = 'array'
            """
        )

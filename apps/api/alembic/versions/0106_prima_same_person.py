"""P191b (Fitri, 13 Dec 2026: "some of the staff posts assignment cause duplication and redundant
data, please fix this, we only follow roles from Prima"): one person with two office sign-ins
(a company email and an outlook.com one, from the 6 Nov import) had two Prima accounts, so they
showed twice on Staff posts and the org chart, with a post on one and not the other.

A second sign-in of the same person now links to the same Prima account as their main one:
prima_links.how "same". The main link stays the one record per person (the unique key now
leaves "same" links out); the office remakes and refreshes only the main link's account.
Both sign-ins keep their own office chats, tasks and files.

Additive. Downgrade removes the "same" links (those sign-ins get their own account again the
next time they open Prima) and puts the one-person-per-record key back.

Revision ID: 0106
Revises: 0102
Create Date: 2026-12-13 15:00:00
"""

from collections.abc import Sequence

from alembic import op

revision: str = "0106"
down_revision: str | None = "0102"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.drop_constraint("ck_prima_links_how", "prima_links", type_="check")
    op.create_check_constraint(
        "ck_prima_links_how", "prima_links", "how IN ('microsoft', 'name', 'owner', 'auto', 'same')"
    )
    op.drop_constraint("uq_prima_links_record", "prima_links", type_="unique")
    op.execute(
        "CREATE UNIQUE INDEX uq_prima_links_record ON prima_links (workspace_id, prima_user_id) "
        "WHERE how <> 'same'"
    )


def downgrade() -> None:
    op.execute("DELETE FROM prima_links WHERE how = 'same'")
    op.execute("DROP INDEX IF EXISTS uq_prima_links_record")
    op.create_unique_constraint(
        "uq_prima_links_record", "prima_links", ["workspace_id", "prima_user_id"]
    )
    op.drop_constraint("ck_prima_links_how", "prima_links", type_="check")
    op.create_check_constraint(
        "ck_prima_links_how", "prima_links", "how IN ('microsoft', 'name', 'owner', 'auto')"
    )

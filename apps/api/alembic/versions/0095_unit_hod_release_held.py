"""P170: the Unit HOD role, and nothing held back in the Library any more.

Fitri (2 Dec 2026):
- "Unit HOD": like the Group HOD (several companies), a head over one or more Library units
  (Warehouse Inventory, Asset Prisma, ...): memberships.role (and a custom role's base role) may be
  'unit_hod'. Their units are their Library grants (memberships.library_grants, 0082).
- "remove held back": files the scan held back (P24: passwords, many IC numbers) are released,
  and the company uploads that never joined the Library (still being read, a read that failed, or
  held back) join it, so the people of the company see them in their folders. A file a person took
  out of the Library after it was read stays out. The scan's record stays on each file, with a
  note that it was released here.

Downgrade puts Unit HODs back to plain HODs (never a wider role) and restores the old checks; the
released files stay released (holding them back again is not a schema change).

Revision ID: 0095
Revises: 0094
Create Date: 2026-12-02 18:00:00
"""

import json
from collections.abc import Sequence
from datetime import UTC, datetime

import sqlalchemy as sa
from alembic import op

revision: str = "0095"
down_revision: str | None = "0094"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

OLD_ROLES = (
    "owner",
    "admin",
    "branch_manager",
    "hod",
    "supervisor",
    "staff",
    "operator",
    "approver",
    "viewer",
    "management",
    "hr",
    "group_hod",
    "it_support",
)
NEW_ROLES = (*OLD_ROLES, "unit_hod")

# The kinds a file is restricted for, as intake/sort.RESTRICTED on 2 Dec 2026 (used only when that
# module cannot be loaded here).
_RESTRICTED_KINDS = ("financial", "contract")


def _role_check(roles: tuple[str, ...]) -> str:
    return "role IN (" + ", ".join(f"'{r}'" for r in roles) + ")"


def _base_check(roles: tuple[str, ...]) -> str:
    return "base_role IN (" + ", ".join(f"'{r}'" for r in roles if r != "owner") + ")"


def _restricted_rule():
    try:
        from agentic.intake.sort import RESTRICTED, sensitive_words

        return lambda kind, *texts: (kind in RESTRICTED) or sensitive_words(kind, *texts)
    except Exception:  # noqa: BLE001 - the app's rules moved: the kinds alone
        return lambda kind, *texts: kind in _RESTRICTED_KINDS


def _release() -> None:
    bind = op.get_bind()
    note = {
        "released": True,
        "reviewed_by": "system:p170",
        "reviewed_at": datetime.now(UTC).isoformat(timespec="seconds"),
        "review_reason": "Nothing is held back any more (P170).",
    }
    bind.execute(
        sa.text(
            "UPDATE files SET quarantined = false, "
            "sensitive = COALESCE(sensitive, '{}'::jsonb) || CAST(:note AS jsonb) "
            "WHERE quarantined"
        ),
        {"note": json.dumps(note)},
    )
    # Company uploads (an upload batch) that never joined the Library: still being read, a read
    # that failed, or held back until now. Restricted as the reading would have made them.
    rows = bind.execute(
        sa.text(
            "SELECT id, COALESCE(kind, ''), COALESCE(name, ''), COALESCE(folder, ''), "
            "COALESCE(title, '') FROM files "
            "WHERE batch_id IS NOT NULL AND source = 'upload' AND NOT library "
            "AND (status <> 'ready' OR (sensitive ->> 'reviewed_by') = 'system:p170')"
        )
    ).all()
    rule = _restricted_rule()
    for fid, kind, name, folder, title in rows:
        bind.execute(
            sa.text(
                "UPDATE files SET library = true, restricted = restricted OR :r, "
                "indexed_at = NULL WHERE id = :id"
            ),
            {"id": fid, "r": bool(rule(kind, name, folder, title))},
        )


def upgrade() -> None:
    op.drop_constraint("ck_memberships_role", "memberships", type_="check")
    op.create_check_constraint("ck_memberships_role", "memberships", _role_check(NEW_ROLES))
    op.drop_constraint("ck_custom_roles_base_role", "custom_roles", type_="check")
    op.create_check_constraint("ck_custom_roles_base_role", "custom_roles", _base_check(NEW_ROLES))
    _release()


def downgrade() -> None:
    op.execute("UPDATE memberships SET role = 'hod' WHERE role = 'unit_hod'")
    op.execute("UPDATE custom_roles SET base_role = 'hod' WHERE base_role = 'unit_hod'")
    op.drop_constraint("ck_custom_roles_base_role", "custom_roles", type_="check")
    op.create_check_constraint("ck_custom_roles_base_role", "custom_roles", _base_check(OLD_ROLES))
    op.drop_constraint("ck_memberships_role", "memberships", type_="check")
    op.create_check_constraint("ck_memberships_role", "memberships", _role_check(OLD_ROLES))

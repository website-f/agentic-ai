"""P170: one member's pay lines (migration 0096). Imported by agentic.models.

MemberPayItem: a basic salary, an allowance, a bonus, a deduction or something else, with its
amount, the month it takes effect, how often it is paid and where it came from (typed in, a file
uploaded, or a Library file). Every change is in the audit log too (member.pay.*).
"""

from datetime import date
from decimal import Decimal

from sqlalchemy import CheckConstraint, Date, ForeignKey, Index, Numeric, String, Text
from sqlalchemy.orm import Mapped, mapped_column

from ..core.db import Base, Timestamps
from ..core.ids import new_id

KINDS = ("basic", "allowance", "bonus", "deduction", "other")
PERIODS = ("monthly", "once", "yearly")
SOURCES = ("manual", "file", "library")


class MemberPayItem(Timestamps, Base):
    __tablename__ = "member_pay_items"
    __table_args__ = (
        CheckConstraint(
            "kind IN ('basic', 'allowance', 'bonus', 'deduction', 'other')",
            name="ck_member_pay_items_kind",
        ),
        CheckConstraint(
            "period IN ('monthly', 'once', 'yearly')", name="ck_member_pay_items_period"
        ),
        CheckConstraint(
            "source IN ('manual', 'file', 'library')", name="ck_member_pay_items_source"
        ),
        CheckConstraint("amount >= 0", name="ck_member_pay_items_amount"),
        Index("ix_member_pay_items_ws_user", "workspace_id", "user_id"),
    )

    id: Mapped[str] = mapped_column(String(40), primary_key=True, default=lambda: new_id("pay"))
    workspace_id: Mapped[str] = mapped_column(ForeignKey("workspaces.id", ondelete="CASCADE"))
    user_id: Mapped[str] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"))
    kind: Mapped[str] = mapped_column(String(16))
    label: Mapped[str] = mapped_column(String(120))
    amount: Mapped[Decimal] = mapped_column(Numeric(14, 2))
    currency: Mapped[str] = mapped_column(String(3), default="MYR", server_default="MYR")
    effective_on: Mapped[date | None] = mapped_column(Date)
    period: Mapped[str] = mapped_column(String(12), default="monthly", server_default="monthly")
    note: Mapped[str] = mapped_column(Text, default="", server_default="")
    source: Mapped[str] = mapped_column(String(16), default="manual", server_default="manual")
    source_name: Mapped[str] = mapped_column(String(200), default="", server_default="")
    source_file_id: Mapped[str | None] = mapped_column(ForeignKey("files.id", ondelete="SET NULL"))
    created_by: Mapped[str | None] = mapped_column(ForeignKey("users.id", ondelete="SET NULL"))
    updated_by: Mapped[str | None] = mapped_column(ForeignKey("users.id", ondelete="SET NULL"))

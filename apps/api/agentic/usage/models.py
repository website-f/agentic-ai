"""P155: sign-in attempts and screen time per day (migration 0093). Imported by agentic.models.

- SigninAttempt: one sign-in try, good or bad (usage/signins.py). Never a password or a code.
- UserActivityDay: one person's screen time on one workspace-local day (usage/activity.py).
"""

from datetime import date, datetime

from sqlalchemy import (
    BigInteger,
    Boolean,
    CheckConstraint,
    Date,
    DateTime,
    ForeignKey,
    Index,
    Integer,
    String,
    func,
)
from sqlalchemy.orm import Mapped, mapped_column

from ..core.db import Base

METHODS = ("password", "code", "2fa", "microsoft", "reset")


class SigninAttempt(Base):
    __tablename__ = "signin_attempts"
    __table_args__ = (
        CheckConstraint(
            "method IN ('password', 'code', '2fa', 'microsoft', 'reset')",
            name="ck_signin_attempts_method",
        ),
        Index("ix_signin_attempts_ws_ts", "workspace_id", "ts"),
        Index("ix_signin_attempts_user_ts", "user_id", "ts"),
        Index("ix_signin_attempts_email_ts", "email", "ts"),
    )

    id: Mapped[int] = mapped_column(BigInteger, primary_key=True, autoincrement=True)
    ts: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), nullable=False
    )
    workspace_id: Mapped[str | None] = mapped_column(
        ForeignKey("workspaces.id", ondelete="CASCADE")
    )
    email: Mapped[str] = mapped_column(String(320), default="", server_default="")
    user_id: Mapped[str | None] = mapped_column(ForeignKey("users.id", ondelete="SET NULL"))
    ip: Mapped[str | None] = mapped_column(String(64))
    user_agent: Mapped[str | None] = mapped_column(String(200))
    method: Mapped[str] = mapped_column(String(16))
    ok: Mapped[bool] = mapped_column(Boolean)
    reason: Mapped[str] = mapped_column(String(40), default="", server_default="")


class UserActivityDay(Base):
    __tablename__ = "user_activity_daily"
    __table_args__ = (Index("ix_user_activity_daily_ws_day", "workspace_id", "day"),)

    workspace_id: Mapped[str] = mapped_column(
        ForeignKey("workspaces.id", ondelete="CASCADE"), primary_key=True
    )
    user_id: Mapped[str] = mapped_column(
        ForeignKey("users.id", ondelete="CASCADE"), primary_key=True
    )
    day: Mapped[date] = mapped_column(Date, primary_key=True)
    active_seconds: Mapped[int] = mapped_column(Integer, default=0, server_default="0")
    beats: Mapped[int] = mapped_column(Integer, default=0, server_default="0")
    first_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    last_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    prima_calls: Mapped[int] = mapped_column(Integer, default=0, server_default="0")
    office_calls: Mapped[int] = mapped_column(Integer, default=0, server_default="0")

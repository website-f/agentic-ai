"""P212: a Library file or folder shared with a person, a unit or a company (migration 0107)."""

from sqlalchemy import Boolean, CheckConstraint, ForeignKey, Index, String
from sqlalchemy.orm import Mapped, mapped_column

from ..core.db import Base, Timestamps
from ..core.ids import new_id


class FileShare(Timestamps, Base):
    __tablename__ = "file_shares"
    __table_args__ = (
        CheckConstraint("to_kind IN ('person', 'unit', 'company')", name="ck_file_shares_to_kind"),
        CheckConstraint("(file_id IS NULL) <> (folder IS NULL)", name="ck_file_shares_what"),
        Index("ix_file_shares_to", "workspace_id", "to_kind", "to_id"),
        Index("ix_file_shares_by", "workspace_id", "by_user_id"),
        Index("ix_file_shares_file", "file_id"),
    )

    id: Mapped[str] = mapped_column(String(40), primary_key=True, default=lambda: new_id("fs"))
    workspace_id: Mapped[str] = mapped_column(ForeignKey("workspaces.id", ondelete="CASCADE"))
    file_id: Mapped[str | None] = mapped_column(ForeignKey("files.id", ondelete="CASCADE"))
    # Or a folder of one company (and unit), with everything in it now and later. `own_only`:
    # the person who shared it does not run that place, so only their own files in it.
    folder: Mapped[str | None] = mapped_column(String(300))
    branch_id: Mapped[str | None] = mapped_column(ForeignKey("branches.id", ondelete="CASCADE"))
    department_id: Mapped[str | None] = mapped_column(
        ForeignKey("departments.id", ondelete="CASCADE")
    )
    own_only: Mapped[bool] = mapped_column(Boolean, default=False, server_default="false")
    to_kind: Mapped[str] = mapped_column(String(10))
    to_id: Mapped[str] = mapped_column(String(40))  # a user, a department or a company
    by_user_id: Mapped[str] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"))
    note: Mapped[str] = mapped_column(String(300), default="", server_default="")

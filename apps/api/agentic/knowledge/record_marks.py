"""P170: Library files already turned into Prima records, or set aside as "Not a record".

Fitri (2 Dec 2026): "In the Library, users have already uploaded many things, so why are Prima's
pages still empty (Forms too)? Shouldn't the agent that controls the Library detect it?"

Prima's "From the Library" screen lists Library files that look like records (licences, insurance
papers, vehicle papers, staff papers, contracts, forms) for a person to confirm into Prima's own
record forms. Once a record was saved from a file, or a person said it is not a record, the file
stops showing for everyone in the workspace (one row per file; migration 0098). A mark never opens
a file to anyone: lists join the files a person may see (documents.service.visible_files).
"""

from datetime import datetime

from sqlalchemy import CheckConstraint, DateTime, ForeignKey, String, func
from sqlalchemy.orm import Mapped, mapped_column

from ..core.db import Base

STATES = ("saved", "dismissed")


class LibraryRecordMark(Base):
    __tablename__ = "library_record_marks"
    __table_args__ = (
        CheckConstraint("state IN ('saved', 'dismissed')", name="ck_library_record_marks_state"),
    )

    workspace_id: Mapped[str] = mapped_column(
        ForeignKey("workspaces.id", ondelete="CASCADE"), primary_key=True
    )
    file_id: Mapped[str] = mapped_column(
        ForeignKey("files.id", ondelete="CASCADE"), primary_key=True
    )
    # saved: a record was saved from it in Prima; dismissed: a person said it is not a record.
    state: Mapped[str] = mapped_column(String(12))
    # The Prima record it filled ("vehicle", "licence", "insurancePolicy", "form"...) and its id
    # when Prima said it (a new record's id is not known to the screen: empty then).
    record_kind: Mapped[str] = mapped_column(String(40), default="", server_default="")
    record_id: Mapped[str] = mapped_column(String(80), default="", server_default="")
    by_user_id: Mapped[str | None] = mapped_column(
        ForeignKey("users.id", ondelete="SET NULL"), nullable=True
    )
    by_name: Mapped[str] = mapped_column(String(200), default="", server_default="")
    at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())

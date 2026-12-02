"""P159: a member's role as checks see it, with their custom role (core/security.member_role) read
from the database: for the places that build it from a Membership row outside a signed-in request
(the agents' approvals and tools, the chat bots, approval notices)."""

from typing import Any

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from ..core.security import member_role
from ..models import CustomRole


async def role_of(db: AsyncSession, m: Any) -> str:
    """member_role(m.role, m.permission_overrides) with m's custom role, if any."""
    cid = getattr(m, "custom_role_id", None)
    custom = await db.get(CustomRole, cid) if cid else None
    return member_role(m.role, m.permission_overrides, custom)


async def custom_roles(db: AsyncSession, workspace_id: str) -> dict[str, CustomRole]:
    """Every custom role of a workspace by id (one query, for a loop over many members)."""
    rows = await db.scalars(select(CustomRole).where(CustomRole.workspace_id == workspace_id))
    return {r.id: r for r in rows.all()}

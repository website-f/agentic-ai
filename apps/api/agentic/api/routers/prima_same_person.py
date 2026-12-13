"""P191b: Same person (prima/same_person.py). Owners, admins and the system developer see the
office's members who look like one person with several sign-ins, and make their sign-ins open
one Prima account (so Staff posts shows them once, with one post)."""

from __future__ import annotations

from typing import Any

from fastapi import APIRouter, Depends
from pydantic import BaseModel, Field
from sqlalchemy.ext.asyncio import AsyncSession

from ...core.db import get_db
from ...prima import same_person
from ...prima.client import PrimaError
from ..deps import Principal, api_error, require

router = APIRouter(prefix="/api/prima/same-person", tags=["prima"])


def _may(principal: Principal) -> None:
    # The system developer is an owner (deps.is_developer).
    if principal.role not in ("owner", "admin"):
        raise api_error(403, "forbidden", "Only an owner or an admin does this.")


class JoinIn(BaseModel):
    main_user_id: str = Field(min_length=3, max_length=40)
    other_user_id: str = Field(min_length=3, max_length=40)


@router.get("")
async def list_groups(
    principal: Principal = Depends(require("members.manage")),
    db: AsyncSession = Depends(get_db),
) -> dict[str, Any]:
    _may(principal)
    groups = await same_person.suggestions(db, principal.workspace_id)
    return {
        "groups": [
            {
                "name": g.name,
                "done": g.done,
                "suggested_main": g.suggested_main,
                "sign_ins": [
                    {
                        "user_id": s.user_id,
                        "name": s.name,
                        "email": s.email,
                        "role": s.role,
                        "active": s.active,
                        "last_sign_in": s.last_sign_in.isoformat() if s.last_sign_in else None,
                        "prima_id": s.prima_id,
                        "same": s.how == "same",
                    }
                    for s in g.sign_ins
                ],
            }
            for g in groups
        ]
    }


@router.post("")
async def join(
    body: JoinIn,
    principal: Principal = Depends(require("members.manage")),
    db: AsyncSession = Depends(get_db),
) -> dict[str, Any]:
    _may(principal)
    try:
        kept = await same_person.join(
            db, principal.workspace_id, body.main_user_id, body.other_user_id, principal.actor
        )
    except PrimaError as e:
        raise api_error(e.status, e.code or "same_person_refused", e.message) from e
    return {"ok": True, "prima_user_id": kept}

"""P156: how large a file each person may upload.

Fitri (2 Dec 2026): "some of the files hit limit size, so the global admins in settings have the
power to increase the limits; for now increase the limits to 100mb and we can custom to increase
it as well. and then have custom permission size, only allows some users to upload this much".

Kept in the workspace's settings (no table):

    settings["upload_limits"] = {"default_mb": 100, "people": {"<user id>": 250, ...}}

A person's own value wins, else the workspace default, else DEFAULT_MB (documents.service
.MAX_FILE_BYTES). Every value is clamped to MIN_MB..MAX_MB. The upload routes (files, intake,
desk, handoffs) read it through upload_limit_bytes; api/upload_limit.py streams the body with a
running count and refuses as soon as the limit is passed.
"""

from collections.abc import Mapping
from typing import Any

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from ..models import Workspace

KEY = "upload_limits"
MB = 1024 * 1024
DEFAULT_MB = 100
MIN_MB = 1
MAX_MB = 1024


def clamp_mb(value: Any) -> int | None:
    """A whole number of MB within MIN_MB..MAX_MB, or None when it is not a number."""
    if isinstance(value, bool):
        return None
    try:
        n = int(value)
    except (TypeError, ValueError):
        return None
    return max(MIN_MB, min(MAX_MB, n))


def parse(settings: Mapping[str, Any] | None) -> tuple[int, dict[str, int]]:
    """(the default in MB, {user id: their own MB}) from the workspace's settings."""
    raw = (settings or {}).get(KEY)
    raw = raw if isinstance(raw, dict) else {}
    default = clamp_mb(raw.get("default_mb")) or DEFAULT_MB
    people: dict[str, int] = {}
    own = raw.get("people")
    for uid, mb in own.items() if isinstance(own, dict) else []:
        v = clamp_mb(mb)
        if v is not None and isinstance(uid, str) and uid:
            people[uid] = v
    return default, people


def limit_mb(settings: Mapping[str, Any] | None, user_id: str | None) -> int:
    """The person's effective limit in MB."""
    default, people = parse(settings)
    return people.get(user_id or "", default)


def value(default_mb: int, people: Mapping[str, int]) -> dict[str, Any]:
    """What is saved under settings[KEY]."""
    return {"default_mb": int(default_mb), "people": {k: int(v) for k, v in people.items()}}


async def workspace_settings(db: AsyncSession, workspace_id: str) -> dict[str, Any]:
    return dict(
        await db.scalar(select(Workspace.settings).where(Workspace.id == workspace_id)) or {}
    )


async def upload_limit_bytes(db: AsyncSession, principal: Any) -> int:
    """The largest single file this person may upload, in bytes."""
    settings = await workspace_settings(db, principal.workspace_id)
    return limit_mb(settings, principal.user.id) * MB

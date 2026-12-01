"""P155: screen time. The office's web and Prima's web send a heartbeat once a minute while the
person really uses the screen (the tab is visible and there was a key press, click, scroll or touch
in the last two minutes): POST /api/activity/beat (api/routers/signin_usage.py).

- At most one beat a minute counts per person (a Valkey key, SET NX, 55 s), so two open tabs or
  the office and Prima side by side still count one minute a minute.
- A counted beat adds BEAT_SECONDS to today's row in user_activity_daily (the workspace's own day),
  keeps the first and last time, and brings users.last_seen_at up to date (at most every
  SEEN_EVERY).
- Prima calls: the office's Prima proxy (api/routers/prima.py) adds one to a Valkey counter per
  person (`count_call`); the next counted beat moves the count into today's row.
"""

import logging
from datetime import UTC, date, datetime, timedelta
from zoneinfo import ZoneInfo

from sqlalchemy import or_, update
from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.ext.asyncio import AsyncSession

from ..core.valkey import valkey
from ..models import User
from .models import UserActivityDay

log = logging.getLogger("agentic.usage.activity")

BEAT_SECONDS = 60
BEAT_GAP = 55  # seconds a counted beat blocks the next one
SEEN_EVERY = timedelta(minutes=5)
CALLS_TTL = 2 * 86400
WHERE = ("prima", "office")


def local_day(tz: str | None, now: datetime | None = None) -> date:
    try:
        zone = ZoneInfo(tz or "Asia/Kuala_Lumpur")
    except Exception:  # noqa: BLE001 - a bad saved zone: Malaysia
        zone = ZoneInfo("Asia/Kuala_Lumpur")
    return (now or datetime.now(UTC)).astimezone(zone).date()


def _beat_key(user_id: str) -> str:
    return f"activity:beat:{user_id}"


def _calls_key(workspace_id: str, user_id: str, where: str) -> str:
    return f"activity:calls:{where}:{workspace_id}:{user_id}"


async def count_call(workspace_id: str, user_id: str, where: str = "prima") -> None:
    """One call made through the office (cheap: one Valkey round trip). Never raises."""
    try:
        async with valkey().pipeline(transaction=False) as pipe:
            key = _calls_key(workspace_id, user_id, where)
            pipe.incr(key)
            pipe.expire(key, CALLS_TTL)
            await pipe.execute()
    except Exception:  # noqa: BLE001 - a count only
        log.debug("could not count a call", exc_info=True)


async def _take_calls(workspace_id: str, user_id: str) -> dict[str, int]:
    out = {"prima": 0, "office": 0}
    try:
        r = valkey()
        for where in WHERE:
            raw = await r.getdel(_calls_key(workspace_id, user_id, where))
            out[where] = int(raw or 0)
    except Exception:  # noqa: BLE001
        log.debug("could not read the call counts", exc_info=True)
    return out


async def beat(
    db: AsyncSession, workspace_id: str, user_id: str, tz: str | None, now: datetime | None = None
) -> bool:
    """Count one minute of screen time when none was counted in the last minute. True when it
    counted. Commits."""
    try:
        fresh = await valkey().set(_beat_key(user_id), "1", nx=True, ex=BEAT_GAP)
    except Exception:  # noqa: BLE001 - no cache: count it (the row is the truth)
        fresh = True
    if not fresh:
        return False
    at = now or datetime.now(UTC)
    calls = await _take_calls(workspace_id, user_id)
    t = UserActivityDay.__table__
    stmt = insert(UserActivityDay).values(
        workspace_id=workspace_id,
        user_id=user_id,
        day=local_day(tz, at),
        active_seconds=BEAT_SECONDS,
        beats=1,
        first_at=at,
        last_at=at,
        prima_calls=calls["prima"],
        office_calls=calls["office"],
    )
    stmt = stmt.on_conflict_do_update(
        index_elements=[t.c.workspace_id, t.c.user_id, t.c.day],
        set_={
            "active_seconds": t.c.active_seconds + BEAT_SECONDS,
            "beats": t.c.beats + 1,
            "last_at": at,
            "prima_calls": t.c.prima_calls + stmt.excluded.prima_calls,
            "office_calls": t.c.office_calls + stmt.excluded.office_calls,
        },
    )
    await db.execute(stmt)
    await db.execute(
        update(User)
        .where(
            User.id == user_id,
            or_(User.last_seen_at.is_(None), User.last_seen_at < at - SEEN_EVERY),
        )
        .values(last_seen_at=at)
        .execution_options(synchronize_session=False)
    )
    await db.commit()
    return True

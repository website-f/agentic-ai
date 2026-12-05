"""P176: what waits for a person in Prima reaches them outside Prima too.

Fitri (5 Dec 2026): "if approve does the approver got the notifications via email or what so
all of these need to be wired up."

Prima keeps every piece of work that waits for a person (an approval, a decision, a record to
check) on their own alert list, the bell (GET /api/alerts/mine: the Home to-do of leaders and
company staff, the department lines of central staff), read with their own rights. Prima's own
email and Teams alerts need a Microsoft mail app that is not set up on the office server, so the
office carries them: every liveness round (10 minutes) it reads each linked person's Prima alerts
as that person and tells them about each NEW item through the office's own channels (the app,
Telegram, WhatsApp and the system mailbox, channels/deliver.notify_user, event "approvals", so
each person's notification settings decide). Nothing is decided or changed in Prima.

- Only the person's own Prima record (their saved PrimaLink): the shared top record many
  leaders open is never read for one of them.
- The first round for a person only remembers what is already waiting (no flood of old items).
- An item is told once while it waits; gone and back later, it is told again. A count line ("3
  claims to approve") is told again only when the count goes UP, never when it goes down.
- At most MAX_EACH items a round per person; more than that is one summary line.
- Prima not answering, or a refusal, skips that person this round.
"""

import asyncio
import hashlib
import json
import logging
import re

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from ..core.valkey import valkey
from ..models import Membership, PrimaLink, User, Workspace
from . import client

log = logging.getLogger(__name__)

TONES = ("crit", "warn", "info")
MAX_EACH = 5
KEEP_SECONDS = 60 * 24 * 3600
PARALLEL = 4  # gentle on Prima: about 240 people read every 10 minutes
BUDGET_SECONDS = 150  # the whole liveness round has 8 minutes; Prima slow: next round
SWITCH = "prima_waiting_notices"


_LEAD = re.compile(r"\s*\d+\b")
_PLURAL = re.compile(r"(?<=\w)s\b")


def _count(title: str) -> int:
    """The leading count of a count line ("3 claims to approve" -> 3); 0 for any other line."""
    m = _LEAD.match(title)
    return int(m.group(0)) if m else 0


def item_key(item: dict) -> str:
    """Same work, same key: a count line's count and plural s left out ("3 claims" = "4 claims")."""
    go = item.get("go") or {}
    ref = "|".join(
        f"{k}={go.get(k)}"
        for k in ("view", "tab", "companyId", "caseId", "siteId", "personId", "tenderId")
    )
    title = str(item.get("title", ""))
    if _LEAD.match(title):  # a count line: the count and plural s left out
        title = _PLURAL.sub("", _LEAD.sub("#", title, count=1))
    raw = "\x1f".join([str(item.get("tag", "")), title, ref])
    return hashlib.sha256(raw.encode("utf-8")).hexdigest()[:20]


def screen_path(item: dict) -> str:
    """The office address that opens Prima on the item's screen (and tab)."""
    go = item.get("go") or {}
    view = str(go.get("view") or "home")
    tab = go.get("tab")
    if not all(c.isalnum() or c in "-_" for c in view):
        view = "home"
    if isinstance(tab, str) and tab and all(c.isalnum() or c in "-_" for c in tab):
        return f"/prima#{view}/{tab}"
    return f"/prima#{view}"


def waiting_items(alerts: dict) -> list[dict]:
    """Prima's alert items ({tag, title, detail, tone, view}) as notices, once each."""
    out, seen = [], set()
    for raw in alerts.get("items") or []:
        if not isinstance(raw, dict) or raw.get("tone") not in TONES or not raw.get("title"):
            continue
        item = {**raw, "go": {"view": raw.get("view") or "home"}}
        k = item_key(item)
        if k in seen:
            continue
        seen.add(k)
        out.append({**item, "_key": k, "_n": _count(str(item["title"]))})
    return out


async def _alerts(prima_user_id: str) -> dict | None:
    try:
        ans = await client._send("GET", "/api/alerts/mine", prima_user_id, "person", b"", "")
    except Exception:  # noqa: BLE001 - Prima not answering: next round
        return None
    if ans.status != 200:
        return None
    try:
        data = json.loads(ans.body)
    except ValueError:
        return None
    return data if isinstance(data, dict) else None


async def _read(gate: asyncio.Semaphore, pid: str) -> dict | None:
    async with gate:
        return await _alerts(pid)


async def _tell(db: AsyncSession, ws: str, uid: str, new: list[dict]) -> int:
    from ..channels import deliver  # late: channels import agent modules

    told = 0
    shown = new[:MAX_EACH]
    for item in shown:
        detail = str(item.get("detail") or "")
        body = f"{detail}\nMenunggu anda dalam Prima. / Waiting for you in Prima.".strip()
        try:
            got = await deliver.notify_user(
                db,
                ws,
                uid,
                f"Prima: {item['title']}"[:200],
                body[:900],
                screen_path(item),
                dedupe=f"prima-wait:{item['_key']}:{uid}",
                event="approvals",
            )
            await deliver.start(got)
            told += 1
        except Exception:  # noqa: BLE001 - one notice never stops the others
            log.warning("prima waiting notice for %s failed", uid, exc_info=True)
    if len(new) > len(shown):
        more = len(new) - len(shown)
        try:
            got = await deliver.notify_user(
                db,
                ws,
                uid,
                f"Prima: {more} more items wait for you",
                f"{more} lagi menunggu anda dalam Prima. Open Prima Home to see them all.",
                "/prima#home",
                dedupe=f"prima-wait-more:{uid}:{new[len(shown)]['_key']}",
                event="approvals",
            )
            await deliver.start(got)
        except Exception:  # noqa: BLE001
            log.warning("prima waiting summary for %s failed", uid, exc_info=True)
    return told


async def run(db: AsyncSession) -> dict[str, int]:
    """One round over every workspace with Prima: returns counts for the reconciler's log."""
    out = {"prima_waiting_people": 0, "prima_waiting_told": 0}
    rows = (
        await db.execute(
            select(PrimaLink.workspace_id, PrimaLink.user_id, PrimaLink.prima_user_id)
            .join(
                Membership,
                (Membership.workspace_id == PrimaLink.workspace_id)
                & (Membership.user_id == PrimaLink.user_id),
            )
            .join(User, User.id == PrimaLink.user_id)
            .where(User.is_active.is_(True))
        )
    ).all()
    by_ws: dict[str, list[tuple[str, str]]] = {}
    for ws, uid, pid in rows:
        by_ws.setdefault(ws, []).append((uid, pid))
    v = valkey()
    for ws, people in by_ws.items():
        if not client.enabled(ws):
            continue
        w = await db.get(Workspace, ws)
        if w is not None and (w.settings or {}).get(SWITCH) is False:
            continue
        gate = asyncio.Semaphore(PARALLEL)
        try:
            homes = await asyncio.wait_for(
                asyncio.gather(*(_read(gate, pid) for _, pid in people)), BUDGET_SECONDS
            )
        except TimeoutError:
            log.warning("prima waiting notices: Prima too slow for %s this round", ws)
            continue
        for (uid, _pid), home in zip(people, homes, strict=True):
            if home is None:
                continue
            out["prima_waiting_people"] += 1
            items = waiting_items(home)
            key = f"prima:alerts-seen:{ws}:{uid}"  # the alert list's keys
            before = await v.get(key)
            now = {i["_key"]: i["_n"] for i in items}
            await v.set(key, json.dumps(now), ex=KEEP_SECONDS)
            try:
                seen = json.loads(before) if before is not None else None
            except ValueError:
                seen = None
            if not isinstance(seen, dict):
                continue  # first round (or an older list): remember only
            new = [i for i in items if i["_key"] not in seen or i["_n"] > (seen[i["_key"]] or 0)]
            if new:
                out["prima_waiting_told"] += await _tell(db, ws, uid, new)
    return out

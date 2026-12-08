"""P155: an attendance summary from Prima in one call, for reports.

Fitri (1 Dec 2026), after a task for "a full one-page report summarising the attendance records
of the guards in Zon Jempol 4" stopped on the AI allowance: "make the AI agents smarter ... any
tools for AI to easily do some of the tasks". With prima_read alone the AI read Prima's
attendance sheet day by day (a month is 30 long answers, mostly rows it then had to count). This
tool reads and counts on the server, as the person who asked (their own Prima access: Prima's
roles and walls decide what it sees), and gives the AI a short summary to write the report from:
the sites matched, per site, per guard and per day: shifts, present, late, no-shows, unfilled
posts and the attendance problems Prima raised.
"""

import json
import re
from datetime import date, timedelta
from typing import Any
from urllib.parse import urlencode

from ..prima import client
from ..prima.client import PrimaError
from .prima_tools import _person
from .tools import Tool, ToolContext

MAX_DAYS = 62
MAX_COMPANIES = 12
GUARDS_SHOWN = 60
# Words that name a kind of place rather than the place itself ("Zon Jempol 4"): tried without them
# when nothing matches with them.
GENERIC = frozenset(
    {
        "zon",
        "zone",
        "kawasan",
        "area",
        "site",
        "sites",
        "tapak",
        "pos",
        "post",
        "lokasi",
        "di",
        "the",
    }
)
PRESENT = ("done", "on_duty", "late_on_duty")


class _Refused(Exception):
    pass


def _words(s: str) -> list[str]:
    return [w for w in re.split(r"[^0-9a-z]+", s.lower()) if w]


def _match(sites: list[dict[str, Any]], place: str) -> list[dict[str, Any]]:
    """Sites whose name, code, client, address or branch (zone) hold every word of `place`; else
    every word but the generic ones (zon, kawasan, site...)."""
    words = _words(place)
    if not words:
        return []

    def hay(s: dict[str, Any]) -> set[str]:
        site = s.get("site") or s
        text = (
            " ".join(str(site.get(k) or "") for k in ("name", "code", "client", "address"))
            + " "
            + str(s.get("branchName") or "")
        )
        return set(_words(text))

    for need in (words, [w for w in words if w not in GENERIC]):
        if not need:
            continue
        hits = [s for s in sites if set(need) <= hay(s)]
        if hits:
            return hits
    return []


def _day(raw: Any, default: date) -> date:
    try:
        return date.fromisoformat(str(raw)[:10]) if raw else default
    except ValueError:
        return default


async def _get(
    ctx: ToolContext, person: str, path: str, query: dict[str, str] | None = None
) -> Any:
    try:
        ans = await client.call(
            ctx.db,
            workspace_id=ctx.workspace.id,
            user_id=person,
            method="GET",
            path=path,
            query=urlencode(query or {}),
            body=b"",
            via=client.via_agent(ctx.agent.name),
        )
    except PrimaError as e:
        raise _Refused(e.message) from e
    if ans.status >= 400:
        raise _Refused(
            f"Prima refused {path} ({ans.status}): {ans.body.decode('utf-8', 'replace')[:300]}"
        )
    return ans.json()


def _rate(present: int, due: int) -> str:
    return f"{round(100 * present / due, 1)}%" if due else "-"


async def _summary(ctx: ToolContext, args: dict[str, Any]) -> str:
    if not client.enabled(ctx.workspace.id):
        return "Error: Prima is not set up on this server."
    person = await _person(ctx)
    if person is None:
        return "Error: Prima is used only for a person who asked you. Nobody asked for this one."
    place = str(args.get("place") or "").strip()
    from ..services import clock

    # P180a: the company's day (Malaysia), not the server's UTC one: before 8 am "today" was
    # yesterday and the month's first morning read the month before.
    today = await clock.today(ctx.db, ctx.workspace.id)
    start = _day(args.get("from"), today.replace(day=1))
    end = min(_day(args.get("to"), today), today)
    if end < start:
        start, end = end, start
    if (end - start).days + 1 > MAX_DAYS:
        start = end - timedelta(days=MAX_DAYS - 1)
    want_company = str(args.get("company") or "").strip().lower()
    try:
        me = await _get(ctx, person, "api/me")
        companies = [c for c in (me.get("companies") or []) if isinstance(c, dict)]
        if want_company:
            companies = [
                c
                for c in companies
                if want_company in str(c.get("name") or "").lower()
                or want_company == str(c.get("id") or "").lower()
            ]
        if not companies:
            return "Error: none of the companies this person sees in Prima matches."
        matched: list[tuple[dict[str, Any], dict[str, Any]]] = []  # (company, site row)
        candidates: list[str] = []
        for c in companies[:MAX_COMPANIES]:
            try:
                rows = await _get(ctx, person, f"api/companies/{c['id']}/sites")
            except _Refused:
                continue  # this person does not see that company's sites
            rows = [r for r in rows if isinstance(r, dict)] if isinstance(rows, list) else []
            hits = _match(rows, place) if place else rows
            matched += [(c, r) for r in hits]
            if not hits:
                candidates += [
                    f"{(r.get('site') or {}).get('name')} ({r.get('branchName') or c.get('name')})"
                    for r in rows[:40]
                ]
        if not matched:
            some = "; ".join(candidates[:40])
            return (
                f"No site matches '{place}'. Sites this person sees include: {some}. "
                "Ask the person which sites they mean, or call again with another place."
            )
        site_ids = {str((r.get("site") or {}).get("id")) for _, r in matched}
        by_company: dict[str, dict[str, Any]] = {str(c["id"]): c for c, _ in matched}
        per_site: dict[str, dict[str, Any]] = {}
        per_guard: dict[str, dict[str, Any]] = {}
        per_day: list[dict[str, Any]] = []
        issues: dict[str, int] = {}
        not_rostered = 0
        d = start
        while d <= end:
            day = {
                "date": d.isoformat(),
                "shifts": 0,
                "present": 0,
                "late": 0,
                "no_show": 0,
                "unfilled": 0,
            }
            for cid in by_company:
                sheet = await _get(
                    ctx, person, f"api/companies/{cid}/attendance", {"date": d.isoformat()}
                )
                for v in sheet.get("rows") or []:
                    if str(v.get("siteId")) not in site_ids:
                        continue
                    st = str(v.get("state") or "")
                    site = per_site.setdefault(
                        str(v.get("siteId")),
                        {
                            "site": v.get("siteName"),
                            "shifts": 0,
                            "present": 0,
                            "late": 0,
                            "no_show": 0,
                            "unfilled": 0,
                            "upcoming": 0,
                        },
                    )
                    late = st == "late_on_duty" or "LATE" in (
                        (v.get("attendance") or {}).get("flags") or []
                    )
                    for bucket in (site, day):
                        bucket["shifts"] += 1
                        bucket["present"] += st in PRESENT
                        bucket["late"] += bool(late and st in PRESENT)
                        bucket["no_show"] += st == "no_show"
                        bucket["unfilled"] += st == "unfilled"
                    site["upcoming"] += st in ("upcoming", "awaiting")
                    name = v.get("personName")
                    if name:
                        g = per_guard.setdefault(
                            f"{name}|{v.get('staffNo') or ''}",
                            {
                                "guard": name,
                                "staff_no": v.get("staffNo"),
                                "shifts": 0,
                                "present": 0,
                                "late": 0,
                                "no_show": 0,
                            },
                        )
                        g["shifts"] += 1
                        g["present"] += st in PRESENT
                        g["late"] += bool(late and st in PRESENT)
                        g["no_show"] += st == "no_show"
                not_rostered += sum(
                    1 for a in sheet.get("notRostered") or [] if str(a.get("siteId")) in site_ids
                )
                for i in sheet.get("issues") or []:
                    if str(i.get("siteId")) in site_ids and i.get("date") == d.isoformat():
                        issues[str(i.get("issue"))] = issues.get(str(i.get("issue")), 0) + 1
            per_day.append(day)
            d += timedelta(days=1)
    except _Refused as e:
        return f"Error: {e}"
    due = lambda b: b["shifts"] - b.get("unfilled", 0) - b.get("upcoming", 0)  # noqa: E731
    total = {
        k: sum(s[k] for s in per_site.values())
        for k in ("shifts", "present", "late", "no_show", "unfilled", "upcoming")
    }
    for s in per_site.values():
        s["attendance_rate"] = _rate(s["present"], due(s))
    guards = sorted(per_guard.values(), key=lambda g: (-g["no_show"], -g["late"], g["guard"]))
    for g in guards:
        g["attendance_rate"] = _rate(g["present"], g["shifts"])
    out = {
        "place": place or "all sites this person sees",
        "period": {"from": start.isoformat(), "to": end.isoformat(), "days": len(per_day)},
        "companies": [c.get("name") for c in by_company.values()],
        "sites": [
            {
                "site": (r.get("site") or {}).get("name"),
                "zone_or_branch": r.get("branchName"),
                "client": (r.get("site") or {}).get("client"),
                "company": c.get("name"),
            }
            for c, r in matched
        ],
        "totals": {
            **total,
            "attendance_rate": _rate(total["present"], due(total)),
            "clock_ins_not_rostered": not_rostered,
        },
        "problems_raised": issues,
        "per_site": list(per_site.values()),
        "per_guard": guards[:GUARDS_SHOWN],
        "guards_total": len(guards),
        "per_day": per_day,
        "notes": "present = clocked in for a rostered shift (late counts as present and as late); "
        "attendance rate = present / (shifts - unfilled - not yet started). Figures are Prima's "
        "records as this person sees them.",
    }
    return json.dumps(out, ensure_ascii=False, separators=(",", ":"))


ATTENDANCE_TOOLS = [
    Tool(
        "prima_attendance_summary",
        "Attendance summary from Prima",
        "Summarise guard attendance from Prima for a place and a period in ONE call (use this "
        "instead of reading Prima's attendance day by day): the sites that match the place (site "
        "name, code, client, address or zone/branch, e.g. 'Zon Jempol 4' or 'Seremban'), and per "
        "site, per guard and per day: shifts, present, late, no-shows, unfilled posts, the "
        "attendance rate and the problems Prima raised. Up to 62 days. Then write the report from "
        "it (make_document for a one-page PDF or Word file when asked).",
        {
            "type": "object",
            "properties": {
                "place": {"type": "string", "description": "site, zone, branch or area words"},
                "from": {
                    "type": "string",
                    "description": "YYYY-MM-DD (default: 1st of this month)",
                },
                "to": {"type": "string", "description": "YYYY-MM-DD (default: today)"},
                "company": {"type": "string", "description": "company name, when known"},
            },
            "required": ["place"],
        },
        "low",
        "allow",
        _summary,
    ),
]

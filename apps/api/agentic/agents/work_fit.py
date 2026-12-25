"""P212: whose work a request is, and whether it can be done here.

Fitri (22 Dec 2026): the AI should "utilize the skills and use them well, and then be able to
determine whether the task asked is possible to do or not, and is it within work scope or not".

The work-scope guard (scope_guard.py) only says work or not work, before anything starts. The
agent itself knew neither the job of the person in front of it nor what it had no means to do.
Now each request comes with two short facts, worked out here with no model call:

- who asks: their Prima post, unit, duties and approvals (prima/post_duties.json, from Prima's
  own post list) and which part of the Library their post opens (knowledge/area.py);
- what is not set up for them (no mailbox linked, no browser...), so it is said at the start
  instead of promised.

P212f: and how the job is done in Prima, from its own guide, with who holds the posts it names
(prima_guides.py).

P212c: and two more when the request itself calls for them, so a small model needs no tool call
to get them right: the posts that do the work it asks about, when that is another post than the
person's (or they ask who), and the one thing it needs that cannot be done here, first.

The rule that uses them is in the workspace rules (prompt.WORKSPACE_RULES, "Before you start").
`who_handles` finds the post that does a kind of work, to point the person to.
"""

import json
import re
from collections.abc import Iterable
from dataclasses import dataclass
from datetime import datetime
from functools import cache
from pathlib import Path
from typing import Any
from zoneinfo import ZoneInfo

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from ..brain import answers
from ..models import Agent, Branch, CustomRole, Membership, User

MAX_DUTIES = 6
MAX_TEXT = 1400


def today_note(tz: str, text: str = "") -> str:
    """P217: the day it is, with every request. Nothing told the AI, so it guessed: asked who had
    clocked in today, a small model looked up a day in 2027. The time too when the question is
    about now; otherwise only the day, so the same question can still be answered from before."""
    now = datetime.now(ZoneInfo(tz))
    clock = f", {now:%H:%M}" if answers.timely(text) else ""
    return f"(Today is {now:%A} {now.day} {now:%B %Y}, {now:%Y-%m-%d}{clock}.)"


@dataclass(frozen=True)
class Post:
    key: str
    label: str
    unit: str
    reports_to: tuple[str, ...]
    duties: tuple[str, ...]
    approves: tuple[str, ...]


@cache
def posts() -> dict[str, Post]:
    path = Path(__file__).parent.parent / "prima" / "post_duties.json"
    raw = json.loads(path.read_text("utf-8"))["posts"]
    return {
        k: Post(
            k,
            _plain(p["label"]),
            _plain(p["unit"]),
            tuple(p["reports_to"]),
            tuple(p["duties"]),
            tuple(p["approves"]),
        )
        for k, p in raw.items()
    }


def _plain(label: str) -> str:
    """ "Operations Manager (OM)" -> "Operations Manager"."""
    return re.sub(r"\s*\([^()]*\)\s*$", "", label or "").strip()


# ---------------------------------------------------------------- the person


def _reads(area: Any, m: Membership) -> str:
    if area is None or area.all:
        return "every company and unit"
    if area.departments:
        return "everything of their own unit, files anyone shared with them, and office-wide guides"
    if area.companies:
        return "everything of their own company, files shared with them, and office-wide guides"
    return "only files they added themselves, files shared with them, and office-wide guides"


async def person_note(db: AsyncSession, workspace_id: str, user_id: str | None) -> str:
    """Who this work is for: "" when there is nobody (the office's own work)."""
    if not user_id:
        return ""
    row = (
        await db.execute(
            select(Membership, User.name, Branch.name, CustomRole.name)
            .join(User, User.id == Membership.user_id)
            .outerjoin(Branch, Branch.id == Membership.branch_id)
            .outerjoin(CustomRole, CustomRole.id == Membership.custom_role_id)
            .where(Membership.workspace_id == workspace_id, Membership.user_id == user_id)
        )
    ).first()
    if row is None:
        return ""
    m, name, company, role_name = row
    from ..knowledge import area as areas  # late: knowledge imports the agents

    raw = areas.parse(m.library_area)
    post = posts().get(raw.post) if raw and raw.post else None
    title = _plain(role_name or "") or (post.label if post else "") or (m.job_title or "").strip()
    who = ", ".join(x for x in (name, title, company) if x)
    lines = [f"For: {who}."]
    if post:
        lines[0] = f"For: {name}, {title} ({post.unit}{f', {company}' if company else ''})."
        boss = " or ".join(posts()[k].label for k in post.reports_to if k in posts())
        if boss:
            lines[0] += f" Reports to the {boss}."
        lines.append("Their work: " + " ".join(post.duties[:MAX_DUTIES]))
        if post.approves:
            lines.append("They approve or decide: " + "; ".join(post.approves) + ".")
    elif not (raw and raw.post) and m.role not in ("owner", "admin"):
        lines.append("They hold no Prima post yet, so their exact duties are not on record.")
    area = areas.of_member(m)
    lines.append(
        f"The Library shows them {_reads(area, m)}."
        + (
            ""
            if area is None or area.all
            else " A paper you do not find may still exist: say it is not among the files they "
            "can see, never that the company has none."
        )
    )
    lines.insert(  # second, so a long list of duties never cuts it off
        1,
        "This is the person you are answering: say 'you' (Malay: anda) to them alone, never their "
        "name or post as if they were someone else. Who is named in the request is another "
        "person: 'Aina has 8 days', not 'you have'.",
    )
    body = "\n".join(lines)
    return f"<person>\n{body[:MAX_TEXT]}\n</person>"


# ---------------------------------------------------------------- what is not possible here


def means() -> tuple[tuple[frozenset[str], str, str], ...]:
    """(the tools, what they do, how the person gets it): named only when none is offered."""
    from ..devices.core import PC_TOOLS
    from ..microsoft.access import MAIL_TOOLS, TEAMS_TOOLS
    from ..prima.client import TOOL_NAMES

    return (
        (
            frozenset(MAIL_TOOLS),
            "read or draft in their Outlook",
            "they connect Microsoft 365 in My account",
        ),
        (frozenset(TEAMS_TOOLS), "read or post in their Teams", ""),
        (
            frozenset({"browser_open"}),
            "sign in to a website or fill a web form",
            "a manager allows the browser for this AI",
        ),
        (frozenset(TOOL_NAMES), "read or record in Prima", ""),
        (frozenset(PC_TOOLS), "open files on their own computer", ""),
    )


def _named(offered: Iterable[Any]) -> set[str]:
    out = set()
    for t in offered:
        if isinstance(t, str):
            out.add(t)
        elif isinstance(t, dict):
            out.add(str((t.get("function") or {}).get("name") or ""))
    return out


def limits_note(offered: Iterable[Any]) -> str:
    """What this AI has no means to do now, in one line ("" when nothing is missing)."""
    have = _named(offered)
    missing = [
        what + (f" ({how})" if how else "") for tools, what, how in means() if not have & tools
    ]
    if not missing:
        return ""
    return "You cannot do these for them now: " + "; ".join(missing) + "."


# The tool groups whose work needs something set up first (tool_groups.GROUPS -> what is missing).
_NEEDS = {
    "mail": (
        "their Outlook",
        "open, search, save a draft in or send from",
        "they connect it in My account, Microsoft 365",
        "write the full email here, ready to copy, with the subject",
    ),
    "teams": (
        "their Teams",
        "read or post in",
        "they connect Microsoft 365 in My account",
        "write the message here, ready to copy",
    ),
    "website": (
        "a website",
        "sign in to or fill a form on",
        "a manager allows the browser for this AI",
        "prepare the text and figures for them to enter",
    ),
    "computer": (
        "their own computer",
        "open files on",
        "they upload the file in this chat",
        "do the rest",
    ),
}


def needs_note(offered: Iterable[Any], text: str) -> str:
    """This request needs something that is not set up: said about this request, not in
    general ("" when nothing it needs is missing)."""
    from .tool_groups import GROUPS, groups_for  # late: small, but only chats use it

    have = _named(offered)
    lines = []
    for g in groups_for(text):
        if g not in _NEEDS or have & set(GROUPS[g].tools):
            continue
        what, act, how, instead = _NEEDS[g]
        lines.append(
            f"You cannot {act} {what} now. If this request needs that, your first line says so and "
            f"how to get it ({how}); then {instead}. Never say it was sent, saved or opened."
        )
    return "\n".join(lines)


_ASKS_WHO = re.compile(
    r"\bwho(?:m|se)?\b|\bwhich (?:post|person|unit|department|officer)\b|"
    r"\bsiapa(?:kah)?\b|\bjabatan mana\b|\bunit mana\b",
    re.IGNORECASE,
)


async def whose_note(db: AsyncSession, workspace_id: str, user_id: str | None, text: str) -> str:
    """The posts that do the work asked about, when it is another post's or they ask who."""
    asks = bool(_ASKS_WHO.search(text or ""))
    found = [p for s, p in _scored(text) if s >= 2][:2]
    if not found:
        return ""
    m = await db.get(Membership, (workspace_id, user_id)) if user_id else None
    raw = getattr(m, "library_area", None)
    own = str(raw.get("post") or "") if isinstance(raw, dict) else ""
    if not asks and (not own or any(p.key == own for p in found)):
        return ""
    lines = [await _line(db, workspace_id, p) for p in found]
    return (
        "On record in Prima, work like this belongs to:\n"
        + "\n".join(lines)
        + "\nName the post and the person from here, never from a guess. If this list does not "
        "fit the request, use who_handles with other words."
    )


async def guide_note(db: AsyncSession, workspace_id: str, text: str) -> str:
    """Prima's guide for the job asked about, and the people in the posts it names."""
    from ..prima import client  # late: prima imports the agents
    from . import prima_guides

    if not client.enabled(workspace_id) or not (guide := prima_guides.note(text)):
        return ""
    who = []
    for key in prima_guides.posts_in(guide.split("<prima_guide>")[1]):
        names = await holders(db, workspace_id, key)
        if names and key in posts():
            more = " and others" if len(names) > 2 else ""
            who.append(f"{posts()[key].label}: {', '.join(names[:2])}{more}")
    return guide + (f"\nIn those posts now: {'; '.join(who)}." if who else "")


async def note(
    db: AsyncSession,
    agent: Agent,
    user_id: str | None,
    offered: Iterable[Any] | None = None,
    text: str = "",
) -> str:
    """The facts for one request: who asks, their job, whose work it is, and what is not
    possible here."""
    parts = [await person_note(db, agent.workspace_id, user_id)]
    if text:
        parts.append(await whose_note(db, agent.workspace_id, user_id, text))
        parts.append(await guide_note(db, agent.workspace_id, text))
    if offered is not None:
        offered = list(offered)
        parts.append(limits_note(offered))
        if text:
            parts.append(needs_note(offered, text))
    return "\n".join(p for p in parts if p)


async def unseen_note(db: AsyncSession, agent: Agent) -> str:
    """A Library search came back empty for someone who does not see all of it: said so, so the
    AI never answers "there is no such document" about one it is not shown."""
    from ..engine import acting
    from ..knowledge import area as areas

    uid = acting.current() or getattr(agent, "owner_user_id", None)
    m = await db.get(Membership, (agent.workspace_id, uid)) if uid else None
    a = areas.of_member(m) if m is not None else None
    if a is None or a.all:
        return ""
    return (
        f" This person's Library shows them {_reads(a, m)}. The document may exist where they "
        "cannot see it: do not say it does not exist. Say it is not among the files they can see, "
        "and that whoever keeps it can share it with them (Library, Share); who_handles gives "
        "the post that keeps such documents."
    )


# ---------------------------------------------------------------- who does this work

_WORD = re.compile(r"[a-z0-9]+")
_STOP = frozenset(
    "a an and are as at be by for from has have in into is it its of on or that the this to with "
    "what when who how your you our one two do does done did every each their they all any new "
    "approve approval approves approved make prepare check need want help ask please work job "
    "company site sites".split()
)
# Words people use for a unit's work that Prima's duty lines do not spell out.
ALSO: dict[str, str] = {
    "hr": "leave cuti annual tahunan emergency kecemasan maternity bersalin unpaid sick sakit "
    "medical payslip salary gaji employee staff record onboarding resign recruitment hiring epf "
    "socso kwsp perkeso claim allowance",
    "proc_manager": "purchase buy order supplier quotation item stock inventory stok beli store "
    "uniform equipment rental",
    "proc_executive": "purchase order supplier quotation item stock inventory stok beli",
    "proc_storekeeper": "stock store issue return count stok uniform",
    "finance_leader": "invoice payment bayaran invois receipt account statement debtor tax sst "
    "claim reimbursement bank",
    "it_lead": "computer laptop printer password mailbox login account wifi network system "
    "website phone software komputer",
    "it_executive": "computer laptop printer password login wifi network software komputer",
    "marketing_executive": "tender proposal sebutharga brochure poster quotation client bid",
    "legal": "contract agreement kontrak lawsuit court letter demand notice",
    "transport": "vehicle car lorry driver fuel kereta kenderaan summons road tax",
    "arms_control": "firearm weapon gun vault senjata ammunition licence",
    "cms": "cctv alarm monitoring incident command centre",
    "fwm_manager": "foreign worker permit passport levy fomema hostel pekerja asing visa",
    "pdpa": "personal data privacy consent",
    "ops_om": "guard roster shift deployment pengawal jadual attendance",
    "act_manager": "audit investigation fraud discipline misconduct",
}


def _stems(text: str) -> set[str]:
    words = (w for w in _WORD.findall((text or "").lower()) if len(w) > 2 and w not in _STOP)
    # "guards" is "guard"; "cctv" and "bus" stay as they are.
    return {(w[:-1] if len(w) > 4 and w[-1] == "s" and w[-2] != "s" else w)[:6] for w in words}


def who_does(topic: str, limit: int = 3) -> list[Post]:
    """The posts whose work this is, best first."""
    return [p for _, p in _scored(topic)][:limit]


def _scored(topic: str) -> list[tuple[int, Post]]:
    want = _stems(topic)
    if not want:
        return []
    scored = []
    for i, p in enumerate(posts().values()):
        head = _stems(f"{p.label} {p.unit}")
        own = _stems(" ".join(p.approves)) | _stems(ALSO.get(p.key, ""))
        score = 2 * len(want & (head | own)) + len(want & _stems(" ".join(p.duties)))
        if score:
            scored.append((-score, i, p))
    scored.sort(key=lambda x: x[:2])
    best = -scored[0][0] if scored else 0
    return [(-s, p) for s, _, p in scored if -s * 2 > best]


async def holders(db: AsyncSession, workspace_id: str, key: str, limit: int = 3) -> list[str]:
    rows = await db.scalars(
        select(User.name)
        .distinct()  # one person with two sign-ins is one person
        .join(Membership, Membership.user_id == User.id)
        .where(
            Membership.workspace_id == workspace_id,
            Membership.library_area["post"].astext == key,
            User.is_active.is_(True),
            # The technical and test accounts hold posts to try screens: nobody to go to.
            User.name.not_ilike("System Developer%"),
            User.name.not_ilike("Demo %"),
        )
        .order_by(User.name)
        .limit(limit + 1)
    )
    return list(rows)


async def who_handles(db: AsyncSession, workspace_id: str, topic: str) -> str:
    found = who_does(topic)
    if not found:
        return (
            f"No Prima post names {topic!r} in its duties. Try other words (English works best), "
            "or ask the person which unit usually does it."
        )
    out = ["Posts whose work this is (from Prima's Staff posts), best match first:"]
    out += [await _line(db, workspace_id, p) for p in found]
    return "\n".join(out)


async def _line(db: AsyncSession, workspace_id: str, p: Post) -> str:
    async def held(key: str) -> str:
        names = await holders(db, workspace_id, key)
        return ", ".join(names[:3]) + (" and others" if len(names) > 3 else "")

    who = await held(p.key)
    where = f": {who}"
    if not who:
        where = ", nobody in it now"
        for k in p.reports_to:  # whoever it reports to covers it
            if k in posts() and (boss := await held(k)):
                where += f"; ask the {posts()[k].label} instead: {boss}"
                break
    return (
        f"- {p.label} ({p.unit}){where}. "
        + " ".join(p.duties[:3])
        + (f" Approves: {'; '.join(p.approves)}." if p.approves else "")
    )


async def _who_handles(ctx: Any, args: dict[str, Any]) -> str:
    topic = str(args.get("work") or "").strip()
    if not topic:
        return "Error: say what the work is, e.g. 'staff claims'."
    return await who_handles(ctx.db, ctx.workspace.id, topic[:300])


def tools() -> tuple[Any, ...]:
    from .tools import Tool  # late: tools.py registers this

    return (
        Tool(
            "who_handles",
            "Who does this work",
            "Which post (jawatan) in the company does a kind of work, and who holds it: for work "
            "that belongs to another post or unit than the person asking, or when they ask who to "
            "go to (leave, claims, purchases, stock, IT repairs, permits, tenders, vehicles...).",
            {
                "type": "object",
                "properties": {
                    "work": {
                        "type": "string",
                        "description": "The work in a few English words, e.g. 'approve purchase "
                        "order', 'staff claims', 'foreign worker permit'",
                    }
                },
                "required": ["work"],
            },
            "low",
            "allow",
            _who_handles,
        ),
    )

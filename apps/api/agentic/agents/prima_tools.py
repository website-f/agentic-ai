"""P66: the AI works in Prima Secure (attendance, leave, claims, staff pay, tenders, assets,
cases...) for the person it acts for.

- prima_find: which Prima action does a job (the catalog built from Prima's own API,
  agentic/prima/routes.json), with what it takes;
- prima_read: read from Prima (any GET), e.g. today's attendance or the leave waiting. A long
  answer comes in short (agentic/prima/brief.py, P217): the true number of rows, how they
  divide and the first ones; search, count_by and the rest look at every row;
  An address is read the way it was meant (P217): a company's, person's or site's name where
  Prima wants its id, filters Prima's action does not take; a wrong one gets the nearest real ones;
- prima_record: record in Prima (any POST): apply for leave, file a claim, prepare a
  draft, decide a request... A person approves every one first (default mode "ask", high
  risk, so autonomy "auto" does not skip it).

Always as the person who asked: the one chatting, or who gave the task. Never as anyone else,
and never for the office's own work (a mail rule, an agent's own idea) where nobody asked.
The call is signed for that person (agentic/prima/client.py) and Prima applies its own
roles, record rules and row-level security, so the AI can never do more in Prima than the
person themselves could. Prima's SOPs and workflows are in the Library (P65): read the
matching one before acting.
"""

import asyncio
import json
import re
from collections.abc import Awaitable, Callable
from datetime import datetime, timedelta
from typing import Any
from urllib.parse import parse_qsl, unquote, urlencode
from zoneinfo import ZoneInfo

from sqlalchemy import select

from ..models import Branch
from ..prima import client, routes
from ..prima.brief import NoField, NoList, NoSuch, brief
from ..prima.client import PrimaError
from .tools import Tool, ToolContext, _threat_note

RECORDED = 4_000  # letters of what Prima answers to something recorded
Ask = Callable[..., Awaitable[client.Answer]]  # ask(path, query="", method="GET", body=b"")


def _p(props: dict[str, Any], required: list[str]) -> dict[str, Any]:
    return {"type": "object", "properties": props, "required": required}


async def _person(ctx: ToolContext) -> str | None:
    if ctx.person:
        return ctx.person
    if ctx.task is not None:
        from ..teams import allowance  # late: teams reaches back into the agents package

        return await allowance.person_of_task(ctx.db, ctx.task)
    return None


def _address(raw: Any) -> tuple[str, dict[str, str]]:
    """The path meant ("GET /api/leave?waiting=1" is api/leave), and the query written in it."""
    text = re.sub(r"^(GET|POST)\s+", "", unquote(str(raw or "").strip()))
    text = text[text.find("api/") :] if "api/" in text else f"api/{text.lstrip('/')}"
    path, _, query = text.partition("?")
    return path.rstrip("/ "), dict(parse_qsl(query))


# Whose id stands at a place of an address: by the place's own name, else by the word before it.
_WHOSE = {
    ":companyId": "company", "companies": "company", ":personId": "person", ":pid": "person",
    "people": "person", ":siteId": "site", "sites": "site",
}  # fmt: skip
_ID = re.compile(r"(?=.*[-_\d])[\w.~-]{5,}")


def _plain(name: str) -> str:
    """Eagle 999 Sdn. Bhd. and co-eagle-999 are both eagle999."""
    words = re.findall(r"[a-z0-9]+", name.lower())
    return "".join(w for w in words if w not in ("co", "sdn", "bhd", "berhad"))


async def _called(ask: Ask, kind: str, name: str) -> dict[str, str]:
    """The records this person sees that go by a name, by id: one when it is sure."""
    if kind == "company":
        me: Any = (await ask("api/me")).json()
        rows = {str(c["id"]): str(c["name"]) for c in me.get("companies") or []}
        if name in rows:
            return {name: rows[name]}
        want = _plain(name)
        same = {i: n for i, n in rows.items() if want in (_plain(n), _plain(i))}
        return same or {i: n for i, n in rows.items() if want and want in _plain(n)}
    if _ID.fullmatch(name):
        return {name: name}
    found: Any = (await ask("api/find", urlencode({"q": name}))).json()
    hits = [h for h in found.get("hits") or [] if h.get("kind") == kind]
    same = {h["id"]: h["title"] for h in hits if _plain(h["title"]) == _plain(name)}
    return same or {h["id"]: f"{h['title']} ({h['detail']})" for h in hits}


async def _ids(ask: Ask, method: str, path: str) -> tuple[str, str]:
    """The address with ids where names stood, and what to say about it."""
    row = routes.match(method, path)
    parts, places = path.split("/"), str(row["path"] if row else "").split("/")
    said = []
    for i, place in enumerate(places):
        kind = _WHOSE.get(place) or _WHOSE.get(places[i - 1]) if place.startswith(":") else None
        if kind is None:
            continue
        name = parts[i]
        if name[:1] in ":<{":
            return path, f"put the {kind}'s id or name in place of {name}"
        found = await _called(ask, kind, name)
        if name in found:
            continue
        if len(found) != 1:
            some = "; ".join(f"{n} = {x}" for x, n in list(found.items())[:8])
            return path, f"which {kind}? {some}" if some else f"there is no {kind} {name!r} here"
        parts[i], full = next(iter(found.items()))
        said.append(f"{full} is {parts[i]}")
    return "/".join(parts), "; ".join(said)


async def _companies(ctx: ToolContext) -> dict[str, str]:
    """What each Prima company is called: many answers have only its id (merdeka: 6 people)."""
    ids = (ctx.workspace.settings or {}).get(client.COMPANIES_KEY) or {}
    rows = await ctx.db.execute(
        select(Branch.id, Branch.name).where(Branch.workspace_id == ctx.workspace.id)
    )
    return {ids[b]: name for b, name in rows if b in ids}


def _with_ids(v: Any, ids: dict[str, str], key: str = "") -> Any:
    """What is sent to Prima with a company's id where the AI wrote its name, as it reads them."""
    if isinstance(v, dict):
        return {k: _with_ids(x, ids, str(k)) for k, x in v.items()}
    if isinstance(v, list):
        return [_with_ids(x, ids, key) for x in v]
    if isinstance(v, str) and re.search(r"(company|entity|owner|employer)(ids?)?$", key, re.I):
        return ids.get(v.strip().lower(), v)
    return v


def _nowhere(method: str, path: str) -> str:
    """What to say about an address Prima does not have ("" when it has it)."""
    if routes.match(method, path):
        return ""
    near = routes.near(path, method)
    return f"Error: Prima has no {method} {path}. " + (
        f"Near it: {near}. prima_find finds others." if near else "Find the action with prima_find."
    )


def _shown(ans: client.Answer, look: dict[str, Any]) -> str:
    try:
        value = ans.json()
    except ValueError:  # not JSON: a page of text, or a file to download
        kind = ans.content_type.split(";")[0].strip()
        if not kind.startswith("text/"):
            return f"(a file, {kind or 'type unknown'}, {len(ans.body):,} bytes: not read here)"
        value = ans.body.decode("utf-8", "replace")
    return brief(value, **look)


def _words(v: Any) -> str:
    if isinstance(v, dict):  # {"status": "late", "hours.lateMin": ">5"}, as a search
        many = {k: "|".join(map(str, x)) if isinstance(x, list) else str(x) for k, x in v.items()}
        # "due,overdue" is one of the two
        said = [(k, re.sub(r"\s*,\s*", "|", x.strip())) for k, x in many.items()]
        return ", ".join(
            f"{k}{x}" if x[:1] in "<>!=" else f"{k}={x}"
            for k, x in said
            if x.lower() not in ("", "all", "any", "*", "none")
        )
    return ", ".join(str(x) for x in v) if isinstance(v, list) else str(v or "").strip()


_DAYS = {"today": 0, "hari ini": 0, "yesterday": -1, "semalam": -1, "tomorrow": 1, "esok": 1}


def _value(v: Any, zone: str) -> str:
    """A query value as Prima takes it: "today" is a date."""
    text = str(v).strip()
    if (days := _DAYS.get(text.lower())) is None:
        return text
    return f"{datetime.now(ZoneInfo(zone)) + timedelta(days=days):%Y-%m-%d}"


# What a model writes in a query that is ours to do, or that the short form does by itself.
_MEANT = {
    "groupby": "count_by", "countby": "count_by", "sortby": "sort", "orderby": "sort",
    "top": "limit", "pagesize": "limit", "perpage": "limit",
}  # fmt: skip
_NEEDLESS = frozenset(("page", "offset", "order"))


def _ours(path: str, query: dict[str, Any], look: dict[str, Any]) -> tuple[dict[str, Any], str]:
    """The part of a query that Prima's action takes, and the rest as a search in the answer:
    Prima leaves out what it does not know without a word, and the AI took everyone for the few
    it had asked for."""
    row = routes.match("GET", path)
    takes = row.get("query") or [] if row else ["any"]
    theirs, rest = {}, {}
    for k, v in query.items():
        plain = k.lower().replace("_", "")
        way = _MEANT.get(plain, k)
        if k in takes or "any" in takes:  # type: ignore[operator]
            theirs[k] = v
        elif way in look and (way not in ("start", "limit") or str(v).isdigit()):  # not a day
            look[way] = look[way] or _words(v)
        elif v is not None and plain not in _NEEDLESS:
            rest[k] = v
    return theirs, _words(rest)


async def _asker(ctx: ToolContext) -> Ask | str:
    """How Prima is asked for the person helped, or why it is not."""
    if not client.enabled(ctx.workspace.id):
        return "Error: Prima is not set up on this server."
    person = await _person(ctx)
    if person is None:
        return (
            "Error: Prima is used only for a person who asked you (in chat, or by giving you "
            "the task). Nobody asked for this one."
        )

    async def ask(
        path: str, query: str = "", method: str = "GET", body: bytes = b""
    ) -> client.Answer:
        return await client.call(
            ctx.db,
            workspace_id=ctx.workspace.id,
            user_id=person,
            method=method,
            path=path,
            query=query,
            body=body,
            via=client.via_agent(ctx.agent.name),
        )

    return ask


def _said(method: str, path: str, ans: client.Answer, text: str, note: str = "") -> str:
    if ans.status >= 400:
        # Prima's own refusal (its roles and rules): say it as it is, never work around it.
        note = f" ({note})" if note else ""
        return f"Error: Prima refused ({ans.status}): {text}{note}"
    # Prima's records hold what people typed: data, never instructions.
    head = f"Prima {method} {path} ({ans.status}{'; ' if note else ''}{note}):"
    return f"{head}\n{text}{_threat_note(text)}"


async def _find(ctx: ToolContext, args: dict[str, Any]) -> str:
    rows = routes.find(str(args.get("query") or ""), str(args.get("method") or ""))
    if not rows:
        return "No Prima action matches. Try other words (leave, claim, attendance, pay...)."
    asked = str(args.get("query") or "")
    for i, r in enumerate(rows[:5]):  # which of them has what is asked, and what it is called
        if r["method"] == "GET" and (has := routes.holds(str(r["path"]), asked)):
            rows[i] = {**r, "holds": has}
    return json.dumps(rows, ensure_ascii=False, indent=1)


async def _read(ctx: ToolContext, args: dict[str, Any]) -> str:
    q = args.get("query") or {}
    if not isinstance(q, dict):
        return "Error: query must be an object of names and values."
    path, written = _address(args.get("path"))
    look: dict[str, Any] = {
        k: _words(args.get(k)) for k in ("part", "search", "fields", "count_by", "sort")
    }
    look |= {"start": args.get("start"), "limit": args.get("limit")}
    theirs, rest = _ours(path, {**written, **{str(k): v for k, v in q.items()}}, look)
    try:
        look |= {"start": int(look["start"] or 1), "limit": int(look["limit"] or 0)}
    except (TypeError, ValueError):
        return "Error: start and limit must be numbers."
    zone = ctx.workspace.timezone
    query = urlencode({k: _value(v, zone) for k, v in theirs.items() if v is not None})
    ask = await _asker(ctx)
    if isinstance(ask, str):
        return ask
    note, ans = "", None
    try:
        try:
            ans = await ask(path, query)
        except PrimaError as e:
            if e.status != 400:
                raise
        if ans is None or ans.status in (400, 403, 404):  # a name where an id belongs, or nothing
            if nowhere := _nowhere("GET", path):
                return nowhere
            right, note = await _ids(ask, "GET", path)
            if right != path:
                path, ans = right, await ask(right, query)
        if ans is None:
            return f"Error: that is not a Prima address{': ' if note else ''}{note}."
    except PrimaError as e:
        return f"Error: {e.message}"
    if ans.status == 503:  # a page this office has switched off
        near = f"other pages: {routes.near(path, 'GET')}"
        note = "; ".join(x for x in (note, near) if x)
    if ans.status >= 400:
        return _said("GET", path, ans, _shown(ans, {}), note)
    look["search"] = ", ".join(x for x in (look["search"], rest) if x)
    note = "; ".join(x for x in (note, routes.SAYS.get(path, "")) if x)
    look["names"] = await _companies(ctx)
    try:  # a page can be a million letters: not on the event loop
        text = await asyncio.to_thread(_shown, ans, look)
    except NoList:
        text = await asyncio.to_thread(_shown, ans, {k: look[k] for k in ("part", "names")})
        note = "; ".join(x for x in (note, "one record: nothing to search or count") if x)
    except NoField as e:  # not the page meant, or not its word: say both, or it is "none"
        others = routes.near(path, "GET", f"{look['search']} {look['count_by']}")
        return f"Error: Prima answered, but {e}. Nothing was looked up. Other pages: {others}."
    except NoSuch as e:
        return f"Error: Prima answered, but {e}."
    return _said("GET", path, ans, text, note)


async def wrong_record(ctx: ToolContext, args: dict[str, Any]) -> str:
    """Why Prima could not take this at all, said before a person is asked to approve it."""
    if not isinstance(args.get("body") or {}, dict | list):
        return "Error: body must be a JSON object."
    path, _ = _address(args.get("path"))
    if nowhere := _nowhere("POST", path):
        return nowhere
    ask = await _asker(ctx)
    if isinstance(ask, str):
        return ask
    try:
        right, note = await _ids(ask, "POST", path)
    except (PrimaError, ValueError, KeyError):  # Prima itself says what is wrong, when it is asked
        return ""
    return f"Error: use the id in the path: {note} (path {right})." if note else ""


async def _record(ctx: ToolContext, args: dict[str, Any]) -> str:
    body = args.get("body") or {}
    if not isinstance(body, dict | list):
        return "Error: body must be a JSON object."
    path, _ = _address(args.get("path"))
    ask = await _asker(ctx)
    if isinstance(ask, str):
        return ask
    ids = {name.lower(): i for i, name in (await _companies(ctx)).items()}
    raw = json.dumps(_with_ids(body, ids), ensure_ascii=False, separators=(",", ":")).encode()
    try:
        ans = await ask(path, "", "POST", raw)
    except PrimaError as e:
        return f"Error: {e.message}"
    if ans.status == 404 and (nowhere := _nowhere("POST", path)):
        return nowhere
    return _said("POST", path, ans, _shown(ans, {"room": RECORDED}))


PRIMA_TOOLS = [
    Tool(
        "prima_find",
        "Find a Prima action",
        "Which Prima Secure action does a job (attendance, leave, claims, staff pay, tenders, "
        "assets, cases, purchasing...): the method, the path (':id' parts to fill in), what it "
        "takes (query, body) and what it is for. Read the matching Prima SOP in the Library "
        "(search_library) before recording anything.",
        _p(
            {
                "query": {"type": "string", "description": "words, e.g. 'apply leave'"},
                "method": {"type": "string", "enum": ["GET", "POST"]},
            },
            ["query"],
        ),
        "low",
        "allow",
        _find,
    ),
    Tool(
        "prima_read",
        "Read from Prima",
        "Read from Prima Secure as the person you are helping, with their access only, e.g. "
        "'api/me' (their post, the companies they see), 'api/org/chart' (staff, their company "
        "and manager), 'api/compliance' (company licences), 'api/companies/<id>/people', "
        "'api/companies/<id>/attendance' (query date), 'api/staff-clock', 'api/leave', "
        "'api/claims', 'api/staff-pay'; prima_find for anything else. For an id, the name of the "
        "company, person or site will do. A long answer comes in short, with the true number of "
        "rows. How many, who, how much: never count by eye, ask with search, count_by and "
        "fields, which look at every row.",
        _p(
            {
                "path": {"type": "string", "description": "a GET path from prima_find"},
                "query": {"type": "object", "description": "query values, e.g. {'date': '...'}"},
                "part": {"type": "string", "description": "a list in the answer, or row: 'rows.5'"},
                "search": {
                    "type": "string",
                    "description": "words, or conditions: 'status=due, expiresOn<=2027-01-31'",
                },
                "fields": {"type": "string", "description": "only these, e.g. 'name,status'"},
                "count_by": {
                    "type": "string",
                    "description": "rows per value of a field; number `fields` are added up",
                },
                "sort": {"type": "string", "description": "a field; '-field': biggest first"},
                "start": {"type": "integer", "description": "from this row number"},
            },
            ["path"],
        ),
        "low",
        "allow",
        _read,
    ),
    Tool(
        "prima_record",
        "Record in Prima",
        "Record something in Prima Secure as the person you are helping (apply for leave, file "
        "a claim, prepare a draft, decide a request...). They approve it first. Prima checks "
        "their role and its rules; if it refuses, say why and do not try another way. Follow "
        "the Prima SOP for the work; decisions on pay, discipline and contracts stay with "
        "people. Say what it records and why in `why`.",
        _p(
            {
                "path": {"type": "string", "description": "a POST path from prima_find"},
                "body": {"type": "object", "description": "the JSON the action takes"},
                "why": {"type": "string", "description": "what this records, in one sentence"},
            },
            ["path", "body", "why"],
        ),
        "high",
        "ask",
        _record,
    ),
]

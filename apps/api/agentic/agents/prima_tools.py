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
  risk, so autonomy "auto" does not skip it). Before they are asked it is held against what the
  action takes (agentic/prima/bodies.py, P217): a wrong word, a missing field or a file Prima
  does not keep goes back to the AI. A name does for an id, a Library file for a document, and
  the person reads a form ("Kind: Annual, From: 14 Jan 2027"), not JSON.

Always as the person who asked: the one chatting, or who gave the task. Never as anyone else,
and never for the office's own work (a mail rule, an agent's own idea) where nobody asked.
The call is signed for that person (agentic/prima/client.py) and Prima applies its own
roles, record rules and row-level security, so the AI can never do more in Prima than the
person themselves could. Prima's SOPs and workflows are in the Library (P65): read the
matching one before acting.
"""

import asyncio
import base64
import json
import re
from collections.abc import Awaitable, Callable
from datetime import datetime, timedelta
from typing import Any
from urllib.parse import parse_qsl, unquote, urlencode
from zoneinfo import ZoneInfo

from sqlalchemy import select

from ..models import AgentMessage, Branch
from ..prima import bodies, client, routes
from ..prima.adopt import CENTRAL_NAMES
from ..prima.brief import NoField, NoList, NoSuch, brief, names_in, said_in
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
_ME = frozenset("me my myself self saya".split())  # the person asking


def _plain(name: str) -> str:
    """Eagle 999 Sdn. Bhd. and co-eagle-999 are both eagle999."""
    words = re.findall(r"[a-z0-9]+", name.lower())
    return "".join(w for w in words if w not in ("co", "sdn", "bhd", "berhad"))


class NoRecord(ValueError):
    """The person asking has no staff record (Prima cannot tell whose leave or claim it is), or no
    team."""


class Twins(Exception):
    """One person with a staff record in more than one company: the name asked for, and
    [(the address, whose it is)]."""


async def _central(ask: Ask, name: str) -> list[dict[str, str]]:
    """Staff of Prima's central employers (PWVSB, Goodwill: half of the office), whom its search
    leaves out. HR and the leaders may open them, and find them in these lists."""
    hits = []
    for company, called in CENTRAL_NAMES.items():
        ans = await ask(f"api/companies/{company}/people", urlencode({"q": name}))
        if ans.status != 200:
            break
        rows: Any = ans.json()
        for p in (row["person"] for row in rows):
            known = (p.get("staffNo"), called, "left" if p.get("status") == "left" else "")
            detail = " · ".join(x for x in known if x)
            hits.append({"id": p["id"], "title": p["name"], "detail": detail})
    return hits


async def _at_work(ask: Ask, name: str) -> dict[str, str]:
    """Somebody's work goes by the id of their sign-in, not of their staff record."""
    if name.startswith("u-"):
        return {name: name}
    team: Any = (await ask("api/work/team")).json()  # my own team, and everybody for a leader
    rows = [*(team.get("people") or []), *(team.get("staff") or [])]
    known = {str(p.get("userId") or p.get("id")): str(p["name"]) for p in rows}
    if not known:
        raise NoRecord("Prima shows somebody's tasks only to their own manager and the leaders")
    same = {i: n for i, n in known.items() if _plain(n) == _plain(name)}
    return same or {i: n for i, n in known.items() if _plain(name) in _plain(n)}


async def _called(ask: Ask, kind: str, name: str) -> dict[str, str]:
    """The records this person sees that go by a name, by id: one when it is sure."""
    if kind == "staff member":
        return await _at_work(ask, name)
    if kind != "company" and _ID.fullmatch(name) and not name.startswith("u-"):
        return {name: name}
    me: Any = (await ask("api/me")).json()
    if kind == "company":
        # HR and the leaders open the central employers too, which are not among their companies.
        rows = CENTRAL_NAMES | {str(c["id"]): str(c["name"]) for c in me.get("companies") or []}
        if name in rows:
            return {name: rows[name]}
        want = _plain(name)
        same = {i: n for i, n in rows.items() if want in (_plain(n), _plain(i))}
        return same or {i: n for i, n in rows.items() if want and want in _plain(n)}
    user = me.get("user") or {}
    if kind == "person" and (name.lower() in _ME or name in (user.get("id"), user.get("name"))):
        if not user.get("personId"):
            raise NoRecord("the person asking has no staff record in Prima (HR links it)")
        return {str(user["personId"]): str(user.get("name"))}
    found: Any = (await ask("api/find", urlencode({"q": name}))).json()
    hits = [h for h in found.get("hits") or [] if h.get("kind") == kind]
    if kind == "person":
        hits += await _central(ask, name)
    same = [h for h in hits if _plain(h["title"]) == _plain(name)]
    if len({h["id"] for h in same}) == 1:
        return {same[0]["id"]: same[0]["title"]}
    return {h["id"]: f"{h['title']} ({h['detail'].strip(' ·')})" for h in same or hits}


async def _request(ctx: ToolContext) -> str:
    """What was asked for: the job, or the last message of the person in this chat."""
    if ctx.task is not None:
        return f"{ctx.task.title} {ctx.task.brief}"
    if ctx.session_id is None:
        return ""
    mine = AgentMessage.session_id == ctx.session_id, AgentMessage.role == "user"
    last = select(AgentMessage.content).where(*mine).order_by(AgentMessage.id.desc()).limit(1)
    return await ctx.db.scalar(last) or ""


def _the_one(found: dict[str, str], request: str) -> dict[str, str]:
    """The one of several people whose name the request says the most of: a small model looked for
    "Muhammad" when it was asked about Muhammad Jebat, and told the person there were too many."""
    said = set(re.findall(r"\w{3,}", request.lower()))
    of = {i: set(re.findall(r"\w{3,}", n.split(" (")[0].lower())) & said for i, n in found.items()}
    most = max(map(len, of.values()), default=0)
    best = {i: found[i] for i, words in of.items() if len(words) == most}
    return best if most > 1 and len(best) == 1 else found


async def _ids(
    ask: Ask, method: str, path: str, request: Callable[[], Awaitable[str]] | None = None
) -> tuple[str, str]:
    """The address with ids where names stood, and what to say about it."""
    row = routes.match(method, path)
    parts, places = path.split("/"), str(row["path"] if row else "").split("/")
    said = []
    for i, place in enumerate(places):
        kind = _WHOSE.get(place) or _WHOSE.get(places[i - 1]) if place.startswith(":") else None
        if kind is None:
            continue
        if path.startswith("api/work/people/"):
            kind = "staff member"
        name = parts[i]
        if name[:1] in ":<{":
            return path, f"put the {kind}'s id or name in place of {name}"
        try:
            found = await _called(ask, kind, name)
        except NoRecord as e:
            return path, str(e)
        if name in found:
            continue
        if len(found) > 1 and request:
            found = _the_one(found, await request())
        if len(found) != 1:
            some = "; ".join(f"{n} = {x}" for x, n in list(found.items())[:8])
            some += f"; and {len(found) - 8} more" if len(found) > 8 else ""
            alike = len({_plain(n.split(" (")[0]) for n in found.values()}) == 1
            if alike and len(found) <= 3 and method == "GET":  # who works for two companies
                here = [("/".join([*parts[:i], x, *parts[i + 1 :]]), n) for x, n in found.items()]
                raise Twins(name, here)
            return path, f"which {kind}? {some}" if some else f"there is no {kind} {name!r} here"
        parts[i], full = next(iter(found.items()))
        said.append(f"{name} is {full}: {parts[i]}")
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
        if b'"data:image/' in ans.body:  # P219: a photo (a face) is never read to a model
            value = json.loads(re.sub(rb'"data:image/[^"]*"', b'"(photo)"', ans.body))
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
        method, query, body = routes.as_sent(method, path, query, body)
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


_NOTHING = ("unknown", "Record<string, unknown>")


async def _find(ctx: ToolContext, args: dict[str, Any]) -> str:
    out = _rows(str(args.get("query") or ""), str(args.get("method") or ""))
    if not out:
        return "No Prima action matches. Try other words (leave, claim, attendance, pay...)."
    return "[" + ",\n".join(out) + "]"


def _rows(asked: str, method: str = "", limit: int = 12) -> list[str]:
    """The actions that fit, one line each, the first ones with what they give or take."""
    rows = routes.find(asked, method, limit)
    near = [*rows[:5], *[r for r in rows if r["method"] == "POST"][:3]]
    out = []
    for r in rows:  # which of them has what is asked, and what it is called
        path, steps = str(r["path"]), list(r.get("steps") or [])  # type: ignore[call-overload]
        # The path says its own places (:id), and "Record<string, unknown>" says nothing.
        row = {k: v for k, v in r.items() if k not in ("steps", "params") and v not in _NOTHING}
        if steps:  # the address as it is called: api/am/office/repairRequest
            row["path"] = path = bodies.at(path, steps[0])
        if r not in near:
            pass
        elif r["method"] == "GET" and (has := routes.holds(path, asked)):
            row["holds"] = has
        elif r["method"] == "POST" and (takes := bodies.asks(path, asked)):
            row = {k: v for k, v in row.items() if k != "body"} | {"takes": takes}
            if more := bodies.beside(str(r["path"]), steps):
                row["other_steps"] = more
        out.append(json.dumps(row, ensure_ascii=False))
    return out


def _filled(path: str, query: dict[str, Any], search: str) -> tuple[str, str]:
    """The address with its blank filled by the name beside it, and the search that is left:
    api/people/:id/profile with {"person": "Aina"}, or with a search for Aina."""
    parts = path.split("/")
    for i, x in enumerate(parts):
        if not x or x[0] not in ":<{":
            continue
        whose = _WHOSE.get(x) or _WHOSE.get(parts[i - 1], "")
        beside = [x.strip(":<>{}"), whose, f"{whose}Id"] + ["name"] * (whose == "person")
        said = re.sub(r"(?i)\b(?:or|and)\b|[\w.]*name\s*=", " ", search)  # "name=Siti OR name=Aina"
        if key := next((k for k in beside if query.get(k)), ""):
            parts[i] = str(query.pop(key))
        elif whose == "person" and said.strip() and not re.search(r"[=<>!|,]", said):
            parts[i], search = " ".join(said.split()), ""
    return "/".join(parts), search


async def _whole_name(ctx: ToolContext, ans: client.Answer, search: str) -> str:
    """The search for somebody by all of the name that the request has: "Lekir" is several people in
    the chart, and it was asked about Muhammad Tuah Lekir."""
    m = re.fullmatch(r"((?:[\w.]*name\s*=\s*)?)([^=<>!|,]+)", search)
    if m is None or not ans.content_type.startswith("application/json"):
        return search
    said = said_in(m[2].lower())
    found = {str(i): n for i, n in enumerate(set(names_in(ans.json()))) if said(n.lower())}
    if len(found) < 2:
        return search
    one = _the_one(found, await _request(ctx))
    return f"{m[1]}{next(iter(one.values()))}" if len(one) == 1 else search


def _new_here(page: str, ans: client.Answer, look: dict[str, Any]) -> str:
    """What to say beside the leave of somebody whose start day is not filled in: "8 days left,
    under two years here" was said as a fact."""
    asked = " ".join(str(look[k]) for k in ("part", "search", "fields")).strip()
    if page != "api/people/:id/profile" or asked and "leave" not in asked:
        return ""
    value: Any = ans.json()
    person = value.get("person") if isinstance(value, dict) else None
    if not isinstance(person, dict) or person.get("hiredOn"):
        return ""
    return (
        "the start day of this person is not filled in, so Prima counts their leave as for "
        "somebody new, without leave taken before Prima: say that with the days; HR fills it in"
    )


def _clocked_in(page: str, text: str) -> str:
    """How many came in, added up: "out" and "in" are both of them, and a small model that had to
    add the two numbers got it wrong."""
    if page != "api/staff-clock":
        return text

    def beside(line: re.Match[str]) -> str:  # by company: "Goodwill,9,out 4; not_in 3; in 2"
        n = re.findall(r"\b(?:in|out) (\d+)", line[0])
        return f"{line[0]}; clocked in {sum(map(int, n))}"

    text = re.sub(r"(?m)^.*\b(?:in|out) \d+.*$", beside, text)
    n = re.findall(r"(?m)^(?:in|out),(\d+)", text) if "\nstatus,rows" in text else []
    return f"{text}\nclocked in (in and out together),{sum(map(int, n))}" if len(n) == 2 else text


async def _read(ctx: ToolContext, args: dict[str, Any]) -> str:
    q = args.get("query") or {}
    if not isinstance(q, dict):
        return "Error: query must be an object of names and values."
    path, written = _address(args.get("path"))
    look: dict[str, Any] = {
        k: _words(args.get(k)) for k in ("part", "search", "fields", "count_by", "sort")
    }
    look |= {"start": args.get("start"), "limit": args.get("limit")}
    given = {**written, **{str(k): v for k, v in q.items()}}
    path, look["search"] = _filled(path, given, look["search"])
    theirs, rest = _ours(path, given, look)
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
            right, note = await _ids(ask, "GET", path, lambda: _request(ctx))
            if right != path:
                path, ans = right, await ask(right, query)
        if note.startswith("which "):  # "refused: not found (which ...)" was told as "no record"
            return (
                f"Error: more than one goes by that name. {note}. Read it again with the one that "
                "the request names (their whole name, or the id); ask only when you cannot tell."
            )
        if ans is None:
            return f"Error: that is not a Prima address{': ' if note else ''}{note}."
    except PrimaError as e:
        return f"Error: {e.message}"
    except Twins as e:  # told "which person?" with the same name twice, a small model gave up
        name, pages = e.args
        full = pages[0][1].split(" (")[0]
        texts = [
            f"{name} is {full}, with {len(pages)} staff records, one for each company they work "
            "for: say what each one has, with its company."
        ]
        again = {**args, "query": given, "search": look["search"]}
        for page, who in pages:
            texts.append(f"## {who}\n{await _read(ctx, {**again, 'path': page})}")
        return "\n\n".join(texts)
    if ans.status == 503:  # a page this office has switched off
        near = f"other pages: {routes.near(path, 'GET')}"
        note = "; ".join(x for x in (note, near) if x)
    if ans.status >= 400:
        return _said("GET", path, ans, _shown(ans, {}), note)
    look["search"] = ", ".join(x for x in (look["search"], rest) if x)
    whole = not any(look[k] for k in ("part", "search", "fields", "count_by"))
    page = str((routes.match("GET", path) or {}).get("path"))  # a person's whole file: 40 parts
    about = routes.SAYS.get(path) or routes.SAYS.get(page) or whole and routes.PAGES.get(page)
    note = "; ".join(x for x in (note, about, _new_here(page, ans, look)) if x)
    look["search"] = await _whole_name(ctx, ans, look["search"])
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
    return _said("GET", path, ans, _clocked_in(page, text), note)


# Whose record an id in a body is, by the name of its field: a name will do there too.
_BODY_IDS = {
    "personId": "person", "forPersonId": "person", "companyId": "company", "siteId": "site",
}  # fmt: skip


async def _now(ask: Ask, path: str, body: dict[str, Any]) -> dict[str, Any]:
    """The values a record has now. Prima's record form is saved as a whole, and what is not in
    it is emptied: a new expiry date must not take the licence's title away."""
    kind = path.removeprefix(f"{bodies.RECORDS}/")
    record = body.get("id") or (body.get("companyId") if kind == "company" else None)
    if path != f"{bodies.RECORDS}/{kind}" or not record or not _ID.fullmatch(str(record)):
        return {}
    ans = await ask(f"{path}/form", urlencode({"id": record}))
    form: Any = ans.json() if ans.status == 200 else {}
    return {k: v for k, v in (form.get("values") or {}).items() if v not in (None, "")}


async def _ready(
    ctx: ToolContext, ask: Ask, args: dict[str, Any]
) -> tuple[str, dict[str, str], Any, dict[str, str]]:
    """What is sent to Prima: the address and what stands after its "?", the body as the action
    takes it, and what a person reads in place of an id. ValueError says why Prima could not
    take it."""
    path, query = _address(args.get("path"))
    body = args.get("body") or {}
    if nowhere := _nowhere("POST", path):
        # An address made up: its own words for the record find the right one, one step sooner.
        why = str(args.get("why") or "")
        if len(why.split()) > 2 and (fits := _rows(why, "POST", 3)):
            nowhere = f"Prima has no POST {path}. What may do it:\n" + "\n".join(fits)
            nowhere += "\nprima_find finds others"
        raise ValueError(nowhere.removeprefix("Error: "))
    companies = await _companies(ctx)
    body = _with_ids(body, {name.lower(): i for i, name in companies.items()})
    if not isinstance(body, dict):
        return path, query, body, {}
    # An id that goes after the "?" is often put in the body (api/assets/extras/room/step).
    after = [k for k in (routes.match("POST", path) or {}).get("query") or () if k in body]
    if after and (fields := bodies.taken(path)[1]) is not None:
        moved = {k: str(body[k]) for k in after if k not in fields and f"{k}?" not in fields}
        query, body = moved | query, {k: v for k, v in body.items() if k not in moved}
    called: dict[str, str] = {}
    own = bodies.OWN.get(path)
    if own and not (body.get(own) or body.get("staffNo")):
        me: Any = (await ask("api/me")).json().get("user") or {}
        if not me.get(own):  # Prima would say "Person not found", after somebody said yes
            raise ValueError(
                "this sign-in has no staff record in Prima, so Prima cannot tell whose it is. "
                f"For somebody else give {own} (a name will do); for the person themselves HR "
                "first links their staff record to the sign-in"
            )
        body, called = {**body, own: me.get(own)}, {own: str(me.get("name") or "")}
    if isinstance(body.get("values"), dict):
        body = {**body, "values": await _now(ask, path, body) | body["values"]}
    body, wrong = bodies.fit(path, body)
    if wrong:
        action = bodies.taken(path)[0]
        raise ValueError(f"{wrong}. {action} takes: {bodies.asks(action, path)}")
    for field, kind in _BODY_IDS.items():
        name = body.get(field)
        if not name or not isinstance(name, str) or field in called:
            continue
        if name in companies:
            called[field] = companies[name]
            continue
        found = await _called(ask, kind, name)
        if name not in found:
            if len(found) != 1:
                some = "; ".join(f"{n} = {x}" for x, n in list(found.items())[:8])
                raise ValueError(
                    f"{field}: which {kind}? {some}" if some else f"there is no {kind} {name!r}"
                )
            name = body[field] = next(iter(found))
        called[field] = found[name]
    return path, query, body, called


async def _papers(ctx: ToolContext, path: str, body: Any) -> tuple[Any, dict[str, str]]:
    """The body with the Library files it names as Prima keeps documents, and their names."""
    from ..documents import storage
    from .browser_tools import upload_files

    called: dict[str, str] = {}
    for field in bodies.documents(path) if isinstance(body, dict) else []:
        papers: list[Any] = []
        for given in body.get(field) or []:
            ref = given if isinstance(given, str) else ""
            if isinstance(given, dict) and not (given.get("data") or given.get("url")):
                ref = str(given.get("file_id") or given.get("id") or given.get("file") or "")
            if not ref or ref.startswith("https://"):  # a SharePoint link, or as Prima sends one
                papers.append({"kind": "link", "url": ref} if ref else given)
                continue
            files, wrong = await upload_files(ctx, [ref])
            if wrong:
                raise ValueError(f"{field}: {wrong}")
            try:
                data = await storage.read(ctx.db, files[0])
            except storage.StorageError as e:
                raise ValueError(f"{files[0].name}: {e}") from e
            mime, data = await asyncio.to_thread(bodies.paper, data, files[0].name)
            coded = base64.b64encode(data).decode()
            papers.append(
                {
                    "kind": "document",
                    "name": files[0].name[:120],
                    "data": f"data:{mime};base64,{coded}",
                }
            )
            known = f"{files[0].name} ({max(1, len(data) // 1024)} KB)"
            called[field] = ", ".join(x for x in (called.get(field), known) if x)
        if papers:
            body = {**body, field: papers}
    return body, called


async def wrong_record(ctx: ToolContext, args: dict[str, Any]) -> str:
    """Why Prima could not take this at all, said before a person is asked to approve it. When
    it can, `args` hold it as it will be sent, with the form the person reads."""
    if not isinstance(args.get("body") or {}, dict | list):
        return "Error: body must be a JSON object."
    ask = await _asker(ctx)
    if isinstance(ask, str):
        return ask
    try:
        path, query, body, called = await _ready(ctx, ask, args)
        files = (await _papers(ctx, path, body))[1]
        right, note = await _ids(ask, "POST", path)
    except ValueError as e:
        return f"Error: nothing was sent and nobody was asked yet: {e}."
    except (PrimaError, KeyError):  # Prima itself says what is wrong, when it is asked
        return ""
    if note:
        return f"Error: use the id in the path: {note} (path {right})."
    if isinstance(body, dict) and isinstance(body.get("values"), dict):
        # Only what the AI gave: the rest of the record is read again when it is sent.
        given = bodies.fit(path, args.get("body") or {})[0].get("values") or {}
        body = {**body, "values": {k: v for k, v in body["values"].items() if k in given}}
    args["path"], args["body"] = f"{path}?{urlencode(query)}" if query else path, body
    if isinstance(body, dict):
        args["page"], args["form"] = "Prima", bodies.form(path, query | body, called | files)
    return ""


async def _record(ctx: ToolContext, args: dict[str, Any]) -> str:
    if not isinstance(args.get("body") or {}, dict | list):
        return "Error: body must be a JSON object."
    ask = await _asker(ctx)
    if isinstance(ask, str):
        return ask
    try:
        path, query, body, _ = await _ready(ctx, ask, args)
        body = (await _papers(ctx, path, body))[0]
        raw = json.dumps(body, ensure_ascii=False, separators=(",", ":")).encode()
        ans = await ask(path, urlencode(query), "POST", raw)
    except PrimaError as e:
        return f"Error: {e.message}"
    except ValueError as e:
        return f"Error: nothing was sent: {e}."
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
                "body": {
                    "type": "object",
                    "description": "the fields the action takes (`takes` in prima_find); for a "
                    "document (an MC, a receipt) a list of Library file ids",
                },
                "why": {"type": "string", "description": "what this records, in one sentence"},
            },
            ["path", "body", "why"],
        ),
        "high",
        "ask",
        _record,
    ),
]

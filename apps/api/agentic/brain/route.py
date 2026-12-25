"""P180m: the memory router. Which memory layers a request consults, and how much of each.

Every task run and chat turn used to get the same fixed recall (6 facts, 3 pages). The router
reads the request's intent and gives each layer its budget instead: a "who is / how much"
question gets more facts and no past tasks, "how do I" gets procedures, pages and past tasks,
"last time" gets past conversations and episodes, a question about live office data gets a
pointer to Prima, and small talk gets nothing.

Hot-path rules (it runs on every turn):
- no model call: English and Malay keyword rules first, then (only when no rule matched) the
  nearest of a few intent prototypes by the query's local embedding, which the recall
  computes anyway; prototypes are embedded once per process
- deterministic: the same query, mode and switches give the same route, so the recalled block,
  and with it the answer-reuse key (brain/answers.py), stays a function of the inputs
- logged: every route lands in brain_recall_log (brain/feedback.py) with what it recalled

Layers: facts, pages (wiki), episodes (past tasks), history (past conversations), library
(the office's documents and SOPs), lessons (always on except small talk), and a Prima hint.
"""

import math
import re
from dataclasses import asdict, dataclass, field
from typing import Any

from . import embed

GENERAL = "general"
SMALLTALK = "smalltalk"
LOOKUP = "lookup"
HOWTO = "howto"
PAST = "past"
DATA = "data"
WRITE = "write"
RESEARCH = "research"
INTENTS = (SMALLTALK, LOOKUP, HOWTO, PAST, DATA, WRITE, RESEARCH, GENERAL)

# (facts, pages, episodes for a task, episodes in chat, history, library)
_BUDGET: dict[str, tuple[int, int, int, int, int, bool]] = {
    GENERAL: (6, 3, 3, 1, 0, True),
    LOOKUP: (8, 2, 1, 0, 0, True),
    HOWTO: (4, 4, 3, 2, 0, True),
    PAST: (6, 2, 4, 2, 3, False),
    DATA: (4, 1, 2, 1, 0, True),
    WRITE: (6, 3, 2, 1, 0, True),
    RESEARCH: (4, 5, 2, 1, 0, True),
    SMALLTALK: (0, 0, 0, 0, 0, False),
}
# The block a route may add to a prompt, in characters (about 1,000 tokens at most).
MAX_CHARS = {GENERAL: 4000, SMALLTALK: 0, PAST: 4500, RESEARCH: 4500}
DEFAULT_MAX_CHARS = 4000

_RULES: dict[str, re.Pattern[str]] = {
    SMALLTALK: re.compile(
        r"^\s*(hi+|hello|hey|hai|helo|halo|salam|assalamualaikum|good (morning|afternoon|"
        r"evening|night)|selamat (pagi|petang|malam|tengahari)|thanks?( you)?( so much)?|thank u|"
        r"thx|tq|ty|terima kasih|tqvm|ok(ay)?( thanks?)?|noted|cool|nice|great|bye|jumpa lagi)"
        r"\b[\s!.,:)\-]*$",
        re.I,
    ),
    PAST: re.compile(
        r"\b(last time|previous(ly)?|before this|earlier|remember when|did (we|you) (ever|already)"
        r"|again like|same as (last|before)|hari tu|dulu|sebelum (ni|ini)|haritu|tempoh hari|"
        r"macam (dulu|hari tu|sebelum)|pernah"
        # P181m: "the report like last month", "as usual": the way it was done before.
        r"|(like|as|same as) (last|the previous|previous) (week|month|quarter|year|one|report)"
        r"|as usual|as we always do|the usual way|like usual"
        r"|(macam|seperti|sama macam|sama seperti) (bulan|minggu|tahun|suku) (lepas|lalu)"
        r"|(macam|seperti) biasa)\b",
        re.I,
    ),
    HOWTO: re.compile(
        r"\b(how (do|can|should|to)|steps?( to)?|procedure|process for|guide|sop|walk me through|"
        r"what'?s the way|cara|bagaimana|macam ?mana|langkah|prosedur|panduan|tatacara)\b",
        re.I,
    ),
    LOOKUP: re.compile(
        r"\b(who (is|are|was)|what (is|are) (the|our|his|her|their)|which (one|supplier|client|"
        r"company|person)|phone|e-?mail address|address of|contact|price of|rate for|deadline|"
        r"due date|account (no|number)|siapa|apakah|nombor|alamat|harga|kadar|tarikh akhir|"
        r"no\.? (tel|telefon|akaun))\b",
        re.I,
    ),
    DATA: re.compile(
        r"\b(how many|count of|total (number|of)|list (all|of|the)|attendance|absent|leave balance"
        r"|on leave|payroll|payslip|salary|claims?|inventory|stock|headcount|staff list|"
        r"berapa (ramai|banyak|orang)|senarai|kehadiran|cuti|gaji|slip gaji|tuntutan|stok|"
        r"inventori|bilangan|jumlah)\b",
        re.I,
    ),
    WRITE: re.compile(
        r"\b(draft|write|compose|reply to|prepare (a|an|the) (letter|email|memo|quotation|"
        r"proposal|report)|letter|memo|minutes|quotation|tulis|karang|draf|surat|balas|sediakan|"
        r"minit|sebut ?harga|kertas cadangan)\b",
        re.I,
    ),
    RESEARCH: re.compile(
        r"\b(research|find out|look up|compare|benchmark|market|competitors?|latest on(?! \d)|"
        r"selidik|kaji(an)?|cari maklumat|banding(kan)?|pasaran|pesaing)\b",
        re.I,
    ),
}
# When two rules match, the first in this order wins (the most specific need first).
_PRIORITY = (SMALLTALK, PAST, HOWTO, DATA, LOOKUP, WRITE, RESEARCH)

# Used only when no rule matched: the nearest of these, by meaning, if close enough.
PROTOTYPES: dict[str, str] = {
    LOOKUP: "who is the contact person, what is the phone number, price, address or deadline",
    HOWTO: "how do I do this, what are the steps and the procedure to follow",
    PAST: "what did we do last time, what happened before, like the previous one",
    DATA: "how many staff, attendance, leave, payroll and claims numbers this month",
    WRITE: "draft a letter, email, memo, quotation or reply for me",
    RESEARCH: "research and compare suppliers, the market and competitors",
}
PROTOTYPE_MIN = 0.55
_proto_vecs: dict[str, list[float]] | None = None
_proto_key = ""


@dataclass(frozen=True)
class Route:
    intent: str
    mode: str  # task | chat
    facts: int
    pages: int
    episodes: int
    history: int
    library: bool
    lessons: bool
    prima_hint: bool
    max_chars: int
    why: tuple[str, ...] = field(default_factory=tuple)

    def as_dict(self) -> dict[str, Any]:
        d = asdict(self)
        d["why"] = list(self.why)
        return d

    @property
    def empty(self) -> bool:
        return not (self.facts or self.pages or self.episodes or self.history or self.library)


def fixed(mode: str, *, episodes: bool = True) -> Route:
    """The route when the router is switched off: the P3 budgets, unchanged."""
    return Route(
        GENERAL,
        mode,
        facts=6,
        pages=3,
        episodes=(3 if mode == "task" else 0) if episodes else 0,
        history=0,
        library=True,
        lessons=True,
        prima_hint=False,
        max_chars=0,  # 0 = no cap, as before
        why=("router off",),
    )


def _cos(a: list[float], b: list[float]) -> float:
    dot = sum(x * y for x, y in zip(a, b, strict=False))
    na = math.sqrt(sum(x * x for x in a)) or 1.0
    nb = math.sqrt(sum(y * y for y in b)) or 1.0
    return dot / (na * nb)


async def _prototypes() -> dict[str, list[float]] | None:
    global _proto_vecs, _proto_key
    from ..core.config import settings

    key = f"{settings.embed_backend}|{settings.embed_model}"
    if _proto_vecs is not None and _proto_key == key:
        return _proto_vecs
    vecs = await embed.embed(list(PROTOTYPES.values()))
    if not vecs:
        return None
    _proto_vecs, _proto_key = dict(zip(PROTOTYPES, vecs, strict=True)), key
    return _proto_vecs


def by_rules(query: str) -> tuple[str | None, list[str]]:
    """The intent the keyword rules give, and which rules matched."""
    q = (query or "").strip()
    if not q:
        return SMALLTALK, ["empty"]
    hits = [i for i in _PRIORITY if _RULES[i].search(q)]
    if not hits:
        return None, []
    return hits[0], hits


async def decide(
    query: str,
    mode: str,
    *,
    qvec: list[float] | None = None,
    switches: dict[str, bool] | None = None,
    prima: bool = False,
) -> Route:
    """The route for this request. `mode` is "task" or "chat"; `switches` the workspace's
    memory switches (brain/switches.py); `prima` whether this agent can read Prima."""
    sw = switches or {}
    episodes_on = sw.get("episodes", True)
    if not sw.get("router", True):
        return fixed(mode, episodes=episodes_on)
    intent, matched = by_rules(query)
    why = [f"rule:{m}" for m in matched]
    # A task is work, never small talk, whatever its title says.
    if intent == SMALLTALK and mode == "task":
        intent, why = GENERAL, ["task: not small talk"]
    if intent is None and qvec is not None:
        protos = await _prototypes()
        if protos:
            best, sim = max(((k, _cos(qvec, v)) for k, v in protos.items()), key=lambda t: t[1])
            if sim >= PROTOTYPE_MIN:
                intent = best
                why.append(f"meaning:{best}:{sim:.2f}")
    if intent is None:
        intent = GENERAL
        why.append("default")
    facts, pages, ep_task, ep_chat, history, library = _BUDGET[intent]
    episodes = (ep_task if mode == "task" else ep_chat) if episodes_on else 0
    if mode == "task" and intent != SMALLTALK:
        facts, pages = max(facts, 4), max(pages, 2)  # work always gets a base of both
    # P217: "What is waiting for my approval?" and "a report on the expiring licences" are about
    # live data too, though no word of the rules says so: they name what a page of Prima holds.
    live = intent in (DATA, LOOKUP) or (intent in (GENERAL, WRITE) and prima and _named(query))
    return Route(
        intent,
        mode,
        facts=facts,
        pages=pages,
        episodes=episodes,
        history=history,
        library=library,
        lessons=intent != SMALLTALK,
        prima_hint=prima and live,
        max_chars=MAX_CHARS.get(intent, DEFAULT_MAX_CHARS),
        why=tuple(why),
    )


PRIMA_HINT = (
    "Live office data (staff, companies, licences, attendance, leave, payroll, claims, stock) is "
    "in Prima: look it up with prima_read; memory and the library may be out of date for it."
)


def _named(query: str) -> str:
    from ..prima import routes  # late: read only when a question is about live data

    return routes.hint(query)


_NUMBERS = re.compile(
    r"\b(how (many|much)|number of|count|totals?|most|per|berapa|bilangan|jumlah|paling|ikut)\b",
    re.I,
)


def prima_hint(query: str) -> str:
    """The hint with the pages that most likely answer this question (P217): one step less to
    find them, and no address made up. Numbers asked for are to be counted by the tool: a small
    model that counted the rows it saw was wrong by a few each time."""
    pages = _named(query)
    if not pages:
        return PRIMA_HINT
    count = " Get each number with search and count_by, not by counting rows yourself."
    return (
        f"{PRIMA_HINT} For this question: {pages}. Read that straight away, with no guide or "
        f"procedure first.{count if _NUMBERS.search(query) else ''}"
    )


def fit(sections: list[tuple[str, list[str]]], max_chars: int) -> list[tuple[str, list[str]]]:
    """Trim the block to the route's size: the last line of the longest section goes first,
    so every layer keeps its best items. `max_chars` 0 = no cap."""
    if max_chars <= 0:
        return sections
    out = [(h, list(lines)) for h, lines in sections]

    def size() -> int:
        return sum(len(h) + 1 + sum(len(x) + 1 for x in lines) for h, lines in out if lines)

    while size() > max_chars:
        longest = max(range(len(out)), key=lambda i: sum(len(x) for x in out[i][1]))
        if not out[longest][1]:
            break
        out[longest][1].pop()
    return [(h, lines) for h, lines in out if lines]

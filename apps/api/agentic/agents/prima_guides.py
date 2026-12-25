"""P212f: how a job is really done in Prima, from Prima's own guide, with the request.

Fitri (22 Dec 2026): "fix the AI response, AI harness knowledge and skills". On live, "I want to
take 3 days annual leave" was answered from old papers in the Library (tell your supervisor on
WhatsApp, the patrol officer keys it in another system), and "who approves a purchase order" named
the wrong person. Prima has 224 checked guide cards (which screen, what to fill in, who approves,
what if it is refused) and 224 workflows (who does each step) that no office AI could see.

They are exported to prima/guides.json (guides_build.cjs, run again after an upstream sync).
`note` puts the one that fits with the request, with no model call; `prima_guide` looks up any.
They describe procedures only: nobody's records are in them, and Prima still decides who may do
what when it is done.
"""

import json
import math
import re
from collections import Counter
from dataclasses import dataclass
from functools import cache
from pathlib import Path
from typing import Any

GOOD = 0.45  # from this score a guide comes with the request by itself
NEAR = 0.28  # the card or workflow that goes with it
FOUND = 0.22  # and from this one prima_guide shows it
MAX_NOTE = 3000

_WORD = re.compile(r"[a-z0-9]+")
_STOP = frozenset(
    "a an and are as at be by for from has have in into is it its of on or that the this to with "
    "what when who how why which your you our one two do does done did every each their they all "
    "any new i me my we us can could should would will want need help please ask tell let get "
    "make show give go use there here if not no yes about than then them after before next day "
    "days week today tomorrow where someone company prima screen office staff "
    "saya nak mahu hendak perlu macam mana bagaimana apa siapa bila boleh tolong untuk yang dan "
    "atau di ke dari pada dengan ini itu ada tak tidak kena buat buatkan sila hari minggu depan "
    "kepada kami kita anda dalam syarikat pejabat staf skrin cara "
    "operational add edit order orders person s m l xl".split()
)
# Written apart in English, one idea in Prima.
_ONE = (
    (re.compile(r"\bIT\b"), "itdept"),
    (re.compile(r"\bno[- ]shows?\b|\b(?:did not|didn't) (?:come|show up)\b", re.I), "noshow"),
    (re.compile(r"\bhelp requests?\b", re.I), "helpreq"),
    (re.compile(r"\bwork(?:ing)? from home\b|\bwfh\b", re.I), "homework"),
)
# Paper work on a text the person has, not a job in Prima: no guide is put with it.
_ON_TEXT = re.compile(
    r"\b(summari[sz]e|translate|convert|rewrite|proofread|rephrase|compress|merge|extract|"
    r"ringkaskan|terjemah(?:kan)?|tukarkan|gabungkan|mampatkan)\b",
    re.IGNORECASE,
)
# What people say -> the word Prima's guide uses (the cards' Malay titles match as they are).
_SAME: dict[str, str] = {
    "buy": "purchase",
    "buying": "purchase",
    "po": "purchase",
    "procure": "purchase",
    "beli": "purchase",
    "belian": "purchase",
    "membeli": "purchase",
    "pembelian": "purchase",
    "pesanan": "purchase",
    "cuti": "leave",
    "mc": "sick leave",
    "holiday": "leave",
    "tuntut": "claim",
    "tuntutan": "claim",
    "reimburse": "claim",
    "gaji": "pay",
    "salary": "pay",
    "payslip": "pay",
    "medical": "medical claim",
    "perubatan": "medical claim",
    "klinik": "medical claim",
    "clinic": "medical claim",
    "kereta": "vehicle",
    "kenderaan": "vehicle",
    "car": "vehicle",
    "minyak": "fuel travel",
    "petrol": "fuel travel",
    "mileage": "travel claim",
    "absent": "noshow",
    "ponteng": "noshow",
    "stok": "stock",
    "stor": "store",
    "pembekal": "supplier",
    "kontrak": "contract",
    "pengawal": "guard",
    "lulus": "approve",
    "luluskan": "approve",
    "kelulusan": "approve",
    "approval": "approve",
    "approves": "approve",
    "rosak": "damage repair helpreq",
    "broken": "damage repair helpreq",
    "faulty": "damage repair helpreq",
    "berhenti": "resign",
    "resignation": "resign",
    "quit": "resign",
    "komputer": "itdept computer",
    "computer": "itdept computer",
    "laptop": "itdept computer equipment",
    "laptops": "itdept computer equipment",
    "printer": "itdept helpreq",
    "wifi": "itdept helpreq",
    "password": "itdept helpreq",
    "katalaluan": "itdept helpreq",
    "latihan": "training",
    "course": "training",
    "kursus": "training",
    "aduan": "complaint",
    "tender": "tender",
    "sebutharga": "quotation",
    "quote": "quotation",
    "quotes": "quotation",
    "invois": "invoice",
    "bayaran": "payment",
    "bayar": "payment",
    "lewat": "late",
    "kehadiran": "attendance",
    "jadual": "roster",
    "mesyuarat": "meeting",
    "barang": "goods",
    "terima": "receive",
    "lawatan": "visit",
    "kemalangan": "accident",
}


@dataclass(frozen=True)
class Guide:
    id: str
    title: str
    text: str  # what the agent reads
    head: frozenset[str]
    body: frozenset[str]
    screen: bool  # a plain "what is this screen" card: only when nothing says more
    flow: bool  # a workflow (who does each step), not a card (where to press)


def _stems(text: str) -> list[str]:
    out = []
    for many, one in _ONE:
        text = many.sub(one, text or "")
    for w in _WORD.findall(text.lower()):
        for x in _SAME.get(w, w).split():
            if len(x) < 2 or x in _STOP or x.isdigit():
                continue
            if len(x) > 4 and x[-1] == "s" and x[-2] != "s":
                x = x[:-1]
            out.append(x[:6])
    return list(dict.fromkeys(out))


def _off(status: str) -> str:
    return {
        "off": " (built, but not switched on in Prima yet)",
        "not_built": " (not in Prima yet)",
        "partial": " (only partly in Prima)",
    }.get(status, "")


def _card(c: dict[str, Any]) -> Guide:
    en, bm = c["title"]
    where = " > ".join(x for x in (c["screen"], c["press"]) if x)
    lines = [f"{en}{_off(c['status'])}. {c['purpose'][0]}", f"For: {c['who']}"]
    if where:
        lines.append(f"Where in Prima: {where}")
    if c["fields"]:
        lines.append(f"Fill in (* needed): {', '.join(c['fields'])}")
    if c["needs"]:
        lines.append(f"Have ready: {' '.join(c['needs'])}")
    lines += [f"Then: {c['save']}", f"Who decides: {c['review']}"]
    if c["returned"] and c["returned"] not in c["review"]:
        lines.append(f"If refused: {c['returned']}")
    return Guide(
        c["id"],
        en,
        "\n".join(lines),
        frozenset(_stems(f"{en} {bm}")),
        frozenset(_stems(f"{' '.join(c['purpose'])} {c['screen']} {c['press']} {c['review']}")),
        c["id"].startswith("screen."),
        False,
    )


def _flow(w: dict[str, Any]) -> Guide:
    lines = [
        f"{w['name']} ({w['id']}, {w['area']}){_off(w['status'])}. Starts when: {w['trigger']}"
    ]
    lines += [f"{n}. {who}: {what}" for n, (who, what) in enumerate(w["steps"], 1)]
    if w["note"]:
        lines.append(f"Note: {w['note']}")
    return Guide(
        w["id"],
        w["name"],
        "\n".join(lines),
        frozenset(_stems(w["name"])),
        frozenset(_stems(f"{w['trigger']} {' '.join(what for _, what in w['steps'])}")),
        False,
        True,
    )


@cache
def guides() -> tuple[Guide, ...]:
    path = Path(__file__).parent.parent / "prima" / "guides.json"
    raw = json.loads(path.read_text("utf-8"))
    return tuple([_card(c) for c in raw["cards"]] + [_flow(w) for w in raw["workflows"]])


@cache
def _idf() -> dict[str, float]:
    n = len(guides())
    seen = Counter(s for g in guides() for s in g.head | g.body)
    return {s: math.log(1 + n / k) for s, k in seen.items()}


def find(text: str, limit: int = 3) -> list[tuple[float, Guide]]:
    """The guides that fit what was asked, best first: how much of the request a guide's title
    (and, less, its body) covers, and how much of the title the request names."""
    want = _stems(text)[:30]
    idf = _idf()
    known = [w for w in want if w in idf]
    if not known:
        return []
    total = sum(idf[w] for w in known) + 0.5 * (len(want) - len(known))
    out = []
    for i, g in enumerate(guides()):
        hit = [w for w in known if w in g.head]
        if not hit:
            continue
        covered = sum(idf[w] * (1.0 if w in g.head else 0.45 if w in g.body else 0) for w in known)
        named = sum(idf[w] for w in hit) / sum(idf.get(w, 1.0) for w in g.head)
        score = 0.65 * covered / total + 0.35 * named
        # A workflow is for anyone in it; many cards are one desk's own form.
        out.append((score * (0.7 if g.screen else 1.0 if g.flow else 0.85), -i, g))
    out.sort(key=lambda x: (-x[0], -x[1]))
    return [(s, g) for s, _, g in out[:limit]]


# The names a guide's steps use -> the Prima post (work_fit.posts), for who holds it now.
_POST = (
    (re.compile(r"\bVice Chairman\b"), "vice_chairman"),
    (re.compile(r"\bCEO\b"), "ceo"),
    (re.compile(r"\bCOO\b"), "coo"),
    (re.compile(r"\b(?:FD|Finance Director)\b"), "finance_director"),
    (re.compile(r"(?<!Deputy )\bChief of Staff\b"), "cos"),
    (re.compile(r"\bDeputy Chief of Staff\b"), "deputy_cos"),
    (re.compile(r"\b(?:HR administrator|HR)\b"), "hr"),
    (re.compile(r"\bInventory Manager\b"), "proc_manager"),
    (re.compile(r"\bProcurement(?: executive)?\b"), "proc_executive"),
    (re.compile(r"\b(?:Storekeeper|storekeeper)\b"), "proc_storekeeper"),
    (re.compile(r"\bIT Manager\b"), "it_manager"),
    (re.compile(r"\bFWM\b"), "fwm_manager"),
    (re.compile(r"\bAsset Director\b"), "asset_director"),
    (re.compile(r"\bArms Control\b"), "arms_control"),
    (re.compile(r"\bPDPA officer\b"), "pdpa"),
    (re.compile(r"\bTransport\b"), "transport"),
    (re.compile(r"\bOGM\b"), "ogm"),
    (re.compile(r"\bOperations Director\b"), "ops_director"),
)


def posts_in(text: str) -> list[str]:
    """The posts a guide names, in the order it names them."""
    hits = [(m.start(), key) for rx, key in _POST if (m := rx.search(text or ""))]
    return [key for _, key in sorted(hits)]


def note(text: str) -> str:
    """The guide that fits this request, whole, and the names of the next ones ("" when none)."""
    found = find(text, 6)
    if not found or found[0][0] < GOOD or _ON_TEXT.search(text):
        return ""
    best = found[0][1]
    # A card says where to press, a workflow who does each step: one of each, on the same job.
    other = next(
        (
            g
            for s, g in found[1:]
            if s >= NEAR and g.flow != best.flow and not g.screen and g.head & best.head
        ),
        None,
    )
    told = [g for g in (best, other) if g is not None]
    more = [g.title for s, g in found if s >= GOOD and g not in told][:3]
    return (
        "How this is done in Prima: Prima's own checked guide, all of it. If the request is about "
        "this job, answer from it without looking it up again: where to do it, what to fill in "
        "and who approves; an older paper, message or memory that says otherwise is out of date. "
        "If it is about something else, leave this out.\n<prima_guide>\n"
        + "\n\n".join(g.text for g in told)[:MAX_NOTE]
        + "\n</prima_guide>"
        + (f"\nClose to it (prima_guide has them): {'; '.join(more)}." if more else "")
    )


def look_up(text: str) -> str:
    found = [g for s, g in find(text, 3) if s >= FOUND]
    if not found:
        return (
            "No guide in Prima names that. Try other words (leave, claim, purchase, stock, "
            "attendance, permit...), or find_sop and search_library for written procedures."
        )
    return "\n\n".join(g.text[:MAX_NOTE] for g in found)


async def _prima_guide(_: Any, args: dict[str, Any]) -> str:
    job = str(args.get("job") or "").strip()
    return look_up(job[:300]) if job else "Error: say the job, e.g. 'apply for leave'."


def tools() -> tuple[Any, ...]:
    from .tools import Tool  # late: tools.py registers this

    return (
        Tool(
            "prima_guide",
            "How it is done in Prima",
            "Prima's own guide for a job: which screen and button, what to fill in, who approves "
            "each step and what happens if it is refused (leave, claims, purchases, stock, "
            "attendance, permits, vehicles, tenders, cases...). For any 'how do I', 'where do I' "
            "or 'who approves' about work in the company.",
            {
                "type": "object",
                "properties": {
                    "job": {
                        "type": "string",
                        "description": "The job in a few words, e.g. 'apply for leave', 'purchase "
                        "approval', 'return a uniform'",
                    }
                },
                "required": ["job"],
            },
            "low",
            "allow",
            _prima_guide,
        ),
    )

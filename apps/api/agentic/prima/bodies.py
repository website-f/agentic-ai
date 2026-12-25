"""P217: what Prima's actions take, and whether a record fits, before a person is asked.

bodies.json is read from Prima's own code by scripts/prima-bodies.cjs (run it again after every
Prima merge): action -> steps -> field ("?": may be left out) -> kind. 527 of its 826 actions say
nothing of their fields, so the AI guessed ("Annual" for ANNUAL) and Prima refused after the
person had already said yes.
"""

import io
import json
import re
from datetime import date
from functools import lru_cache
from itertools import combinations
from pathlib import Path
from typing import Any
from uuid import UUID, uuid4

from . import routes

Fields = dict[str, str]
DOCUMENT = "document"
FILE_FIRST = (
    "Prima refuses it without the file: ask the person to attach it (ask_human in a task; do not "
    "offer to go on without it), then give its file id"
)
UUID4 = "uuid"  # a number for this one request, so it is not recorded twice: made here
# What only the person can give, in Prima itself: never asked for by an AI.
BY_HAND = {
    "camera photo": "only Prima's own camera takes it",
    "pin": "a PIN, only its owner types it",
}
# What some choices need as well, by Prima's own rules for what people ask for every week.
ALSO: dict[str, tuple[str, dict[str, list[str]]]] = {
    "api/leave": ("kind", {"SICK|HOSPITAL": ["illness", "clinic", "mcNo", "proof|correctsId"]}),
    "api/claims": (
        "kind",
        {
            "MEDICAL|DENTAL|OPTICAL|CHECKUP|IT_EQUIPMENT": ["amount", "proof|walletIds"],
            "TRAVEL": ["travel"],
        },
    ),
}
RECORDS = "api/records"  # Prima's record forms: a site, a licence, a vehicle...
MOST_BYTES = 700_000  # of one document (Prima's rule caseProof)
# Asked for the person themselves when it does not say for whom.
OWN = {"api/leave": "personId"}


@lru_cache(maxsize=1)
def _bodies() -> dict[str, dict[str, Fields]]:
    raw = json.loads(Path(__file__).with_name("bodies.json").read_text(encoding="utf-8"))
    return {
        action: {step: fields for steps, fields in ways.items() for step in steps.split("|")}
        for action, ways in raw.items()
    }


def taken(path: str) -> tuple[str, Fields | None]:
    """The action an address is, and its fields; None when it has no such step
    ("api/fleet/records/close" is the step close of api/fleet/records/:op)."""
    row = routes.match("POST", path)
    action = str(row["path"]) if row else ""
    steps = _bodies().get(action, {})
    own = zip(path.split("/"), action.split("/"), strict=False)
    said = [p for p, a in own if a.startswith(":")]
    for n in range(len(said), -1, -1):
        for some in combinations(said, n):
            if (step := "/".join(some)) in steps:
                return action, steps[step]
    return action, None


def _line(fields: Fields) -> str:
    asked = {n: kind for n, kind in fields.items() if kind != UUID4 and n != routes.NOT_HERE}
    return "; ".join(f"{name}: {kind}" for name, kind in asked.items()) or "nothing"


def _by_hand(name: str, kind: str) -> str:
    """Why only the person can give this field, in Prima itself."""
    if kind.startswith("camera photo"):
        return BY_HAND["camera photo"]
    return BY_HAND["pin"] if name == "pin" or re.search(r"\bpin: ", kind) else ""


def at(action: str, step: str) -> str:
    """The address of one step: api/am/office/:op and repairRequest, api/am/office/repairRequest."""
    parts, said = action.split("/"), step.split("/")
    for i, word in zip(_places(action)[-len(said) :], said, strict=True):
        parts[i] = word
    return "/".join(parts)


def _places(action: str) -> list[int]:
    """Which parts of an address a step can be: ":pack" of api/finance/:companyId/:pack/:itemId."""
    parts = enumerate(action.split("/"))
    return [i for i, p in parts if p.startswith(":") and not p.lower().endswith("id")]


def beside(action: str, steps: list[str], room: int = 240) -> str:
    """The other steps of an address, by name: those that fit the question first."""
    if not steps:
        return ""
    rest = [s for s in _bodies().get(action, {}) if s and s not in steps]
    rest.sort(key=lambda s: not routes.apart(s) & routes.apart(steps[0]))  # its next steps
    text = ", ".join([*steps[1:], *rest])
    return text if len(text) <= room else text[:room].rsplit(",", 1)[0] + ", …"


def asks(action: str, query: str = "", room: int = 900) -> str:
    """What an action takes, in one line: "kind: ANNUAL|SICK; from: date; illness?: text". Of one
    with steps, the steps the question names come first and the rest by name only."""
    steps = _bodies().get(action, {})
    if not steps and (fields := taken(action)[1]) is not None:  # the address of one step
        steps = {"": fields}
    if set(steps) <= {""}:
        also = [
            f"{values} also needs {', '.join(more).replace('|', ' or ')}"
            for values, more in ALSO.get(action, ("", {}))[1].items()
        ]
        return "; ".join([_line(steps[""]), *also]) if steps else ""
    asked = routes.apart(query)
    same: dict[str, list[str]] = {}
    for step in sorted(steps, key=lambda s: -len(asked & routes.apart(s))):
        same.setdefault(_line(steps[step]), []).append(step)
    said: list[str] = []
    for line, names in same.items():
        full = f"{'|'.join(names)} ({line})"
        said.append(full if sum(map(len, said)) + len(full) <= room else "|".join(names))
    text = "; ".join(said)
    words = [action.split("/")[i] for i in _places(action)]
    where = "/".join(words[-1 - max(step.count("/") for step in steps) :]) or "the last part"
    text = text if len(text) <= 2 * room else text[: 2 * room] + "…"
    if action == f"{RECORDS}/:kind":
        text = f"{text}. With an id only the values that change; a form's choices: GET its /form"
    return f"{where} is one of: {text}"


def _same(name: str) -> str:
    return re.sub(r"[^a-z0-9]", "", name.lower())


_VALUES = re.compile(r"(?!.* or )[^{}\[\]()|]+(\|[^{}\[\]()|]+)+")  # ANNUAL|SICK, EPF|HRD Corp
# Prima refuses a day without its year, and a moment without its zone.
_LIKE = {
    "date": (r"\d{4}-\d{2}-\d{2}(?!\d)", "a date like 2027-01-31"),
    "month": (r"\d{4}-\d{2}(?!\d)", "a month like 2027-01"),
    "time": (r"\d{1,2}:\d{2}(?=$|:\d{2}$)", "a time like 08:30"),
    "date and time": (
        r"\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(Z|[+-]\d{2}:\d{2})?$",
        "a date and time like 2027-01-31T09:00+08:00",
    ),
}
_YES, _NO = ("true", "yes", "ya"), ("false", "no", "tidak")


def _inside(kind: str) -> Fields:
    """The fields of a record in a body: "{ day: date; hours?: number }"."""
    fields, depth, said = {}, 0, ""
    for c in f"{kind.strip()[1:-1]};":
        depth += (c in "{(") - (c in "})")
        said += c
        if c == ";" and not depth:
            name, _, its = said[:-1].partition(": ")
            fields[name.strip()], said = its.strip(), ""
    return {name: its for name, its in fields.items() if its}


def _value(kind: str, v: Any) -> tuple[Any, str]:
    """A value as Prima takes it, and what it must be when it cannot be that."""
    text = str(v).strip()
    if isinstance(v, dict) or (isinstance(v, list) and not kind.endswith("[]")):
        return v, ""  # more than one word can say: Prima sees what it is
    if kind in ("true|false", "true", "false"):
        said = text.lower()
        return (
            (v if isinstance(v, bool) else said in _YES, "")
            if said in _YES + _NO
            else (
                v,
                "true or false",
            )
        )
    if _VALUES.fullmatch(kind):
        values = kind.split("|")
        if text not in values:
            like = [x for x in values if _same(x) == _same(text)]
            if len(like) != 1:
                return v, f"one of {', '.join(values)}"
            text = like[0]
        return (int(text) if all(x.isdigit() for x in values) else text), ""
    if kind == "number" and not isinstance(v, int | float):
        number = re.sub(r"^RM\s*|,", "", text)
        if not re.fullmatch(r"-?\d+(\.\d+)?", number):
            return v, "a number"
        return (float(number) if "." in number else int(number)), ""
    if like := _LIKE.get(kind):
        found = re.match(like[0], text)
        if not found:
            return v, like[1]
        if kind == "date and time":  # Prima asks for the zone too, and it is Malaysia's
            return text.replace(" ", "T", 1) + ("" if found[1] else "+08:00"), ""
        return found[0].zfill(5), ""
    if kind in ("text", "id") and isinstance(v, int | float) and not isinstance(v, bool):
        return text, ""
    if (kind == "list" or kind.endswith("[]")) and not isinstance(v, list):
        return [v], ""
    return v, ""


def _uuid(given: Any) -> str:
    try:
        return (
            str(UUID(str(given), version=4))
            if given and UUID(str(given)).version == 4
            else str(uuid4())
        )
    except ValueError:
        return str(uuid4())


def fit(path: str, body: dict[str, Any]) -> tuple[dict[str, Any], str]:
    """The body as Prima's action takes it ("Annual" is ANNUAL, "RM 250" is 250), and what is
    wrong with it: a step, a field or a value that Prima does not have, or one it needs."""
    action, fields = taken(path)
    if not action or action not in _bodies():
        return body, ""
    if fields is None:
        return body, "no such step"
    right, wrong = _fit(fields, body)
    choice, needs = ALSO.get(action, ("", {}))
    for values, more in needs.items():
        lacks = [m for m in more if not any(right.get(x) for x in m.split("|"))]
        if right.get(choice) in values.split("|") and lacks:
            wrong.append(f"{right[choice]} also needs {', '.join(lacks).replace('|', ' or ')}")
    return right, "; ".join(wrong)


def _fit(fields: Fields, body: dict[str, Any]) -> tuple[dict[str, Any], list[str]]:
    kinds = {name.rstrip("?"): kind for name, kind in fields.items()}
    names = {_same(name): name for name in kinds}
    right: dict[str, Any] = {}
    wrong = []
    for name, v in body.items():
        own = names.get(_same(str(name)))
        if own is None:
            wrong.append(f"it does not take {name}")
            continue
        kind = kinds[own]
        if isinstance(v, dict) and re.fullmatch(r"\{.*\}(\[\])?", kind):
            v = [v] if kind.endswith("[]") else v
        if isinstance(v, dict) and re.fullmatch(r"\{.*\}", kind):
            right[own], more = _fit(_inside(kind), v)
            wrong += [f"in {own}: {x}" for x in more]
            continue
        if isinstance(v, list) and re.fullmatch(r"\{.*\}\[\]", kind):
            each = [_fit(_inside(kind[:-2]), x) if isinstance(x, dict) else (x, []) for x in v]
            right[own] = [x for x, _ in each]
            wrong += [f"in {own} {i}: {x}" for i, (_, more) in enumerate(each, 1) for x in more]
            continue
        right[own], must = (v, "") if v is None else _value(kind, v)
        if must:
            wrong.append(f"{own} must be {must}, not {str(v)[:60]!r}")
    for name, kind in kinds.items():
        if kind == UUID4 and (f"{name}?" not in fields or right.get(name)):
            right[name] = _uuid(right.get(name))
    empty = [n for n, kind in kinds.items() if kind.startswith(DOCUMENT) and right.get(n) == []]
    need = [n for n in fields if n in empty or not n.endswith("?") and right.get(n) is None]
    for name in [n for n in need if _by_hand(n, kinds[n])]:
        need.remove(name)
        wrong.append(f"{name}: {_by_hand(name, kinds[name])}, so the person does this one in Prima")
    if need:
        wrong.insert(0, f"it needs {', '.join(need)}")
        if any(kinds[n].startswith(DOCUMENT) for n in need):
            wrong.insert(1, FILE_FIRST)
    return right, wrong


def form(path: str, body: dict[str, Any], called: dict[str, str]) -> list[dict[str, str]]:
    """What a person reads before they say yes: "Kind: Annual", "From: 14 Jan 2027"; `called` has
    the names of the people, companies and files that the body knows by id."""
    kinds = {name.rstrip("?"): kind for name, kind in (taken(path)[1] or {}).items()}

    def said(v: Any, kind: str = "") -> str:
        if isinstance(v, bool):
            return "yes" if v else "no"
        if isinstance(v, float):
            return f"{v:,.2f}"
        if isinstance(v, dict):
            return ", ".join(f"{_label(str(k)).lower()}: {said(x)}" for k, x in v.items() if x)
        if isinstance(v, list):
            return "; ".join(said(x) for x in v)
        text = str(v)
        if re.fullmatch(r"\d{4}-\d{2}-\d{2}", text):
            try:
                return f"{date.fromisoformat(text):%d %b %Y}".lstrip("0")
            except ValueError:
                return text
        return text.replace("_", " ").capitalize() if _VALUES.fullmatch(kind) else text

    if isinstance(values := body.get("values"), dict):  # a record form: a line for each
        kinds |= {k.rstrip("?"): its for k, its in _inside(kinds.get("values", "{}")).items()}
        body = {k: v for k, v in body.items() if k != "values"} | values
    rows = [
        {"label": _label(name), "value": called.get(name) or said(v, kinds.get(name, ""))}
        for name, v in body.items()
        if v is not None and v != "" and v != [] and kinds.get(name) != UUID4
    ]
    return [*rows, {"label": "Prima action", "value": path}]


def _label(name: str) -> str:
    """companyId: "Company"; mcNo: "MC no"."""
    words = re.sub(r"(?<=[a-z0-9])(?=[A-Z])", " ", re.sub(r"(?<=[a-z])Ids?$", "", name))
    words = words.replace("_", " ").capitalize()
    return re.sub(r"\b(Mc|Ic|Id|Po|It|Ssm|Epf)\b", lambda m: m[0].upper(), words)


def documents(path: str) -> list[str]:
    """The fields of an action that take documents (an MC, a receipt)."""
    fields = taken(path)[1] or {}
    return [name.rstrip("?") for name, kind in fields.items() if kind.startswith(DOCUMENT)]


def paper(data: bytes, name: str) -> tuple[str, bytes]:
    """A file as Prima keeps a document: PDF, JPEG or PNG, at most 700 KB (a phone's photo of an
    MC is made smaller). ValueError says why it cannot be one."""
    from ..documents.compress import Skip, compress_bytes, kind_of

    kind = kind_of(data, name)
    if kind == "pdf":
        if len(data) > MOST_BYTES:
            try:
                smaller = compress_bytes(data, name)
            except Skip:
                smaller = None
            data = smaller.data if smaller else data
        if len(data) > MOST_BYTES:
            raise ValueError(f"{name} is over {MOST_BYTES // 1000} KB, more than Prima keeps")
        return "application/pdf", data
    if kind != "image":
        raise ValueError(f"{name} is not a PDF, JPEG or PNG: make a PDF of it (convert_file)")
    if len(data) <= MOST_BYTES and data[:4] in (
        b"\xff\xd8\xff\xe0",
        b"\xff\xd8\xff\xe1",
        b"\x89PNG",
    ):
        return ("image/png" if data[:4] == b"\x89PNG" else "image/jpeg"), data
    from PIL import Image, ImageOps

    with Image.open(io.BytesIO(data)) as im:
        photo = ImageOps.exif_transpose(im).convert("RGB")
    for side, quality in ((2400, 80), (2000, 72), (1600, 65), (1200, 55)):
        photo.thumbnail((side, side))
        out = io.BytesIO()
        photo.save(out, "JPEG", quality=quality, optimize=True)
        if out.tell() <= MOST_BYTES:
            break
    return "image/jpeg", out.getvalue()

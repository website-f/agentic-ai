"""A long Prima answer in short, for the AI (P217).

Prima's pages send whole lists: one month of staff attendance is 291 people with 31 days each,
over a million letters. The answer used to be cut after 15,000, so the AI saw three people and
could take them for everyone. Now our server reads all of it, and the AI gets the plain values,
every list with its true number of rows, how the rows divide (status: late 12, ok 279) and the
first rows as a table. With `part`, `search`, `fields`, `count_by`, `sort` and `start` it asks about
ALL the rows; finding, counting, adding up and putting in order is done here, never by the model's
eye. An id that the same answer has a name for (managerId) is shown with it.
"""

import csv
import io
import json
import re
from collections import Counter
from collections.abc import Callable
from typing import Any

Row = dict[str, Any]
Rows = list[tuple[int, Row]]  # (its number in the whole list, from 1; its fields, flattened)

ROOM = 9_000  # letters in one answer (about 3,000 tokens)
FACTS = 2_500  # of which the plain values beside the lists
OTHERS = 2_500  # and the lists beside the biggest one
WHOLE = 1_200  # an answer or a list this short is always shown whole
CELL = 160  # letters in one cell of a shortened table
NAMED = 400  # the same, in a field that was asked for by name
ROW = 450  # letters in one row: the widest fields beyond that are only named
SAMPLE = 25  # rows at first sight of a list that does not fit whole: enough to see what it holds
GROUPS = 8  # a field with at most this many different values is counted without being asked
TOP = 6  # of a field with more different values: the ones that come most often
MOST_SUMS = 6  # number fields added up side by side
FEW = 12  # with a count of this few rows, the rows themselves are shown too
RARE = 20  # a field that fewer than one row in this many has: only named at first sight

MARK = "\u2060"  # between a company's name and its id: the id is searched, never shown

HOW = (
    "[Short form. To look at every row, call prima_read again with the same path and query and: "
    "part (a list, or one row in full: '{at}.1'), search ('siti' or 'field=value'), fields "
    "('a,b'), count_by ('field'; with fields it adds those up), sort ('field', or '-field': the "
    "biggest or latest first) or start (a row number).]"
)


class NoSuch(ValueError):
    """The part, field or list asked for is not in this answer; the message says what is."""


class NoField(NoSuch):
    """No list here has a field that was asked for."""


class NotKnown(NoSuch):
    """The field is there, with nothing in it in any row. Said as a refusal: 625 papers without a
    date, shown as rows with nothing in them, became "no papers need action"."""

    def __init__(self, what: str, rows: int) -> None:
        super().__init__(
            f"{what}: not filled in for any of the {rows} rows, so nobody can tell from Prima. "
            "Tell the person that it is not recorded; do not say that there are none"
        )


class NoList(NoSuch):
    """One record, where rows were to be searched or counted."""


def _js(v: Any) -> str:
    return json.dumps(v, ensure_ascii=False, separators=(",", ":"), default=str)


def _some(names: Any, most: int = 600) -> str:
    text = ", ".join(str(n) for n in names)
    return text if len(text) <= most else text[:most].rsplit(", ", 1)[0] + ", …"


def _plain(name: Any) -> str:
    return re.sub(r"[^a-z0-9]", "", str(name).lower()).replace("license", "licence")


def _is_rows(v: Any) -> bool:
    return isinstance(v, list) and bool(v) and all(isinstance(x, dict) for x in v)


def _lists(v: Any, at: str) -> dict[str, list[Row]]:
    """Every list of records in the answer, by its path (rows, alignment.feeds)."""
    if _is_rows(v):
        return {at or "rows": v}
    out: dict[str, list[Row]] = {}
    if isinstance(v, dict):
        for k, x in v.items():
            out.update(_lists(x, f"{at}.{k}" if at else str(k)))
    return out


_ID = re.compile(r"(?=.*[-_\d])[\w.:-]{5,}")


def _known(v: Any) -> dict[str, str]:
    """The name of everything the answer lists with an id and a name."""
    out: dict[str, str] = {}
    for rows in _lists(v, "").values():
        for r in rows:
            i, name = r.get("id"), r.get("name") or r.get("title")
            if isinstance(i, str) and isinstance(name, str) and _ID.fullmatch(i):
                out[i] = name
    return out


def names_in(v: Any) -> list[str]:
    """Who the rows of an answer are about."""
    rows = [_flat(r) for rows in _lists(v, "").values() for r in rows]
    names = [r.get(c) for r in rows for c in ("name", "person.name", "userName")]
    return [n for n in names if n and isinstance(n, str)]


def _with_names(v: Any, known: dict[str, str], firms: dict[str, str]) -> Any:
    """The answer with "Siti (u-12)" where it says only u-12 (its own id stays as it is), and
    with a company's name alone."""
    if isinstance(v, dict):
        return {k: x if k == "id" else _with_names(x, known, firms) for k, x in v.items()}
    if isinstance(v, list):
        return [_with_names(x, known, firms) for x in v]
    if isinstance(v, str) and v in firms:
        return f"{firms[v]}{MARK}({v})"
    return f"{known[v]} ({v})" if isinstance(v, str) and v in known else v


def _open(v: Any, part: str) -> Any:
    """The part of the answer at a path: 'rows', 'rows.5' (the fifth row), 'rows.5.days'."""
    steps = part.strip(". ").split(".")
    if isinstance(v, list) and _plain(steps[0]) == "rows":  # the answer is itself the list
        steps = steps[1:]
    for step in steps:
        if isinstance(v, dict):
            key = next((k for k in v if _plain(k) == _plain(step)), None)
            if key is None:
                raise NoSuch(f"there is no part {part!r}. Parts here: {_some(v)}")
            v = v[key]
        elif isinstance(v, list) and step.isdigit() and 1 <= int(step) <= len(v):
            v = v[int(step) - 1]
        elif isinstance(v, list):
            raise NoSuch(f"there is no part {part!r}. It is a list with rows 1 to {len(v)}")
        else:
            raise NoSuch(f"there is no part {part!r}: {step!r} is under a single value")
    return v


def _flat(row: Row, at: str = "") -> Row:
    """Objects inside a row become fields of the row: person.name."""
    out: Row = {}
    for k, v in row.items():
        if isinstance(v, dict) and v:
            out.update(_flat(v, f"{at}{k}."))
        else:
            out[f"{at}{k}"] = v
    return out


def _cell(v: Any, most: int | None = None) -> str:
    if v is None or v in ("", [], {}):
        return ""
    if isinstance(v, str):
        text = v
    elif most is not None and _is_rows(v):
        return f"<{len(v)} rows>"
    elif isinstance(v, list) and not any(isinstance(x, dict | list) for x in v):
        text = "; ".join(_cell(x) for x in v)
    else:
        text = _js(v)
    text = re.sub(r"\s+", " ", text)
    return text if most is None or len(text) <= most else text[: most - 1] + "…"


def _each(v: Any) -> list[str]:
    """The values of a field as they are counted: a list gives each of its values."""
    if isinstance(v, list) and not _is_rows(v):
        return list(dict.fromkeys(_cell(x, CELL) or "none" for x in v)) or ["none"]
    return [_cell(v, CELL) or "none"]


def _texts(v: Any) -> list[str]:
    """Every value inside a field, to compare with (a list gives each of its values)."""
    if v is None:
        return []
    if isinstance(v, list):
        return [t for x in v for t in _texts(x)]
    if isinstance(v, dict):
        return [t for x in v.values() for t in _texts(x)]
    return [v if isinstance(v, str) else _js(v)]


def _number(v: Any) -> float | None:
    if isinstance(v, bool):
        return None
    if isinstance(v, int | float):
        return float(v)
    if isinstance(v, str):
        s = re.sub(r"^RM\s*|,", "", v.strip())
        return float(s) if re.fullmatch(r"-?\d+(\.\d+)?", s) else None
    return None


# ---------------------------------------------------------------- fields and rows asked for


def _names(asked: str) -> list[str]:
    return [x.strip() for x in re.split(r"[,;]", asked) if x.strip()]


def _fields(asked: str, cols: list[str]) -> list[str]:
    """The fields meant by a name: 'name' is person.name, 'person' is every field under it."""
    want = _plain(asked)
    ways: tuple[Callable[[str], bool], ...] = (
        lambda c: c == asked,
        lambda c: _plain(c) == want,
        lambda c: _plain(c.rsplit(".", 1)[-1]) == want,
        lambda c: _plain(c.split(".", 1)[0]) == want,
        lambda c: _plain(c.rsplit(".", 1)[-1]).startswith(want),  # company: companyIds
    )
    for fits in ways:
        found = [c for c in cols if fits(c)]
        if found:
            return found
    # expiryDate: expiresOn, when it is the only one that begins like it
    start = want[: max(5, len(want) // 2)]
    found = [c for c in cols if _plain(c.rsplit(".", 1)[-1]).startswith(start)]
    if len(want) >= 5 and len(found) == 1:
        return found
    raise NoField(f"there is no field {asked!r}. Fields here: {_some(cols)}")


def _maybe(asked: str, cols: list[str]) -> list[str]:
    try:
        return _fields(asked, cols)
    except NoSuch:
        return []


def _bare(asked: str, name: str) -> str:
    """'licences.type' in the list 'licences' is type."""
    ways = "|".join(re.escape(x) for x in dict.fromkeys((name, name.rsplit(".", 1)[-1])))
    return re.sub(rf"(?<![\w.])(?:{ways})\.(?=\w)", "", asked, flags=re.I)


def _own(asked: str, name: str, cols: list[str]) -> str:
    """The fields asked for, where 'department' in the list 'departments' is each one's name."""
    what = _plain(name.rsplit(".", 1)[-1])
    out = []
    for x in _names(asked):
        try:
            _fields(x, cols)
        except NoField:
            x = next((c for c in cols if _is_name(c) and _plain(x) in (what, what[:-1])), x)
        out.append(x)
    return ",".join(out)


# "Eagle 999 Sdn Bhd" is also co-eagle-999: these words do not have to be there.
_FORM = frozenset("sdn sdn. bhd bhd. berhad".split())


def said_in(text: str) -> Callable[[str], bool]:
    """Whether a text has every word of this one, each at the start of a word."""
    words = [w for w in text.split() if w not in _FORM] or text.split()
    marks = [re.compile(rf"(?<![a-z0-9]){re.escape(w)}") for w in words]
    return lambda t: all(m.search(t) for m in marks)


_CONDITION = re.compile(r"([\w. ]+?)\s*(<=|>=|!=|==?|<|>|:)\s*(.*)")


def _compare(a: str, op: str, b: str) -> bool:
    """Numbers as numbers; the rest as text, which is right for dates like 2026-12-25."""
    x, y = _number(a), _number(b)
    lo: Any = a if x is None or y is None else x
    hi: Any = b if x is None or y is None else y
    if op in ("<", "<="):
        return bool(lo < hi or (op == "<=" and lo == hi))
    return bool(lo > hi or (op == ">=" and lo == hi))


# Fields (none: anywhere), how ("on": has a value that is not 0 or false), any of these values.
Condition = tuple[list[str], str, list[str]]
_OFF = frozenset(("", "0", "false", "no", "none"))


def _conditions(search: str, rows: Rows, cols: list[str]) -> list[Condition]:
    """What a row must have: words anywhere in it, or a field with =, !=, <, > and a value.
    "status=due,overdue" and "status=due or overdue" are rows with one of the two."""
    out: list[Condition] = []
    search = re.sub(r"(?<=\w)\s+(?:contains|like|mengandungi)\s+(?=\S)", "=", search, flags=re.I)
    for piece in _names(re.sub(r"\s+(and|AND|dan)\s+(?=[\w.]+\s*[=<>!])", ",", search)):
        m = _CONDITION.fullmatch(piece)
        if m is not None and m[2] == ":":  # "status: late" is a field, "10:30" is not
            try:
                _fields(m[1].strip(), cols)
            except NoSuch:
                m = None
        if m is None:
            word = piece.lower()
            names, how, wants = out[-1] if out else ([], "", [])
            if names and how not in ("<", "<=", ">", ">=") and word in _values(rows, names):
                wants.append(word)
            else:
                out.append(([], "", [word]))
            continue
        again = re.escape(m[1].strip())  # "status=due or status=overdue"
        wants = re.split(rf"\s*\|+\s*|\s+(?:or|atau)\s+(?:{again}\s*=+\s*)?", m[3], flags=re.I)
        said = [w.strip(" '\"").lower() for w in wants]
        try:
            out.append((_fields(m[1].strip(), cols), m[2], said))
        except NoField:  # "status=overdue", where overdue is a field of its own: 3, or true
            try:
                flags = [c for w in said for c in _fields(w, cols)[:1]]
            except NoField:
                flags = []
            if not flags or m[2] not in ("=", "=="):
                raise
            out.append((flags, "on", ["on"]))
    return out


def _values(rows: Rows, names: list[str]) -> Counter[str]:
    return Counter(t.lower() for _, r in rows for c in names for t in _texts(r.get(c)))


def _fits(values: list[list[str]], how: str, want: str) -> list[bool]:
    if how == "on":
        return [any(t not in _OFF for t in v) for v in values]
    if how in ("<", "<=", ">", ">="):
        return [any(_compare(t, how, want) for t in v if t) for v in values]
    if want in ("", "none", "null", "empty"):
        return [not any(v) for v in values]
    fits = [want in v for v in values]
    if not any(fits):  # no value is exactly this: one that has it, or its words, in it
        fits = [any(want in t for t in v) for v in values]
    if not any(fits):
        said = said_in(want)
        fits = [any(said(t) for t in v) for v in values]
    return fits


def _keep(rows: Rows, cols: list[str], search: str) -> Rows:
    """The rows that fit every part of the search."""
    for names, how, wants in _conditions(search, rows, cols):
        if not names:
            said = said_in(wants[0])
            rows = [row for row in rows if said(" | ".join(_texts(row[1])).lower())]
            continue
        values = [[t.lower() for c in names for t in _texts(r.get(c))] for _, r in rows]
        each = [_fits(values, how, w) for w in wants]
        fits = [any(f) != (how == "!=") for f in zip(*each, strict=True)]
        rows = [row for row, f in zip(rows, fits, strict=True) if f]
    return rows


def _where(rows: Rows, search: str, cols: list[str]) -> tuple[str, Rows, str]:
    """Where the words searched for stand: "Melati" is the manager in many rows and one row's own
    name. The total is left out: it was taken for the people under Melati. And, when they
    stand in more than one field, the rows of that name themselves and the other fields."""
    words = [w[0] for names, _, w in _conditions(search, rows, cols) if not names]
    if len(words) != 1:
        return "", [], ""
    said = said_in(words[0])
    n = Counter(c for _, r in rows for c in cols if said(" | ".join(_texts(r.get(c))).lower()))
    if len(n) < 2:
        return "", [], ""
    own = next((c for c in cols if _plain(c.rsplit(".", 1)[-1]) in ("name", "title")), "")
    some = sorted(n.most_common(4), key=lambda x: x[0] != own)
    mine = [x for x in rows if own in n and said(_cell(x[1].get(own)).lower())]
    return (
        ", ".join(f"in {c} of {k}" for c, k in some),
        mine,
        " or ".join(c for c, _ in some if c != own),
    )


def _there(rows: Rows, cols: list[str], search: str) -> str:
    """Nothing fitted: the values that the fields searched do have. ("status=open" found no
    case, and the AI said there were none; they are called NEW here.)"""
    out = ""
    for names, how, _ in _conditions(search, rows, cols):
        n = Counter(_cell(r.get(c), 40) for _, r in rows for c in names[:1])
        some = [f"{v or 'none'} {k}" for v, k in n.most_common(12)]
        if set(n) == {""} and (how[:1] in ("<", ">") or names[0] in _status(cols)):
            raise NotKnown(names[0], len(rows))  # a day, a number or how it stands; a flag is "no"
        if set(n) == {""}:  # "22 overdue, but 0 marked late": nobody fills it in
            out += f"; {names[0]} is empty in every row (none has it, or nobody fills it in)"
        elif names and f"; {names[0]} here: " not in out:
            more = ", …" if len(n) > len(some) else ""
            out += f"; {names[0]} here: {', '.join(some)}{more}"
    return out


def _in_order(rows: Rows, cols: list[str], sort: str) -> Rows:
    """The rows by a field, smallest or earliest first ('-amount' or 'amount desc': the other way);
    the rows without it last. "17 tasks overdue" is more than "9 tasks overdue"."""
    name, _, way = re.sub(r"[: ]+", " ", sort.strip()).partition(" ")
    field = _fields(name.lstrip("-+"), cols)[0]
    said = [(row, _cell(row[1].get(field)).lower()) for row in rows]
    down = name[:1] == "-" or way.lower().startswith("desc")
    sizes = [(_number(re.sub(r"(?<=\d)\s+[a-z].*", "", v)), row) for row, v in said if v]
    known = [(n, row) for n, row in sizes if n is not None]
    if len(known) * 2 <= len(sizes):  # words or days, not numbers
        some = sorted((x for x in said if x[1]), key=lambda x: x[1], reverse=down)
        return [row for row, _ in some] + [row for row, v in said if not v]
    known.sort(key=lambda x: x[0], reverse=down)
    first = [row for _, row in known]
    placed = {i for i, _ in first}
    return first + [row for row in rows if row[0] not in placed]


# ---------------------------------------------------------------- how it is shown


def _csv(cols: list[str], rows: Rows, most: int | None, room: int) -> tuple[str, int]:
    """As many rows as fit in the room (at least one), and how many that is."""
    out = io.StringIO()
    w = csv.writer(out, lineterminator="\n")
    w.writerow(["#", *cols])
    shown = 0
    for i, r in rows:
        before = out.tell()
        w.writerow([i, *(_cell(r.get(c), most) for c in cols)])
        if shown and out.tell() > room:
            out.seek(before)
            out.truncate()
            break
        shown += 1
    return out.getvalue().rstrip("\n"), shown


def _stand(rows: list[Row], kind: str) -> str:
    """How these rows stand: "OK 12; DUE 3"."""
    n = Counter(_cell(r.get(kind), 40) or "none" for r in rows)
    return "; ".join(f"{v} {k}" for v, k in n.most_common())


def _biggest(rows: Rows, col: str) -> str:
    """The values that come most often in a field with too many to name them all: the company with
    the most staff was looked for by eye, in the first 25 rows of 244."""
    n = Counter(x for _, r in rows for x in _each(r.get(col)))
    none = n.pop("none", 0)
    top = n.most_common(TOP)
    if len(n) * 2 > len(rows) or top[0][1] == n.most_common()[-1][1]:
        return ""  # nearly every row has its own, or all come as often
    if top[0][0][:1].isdigit() or max(len(v) for v, _ in top) > 90:
        return ""  # dates and numbers, or sentences
    said = ", ".join(f"{re.sub(r' [(][a-z][^ ]*[)]$', '', v)} {k}" for v, k in top)
    return f"{col} (the most of {len(n)}): {said}{f', none {none}' if none else ''}"


def _divide(rows: Rows, cols: list[str], room: int, kind: str = "") -> str:
    """How the rows divide: each field with a few different values, and how many have each.
    First the fields that every row has (status), then the others (flags); never one whose
    values stand once each (an id, a time). With `kind`, how the rows of each value stand: 17
    licences of a type were given as "due", and 3 of them were."""
    found: list[tuple[int, str]] = []
    twins = _twins(cols)
    for c in cols:
        n: Counter[str] = Counter()
        for _, r in rows:
            n[_cell(r.get(c), 40) or "none"] += 1
            if len(n) > GROUPS:
                break
        if len(n) > GROUPS and c not in twins and (text := _biggest(rows, c)):
            found.append((2, text))
        once = all(k == 1 for v, k in n.items() if v != "none")
        if 2 <= len(n) <= GROUPS and len(rows) > 2 * len(n) and not once:
            text = f"{c}: " + ", ".join(f"{v} {k}" for v, k in n.most_common())
            if kind and c != kind and len(text) <= 300:
                of = {v: [r for _, r in rows if (_cell(r.get(c), 40) or "none") == v] for v in n}
                text = f"{c}: " + ", ".join(
                    f"{v} {k} ({_stand(of[v], kind)})" for v, k in n.most_common()
                )
            found.append((int("none" in n), text))
    out: list[str] = []
    for _, text in sorted(found, key=lambda x: x[0]):
        if len(text) <= room:
            out.append(text)
            room -= len(text) + 2
    return "; ".join(out)


def _columns(rows: Rows) -> list[str]:
    return list(dict.fromkeys(c for _, r in rows for c in r))


def _status(cols: list[str]) -> list[str]:
    """The field where Prima says how a row stands, if there is one."""
    return [c for c in cols if _plain(c) in ("status", "state", "stage")][:1]


def _is_name(col: str) -> bool:
    return _plain(col.rsplit(".", 1)[-1]).endswith(("name", "title", "label"))


def _twins(cols: list[str]) -> set[str]:
    """Ids that stand beside a name of the same thing: companyId with companyName, person.id with
    person.name. The name is what people read (a report was made with co-jw-protection in it)."""
    names = {_plain(c) for c in cols} | {_plain(c.rsplit(".", 1)[-1]) for c in cols}
    out = set()
    for c in cols:
        last = c.rsplit(".", 1)[-1]
        stem = last[:-2] if last.endswith("Id") else c[:-2] if c.endswith(".id") else ""
        if stem and _plain(stem) + "name" in names:
            out.add(c)
    return out


def _table(
    head: str, rows: Rows, cols: list[str], room: int, named: list[str], most_rows: int = 0
) -> tuple[str, bool]:
    """One list as text, and whether all of it is there."""
    lines = [head]
    asked = named or cols
    used = [c for c in asked if any(_cell(r.get(c)) for _, r in rows)]
    if len(used) < len(asked) and (len(rows) > 2 or not used):
        # 625 papers without a date, shown as empty rows, became "none needs action"
        none = _some([c for c in asked if c not in used], 200)
        if named and not used:
            raise NotKnown(none, len(rows))
        lines.append(f"never filled in: {none}")
    if not named and len(rows) > 2:  # said once instead of on every row
        first = {c: _cell(rows[0][1].get(c)) for c in used}
        same = [
            c
            for c in used
            if len(first[c]) <= CELL and all(_cell(r.get(c)) == first[c] for _, r in rows)
        ]
        if same:
            lines.append("the same in every row: " + " | ".join(f"{c}={first[c]}" for c in same))
            used = [c for c in used if c not in same]
    # How many there are of each, so nobody counts by eye, and how the rows stand, also when that
    # was not asked (35 good licences in order of date were taken for expiring ones). After the
    # rows: above them a small model had forgotten it and counted, a few wrong each time.
    many: list[str] = []
    if len(rows) >= 10 or named:
        kind = "".join(_status(cols))
        if not 2 <= len({_cell(r.get(kind), 40) for _, r in rows}) <= GROUPS:
            kind = ""
        divide = _divide(rows, list(dict.fromkeys([*_status(cols), *used])), 1_200, kind)
        if divide:
            many = [f"how many: {divide}"]
    if not used:
        return "\n".join([*lines, *many]), True
    bare = {i for i, r in rows if not any(_cell(r.get(c)) for c in used)} if named else set()
    if len(bare) >= 10:
        lines.append(f"{len(bare)} of these rows have nothing in these fields; the others:")
        rows = [x for x in rows if x[0] not in bare]
    room -= sum(len(x) + 1 for x in [*lines, *many])
    text, shown = _csv(used, rows, None, room)
    if shown == len(rows) and len(text) <= room:
        return "\n".join([*lines, text, *many]), True
    most = NAMED if named else CELL
    if not named:
        rare = _twins(used) | {
            c for c in used if sum(bool(_cell(r.get(c))) for _, r in rows) * RARE < len(rows)
        }
        rest = [c for c in used if c in rare]
        used = [c for c in used if c not in rare]
        some = rows[:60]
        wide = {c: 1 + sum(len(_cell(r.get(c), CELL)) for _, r in some) / len(some) for c in used}
        fit: set[str] = set()
        left = float(ROW)
        for c in sorted(used, key=lambda c: (not _is_name(c), wide[c])):
            if wide[c] <= left:
                fit.add(c)
                left -= wide[c]
        more = [c for c in used if c not in fit]
        if more or rest:
            lines.append(f"more fields: {_some([*more, *rest], 400)}")
            room -= len(lines[-1]) + 1
        used = [c for c in used if c in fit]
    text, shown = _csv(used, rows[:most_rows] if most_rows else rows, most, room)
    lines.append(text)
    if shown < len(rows):
        after = f": start={rows[shown][0]}" if rows[shown][0] > rows[0][0] else ""
        lines.append(f"… {len(rows) - shown} more rows{after}")
    return "\n".join([*lines, *many]), False


def _facts(v: Row, room: int) -> tuple[str, bool]:
    """The answer without its lists, and whether all of it is there. When it is too long the
    longest pieces are only named (part opens them)."""
    cut = False

    def strip(x: Any) -> Any:
        nonlocal cut
        if _is_rows(x):
            return f"<{len(x)} rows>"
        if isinstance(x, dict):
            return {k: strip(y) for k, y in x.items()}
        if isinstance(x, list) and len(_js(x)) > 300:
            cut = True
            return f"<{len(x)} values>"
        if isinstance(x, str) and len(x) > 600:
            cut = True
            return f"{x[:600]}… <{len(x)} letters>"
        return x

    d = strip(v)
    size = {k: len(_js(x)) for k, x in d.items()}
    while len(_js(d)) > room and max(size.values()) > 80:
        k = max(size, key=lambda k: size[k])
        x = d[k]
        d[k] = f"<{_some(x, 60)}>" if isinstance(x, dict) else f"{str(x)[:60]}…"
        size[k], cut = 0, True
    text = _js(d)
    return (text, not cut) if len(text) <= room else (text[:room] + "…", False)


def _page(text: str, start: int, room: int) -> str:
    here = text[start - 1 : start - 1 + room]
    after = start + len(here)
    if after > len(text):
        return here
    return f"{here}\n[letters {start} to {after - 1} of {len(text)}; the rest: start={after}]"


def _look(v: Any, at: str, room: int) -> str:
    """The first look at an answer (or one part of it): all of it when it is short, otherwise
    the plain values, the biggest list and what the other lists hold."""
    if len(text := _js(v)) <= WHOLE:
        return text
    lists = _lists(v, at)
    out: list[str] = []
    whole = True
    if isinstance(v, dict):
        facts, whole = _facts(v, min(FACTS, room // 3) if lists else room)
        out.append(facts)
    elif not lists:
        return _page(text, 1, room)
    room -= sum(len(x) + 1 for x in out)
    size = {name: len(_js(rows)) for name, rows in lists.items()}
    others: list[str] = []
    left = min(OTHERS, room // 3)
    order = sorted(size, key=lambda n: size[n])
    for name in order[:-1]:
        rows = [(i, _flat(r)) for i, r in enumerate(lists[name], 1)]
        cols = _columns(rows)
        head = f"{name}: {len(rows)} rows"
        text, all_there = "", False
        if size[name] <= WHOLE:
            text, all_there = _table(head, rows, cols, WHOLE, [])
        if not all_there or len(text) > left:
            text, all_there = f"{head}; fields: {_some(cols, 200)}", False
            divide = _divide(rows, cols, 200)
            if divide:
                text += f"; how many: {divide}"
        if len(text) > left:
            text = head
        left -= len(text) + 1
        whole = whole and all_there
        others.append(text)
    if order:
        name = order[-1]
        rows = [(i, _flat(r)) for i, r in enumerate(lists[name], 1)]
        room -= sum(len(x) + 1 for x in others) + len(HOW)
        head = f"{name}: {len(rows)} rows"
        text, all_there = _table(head, rows, _columns(rows), room, [], SAMPLE)
        whole = whole and all_there
        out += [text, *others]
    if not whole:
        out.append(HOW.replace("{at}", order[-1] if order else "part"))
    return "\n".join(out)


def _count(head: str, rows: Rows, cols: list[str], by: str, add: str, room: int) -> str:
    """How many rows have each value of a field, most first, with number fields added up (then the
    biggest total first). Beside it how those rows divide by their status, in words: a small model
    took a company's 6 people, all not in, for 6 signed in."""
    names = [_fields(x, cols)[0] for x in _names(by)]
    kind = "".join(_status(cols))
    if kind in names or len({_cell(r.get(kind), 40) for _, r in rows}) > GROUPS:
        kind = ""
    sums: list[str] = []
    for x in _names(add):  # the count is what was asked for: a field it lacks is no reason
        sums += _maybe(x, cols)
    if not sums and len(rows) > 1:  # one row per company: its own numbers are the answer
        first = [_cell(r.get(names[0])) for _, r in rows]
        if len(names) == 1 and len(set(first)) == len(first):
            sums = [c for c in cols if c != names[0]]
    sums = [c for c in dict.fromkeys(sums) if any(_number(r.get(c)) is not None for _, r in rows)]
    sums = sums[:MOST_SUMS]
    groups: dict[tuple[str, ...], list[Row]] = {}
    for _, r in rows:
        if len(names) == 1:
            keys = [(x,) for x in _each(r.get(names[0]))]
        else:
            keys = [tuple(_cell(r.get(c), CELL) or "none" for c in names)]
        for k in keys:
            groups.setdefault(k, []).append(r)

    def total(some: list[Row], c: str) -> float:
        return round(sum(n for r in some if (n := _number(r.get(c))) is not None), 2)

    def beside(some: list[Row]) -> list[str]:
        t = [total(some, c) for c in sums]
        return [
            *([_stand(some, kind)] if kind else []),
            *(str(int(x)) if x == int(x) else f"{x:.2f}" for x in t),
        ]

    out = io.StringIO()
    w = csv.writer(out, lineterminator="\n")
    w.writerow([*names, "rows", *([kind] if kind else []), *(f"total {c}" for c in sums)])
    order = sorted(
        groups, key=lambda k: (-total(groups[k], sums[0]) if sums else 0, -len(groups[k]), k)
    )
    said = 0
    for k in order:
        if out.tell() > room:
            break
        w.writerow([*k, len(groups[k]), *beside(groups[k])])
        said += 1
    w.writerow(["ALL", *[""] * (len(names) - 1), len(rows), *beside([r for _, r in rows])])
    more = f"\n… {len(order) - said} more values, each with less" if said < len(order) else ""
    return f"{head}, {len(order)} different\n{out.getvalue().rstrip()}{more}"


Ways = tuple[str, str, str, str]  # search, fields, count_by, sort


def _plainly(row: Row, cols: list[str], named: list[str]) -> str:
    """One row with the name at each value: under a line of names, a small model read a person's
    boss as the person. A field asked for by name is there also when it is empty."""
    said = {c: _cell(row.get(c), NAMED) for c in named or cols}
    return _js({c: x or None for c, x in said.items() if x or named})


def _from_list(
    name: str, raw: list[Row], rows: Rows, ways: Ways, start: int, limit: int, room: int, most: bool
) -> tuple[str, bool]:
    """What was asked about the rows of one list, and whether any row fits. With `most`, also when
    it lacks some of the fields, which is said: a wrong one beside good ones cost a whole step."""
    cols = _columns(rows)
    search, fields, count_by, sort = (_bare(x, name).strip() for x in ways)
    by, show = _own(count_by, name, cols), _own(fields, name, cols)
    head = f"{name}: {len(rows)} rows"
    some = _keep(rows, cols, search) if search else rows
    mine: Rows = []
    beside = ""
    order = _maybe(re.split(r"[: ]", sort.strip())[0].lstrip("-+"), cols) if by and sort else []
    if order and (one := _maybe(by, cols)):
        # "Who has the most tasks": in the order of their tasks, and counted by name. Every row is
        # somebody else, so nothing is counted (it put the one name that two people share first).
        if len({_cell(r.get(one[0])) for _, r in some}) > 0.8 * len(some) > 2:
            by = ""
    if sort and not by:
        some = _in_order(some, cols, _own(sort, name, cols))
    if search:
        where, mine, beside = _where(some, search, cols)
        head += f"; {search!r} is {where}" if where else f", {len(some)} match {search!r}"
    if some and by:
        counted = [_fields(x, cols)[0] for x in _names(by)]
        if not any(_cell(r.get(c)) for _, r in some for c in counted):
            return f"{head}; {by} is empty in every row (none has it, or nobody fills it in)", False
        # "status=overdue" where overdue is a number: that number is what is counted
        on = [c for names, how, _ in _conditions(search, rows, cols) if how == "on" for c in names]
        add = ",".join([*_names(show), *on])
        text = _count(f"{head}; by {by}", some, cols, by, add, room)
        if search and show and len(some) <= FEW:  # P218: "who reports to her" was asked twice
            seen = [c for x in _names(show) for c in _maybe(x, cols)]
            text += "\n" + _table(name, some, cols, room - len(text), list(dict.fromkeys(seen)))[0]
        return text, True
    if by:
        _fields(_names(by)[0], cols)
    lost = [x for x in _names(show) if not _maybe(x, cols)]
    if lost and (not most or len(lost) == len(_names(show))):
        _fields(lost[0], cols)
    if lost:
        head += f"; no such field here: {', '.join(lost)} (there are: {_some(cols, 300)})"
    wanted = list(dict.fromkeys(c for x in _names(show) for c in _maybe(x, cols)))
    some = some[start - 1 :] if sort else [(i, r) for i, r in some if i >= start]
    if 0 < limit < len(some):
        head += f", the first {limit} of {len(some)}"
        some = some[:limit]
    if not some:
        if start > 1:
            head += f", none from row {start} on"
        elif search:
            head += _there(rows, cols, search)
        return head, False
    if len(some) <= 2:
        if wanted and not any(_cell(r.get(c)) for _, r in some for c in wanted):
            raise NotKnown(_some(wanted, 200), len(some))
        each = (room - len(head)) // len(some)
        for i, r in some:
            whole = _plainly(r, cols, wanted) if wanted else _look(raw[i - 1], f"{name}.{i}", each)
            head += f"\nrow {i}: {whole}"
        return head, True
    if len(mine) == 1 and mine[0] in some and not sort:
        # In one table with the people under Melati, Melati was named as their own boss.
        head += f"\nthe one of that name, row {mine[0][0]}: {_plainly(mine[0][1], cols, wanted)}"
        head += f"\nthe others only have {search!r} in {beside}:"
        some = [x for x in some if x[0] != mine[0][0]]
    return _table(head, some, cols, room, wanted)[0], True


def _record(v: Row, ways: Ways, main: list[str], at: str, room: int) -> str:
    """One record, when no list in it has what was asked: by the paths in it
    ('leave.balances.annual'), or read like a row ('name' is person.name, 'hireDate' is
    person.hiredOn). Also beside a name it does not have. `main`: the fields of its biggest list."""
    search, fields, *order = ways
    names = _names(fields) or ([search] if "." in search else [])
    row = {c: x for c, x in _flat(v).items() if not _is_rows(x)}
    own: Row = {}
    lost: list[str] = []
    path = False
    for x in names:
        try:
            own[x] = _open(v, x)
            path = path or "." in x
        except NoSuch:
            found = _maybe(x, list(row)) if fields else []
            own |= {c: row[c] for c in found}
            lost += [] if found else [x]
    rows = any(order) and (lost or not path)  # a count or an order is of rows, not of this
    # A list of staff comes with the name and role of who is looking: the rows are what was meant.
    if not own or rows or not path and (search or any(_maybe(x, main) for x in names)):
        return ""
    return _look(own, at, room) + (f"\nNo such field: {', '.join(lost)}" if lost else "")


def _asked(v: Any, at: str, ways: Ways, start: int, limit: int, room: int) -> str:
    """What was asked about the rows of a list: the list named by `part`, otherwise the biggest
    one that has these fields and matching rows."""
    search, fields, count_by, sort = ways
    keys = {_plain(k): k for k in v} if isinstance(v, dict) else {}
    # Fields of the answer itself: 'user,companies', or 'overdue' of one person's work.
    every = _names(",".join((fields, count_by, sort, search))) if fields else []
    named = [keys.get(_plain(x)) for x in every]
    itself = {n: v[n] for n in named if n} if named and all(named) else {}
    if itself and not (search or count_by or sort):
        return _look(itself, at, room)
    lists = _lists(v, at)
    flat = {n: [(i, _flat(r)) for i, r in enumerate(rows, 1)] for n, rows in lists.items()}

    def lacks(name: str) -> bool:
        cols = _columns(flat[name])
        try:
            _conditions(_bare(search, name), flat[name], cols)
            for asked in (count_by, fields):
                for x in _names(_own(_bare(asked, name), name, cols)):
                    _fields(x, cols)
        except NoSuch:
            return True
        return False

    size = {n: len(_js(rows)) for n, rows in lists.items()}

    def own() -> str:
        main = _columns(flat[max(size, key=lambda n: size[n])]) if size else []
        return _record(v, ways, main, at, room) if isinstance(v, dict) else ""

    # "How many days has Aina left" comes with a count in it: one record, if all it names is there.
    if (count_by or sort or itself) and all(map(lacks, lists)):
        if text := _look(itself, at, room) if itself else own():
            return text
    refused: NoSuch | None = None
    empty = ""
    for most in (False, True):
        for name in sorted(lists, key=lambda n: (lacks(n), -size[n])):
            page = (name, lists[name], flat[name], ways, start, limit, room)
            try:
                text, found = _from_list(*page, most)
            except NoSuch as e:
                refused = refused or e
                continue
            if found:
                return text
            empty = empty or text
        if fields and empty:
            break
        if not (most or count_by or sort) and (text := own()):
            return text
        if not fields:
            break
    if at and isinstance(v, dict) and sum(size.values()) * 2 < len(_js(v)):
        # The part opened is one record, and the few rows in it are not what was meant: "annual
        # leave" in leave.balances was "0 match" in the law's own little table (live, 25 Dec 2026).
        raise NoList("this part is one record: its own values are the answer, not its lists")
    if empty:  # "late=true" found none of 19 late tasks (it is never filled in); 'overdue' is 19
        said = {k: x for k, x in v.items() if type(x) in (int, float)} if keys else {}
        return empty + (f"\nBeside the rows: {_js(said)[:300]}" if said else "")
    # The list meant may be the one with nothing in it: no claim yet, beside the mileage rates.
    none = [k for k, x in v.items() if x == []] if isinstance(v, dict) else []
    if isinstance(refused, NoField) and none:
        raise NoField(f"{refused}. Lists with 0 rows here: {_some(none, 200)}")
    raise refused or NoList("there is no list in this answer, so nothing to search or count")


def brief(
    value: Any,
    *,
    part: str = "",
    search: str = "",
    fields: str = "",
    count_by: str = "",
    sort: str = "",
    start: int = 1,
    limit: int = 0,
    room: int = ROOM,
    names: dict[str, str] | None = None,
) -> str:
    """A Prima answer as the AI reads it. `names`: the companies, by their id. Raises NoSuch when
    it asked for what is not there."""
    value = _with_names(value, _known(value), names or {})
    ways = (search, fields, count_by, sort)
    text = _short(value, part, ways, max(1, start), limit, room)
    return re.sub(rf"{MARK}(\([^()…]*[)…])?", "", text)


def _short(value: Any, part: str, ways: Ways, start: int, limit: int, room: int) -> str:
    v = _open(value, part) if part else value
    at = part.strip(". ")
    if not isinstance(v, dict | list):
        return _page(v if isinstance(v, str) else _js(v), start, room)
    if any(_names(x) for x in ways) or (start > 1 and _lists(v, at)):
        return _asked(v, at, ways, start, limit, room)
    if start > 1:
        return _page(_js(v), start, room)
    return _look(v, at, room)

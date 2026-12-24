"""A long Prima answer in short, for the AI (P217).

Prima's pages send whole lists: one month of staff attendance is 291 people with 31 days each,
over a million letters. The answer used to be cut after 15,000, so the AI saw three people and
could take them for everyone. Now our server reads all of it, and the AI gets the plain values,
every list with its true number of rows, how the rows divide (status: late 12, ok 279) and the
first rows as a table. With `part`, `search`, `fields`, `count_by` and `start` it asks about ALL
the rows; finding, counting and adding up is done here, never by the model's eye.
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

HOW = (
    "[Short form. To look at every row, call prima_read again with the same path and query and: "
    "part (a list, or one row in full: '{at}.1'), search ('siti' or 'field=value'), fields "
    "('a,b'), count_by ('field'; with fields it adds those up) or start (a row number).]"
)


class NoSuch(ValueError):
    """The part, field or list asked for is not in this answer; the message says what is."""


def _js(v: Any) -> str:
    return json.dumps(v, ensure_ascii=False, separators=(",", ":"), default=str)


def _some(names: Any, most: int = 600) -> str:
    text = ", ".join(str(n) for n in names)
    return text if len(text) <= most else text[:most].rsplit(", ", 1)[0] + ", …"


def _plain(name: Any) -> str:
    return re.sub(r"[^a-z0-9]", "", str(name).lower())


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
    )
    for fits in ways:
        found = [c for c in cols if fits(c)]
        if found:
            return found
    raise NoSuch(f"there is no field {asked!r}. Fields here: {_some(cols)}")


_CONDITION = re.compile(r"([\w. ]+?)\s*(<=|>=|!=|==?|<|>|:)\s*(.*)")


def _compare(a: str, op: str, b: str) -> bool:
    """Numbers as numbers; the rest as text, which is right for dates like 2026-12-25."""
    x, y = _number(a), _number(b)
    lo: Any = a if x is None or y is None else x
    hi: Any = b if x is None or y is None else y
    if op in ("<", "<="):
        return bool(lo < hi or (op == "<=" and lo == hi))
    return bool(lo > hi or (op == ">=" and lo == hi))


def _keep(rows: Rows, cols: list[str], search: str) -> Rows:
    """The rows that fit every part of the search: words anywhere in the row, or a field with
    =, !=, <, > and a value."""
    for piece in _names(re.sub(r"\s+(and|AND|dan)\s+(?=[\w.]+\s*[=<>!])", ",", search)):
        m = _CONDITION.fullmatch(piece)
        if m is not None and m[2] == ":":  # "status: late" is a field, "10:30" is not
            try:
                _fields(m[1].strip(), cols)
            except NoSuch:
                m = None
        if m is None:
            words = [re.compile(rf"(?<![a-z0-9]){re.escape(w)}") for w in piece.lower().split()]
            texts = [" | ".join(_texts(r)).lower() for _, r in rows]
            rows = [
                row for row, t in zip(rows, texts, strict=True) if all(w.search(t) for w in words)
            ]
            continue
        names, op = _fields(m[1].strip(), cols), m[2]
        want = m[3].strip(" '\"").lower()
        values = [[t.lower() for c in names for t in _texts(r.get(c))] for _, r in rows]
        if op in ("<", "<=", ">", ">="):
            fits = [any(_compare(t, op, want) for t in v if t) for v in values]
        else:
            if want in ("", "none", "null", "empty"):
                fits = [not any(v) for v in values]
            else:
                fits = [want in v for v in values]
                if not any(fits):  # no value is exactly this: one that has it in it
                    fits = [any(want in t for t in v) for v in values]
            if op == "!=":
                fits = [not f for f in fits]
        rows = [row for row, f in zip(rows, fits, strict=True) if f]
    return rows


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


def _divide(rows: Rows, cols: list[str], room: int) -> str:
    """How the rows divide: each field with a few different values, and how many have each."""
    out: list[str] = []
    for c in cols:
        n: Counter[str] = Counter()
        for _, r in rows:
            n[_cell(r.get(c), 40) or "none"] += 1
            if len(n) > GROUPS:
                break
        if 2 <= len(n) <= GROUPS and len(rows) > 2 * len(n):
            text = f"{c}: " + ", ".join(f"{v} {k}" for v, k in n.most_common())
            if len(text) <= room:
                out.append(text)
                room -= len(text) + 2
    return "; ".join(out)


def _columns(rows: Rows) -> list[str]:
    return list(dict.fromkeys(c for _, r in rows for c in r))


def _table(
    head: str, rows: Rows, cols: list[str], room: int, named: list[str], most_rows: int = 0
) -> tuple[str, bool]:
    """One list as text, and whether all of it is there."""
    used = named or [c for c in cols if any(_cell(r.get(c)) for _, r in rows)]
    lines = [head]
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
    room -= sum(len(x) + 1 for x in lines)
    text, shown = _csv(used, rows, None, room)
    if shown == len(rows) and len(text) <= room:
        return "\n".join([*lines, text]), True
    most = NAMED if named else CELL
    if not named:
        some = rows[:60]
        wide = {c: 1 + sum(len(_cell(r.get(c), CELL)) for _, r in some) / len(some) for c in used}
        fit: set[str] = set()
        left = float(ROW)
        for c in sorted(used, key=lambda c: wide[c]):
            if wide[c] <= left:
                fit.add(c)
                left -= wide[c]
        more = [c for c in used if c not in fit]
        divide = _divide(rows, used, 900)
        if divide:
            lines.append(f"how many: {divide}")
        if more:
            lines.append(f"more fields: {_some(more, 300)}")
        used = [c for c in used if c in fit]
        room -= sum(len(x) + 1 for x in lines[1:])
    text, shown = _csv(used, rows[:most_rows] if most_rows else rows, most, room)
    lines.append(text)
    if shown < len(rows):
        lines.append(f"… {len(rows) - shown} more rows: start={rows[shown][0]}")
    return "\n".join(lines), False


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
    """How many rows have each value of a field, most first, with number fields added up."""
    names = [_fields(x, cols)[0] for x in _names(by)]
    sums = [c for x in _names(add) for c in _fields(x, cols)]
    sums = [c for c in dict.fromkeys(sums) if any(_number(r.get(c)) is not None for _, r in rows)]
    groups: dict[tuple[str, ...], list[Row]] = {}
    for _, r in rows:
        one = r.get(names[0])
        if len(names) == 1 and isinstance(one, list) and not _is_rows(one):
            keys = {(_cell(x, CELL),) for x in one} or {("none",)}
        else:
            keys = {tuple(_cell(r.get(c), CELL) or "none" for c in names)}
        for k in keys:
            groups.setdefault(k, []).append(r)

    def totals(some: list[Row]) -> list[str]:
        out = []
        for c in sums:
            t = round(sum(n for r in some if (n := _number(r.get(c))) is not None), 2)
            out.append(str(int(t)) if t == int(t) else f"{t:.2f}")
        return out

    out = io.StringIO()
    w = csv.writer(out, lineterminator="\n")
    w.writerow([*names, "rows", *(f"total {c}" for c in sums)])
    order = sorted(groups, key=lambda k: (-len(groups[k]), k))
    said = 0
    for k in order:
        if out.tell() > room:
            break
        w.writerow([*k, len(groups[k]), *totals(groups[k])])
        said += 1
    w.writerow(["ALL", *[""] * (len(names) - 1), len(rows), *totals([r for _, r in rows])])
    more = f"\n… {len(order) - said} more values, each with fewer rows" if said < len(order) else ""
    return f"{head}, {len(order)} different\n{out.getvalue().rstrip()}{more}"


def _asked(v: Any, at: str, search: str, fields: str, count_by: str, start: int, room: int) -> str:
    """What was asked about the rows of a list: the list named by `part`, otherwise the biggest
    one that has these fields and matching rows."""
    if isinstance(v, dict) and fields and not (search or count_by):
        keys = {_plain(k): k for k in v}  # fields of the answer itself: 'user,companies'
        named = [keys.get(_plain(x)) for x in _names(fields)]
        if named and all(n is not None for n in named):
            return _look({n: v[n] for n in named}, at, room)
    lists = _lists(v, at)
    refused: NoSuch | None = None
    empty = ""
    for name in sorted(lists, key=lambda n: -len(_js(lists[n]))):
        rows = [(i, _flat(r)) for i, r in enumerate(lists[name], 1)]
        cols = _columns(rows)
        head = f"{name}: {len(rows)} rows"
        try:
            some = _keep(rows, cols, search) if search else rows
            if search:
                head += f", {len(some)} match {search!r}"
            wanted = [] if count_by else [c for x in _names(fields) for c in _fields(x, cols)]
            if some and count_by:
                return _count(f"{head}; by {count_by}", some, cols, count_by, fields, room)
            if count_by:
                _fields(_names(count_by)[0], cols)
        except NoSuch as e:
            refused = refused or e
            continue
        some = [(i, r) for i, r in some if i >= start]
        if not some:
            empty = empty or (f"{head}, none from row {start} on" if start > 1 else head)
            continue
        if len(some) <= 2 and not wanted:
            each = (room - len(head)) // len(some)
            whole = [f"row {i}: {_look(lists[name][i - 1], f'{name}.{i}', each)}" for i, _ in some]
            return "\n".join([head, *whole])
        return _table(head, some, cols, room, list(dict.fromkeys(wanted)))[0]
    if empty:
        return empty
    raise refused or NoSuch("there is no list in this answer, so nothing to search or count")


def brief(
    value: Any,
    *,
    part: str = "",
    search: str = "",
    fields: str = "",
    count_by: str = "",
    start: int = 1,
    room: int = ROOM,
) -> str:
    """A Prima answer as the AI reads it. Raises NoSuch when it asked for what is not there."""
    v = _open(value, part) if part else value
    at = part.strip(". ")
    if not isinstance(v, dict | list):
        return _page(v if isinstance(v, str) else _js(v), max(1, start), room)
    if _names(search) or _names(fields) or _names(count_by) or (start > 1 and _lists(v, at)):
        return _asked(v, at, search.strip(), fields, count_by, max(1, start), room)
    if start > 1:
        return _page(_js(v), start, room)
    return _look(v, at, room)

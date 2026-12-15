"""P99: Prima's modules (its screens), for "which parts of Prima may this person open".

A member's Prima access is everything their Prima role allows (the default), or a chosen list of
Prima screens (Membership.prima_modules). The choice only narrows: Prima's own role checks still
decide everything inside. The office enforces it on every call it signs for the person
(client.call: their screens and their AI), and Prima's web hides the screens not chosen.

The catalog (modules.json next to this file) is built from Prima's web source, the way routes.json
is built from its API: the menu (App.tsx NAV, NavMenu.tsx sections, i18n.ts for Malay; P200:
upstream has no nav-catalog.ts, the office's sections and groups of P90, so each NavMenu section
is one app with one group) and, for each screen, every API call its code makes (api/http.ts
paths, followed through the screen's own imports). tests/test_p66_prima.py fails when the two
drift apart.

    python -m agentic.prima.modules ../prima/apps/web/src > agentic/prima/modules.json

A call is allowed for a person with chosen screens when it is one Prima's frame makes on every
screen (`common`), or one of the calls of a chosen screen (or of the screens everyone keeps,
ALWAYS). A call no screen makes (the AI's own, a new route) is judged by its first part: allowed
when a chosen screen calls something else under it, else refused.
"""

import json
import re
import sys
from collections import defaultdict
from collections.abc import Callable
from functools import cache
from pathlib import Path

# Everyone keeps the home screen and their own things: their details, clock, work, meetings
# and memos (a person must clock in and read notices whatever else they are given). P200: the SOP
# and workflow guide (P121) is gone with the office's Prima screens.
ALWAYS = ("home", "mine", "clock", "work", "meetings", "memos")
# Prima's frame (menu, alerts, Arisha, the drafts tray, the guide): on every screen.
_SHELL_FILES = (
    "AlertBell.tsx",
    "Arisha.tsx",
    "ArishaReviewQueue.tsx",
    "Confidential.tsx",
    "DraftHelp.tsx",
    # P126: the Upload / Key in / Download bar above every screen (Fauzan #155).
    "ScreenTools.tsx",
    "NavMenu.tsx",
    # P193: upstream Find anything (menu search finds records; the server keeps each to its own
    # screen rules).
    "FindRecords.tsx",
)
# Labels the menu changes for office staff (App.tsx maps "Duty" to "My details").
_LABELS = {"mine": "My details"}
# Never followed into: the app itself and the API client (every screen imports them).
_NOT_FOLLOWED = {"App.tsx", "i18n.ts", "http.ts", "demo.ts", "index.ts", "types.ts"}
# Parts of Prima's API no office screen calls by that name (Prima's own Microsoft 365 page,
# the firearms desk and the offline queue), placed with the screen they belong to, so the AI of
# someone given that screen may use them. Anything else no screen calls (the guard's own phone
# app, which has its own sign-in) is refused to anyone with chosen screens.
_FIRST_PARTS = {
    "connections": ["connections"],
    "firearms": ["arms"],
    "ammo": ["arms"],
    "vault-watches": ["arms"],
    "websites-powerbi": ["websites"],
    "offline": ["surveys"],
}

# ---------------------------------------------------------------- building (from Prima's source)


def _template(s: str, i: int) -> tuple[str, int]:
    """The string literal starting at s[i] (', " or `), with each ${...} as \0."""
    q, out, i = s[i], [], i + 1
    while i < len(s):
        c = s[i]
        if c == "\\":
            out.append(s[i : i + 2])
            i += 2
        elif c == q:
            return "".join(out), i + 1
        elif q == "`" and s.startswith("${", i):
            depth, j = 1, i + 2
            while j < len(s) and depth:
                if s[j] in "`'\"":
                    _, j = _template(s, j)
                    continue
                depth += {"{": 1, "}": -1}.get(s[j], 0)
                j += 1
            out.append("\0")
            i = j
        else:
            out.append(c)
            i += 1
    return "".join(out), i


def _pattern(literal: str) -> str | None:
    """'/items/${id}/issue?x=1' -> 'items/:/issue'; None when it is not a plain path."""
    path = literal.split("?", 1)[0]
    if not path.startswith("/"):
        return None
    segs = []
    for seg in path.strip("/").split("/"):
        if seg == "\0" or seg.startswith("\0"):
            segs.append(":")
        elif "\0" in seg:
            segs.append(seg.split("\0", 1)[0])  # a query glued on: `/org/inbox${...}`
        else:
            segs.append(seg)
    return "/".join(segs) if segs and segs[0] else None


_CALL = re.compile(r"this\.(call|officeStrict)\b")
_MEMBER = re.compile(r"^  (?:async |readonly |private |get )*(\w+)\s*(?:<[^>\n]*>)?\s*[(:=]", re.M)


def _client_calls(http: str) -> dict[str, set[str]]:
    """Each method of Prima's API client -> the calls it makes ('GET items/:/issue')."""
    marks = [(m.start(), m.group(1)) for m in _MEMBER.finditer(http)]
    out: dict[str, set[str]] = defaultdict(set)
    for m in _CALL.finditer(http):
        j = m.end()
        if http[j] == "<":  # this.call<Awaited<...>>(
            depth = 0
            while True:
                depth += {"<": 1, ">": -1}.get(http[j], 0)
                j += 1
                if depth == 0:
                    break
        if http[j] != "(":
            continue
        j += 1
        if m.group(1) == "officeStrict":  # (expectedUserId, 'GET', '/it', ...)
            j = http.index(",", j) + 1
        a = re.compile(r"\s*(?:'(GET|POST|PUT)'|(\w+))\s*,\s*").match(http, j)
        if not a or http[a.end()] not in "'`\"":
            continue
        pattern = _pattern(_template(http, a.end())[0])
        if pattern is None:
            continue
        owner = next((n for p, n in reversed(marks) if p < m.start()), "")
        for method in [a.group(1)] if a.group(1) else ["GET", "POST"]:
            out[owner].add(f"{method} {pattern}")
    return out


_IMPORT = re.compile(r"""from\s+['"](\.[^'"]+)['"]""")
# Prettier (upstream e5f64fa2) may break a call chain over lines: `api\n  .keyInStatus()`.
_USE = re.compile(r"\bapi\s*\.\s*(\w+)")


def _closure(files: dict[Path, str], start: Path) -> set[Path]:
    seen, todo = set(), [start]
    while todo:
        f = todo.pop()
        if f in seen:
            continue
        seen.add(f)
        for m in _IMPORT.finditer(files[f]):
            base = (f.parent / m.group(1)).resolve()
            for c in (
                Path(f"{base}.tsx"),
                Path(f"{base}.ts"),
                base / "index.tsx",
                base / "index.ts",
            ):
                if c in files and c.name not in _NOT_FOLLOWED:
                    todo.append(c)
                    break
    return seen


def _malay(i18n: str) -> dict[str, str]:
    """English -> Bahasa Melayu, from Prima's translation rows ['English', 'BM', mix]."""
    out: dict[str, str] = {}
    row = re.compile(
        r"""^\s*\[\s*(?:'((?:[^'\\]|\\.)*)'|"((?:[^"\\]|\\.)*)")\s*,\s*(?:'((?:[^'\\]|\\.)*)'|"((?:[^"\\]|\\.)*)")""",
        re.M,
    )  # noqa: E501
    for m in row.finditer(i18n):
        en, ms = m.group(1) or m.group(2) or "", m.group(3) or m.group(4) or ""
        out.setdefault(en.replace("\\'", "'"), ms.replace("\\'", "'"))
    return out


def build(src: Path) -> dict[str, object]:
    """The catalog from Prima's web source (apps/prima/apps/web/src)."""
    files = {p.resolve(): p.read_text(encoding="utf-8") for p in sorted(src.rglob("*.ts*"))}
    calls = _client_calls(files[(src / "api" / "http.ts").resolve()])
    app_path = (src / "App.tsx").resolve()
    app = files[app_path]

    def used(paths: set[Path]) -> set[str]:
        return {
            c for f in paths for m in _USE.finditer(files[f]) for c in calls.get(m.group(1), ())
        }

    component = {}
    for m in re.finditer(r"import \{([^}]+)\} from '\./(views/[^']+)'", app):
        for name in m.group(1).split(","):
            component[name.strip().split(" as ")[-1]] = m.group(2)
    # P103: screens load on first open (const X = lazyView(() => import('./views/Y'), 'X')).
    # P200: upstream's own helper is screen(() => import('./views/Y'), 'X').
    lazy = r"const (\w+) = (?:lazyView|screen)\(\(\) => import\('\./(views/[^']+)'\)"
    for m in re.finditer(lazy, app):
        component[m.group(1)] = m.group(2)
    switch = app[app.index("const view = (() => {") :]
    switch = switch[: switch.index("})();")]
    screens: dict[str, list[str]] = {}
    for case in re.split(r"\n\s*case ", switch)[1:]:
        view = re.match(r"'([\w-]+)'", case).group(1)  # type: ignore[union-attr]
        reached: set[Path] = set()
        for comp in re.findall(r"<(\w+)", case):
            if comp in component:
                start = (app_path.parent / f"{component[comp]}.tsx").resolve()
                if start in files:
                    reached |= _closure(files, start)
        screens[view] = sorted(used(reached))
    frame: set[Path] = set()
    for name in _SHELL_FILES:
        f = (src / name).resolve()
        if f in files:
            frame |= _closure(files, f)
    common = used(frame) | {c for m in _USE.finditer(app) for c in calls.get(m.group(1), ())}

    ms = _malay(files[(src / "i18n.ts").resolve()])
    labels = dict(re.findall(r"\{\s*view: '([\w-]+)',\s*label: '([^']+)'", app))
    labels.update(re.findall(r"\{\s*\n\s*view: '([\w-]+)',\s*\n\s*label: '([^']+)'", app))
    labels.update(_LABELS)

    def words(en: str) -> dict[str, str]:
        en = en.replace("\\'", "'")
        return {"en": en, "ms": ms.get(en, en)}

    catalog_ts = (src / "nav-catalog.ts").resolve()
    if catalog_ts not in files:  # P200: upstream's menu (NavMenu.tsx SECTIONS)
        apps = _sections(files[(src / "NavMenu.tsx").resolve()], screens, labels, words)
        return _catalog(common, apps, screens)
    cat = files[catalog_ts]
    blurbs = {
        k: v1 or v2
        for k, v1, v2 in re.findall(
            r"^  '?([\w-]+)'?: \{ blurb: (?:'((?:[^'\\]|\\.)*)'|\"([^\"]*)\")", cat, re.M
        )
    }

    sections = cat[cat.index("export const NAV_SECTIONS") : cat.index("const WHERE")]
    apps = []
    for block in re.split(r"\n  \{\n", sections)[1:]:
        sid = re.search(r"id: '(\w+)'", block).group(1)  # type: ignore[union-attr]
        title = re.search(r"title: '([^']+)'", block).group(1)  # type: ignore[union-attr]
        blurb = re.search(r"blurb: '([^']+)'", block).group(1)  # type: ignore[union-attr]
        groups = []
        for gt, views in re.findall(r"\{ title: '([^']+)', views: \[([^\]]*)\] \}", block):
            mods = [
                {
                    "id": v,
                    "title": words(labels.get(v, v)),
                    "blurb": words(blurbs.get(v, "")),
                }
                for v in re.findall(r"'([\w-]+)'", views)
                if v in screens
            ]
            groups.append({"title": words(gt), "modules": mods})
        apps.append({"id": sid, "title": words(title), "blurb": words(blurb), "groups": groups})
    return _catalog(common, apps, screens)


def _catalog(
    common: set[str], apps: list[dict[str, object]], screens: dict[str, list[str]]
) -> dict[str, object]:
    return {
        "always": list(ALWAYS),
        "common": sorted(common),
        "first_parts": _FIRST_PARTS,
        "apps": apps,
        "calls": {v: [c for c in cs if c not in common] for v, cs in sorted(screens.items())},
    }


def _sections(
    nav_menu: str,
    screens: dict[str, list[str]],
    labels: dict[str, str],
    words: Callable[[str], dict[str, str]],
) -> list[dict[str, object]]:
    """P200: upstream's menu sections (NavMenu.tsx SECTIONS), each one app with one group of its
    screens in the section's order. A menu screen in no section is under IT and tools, as
    NavMenu's sectionOf puts it. Upstream has no blurbs."""
    block = nav_menu[nav_menu.index("const SECTIONS") :]
    block = block[: block.index("\n];")]
    menu = [v for v in labels if v in screens]
    found: list[tuple[str, str, list[str]]] = []
    for m in re.finditer(r"\{\s*id: '(\w+)',\s*label: '([^']+)',\s*views: \[([^\]]*)\]", block):
        views = [v for v in re.findall(r"'([\w-]+)'", m.group(3)) if v in menu]
        found.append((m.group(1), m.group(2), views))
    placed = {v for _, _, views in found for v in views}
    for sid, _label, views in found:
        if sid == "tools":
            views.extend(v for v in menu if v not in placed)
    blank = {"en": "", "ms": ""}
    return [
        {
            "id": sid,
            "title": words(label),
            "blurb": blank,
            "groups": [
                {
                    "title": words(label),
                    "modules": [
                        {"id": v, "title": words(labels.get(v, v)), "blurb": blank} for v in views
                    ],
                }
            ],
        }
        for sid, label, views in found
        if views
    ]


# ---------------------------------------------------------------- using it


@cache
def catalog() -> dict[str, object]:
    return json.loads(Path(__file__).with_name("modules.json").read_text(encoding="utf-8"))


@cache
def ids() -> tuple[str, ...]:
    """Every Prima screen that can be chosen, in the menu's order."""
    return tuple(
        m["id"]
        for a in catalog()["apps"]  # type: ignore[union-attr]
        for g in a["groups"]
        for m in g["modules"]
    )


# P200: the names of the office's own screens kept on a member's Prima access (kept_ids), which
# left Prima's catalog with upstream's own Prima (the words its catalog had for them).
_KEPT_TITLES = {
    "library": {"en": "Library", "ms": "Pustaka"},
    "forms": {"en": "Forms", "ms": "Borang"},
    "aireports": {"en": "AI reports", "ms": "Laporan AI"},
}


@cache
def titles() -> dict[str, dict[str, str]]:
    return _KEPT_TITLES | {
        m["id"]: m["title"]
        for a in catalog()["apps"]  # type: ignore[union-attr]
        for g in a["groups"]
        for m in g["modules"]
    }


def _split(call: str) -> tuple[str, tuple[str, ...]]:
    method, path = call.split(" ", 1)
    return method, tuple(path.split("/"))


@cache
def _index() -> tuple[
    dict[tuple[str, int], list[tuple[tuple[str, ...], frozenset[str]]]],
    set[str],
    dict[str, set[str]],
]:
    """(method, length) -> [(segments, screens)], the common calls, first part -> screens."""
    cat = catalog()
    by: dict[str, set[str]] = defaultdict(set)
    for view, calls in cat["calls"].items():  # type: ignore[union-attr]
        for c in calls:
            by[c].add(view)
    for c in cat["common"]:  # type: ignore[union-attr]
        by[c].add("*")
    index: dict[tuple[str, int], list[tuple[tuple[str, ...], frozenset[str]]]] = defaultdict(list)
    first: dict[str, set[str]] = defaultdict(set)
    for c, views in by.items():
        method, segs = _split(c)
        index[(method, len(segs))].append((segs, frozenset(views)))
        first[segs[0]] |= views
    for part, views in cat.get("first_parts", {}).items():  # type: ignore[union-attr]
        first[part] |= set(views)
    return index, set(cat["common"]), first  # type: ignore[arg-type]


def screens_for(method: str, path: str) -> frozenset[str]:
    """The screens that make this call ('*' = Prima's frame, every screen). `path` is Prima's
    own ('api/items/x/issue', no query). A call no screen makes: the screens that call
    something under its first part."""
    segs = tuple(s for s in path.split("?", 1)[0].strip("/").split("/") if s)
    if segs[:1] == ("api",):
        segs = segs[1:]
    if not segs:
        return frozenset()
    index, _, first = _index()
    found: set[str] = set()
    for pat, views in index.get((method.upper(), len(segs)), ()):
        if all(p == ":" or p == s for p, s in zip(pat, segs, strict=True)):
            found |= views
    return frozenset(found or first.get(segs[0], set()))


def allows(method: str, path: str, chosen: list[str] | tuple[str, ...] | None) -> bool:
    """Whether someone with these screens chosen (None: all their role allows) may make this
    call. Prima's own checks come after, either way."""
    if chosen is None:
        return True
    views = screens_for(method, path)
    return "*" in views or bool(views & (set(chosen) | set(ALWAYS)))


@cache
def kept_ids() -> tuple[str, ...]:
    """The screens a member's Prima access may hold: Prima's (ids), then P200 the Library, Forms
    and AI reports (core/access.DOCS). Those left Prima's catalog with upstream's own Prima, but
    the office still keeps them on the member's Prima access for its own Library (docs_given)."""
    from ..core.access import DOCS  # late, as core/access imports this module

    return (*ids(), *(d for d in DOCS if d not in ids()))


def clean(chosen: list[str] | None) -> list[str] | None:
    """A chosen list as saved: known screens only, in the menu's order, the ones everyone
    keeps left out (they always come). None stays None (all)."""
    if chosen is None:
        return None
    want = set(chosen)
    return [i for i in kept_ids() if i in want and i not in ALWAYS]


# ---------------------------------------------------------------- P150: added and hidden screens
#
# Fitri (29 Nov 2026): "make it I can add more to this role and remain 'all screens their prima
# allows' instead of need to choose one by one". With all their Prima role allows (prima_modules
# None) a member may also have screens added ("add") and screens hidden ("hide"):
# Membership.prima_screens = {"add": [...], "hide": [...]}. An added screen opens when their own
# Prima account has what Prima needs for it (prima/screen_access.py: usually a department, set
# per person on the same page); a hidden one leaves their Prima menu and its calls are refused
# here (client.check_chosen), for their screens and their AI alike. "Choose screens only"
# (prima_modules) has neither: the list chosen is the whole of it.


def screens_of(raw: object) -> tuple[list[str], list[str]]:
    """(add, hide) of a saved Membership.prima_screens: known screens in the menu's order, the
    ones everyone keeps never hidden (nor added: they always come), never both."""
    if not isinstance(raw, dict):
        return [], []

    def ids_in(v: object) -> set[str]:
        return {x for x in v if isinstance(x, str)} if isinstance(v, list | tuple) else set()

    add, hide = ids_in(raw.get("add")), ids_in(raw.get("hide"))
    keep = set(ALWAYS)
    return (
        [i for i in kept_ids() if i in add and i not in hide and i not in keep],
        [i for i in kept_ids() if i in hide and i not in add and i not in keep],
    )


def allows_hidden(
    method: str,
    path: str,
    hide: list[str] | tuple[str, ...],
    have: frozenset[str] | set[str] | None = None,
    add: list[str] | tuple[str, ...] = (),
) -> bool:
    """With all their Prima role allows and these screens hidden, whether this call may go to
    Prima (which still decides). `have`: the screens their Prima account opens, when known.
    Refused: a call only hidden screens make (or, `have` known, one no screen they keep makes
    while a hidden one does). Prima's frame (every screen) and calls of no screen are not."""
    if not hide:
        return True
    views = screens_for(method, path)
    if not views or "*" in views:
        return True
    hidden = set(hide)
    if have is None:
        return not views <= hidden
    kept = (set(have) | set(add) | set(ALWAYS)) - hidden
    return bool(views & kept) or not (views & hidden)


# ---------------------------------------------------------------- P159: a custom role's screens
#
# A custom role (models.CustomRole) says which Prima screens it opens, like one person's Prima
# access: all the base role's Prima role allows with screens added and hidden (prima_add,
# prima_hide), or only the screens chosen (prima_modules). A member who follows it and has no
# chosen list of their own gets the role's screens, with their own added and hidden screens on
# top (their own win). Their own chosen list ("choose screens only") is the whole of it.


def _attr(obj: object, key: str) -> object:
    return obj.get(key) if isinstance(obj, dict) else getattr(obj, key, None)


def custom_lists(custom: object) -> tuple[list[str] | None, list[str], list[str]]:
    """(chosen or None, add, hide) of a custom role, cleaned (known screens, menu order)."""
    if custom is None:
        return None, [], []
    raw = _attr(custom, "prima_modules")
    chosen = clean([x for x in raw if isinstance(x, str)]) if isinstance(raw, list) else None
    if chosen is not None:
        return chosen, [], []
    add, hide = screens_of({"add": _attr(custom, "prima_add"), "hide": _attr(custom, "prima_hide")})
    return None, add, hide


def merged(
    own_modules: list[str] | tuple[str, ...] | None, own_screens: object, custom: object = None
) -> tuple[list[str] | None, dict[str, list[str]] | None]:
    """The (chosen, {"add", "hide"}) in effect for a member: their own when they have a chosen
    list or follow no custom role; else their custom role's, with their own added and hidden
    screens on top."""
    if own_modules is not None or custom is None:
        return (list(own_modules) if own_modules is not None else None), (
            own_screens if isinstance(own_screens, dict) else None
        )
    r_chosen, r_add, r_hide = custom_lists(custom)
    add, hide = screens_of(own_screens)
    if r_chosen is not None:
        want = (set(r_chosen) | set(add)) - set(hide)
        return [i for i in kept_ids() if i in want and i not in ALWAYS], None
    a, h = screens_of(
        {
            "add": sorted((set(r_add) - set(hide)) | set(add)),
            "hide": sorted((set(r_hide) - set(add)) | set(hide)),
        }
    )
    return None, ({"add": a, "hide": h} if a or h else None)


if __name__ == "__main__":
    out = build(Path(sys.argv[1]))
    sys.stdout.buffer.write((json.dumps(out, indent=1, ensure_ascii=False) + "\n").encode("utf-8"))
